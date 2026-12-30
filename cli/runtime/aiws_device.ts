import type { CommandDefinition, CommandModule, JsonSchema } from '../core/command.ts'
import { objectSchema } from '../core/aiws_policy.ts'
import { validateSchema } from '../core/argv.ts'
import { UsageError } from '../core/errors.ts'

type Fields = Record<string, unknown>
type Props = Record<string, JsonSchema>
export type Binding = {
  runtime_id: string
  profile_id: string
  executor_id?: string
  node_did?: string
  account: string
  repos: string[]
  isolated: boolean
  os?: string
  name?: string
}
export type Job = {
  id: string
  version: 1
  binding: Binding
  args: Fields
  trigger: 'manual' | 'schedule'
  workspace_id: string
  run_id: string
  operation_id: string
  identity: string
}
const str: JsonSchema = { type: 'string', maxLength: 200000 }
const short: JsonSchema = { type: 'string', minLength: 1, maxLength: 256 }
const num: JsonSchema = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
const bool: JsonSchema = { type: 'boolean' }
const sha: JsonSchema = { type: 'string', minLength: 40, maxLength: 64 }
const choice = (...values: string[]): JsonSchema => ({ type: 'string', enum: values })
const list = (items: JsonSchema, maxItems = 512): JsonSchema => ({ type: 'array', items, maxItems })
const obj = (props: Props, optional: string[] = []) =>
  objectSchema(props, Object.keys(props).filter((k) => !optional.includes(k)))
