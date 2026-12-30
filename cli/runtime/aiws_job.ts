import { createHash } from 'node:crypto'
import { userInfo } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { projectRoot, runProject } from './aiws_project.ts'
import { isolate, type Scope } from './aiws_sandbox.ts'
import { validateJob, validateResult } from './aiws_device.ts'

type Job = ReturnType<typeof validateJob>
type Artifact = { id: string; sha256: string }
type Branch = { branch: string; head: string }
type Repository = {
  repo: string
  base: string
  name: string
  sha: string
  branches: Branch[]
  artifact: Artifact
}
type Pull = {
  author: { login: string }
  number: number
  body: string
  url: string
  state: string
  isDraft: boolean
  baseRefName: string
  headRefOid: string
}
type Issue = { number: number; body: string; html_url: string; author: string }
type FileEntry = { name: string; size: number; sha256: string }
const decoder = new TextDecoder()
const encoder = new TextEncoder()
const receiptLimit = 256 * 1024
const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const os = Deno.build.os === 'darwin' ? 'macos' : Deno.build.os
const clip = (s: string) =>
  s.slice(-4000).replace(/\b(?:gh[pousr]_|github_pat_|sk-)[\w-]+/gi, '[redacted]')
const unknown = '操作回执待核实，请先核对原操作。'
const pullFields =
  'number,title,url,state,isDraft,author,baseRefName,headRefName,headRefOid,updatedAt,statusCheckRollup'
const safeName = (name: string) =>
  typeof name === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name) &&
  !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) && !name.endsWith('.')
const mkdir = (dir: string) => Deno.mkdir(dir, { recursive: true, mode: 0o700 })
const exists = async (path: string) => {
  try {
    await Deno.lstat(path)
    return true
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false
    throw error
  }
}

async function regular(path: string) {
  const file = await Deno.lstat(path)
  if (!file.isFile || file.nlink && file.nlink > 1) throw Error('需要普通文件。')
  return file.size
}

async function digest(path: string) {
  if (await regular(path) > 1024 ** 3) throw Error('产物超过大小限制。')
  const hash = createHash('sha256')
  for await (const bytes of (await Deno.open(path)).readable) hash.update(bytes)
  return hash.digest('hex')
}

async function publish(path: string): Promise<Artifact> {
  const id = await digest(path)
  const target = join('artifacts', id)
  if (!await exists(target)) await Deno.rename(path, target)
  else if (await digest(target) !== id) throw Error('产物存储校验失败。')
  return { id, sha256: id }
}

async function load(ref: Artifact) {
  if (!ref || !/^[a-f0-9]{64}$/.test(ref.id) || ref.id !== ref.sha256) {
    throw Error('无效的产物引用。')
  }
  const path = join(Deno.cwd(), 'artifacts', ref.id)
  if (await digest(path) !== ref.sha256) throw Error('产物摘要不一致。')
  return path
}

async function read(stream: ReadableStream<Uint8Array>) {
  const text = new TextDecoder()
  let value = ''
  for await (const bytes of stream) {
    value += text.decode(bytes, { stream: true })
    if (value.length > 4 * 1024 * 1024) throw Error('作业输出超过限制。')
  }
  return (value + text.decode()).trim()
}

const env = (): Record<string, string> => ({
  ...Object.fromEntries(
    [
      'PATH',
      'HOME',
      'USERPROFILE',
      'SystemRoot',
      'TEMP',
      'TMP',
      'LOCALAPPDATA',
      'APPDATA',
      'SSL_CERT_FILE',
      'LANG',
    ].flatMap((name) => Deno.env.get(name) ? [[name, Deno.env.get(name)!]] : []),
  ),
  GIT_TERMINAL_PROMPT: '0',
  GH_HOST: 'github.com',
  GH_PROMPT_DISABLED: '1',
  GH_NO_UPDATE_NOTIFIER: '1',
  NO_COLOR: '1',
})

let active: Deno.ChildProcess | undefined
let interrupted = false
function killChild(child?: Deno.ChildProcess) {
  try {
    child?.kill('SIGKILL')
  } catch (error) {
    if (
      !(error instanceof Deno.errors.BadResource || error instanceof Deno.errors.NotFound ||
        error instanceof TypeError)
    ) throw error
  }
}
function stop() {
  interrupted = true
  killChild(active)
}

async function run(
  program: 'git' | 'gh' | 'codex' | 'claude' | 'sh',
  args: string[],
  cwd: string,
  input = '',
  seconds = 300,
  scope?: Scope,
) {
  if (interrupted && args[0] !== 'hooks/release.sh') throw Error('作业已取消。')
  const childEnv = env()
  if (
    (program === 'codex' || program === 'claude') && os !== 'windows' &&
    Deno.env.get('AIWS_JOB_KIND') === 'coding' && childEnv.HOME &&
    isAbsolute(childEnv.HOME) && !childEnv.HOME.includes(':')
  ) {
    const local = join(childEnv.HOME, '.local', 'bin')
    childEnv.PATH = childEnv.PATH ? childEnv.PATH + ':' + local : local
  }
  const invocation = scope
    ? isolate(program, args, cwd, scope, childEnv)
    : { program, args, env: childEnv }
  const command = new Deno.Command(invocation.program, {
    args: invocation.args,
    cwd,
    clearEnv: true,
    env: invocation.env,
    stdout: 'piped',
    stderr: 'piped',
    stdin: 'piped',
  })
  let child: Deno.ChildProcess
  try {
    child = command.spawn()
  } catch (error) {
    if (error instanceof Deno.errors.NotFound || error instanceof Deno.errors.PermissionDenied) {
      if (scope) throw Error('设备无法隔离项目，请检查 Linux 用户命名空间和 util-linux。')
      throw Error(`无法启动 ${program}，请检查执行设备上的安装位置和执行权限。`)
    }
    throw error
  }
  active = child
  const timeout = setTimeout(() => {
    killChild(child)
  }, seconds * 1000)
  try {
    const writer = child.stdin.getWriter()
    const send = async () => {
      try {
        if (input) await writer.write(encoder.encode(input))
      } finally {
        await writer.close()
      }
    }
    const [status, out, err] = await Promise.all([
      child.status,
      read(child.stdout),
      read(child.stderr),
      send(),
    ])
    if (scope && !status.success && /^(unshare|mount|setpriv|chroot):/m.test(err)) {
      throw Error('设备无法隔离项目，请检查用户和挂载命名空间、chroot 和 util-linux。')
    }
    return { ok: status.success, out, err, code: status.code }
  } catch (error) {
    killChild(child)
    await child.status
    throw error
  } finally {
    clearTimeout(timeout)
    active = undefined
  }
}

