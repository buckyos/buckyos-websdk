import './setup.ts'
import { aiwsError, dispatchAiws } from '../core/aiws_command.ts'
import { createRegistry } from '../core/app.ts'
import { parseCommandArgs } from '../core/argv.ts'
import { ConfigStore } from '../core/config.ts'
import { createMockCommandContext } from '../core/context.ts'
import type { ServiceClientRegistry } from '../core/runtime.ts'
import { createAiwsRegistry } from '../runtime/aiws_command.ts'
import { assert, assertEquals, assertRejects, jwt, testConfig } from './test_helpers.ts'

type Fields = Record<string, unknown>
const identity = 'did:web:jarvis.example.com'
const agent_id = 'jarvis.example.com'
const app = {
  appid: agent_id,
  sub: 'alice',
  principal_kind: 'app',
  token_use: 'session',
  target_kind: 'app',
}
const call = {
  op: 'execute',
  version: 1,
  trigger: 'manual',
  workspace_id: 'ws_1',
  run_id: 'r_1',
  operation_id: 'op_1',
  zone: 'did:web:example.com',
  endpoint: 'http://127.0.0.1:3180',
  identity,
  agent_id,
  token: jwt(app),
}
const info = { ...call, id: 'system.info', binding: {}, args: {} }
const target = 'user/app/alice/project/releases/'

function mock(result: Fields) {
  const calls: unknown[] = []
  const clients: ServiceClientRegistry = {
    call<T>(service: string, method: string, params: Fields) {
      calls.push([service, method, params])
      return Promise.resolve(result as T)
    },
  }
  return { calls, clients }
}

function checked(request: Fields, result: unknown) {
  const { id, version, binding, args, trigger } = request
  return dispatchAiws(createAiwsRegistry(), {
    op: 'check',
    id,
    version,
    binding,
    args,
    trigger,
    result,
  })
}

Deno.test('AIWS catalog, help, grant, preview and invocation share the same positive policy', async () => {
  const registry = createAiwsRegistry()
  const ids = registry.aiwsCatalog().map((c) => c.id)
  const { clients, calls } = mock({})
  let handlers = 0
  for (
    const id of [
      'executor.exec',
      'bucket.get',
      'bucket.put',
      'bucket.s3-key-create',
      'obj.call',
      'agent.runtime',
      'aiws.macro',
      'auth.login',
      'obj.*',
      '*',
    ]
  ) {
    assert(!ids.includes(id))
    const command = registry.commands().find((c) => c.module + '.' + c.verb === id)
    if (command) {
      command.aiws = registry.get('system', 'info').aiws
      command.handler = () => {
        handlers++
        return Promise.resolve({})
      }
      assert(!registry.describe(command.module, command.verb).aiws)
    }
    await assertRejects(
      () => dispatchAiws(registry, { op: 'bind', id, version: 1, binding: {} }),
      'COMMAND_DENIED',
    )
    await assertRejects(
      () =>
        dispatchAiws(registry, {
          op: 'validate',
          id,
          version: 1,
          binding: {},
          trigger: 'manual',
          args: {},
        }),
      'COMMAND_DENIED',
    )
    await assertRejects(
      () => dispatchAiws(registry, { op: 'preview', id, version: 1, args: {}, max_calls: 1 }),
      'COMMAND_DENIED',
    )
    await assertRejects(() => dispatchAiws(registry, { ...info, id }, clients), 'COMMAND_DENIED')
  }
  assertEquals([handlers, calls.length], [0, 0])
  assert(ids.includes('system.info') && ids.includes('task.get') && ids.includes('bucket.ls'))
  await assertRejects(
    () => dispatchAiws(registry, { ...info, version: 2 }, clients),
    'COMMAND_VERSION',
  )
  registry.get('system', 'info').aiws = { ...registry.get('system', 'info').aiws!, version: 2 }
  assert(!registry.aiwsCatalog().some((c) => c.id === 'system.info'))
  await assertRejects(
    () => dispatchAiws(registry, { ...info, version: 2 }, clients),
    'COMMAND_DENIED',
  )
  assertEquals(calls, [])
  const cli = createRegistry()
  assert(cli.get('executor', 'exec'))
  assertEquals(parseCommandArgs(cli.get('bucket', 'ls'), [], undefined).input, {})
  const cmd = cli.get('bucket', 'ls')
  const withAll = mock({})
  await cmd.handler(
    createMockCommandContext({
      command: cmd,
      config: testConfig(),
      configStore: new ConfigStore('/tmp/test'),
      clients: withAll.clients,
    }),
    {},
  )
  assertEquals(withAll.calls, [['nfs-server', 'bucket.list', {}]])
})

