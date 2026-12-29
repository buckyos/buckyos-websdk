import { type Binding, validateJob, validateResult } from '../runtime/aiws_device.ts'
import { matchesJobProfile } from '../runtime/aiws_job.ts'
import { assert, assertEquals, assertRejects } from './test_helpers.ts'

const repo = 'acme/app'
const sha = 'a'.repeat(40)
const binding = {
  runtime_id: 'rt-dev',
  executor_id: 'dev',
  profile_id: 'aiws',
  account: 'developer',
  repos: ['Acme/App'],
  isolated: false,
}
const job = {
  id: 'github.status',
  version: 1,
  binding,
  trigger: 'manual',
  identity: 'did:web:agent.example.com',
  workspace_id: 'ws',
  run_id: 'run',
  operation_id: 'op',
  args: { repo, base: 'main' },
}
const artifact = { id: 'a'.repeat(64), sha256: 'a'.repeat(64) }

Deno.test('Device jobs repeat the resource, account, schedule and parameter checks', async () => {
  assertEquals(validateJob(job).binding.repos, [repo])
  for (
    const patch of [
      { id: 'executor.exec' },
      { version: 2 },
      { env: { PATH: '/tmp' } },
      { binding: { ...binding, account: 'root' } },
      { binding: { ...binding, isolated: true } },
      { args: { ...job.args, repo: 'acme/app-2' } },
      { args: { ...job.args, argv: ['git'] } },
      { args: { ...job.args, base: 'a/../b' } },
      { args: { ...job.args, base: '--help' } },
      { id: 'github.pull', trigger: 'schedule', args: { repo, number: 1, detail: true } },
      {
        id: 'github.prepare',
        trigger: 'schedule',
        args: { repo, base: 'main', branch: 'feature' },
      },
      {
        id: 'github.issue',
        args: {
          repo,
          key: 'delivery',
          title: 'A',
          body: 'B',
          links: ['https://github.com/acme/app-2/pull/1'],
        },
      },
    ]
  ) await assertRejects(() => validateJob({ ...job, ...patch }))
})

Deno.test('Coding jobs require one authorized device, pinned branches and digest references', async () => {
  const repoData = {
    repo,
    name: 'app',
    base: 'main',
    sha,
    branches: [{ branch: 'test', head: sha }],
    artifact,
  }
  const isolated = { ...binding, isolated: true }
  const target = {
    ...job,
    id: 'coding.verify',
    binding: isolated,
    args: { primary: 'app', repos: [repoData] },
  }
  const { executor_id, ...profile } = isolated
  const node = { ...profile, node_did: 'did:web:ood.example.com' }
  for (const device of [isolated, node]) {
    const request = { ...target, binding: device }
    const validated = validateJob(request)
    assertEquals(validated.binding, { ...device, repos: [repo] })
    assertEquals(validated.args, target.args)
    await assertRejects(() => validateJob({ ...request, trigger: 'schedule' }), 'COMMAND_DENIED')
    await assertRejects(
      () => validateJob({ ...target, binding: { ...device, isolated: false } }),
      'COMMAND_DENIED',
    )
  }
  for (const invalid of [profile, { ...node, executor_id }, { ...node, account: 'root' }]) {
    await assertRejects(() => validateJob({ ...target, binding: invalid }), 'COMMAND_DENIED')
  }
  for (
    const extra of [
      { repo: 'acme/mirror' },
      { branches: [] },
      { branches: [{ branch: '-x', head: sha }] },
      { sha: 'z'.repeat(40) },
      { script: 'go' },
      { path: '/home' },
      { artifact: { ...artifact, sha256: 'b'.repeat(64) } },
      { artifact: { ...artifact, path: '../other' } },
    ]
  ) {
    await assertRejects(() =>
      validateJob({ ...target, args: { ...target.args, repos: [{ ...repoData, ...extra }] } })
    )
  }
})