type Seen = Awaited<ReturnType<typeof run>>
function requireSuccess(r: Seen) {
  if (r.ok) return r.out
  if (/403|permission|protected branch/i.test(r.err)) throw Error('权限不足。')
  if (/404|could not resolve to a repository/i.test(r.err)) throw Error('仓库、分支或条目不可见。')
  if (/401|gh auth login|not logged in/i.test(r.err)) throw Error('GitHub 未登录。')
  throw Error('作业失败，退出码 ' + r.code)
}

const git = (dir: string, ...args: string[]) =>
  run(
    'git',
    [
      '-c',
      'core.hooksPath=' + (os === 'windows' ? 'NUL' : '/dev/null'),
      '-c',
      'commit.gpgsign=false',
      '-c',
      'user.name=AIWS',
      '-c',
      'user.email=aiws@users.noreply.github.com',
      '-c',
      'fetch.fsckObjects=true',
      ...args,
    ],
    dir,
    '',
    1800,
  )
const checked = async (dir: string, ...args: string[]) => requireSuccess(await git(dir, ...args))
const gh = (...args: string[]) => run('gh', args, Deno.cwd())
const query = async (...args: string[]) => requireSuccess(await gh(...args))
const lines = <T>(output: string): T[] =>
  output.split('\n').filter(Boolean).map((s) => JSON.parse(s))
async function info(repo: string) {
  const { id, nameWithOwner, defaultBranchRef, viewerPermission, hasIssuesEnabled, isArchived } =
    JSON.parse(
      await query(
        'repo',
        'view',
        repo,
        '--json',
        'id,nameWithOwner,defaultBranchRef,viewerPermission,hasIssuesEnabled,isArchived',
      ),
    )
  return {
    id,
    nameWithOwner,
    defaultBranchRef: { name: defaultBranchRef?.name || 'unknown' },
    viewerPermission: viewerPermission || 'NONE',
    hasIssuesEnabled,
    isArchived,
  }
}

function pickPull(raw: Record<string, unknown>, detail = false) {
  const { number, title, url, state, isDraft, baseRefName, headRefName, headRefOid, updatedAt } =
    raw
  const author = { login: (raw.author as { login: string } | null)?.login || 'unknown' }
  const statusCheckRollup = Array.isArray(raw.statusCheckRollup)
    ? raw.statusCheckRollup.map((row) =>
      Object.fromEntries(
        ['status', 'conclusion', 'state', 'name', 'context'].filter((key) =>
          typeof row[key] === 'string'
        ).map((key) => [key, row[key]]),
      )
    )
    : []
  return {
    number,
    title,
    url,
    state,
    isDraft,
    author,
    baseRefName,
    headRefName,
    headRefOid,
    updatedAt,
    statusCheckRollup,
    ...(detail ? { body: String(raw.body ?? '').slice(0, 6000) } : {}),
  }
}

const branchSha = async (repo: string, branch: string) =>
  await query('api', 'repos/' + repo + '/git/ref/heads/' + branch, '--jq', '.object.sha')

async function status(repo: string, base: string, device: string) {
  const result = { device, account: '', version: '', base_sha: '', missing: [] as string[] }
  try {
    result.version = (await query('--version')).split('\n')[0].replace(/^gh version /, '').slice(
      0,
      60,
    )
    await checked('.', '--version')
  } catch {
    return { ...result, problem: 'no_tools' }
  }
  if (!(await gh('auth', 'status', '--hostname', 'github.com')).ok) {
    return { ...result, problem: 'login' }
  }
  try {
    result.account = await query('api', 'user', '--jq', '.login')
  } catch {
    return { ...result, problem: 'account' }
  }
  const seen = await info(repo).catch(() => null)
  if (!seen) return { ...result, problem: 'hidden' }
  result.base_sha = await branchSha(repo, base).catch(() => '')
  for (
    const [endpoint, label] of [['issues', 'Issue'], ['pulls', 'PR'], ['actions/runs', 'Actions']]
  ) {
    if (endpoint === 'issues' && !seen.hasIssuesEnabled) continue
    if (!(await gh('api', 'repos/' + repo + '/' + endpoint + '?per_page=1', '--silent')).ok) {
      result.missing.push(label)
    }
  }
  return { ...result, info: seen }
}

async function readGitHub(job: Job, repo: string, device: string) {
  const { id, args } = job
  if (id === 'github.status') return await status(repo, String(args.base), device)
  if (id === 'github.issues') {
    const seen = await info(repo)
    if (!seen.hasIssuesEnabled) throw Error('仓库关闭了 Issues。')
    const since = args.since ? 'all&since=' + String(args.since) : 'open'
    const offset = Number(args.offset ?? 0)
    const pageSize = 100
    const page = Math.floor(offset / pageSize) + 1
    const output = await query(
      'api',
      `repos/${repo}/issues?state=${since}&sort=updated&direction=asc&per_page=${pageSize}&page=${page}`,
      '--jq',
      '.[] | {number, title, state, updated_at, html_url, author: (.user.login // ""), pull: (.pull_request != null), body: (if .pull_request then "" else (.body // "")[0:6000] end)}',
    )
    const rows = lines<Issue>(output)
    const items: Issue[] = []
    let remaining = receiptLimit - 4096
    for (const row of rows.slice(offset % pageSize)) {
      remaining -= encoder.encode(JSON.stringify(row)).byteLength + 1
      if (remaining < 0) {
        if (!items.length) throw Error('单条 Issue 超过作业回执大小限制。')
        return { id: seen.id, items, truncated: true }
      }
      items.push(row)
    }
    return { id: seen.id, items, truncated: rows.length === pageSize }
  }
  if (id === 'github.pulls') {
    const seen = await info(repo)
    const items = JSON.parse(
      await query(
        'pr',
        'list',
        '-R',
        repo,
        '--state',
        'open',
        '--limit',
        '501',
        '--json',
        pullFields,
      ),
    )
    return {
      id: seen.id,
      items: items.slice(0, 500).map((raw: Record<string, unknown>) => pickPull(raw)),
      truncated: items.length > 500,
    }
  }
}

