import { userInfo } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { type Job, validateResult, validateVibeInput } from './aiws_device.ts'
import {
  analyze,
  develop,
  environment,
  prepareWorktree,
  projectIO,
  test,
  verify,
  writeGitHub,
} from './aiws_job.ts'
import { projectRoot, runProject } from './aiws_project.ts'

type Repo = {
  repo: string
  base: string
  name: string
  role?: string
  sha?: string
  branch?: string
  head?: string
  branches?: { branch: string; head: string }[]
}
type Config = {
  account: string
  workspace_id: string
  runtime_id: string
  name: string
  isolated: boolean
  actions: string[]
  repos: Record<string, { checkout: string; base: string }>
}

const { checked, git, checkedDirectory, exists, mkdir, regular, sha, repoCache } = projectIO
const pin = (id: string) => 'refs/aiws/pins/' + id
const url = (repo: string) => 'https://github.com/' + repo + '.git'
const heads = (name: string) => 'refs/heads/' + name

async function localBase(config: Config, root: string, r: Repo) {
  const source = config.repos[r.repo.toLowerCase()]
  if (!source || source.base !== r.base || !isAbsolute(source.checkout)) {
    throw Error(r.repo + ' 的目标分支不在设备授权内。任务分支不能用作产品入口。')
  }
  const cache = repoCache(root, r.repo)
  if (!await exists(cache)) await checked(root, 'init', '--quiet', '--bare', cache)
  await checkedDirectory(cache)
  if ((await git(cache, 'show-ref', '--verify', '--quiet', heads(r.base))).ok) {
    throw Error('任务分支不能用作产品入口或版本基线。')
  }
  const pinned = (id: string) => 'refs/aiws/source/' + sha(r.base) + '/' + id
  if (
    r.sha && (await git(cache, 'rev-parse', '--verify', '--quiet', pinned(r.sha))).out === r.sha
  ) {
    return r.sha
  }
  await checkedDirectory(source.checkout)
  await checked(cache, 'fetch', '--no-tags', '--quiet', '--', source.checkout, heads(r.base))
  const commit = await checked(cache, 'rev-parse', '--verify', 'FETCH_HEAD^{commit}')
  if (r.sha && r.sha !== commit) throw Error(r.repo + ' 在本机缺少已核准的基线，请在原设备核实。')
  await checked(cache, 'update-ref', pinned(commit), commit)
  await checked(cache, 'update-ref', pin(commit), commit)
  return commit
}

async function publish(config: Config, root: string, a: Job['args']) {
  const repo = String(a.repo)
  const cache = repoCache(root, repo)
  const ref = heads(String(a.branch))
  const head = String(a.head)
  const origin = url(repo)
  if (
    config.repos[repo.toLowerCase()].base !== a.base ||
    await checked(cache, 'rev-parse', '--verify', ref) !== head ||
    await checked(cache, 'rev-parse', '--verify', pin(head)) !== head
  ) {
    throw Error('本地开发分支与验收记录不一致。')
  }
  const remote = async (name: string) =>
    (await checked(cache, 'ls-remote', '--heads', origin, name)).split(/\s/)[0]
  if (await remote(heads(String(a.base))) !== a.base_sha) {
    throw Error('目标分支已变化，请重新运行 DV 并验收。')
  }
  const current = await remote(ref)
  if (current !== head) {
    if (current && !(await git(cache, 'merge-base', '--is-ancestor', current, head)).ok) {
      throw Error('远程分支已由他人更新。')
    }
    await checked(cache, 'push', '--quiet', origin, head + ':' + ref)
  }
  if (await remote(ref) !== head) throw Error('未能核实远程分支，请先核对原操作。')
  return { head }
}

async function review(config: Config, a: Job['args'], tmp: string, device: string) {
  const repo = String(a.repo)
  const source = config.repos[repo.toLowerCase()]
  if (source.base !== a.base) throw Error('目标分支不在设备授权范围。')
  const dir = join(tmp, 'review')
  await mkdir(dir)
  await checked(dir, 'init', '--quiet')
  await checked(
    dir,
    'fetch',
    '--no-tags',
    '--quiet',
    url(repo),
    'refs/pull/' + a.number + '/head:refs/aiws/review',
    heads(source.base) + ':refs/aiws/base',
  )
  if (await checked(dir, 'rev-parse', 'refs/aiws/review') !== a.head) {
    throw Error('PR 提交已变化，请重新审查。')
  }
  await checked(dir, 'checkout', '--quiet', '--detach', 'refs/aiws/review')
  const diff = await checked(dir, 'diff', '--no-ext-diff', 'refs/aiws/base...HEAD')
  const answer = join(tmp, 'answer')
  await mkdir(answer)
  const seen = await projectIO.ask(
    { ...a, prompt: a.prompt + '\n\n```diff\n' + diff.slice(0, 50000) + '\n```' },
    dir,
    answer,
    false,
    { writes: [answer] },
  )
  if (!seen.ok) throw Error('只读审查失败。')
  return { device, text: projectIO.clipAnswer(seen.text) }
}

