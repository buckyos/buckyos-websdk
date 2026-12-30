import { isAbsolute, join } from 'node:path'
import type { Job } from './aiws_device.ts'
import type { projectIO } from './aiws_job.ts'

type Artifact = { id: string; sha256: string }
type Repo = {
  name: string
  repo: string
  base: string
  sha: string
  artifact?: Artifact
  role: 'skip' | 'read' | 'write'
  branch?: string
  head?: string
}
type Layout = { repos: Repo[]; cwd: string }
type Version = Layout & { key: string; stamp: string }
type Swap = { previous?: Version; next: Version }
type Tree = { dir: string; cache: string; repo: Repo }
type State = {
  key: string
  stamp: string
  ready: boolean
  held?: boolean
  branches: string[]
  trees: string[]
  inspected?: string
  retiring?: boolean
  removed?: boolean
  finishing?: { text: string; summary: string }
  checks: Record<string, { head: string; verified?: boolean; report?: string }>
}

const ref = (r: Repo) => 'refs/heads/' + r.branch
const pin = (commit: string) => 'refs/aiws/pins/' + commit
const layoutRepo = ({ name, repo, base, role, sha, branch }: Repo) => ({
  name,
  repo,
  base,
  role,
  sha,
  ...(branch ? { branch } : {}),
})
const byName = (a: Repo, b: Repo) => a.name.localeCompare(b.name, 'en')
const layoutKey = (repos: Repo[], cwd: string) =>
  JSON.stringify([
    cwd,
    repos.map(layoutRepo).sort(byName),
  ])
const branchName = (name: string) =>
  /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$/.test(name) &&
  !/\.\.|\/\.|\/\/|[./]$|\.lock(\/|$)/.test(name)
const validRepo = (repo: string) =>
  /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_][a-z0-9._-]{0,99}$/i.test(repo) &&
  !repo.includes('..') && !repo.endsWith('.')

async function folderSize(dir: string): Promise<number> {
  let total = 0
  for await (const item of Deno.readDir(dir)) {
    const path = join(dir, item.name)
    total += item.isDirectory ? await folderSize(path) : (await Deno.lstat(path)).size
  }
  return total
}

type IO = typeof projectIO

export async function projectRoot(job: Job, root: string, io: IO) {
  const { checkedDirectory, exists, mkdir, regular, sha } = io
  const workspaces = join(Deno.cwd(), 'workspaces')
  if (await exists(workspaces)) await checkedDirectory(workspaces)
  if (await exists(root)) await checkedDirectory(root)
  const home = Deno.env.get('HOME')
  if (!home || !isAbsolute(home)) throw Error('无法确认开发设备的执行账号目录。')
  const registry = join(home, '.buckyos-aiws-storage')
  await mkdir(registry)
  await checkedDirectory(registry)
  const file = join(registry, sha(root) + '.json')
  const marker = join(root, '.aiws-workspace')
  const lock = await Deno.open(file + '.lock', {
    create: true,
    read: true,
    write: true,
    mode: 0o600,
  })
  try {
    await lock.lock(true)
    const found = await exists(file)
    if (found) {
      await regular(file)
      if (!await exists(root) || !await exists(marker)) {
        throw Error('已登记的设备存储不可用，请核对原磁盘挂载和目录标记。')
      }
      await regular(marker)
    } else {
      if (await exists(marker) || await exists(join(root, 'versions'))) {
        throw Error('此设备工作目录尚未核实，不能自动接管。')
      }
      await mkdir(root)
      await Deno.writeTextFile(marker, crypto.randomUUID(), { createNew: true, mode: 0o600 })
    }
    const stat = await Deno.lstat(root)
    const data = JSON.stringify({
      root,
      workspace: job.workspace_id,
      device: stat.dev,
      inode: stat.ino,
      marker: await Deno.readTextFile(marker),
    })
    if (!found) await Deno.writeTextFile(file, data, { createNew: true, mode: 0o600 })
    else if (await Deno.readTextFile(file) !== data) {
      throw Error('已登记的设备存储发生变化，请核对原磁盘和目录标记。')
    }
  } finally {
    lock.close()
  }
}

