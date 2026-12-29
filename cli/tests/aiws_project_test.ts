import { createHash } from 'node:crypto'
import { userInfo } from 'node:os'
import { assert, assertEquals, assertRejects } from './test_helpers.ts'

const file = new URL('../runtime/aiws_job.ts', import.meta.url).href
const hash = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex')
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes).trim()
const ignore = Deno.build.os !== 'linux' ||
  (await Deno.permissions.query({ name: 'run', command: 'git' })).state !== 'granted' ||
  userInfo().uid === 0
const script = `#!/usr/bin/python3
import json, os, sys
a = json.load(sys.stdin)
assert not os.path.exists("/home")
assert not os.environ.get('GH_TOKEN')
assert open('AGENTS.md').read().startswith('instruction')
if a['phase']=='apply':
    assert os.path.exists(a['root']+'/app/README')
    sys.exit(0)
if len(sys.argv)>1:
    assert sys.argv[1]==a['task']
    assert a['description']=='joint'
    repos = a['repos']
    for r in repos:
        if r['role']=='write':
            r['branch']='feature/'+sys.argv[1]
else:
    repos = [dict(repo='org/'+n, name=n, base='main', role='write' if n in ['app','sdk'] else 'read') for n in ['app','sdk','lib','unused']]
print(json.dumps(dict(repos=repos, cwd='.')))
`

const executor = `#!/bin/sh
set -eu
grep instruction >/dev/null
test ! -e "$HOME/.config/gh/permission-test"
printf "%s\\n" "$PWD" >> "$HOME/calls"
while [ "$1" != --output-last-message ]; do shift; done
if [ -e lib/README ]; then
  if echo overwrite > lib/README; then exit 1; fi
  if [ ! -d unused ] && mkdir -p unused; then exit 1; fi
  if echo overwrite > app/.git; then exit 1; fi
  common=$(git -C app rev-parse --git-common-dir)
  if touch "$common/not-allowed"; then exit 1; fi
fi
if [ -e unused/README ]; then
  if echo overwrite > app/README; then exit 1; fi
else
  if [ -f "$HOME/wait" ]; then
    echo pending > app/scratch
    echo '{"status":"needs_input"}' > "$2"
    exit 0
  fi
  echo edited > app/README
  echo edited > sdk/README
fi
echo '{"status":"done","summary":"joint"}' > "$2"
`