Deno.test('system.info shares the CLI handler, uses only the pinned Agent session, and projects the result twice', async () => {
  const registry = createAiwsRegistry()
  const raw = {
    version: '0.7.1',
    build_version: 'build-1',
    secret: 'do not expose',
    installed_at: 10,
  }
  const { clients, calls } = mock(raw)
  const cli = registry.get('system', 'info')
  const cliResult = await cli.handler(
    createMockCommandContext({
      command: cli,
      config: testConfig(),
      configStore: new ConfigStore('/tmp/test'),
      clients,
    }),
    {},
  ) as Fields
  const result = await dispatchAiws(registry, info, clients)
  assertEquals(result, { version: cliResult.version, build_version: cliResult.build_version })
  assertEquals(await checked(info, result), result)
  assertEquals(calls, Array(2).fill(['control-panel', 'system.buckyos_info.get', {}]))
  await assertRejects(() => checked(info, {}), 'SCHEMA_VALIDATION_FAILED')
  await assertRejects(() => checked(info, { version: 'v'.repeat(140000) }), 'RESULT_TOO_LARGE')
  for (
    const credential of [
      { ...app, appid: 'other' },
      { ...app, token_use: 'refresh' },
      { ...app, target_kind: 'system' },
      { ...app, principal_kind: 'user' },
      { ...app, sudo: true },
      { ...app, principal_kind: 'agent', sub: 'did:web:other' },
    ]
  ) {
    await assertRejects(
      () => dispatchAiws(registry, { ...info, token: jwt(credential) }, clients),
      'INVALID_SESSION',
    )
  }
  await assertRejects(
    () => dispatchAiws(registry, { ...info, token: jwt({ ...app, exp: 1 }) }, clients),
    'SESSION_EXPIRED',
  )
  for (
    const key of [
      'token',
      'identity',
      'confirm',
      'confirmed',
      'endpoint',
      'zone',
      'profile',
      'target',
      'cmd',
      'argv',
      'env',
      '__proto__',
    ]
  ) {
    await assertRejects(
      () => dispatchAiws(registry, { ...info, args: { [key]: 'bad' } }, clients),
      'SCHEMA_VALIDATION_FAILED',
    )
  }
  assertEquals(calls.length, 2)
  const denied = aiwsError(new Error('permission denied: user secret ' + call.token))
  assertEquals(denied.error.code, 'PERMISSION_DENIED')
  assert(!JSON.stringify(denied).includes('user secret'))
  assert(!JSON.stringify(denied).includes(call.token))
})

Deno.test('system.info sends one bounded kRPC request to the supplied Zone gateway', async () => {
  const received: unknown[] = []
  const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen: () => {} }, async (req) => {
    const body = await req.json()
    received.push([new URL(req.url).pathname, body.method, body.sys.slice(1)])
    return Response.json({
      sys: [body.sys[0]],
      result: { version: '0.7.1', session_token: 'redacted' },
    })
  })
  try {
    const endpoint = 'http://127.0.0.1:' + server.addr.port
    assertEquals(await dispatchAiws(createAiwsRegistry(), { ...info, endpoint }), {
      version: '0.7.1',
    })
    assertEquals(received, [['/kapi/control-panel', 'system.buckyos_info.get', [
      call.token,
      call.operation_id,
    ]]])
  } finally {
    await server.shutdown()
  }
})