const os = choice('windows', 'linux', 'macos')
const tool = choice('claude', 'codex')
const taskName = { ...short, maxLength: 48 }
const repoAlias = { ...short, maxLength: 40 }
const binding = obj({
  runtime_id: short,
  profile_id: short,
  account: short,
  executor_id: short,
  node_did: short,
  repos: list(short, 50),
  isolated: bool,
  os,
  name: short,
}, ['executor_id', 'node_did', 'os', 'name'])
const artifact = obj({ id: sha, sha256: sha })
const branches = list(obj({ branch: short, head: sha }), 40)
const repo = short, base = short, branch = short, head = sha, number = num
const info = obj({
  id: short,
  nameWithOwner: short,
  viewerPermission: short,
  hasIssuesEnabled: bool,
  isArchived: bool,
  defaultBranchRef: obj({ name: short }),
})
const target = { repo, branch, head, base, base_sha: sha }
const message = { key: short, title: short, body: str }
const pull = obj({
  number,
  title: str,
  url: str,
  state: short,
  isDraft: bool,
  author: obj({ login: short }),
  baseRefName: short,
  headRefName: short,
  headRefOid: sha,
  updatedAt: short,
  statusCheckRollup: list(
    obj({ status: str, conclusion: str, state: str, name: str, context: str }, [
      'status',
      'conclusion',
      'state',
      'name',
      'context',
    ]),
  ),
  body: str,
}, ['body'])
const issue = obj({
  number,
  title: str,
  state: short,
  updated_at: str,
  html_url: str,
  author: str,
  pull: bool,
  body: str,
})
const phase: JsonSchema = { enum: [true, false, null] }
type Definition = [JsonSchema, JsonSchema, 'read' | 'write' | 'execute', number, boolean?]
const projectRepo = {
  name: repoAlias,
  repo,
  base,
  sha,
  role: choice('write', 'read', 'skip'),
  branch,
  head,
  artifact,
}
const projectInput = obj({
  mode: choice('preview', 'sync', 'analyze', 'plan', 'develop', 'inspect', 'handoff', 'reclaim'),
  version: taskName,
  primary: repoAlias,
  repos: list(obj(projectRepo, ['role', 'branch', 'head', 'artifact']), 40),
  entry: sha,
  start: short,
  task: taskName,
  worktree: short,
  description: str,
  expected: short,
  os,
  tool,
  prompt: str,
  resume: short,
}, [
  'entry',
  'start',
  'task',
  'worktree',
  'description',
  'expected',
  'os',
  'tool',
  'prompt',
  'resume',
])
const projectResult = obj({
  device: short,
  runtime: short,
  directory: str,
  cwd: short,
  text: str,
  report: str,
  approval: sha,
  missing: list(short, 40),
  bytes: { type: 'integer', minimum: 0 },
  repos: list(
    obj({
      ...projectRepo,
      directory: str,
      cache: str,
      dirty: { type: 'integer', minimum: 0 },
      verified: bool,
      report: str,
    }, [
      'sha',
      'role',
      'branch',
      'head',
      'artifact',
      'directory',
      'cache',
      'dirty',
      'verified',
      'report',
    ]),
    40,
  ),
}, ['cwd', 'text', 'report', 'approval', 'missing', 'bytes'])
const definitions: Record<string, Definition> = {
  'coding.project': [projectInput, projectResult, 'execute', 40],
  'github.status': [
    obj({ repo, base }),
    obj({
      device: short,
      account: str,
      version: str,
      info,
      base_sha: str,
      missing: list(short),
      problem: choice('no_tools', 'login', 'account', 'hidden'),
    }, ['info', 'problem']),
    'read',
    50,
    true,
  ],
  'github.issues': [
    obj({ repo, since: short, offset: { ...num, minimum: 0 } }, ['since', 'offset']),
    obj({ id: short, items: list(issue), truncated: bool }),
    'read',
    100,
    true,
  ],
  'github.pulls': [
    obj({ repo }),
    obj({ id: short, items: list(pull), truncated: bool }),
    'read',
    50,
    true,
  ],
  'github.pull': [
    obj({ repo, number, detail: bool }, ['detail']),
    obj({ pull, diff: str, artifact }, ['diff', 'artifact']),
    'read',
    100,
    true,
  ],
  'github.snapshot': [obj({ repo, base }), obj({ sha, tree: list(str), readme: str }), 'read', 50],
  'github.prepare': [
    obj({ repo, base, branch, sha, key: short, probe: bool }, ['sha', 'key', 'probe']),
    obj({ sha }),
    'write',
    80,
  ],
  'github.bundle': [
    obj({ repo, base, branches, sha }, ['sha']),
    obj({ sha, artifact }),
    'read',
    40,
  ],
  'github.accept': [
    obj({ repo, branch, old: sha, head, artifact, project: bool }, ['project']),
    obj({ head, stat: str }),
    'write',
    40,
  ],
  'github.push': [obj(target), obj({ head }), 'write', 40],
  'github.issue': [
    obj({ repo, ...message, links: list(str, 40) }),
    obj({ number, html_url: str }),
    'write',
    2,
  ],
  'github.propose': [
    obj({ ...target, ...message, draft: bool }),
    obj({ number, url: str, state: str, isDraft: bool }),
    'write',
    40,
  ],
  'github.review': [
    obj({ repo, number, head, key: short, kind: choice('comment', 'request'), body: str }),
    obj({ html_url: str }),
    'write',
    1,
  ],
  'github.candidate': [
    obj({ repo, build: num, artifact: short, version: str }),
    obj({ ci: str, sha: str, checksum: bool, signed: bool, artifact, report: str }, ['artifact']),
    'read',
    1,
  ],
  'coding.analyze': [
    obj({ tool, prompt: str, artifact }, ['artifact']),
    obj({ text: str, device: short }),
    'execute',
    1,
  ],
  'coding.worktree': [
    obj({
      mode: choice('plan', 'develop'),
      task: taskName,
      hook: taskName,
      primary: repoAlias,
      repos: list(obj({ name: repoAlias, repo, base, sha, artifact }), 40),
      tool,
      prompt: str,
      worktree: short,
      branch,
      head,
      resume: short,
    }, ['hook', 'tool', 'prompt', 'worktree', 'branch', 'head', 'resume']),
    obj({ device: short, directory: str, text: str, worktree: short }, ['text', 'worktree']),
    'execute',
    1,
  ],
  'coding.develop': [
    obj({ tool, prompt: str, os, repo, branch, head, artifact, worktree: short, resume: short }, [
      'resume',
    ]),
    obj({
      text: str,
      device: short,
      head,
      artifact,
      verified: bool,
      report: str,
      dirty: { type: 'integer', minimum: 0 },
    }, ['artifact', 'verified', 'report', 'dirty']),
    'execute',
    1,
  ],
  'coding.verify': [
    obj({
      repos: list(obj({ name: short, repo, base, sha, branches, artifact }), 40),
      primary: short,
    }),
    obj({ device: short, status: choice('passed', 'failed', 'conflict'), report: str }),
    'execute',
    1,
  ],
  'coding.test': [
    obj({ os, artifact }),
    obj({
      device: short,
      depends: phase,
      install: phase,
      upgrade: phase,
      regress: phase,
      report: str,
    }),
    'execute',
    1,
  ],
}