async function fixture(dir: string, runtime = 'dev') {
  const cwd = runtime === 'dev' ? dir + '/device' : dir + '/.buckyos-aiws/managed/.buckyos-aiws'
  const env = {
    HOME: dir,
    PATH: dir + ':/usr/bin:/bin',
    LANG: 'C.UTF-8',
    AIWS_WORKSPACES: 'ws',
    AIWS_ISOLATED: '1',
    AIWS_REPOS: 'org/app,org/sdk,org/lib,org/unused,org/product',
  }
  await Deno.mkdir(cwd + '/artifacts', { recursive: true })
  await Deno.writeTextFile(dir + '/codex', executor, { mode: 0o700 })
  await Deno.mkdir(dir + '/.config/gh', { recursive: true })
  await Deno.writeTextFile(dir + '/.config/gh/permission-test', 'not available to project jobs')
  async function git(cwd: string, ...args: string[]) {
    const seen = await new Deno.Command('git', {
      args: ['-c', 'user.name=AIWS', '-c', 'user.email=test@example.org', ...args],
      cwd,
      env,
      clearEnv: true,
    }).output()
    assert(seen.success, decode(seen.stderr))
    return decode(seen.stdout)
  }
  async function repo(name: string, content?: string) {
    const root = dir + '/' + name
    await Deno.mkdir(root + '/.aiws', { recursive: true })
    await git(root, 'init', '--quiet', '--initial-branch', 'main')
    await Deno.writeTextFile(root + '/AGENTS.md', 'instruction for ' + name)
    await Deno.writeTextFile(root + '/README', name)
    if (name === 'app') {
      await Deno.writeTextFile(
        root + '/.aiws/verify.sh',
        `set -eu
test -f ../lib/README
if echo unexpected > ../lib/README; then exit 1; fi
test "$(cat ../lib/README)" = lib
`,
      )
    }
    if (content) await Deno.writeTextFile(root + '/.aiws/prepare', content, { mode: 0o700 })
    await git(root, 'add', '.')
    await git(root, 'commit', '--allow-empty', '-qm', 'seed')
    const sha = await git(root, 'rev-parse', 'HEAD')
    const repo = 'org/' + name
    const refs = ['refs/aiws/base/main', 'refs/aiws/source/' + hash(repo) + '/main']
    for (const ref of refs) await git(root, 'update-ref', ref, sha)
    const bundle = dir + '/' + crypto.randomUUID()
    await git(root, 'bundle', 'create', bundle, ...refs)
    const id = hash(await Deno.readFile(bundle))
    await Deno.rename(bundle, cwd + '/artifacts/' + id)
    return { name, repo, base: 'main', sha, artifact: { id, sha256: id } }
  }
  async function call(
    args: Record<string, unknown>,
    grants = env.AIWS_REPOS,
    identity = 'test',
    id = 'coding.project',
  ) {
    const op = crypto.randomUUID()
    const child = new Deno.Command(Deno.execPath(), {
      args: ['run', '--no-config', '-A', file],
      cwd,
      env,
      clearEnv: true,
      stdin: 'piped',
      stdout: 'piped',
      stderr: 'piped',
    }).spawn()
    const cmd = {
      id,
      version: 1,
      trigger: 'manual',
      identity,
      workspace_id: 'ws',
      operation_id: op,
      run_id: op,
      binding: {
        runtime_id: runtime,
        executor_id: 'exec',
        profile_id: 'coding',
        account: userInfo().username,
        repos: grants.split(','),
        isolated: true,
      },
      args: id === 'coding.project' ? { version: 'v1', primary: 'product', ...args } : args,
    }
    const writer = child.stdin.getWriter()
    await writer.write(new TextEncoder().encode(JSON.stringify(cmd)))
    await writer.close()
    const seen = await child.output()
    assert(seen.success, decode(seen.stderr))
    const response = JSON.parse(decode(seen.stdout))
    if (!response.ok) throw Error(response.error.message)
    return response.result
  }
  return { call, repo, git, cwd }
}