async function remote(job: Job, root: string, tmp: string, device: string) {
  const { id, args } = job
  const repo = String(args.repo)
  const base = String(args.base)
  const branch = String(args.branch)
  const head = String(args.head)
  const number = String(args.number)
  const simple = await readGitHub(job, repo, device)
  if (simple) return simple
  if (id === 'github.candidate') return await candidate(repo, args, tmp)
  if (['github.issue', 'github.propose', 'github.review'].includes(id)) {
    return await writeGitHub(id, args, repo, root)
  }
  const dir = join(root, 'repos', sha(repo.toLowerCase()) + '.git')
  if (!await exists(dir)) await checked(root, 'init', '--bare', '--quiet', dir)
  const url = 'https://github.com/' + repo + '.git'
  const online = (...params: string[]) =>
    checked(
      dir,
      '-c',
      'credential.helper=',
      '-c',
      'credential.https://github.com.helper=!gh auth git-credential',
      ...params,
    )
  const fetch = async (ref: string, local: string) => {
    await online('fetch', '--quiet', '--no-tags', url, '+' + ref + ':' + local)
    return await checked(dir, 'rev-parse', '--verify', local)
  }
  const bundle = async (refs: string[]) => {
    const file = join(tmp, 'source.bundle')
    await checked(dir, 'bundle', 'create', '--quiet', file, ...refs)
    return await publish(file)
  }
  if (id === 'github.pull') {
    const pull = pickPull(
      JSON.parse(
        await query(
          'pr',
          'view',
          number,
          '-R',
          repo,
          '--json',
          pullFields + (args.detail ? ',body' : ''),
        ),
      ),
      !!args.detail,
    )
    if (!args.detail || pull.state !== 'OPEN') return { pull }
    const ref = 'refs/aiws/review'
    const diff = await query('pr', 'diff', number, '-R', repo, '--color', 'never')
    if (await fetch('refs/pull/' + number + '/head', ref) !== pull.headRefOid) {
      throw Error('PR 刚有新的提交，请重新审查。')
    }
    return { pull, diff: diff.slice(0, 50000), artifact: await bundle([ref]) }
  }
  const ref = 'refs/heads/' + branch
  const existing = async () => (await git(dir, 'rev-parse', '--verify', '--quiet', ref)).out
  const baseRef = 'refs/aiws/base/' + base
  const latest = () => fetch('refs/heads/' + base, baseRef)
  if (id === 'github.snapshot') {
    const commit = await latest()
    const tree = (await checked(dir, 'ls-tree', '-r', '--name-only', commit)).split('\n').slice(
      0,
      400,
    )
    const readme = (await git(dir, 'show', commit + ':README.md')).out.slice(0, 3000)
    return { sha: commit, tree, readme }
  }
  const pinned = async () => {
    const pin = (commit: string) => 'refs/aiws/pins/' + sha(base) + '/' + commit
    if (!args.sha) {
      const commit = await latest()
      await checked(dir, 'update-ref', pin(commit), commit)
      return commit
    }
    const commit = String(args.sha)
    if ((await git(dir, 'rev-parse', '--verify', '--quiet', pin(commit))).out !== commit) {
      throw Error('没有此仓库和目标分支的已确认版本，请先同步版本。')
    }
    return commit
  }
  if (id === 'github.prepare') {
    const commit = await pinned()
    const current = await existing()
    const owner = 'refs/aiws/tasks/' + sha(branch) + '/' + sha(String(args.key))
    const held = args.key && (await git(dir, 'rev-parse', '--verify', '--quiet', owner)).out
    if (
      branch === base || await online('ls-remote', '--heads', url, ref) ||
      current && (current !== commit || args.key && held !== commit)
    ) throw Error('开发分支已占用，请使用独立分支。')
    if (!current && !args.probe) {
      if (args.key) await checked(dir, 'update-ref', owner, commit)
      await checked(dir, 'update-ref', ref, commit, '0'.repeat(commit.length))
    }
    return { sha: commit }
  }
  if (id === 'github.bundle') {
    if ((await git(dir, 'show-ref', '--verify', '--quiet', 'refs/heads/' + base)).ok) {
      throw Error('任务分支不能用作产品入口或版本基线。')
    }
    const commit = await pinned()
    await checked(dir, 'update-ref', baseRef, commit)
    const sourceRef = 'refs/aiws/source/' + sha(repo.toLowerCase()) + '/' + base
    await checked(dir, 'update-ref', sourceRef, commit)
    const refs = [baseRef, sourceRef]
    for (const item of args.branches as Branch[]) {
      const source = 'refs/heads/' + item.branch
      if (await checked(dir, 'rev-parse', '--verify', source) !== item.head) {
        throw Error('计划记录的提交与受管仓库不一致，请核对后再执行。')
      }
      refs.push(source)
    }
    return { sha: commit, artifact: await bundle(refs) }
  }
  if (id === 'github.accept') {
    const old = String(args.old)
    const current = await existing()
    if (current !== old && current !== head) throw Error('开发分支已移动。')
    const file = await load(args.artifact as Artifact)
    const incoming = 'refs/aiws/incoming'
    await checked(dir, 'fetch', '--quiet', '--no-tags', file, '+' + ref + ':' + incoming)
    if (
      await checked(dir, 'rev-parse', '--verify', incoming) !== head ||
      !(await git(dir, 'merge-base', '--is-ancestor', old, head)).ok
    ) throw Error('提交包没有包含核准的基线。')
    if (current !== head) await checked(dir, 'update-ref', ref, head, old)
    return {
      head,
      stat: (await checked(dir, 'diff', '--stat=120', '--no-ext-diff', old, head)).slice(0, 4000),
    }
  }
  if (id === 'github.push') {
    if (branch === base || await existing() !== head || await latest() !== args.base_sha) {
      throw Error('分支已变化，请重新运行 DV 并验收。')
    }
    const there = (await online('ls-remote', '--heads', url, ref)).split(/\s/)[0]
    if (there !== head) {
      if (there && !(await git(dir, 'merge-base', '--is-ancestor', there, head)).ok) {
        throw Error('远程分支已由他人更新。')
      }
      await online('push', '--quiet', url, head + ':' + ref)
    }
    if (await branchSha(repo, branch) !== head) throw Error(unknown)
    return { head }
  }
  throw Error('未开放的 GitHub 操作。')
}