Deno.test('Worktree jobs validate task names, pinned repos and mode-specific arguments', async () => {
  const request = {
    ...job,
    id: 'coding.worktree',
    binding: { ...binding, isolated: true, repos: [repo, 'acme/lib'] },
  }
  const app = { name: 'App_1', repo, base: 'main', sha, artifact }
  const lib = { ...app, name: 'lib', repo: 'acme/lib', base: 'stable' }
  const common = { task: 'fix-123', primary: app.name, repos: [lib, app] }
  const plan = { ...common, mode: 'plan', tool: 'codex', prompt: 'Plan' }
  const worktree = 'todo_1'
  const branch = 'feature/fix-123'
  const develop = { ...common, mode: 'develop', hook: 'setup', worktree, branch, head: sha }
  for (const args of [plan, develop, { ...develop, resume: 'dev' }]) {
    assertEquals(validateJob({ ...request, args }).args, args)
  }
  await assertRejects(() => validateJob({ ...request, args: plan, trigger: 'schedule' }))
  const reject = (args: unknown) => assertRejects(() => validateJob({ ...request, args }))
  for (
    const name of [
      'Fix',
      '修复',
      '1fix',
      '-fix',
      'fix-',
      'a_b',
      '../dir',
      'nul',
      'com1',
      'a'.repeat(49),
    ]
  ) {
    await reject({ ...plan, task: name })
    await reject({ ...develop, hook: name })
  }
  for (const name of ['a.b', '../lib', '_lib', 'CON', 'lpT9', 'app_1', 'a'.repeat(41)]) {
    await reject({ ...plan, repos: [app, { ...lib, name }] })
  }
  for (
    const extra of [
      { repo: 'acme/outside' },
      { repo: 'ACME/APP' },
      { sha: 'x'.repeat(40) },
      { artifact: { ...artifact, id: 'b'.repeat(64) } },
      { branches: [] },
    ]
  ) await reject({ ...plan, repos: [app, { ...lib, ...extra }] })
  for (
    const args of [
      { ...common, mode: 'plan', tool: 'codex' },
      { ...common, mode: 'plan', prompt: 'Plan' },
      { ...plan, prompt: '  ' },
      { ...plan, worktree },
      { ...plan, branch },
      { ...plan, head: sha },
      { ...plan, resume: 'dev' },
      { ...plan, script: 'echo test' },
      { ...plan, primary: 'unknown' },
      { ...common, mode: 'develop', branch, head: sha },
      { ...common, mode: 'develop', worktree, head: sha },
      { ...common, mode: 'develop', worktree, branch },
      { ...develop, branch: app.base },
      { ...develop, tool: 'claude' },
      { ...develop, prompt: '' },
      { ...develop, worktree: '../tmp' },
    ]
  ) await reject(args)
  const baseline = { ...job, id: 'github.bundle', args: { ...job.args, branches: [] } }
  assertEquals(validateJob(baseline).args, baseline.args)
  await assertRejects(() => validateJob({ ...baseline, args: job.args }))
})

Deno.test('Only a managed node coding profile may run coding as the shared user', async () => {
  const { executor_id, ...profile } = binding
  const node = {
    ...profile,
    node_did: 'did:web:ood.example.com',
    profile_id: 'aiws-ws-' + 'b'.repeat(32),
  }
  const request = {
    ...job,
    id: 'coding.analyze',
    args: { tool: 'codex', prompt: 'Review' },
    binding: node,
  }
  const shared = validateJob(request)
  assertEquals(shared.binding.isolated, false)
  assertEquals(matchesJobProfile(shared, 'coding', '0'), true)
  assertEquals(matchesJobProfile(shared, 'coding', '1'), false)
  assertEquals(matchesJobProfile(shared, 'coding', undefined), false)
  assertEquals(matchesJobProfile(shared, 'github', '0'), false)
  assertEquals(matchesJobProfile(shared, undefined, '0'), false)
  await assertRejects(() => validateJob({ ...request, trigger: 'schedule' }), 'COMMAND_DENIED')
  for (
    const invalid of [
      { ...profile, executor_id, profile_id: node.profile_id },
      { ...node, profile_id: node.profile_id.slice(0, -1) },
      { ...node, account: 'root' },
    ]
  ) {
    await assertRejects(() => validateJob({ ...request, binding: invalid }), 'COMMAND_DENIED')
  }
  const github = validateJob({ ...job, binding: node })
  assertEquals(matchesJobProfile(github, 'coding', '0'), false)
  assertEquals(matchesJobProfile(github, undefined, '0'), true)
  const isolated = validateJob({ ...request, binding: { ...node, isolated: true } })
  assertEquals(matchesJobProfile(isolated, 'coding', '0'), false)
  assertEquals(matchesJobProfile(isolated, undefined, '1'), true)
})