async function execute(job: Job, config: Config, root: string, tmp: string) {
  const { id, args: a } = job
  const device = config.name
  if (id === 'test') {
    await checkedDirectory('artifacts')
    return await environment(() => test(a, tmp, device))
  }
  if (id === 'propose') {
    const repo = String(a.repo)
    if (config.repos[repo.toLowerCase()].base !== a.base) throw Error('目标分支不在授权范围。')
    return await writeGitHub('github.propose', a, repo, root, true)
  }
  if (id === 'analyze') return await analyze(a, tmp, device)
  if (id === 'review') return await review(config, a, tmp, device)
  await mkdir(join(root, 'git'))
  await checkedDirectory(join(root, 'git'))
  if (id === 'push') return await publish(config, root, a)
  if (id === 'prepare') {
    const r = a as Repo
    const commit = await localBase(config, root, r)
    const cache = repoCache(root, r.repo)
    if ((await git(cache, 'show-ref', '--verify', '--quiet', heads(r.branch!))).ok) {
      throw Error('开发分支已占用，请使用独立分支。')
    }
    return { sha: commit }
  }
  if (id === 'develop') return await develop(job, root, tmp, device, true)
  const repos = a.repos as Repo[]
  if (id !== 'project' || ['preview', 'sync', 'plan', 'develop'].includes(String(a.mode))) {
    for (const r of repos) {
      if (id === 'project' && r.name !== a.primary && (a.mode === 'plan' || r.role === 'skip')) {
        continue
      }
      r.sha = await localBase(config, root, r)
      if (r.branch && r.branch === config.repos[r.repo.toLowerCase()].base) {
        throw Error('不允许写入目标分支。')
      }
    }
  }
  if (id === 'project') return await runProject(job, root, tmp, device, projectIO, true)
  if (id === 'worktree') return await prepareWorktree(job, root, tmp, device, true)
  if (id === 'verify') {
    for (const r of repos) {
      for (const branch of r.branches!) {
        const cache = repoCache(root, r.repo)
        if (await checked(cache, 'rev-parse', '--verify', heads(branch.branch)) !== branch.head) {
          throw Error('开发分支与验收记录不符。')
        }
      }
    }
    const result = await environment(() => verify(a, tmp, device, root))
    return { ...result as object, bases: repos.map(({ repo, sha }) => ({ repo, sha })) }
  }
  throw Error('项目操作未授权。')
}

async function main() {
  const [role, file, request] = Deno.args
  if (Deno.args.length !== 3 || !isAbsolute(file)) {
    throw Error('vibe.ts <dev|publish|proposal|box> <absolute-config> <request>')
  }
  await regular(file)
  const config: Config = JSON.parse(await Deno.readTextFile(file))
  const user = userInfo()
  if (
    config.account !== user.username || user.uid === 0 || config.isolated !== true ||
    !config.workspace_id || !config.runtime_id || !config.name || !Array.isArray(config.actions)
  ) {
    throw Error('请核对工作区、设备账号和隔离配置。')
  }
  const raw = JSON.parse(request)
  const { action: id, args, run_id } = raw
  if (
    Object.keys(raw).sort().join() !== 'action,args,run_id' || typeof id !== 'string' ||
    typeof run_id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(run_id) ||
    role !==
      (id === 'push' ? 'publish' : id === 'test' ? 'box' : id === 'propose' ? 'proposal' : 'dev') ||
    !config.actions.includes(id === 'project' ? 'project.' + args.mode : id)
  ) {
    throw Error('项目操作未授权。')
  }
  const binding = {
    name: config.name,
    runtime_id: config.runtime_id,
    executor_id: config.runtime_id,
    profile_id: role,
    account: config.account,
    isolated: true,
    os: Deno.build.os === 'darwin' ? 'macos' : Deno.build.os,
    repos: Object.keys(config.repos),
  }
  validateVibeInput(id, binding, args)
  if (
    id === 'project' &&
    [args.expected, args.resume].some((name) => name && name !== binding.runtime_id)
  ) {
    throw Error('请在批准的设备上继续，换设备前须在原设备完成交接。')
  }
  const job: Job = {
    id,
    version: 1,
    binding,
    args,
    run_id,
    workspace_id: config.workspace_id,
    operation_id: run_id,
    identity: config.account,
    trigger: 'manual',
  }
  const root = join(Deno.cwd(), 'workspaces', sha(job.workspace_id))
  const lock = await Deno.open('.job.lock', { create: true, read: true, write: true, mode: 0o600 })
  try {
    if (!lock.tryLockSync(true)) throw Error('开发设备正在执行另一项操作。')
    await projectRoot(job, root, projectIO)
    const tmp = await Deno.makeTempDir({ dir: root, prefix: 'vibe-' })
    try {
      const result = await execute(job, config, root, tmp)
      if (['analyze', 'project', 'worktree', 'develop', 'test'].includes(id)) {
        validateResult('coding.' + id, result)
      }
      console.log(JSON.stringify(result))
    } finally {
      await Deno.remove(tmp, { recursive: true })
    }
  } finally {
    lock.close()
  }
}

if (import.meta.main) {
  try {
    await main()
  } catch (error) {
    console.error(projectIO.clip(error instanceof Error ? error.message : '项目工具运行失败。'))
    Deno.exitCode = 1
  }
}