export async function runProject(
  job: Job,
  root: string,
  tmp: string,
  device: string,
  io: IO,
  local = false,
) {
  const { args: a } = job
  const locks: Deno.FsFile[] = []
  async function acquire(label: string, exclusive = true) {
    const lock = await Deno.open(join(root, '.lock-' + io.sha(label)), {
      create: true,
      read: true,
      write: true,
      mode: 0o600,
    })
    locks.push(lock)
    if (!lock.tryLockSync(exclusive)) throw Error('该任务或版本正在执行另一项作业。')
  }
  try {
    if (a.task && a.mode !== 'plan') {
      await acquire('task:' + a.worktree)
      await acquire('directory:' + a.version + '/' + a.task)
    } else if (a.mode === 'analyze' || a.mode === 'sync') {
      await acquire(
        'version:' + a.version,
        a.mode === 'sync' || await io.exists(join(root, 'state', 'sync-' + a.version + '.json')),
      )
    }
    let objects: Deno.FsFile | undefined
    const releaseObjects = () => {
      objects?.close()
      objects = undefined
    }
    try {
      if (a.mode !== 'analyze') {
        objects = await Deno.open(join(root, '.objects.lock'), {
          create: true,
          read: true,
          write: true,
          mode: 0o600,
        })
        await objects.lock(true)
      }
      return await project(job, root, tmp, device, io, releaseObjects, local)
    } finally {
      releaseObjects()
    }
  } finally {
    for (const lock of locks) lock.close()
  }
}