function refused(): never {
  throw new UsageError('COMMAND_DENIED', 'command is outside the approved job or resource scope')
}
function bind(id: string, raw: Fields): Binding {
  validateSchema(raw, binding, 'binding')
  const b = raw as Binding
  const managedNode = !!b.node_did && /^aiws-ws-[0-9a-f]{32}$/.test(b.profile_id)
  if (id.startsWith('coding.') ? !b.isolated && !managedNode : b.isolated) refused()
  if (
    Boolean(b.node_did) === Boolean(b.executor_id) ||
    /^(root|administrator|system)$/i.test(b.account) || !b.repos.length ||
    b.repos.some((r) =>
      !/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_][a-z0-9._-]{0,99}$/i.test(r) || r.includes('..') ||
      r.endsWith('.')
    )
  ) refused()
  return { ...b, repos: [...new Set(b.repos.map((x) => x.toLowerCase()))].sort() }
}

function checkWorktree(a: Fields, repos: { name: string; repo: string }[], primary: Fields) {
  const reserved = /^(con|prn|aux|nul|com\d|lpt\d)$/i
  for (const key of ['task', 'hook']) {
    if (!(key in a)) continue
    const name = String(a[key])
    if (!/^[a-z][a-z0-9-]{0,47}$/.test(name) || name.endsWith('-') || reserved.test(name)) {
      refused()
    }
  }
  for (const { name } of repos) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(name) || reserved.test(name)) refused()
  }
  if (new Set(repos.map((r) => r.repo.toLowerCase())).size !== repos.length) refused()
  if (a.mode === 'plan') {
    if (
      !a.tool || !String(a.prompt ?? '').trim() ||
      ['worktree', 'branch', 'head', 'resume'].some((key) => key in a)
    ) refused()
  } else if (
    !a.worktree || !a.branch || !a.head || a.branch === primary.base ||
    'tool' in a || 'prompt' in a
  ) refused()
}

function checkProject(a: Fields, repos: Fields[], primary: Fields, local: boolean) {
  const safe = (value: unknown) =>
    typeof value === 'string' &&
    /^[a-z][a-z0-9-]{0,47}$/.test(value) && !value.endsWith('-') &&
    !/^(con|prn|aux|nul|com\d|lpt\d)$/.test(value)
  const mode = String(a.mode)
  const task = ['plan', 'develop', 'inspect', 'handoff', 'reclaim'].includes(mode)
  const agent = ['develop', 'analyze'].includes(mode)
  if (
    !safe(a.version) || task !== ('task' in a) || task !== ('worktree' in a) ||
    (!task && 'description' in a) || (task && !safe(a.task)) ||
    ('expected' in a && (mode !== 'develop' || 'resume' in a)) ||
    agent !== ('tool' in a) ||
    (agent ? !String(a.prompt ?? '').trim() : 'prompt' in a) ||
    (mode === 'develop') !== ('os' in a) ||
    (mode === 'preview' && repos.length !== 1) ||
    ((mode !== 'preview' || 'entry' in a) && a.entry !== primary.sha) ||
    (a.start !== undefined && a.start !== '.' &&
      !repos.some((r) => r.name === a.start && r.role !== 'skip')) ||
    new Set(repos.map((r) => String(r.repo).toLowerCase())).size !== repos.length
  ) refused()
  if (task && !repos.some((r) => r.role === 'write')) refused()
  for (const r of repos) {
    if (
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$/.test(String(r.name)) ||
      /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(String(r.name))
    ) refused()
    if (mode !== 'preview' && !r.role) refused()
    if ((!task || r.role !== 'write') && (r.branch || r.head)) refused()
    if (task && mode !== 'plan' && r.role === 'write' && (!r.branch || !r.head)) refused()
    const bundle = mode === 'preview' || (mode === 'plan' && r === primary) ||
      (['develop', 'sync'].includes(mode) && (r.role !== 'skip' || r === primary))
    if (local) {
      if (
        r.artifact ||
        (!r.sha && (mode !== 'preview' && mode !== 'sync' || r === primary && a.entry))
      ) refused()
    } else if (bundle !== !!r.artifact) refused()
  }
}