export async function writeGitHub(
  id: string,
  a: Job['args'],
  repo: string,
  root: string,
  remoteOnly = false,
) {
  const account = await query('api', 'user', '--jq', '.login')
  const number = String(a.number)
  const branch = String(a.branch)
  const key = String(a.key)
  const tag = id === 'github.review' ? 'review' : 'delivery'
  const marker = '<!-- aiws:' + tag + ' ' + key + (id === 'github.propose' ? ' ' + branch : '') +
    ' -->'
  const body = String(a.body).trimEnd() + '\n\n' + marker + '\n'
  const pending = join(root, 'pending-' + sha(JSON.stringify([id, repo, number, branch, key])))
  async function create<T>(read: () => Promise<T | undefined>, write: () => Promise<Seen>) {
    const prior = await read()
    if (prior) return prior
    if (await exists(pending)) throw Error(unknown)
    await Deno.writeTextFile(pending, '', { createNew: true })
    const made = await write()
    if (!made.ok && /HTTP 4\d\d|GraphQL:/.test(made.err)) {
      await Deno.remove(pending)
      requireSuccess(made)
    }
    for (const ms of [0, 250, 1000, 2000, 4000]) {
      await new Promise((done) => setTimeout(done, ms))
      const found = await read()
      if (found) {
        await Deno.remove(pending)
        return found
      }
    }
    throw Error(unknown)
  }
  if (id === 'github.issue') {
    const find = async () => {
      const all = lines<Issue>(
        await query(
          'api',
          '--paginate',
          'repos/' + repo + '/issues?state=all&per_page=100',
          '--jq',
          '.[] | select(.pull_request == null and ((.body // "") | contains("aiws:delivery"))) | {number, html_url, body, author:.user.login}',
        ),
      )
      const mine = all.filter((i) => i.author === account && i.body.includes(marker))
      if (mine.length > 1) {
        throw Error('找到 ' + mine.length + ' 个带同一交付标识的主 Issue，请人工核对。')
      }
      return mine[0]
    }
    const issue = await create(
      find,
      () =>
        run(
          'gh',
          ['issue', 'create', '-R', repo, '--title=' + a.title, '--body-file', '-'],
          Deno.cwd(),
          body,
        ),
    )
    const links = a.links as string[]
    const missing = links.filter((url) => !issue.body.includes(url))
    if (missing.length) {
      const updated = issue.body.trimEnd() + '\n\n' + missing.map((url) => '- ' + url).join('\n') +
        '\n'
      requireSuccess(
        await run(
          'gh',
          ['issue', 'edit', String(issue.number), '-R', repo, '--body-file', '-'],
          Deno.cwd(),
          updated,
        ),
      )
      const current = await find()
      if (!current || missing.some((url) => !current.body.includes(url))) throw Error(unknown)
    }
    return { number: issue.number, html_url: issue.html_url }
  }
  if (id === 'github.propose') {
    const dir = join(root, 'repos', sha(repo.toLowerCase()) + '.git')
    if (
      branch === a.base || !remoteOnly && (!await exists(dir) ||
          await checked(dir, 'rev-parse', '--verify', 'refs/heads/' + branch) !== a.head) ||
      await branchSha(repo, branch) !== a.head ||
      await branchSha(repo, String(a.base)) !== a.base_sha
    ) throw Error('分支已变化，请重新运行 DV 并验收。')
    const find = async () => {
      const all: Pull[] = JSON.parse(
        await query(
          'pr',
          'list',
          '-R',
          repo,
          '--state',
          'all',
          '--head',
          branch,
          '--limit',
          '100',
          '--json',
          'number,url,state,body,isDraft,baseRefName,headRefOid,author',
        ),
      )
      const mine = all.filter((p) => p.author?.login === account && p.body.includes(marker))
      if (mine.length > 1) throw Error('多个带同一标识的 PR，请人工核对。')
      if (
        mine.length &&
        (mine[0].headRefOid !== a.head || mine[0].baseRefName !== a.base ||
          !mine[0].body.includes(String(a.body)))
      ) throw Error('已有 PR 与交付清单不一致。')
      if (!mine.length && all.some((p) => p.state === 'OPEN')) throw Error('该分支已有其他 PR。')
      return mine[0]
    }
    const pull = await create(
      find,
      () =>
        run(
          'gh',
          [
            'pr',
            'create',
            '-R',
            repo,
            '--base',
            String(a.base),
            '--head',
            branch,
            ...(a.draft ? ['--draft'] : []),
            '--title=' + a.title,
            '--body-file',
            '-',
          ],
          Deno.cwd(),
          body,
        ),
    )
    return { number: pull.number, url: pull.url, state: pull.state, isDraft: pull.isDraft }
  }
  const path = 'repos/' + repo + '/pulls/' + number + '/reviews'
  const find = async () =>
    lines<Issue>(
      await query(
        'api',
        '--paginate',
        path + '?per_page=100',
        '--jq',
        '.[] | select((.body // "") | contains("aiws:review")) | {html_url,body,author:.user.login}',
      ),
    ).find((r) => r.author === account && r.body.includes(marker))
  const pull = JSON.parse(
    await query('pr', 'view', number, '-R', repo, '--json', 'state,headRefOid'),
  )
  if (pull.state !== 'OPEN' || pull.headRefOid !== a.head) throw Error('PR 已过期，请重新审查。')
  const sent = await create(find, async () => {
    return await run(
      'gh',
      ['api', '--method', 'POST', path, '--input', '-'],
      Deno.cwd(),
      JSON.stringify({
        commit_id: a.head,
        body,
        event: a.kind === 'comment' ? 'COMMENT' : 'REQUEST_CHANGES',
      }),
    )
  })
  return { html_url: sent.html_url }
}

async function writeBytes(file: Deno.FsFile, data: Uint8Array) {
  for (let offset = 0; offset < data.length;) offset += await file.write(data.subarray(offset))
}

async function readBytes(file: Deno.FsFile, size: number) {
  const bytes = new Uint8Array(size)
  for (let offset = 0; offset < size;) {
    const length = await file.read(bytes.subarray(offset))
    if (!length) throw Error('产物不完整。')
    offset += length
  }
  return bytes
}