Deno.test({
  name: 'Product entry, shared versions, read-only analysis and multi-repository recovery',
  ignore,
  async fn() {
    const dir = await Deno.makeTempDir({ prefix: 'aiws project ' })
    try {
      const { call, repo, git } = await fixture(dir)
      const product = await repo('product', script)
      const preview = { mode: 'preview', repos: [product] }
      assertEquals((await call(preview)).approval, product.sha)
      const approved = { ...preview, entry: product.sha }
      assertEquals((await call(approved, 'org/product')).missing, [
        'org/app',
        'org/sdk',
        'org/lib',
        'org/unused',
      ])
      const layout = await call(approved)
      assertEquals(layout.cwd, '.')
      const source = [{ ...product, role: 'skip' }]
      for (const name of ['app', 'sdk', 'lib', 'unused']) {
        source.push({
          ...await repo(name),
          role: name === 'app' || name === 'sdk' ? 'write' : 'read',
        })
      }
      const sync = { entry: product.sha, mode: 'sync', start: '.', repos: source }
      const one = await call(sync)
      const two = await call({ ...sync, version: 'v2' })
      assert(one.directory.endsWith('/versions/v1/base'))
      assert(two.directory.endsWith('/versions/v2/base'))
      assertEquals(one.repos[1].cache, two.repos[1].cache)
      const plain = source.map(({ artifact: _artifact, ...r }) => r)
      const analysis = {
        mode: 'analyze',
        start: '.',
        entry: product.sha,
        repos: plain,
        tool: 'codex',
        prompt: 'read',
      }
      const parallel = await Promise.all([
        call(analysis),
        call(analysis),
        call(analysis, undefined, 'new-agent'),
      ])
      for (const result of parallel) assertEquals(result.directory, one.directory)
      const storage = dir + '/device/workspaces'
      await Deno.rename(storage, storage + '-unmounted')
      await assertRejects(() => call(analysis))
      await assertRejects(() => Deno.stat(storage))
      await Deno.rename(storage + '-unmounted', storage)
      await assertRejects(() => call({ ...analysis, expected: 'different-device' }))
      assertEquals(await git(one.repos[1].cache, 'branch', '--list'), '')
      const bad = await repo('product', script.replace('sys.exit(0)', 'sys.exit(2)'))
      await assertRejects(() =>
        call({ ...sync, entry: bad.sha, repos: [{ ...bad, role: 'skip' }, ...source.slice(1)] })
      )
      assertEquals((await call(analysis)).directory, one.directory)
      const task = {
        entry: product.sha,
        task: 'joint',
        worktree: 'stable-id',
        description: 'joint',
      }
      const selected = plain.map((r) => r.name === 'unused' ? { ...r, role: 'skip' } : r)
      const plan = await call({ ...task, mode: 'plan', repos: [source[0], ...selected.slice(1)] })
      assertEquals(plan.repos[1].branch, 'feature/joint')
      const repos = selected.map((r, i) => ({
        ...r,
        ...(r.role === 'write' ? { branch: 'feature/joint', head: r.sha } : {}),
        ...(r.name === 'unused' ? {} : { artifact: source[i].artifact }),
      }))
      const develop = {
        ...task,
        mode: 'develop',
        start: '.',
        repos,
        os: 'linux',
        tool: 'codex',
        prompt: 'edit',
      }
      const status = { ...task, start: '.', repos: repos.map(({ artifact: _artifact, ...r }) => r) }
      await assertRejects(() => call(develop, 'org/product,org/app'))
      await assertRejects(() =>
        call({
          ...develop,
          repos: repos.map((r) => r.name === 'sdk' ? { ...r, sha: product.sha } : r),
        })
      )
      assertEquals((await Deno.readTextFile(dir + '/calls')).trim().split('\n').length, 4)
      const occupied = plan.directory + '/sdk'
      const cache = one.repos[2].cache
      await git(cache, 'worktree', 'add', '--quiet', '--detach', occupied, source[2].sha)
      await Deno.remove(plan.directory, { recursive: true })
      await assertRejects(() => call(develop))
      const firstTree = await Deno.readTextFile(plan.directory + '/app/.git')
      for (const r of one.repos.slice(1, 3)) {
        assertEquals(
          await git(r.cache, 'branch', '--list', '--format=%(refname:short)'),
          'feature/joint',
        )
      }
      assertEquals((await Deno.readTextFile(dir + '/calls')).trim().split('\n').length, 4)
      await git(cache, 'worktree', 'prune', '--expire', 'now')
      await Deno.writeTextFile(dir + '/wait', '')
      const wait = await call(develop)
      const working = wait.directory
      assert(working.endsWith('/versions/v1/tasks/joint'))
      assertEquals(await Deno.readTextFile(working + '/app/.git'), firstTree)
      const upgraded = await repo(
        'product',
        script.replace('sys.exit(0)', "print('upgraded'); sys.exit(0)"),
      )
      await call({
        ...sync,
        entry: upgraded.sha,
        repos: [{ ...upgraded, role: 'skip' }, ...source.slice(1)],
      })
      await assertRejects(() => call(analysis))
      assertEquals(wait.repos[0].dirty, 1)
      await assertRejects(() => Deno.stat(working + '/unused'))
      await assertRejects(() => call({ ...status, mode: 'handoff' }))
      await git(working + '/app', 'add', 'scratch')
      await Deno.writeTextFile(working + '/app/README', 'unstaged')
      await Deno.writeTextFile(working + '/app/untracked', 'file')
      const before = await git(working + '/app', 'status', '--porcelain')
      assertEquals((await call({ ...develop, resume: 'dev' })).directory, working)
      assertEquals(await git(working + '/app', 'status', '--porcelain'), before)
      await Deno.remove(dir + '/wait')
      const done = await call(develop)
      assert(done.repos[0].artifact)
      assertEquals(done.repos[0].verified, true)
      assert(done.repos[1].artifact)
      assertEquals(done.repos[2].artifact, undefined)
      assertEquals(await Deno.readTextFile(working + '/lib/README'), 'lib')
      const calls = await Deno.readTextFile(dir + '/calls')
      assertEquals((await call(develop)).repos[0].head, done.repos[0].head)
      assertEquals(await Deno.readTextFile(dir + '/calls'), calls)
      await assertRejects(() => call({ ...status, mode: 'handoff' }))
      status.repos = status.repos.map((r) =>
        r.role === 'write'
          ? { ...r, head: done.repos.find((row: { name: string }) => row.name === r.name).head }
          : r
      )
      await assertRejects(() => call({ ...status, mode: 'reclaim' }))
      assert((await call({ ...status, mode: 'inspect' })).bytes > 0)
      await call({ ...status, mode: 'handoff' })
      await assertRejects(() => call(develop))
      const destination = dir + '/destination'
      const remote = await fixture(destination, 'other')
      const migrated: typeof repos = []
      for (const r of status.repos) {
        if (r.role === 'skip' && r.name !== 'product') {
          migrated.push(r)
          continue
        }
        const sourceRepo = source.find((s) => s.name === r.name)!
        let artifact = sourceRepo.artifact
        let bundle = dir + '/device/artifacts/' + artifact.id
        if (r.role === 'write') {
          const clone = dir + '/' + r.name
          await git(
            clone,
            'fetch',
            '--quiet',
            working + '/' + r.name,
            'refs/heads/feature/joint:refs/heads/feature/joint',
          )
          bundle = dir + '/' + crypto.randomUUID()
          await git(
            clone,
            'bundle',
            'create',
            bundle,
            'refs/aiws/source/' + hash(r.repo) + '/main',
            'refs/aiws/base/main',
            'refs/heads/feature/joint',
          )
          const id = hash(await Deno.readFile(bundle))
          artifact = { id, sha256: id }
        }
        await Deno.copyFile(bundle, remote.cwd + '/artifacts/' + artifact.id)
        migrated.push({ ...r, artifact })
      }
      await assertRejects(() => remote.call({ ...develop, repos: migrated, resume: 'dev' }))
      const verify = migrated.filter((r) => r.role !== 'skip').map((
        { name, repo, base, sha, artifact, branch, head },
      ) => ({
        name,
        repo,
        base,
        sha,
        artifact,
        branches: branch ? [{ branch, head }] : [],
      }))
      const checked = await remote.call(
        { primary: 'app', repos: verify },
        undefined,
        undefined,
        'coding.verify',
      )
      assertEquals(checked.status, 'passed')
      const resumed = await remote.call({ ...develop, repos: migrated })
      assert(resumed.directory.endsWith('/versions/v1/tasks/joint'))
      assertEquals(await git(resumed.directory + '/app', 'rev-parse', 'HEAD'), done.repos[0].head)
      assertEquals(await git(resumed.directory + '/sdk', 'rev-parse', 'HEAD'), done.repos[1].head)
      assertEquals(await Deno.readTextFile(resumed.directory + '/app/untracked'), 'file')
      await call({ ...status, mode: 'reclaim' })
      await assertRejects(() => Deno.stat(working))
      assertEquals((await call({ ...analysis, version: 'v2' })).directory, two.directory)
    } finally {
      await Deno.remove(dir, { recursive: true })
    }
  },
})

Deno.test({
  name: 'Single-repository fallback, source scope and successful grouped update',
  ignore,
  async fn() {
    const dir = await Deno.makeTempDir()
    try {
      const { call, repo } = await fixture(dir)
      const app = await repo('app')
      const primary = 'app'
      const preview = await call({ primary, mode: 'preview', repos: [app] })
      assertEquals(preview.repos[0].role, 'write')
      await assertRejects(() =>
        call({ primary, mode: 'preview', repos: [{ ...app, repo: 'org/sdk' }] })
      )
      const base = await call({
        primary,
        mode: 'sync',
        entry: app.sha,
        repos: [{ ...app, role: 'write' }],
      })
      await Deno.writeTextFile(dir + '/app/change', 'new revision')
      const next = await repo('app')
      const current = await call({
        primary,
        mode: 'sync',
        entry: next.sha,
        repos: [{ ...next, role: 'write' }],
      })
      assertEquals(current.directory, base.directory)
      assertEquals(await Deno.readTextFile(current.directory + '/change'), 'new revision')
    } finally {
      await Deno.remove(dir, { recursive: true })
    }
  },
})