function resolve(id: string, b: Binding, a: Fields, local = false): Fields {
  const check = (data: Fields) => {
    if ('repo' in data && !b.repos.includes(String(data.repo).toLowerCase())) refused()
    for (const k of ['head', 'old', 'base_sha', 'sha']) {
      if (k in data && !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(String(data[k]))) refused()
    }
    for (const k of ['branch', 'base']) {
      if (k in data) {
        const name = String(data[k])
        if (
          !/^[a-z0-9_][a-z0-9._/-]{0,199}$/i.test(name) ||
          /\.\.|\/\.|\/\/|[./]$|\.lock(\/|$)/.test(name)
        ) refused()
      }
    }
    if (data.branch && data.branch === data.base) refused()
    for (const k of ['key', 'worktree', 'name']) {
      if (k in data && !/^[a-z0-9_][a-z0-9._-]{0,200}$/i.test(String(data[k]))) refused()
    }
    if (typeof data.artifact === 'object' && data.artifact) {
      const ref = data.artifact as Fields
      if (ref.id !== ref.sha256 || !/^[0-9a-f]{64}$/.test(String(ref.id))) refused()
    }
    if (Array.isArray(data.branches)) {
      if (!data.branches.length && id !== 'github.bundle' && id !== 'coding.verify') refused()
      for (const entry of data.branches) check(entry)
    }
  }
  check(a)
  if (
    id === 'github.prepare' &&
    (('sha' in a) !== ('key' in a) || ('probe' in a && !a.key))
  ) refused()
  if (a.since !== undefined && !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(String(a.since))) refused()
  if (Array.isArray(a.links)) {
    for (const link of a.links) {
      const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/[1-9][0-9]*$/.exec(link)
      if (!match || !b.repos.includes(match[1].toLowerCase())) refused()
    }
  }
  if (a.os && b.os && a.os !== b.os) refused()
  if (id === 'github.candidate' && !/^[a-z0-9_][a-z0-9._-]{0,160}$/i.test(String(a.artifact))) {
    refused()
  }
  if (Array.isArray(a.repos)) {
    const primary = a.repos.find((r) => r.name === a.primary)
    if (
      !primary ||
      new Set(a.repos.map((r) => r.name.toLowerCase())).size !== a.repos.length
    ) refused()
    for (const r of a.repos) check(r)
    if (id === 'coding.worktree') checkWorktree(a, a.repos, primary)
    if (id === 'coding.verify' && !a.repos.some((r) => r.branches.length)) refused()
    if (id === 'coding.project') checkProject(a, a.repos, primary, local)
  }
  return a
}