async function candidate(repo: string, args: Job['args'], tmp: string) {
  const result = { ci: '', sha: '', checksum: false, signed: false }
  const build = String(args.build)
  const fetched = await gh('run', 'view', build, '-R', repo, '--json', 'headSha,status,conclusion')
  if (!fetched.ok) return { ...result, report: '读不到 Actions 运行 ' + build + '。' }
  const info = JSON.parse(fetched.out)
  result.sha = info.headSha
  result.ci = info.status === 'completed' ? info.conclusion : info.status
  if (result.ci !== 'success') return { ...result, report: 'CI 未通过。' }
  const dir = join(tmp, 'candidate')
  if (
    !(await gh('run', 'download', build, '-R', repo, '--name=' + args.artifact, '--dir', dir)).ok
  ) return { ...result, report: '缺少产物。' }
  const sums = join(dir, 'SHA256SUMS')
  if (await regular(sums) > 16384) throw Error('校验清单过大。')
  const files: FileEntry[] = []
  const seen = new Set<string>()
  for (const line of (await Deno.readTextFile(sums)).trim().split(/\r?\n/)) {
    const [, hash, name] = line.match(/^([0-9a-f]{64}) [ *](.+)$/) ?? []
    if (!name || !safeName(name) || seen.has(name.toLowerCase()) || files.length >= 64) {
      throw Error('校验清单含无效文件名。')
    }
    seen.add(name.toLowerCase())
    const path = join(dir, name)
    if (await digest(path) !== hash) return { ...result, report: '产物校验失败。' }
    files.push({ name, size: await regular(path), sha256: hash })
  }
  if (!seen.has('version') || !seen.has('release-test.sh') || files.length < 3) {
    throw Error('产物缺少测试所需的文件。')
  }
  for await (const entry of Deno.readDir(dir)) {
    if (!entry.isFile || entry.name !== 'SHA256SUMS' && !seen.has(entry.name.toLowerCase())) {
      throw Error('产物包含未声明的数据。')
    }
  }
  result.checksum = true
  const version = join(dir, 'VERSION')
  if (await regular(version) > 1024 || (await Deno.readTextFile(version)).trim() !== args.version) {
    return { ...result, report: '产物版本不符。' }
  }
  for (const { name } of files) {
    if (
      !(await gh(
        'attestation',
        'verify',
        join(dir, name),
        '-R',
        repo,
        '--source-digest',
        result.sha,
      )).ok
    ) return { ...result, report: '产物签名或来源未通过核验。' }
  }
  result.signed = true
  const path = join(tmp, 'candidate.bin')
  const file = await Deno.open(path, { createNew: true, write: true })
  try {
    const header = encoder.encode(JSON.stringify(files))
    const length = new Uint8Array(4)
    new DataView(length.buffer).setUint32(0, header.byteLength)
    await writeBytes(file, length)
    await writeBytes(file, header)
    for (const { name } of files) {
      for await (const bytes of (await Deno.open(join(dir, name))).readable) {
        await writeBytes(file, bytes)
      }
    }
  } finally {
    file.close()
  }
  return { ...result, artifact: await publish(path), report: '版本、提交、校验和及签名一致。' }
}

async function unpack(ref: Artifact, dir: string) {
  const file = await Deno.open(await load(ref))
  try {
    const size = new DataView((await readBytes(file, 4)).buffer).getUint32(0)
    if (!size || size > 16384) throw Error('产物清单无效。')
    const files: FileEntry[] = JSON.parse(decoder.decode(await readBytes(file, size)))
    if (!Array.isArray(files) || files.length > 64) throw Error('产物清单无效。')
    for (const item of files) {
      if (
        !safeName(item.name) || !Number.isSafeInteger(item.size) || item.size < 0 ||
        item.size > 1024 ** 3
      ) throw Error('产物文件无效。')
      const path = join(dir, item.name)
      const out = await Deno.open(path, { createNew: true, write: true })
      try {
        for (let left = item.size; left > 0; left -= 65536) {
          await writeBytes(out, await readBytes(file, Math.min(left, 65536)))
        }
      } finally {
        out.close()
      }
      if (await digest(path) !== item.sha256) throw Error('产物摘要不一致。')
    }
    if (await file.read(new Uint8Array(1)) !== null) throw Error('产物包含未声明的数据。')
  } finally {
    file.close()
  }
}

async function ask(a: Job['args'], cwd: string, tmp: string, edit: boolean, scope?: Scope) {
  const prompt = String(a.prompt)
  if (a.tool === 'codex') {
    const file = join(tmp, 'answer.txt')
    const seen = await run(
      'codex',
      [
        'exec',
        '--sandbox',
        edit ? 'workspace-write' : 'read-only',
        '--skip-git-repo-check',
        '--output-last-message',
        file,
        '-',
      ],
      cwd,
      prompt,
      3600,
      scope,
    )
    if (!seen.ok) return { ok: false, text: '开发工具未完成操作。' }
    if (await regular(file) > 256000) throw Error('执行器回答过长。')
    return { ok: true, text: await Deno.readTextFile(file) }
  }
  if (a.tool !== 'claude') throw Error('不支持该开发工具。')
  const tools = edit ? 'Read,Edit,Write,Glob,Grep,Bash' : 'Read,Glob,Grep'
  const seen = await run(
    'claude',
    [
      '-p',
      '--output-format',
      'json',
      '--strict-mcp-config',
      '--tools',
      tools,
      '--allowedTools',
      tools,
      ...(edit ? ['--permission-mode', 'acceptEdits'] : []),
    ],
    cwd,
    prompt,
    3600,
    scope,
  )
  if (!seen.ok) return { ok: false, text: '开发工具未完成操作。' }
  const answer = JSON.parse(seen.out)
  return { ok: !answer.is_error, text: String(answer.result ?? '') }
}

async function analyze(a: Job['args'], tmp: string, device: string) {
  const dir = join(tmp, 'analysis')
  await mkdir(dir)
  if (a.artifact) {
    const file = await load(a.artifact as Artifact)
    await checked(dir, 'init', '--quiet')
    await checked(dir, 'fetch', '--quiet', '--no-tags', file, 'refs/aiws/review')
    await checked(dir, 'checkout', '--quiet', '--detach', 'FETCH_HEAD')
  }
  const result = await ask(a, dir, tmp, false)
  if (!result.ok) throw Error('只读分析失败。')
  return { device, text: clipAnswer(result.text) }
}

function clipAnswer(text: string) {
  if (text.length > 60000) throw Error('执行器回答过长。')
  return text
}

type TaskRepo = Omit<Repository, 'branches'>
type TaskTree = { name: string; dir: string; cache: string; target: string; branch: string }

async function checkedDirectory(path: string) {
  if (!(await Deno.lstat(path)).isDirectory) throw Error('任务目录不能是文件或符号链接。')
}

async function taskHook(name: string) {
  const home = Deno.env.get(os === 'windows' ? 'USERPROFILE' : 'HOME')
  if (!home || !isAbsolute(home)) throw Error('找不到工作树脚本目录。')
  let path = home
  for (const part of ['.buckyos-aiws', 'hooks', 'worktrees', name + '.sh']) {
    path = join(path, part)
    if (!await exists(path)) throw Error('开发设备没有安装工作树脚本 ' + name + '。')
    const info = await Deno.lstat(path)
    if (
      info.isSymlink || info.mode !== null && (info.mode & 0o022) ||
      info.uid !== null && info.uid !== 0 && info.uid !== userInfo().uid
    ) {
      throw Error('工作树脚本及目录必须由执行账号或管理员持有，且不能被其他用户修改。')
    }
  }
  await regular(path)
  return path
}