async function deviceRunner(home: string) {
  const options = {
    cwd: home,
    clearEnv: true,
    env: {
      HOME: home,
      PATH: home + '/bin',
      DENO_NO_UPDATE_CHECK: '1',
      AIWS_WORKSPACES: job.workspace_id,
      AIWS_REPOS: repo,
    },
  }
  const user = await new Deno.Command(Deno.execPath(), {
    ...options,
    args: [
      'eval',
      '--no-config',
      'import {userInfo} from "node:os"; console.log(userInfo().username)',
    ],
  }).output()
  assertEquals(user.code, 0)
  const account = new TextDecoder().decode(user.stdout).trim()
  await Deno.mkdir(options.env.PATH)
  const execute = async (id: string, args: unknown, device: Binding = binding) => {
    const child = new Deno.Command(Deno.execPath(), {
      ...options,
      env: {
        ...options.env,
        AIWS_ISOLATED: device.isolated ? '1' : '0',
        ...(id.startsWith('coding.') && !device.isolated ? { AIWS_JOB_KIND: 'coding' } : {}),
      },
      args: [
        'run',
        '--no-config',
        '--no-remote',
        '--no-npm',
        '--allow-read',
        '--allow-write',
        '--allow-env',
        '--allow-run',
        '--allow-sys',
        new URL('../runtime/aiws_job.ts', import.meta.url).href,
      ],
      stdin: 'piped',
      stdout: 'piped',
    }).spawn()
    const input = {
      ...job,
      id,
      operation_id: crypto.randomUUID(),
      binding: { ...device, account },
      args,
    }
    const writer = child.stdin.getWriter()
    await writer.write(new TextEncoder().encode(JSON.stringify(input)))
    await writer.close()
    const output = await child.output()
    assertEquals(output.code, 0)
    return JSON.parse(new TextDecoder().decode(output.stdout))
  }
  return { account, execute }
}

Deno.test('Issue offsets accept zero and reject unsafe, fractional and negative values', async () => {
  const request = { ...job, id: 'github.issues', trigger: 'schedule' }
  for (const args of [{ repo }, { repo, offset: 0 }, { repo, offset: Number.MAX_SAFE_INTEGER }]) {
    assertEquals(validateJob({ ...request, args }).args, args)
  }
  for (const offset of [-1, 0.5, '1', null, Number.MAX_SAFE_INTEGER + 1]) {
    await assertRejects(() => validateJob({ ...request, args: { repo, offset } }))
  }
})

Deno.test('Issue scans resume by row within byte-limited and full GitHub pages', async () => {
  if (Deno.build.os === 'windows') return
  const home = await Deno.makeTempDir()
  try {
    const { account, execute } = await deviceRunner(home)
    if (account === 'root') return
    const gh = `#!/bin/sh
case "$1" in
  repo) echo '{"id":"R_app","hasIssuesEnabled":true}' ;;
  api)
    [ "$3" = --jq ] || exit 1
    echo "$2" >> calls
    case "$2" in
      *'&page=1') /bin/cat first ;;
      *'&page=2') /bin/cat second ;;
      *) exit 2 ;;
    esac ;;
  *) exit 3 ;;
esac`
    await Deno.writeTextFile(home + '/bin/gh', gh, { mode: 0o700 })
    const since = '2026-01-01T00:00:00Z'
    const scan = async (count: number, body: string, incremental: boolean) => {
      const rows = Array.from({ length: count }, (_, i) => ({
        number: i + 1,
        title: '日志',
        state: 'open',
        updated_at: since,
        body: i === 1 ? '' : body,
        author: 'dev',
        html_url: 'https://github.com/' + repo + '/issues/' + (i + 1),
        pull: i === 1,
      }))
      const lines = rows.map((row) => JSON.stringify(row))
      await Deno.writeTextFile(home + '/first', lines.slice(0, 100).join('\n'))
      await Deno.writeTextFile(home + '/second', lines.slice(100).join('\n'))
      await Deno.writeTextFile(home + '/calls', '')
      const expected: string[] = []
      const state = incremental ? 'all&since=' + since : 'open'
      let offset = 0
      for (;;) {
        const page = Math.floor(offset / 100) + 1
        expected.push(
          `repos/${repo}/issues?state=${state}&sort=updated&direction=asc&per_page=100&page=${page}`,
        )
        const reply = await execute('github.issues', {
          repo,
          ...(incremental ? { since } : {}),
          ...(incremental || offset ? { offset } : {}),
        })
        assert(reply.ok, reply.error?.message)
        const { id, items, truncated } = reply.result
        assertEquals(id, 'R_app')
        assert(new TextEncoder().encode(JSON.stringify(reply)).byteLength <= 256 * 1024)
        assertEquals(items, rows.slice(offset, offset + items.length))
        offset += items.length
        if (!truncated) break
        assert(items.length > 0 && offset <= count)
      }
      assertEquals(offset, count)
      assertEquals(await Deno.readTextFile(home + '/calls'), expected.join('\n') + '\n')
      return expected.length
    }
    assertEquals(await scan(100, 'short', false), 2)
    assert(await scan(103, '文'.repeat(6000), true) > 2)
  } finally {
    await Deno.remove(home, { recursive: true })
  }
})

