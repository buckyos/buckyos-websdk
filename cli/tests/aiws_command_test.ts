import './setup.ts'
import { aiwsError, dispatchAiws } from '../core/aiws_command.ts'
import { createRegistry } from '../core/app.ts'
import type { ServiceClientRegistry } from '../core/runtime.ts'
import { assert, assertEquals, assertRejects, jwt } from './test_helpers.ts'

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
  operation_id: 'op_1',
  zone: 'did:web:example.com',
  endpoint: 'http://127.0.0.1:3180',
  identity,
  agent_id,
  token: jwt(app),
}
const info = { ...call, name: 'system.info', args: {} }
const releases = 'obj://bucket/user/app/alice/project/releases/'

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

Deno.test('the catalog is four commands with a name, a summary and the format of their arguments', async () => {
  const registry = createRegistry()
  const catalog = await dispatchAiws(registry, { op: 'catalog' }) as Fields[]
  assertEquals(catalog.map((c) => c.name), ['bucket.ls', 'system.info', 'task.get', 'file.copy'])
  for (const contract of catalog) {
    assertEquals(Object.keys(contract).sort(), ['input_schema', 'name', 'summary'])
  }
  assertEquals(catalog[0].input_schema, registry.get('bucket', 'ls').inputSchema)
})

Deno.test('other CLI commands stay out of reach and never run', async () => {
  const registry = createRegistry()
  const { clients, calls } = mock({})
  for (
    const name of ['executor.exec', 'bucket.get', 'bucket.put', 'obj.call', 'aiws.macro', '*', 'gh']
  ) {
    await assertRejects(
      () => dispatchAiws(registry, { op: 'preview', name, args: {} }),
      'COMMAND_DENIED',
    )
    await assertRejects(() => dispatchAiws(registry, { ...info, name }, clients), 'COMMAND_DENIED')
  }
  await assertRejects(
    () => dispatchAiws(registry, { ...info, name: 'file.copy' }, clients),
    'COMMAND_DENIED',
  )
  assertEquals(calls, [])
})

Deno.test('a preview checks the arguments without a session or a call', async () => {
  const registry = createRegistry()
  const preview = (name: string, args: Fields) => dispatchAiws(registry, { op: 'preview', name, args })
  const copy = { from: { runtime: 'build', path: 'out/app.zip' }, to: { path: 'incoming/app.zip' } }
  assertEquals(await preview('bucket.ls', { target: releases, limit: 5 }), { simulated: true })
  assertEquals(await preview('file.copy', copy), { simulated: true })
  assertEquals(await preview('file.copy', { ...copy, sha256: 'a'.repeat(64) }), { simulated: true })
  for (
    const [name, args] of [
      ['bucket.ls', { target: releases, prefix: 'x' }],
      ['task.get', {}],
      ['file.copy', { from: copy.from }],
      ['file.copy', { ...copy, sha256: 'abc' }],
      ['file.copy', { ...copy, max_bytes: 10 }],
    ] as [string, Fields][]
  ) {
    await assertRejects(() => preview(name, args), 'SCHEMA_VALIDATION_FAILED')
  }
})

Deno.test('a command takes the arguments of the CLI and answers what the CLI answers', async () => {
  const registry = createRegistry()
  const page = { items: [{ key: 'releases/a', size: 12, metadata: { note: 'kept' } }] }
  const listed = mock(page)
  assertEquals(
    await dispatchAiws(
      registry,
      { ...call, name: 'bucket.ls', args: { target: releases, limit: 20 } },
      listed.clients,
    ),
    page,
  )
  assertEquals(listed.calls, [['nfs-server', 'bucket.list_objects', {
    bucket_id: 'user/app/alice/project',
    prefix: 'releases/',
    limit: 20,
  }]])
  const task = mock({ task: { task_id: 't-1', phase: 'running' }, tasks: [] })
  assertEquals(
    await dispatchAiws(registry, { ...call, name: 'task.get', args: { task_id: 't-1' } }, task.clients),
    { task: { task_id: 't-1', phase: 'running' }, children: { items: [], next_cursor: null } },
  )
})

Deno.test('only the session of the executing Agent is used', async () => {
  const registry = createRegistry()
  const { clients, calls } = mock({ version: '0.7.1' })
  assertEquals(await dispatchAiws(registry, info, clients), { version: '0.7.1' })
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
  await assertRejects(
    () => dispatchAiws(registry, { ...info, endpoint: 'http://127.0.0.1:3180/kapi' }, clients),
    'COMMAND_DENIED',
  )
  assertEquals(calls.length, 1)
  await assertRejects(
    () => dispatchAiws(registry, info, mock({ version: 'v'.repeat(1024 * 1024) }).clients),
    'RESULT_TOO_LARGE',
  )
  const denied = aiwsError(new Error('permission denied: user secret ' + call.token))
  assertEquals(denied.error.code, 'PERMISSION_DENIED')
  assert(!JSON.stringify(denied).includes(call.token))
})

Deno.test('a command sends one kRPC request to the supplied Zone gateway', async () => {
  const received: unknown[] = []
  const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen: () => {} }, async (req) => {
    const body = await req.json()
    received.push([new URL(req.url).pathname, body.method, body.sys.slice(1)])
    return Response.json({ sys: [body.sys[0]], result: { version: '0.7.1' } })
  })
  try {
    const endpoint = 'http://127.0.0.1:' + server.addr.port
    assertEquals(await dispatchAiws(createRegistry(), { ...info, endpoint }), { version: '0.7.1' })
    assertEquals(received, [['/kapi/control-panel', 'system.buckyos_info.get', [
      call.token,
      call.operation_id,
    ]]])
  } finally {
    await server.shutdown()
  }
})

Deno.test('a refusal of the service keeps its code and its message without credentials', async () => {
  const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen: () => {} }, async (req) => {
    const body = await req.json()
    return Response.json({
      sys: [body.sys[0]],
      error: 'permission_denied: release bucket, token ' + call.token,
      code: 'access_denied',
      data: { session_token: call.token },
    })
  })
  try {
    const endpoint = 'http://127.0.0.1:' + server.addr.port
    const failure = await dispatchAiws(createRegistry(), {
      ...call,
      endpoint,
      name: 'bucket.ls',
      args: { target: releases },
    }).catch(aiwsError)
    assertEquals(failure, {
      ok: false,
      error: {
        code: 'access_denied',
        message: 'permission_denied: release bucket, token [REDACTED_TOKEN]',
      },
    })
  } finally {
    await server.shutdown()
  }
})