async function checkTree(tree: TaskTree, resume: boolean, update: boolean) {
  const { dir, cache, branch, target } = tree
  await checkedDirectory(dir)
  await regular(join(dir, '.git'))
  const common = await checked(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir')
  const top = await checked(dir, 'rev-parse', '--show-toplevel')
  if (
    await Deno.realPath(common) !== await Deno.realPath(cache) ||
    await Deno.realPath(top) !== await Deno.realPath(dir)
  ) throw Error('工作树与受管仓库不匹配。')
  const current = (await git(dir, 'symbolic-ref', '--quiet', 'HEAD')).out
  if (current !== (branch ? 'refs/heads/' + branch : '')) throw Error('工作树分支与计划不符。')
  const head = await checked(dir, 'rev-parse', 'HEAD')
  if (await checked(dir, 'status', '--porcelain') && (!resume || head !== target)) {
    throw Error('工作树中存在未确认的改动。')
  }
  if (head !== target && update && !resume) {
    if (branch) await checked(dir, 'merge', '--ff-only', '--quiet', target)
    else await checked(dir, 'checkout', '--quiet', '--detach', target)
  }
  if (await checked(dir, 'rev-parse', 'HEAD') !== target) throw Error('工作树的提交与计划不符。')
}

const repoCache = (root: string, repo: string) =>
  join(root, 'git', sha(repo.toLowerCase()) + '.git')
const preparedKey = (job: Job, repo: string, file?: Artifact) =>
  sha(JSON.stringify([
    job.run_id,
    job.identity,
    job.binding.profile_id,
    repo,
    job.args.branch,
    job.args.head,
    file?.id,
    job.args.resume,
  ]))

async function prepareWorktree(job: Job, root: string, tmp: string, device: string, local = false) {
  const a = job.args
  const task = String(a.task)
  const repos = a.repos as TaskRepo[]
  const primary = repos.find((r) => r.name === a.primary)!
  const edit = a.mode === 'develop'
  if (a.resume && a.resume !== device) throw Error('上次使用的设备有没提交的改动，请在原设备继续。')
  const tasks = join(root, 'tasks')
  for (const path of [tasks, join(root, 'git')]) {
    await mkdir(path)
    await checkedDirectory(path)
  }
  const project = join(tasks, task)
  const state = join(tasks, '.' + task + '.json')
  const key = sha(
    JSON.stringify([
      a.mode,
      a.worktree,
      a.hook,
      a.primary,
      a.branch,
      repos.map((r) => [r.name, r.repo, r.base]).sort(),
    ]),
  )
  const save = async (ready: boolean, prepared?: string) => {
    const next = join(tmp, 'task.json')
    await Deno.writeTextFile(next, JSON.stringify({ key, ready, prepared }), {
      createNew: true,
      mode: 0o600,
    })
    await Deno.rename(next, state)
  }
  let ready = false
  const heldState = await exists(state)
  if (heldState) {
    await regular(state)
    const held = JSON.parse(await Deno.readTextFile(state))
    if (held.key !== key) {
      throw Error('任务目录已被占用，或仓库、分支、工作树脚本已变化。请核对任务英文名。')
    }
    ready = held.ready === true
  } else {
    if (await exists(project)) throw Error('同名任务目录已存在，不能覆盖。')
    if (a.resume) throw Error('找不到含未提交改动的工作树，请在原设备继续。')
  }
  const hook = !ready && a.hook ? await taskHook(String(a.hook)) : undefined
  if (!heldState) await save(false)
  if (!ready) await mkdir(project)
  await checkedDirectory(project)
  const trees: TaskTree[] = []
  for (const r of repos) {
    const cache = repoCache(root, r.repo)
    if (!await exists(cache)) await checked(root, 'init', '--bare', '--quiet', cache)
    await checkedDirectory(cache)
    const branch = edit && r === primary ? String(a.branch) : ''
    const ref = branch ? 'refs/heads/' + branch : 'refs/aiws/base/' + r.base
    const target = branch ? String(a.head) : r.sha
    if (local) {
      if ((await git(cache, 'rev-parse', '--verify', target + '^{commit}')).out !== target) {
        throw Error('开发机缺少指定的提交，请先在原设备核实。')
      }
    } else {
      const file = await load(r.artifact)
      await checked(cache, 'fetch', '--quiet', '--no-tags', file, ref)
      if (await checked(cache, 'rev-parse', 'FETCH_HEAD') !== target) {
        throw Error('收到的提交包与计划不符。')
      }
    }
    const dir = join(project, r.name)
    const tree = { name: r.name, dir, cache, branch, target }
    trees.push(tree)
    if (await exists(dir)) {
      await checkTree(tree, !!branch && !!a.resume, true)
    } else if (ready || a.resume) {
      throw Error('工作树缺失，请检查任务目录。')
    } else if (!hook) {
      await checked(
        cache,
        'worktree',
        'add',
        '--quiet',
        ...(branch ? ['-b', branch] : ['--detach']),
        dir,
        target,
      )
    }
  }
  if (hook) {
    const input = trees.map((t) => [t.name, t.cache, t.target, t.branch || '-'].join('\t') + '\n')
      .join('')
    const result = await run('sh', [hook, task], tasks, input).catch((e) => {
      if (e instanceof Deno.errors.BrokenPipe || e instanceof TypeError) {
        throw Error('工作树脚本执行失败，请确认脚本读取了仓库清单。')
      }
      throw e
    })
    if (!result.ok) throw Error('工作树脚本执行失败，退出码 ' + result.code + '。')
    await checkedDirectory(project)
  }
  for (const tree of trees) await checkTree(tree, !!tree.branch && !!a.resume, false)
  const directory = join(project, primary.name)
  if (edit) {
    await save(true, preparedKey(job, primary.repo, primary.artifact))
    return { device, directory, worktree: 'wt.' + task + '.' + primary.name }
  }
  await save(true)
  const result = await ask(a, directory, tmp, false, local ? { writes: [tmp] } : undefined)
  if (!result.ok) throw Error('只读分析失败。')
  return { device, directory, text: clipAnswer(result.text) }
}

async function preparedDirectory(job: Job, root: string, task: string, name: string) {
  const a = job.args
  const tasks = join(root, 'tasks')
  await checkedDirectory(tasks)
  await checkedDirectory(join(tasks, task))
  const state = join(tasks, '.' + task + '.json')
  await regular(state)
  const held = JSON.parse(await Deno.readTextFile(state))
  const repo = String(a.repo)
  if (!held.ready || held.prepared !== preparedKey(job, repo, a.artifact as Artifact)) {
    throw Error('请先在本次运行中准备开发工作树。')
  }
  const dir = join(tasks, task, name)
  await checkTree(
    { name, dir, cache: repoCache(root, repo), branch: String(a.branch), target: String(a.head) },
    !!a.resume,
    false,
  )
  return dir
}

async function legacyCheckout(a: Job['args'], root: string, tmp: string) {
  const branch = String(a.branch)
  const head = String(a.head)
  const dir = join(root, 'work', sha(JSON.stringify([a.repo, a.worktree])))
  const file = await load(a.artifact as Artifact)
  const first = !await exists(dir)
  const checkout = first ? join(tmp, 'checkout') : dir
  await mkdir(checkout)
  if (first) await checked(checkout, 'init', '--quiet')
  else {
    if (await checked(dir, 'symbolic-ref', '--short', 'HEAD') !== branch) {
      throw Error('工作树分支与计划不符。')
    }
    if (
      await checked(dir, 'status', '--porcelain') &&
      (!a.resume || await checked(dir, 'rev-parse', 'HEAD') !== head)
    ) throw Error('工作树中存在未确认的改动。')
  }
  await checked(checkout, 'fetch', '--quiet', '--no-tags', file, 'refs/heads/' + branch)
  if (await checked(checkout, 'rev-parse', 'FETCH_HEAD') !== head) {
    throw Error('收到的提交包与计划不符。')
  }
  if (first) {
    await checked(checkout, 'checkout', '--quiet', '-b', branch, head)
    await mkdir(join(root, 'work'))
    await Deno.rename(checkout, dir)
  } else if (await checked(dir, 'rev-parse', 'HEAD') !== head) {
    await checked(dir, 'merge', '--ff-only', '--quiet', head)
  }
  if (await checked(dir, 'rev-parse', 'HEAD') !== head) throw Error('工作树中有未收回的提交。')
  return dir
}

async function develop(job: Job, root: string, tmp: string, device: string, local = false) {
  const a = job.args
  if (a.resume && a.resume !== device) throw Error('上次使用的设备有没提交的改动，请在原设备继续。')
  const branch = String(a.branch)
  const head = String(a.head)
  const task = /^wt\.([a-z][a-z0-9-]{0,47})\.([A-Za-z0-9][A-Za-z0-9_-]{0,39})$/.exec(
    String(a.worktree),
  )
  const dir = task
    ? await preparedDirectory(job, root, task[1], task[2])
    : await legacyCheckout(a, root, tmp)
  const scope = local ? { writes: [tmp, dir] } : undefined
  const seen = await ask(a, dir, tmp, true, scope)
  const text = seen.ok
    ? clipAnswer(seen.text)
    : JSON.stringify({ status: 'failed', summary: seen.text })
  if (
    await checked(dir, 'symbolic-ref', '--short', 'HEAD') !== branch ||
    await checked(dir, 'rev-parse', 'HEAD') !== head
  ) throw Error('执行器切换了分支或更改了提交。')
  const files = await checked(dir, 'status', '--porcelain')
  let answer
  try {
    answer = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] ?? '{}')
  } catch {
    answer = {}
  }
  if (answer.status !== 'done' || !files) {
    return { text, device, head, dirty: files ? files.split('\n').length : 0 }
  }
  await checked(dir, 'add', '--all')
  await checked(
    dir,
    'commit',
    '--quiet',
    '-m',
    String(answer.summary || 'AIWS development').slice(0, 2000),
  )
  const commit = await checked(dir, 'rev-parse', 'HEAD')
  let artifact: Artifact | undefined
  if (local) {
    await checked(dir, 'update-ref', 'refs/aiws/pins/' + commit, commit)
  } else {
    const packed = join(tmp, 'changes.bundle')
    await checked(dir, 'bundle', 'create', '--quiet', packed, 'refs/heads/' + branch, '^' + head)
    artifact = await publish(packed)
  }
  const check = await verifyScript(dir, 'verify', scope)
  return {
    text,
    device,
    head: commit,
    ...(artifact ? { artifact } : {}),
    ...(check ? { verified: check.ok, report: clip(check.out + '\n' + check.err) } : {}),
  }
}

