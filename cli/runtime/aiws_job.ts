import { createHash } from 'node:crypto'
import { userInfo } from 'node:os'
import { join } from 'node:path'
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

const env = () => ({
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
) {
  if (interrupted && args[0] !== 'hooks/release.sh') throw Error('作业已取消。')
  const child = new Deno.Command(program, {
    args,
    cwd,
    clearEnv: true,
    env: env(),
    stdout: 'piped',
    stderr: 'piped',
    stdin: 'piped',
  }).spawn()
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
    const output = await query(
      'api',
      '--paginate',
      'repos/' + repo + '/issues?state=' + since + '&sort=updated&direction=asc&per_page=100',
      '--jq',
      '.[] | {number, title, state, updated_at, html_url, author: .user.login, pull: (.pull_request != null), body: ((.body // "")[0:6000])}',
    )
    const items = lines<Issue>(output)
    let total = 0
    const stop = items.findIndex((item) => (total += JSON.stringify(item).length) > 50000)
    return { id: seen.id, items: stop < 0 ? items : items.slice(0, stop), truncated: stop >= 0 }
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
  if (id === 'github.prepare') {
    const commit = await latest()
    const current = await existing()
    if (
      branch === base || await online('ls-remote', '--heads', url, ref) ||
      current && current !== commit
    ) throw Error('开发分支已占用，请使用独立分支。')
    if (!current) await checked(dir, 'update-ref', ref, commit, '0'.repeat(commit.length))
    return { sha: commit }
  }
  if (id === 'github.bundle') {
    const commit = await latest()
    const refs = [baseRef]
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

async function writeGitHub(id: string, a: Job['args'], repo: string, root: string) {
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
      branch === a.base || !await exists(dir) ||
      await checked(dir, 'rev-parse', '--verify', 'refs/heads/' + branch) !== a.head ||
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

async function ask(a: Job['args'], cwd: string, tmp: string, edit: boolean) {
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

async function develop(a: Job['args'], root: string, tmp: string, device: string) {
  if (a.resume && a.resume !== device) throw Error('上次使用的设备有没提交的改动，请在原设备继续。')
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
  const seen = await ask(a, dir, tmp, true)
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
  const packed = join(tmp, 'changes.bundle')
  await checked(dir, 'bundle', 'create', '--quiet', packed, 'refs/heads/' + branch, '^' + head)
  const check = await verifyScript(dir, 'verify')
  return {
    text,
    device,
    head: commit,
    artifact: await publish(packed),
    ...(check ? { verified: check.ok, report: clip(check.out + '\n' + check.err) } : {}),
  }
}

async function verifyScript(dir: string, name: 'verify' | 'integration') {
  const script = '.aiws/' + name + '.sh'
  const path = join(dir, script)
  if (!await exists(path)) return
  if (!(await Deno.lstat(join(dir, '.aiws'))).isDirectory) throw Error('验证目录无效。')
  await regular(path)
  return await run('sh', [script], dir, '', 3600)
}

async function verify(a: Job['args'], tmp: string, device: string) {
  const repos = a.repos as Repository[]
  const notes: string[] = []
  const primary = repos.find((r) => r.name === a.primary)
  if (!primary) throw Error('缺少主验证仓库。')
  const joint = join(tmp, 'joint')
  await mkdir(joint)
  for (const r of repos) {
    if (!safeName(r.name)) throw Error('无效的仓库名称。')
    const file = await load(r.artifact)
    const dir = join(joint, r.name)
    await Deno.mkdir(dir)
    await checked(dir, 'init', '--quiet')
    await checked(
      dir,
      'fetch',
      '--quiet',
      '--no-tags',
      file,
      'refs/aiws/base/' + r.base,
      ...r.branches.map((b) => 'refs/heads/' + b.branch + ':refs/aiws/in/' + b.branch),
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
  let ran = 0, failed = false
  async function check(r: Repository, name: 'verify' | 'integration') {
    const seen = await verifyScript(join(joint, r.name), name)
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

async function execute(job: Job) {
  const { binding, args, id } = job
  const device = binding.name || binding.runtime_id
  const github = id.startsWith('github.')
  const isolated = Deno.env.get('AIWS_ISOLATED') === '1'
  const user = userInfo()
  if (
    user.username !== binding.account || !github && user.uid === 0 ||
    binding.isolated !== isolated || github === isolated
  ) throw Error('作业账号或隔离环境不匹配。')
  if ((binding.os && binding.os !== os) || (args.os && args.os !== os)) {
    throw Error('作业平台不匹配。')
  }
  const grants = (name: string) => Deno.env.get(name)?.split(',').map((s) => s.trim()) ?? []
  const repos = grants('AIWS_REPOS').map((repo) => repo.toLowerCase())
  if (
    !grants('AIWS_WORKSPACES').includes(job.workspace_id) ||
    binding.repos.some((repo) => !repos.includes(repo))
  ) throw Error('设备没有授权此工作区或仓库。')
  const root = join(Deno.cwd(), 'workspaces', sha(job.workspace_id))
  await mkdir(root)
  await mkdir('artifacts')
  const lock = await Deno.open('.job.lock', { create: true, read: true, write: true })
  try {
    if (!lock.tryLockSync(true)) throw Error('设备正在执行另一项作业。')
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
        if (id === 'coding.analyze') return await analyze(args, tmp, device)
        if (id === 'coding.develop') return await develop(args, root, tmp, device)
        if (id === 'coding.verify') return await environment(() => verify(args, tmp, device))
        if (id === 'coding.test') return await environment(() => test(args, tmp, device))
        throw Error('未授权的作业。')
      }
      const result = await work()
      validateResult(id, result)
      const data = JSON.stringify({ key, result })
      if (encoder.encode(data).byteLength > 256 * 1024) throw Error('作业回执超过大小限制。')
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