Deno.test('bucket.ls normalizes aliases and checks owner, bucket and entire path segments before dispatch', async () => {
  const registry = createAiwsRegistry()
  const { clients, calls } = mock({
    items: [{
      key: 'releases/a',
      size: 12,
      bucket_id: 'user/app/alice/project',
      metadata: { token: 'hidden' },
    }],
    common_prefixes: [],
  })
  const request = { ...call, id: 'bucket.ls', binding: { target }, args: {} }
  for (const value of [target, 'obj://bucket/' + target, target.slice(0, -1)]) {
    assertEquals(
      await dispatchAiws(registry, {
        op: 'bind',
        id: request.id,
        version: 1,
        binding: { target: value },
      }),
      { target },
    )
  }
  for (
    const args of [
      { target: 'user/app/bob/project/releases/' },
      { target: 'user/app/alice/other/releases/' },
      { appid: 'app' },
      { limit: 0 },
      { limit: 101 },
    ]
  ) {
    await assertRejects(
      () => dispatchAiws(registry, { ...request, args }, clients),
      'SCHEMA_VALIDATION_FAILED',
    )
  }
  await assertRejects(
    () => dispatchAiws(registry, { ...request, binding: {} }, clients),
    'SCHEMA_VALIDATION_FAILED',
  )
  for (
    const prefix of [
      'releases-old/',
      'releases/../outside',
      'releases/%2e%2e/',
      'releases//',
      '/outside',
      'other/',
    ]
  ) {
    await assertRejects(
      () => dispatchAiws(registry, { ...request, args: { prefix } }, clients),
      'RESOURCE_SCOPE',
    )
  }
  await assertRejects(
    () => dispatchAiws(registry, { ...request, args: { start_after: 'private/a' } }, clients),
    'RESOURCE_SCOPE',
  )
  assertEquals(calls, [])
  const result = await dispatchAiws(registry, request, clients)
  assertEquals(result, { items: [{ key: 'releases/a', size: 12 }], common_prefixes: [] })
  assertEquals(await checked(request, result), result)
  assertEquals(calls, [['nfs-server', 'bucket.list_objects', {
    bucket_id: 'user/app/alice/project',
    prefix: 'releases/',
    limit: 20,
  }]])
  await assertRejects(
    () => checked(request, { items: [{ key: 'releases-old/leak' }] }),
    'INVALID_SERVICE_RESPONSE',
  )
  await assertRejects(
    () => checked(request, { items: [{ key: 'releases/a', bucket_id: 'user/app/bob/project' }] }),
    'INVALID_SERVICE_RESPONSE',
  )
})

Deno.test('task.get reveals progress for the bound task and explicitly permitted direct children only', async () => {
  const registry = createAiwsRegistry()
  const request = {
    ...call,
    id: 'task.get',
    trigger: 'schedule',
    binding: { task_id: 't-parent', children: ['t-approved'] },
    args: {},
  }
  const { clients, calls } = mock({
    task: {
      task_id: 't-parent',
      phase: 'Running',
      input: { token: 'not returned' },
      progress: { message: 'secret', items: { completed: 4, total: 10 } },
    },
  })
  await assertRejects(
    () => dispatchAiws(registry, { ...request, args: { child: 'other' } }, clients),
    'RESOURCE_SCOPE',
  )
  await assertRejects(
    () => dispatchAiws(registry, { ...request, args: { task_id: 'any' } }, clients),
    'SCHEMA_VALIDATION_FAILED',
  )
  assertEquals(calls, [])
  const result = await dispatchAiws(registry, request, clients)
  assertEquals(result, {
    task: {
      task_id: 't-parent',
      phase: 'Running',
      progress: { items: { completed: 4, total: 10 } },
    },
  })
  assertEquals(await checked(request, result), result)
  assertEquals(calls, [['task-manager', 'get_task', { task_id: 't-parent' }]])
  const child = { ...request, args: { child: 't-approved' } }
  const raw = {
    task_id: 't-approved',
    parent_id: 't-parent',
    phase: 'Running',
    progress: 50,
    private: 'hidden',
  }
  const permitted = mock({ task: raw })
  const progress = await dispatchAiws(registry, child, permitted.clients)
  assertEquals(await checked(child, progress), progress)
  assertEquals(progress, {
    task: {
      task_id: 't-approved',
      parent_id: 't-parent',
      phase: 'Running',
      progress: { percent: 50 },
    },
  })
  await assertRejects(
    () => checked(child, { task: { ...raw, parent_id: 'elsewhere' } }),
    'RESOURCE_SCOPE',
  )
  assertEquals(permitted.calls, [['task-manager', 'get_task', { task_id: 't-approved' }]])
})