async function project(
  job: Job,
  root: string,
  tmp: string,
  device: string,
  io: IO,
  releaseObjects: () => void,
  local: boolean,
) {
  const {
    checked,
    git,
    checkedDirectory,
    exists,
    mkdir,
    regular,
    load,
    publish,
    clip,
    clipAnswer,
    ask,
    repoCache,
    verifyScript,
    run,
    safeName,
    sha,
  } = io
  const a = job.args
  const runtime = job.binding.runtime_id
  const version = String(a.version)
  const primary = String(a.primary)
  const mode = String(a.mode)
  const repos = a.repos as Repo[]
  const main = repos.find((r) => r.name === primary)!
  const task = a.task ? String(a.task) : ''
  const cwd = String(a.start ?? primary)
  const ensurePath = async (create: boolean, ...parts: string[]) => {
    let curr = root
    await checkedDirectory(curr)
    for (const part of parts) {
      curr = join(curr, part)
      if (create && !await exists(curr)) await mkdir(curr)
      await checkedDirectory(curr)
    }
    return curr
  }
  const store = await ensurePath(true, 'state')
  await ensurePath(true, 'git')
  const versionRoot = join(root, 'versions', version)
  const base = join(versionRoot, 'base')
  const project = task ? join(versionRoot, 'tasks', task) : base
  const directory = (dir: string, entry: string) => entry === '.' ? dir : join(dir, entry)
  const path = (r: Repo) => repoCache(root, r.repo)
  const trees = (items: Repo[], dir = project): Tree[] =>
    items.filter((r) => r.role !== 'skip').map((repo) => ({
      dir: join(dir, repo.name),
      cache: path(repo),
      repo,
    }))
  const result = (items: Repo[], entry: string) => ({
    device,
    runtime,
    directory: directory(project, entry),
    cwd: entry,
    repos: items.map((r) => ({
      ...Object.fromEntries(
        Object.entries(layoutRepo(r)).filter(([, value]) => value !== undefined),
      ),
      ...(r.role === 'skip' ? {} : { directory: join(project, r.name), cache: path(r) }),
    })),
  })
  async function save(file: string, value: unknown) {
    const temp = join(tmp, crypto.randomUUID())
    await Deno.writeTextFile(temp, JSON.stringify(value), { mode: 0o600, createNew: true })
    await Deno.rename(temp, file)
  }
  async function read<T>(file: string): Promise<T | undefined> {
    if (!await exists(file)) return
    await regular(file)
    return JSON.parse(await Deno.readTextFile(file))
  }
  async function importRepo(r: Repo) {
    const cache = path(r)
    const file = await load(r.artifact!)
    if (!await exists(cache)) await checked(root, 'init', '--bare', '--quiet', cache)
    await checkedDirectory(cache)
    const refs = [['refs/aiws/base/' + r.base, r.sha]]
    if (r.branch && r.head && r.head !== r.sha) refs.push([ref(r), r.head])
    const heads = (await checked(cache, 'bundle', 'list-heads', file)).split('\n')
    if (
      !heads.includes(r.sha + ' refs/aiws/source/' + sha(r.repo.toLowerCase()) + '/' + r.base) ||
      refs.some(([name, id]) => !heads.includes(id + ' ' + name))
    ) throw Error(r.repo + ' 的提交包与批准清单不一致。')
    await checked(
      cache,
      'fetch',
      '--no-tags',
      '--quiet',
      file,
      ...refs.map(([name, id]) => name + ':' + pin(id)),
    )
    for (const [, id] of refs) {
      if (await checked(cache, 'rev-parse', '--verify', pin(id) + '^{commit}') !== id) {
        throw Error(r.repo + ' 的提交包核验失败。')
      }
    }
    if (r.head && !(await git(cache, 'merge-base', '--is-ancestor', r.sha, r.head)).ok) {
      throw Error(r.repo + ' 的分支没有包含批准的基线。')
    }
  }
  async function contents(dir: string, items: Repo[]) {
    const allow = new Set(trees(items, dir).map((t) => t.repo.name))
    for await (const item of Deno.readDir(dir)) {
      if (item.name !== '.aiws-id' && (!allow.has(item.name) || !item.isDirectory)) {
        throw Error('受管目录中有清单以外的文件，请先核实并保留。')
      }
    }
  }
  const marker = (dir: string) => join(dir, '.aiws-id')
  async function owned(dir: string, stamp: string) {
    await checkedDirectory(dir)
    if (await read<string>(marker(dir)) !== stamp) {
      throw Error('工作目录的身份标记不匹配，请核对设备及存储。')
    }
  }
  async function inspect(tree: Tree, dirtyAllowed = false, all = false) {
    const { dir, cache, repo: r } = tree
    await checkedDirectory(dir)
    await checkedDirectory(cache)
    await regular(join(dir, '.git'))
    const common = await checked(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir')
    const top = await checked(dir, 'rev-parse', '--show-toplevel')
    const branch = (await git(dir, 'symbolic-ref', '--quiet', 'HEAD')).out
    if (
      await Deno.realPath(common) !== cache || await Deno.realPath(top) !== dir ||
      branch !== (task && r.role === 'write' ? ref(r) : '')
    ) throw Error(r.repo + ' 的工作树、公共目录或分支不符。')
    const head = await checked(dir, 'rev-parse', 'HEAD')
    const status = await checked(
      dir,
      '--no-optional-locks',
      'status',
      '--porcelain',
      '--untracked-files=all',
      ...(all ? ['--ignored'] : []),
    )
    if (!dirtyAllowed && (status || head !== r.sha)) {
      throw Error(r.repo + ' 的只读工作树已变化，已保留原目录。')
    }
    if (dirtyAllowed && !(await git(dir, 'merge-base', '--is-ancestor', r.head!, head)).ok) {
      throw Error(r.repo + ' 的提交与上次收回结果不一致。')
    }
    return { head, dirty: status ? status.split('\n').length : 0 }
  }
  const versionFile = join(store, 'version-' + version + '.json')
  const journal = join(store, 'sync-' + version + '.json')
  const key = sha(JSON.stringify([version, primary, a.entry, layoutKey(repos, cwd)]))
  const mainCache = path(main)
  if (!local && (mode === 'preview' || mode === 'plan')) await importRepo(main)
  const confirmSource = async () => {
    await checkedDirectory(mainCache)
    if (
      await checked(mainCache, 'rev-parse', '--verify', pin(main.sha) + '^{commit}') !== main.sha
    ) {
      throw Error('产品入口提交已丢失，请核对原设备。')
    }
  }
  const readInstructions = async () => {
    await confirmSource()
    const found = await git(mainCache, 'ls-tree', main.sha, '--', 'AGENTS.md')
    if (!/^100(644|755) blob /.test(found.out)) return ''
    return (await checked(mainCache, 'show', main.sha + ':AGENTS.md')).slice(0, 48000)
  }
  const promptArgs = async () => {
    const guide = await readInstructions()
    return {
      ...a,
      prompt: [
        '产品主仓 ' + main.repo + ' @ ' + main.sha + '（版本 ' + version + '）',
        ...(guide ? ['该提交的 AGENTS.md：\n' + guide] : []),
        '本次确认的项目布局：\n' + JSON.stringify(repos.map(layoutRepo)),
        a.prompt,
      ].join('\n\n'),
    }
  }
  let source: string | undefined
  const hasScript = async () => {
    const meta = await checked(mainCache, 'ls-tree', main.sha, '--', '.aiws/prepare')
    if (!meta) return false
    if (!meta.startsWith('100755 blob ')) {
      throw Error('产品主仓的 .aiws/prepare 必须是可执行的普通文件。')
    }
    return true
  }
  async function invoke(phase: 'plan' | 'apply', destination?: string) {
    if (!a.entry || a.entry !== main.sha) throw Error('请先确认主仓入口提交。')
    if (!source) {
      source = join(tmp, 'source')
      await mkdir(source)
      await checked(source, 'init', '--quiet')
      await checked(source, 'fetch', '--quiet', '--no-tags', mainCache, pin(main.sha))
      await checked(source, 'checkout', '--quiet', '--detach', main.sha)
      await checkedDirectory(join(source, '.aiws'))
      await regular(join(source, '.aiws', 'prepare'))
      if (
        await checked(source, 'hash-object', '--no-filters', '.aiws/prepare') !==
          await checked(mainCache, 'rev-parse', main.sha + ':.aiws/prepare')
      ) throw Error('准备入口与产品主仓提交不匹配。')
    }
    const jail = join(tmp, 'jail')
    await mkdir(jail)
    const writes = task && destination
      ? trees(repos, destination).filter((t) => t.repo.role === 'write').map((t) => t.dir)
      : []
    const input = JSON.stringify({
      phase,
      version,
      primary,
      root: destination || project,
      versionRoot,
      ...(task
        ? { task, worktree: a.worktree, description: a.description, prompt: a.description }
        : {}),
      repos: (phase === 'plan' && !task ? [main] : repos).map(layoutRepo),
    }) + '\n'
    const done = await run('sh', task ? [task] : [], source, input, 300, {
      source,
      jail,
      project: destination,
      writes,
    })
    if (!done.ok) {
      throw Error('固定主仓入口 .aiws/prepare ' + phase + ' 失败，退出码 ' + done.code + '。')
    }
    return done.out
  }
  async function compute(script: boolean): Promise<Layout> {
    if (!script) {
      if (repos.length !== 1 || task && main.role !== 'write') {
        throw Error('内置 Git 准备流程只允许单仓开发。')
      }
      return {
        repos: [{
          ...layoutRepo(main),
          role: 'write',
          ...(task ? { branch: main.branch || 'feature/' + version + '/' + task } : {}),
        }],
        cwd: primary,
      }
    }
    const output = await invoke('plan')
    let answer: Layout
    try {
      answer = JSON.parse(output)
    } catch {
      throw Error('.aiws/prepare 没有返回有效的 JSON 布局。')
    }
    if (!answer || !Array.isArray(answer.repos) || !answer.repos.length) {
      throw Error('主仓返回的项目布局为空。')
    }
    const items = answer.repos.map((r) => {
      if (
        !r || !safeName(r.name) || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$/.test(r.name) ||
        typeof r.repo !== 'string' || !validRepo(r.repo) || typeof r.base !== 'string' ||
        !branchName(r.base) ||
        !['read', 'write', 'skip'].includes(r.role)
      ) throw Error('主仓返回了非法的仓库、目录、分支或角色。')
      const old = repos.find((each) => each.repo.toLowerCase() === r.repo.toLowerCase())
      if (
        r.name === primary && old !== main ||
        (old && (old.base !== r.base || old.name !== r.name)) || task && !old
      ) {
        throw Error('主仓请求的仓库或版本与已确认清单不符。')
      }
      if (
        task && r.role === 'write' &&
        (typeof r.branch !== 'string' || !branchName(r.branch) || r.branch === r.base)
      ) throw Error(r.repo + ' 的开发分支无效。')
      if (r.branch !== undefined && (!task || r.role !== 'write')) {
        throw Error('仅修改仓可以设置开发分支。')
      }
      return layoutRepo({ ...r, repo: old?.repo ?? r.repo, sha: old?.sha! })
    })
    for (const r of repos) {
      if (!items.some((item) => item.name === r.name)) {
        items.push({ name: r.name, repo: r.repo, base: r.base, sha: r.sha, role: 'skip' })
      }
    }
    if (
      items.length > 40 || new Set(items.map((r) => r.name.toLowerCase())).size !== items.length ||
      new Set(items.map((r) => r.repo.toLowerCase())).size !== items.length ||
      !items.some((r) => r.role !== 'skip') || task && !items.some((r) => r.role === 'write') ||
      answer.cwd !== '.' && !items.some((r) => r.name === answer.cwd && r.role !== 'skip')
    ) throw Error('主仓返回的目录重复、启动目录无效或仓库集合不完整。')
    return {
      repos: items.filter((r) => task || r.role !== 'skip' || r.name === primary),
      cwd: answer.cwd,
    }
  }
  if (mode === 'preview' || mode === 'plan') {
    const script = await hasScript()
    const report = clip(await readInstructions())
    if (script && !a.entry) {
      return {
        ...result([main], primary),
        approval: main.sha,
        report: main.repo + ' @ ' + main.sha +
          ' 包含可执行的 .aiws/prepare，请确认来源后再预览。\n' + report,
      }
    }
    const plan = await compute(script)
    const missing = plan.repos.filter((r) =>
      r.role !== 'skip' && !job.binding.repos.includes(r.repo.toLowerCase())
    ).map((r) => r.repo)
    return { ...result(plan.repos, plan.cwd), missing, report }
  }
  const ensureLayout = async () => {
    for (const r of repos) if (r.artifact) await importRepo(r)
    const script = await hasScript()
    const actual = await compute(script)
    if (layoutKey(actual.repos, actual.cwd) !== layoutKey(repos, cwd)) {
      throw Error('主仓计算出的项目布局与确认结果不一致，请重新预览。')
    }
    return script
  }
  if (!task) {
    const staging = join(versionRoot, '.incoming')
    const backup = join(versionRoot, '.previous')
    const verify = async (info: Version, dir: string, repair = false) => {
      await owned(dir, info.stamp)
      await contents(dir, info.repos)
      for (const tree of trees(info.repos, dir)) {
        if (repair) await checked(tree.cache, 'worktree', 'repair', tree.dir)
        await inspect(tree, false, true)
      }
    }
    const discard = async (info: Version, dir: string) => {
      if (!await exists(dir)) return
      await owned(dir, info.stamp)
      await contents(dir, info.repos)
      for (const tree of trees(info.repos, dir)) {
        if (!await exists(tree.dir)) continue
        await checked(tree.cache, 'worktree', 'repair', tree.dir)
        await inspect(tree, false, true)
        await checked(tree.cache, 'worktree', 'remove', tree.dir)
      }
      await Deno.remove(marker(dir))
      await Deno.remove(dir)
    }
    const recover = async ({ previous, next }: Swap) => {
      const committed = (await read<Version>(versionFile))?.stamp === next.stamp
      if (committed) {
        await verify(next, base, true)
        if (previous) await discard(previous, backup)
      } else {
        if (await exists(base) && await read<string>(marker(base)) === next.stamp) {
          await Deno.rename(base, staging)
          await verify(next, staging, true)
        }
        if (previous) {
          if (await exists(backup)) {
            await owned(backup, previous.stamp)
            if (await exists(base)) throw Error('版本目录已被占用。')
            await Deno.rename(backup, base)
          }
          await verify(previous, base, true)
        }
        await discard(next, staging)
      }
      await Deno.remove(journal)
    }
    await ensurePath(
      mode === 'sync' && !await exists(versionFile) && !await exists(journal),
      'versions',
      version,
    )
    const interrupted = await read<Swap>(journal)
    if (interrupted) await recover(interrupted)
    if (mode === 'analyze') {
      const held = await read<Version>(versionFile)
      if (!held || held.key !== key) throw Error('此设备尚未准备指定版本，请先同步完整版本。')
      await verify(held, base)
      const seen = await ask(await promptArgs(), directory(base, cwd), tmp, false, {
        writes: [tmp],
      })
      if (!seen.ok) throw Error('只读分析失败。')
      await verify(held, base)
      return { ...result(repos, cwd), text: clipAnswer(seen.text) }
    }
    const previous = await read<Version>(versionFile)
    if (previous) await verify(previous, base)
    else if (await exists(base)) throw Error('版本目录未经登记，不能接管。')
    if (previous?.key === key) return result(repos, cwd)
    if (await exists(staging) || await exists(backup)) throw Error('存在未登记的同步目录。')
    const script = await ensureLayout()
    const next = { key, stamp: crypto.randomUUID(), cwd, repos: repos.map(layoutRepo) }
    const swap = { previous, next }
    await save(journal, swap)
    try {
      await Deno.mkdir(staging, { mode: 0o700 })
      await save(marker(staging), next.stamp)
      for (const tree of trees(repos, staging)) {
        await checked(tree.cache, 'worktree', 'add', '--quiet', '--detach', tree.dir, tree.repo.sha)
      }
      if (script) await invoke('apply', staging)
      await verify(next, staging)
      if (previous) {
        await Deno.rename(base, backup)
        await verify(previous, backup, true)
      }
      await Deno.rename(staging, base)
      await verify(next, base, true)
      await save(versionFile, next)
    } catch (error) {
      await recover(swap)
      throw error
    }
    await recover(swap)
    return result(repos, cwd)
  }

  const taskFile = join(store, 'task-' + sha(String(a.worktree)) + '.json')
  const locked = sha(JSON.stringify([key, task, a.worktree, a.description ?? '']))
  const old = await read<State>(taskFile)
  const current: State = old ??
    { key: locked, stamp: crypto.randomUUID(), ready: false, trees: [], branches: [], checks: {} }
  const persist = () => save(taskFile, current)
  if (current.key !== locked) throw Error('任务已冻结，不能修改任务名、版本、入口或仓库清单。')
  const worktrees = trees(repos)
  const edits = worktrees.filter((t) => t.repo.role === 'write')
  const reply = result(repos, cwd)
  if (current.removed) {
    if (mode === 'reclaim') return { ...reply, report: '已回收' }
    throw Error('该任务已回收，不能自动重建。')
  }
  if (current.retiring && mode !== 'reclaim') throw Error('任务正在回收，请先完成回收。')
  if (!old && (mode !== 'develop' || a.resume)) throw Error('原任务目录未登记，无法核实本地状态。')
  if (mode === 'develop' && current.held) throw Error('任务已交接，原设备暂停写入。')
  await ensurePath(!old, 'versions', version, 'tasks')
  if (old) await owned(project, current.stamp)
  else if (await exists(project)) throw Error('任务同名目录未经登记，不能接管。')
  const states = async (all = false) => {
    await contents(project, repos)
    const result = []
    for (const tree of worktrees) {
      const state = await inspect(tree, tree.repo.role === 'write', all)
      result.push({ ...layoutRepo(tree.repo), ...state, directory: tree.dir, cache: tree.cache })
    }
    return result
  }
  if (mode !== 'develop') {
    if (!current.ready) throw Error('任务尚未准备完毕，请核对原设备。')
    await contents(project, repos)
    const observed = current.retiring ? [] : await states(true)
    const bytes = await folderSize(project)
    const blocked = observed.filter((row) =>
      row.dirty || row.head !== (repos.find((r) => r.name === row.name)!.head || row.sha)
    )
    const snapshot = sha(JSON.stringify(observed))
    if (mode === 'inspect') {
      current.inspected = blocked.length || current.finishing ? undefined : snapshot
      await persist()
      return {
        ...reply,
        repos: observed,
        bytes,
        report: current.inspected ? '目录干净，可交接或回收。' : '请先保留本地文件并收回提交。',
      }
    }
    if (blocked.length || current.finishing) {
      throw Error('仍有本机文件或未收回的提交，请先在原设备完成验证和交接。')
    }
    if (mode === 'handoff') {
      current.held = true
      await persist()
      return { ...reply, repos: observed, bytes, report: '已核实提交并冻结原设备目录。' }
    }
    if (!current.retiring && snapshot !== current.inspected) {
      throw Error('请先检查待回收目录并确认没有本地独有内容。')
    }
    current.retiring = true
    await persist()
    for (const tree of worktrees) {
      const { dir, cache, repo: r } = tree
      if (await exists(dir)) {
        const state = await inspect(tree, r.role === 'write', true)
        if (state.dirty || state.head !== (r.head || r.sha)) throw Error('回收期间工作树已变化。')
        await checked(cache, 'worktree', 'remove', dir)
      }
      if (!local && r.role === 'write') {
        const branch = await git(cache, 'show-ref', '--verify', '--quiet', ref(r))
        if (branch.ok) await checked(cache, 'update-ref', '-d', ref(r), r.head!)
      }
      current.trees = current.trees.filter((name) => name !== r.name)
      await persist()
    }
    await Deno.remove(marker(project))
    await Deno.remove(project)
    current.removed = true
    await persist()
    const report = local
      ? '已逐仓回收工作树，保留开发分支和共享 Git 对象库。'
      : '已逐仓回收工作树，保留共享 Git 对象库。'
    return { ...reply, bytes, report }
  }
  if (!current.ready) {
    const script = await ensureLayout()
    for (const { repo: r, cache, dir } of worktrees) {
      if (!old && await exists(dir)) throw Error('存在未登记的任务工作树。')
      if (r.role === 'write') {
        const occupied = (await git(cache, 'rev-parse', '--verify', '--quiet', ref(r))).out
        if (occupied && (!current.branches.includes(r.name) || occupied !== r.head)) {
          throw Error(r.repo + ' 的本地分支已占用。')
        }
      }
    }
    if (!old) {
      await Deno.mkdir(project, { mode: 0o700 })
      await save(marker(project), current.stamp)
      await persist()
    }
    for (const { repo: r, cache } of edits) {
      if (!current.branches.includes(r.name)) {
        current.branches.push(r.name)
        await persist()
      }
      if (!(await git(cache, 'show-ref', '--quiet', '--verify', ref(r))).ok) {
        await checked(cache, 'update-ref', ref(r), r.head!, '0'.repeat(r.head!.length))
      }
    }
    for (const tree of worktrees) {
      const { repo: r, dir, cache } = tree
      if (!await exists(dir)) {
        if (current.trees.includes(r.name)) throw Error(r.repo + ' 的已登记工作树缺失。')
        await checked(
          cache,
          'worktree',
          'add',
          '--quiet',
          ...(r.role === 'write' ? [dir, r.branch!] : ['--detach', dir, r.sha]),
        )
      }
      const actual = await inspect(tree, r.role === 'write')
      if (actual.dirty || actual.head !== (r.head || r.sha)) {
        throw Error(r.repo + ' 工作树与批准的提交不符。')
      }
      if (!current.trees.includes(r.name)) {
        current.trees.push(r.name)
        await persist()
      }
    }
    if (script) await invoke('apply', project)
    await states()
    current.ready = true
    await persist()
  }
  releaseObjects()
  await confirmSource()
  const before = await states()
  const scope = { writes: [tmp, ...edits.map((t) => t.dir)] }
  const ahead = before.some((row) =>
    row.head !== (repos.find((r) => r.name === row.name)!.head || row.sha)
  )
  if (!current.finishing && !ahead) {
    const seen = await ask(await promptArgs(), reply.directory, tmp, true, scope)
    const text = seen.ok
      ? clipAnswer(seen.text)
      : JSON.stringify({ status: 'failed', summary: seen.text })
    const after = await states()
    if (after.some((row, i) => row.head !== before[i].head)) {
      throw Error('执行器改变了工作树提交，已保留现场。')
    }
    let answer
    try {
      answer = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] ?? '{}')
    } catch {
      answer = {}
    }
    if (answer.status !== 'done') return { ...reply, text, repos: after }
    current.finishing = {
      text,
      summary: String(answer.summary || 'AIWS development').slice(0, 2000),
    }
    await persist()
  }
  const text = current.finishing?.text ??
    JSON.stringify({ status: 'done', summary: '续收本地提交，未重复调用执行器。' })
  if (current.finishing) {
    for (const { dir } of edits) {
      if (!await checked(dir, 'status', '--porcelain')) continue
      await checked(dir, 'add', '--all')
      if (!(await git(dir, 'diff', '--cached', '--quiet')).ok) {
        await checked(dir, 'commit', '--quiet', '-m', current.finishing.summary)
      }
    }
  }
  const output: (Repo & { dirty: number })[] = []
  for (const tree of worktrees) {
    const { repo: r, dir, cache } = tree
    const actual = await inspect(tree, r.role === 'write')
    const row = { ...layoutRepo(r), ...actual, directory: dir, cache }
    if (r.role !== 'write' || actual.head === r.head) {
      output.push(row)
      continue
    }
    let artifact: Artifact | undefined
    if (local) {
      await checked(cache, 'update-ref', pin(actual.head), actual.head)
    } else {
      const file = join(tmp, r.name + '.bundle')
      await checked(dir, 'bundle', 'create', '--quiet', file, ref(r), '^' + r.head)
      artifact = await publish(file)
    }
    if (current.checks[r.name]?.head !== actual.head) {
      const test = await verifyScript(dir, 'verify', scope)
      current.checks[r.name] = {
        head: actual.head,
        ...(test ? { verified: test.ok, report: clip(test.out + '\n' + test.err) } : {}),
      }
      await persist()
    }
    output.push({ ...row, ...current.checks[r.name], ...(artifact ? { artifact } : {}) })
  }
  const final = await states()
  if (final.some((r, i) => r.head !== output[i].head)) {
    throw Error('验证期间提交发生变化，请核对本地状态。')
  }
  current.finishing = undefined
  await persist()
  return { ...reply, text, repos: output.map((row, i) => ({ ...row, dirty: final[i].dirty })) }
}