async function verifyScript(dir: string, name: 'verify' | 'integration', scope?: Scope) {
  const script = '.aiws/' + name + '.sh'
  const path = join(dir, script)
  if (!await exists(path)) return
  if (!(await Deno.lstat(join(dir, '.aiws'))).isDirectory) throw Error('验证目录无效。')
  await regular(path)
  return await run('sh', [script], dir, '', 3600, scope)
}

async function verify(a: Job['args'], tmp: string, device: string, localRoot?: string) {
  const repos = a.repos as Repository[]
  const notes: string[] = []
  const primary = repos.find((r) => r.name === a.primary)
  if (!primary) throw Error('缺少主验证仓库。')
  const joint = join(tmp, 'joint')
  await mkdir(joint)
  for (const r of repos) {
    if (!safeName(r.name)) throw Error('无效的仓库名称。')
    const file = localRoot ? repoCache(localRoot, r.repo) : await load(r.artifact)
    const dir = join(joint, r.name)
    await Deno.mkdir(dir)
    await checked(dir, 'init', '--quiet')
    await checked(
      dir,
      'fetch',
      '--quiet',
      '--no-tags',
      file,
      localRoot ? 'refs/aiws/pins/' + r.sha : 'refs/aiws/base/' + r.base,
      ...r.branches.map((b) =>
        (localRoot ? 'refs/aiws/pins/' + b.head : 'refs/heads/' + b.branch) + ':refs/aiws/in/' +
        b.branch
      ),
    )
    if (await checked(dir, 'rev-parse', 'FETCH_HEAD') !== r.sha) throw Error('目标分支提交不符。')
    await checked(dir, 'checkout', '--quiet', '--detach', r.sha)
    notes.push('### ' + r.repo + ' · ' + r.base + ' ' + r.sha)
    for (const { branch, head } of r.branches) {
      if (await checked(dir, 'rev-parse', '--verify', 'refs/aiws/in/' + branch) !== head) {
        throw Error('开发分支提交不符。')
      }
      notes.push('- ' + branch + ' ' + head)
      const merged = await git(dir, 'merge', '--no-ff', '--no-edit', '--quiet', head)
      if (!merged.ok) {
        const conflicts = await checked(dir, 'diff', '--name-only', '--diff-filter=U')
        return {
          device,
          status: conflicts ? 'conflict' : 'failed',
          report: clip(notes.join('\n') + '\n' + (conflicts || merged.err)),
        }
      }
    }
    notes.push('- 组合后 ' + await checked(dir, 'rev-parse', 'HEAD'))
  }
  const scope = localRoot || repos.some((r) => !r.branches.length)
    ? { writes: repos.filter((r) => r.branches.length).map((r) => join(joint, r.name)) }
    : undefined
  let ran = 0, failed = false
  async function check(r: Repository, name: 'verify' | 'integration') {
    const seen = await verifyScript(join(joint, r.name), name, scope)
    if (!seen) return
    ran++
    if (!seen.ok) failed = true
    notes.push(
      r.name + ' · ' + name + '.sh ' + (seen.ok ? '通过' : '没有通过') + '\n' +
        clip(seen.out + '\n' + seen.err),
    )
  }
  for (const r of repos) await check(r, 'verify')
  await check(primary, 'integration')
  if (!ran) notes.push('没有可运行的验证。')
  return {
    device,
    status: ran && !failed ? 'passed' : 'failed',
    report: notes.join('\n').slice(-20000),
  }
}