Deno.test('device jobs carry structured approved data and cannot execute as Zone service commands', async () => {
  const registry = createAiwsRegistry()
  const binding = {
    runtime_id: 'gh',
    profile_id: 'project',
    account: 'qa',
    repos: ['acme/app'],
    isolated: false,
    node_did: 'did:web:ood',
  }
  const check = {
    id: 'github.pull',
    version: 1,
    trigger: 'schedule',
    binding,
    args: { repo: 'acme/app', number: 123 },
  }
  const plan = {
    ...check,
    op: 'plan',
    workspace_id: call.workspace_id,
    run_id: call.run_id,
    operation_id: call.operation_id,
    identity,
  }
  const { clients, calls } = mock({})
  await assertRejects(
    () => dispatchAiws(registry, { ...call, ...check }, clients),
    'COMMAND_DENIED',
  )
  for (const args of [{ ...check.args, detail: true }, { ...check.args, repo: 'elsewhere/app' }]) {
    await assertRejects(
      () => dispatchAiws(registry, { ...check, op: 'validate', args }, clients),
      'COMMAND_DENIED',
    )
    await assertRejects(() => dispatchAiws(registry, { ...plan, args }, clients), 'COMMAND_DENIED')
  }
  await assertRejects(
    () => dispatchAiws(registry, { ...plan, args: { ...check.args, argv: ['bad'] } }, clients),
    'SCHEMA_VALIDATION_FAILED',
  )
  const { job, imports } = await dispatchAiws(registry, plan, clients) as {
    job: Fields
    imports: unknown[]
  }
  assertEquals(imports, [])
  assertEquals(job.args, check.args)
  assertEquals(job.operation_id, call.operation_id)
  assert(!('token' in job) && !('cmd' in job) && !('argv' in job))
  assertEquals(calls, [])
})

Deno.test('coding.worktree imports one github.bundle per repository on a managed node', async () => {
  const registry = createAiwsRegistry()
  const id = 'coding.worktree'
  const contract = registry.aiwsCatalog().find((c) => c.id === id)
  assert(contract)
  assertEquals([contract.version, contract.effect, contract.triggers, contract.max_calls], [
    1,
    'execute',
    ['manual'],
    1,
  ])
  const repos = ['app', 'lib'].map((name, i) => {
    const digest = String(i).repeat(64)
    return {
      name,
      repo: 'acme/' + name,
      base: 'main',
      sha: digest.slice(0, 40),
      artifact: { id: digest, sha256: digest },
    }
  })
  const request = {
    op: 'plan',
    id,
    version: 1,
    trigger: 'manual',
    identity,
    workspace_id: call.workspace_id,
    run_id: call.run_id,
    operation_id: call.operation_id,
    binding: {
      runtime_id: 'dev',
      profile_id: 'aiws-ws-' + 'a'.repeat(32),
      node_did: 'did:web:ood',
      account: 'developer',
      isolated: false,
      repos: repos.map((r) => r.repo),
    },
    args: { mode: 'plan', task: 'fix-app', primary: 'app', repos, tool: 'codex', prompt: 'Plan' },
  }
  const { job, imports } = await dispatchAiws(registry, request) as {
    job: Fields
    imports: unknown[]
  }
  assertEquals(job.args, request.args)
  assertEquals(imports, repos.map(({ artifact }) => ({ ...artifact, producer: 'github.bundle' })))
  const result = { device: 'dev', directory: 'tasks/fix-app', text: 'A plan' }
  assertEquals(await checked(request, result), result)
  await assertRejects(
    () => checked(request, { ...result, script: 'untrusted' }),
    'SCHEMA_VALIDATION_FAILED',
  )
})