Deno.test('Managed coding jobs prefer PATH, then local tools, and report missing tools', async () => {
  if (Deno.build.os === 'windows') return
  const home = await Deno.makeTempDir()
  const bin = home + '/bin'
  const local = home + '/.local/bin'
  try {
    const { account, execute } = await deviceRunner(home)
    if (account === 'root') return
    await Deno.mkdir(local, { recursive: true })
    const run = (tool: string, isolated = false) =>
      execute('coding.analyze', { tool, prompt: 'Review\n' }, {
        ...binding,
        executor_id: undefined,
        isolated,
        node_did: 'did:web:ood.example.com',
        profile_id: 'aiws-ws-' + 'a'.repeat(32),
      })
    for (const tool of ['codex', 'claude']) {
      const missing = await run(tool)
      assertEquals(missing.error.code, 'JOB_FAILED')
      assertEquals(missing.error.message.includes(tool), true)
      assertEquals(missing.error.message.includes(home), false)
      for (const dir of [local, bin]) {
        const reply = dir === local ? 'local' : 'node'
        const script = tool === 'codex'
          ? `while [ "$#" -gt 1 ] && [ "$1" != --output-last-message ]; do shift; done
printf ${reply} > "$2"`
          : `echo '{"result":"${reply}"}'`
        await Deno.writeTextFile(dir + '/' + tool, '#!/bin/sh\nread -r prompt\n' + script, {
          mode: 0o700,
        })
        assertEquals((await run(tool)).result.text, reply)
        if (dir === local) assertEquals((await run(tool, true)).error.code, 'JOB_FAILED')
      }
    }
  } finally {
    await Deno.remove(home, { recursive: true })
  }
})

Deno.test('Device results cannot introduce undeclared fields or omit artifact digests', async () => {
  validateResult('github.bundle', { sha, artifact })
  await assertRejects(() => validateResult('github.bundle', { sha, artifact: { id: artifact.id } }))
  await assertRejects(() => validateResult('github.bundle', { sha, artifact, token: 'x' }))
  await assertRejects(() =>
    validateResult('github.bundle', { sha, artifact: { ...artifact, sha256: 'b'.repeat(64) } })
  )
})

Deno.test('Project jobs bind the source, scope, roles and manual operation to the device', async () => {
  const request = {
    ...job,
    id: 'coding.project',
    binding: { ...binding, isolated: true, repos: [repo, 'acme/lib'] },
  }
  const main = { name: 'app', base: 'main', repo, sha, artifact }
  const lib = { ...main, name: 'lib', repo: 'acme/lib', role: 'read' }
  const source = { primary: 'app', version: 'v1', repos: [main] }
  const preview = { ...source, mode: 'preview' }
  const write = { ...main, role: 'write', branch: 'feat/dev', head: sha }
  const dev = {
    ...source,
    entry: sha,
    start: '.',
    mode: 'develop',
    repos: [write, lib],
    task: 'dev',
    worktree: 'todo-1',
    tool: 'codex',
    os: 'linux',
    prompt: 'run',
  }
  for (const args of [preview, { ...preview, entry: sha }, dev]) {
    assertEquals(validateJob({ ...request, args }).args, args)
    await assertRejects(() => validateJob({ ...request, args, trigger: 'schedule' }))
  }
  for (
    const args of [
      { ...preview, entry: 'b'.repeat(40) },
      { ...preview, repos: [write] },
      { ...preview, description: 'x' },
      { ...dev, task: '../other' },
      { ...dev, start: '../app' },
      { ...dev, mode: 'reclaim' },
      { ...dev, expected: 'other', resume: 'here' },
      { ...dev, repos: [write, { ...lib, repo: 'acme/unlisted' }] },
      { ...dev, repos: [write, { ...lib, repo: 'Acme/App' }] },
      { ...dev, repos: [write, { ...lib, branch: 'feat/dep' }] },
      { ...dev, repos: [write, { ...lib, sha: 'z'.repeat(40) }] },
      { ...dev, repos: [write, { ...lib, role: 'skip' }] },
    ]
  ) await assertRejects(() => validateJob({ ...request, args }))
  const result = { runtime: 'rt', device: 'dev', directory: '/app', cwd: '.', repos: [write] }
  validateResult(request.id, result)
  await assertRejects(() =>
    validateResult(request.id, {
      ...result,
      repos: [{ ...write, artifact: { ...artifact, id: 'b'.repeat(64) } }],
    })
  )
  const prepare = { ...job, id: 'github.prepare' }
  const args = { repo, base: 'main', branch: 'feat/one' }
  for (const partial of [{ sha }, { key: 'id' }, { probe: true }]) {
    await assertRejects(() => validateJob({ ...prepare, args: { ...args, ...partial } }))
  }
  validateJob({ ...prepare, args: { ...args, key: 'id', sha, probe: true } })
})