async function test(a: Job['args'], tmp: string, device: string) {
  const dir = join(tmp, 'candidate')
  await mkdir(dir)
  await unpack(a.artifact as Artifact, dir)
  const parts: Record<string, boolean | null> = {
    depends: null,
    install: null,
    upgrade: null,
    regress: null,
  }
  const notes: string[] = []
  for (const part of Object.keys(parts)) {
    const seen = await run('sh', ['release-test.sh', part], dir, '', 3600)
    parts[part] = seen.ok
    notes.push(part + '\n' + clip(seen.out + '\n' + seen.err))
    if (!seen.ok && part === 'depends') break
  }
  return { device, ...parts, report: notes.join('\n') }
}

async function environment(runJob: () => Promise<unknown>) {
  const marker = '.leased'
  async function release() {
    if (!await exists(marker)) return
    await regular('hooks/release.sh')
    if (await regular(marker) > 64) throw Error('环境占用标记异常。')
    const owner = await Deno.readTextFile(marker)
    if (!/^[0-9a-f-]{36}$/.test(owner)) throw Error('环境占用标记异常。')
    requireSuccess(await run('sh', ['hooks/release.sh', owner], Deno.cwd()))
    await Deno.remove(marker)
  }
  await release()
  if (!await exists('hooks/claim.sh')) return await runJob()
  await regular('hooks/claim.sh')
  await regular('hooks/release.sh')
  const owner = crypto.randomUUID()
  await Deno.writeTextFile(marker, owner, { createNew: true, mode: 0o600 })
  try {
    const held = await run('sh', ['hooks/claim.sh', owner], Deno.cwd())
    if (!held.ok) {
      throw Error('环境占用失败。' + clip(held.err))
    }
    return await runJob()
  } finally {
    await release()
  }
}

export function matchesJobProfile(
  job: Job,
  kind: string | undefined,
  isolation: string | undefined,
) {
  const coding = job.id.startsWith('coding.')
  if (kind !== undefined) {
    return kind === 'coding' && coding && !job.binding.isolated && isolation === '0'
  }
  return job.binding.isolated === coding && coding === (isolation === '1')
}

export { analyze, develop, environment, prepareWorktree, test, verify }

export const projectIO = {
  sha,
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
}

async function execute(job: Job) {
  const { binding, args, id } = job
  const device = binding.name || binding.runtime_id
  const github = id.startsWith('github.')
  const user = userInfo()
  if (
    user.username !== binding.account || !github && user.uid === 0 ||
    !matchesJobProfile(job, Deno.env.get('AIWS_JOB_KIND'), Deno.env.get('AIWS_ISOLATED'))
  ) throw Error('作业账号或执行配置不匹配。')
  if ((binding.os && binding.os !== os) || (args.os && args.os !== os)) {
    throw Error('作业平台不匹配。')
  }
  const grants = (name: string) => Deno.env.get(name)?.split(',').map((s) => s.trim()) ?? []
  const repos = grants('AIWS_REPOS').map((repo) => repo.toLowerCase())
  if (
    !grants('AIWS_WORKSPACES').includes(job.workspace_id) ||
    binding.repos.some((repo) => !repos.includes(repo))
  ) throw Error('设备没有授权此工作区或仓库。')
  if (
    id === 'coding.project' &&
    [args.expected, args.resume].some((target) => target && target !== binding.runtime_id)
  ) {
    throw Error('请在批准的设备上继续，换设备前须在原设备完成交接。')
  }
  const root = join(Deno.cwd(), 'workspaces', sha(job.workspace_id))
  if (id === 'coding.project') await projectRoot(job, root, projectIO)
  else await mkdir(root)
  await mkdir('artifacts')
  await checkedDirectory('artifacts')
  const lock = await Deno.open('.job.lock', { create: true, read: true, write: true })
  try {
    if (!lock.tryLockSync(id !== 'coding.project')) throw Error('设备正在执行另一项作业。')
    const receipt = join(root, 'receipt-' + sha(job.operation_id) + '.json')
    const key = sha(JSON.stringify([job.id, job.version, job.identity, job.run_id, binding, args]))
    if (await exists(receipt)) {
      const old = JSON.parse(await Deno.readTextFile(receipt))
      if (old.key !== key) throw Error('相同操作编号的请求不一致。')
      if ('result' in old) return old.result
      throw Error(unknown)
    }
    const tmp = await Deno.makeTempDir({ dir: root, prefix: 'job-' })
    try {
      await Deno.writeTextFile(receipt, JSON.stringify({ key }), { createNew: true, mode: 0o600 })
      const work = async () => {
        if (github) return await remote(job, root, tmp, device)
        if (id === 'coding.project') return await runProject(job, root, tmp, device, projectIO)
        if (id === 'coding.analyze') return await analyze(args, tmp, device)
        if (id === 'coding.worktree') return await prepareWorktree(job, root, tmp, device)
        if (id === 'coding.develop') return await develop(job, root, tmp, device)
        if (id === 'coding.verify') return await environment(() => verify(args, tmp, device))
        if (id === 'coding.test') return await environment(() => test(args, tmp, device))
        throw Error('未授权的作业。')
      }
      const result = await work()
      validateResult(id, result)
      const data = JSON.stringify({ key, result })
      if (encoder.encode(data).byteLength > receiptLimit) throw Error('作业回执超过大小限制。')
      const next = join(tmp, 'receipt')
      await Deno.writeTextFile(next, data, { createNew: true, mode: 0o600 })
      await Deno.rename(next, receipt)
      return result
    } finally {
      await Deno.remove(tmp, { recursive: true })
    }
  } finally {
    lock.close()
  }
}

if (import.meta.main) {
  try {
    const job = validateJob(await new Response(Deno.stdin.readable).json())
    if (os !== 'windows') Deno.addSignalListener('SIGTERM', stop)
    Deno.addSignalListener('SIGINT', stop)
    const result = await execute(job)
    validateResult(job.id, result)
    console.log(JSON.stringify({ ok: true, result }))
  } catch (error) {
    const message = error instanceof Error && error.constructor === Error
      ? clip(error.message)
      : '作业请求或执行环境无效。'
    console.log(
      JSON.stringify({
        ok: false,
        error: { code: message === unknown ? 'OUTCOME_UNKNOWN' : 'JOB_FAILED', message },
      }),
    )
  }
}