Deno.test('preview validates a public schema without invoking its handler or obtaining a session', async () => {
  const registry = createAiwsRegistry()
  const preview = { op: 'preview', id: 'bucket.ls', version: 1, args: { limit: 2 }, max_calls: 1 }
  let effects = 0
  registry.get('bucket', 'ls').handler = () => {
    effects++
    return Promise.resolve({})
  }
  assertEquals(await dispatchAiws(registry, preview), { simulated: true })
  await assertRejects(() => dispatchAiws(registry, { ...preview, version: 2 }), 'COMMAND_VERSION')
  await assertRejects(
    () => dispatchAiws(registry, { ...preview, max_calls: 999 }),
    'COMMAND_DENIED',
  )
  await assertRejects(
    () => dispatchAiws(registry, { ...preview, args: { argv: [] } }),
    'SCHEMA_VALIDATION_FAILED',
  )
  assertEquals(effects, 0)
})

Deno.test('Project planning passes only declared bundles and accepts each project receipt', async () => {
  const registry = createAiwsRegistry()
  const id = 'coding.project'
  const contract = registry.aiwsCatalog().find((entry) => entry.id === id)
  assert(contract)
  assertEquals([contract.version, contract.effect, contract.triggers, contract.max_calls], [
    1,
    'execute',
    ['manual'],
    40,
  ])
  const repo = 'acme/app'
  const sha = 'a'.repeat(40)
  const input = { id: 'a'.repeat(64), sha256: 'a'.repeat(64) }
  const artifact = { id: 'b'.repeat(64), sha256: 'b'.repeat(64) }
  const branch = 'feature/demo'
  const main = { name: 'app', repo, base: 'main', sha, role: 'write', branch }
  const other = { name: 'lib', repo: 'acme/lib', base: 'dev', sha, role: 'read' }
  const args = {
    mode: 'plan',
    version: 'v1',
    primary: 'app',
    task: 'demo',
    worktree: 'todo-1',
    entry: sha,
    repos: [{ ...main, head: sha, artifact: input }, other],
  }
  const request = {
    op: 'plan',
    id,
    version: 1,
    trigger: 'manual',
    identity,
    workspace_id: call.workspace_id,
    run_id: call.run_id,
    operation_id: call.operation_id,
    binding: {
      runtime_id: 'dev',
      profile_id: 'dev',
      executor_id: 'dev',
      account: 'developer',
      isolated: true,
      repos: [repo, other.repo],
    },
    args,
  }
  const planned = await dispatchAiws(registry, request) as Fields
  assertEquals(planned.imports, [{ ...input, producer: 'github.bundle' }])
  const layout = {
    device: 'dev',
    runtime: 'dev',
    directory: '/root-of-project/demo',
    cwd: '.',
    repos: [main, other],
  }
  assertEquals(await checked(request, layout), layout)
  for (const project of [true, false]) {
    const accepted = await dispatchAiws(registry, {
      ...request,
      id: 'github.accept',
      binding: { ...request.binding, isolated: false, executor_id: 'ood' },
      args: { repo, branch, old: sha, head: 'b'.repeat(40), artifact, project },
    }) as Fields
    assertEquals(accepted.imports, [{
      ...artifact,
      producer: project ? 'coding.project' : 'coding.develop',
    }])
  }
})