export function validateVibeInput(id: string, b: Binding, args: Fields) {
  const project = {
    ...projectInput,
    properties: {
      ...projectInput.properties,
      repos: list(
        obj({ name: repoAlias, repo, base, sha, role: projectRepo.role, branch, head }, [
          'sha',
          'role',
          'branch',
          'head',
        ]),
        40,
      ),
    },
  }
  const worktree = definitions['coding.worktree'][0]
  const schemas: Record<string, JsonSchema> = {
    project,
    prepare: obj({ repo, base, branch }),
    worktree: {
      ...worktree,
      properties: { ...worktree.properties, repos: list(obj({ name: repoAlias, repo, base }), 40) },
    },
    develop: obj({ tool, prompt: str, os, repo, branch, head, worktree: short, resume: short }, [
      'resume',
    ]),
    analyze: obj({ tool, prompt: str }),
    verify: obj({
      primary: short,
      repos: list(obj({ name: short, repo, base, sha, branches }, ['sha']), 40),
    }),
    review: obj({ tool, prompt: str, repo, base, number, head }),
    push: obj(target),
    propose: definitions['github.propose'][0],
    test: definitions['coding.test'][0],
  }
  if (!Object.hasOwn(schemas, id)) refused()
  validateSchema(args, schemas[id], 'args')
  resolve('coding.' + id, bind('coding.project', b), args, true)
  if (
    id === 'develop' &&
    !/^wt\.[a-z][a-z0-9-]{0,47}\.[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(String(args.worktree))
  ) refused()
}

export function validateJob(value: unknown): Job {
  validateSchema(
    value,
    obj({
      id: short,
      version: { enum: [1] },
      binding,
      args: { type: 'object' },
      trigger: choice('manual', 'schedule'),
      workspace_id: short,
      run_id: short,
      operation_id: short,
      identity: short,
    }),
    'job',
  )
  const job = value as Job
  if (!Object.hasOwn(definitions, job.id)) refused()
  const [schema, , , , schedule] = definitions[job.id]
  if (job.trigger === 'schedule' && (!schedule || job.args.detail === true)) refused()
  validateSchema(job.args, schema, 'args')
  const bound = bind(job.id, job.binding)
  return { ...job, binding: bound, args: resolve(job.id, bound, job.args) }
}

export function validateResult(id: string, value: unknown) {
  if (!Object.hasOwn(definitions, id)) refused()
  validateSchema(value, definitions[id][1], 'result')
  const result = value as Fields
  for (const entry of [result, ...(Array.isArray(result.repos) ? result.repos : [])]) {
    const ref = entry.artifact as Fields | undefined
    if (ref && (ref.id !== ref.sha256 || !/^[a-f0-9]{64}$/.test(String(ref.id)))) refused()
  }
}

export function aiwsDeviceModules(): CommandModule[] {
  return ['github', 'coding'].map((name) => ({
    name,
    summary: 'Managed device jobs',
    commands: Object.entries(definitions).filter(([id]) => id.startsWith(name + '.')).map((
      [id, [inputSchema, outputSchema, effect, max_calls, schedule]],
    ): CommandDefinition => ({
      verb: id.split('.')[1],
      summary: id,
      inputSchema,
      outputSchema,
      resultSchemaVersion: 1,
      access: { mode: 'fixed', level: effect === 'read' ? 'read' : 'write' },
      asyncMode: 'sync',
      requiresSession: true,
      aiws: {
        version: 1,
        device: true,
        effect,
        triggers: schedule ? ['manual', 'schedule'] : ['manual'],
        resource_kind: name,
        resource_schema: binding,
        max_calls,
        timeout_ms: name === 'coding' ? 3600000 : 300000,
        max_result_bytes: 1024 * 1024,
        recovery: 'query',
        bind: (raw) => bind(id, raw),
        resolve: (raw, a, trigger) => {
          if (trigger === 'schedule' && a.detail === true) refused()
          return resolve(id, raw as Binding, a)
        },
      },
      handler(ctx, args) {
        const job = validateJob({ ...ctx.aiws, id, version: 1, args })
        const inputs = Array.isArray(args.repos) ? args.repos : [args]
        if (inputs.some((entry) => typeof entry.artifact === 'object')) {
          throw new UsageError(
            'COMMAND_REBIND_REQUIRED',
            'File imports are disabled. Bind an explicit file.copy or a local project tool and publish again.',
          )
        }
        return Promise.resolve({ job, imports: [] })
      },
    })),
  }))
}
