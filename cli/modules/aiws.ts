import {
  AIWS_MANIFEST_FILE,
  AIWS_MANIFEST_VERSION,
  AiwsFailure,
  aiwsPageUrl,
  AiwsSourceError,
  aiwsTarget,
  blockCreate,
  buildControl,
  canvasCreate,
  commitOps,
  exportBundle,
  fieldAdd,
  fieldNamed,
  folderCreate,
  isSourcePath,
  move,
  NfspClient,
  NfspError,
  optionAdd,
  formatSceneProblems,
  packBuildFiles,
  pullControl,
  rename,
  SceneValidator,
  schemaMatches,
  setProps,
  tableBaseDate,
  tableDelete,
  tableInsert,
  tableSet,
  tableConfig,
  tableTree,
  tableView,
  templateDir,
  textAppend,
  textDeleteBlocks,
  textReplaceAll,
  textReplaceBlock,
  watchControl,
} from 'buckyos/node'
import { AiccLlmClient, LLMComputeException, providerErrorFromRpc } from 'buckyos/xllm'
import type { CommandDefinition, CommandModule, JsonSchema, OptionDefinition, PositionalDefinition } from '../core/command.ts'
import type { CommandContext } from '../core/context.ts'
import { EXIT_AUTH, EXIT_PERMISSION, ToolError, UsageError } from '../core/errors.ts'
import { callService, expectObject, inputString, requiredInputString, rpcOptions } from '../core/service.ts'
import { getHost } from '../runtime/host.ts'
import { createPikgModule } from './pikg.ts'
import { placeCommand } from './aiws_place.ts'
import { gatewayOrigin } from './share.ts'

// AI Workspace (`/kapi/aiworkspace`): finding, reading, querying and writing a workspace (ls, find, grep, stat, cat,
// resolve, sql; table, text, mv, rename, set-prop: buckyos notepads/aiws-core-api-design.md §9), and the executor
// protocol of a wish run (内核架构改进 M3): claim → heartbeat → report. Source of truth for the methods:
// buckyos/src/frame/aiworkspace/README.md (Protocol).
const SERVICE = 'aiworkspace'
const OBJECT_OUTPUT: JsonSchema = { type: 'object', additionalProperties: true }
const WORKSPACE_OPTION: OptionDefinition = { name: 'workspace', property: 'workspace_id', description: 'Workspace id (ws_…)', type: 'string', required: true }
const RUN_OPTION: OptionDefinition = { name: 'run', property: 'run_id', description: 'Run id (run_…)', type: 'string', required: true }
const ATTEMPT_OPTION: OptionDefinition = { name: 'attempt', property: 'attempt', description: 'The attempt number `run-claim` answered', type: 'integer', required: true }

function workspaceInput(extra: Record<string, JsonSchema>, required: string[] = []): JsonSchema {
  return { type: 'object', properties: { workspace_id: { type: 'string', minLength: 1 }, ...extra }, required: ['workspace_id', ...required], additionalProperties: false }
}

async function aiws(ctx: CommandContext, method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const result = expectObject(await callService<unknown>(ctx, SERVICE, method, params), method)
  if (result.ok === false) {
    const error = expectObject(result.error, `${method}.error`)
    const code = typeof error.code === 'string' ? error.code : 'AIWS_ERROR'
    const detail = typeof error.detail === 'string' ? error.detail : code
    // the structured part (a build's diagnostics, a conflict's revisions) travels in the error's details
    const details: Record<string, unknown> = {}
    if (typeof error.sub_code === 'string') details.sub_code = error.sub_code
    if (error.data !== undefined) details.data = error.data
    throw new ToolError(code, `${code}${typeof error.sub_code === 'string' ? `/${error.sub_code}` : ''}: ${detail}`, undefined, false, details)
  }
  return result
}

async function jsonInput(input: Record<string, unknown>, textKey: string, fileKey: string, label: string): Promise<unknown> {
  const text = inputString(input, textKey)
  const file = inputString(input, fileKey)
  if (text && file) throw new UsageError('AIWS_USAGE', `${textKey} and ${fileKey} are exclusive`)
  if (file) return JSON.parse(await getHost().readTextFile(file)) as unknown
  if (text) return JSON.parse(text) as unknown
  throw new UsageError('AIWS_USAGE', `${label}: pass --${textKey.replace(/_/g, '-')} or --${fileKey.replace(/_/g, '-')}`)
}

// ---- finding and reading. An entity argument is a path (`/data/销售`, `~<entity_id>/…`) or an entity id.

const PATH_HELP = 'Path (/data/销售, ~<entity_id>/…) or entity id'
const TYPE_OPTIONS: OptionDefinition[] = [
  { name: 'type', property: 'type', description: 'Only these types, comma-separated: table, richtext, record, annotation, block, container (container:<kind>), asset, dir, wish, def, …', type: 'string' },
  { name: 'not-type', property: 'not_type', description: 'Leave these types out, comma-separated', type: 'string' },
]
const CURSOR_OPTION: OptionDefinition = { name: 'cursor', property: 'cursor', description: 'Continue from the next_cursor of a previous page', type: 'string' }
/** A template's `category` (manifest 6). */
const TEMPLATE_CATEGORIES = ['workspace', 'canvas', 'paper']
const READ_ACCESS = { mode: 'fixed', level: 'read' } as const
const WRITE_ACCESS = { mode: 'fixed', level: 'write' } as const

/** The keys of `input` that are given, renamed by `names` ({ input key: param }). */
function given(input: Record<string, unknown>, names: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, param] of Object.entries(names)) {
    const v = input[key]
    if (typeof v === 'string' ? v.trim() !== '' : v !== undefined && v !== false) out[param] = typeof v === 'string' ? v.trim() : v
  }
  return out
}

function jsonArg(text: string, label: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch (error) {
    throw new UsageError('AIWS_USAGE', `${label}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

const viewOptions = [
  { name: 'view', property: 'view', description: 'A table Block id. For sql, refer to the filtered rows as v', type: 'string' as const },
  { name: 'param', property: 'param', description: 'Override Surface parameters for this read, e.g. day=2 or {"day":2,"group":"A"}. null means all', type: 'string' as const },
]

function viewParams(raw: string): Record<string, unknown> {
  const checked = (params: Record<string, unknown>) => {
    for (const value of Object.values(params)) {
      if (value !== null && typeof value !== 'string' && !Number.isFinite(value)) throw new UsageError('AIWS_USAGE', '--param values must be strings, finite numbers or null')
    }
    return params
  }
  if (raw.trim().startsWith('{')) {
    const params = jsonArg(raw, '--param')
    if (!params || typeof params !== 'object' || Array.isArray(params)) throw new UsageError('AIWS_USAGE', '--param expects an object or id=value')
    return checked(params as Record<string, unknown>)
  }
  const out: Record<string, unknown> = {}
  for (const pair of raw.split(',')) {
    const cut = pair.indexOf('=')
    const id = pair.slice(0, cut).trim()
    if (cut < 1 || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) || Object.hasOwn(out, id)) throw new UsageError('AIWS_USAGE', '--param expects unique id=value pairs')
    const value = pair.slice(cut + 1)
    out[id] = value === '' ? null : value === 'null' || value.startsWith('"') || /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value) ? jsonArg(value, '--param') : value
  }
  return checked(out)
}

const readCommand: CommandDefinition = {
  verb: 'read',
  summary: 'Read one entity of a workspace: envelope and native content',
  positionals: [{ name: 'entity_id', description: PATH_HELP, required: true } satisfies PositionalDefinition],
  options: [WORKSPACE_OPTION, ...viewOptions, { name: 'selector', property: 'selector', description: 'Selector JSON, e.g. {"kind":"table_record","record_id":"r1"}', type: 'string' }],
  inputSchema: workspaceInput({ entity_id: { type: 'string', minLength: 1 }, selector: { type: 'string' }, view: { type: 'string' }, param: { type: 'string' } }, ['entity_id']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: READ_ACCESS,
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws read orders --workspace ws_abc', 'buckyos aiws read /data/订单 --workspace ws_abc --selector \'{"kind":"table_record","record_id":"r1"}\''],
  handler: (ctx, input) => {
    const raw = inputString(input, 'selector')
    const view = inputString(input, 'view')
    const param = inputString(input, 'param')
    if (raw && view) throw new UsageError('AIWS_USAGE', 'choose one of --selector and --view')
    const selector = (view ? { kind: 'table_view', cell_id: view } : raw ? jsonArg(raw, '--selector') : undefined) as Record<string, unknown> | undefined
    if (param) {
      if (!selector || !['table_view', 'table_query'].includes(String(selector.kind))) throw new UsageError('AIWS_USAGE', '--param requires a table view or query')
      selector.params = { ...(selector.params as Record<string, unknown> | undefined), ...viewParams(param) }
    }
    return aiws(ctx, 'doc.read', { workspace_id: requiredInputString(input, 'workspace_id'), ...aiwsTarget(requiredInputString(input, 'entity_id')), ...(selector ? { selector } : {}) })
  },
}

const lsCommand: CommandDefinition = {
  verb: 'ls',
  summary: 'The direct children of a path (default /), in tree order: name, path, type, title, children, body state',
  positionals: [{ name: 'path', description: `${PATH_HELP} (default /)`, required: false }],
  options: [WORKSPACE_OPTION, ...TYPE_OPTIONS, { name: 'schema', property: 'schema', description: 'Only entities of this schema id, e.g. buckyos.todo@1', type: 'string' }, { name: 'limit', property: 'limit', description: 'Items per page (≤ 1000, default 100)', type: 'integer' }, CURSOR_OPTION],
  inputSchema: workspaceInput({ path: { type: 'string' }, type: { type: 'string' }, not_type: { type: 'string' }, schema: { type: 'string' }, limit: { type: 'integer', minimum: 1 }, cursor: { type: 'string' } }),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: READ_ACCESS,
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws ls --workspace ws_abc', 'buckyos aiws ls /data --workspace ws_abc --type table'],
  handler: (ctx, input) => aiws(ctx, 'doc.list', { workspace_id: requiredInputString(input, 'workspace_id'), ...given(input, { path: 'at', type: 'type', not_type: 'not_type', schema: 'schema', limit: 'limit', cursor: 'cursor' }) }),
}

const findCommand: CommandDefinition = {
  verb: 'find',
  summary: 'Entities whose name or title holds a literal (case-insensitive), by type and schema, walking down from a path',
  description: 'A pre-order walk of at most 20 000 entities per call: when `complete` is false, continue with --cursor. Without text it finds by --type / --schema only.',
  positionals: [{ name: 'text', description: 'Literal looked for in names and titles', required: false }],
  options: [WORKSPACE_OPTION, { name: 'at', property: 'at', description: `Where to start: ${PATH_HELP} (default /)`, type: 'string' }, { name: 'depth', property: 'depth', description: 'Levels below --at (≤ 16)', type: 'integer' }, ...TYPE_OPTIONS, { name: 'schema', property: 'schema', description: 'Only entities of this schema id', type: 'string' }, { name: 'limit', property: 'limit', description: 'Items per page (≤ 200, default 50)', type: 'integer' }, CURSOR_OPTION],
  inputSchema: workspaceInput({ text: { type: 'string' }, at: { type: 'string' }, depth: { type: 'integer', minimum: 1 }, type: { type: 'string' }, not_type: { type: 'string' }, schema: { type: 'string' }, limit: { type: 'integer', minimum: 1 }, cursor: { type: 'string' } }),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: READ_ACCESS,
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws find 销售 --workspace ws_abc', 'buckyos aiws find --workspace ws_abc --type table --at /data'],
  handler: (ctx, input) => aiws(ctx, 'doc.find', { workspace_id: requiredInputString(input, 'workspace_id'), ...given(input, { text: 'name', at: 'at', depth: 'depth', type: 'type', not_type: 'not_type', schema: 'schema', limit: 'limit', cursor: 'cursor' }) }),
}

const grepCommand: CommandDefinition = {
  verb: 'grep',
  summary: 'A literal (1–256 characters) in names, titles and bodies (the plain-text rendering of each entity): hits with a snippet and the selector of the part',
  description: 'Literal match, case-insensitive unless --case; no regex. An empty result means “none” only when coverage.complete is true; otherwise continue with --cursor. Annotations, viewports, paths, tasks, responses and results are searched only when named in --type.',
  positionals: [{ name: 'text', description: 'Literal to look for', required: true }],
  options: [WORKSPACE_OPTION, { name: 'at', property: 'at', description: `Where to search: ${PATH_HELP} (default /)`, type: 'string' }, { name: 'depth', property: 'depth', description: 'Levels below --at', type: 'integer' }, { name: 'case', property: 'case', description: 'Compare case-sensitively', type: 'boolean' }, ...TYPE_OPTIONS, { name: 'limit', property: 'limit', description: 'Hits per page (≤ 100, default 20)', type: 'integer' }, CURSOR_OPTION],
  inputSchema: workspaceInput({ text: { type: 'string', minLength: 1 }, at: { type: 'string' }, depth: { type: 'integer', minimum: 1 }, case: { type: 'boolean' }, type: { type: 'string' }, not_type: { type: 'string' }, limit: { type: 'integer', minimum: 1 }, cursor: { type: 'string' } }, ['text']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: READ_ACCESS,
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws grep 华东 --workspace ws_abc', 'buckyos aiws grep "Q4 plan" --workspace ws_abc --at /docs --type richtext'],
  handler: (ctx, input) => aiws(ctx, 'doc.query', { workspace_id: requiredInputString(input, 'workspace_id'), text: requiredInputString(input, 'text'), ...given(input, { at: 'at', depth: 'depth', case: 'case', type: 'type', not_type: 'not_type', limit: 'limit', cursor: 'cursor' }) }),
}

// ---- permissions (buckyos notepads/aiws-permission-system-prd.md §4; README “Permissions”): entries `subject × resource
// → allow, deny` addressed by path, logical groups, anonymous access, inner-path publications, the operation record.
const SUBJECT_HELP = 'A principal (user id, DID), @<group>, @all, @guest or @creator'
const caps = (text: string | undefined): string[] => (text ? ids(text) : [])

const aclCommand: CommandDefinition = {
  verb: 'acl',
  summary: 'Read permissions: `ls` (every entry, or your own), `show <path>` (who holds what on it and from where), `who [subject]` (a subject\'s entries; a principal\'s groups), `explain <path> [--principal]` (why each capability is allowed or refused), `groups`, `entries` (share links), `audit` (the operation record)',
  description: 'Entries are decided by the nearest layer (the entity, its ancestors, then /) that mentions a capability, then by the most specific tier (a single caller, then groups and @creator, then @guest and @all); a deny wins within a tier. Anyone may ask about themselves (who, explain); the rest needs manage.',
  positionals: [
    { name: 'action', description: 'ls | show | who | explain | groups | entries | audit', required: true },
    { name: 'target', description: `show / explain: ${PATH_HELP} (default /); who: ${SUBJECT_HELP}`, required: false },
  ],
  options: [
    WORKSPACE_OPTION,
    { name: 'principal', property: 'principal', description: 'explain: whose permissions (default: yours; another\'s needs manage)', type: 'string' },
    { name: 'expand', property: 'expand', description: 'show: list the members of each group', type: 'boolean' },
    { name: 'after', property: 'after', description: 'audit: records after this sequence number', type: 'integer' },
    { name: 'limit', property: 'limit', description: 'audit: at most this many records (≤ 1000)', type: 'integer' },
  ],
  inputSchema: workspaceInput({
    action: { type: 'string', enum: ['ls', 'show', 'who', 'explain', 'groups', 'entries', 'audit'] }, target: { type: 'string' }, principal: { type: 'string' },
    expand: { type: 'boolean' }, after: { type: 'integer' }, limit: { type: 'integer', minimum: 1 },
  }, ['action']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: READ_ACCESS,
  asyncMode: 'sync',
  requiresSession: true,
  examples: [
    'buckyos aiws acl show /data/成绩 --workspace ws_abc',
    'buckyos aiws acl explain /data/成绩 --principal bob --workspace ws_abc',
    'buckyos aiws acl who @teachers --workspace ws_abc',
    'buckyos aiws acl groups --workspace ws_abc',
  ],
  handler: (ctx, input) => {
    const workspace_id = requiredInputString(input, 'workspace_id')
    const target = inputString(input, 'target')
    switch (requiredInputString(input, 'action')) {
      case 'ls': return aiws(ctx, 'acl.query', { workspace_id, by: 'all' })
      case 'show': return aiws(ctx, 'acl.query', { workspace_id, by: 'entity', resource: target ?? '/', ...given(input, { expand: 'expand' }) })
      case 'who': return aiws(ctx, 'acl.query', { workspace_id, by: 'subject', ...(target ? { subject: target } : {}) })
      case 'explain': return aiws(ctx, 'acl.query', { workspace_id, by: 'explain', resource: target ?? '/', ...given(input, { principal: 'principal' }) })
      case 'groups': return aiws(ctx, 'acl.groups', { workspace_id })
      case 'entries': return aiws(ctx, 'ws.list_entries', { workspace_id })
      case 'audit': return aiws(ctx, 'acl.audit', { workspace_id, ...given(input, { after: 'after', limit: 'limit' }) })
      default: throw new UsageError('AIWS_USAGE', 'acl: ls, show, who, explain, groups, entries or audit')
    }
  },
}

const aclEditCommand: CommandDefinition = {
  verb: 'acl-edit',
  summary: 'Change permissions: `set <subject> <path> --allow … --deny …` (replaces that entry; both empty removes it), `rm <subject> <path>`, `group-add <id> [--title]`, `group-rm <id>`, `member-add <group> <members>`, `member-rm <group> <members>`, `anonymous on|off`, `bind <wish> <group|none> [--mode]`, `entry-add <group> --methods …`, `entry-close <entry_id> [--remove-members]`, `publish <path> [--name]`, `unpublish <path>`',
  description: 'Needs manage (giving or taking manage, or changing the members of a group holding it, is the owner\'s). Members: a principal (a user id of this Zone, or the DID of a person of another Zone: named in a group with capabilities and neither manage nor run, they open the Workspace link and sign in with that DID, no invitation needed), group:<system group>, contact:<your did>#<tag>, * (every unrestricted account of the Zone); a group is never a member of a group. @all and @guest never get manage or run; @guest exists only while anonymous access is on. A share entry leads into a group holding neither manage nor run. A canvas\'s data lives in its content folder, outside the canvas: set / rm on a canvas write the same entry on its content folder too, and on a canvas folder (or /surfaces) on the content folder of every canvas under it, all in one acl.set (as the Desktop\'s rule editor pairs a canvas with its content folder); `linked` in the answer lists them. Canvases made later are not covered: run the same set again (it is idempotent). One acl.set takes at most 500 entries: past 499 canvases, set the sub-folders one by one.',
  positionals: [
    { name: 'action', description: 'set | rm | group-add | group-rm | member-add | member-rm | anonymous | bind | entry-add | entry-close | publish | unpublish', required: true },
    { name: 'target', description: `set / rm: ${SUBJECT_HELP}; group-*, member-*, entry-add: group id; anonymous: on | off; bind, publish, unpublish: ${PATH_HELP}; entry-close: entry id`, required: false },
    { name: 'arg', description: `set / rm: ${PATH_HELP} (default /); member-*: members, comma-separated; bind: group id or none`, required: false },
  ],
  options: [
    WORKSPACE_OPTION,
    { name: 'allow', property: 'allow', description: 'set: capabilities, comma-separated (read, append, update, delete, structure, comment, export, manage, run)', type: 'string' },
    { name: 'deny', property: 'deny', description: 'set: capabilities refused, comma-separated', type: 'string' },
    { name: 'title', property: 'title', description: 'group-add: the group\'s title', type: 'string' },
    { name: 'description', property: 'description', description: 'group-add: what the group is for', type: 'string' },
    { name: 'mode', property: 'mode', description: 'bind: union (default) or intersection with the triggerer\'s permissions', type: 'string', enum: ['union', 'intersection'] },
    { name: 'methods', property: 'methods', description: 'entry-add: guest (an anonymous visitor link; an invitation to sign in is made by the owner in the share panel)', type: 'string' },
    { name: 'expires-at', property: 'expires_at', description: 'entry-add: unix seconds', type: 'integer' },
    { name: 'max-joins', property: 'max_joins', description: 'entry-add: how many may join at most', type: 'integer' },
    { name: 'remove-members', property: 'remove_members', description: 'entry-close: those who joined through it leave the group too', type: 'boolean' },
    { name: 'name', property: 'name', description: 'publish: the last segment of the link', type: 'string' },
  ],
  inputSchema: workspaceInput({
    action: { type: 'string', enum: ['set', 'rm', 'group-add', 'group-rm', 'member-add', 'member-rm', 'anonymous', 'bind', 'entry-add', 'entry-close', 'publish', 'unpublish'] },
    target: { type: 'string' }, arg: { type: 'string' }, allow: { type: 'string' }, deny: { type: 'string' }, title: { type: 'string' }, description: { type: 'string' },
    mode: { type: 'string', enum: ['union', 'intersection'] }, methods: { type: 'string' }, expires_at: { type: 'integer' }, max_joins: { type: 'integer', minimum: 1 },
    remove_members: { type: 'boolean' }, name: { type: 'string' },
  }, ['action']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: 'sync',
  requiresSession: true,
  examples: [
    'buckyos aiws acl-edit group-add teachers --title 老师 --workspace ws_abc',
    'buckyos aiws acl-edit member-add teachers group:staff,bob --workspace ws_abc',
    'buckyos aiws acl-edit set @teachers /data/成绩 --allow read,update --workspace ws_abc',
    'buckyos aiws acl-edit set @all /data/工资 --deny read --workspace ws_abc',
    'buckyos aiws acl-edit set @topic-a-friends /surfaces/topic-a --allow read,comment,update --workspace ws_abc',
    'buckyos aiws acl-edit anonymous on --workspace ws_abc',
    'buckyos aiws acl-edit entry-add visitors --methods guest --workspace ws_abc',
  ],
  handler: async (ctx, input) => {
    const workspace_id = requiredInputString(input, 'workspace_id')
    const target = () => requiredInputString(input, 'target')
    const arg = inputString(input, 'arg')
    switch (requiredInputString(input, 'action')) {
      case 'set': return setEntry(ctx, workspace_id, target(), arg ?? '/', { allow: caps(inputString(input, 'allow')), deny: caps(inputString(input, 'deny')) })
      case 'rm': return setEntry(ctx, workspace_id, target(), arg ?? '/', {})
      case 'group-add': return aiws(ctx, 'acl.set_group', { workspace_id, group_id: target(), ...given(input, { title: 'title', description: 'description' }) })
      case 'group-rm': return aiws(ctx, 'acl.delete_group', { workspace_id, group_id: target() })
      case 'member-add': return aiws(ctx, 'acl.members', { workspace_id, group_id: target(), add: ids(arg ?? '') })
      case 'member-rm': return aiws(ctx, 'acl.members', { workspace_id, group_id: target(), remove: ids(arg ?? '') })
      case 'anonymous': {
        const on = target()
        if (on !== 'on' && on !== 'off') throw new UsageError('AIWS_USAGE', 'anonymous on | off')
        return aiws(ctx, 'acl.set_anonymous', { workspace_id, enabled: on === 'on' })
      }
      case 'bind': return aiws(ctx, 'acl.bind_macro', { workspace_id, wish: target(), group_id: !arg || arg === 'none' ? null : arg, ...given(input, { mode: 'mode' }) })
      case 'entry-add': {
        const methods = Object.fromEntries(ids(requiredInputString(input, 'methods')).map((m) => [m, true]))
        return aiws(ctx, 'ws.create_entry', { workspace_id, group_id: target(), methods, ...given(input, { expires_at: 'expires_at', max_joins: 'max_joins' }) })
      }
      case 'entry-close': return aiws(ctx, 'ws.close_entry', { workspace_id, entry_id: target(), ...given(input, { remove_members: 'remove_members' }) })
      case 'publish': return aiws(ctx, 'ws.publish', { workspace_id, entity_id: await entityIdOf(ctx, workspace_id, target()), ...given(input, { name: 'name' }) })
      case 'unpublish': return aiws(ctx, 'ws.unpublish', { workspace_id, entity_id: await entityIdOf(ctx, workspace_id, target()) })
      default: throw new UsageError('AIWS_USAGE', 'acl-edit: set, rm, group-add, group-rm, member-add, member-rm, anonymous, bind, entry-add, entry-close, publish or unpublish')
    }
  },
}

/** A subject's entry on a resource and on the content folders it pairs with ([`contentFoldersOf`]), one `acl.set`;
 * `linked` names those content folders with their canvases. */
async function setEntry(ctx: CommandContext, workspace_id: string, subject: string, resource: string, entry: { allow?: string[]; deny?: string[] }): Promise<Record<string, unknown>> {
  const paired = await contentFoldersOf(ctx, workspace_id, resource)
  const result = await aiws(ctx, 'acl.set', { workspace_id, changes: [resource, ...paired.map((p) => p.folder)].map((r) => ({ subject, resource: r, ...entry })) })
  const changes = (Array.isArray(result.changes) ? result.changes : []) as { resource?: unknown }[]
  return { ...result, linked: paired.map((p, i) => ({ canvas_id: p.canvas, ...(changes[i + 1]?.resource as Record<string, unknown> | undefined) })) }
}

/** The content folders an entry on `resource` goes with (权限 PRD §2.8: a canvas's data lives in its content folder,
 * outside the canvas's subtree): a canvas's own; every canvas's under a canvas folder or /surfaces. None for anything
 * else, or for what resolves to nothing (an entry left on something deleted). */
async function contentFoldersOf(ctx: CommandContext, ws: string, resource: string): Promise<{ canvas: string; folder: string }[]> {
  if (resource === '/') return []
  let id: string
  try {
    id = await entityIdOf(ctx, ws, resource)
  } catch (error) {
    if (error instanceof ToolError && error.code === 'NOT_FOUND') return []
    throw error
  }
  const tree = await outlineOf(ctx, ws)
  const entity = tree.byId.get(id)
  if (!entity) return []
  const canvases = entity.kind === 'surface' ? [entity] : entity.kind === 'surfaces' || inCanvasTree(tree, entity) ? tree.descendants(id).filter((e) => e.kind === 'surface') : []
  return canvases.flatMap((c) => (c.content_folder_id && tree.byId.has(c.content_folder_id) ? [{ canvas: c.entity_id, folder: c.content_folder_id }] : []))
}

const statCommand: CommandDefinition = {
  verb: 'stat',
  summary: 'What an entity is: path, name, title, type, schema, parent, versions, body state and size, children, your capabilities and the Commit operations its type takes',
  positionals: [{ name: 'path', description: PATH_HELP, required: true }],
  options: [WORKSPACE_OPTION],
  inputSchema: workspaceInput({ path: { type: 'string', minLength: 1 } }, ['path']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: READ_ACCESS,
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws stat /data/销售 --workspace ws_abc'],
  handler: (ctx, input) => aiws(ctx, 'doc.read', { workspace_id: requiredInputString(input, 'workspace_id'), ...aiwsTarget(requiredInputString(input, 'path')), as: 'meta' }),
}

/** Pages of a body followed at most this far (32 KiB each by default). */
const CAT_MAX_PAGES = 512

const catCommand: CommandDefinition = {
  verb: 'cat',
  summary: 'The plain-text body of an entity (rich text as Markdown, a table as CSV, …), whole: the pages are followed unless --max-bytes or --cursor asks for one page',
  description: 'With --output text only the text is printed. A table body is CSV of display values (select labels, reference paths); one part (a record, a block) is read with --selector.',
  positionals: [{ name: 'path', description: PATH_HELP, required: true }],
  options: [
    WORKSPACE_OPTION,
    { name: 'selector', property: 'selector', description: 'Only this part, selector JSON, e.g. {"kind":"richtext_block","block_id":"b3"}', type: 'string' },
    { name: 'max-bytes', property: 'max_bytes', description: 'One page of at most this many bytes (64…262144)', type: 'integer' },
    CURSOR_OPTION,
  ],
  inputSchema: workspaceInput({ path: { type: 'string', minLength: 1 }, selector: { type: 'string' }, max_bytes: { type: 'integer', minimum: 64 }, cursor: { type: 'string' } }, ['path']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: READ_ACCESS,
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws cat /docs/周报 --workspace ws_abc --output text', 'buckyos aiws cat /data/销售 --workspace ws_abc --max-bytes 4096'],
  handler: async (ctx, input) => {
    const selector = inputString(input, 'selector')
    const request = {
      workspace_id: requiredInputString(input, 'workspace_id'), ...aiwsTarget(requiredInputString(input, 'path')), as: 'body',
      ...(selector ? { selector: jsonArg(selector, '--selector') } : {}), ...given(input, { max_bytes: 'max_bytes' }),
    }
    let page = await aiws(ctx, 'doc.read', { ...request, ...given(input, { cursor: 'cursor' }) })
    if (input.max_bytes !== undefined || inputString(input, 'cursor')) return page
    let text = String(page.text ?? '')
    for (let n = 1; page.complete === false && typeof page.next_cursor === 'string' && n < CAT_MAX_PAGES; n++) {
      page = await aiws(ctx, 'doc.read', { ...request, cursor: page.next_cursor })
      text += String(page.text ?? '')
    }
    const { parts: _parts, ...last } = page
    return { ...last, text }
  },
}

const resolveCommand: CommandDefinition = {
  verb: 'resolve',
  summary: 'A path (or entity id) as a reference: entity id, canonical reference, path and name',
  positionals: [{ name: 'path', description: PATH_HELP, required: true }],
  options: [WORKSPACE_OPTION],
  inputSchema: workspaceInput({ path: { type: 'string', minLength: 1 } }, ['path']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: READ_ACCESS,
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws resolve /data/销售 --workspace ws_abc'],
  handler: (ctx, input) => {
    const target = aiwsTarget(requiredInputString(input, 'path'))
    return aiws(ctx, 'doc.resolve', { workspace_id: requiredInputString(input, 'workspace_id'), ...('path' in target ? target : { reference: { entity_id: target.entity_id, mode: 'live' } }) })
  },
}

/** `--table a=/data/销售,b=orders`: aliases of the tables a query reads (a path may hold commas; a pair starts at
 * `<alias>=`). */
function tableAliases(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const pair of text.split(/,(?=\s*[A-Za-z_][A-Za-z0-9_]*=)/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)=(.+?)\s*$/.exec(pair)
    if (!m) throw new UsageError('AIWS_USAGE', `--table ${pair}: <alias>=<path or entity id>`)
    out[m[1]] = m[2]
  }
  return out
}

const dirCommand: CommandDefinition = {
  verb: 'dir',
  summary: 'Query files across readable directories, or set one member’s photo associations and time corrections',
  positionals: [
    { name: 'action', description: 'query or link', required: true },
    { name: 'directories', description: 'Directory id or path (comma separated for query)', required: true },
    { name: 'member', description: 'Member path for link', required: false },
  ],
  options: [
    WORKSPACE_OPTION,
    { name: 'filter', property: 'filter', description: 'Table filter AST as JSON', type: 'string' },
    { name: 'sort', property: 'sort', description: 'JSON sort field or list of sort keys', type: 'string' },
    { name: 'params', property: 'params', description: 'Filter parameters as JSON', type: 'string' },
    { name: 'group-by', property: 'group_by', description: 'Grouping field', type: 'string' },
    { name: 'top-per-group', property: 'top_per_group', description: 'Maximum files per group', type: 'integer' },
    { name: 'limit', property: 'limit', description: 'Overall result limit', type: 'integer' },
    { name: 'places', property: 'places', description: 'Places table', type: 'string' },
    { name: 'items', property: 'items', description: 'Itinerary table', type: 'string' },
    { name: 'footprints', property: 'footprints', description: 'Footprints table', type: 'string' },
    { name: 'base-date', property: 'base_date', description: 'Day zero, YYYY-MM-DD', type: 'string' },
    { name: 'link', property: 'link', description: 'Replacement associations as JSON, or null to clear', type: 'string' },
  ],
  inputSchema: workspaceInput({
    action: { type: 'string', enum: ['query', 'link'] }, directories: { type: 'string' }, member: { type: 'string' },
    filter: { type: 'string' }, sort: { type: 'string' }, params: { type: 'string' }, group_by: { type: 'string' },
    top_per_group: { type: 'integer', minimum: 1 }, limit: { type: 'integer', minimum: 1 }, places: { type: 'string' },
    items: { type: 'string' }, footprints: { type: 'string' }, base_date: { type: 'string' }, link: { type: 'string' },
  }, ['action', 'directories']),
  outputSchema: OBJECT_OUTPUT, resultSchemaVersion: 1,
  access: { mode: 'operation', operationIdField: 'action', possibleLevels: ['read', 'write'] },
  asyncMode: 'sync', requiresSession: true,
  examples: [
    'buckyos aiws dir query photos --group-by place --top-per-group 8 --workspace ws_abc',
    `buckyos aiws dir link photos a.jpg --link '{"shift_s":3600}' --workspace ws_abc`,
  ],
  handler: async (ctx, input) => {
    const workspace_id = requiredInputString(input, 'workspace_id')
    const target = requiredInputString(input, 'directories')
    if (input.action === 'link') {
      const name = requiredInputString(input, 'member')
      const link = jsonArg(requiredInputString(input, 'link'), '--link')
      const entity_id = await entityIdOf(ctx, workspace_id, target)
      const listed = await aiws(ctx, 'dir.list', { workspace_id, entity_id, names: [name] })
      const member = expectObject(expectObject(listed.members, 'dir.list.members')[name], name)
      return commit(ctx, workspace_id, [{ op: 'dir.link', entity_id, name, link, expect: { rev: member.rev } }], 'Edit photo associations')
    }
    if (input.action !== 'query' || input.member || input.link) throw new UsageError('AIWS_USAGE', 'expected query <directories> or link <directory> <member> --link <json>')
    const entity_ids = await Promise.all(ids(target).map((id) => entityIdOf(ctx, workspace_id, id)))
    const options = given(input, { group_by: 'group_by', top_per_group: 'top_per_group', limit: 'limit', base_date: 'base_date' })
    for (const key of ['params', 'sort', 'filter']) if (input[key] !== undefined) options[key] = jsonArg(requiredInputString(input, key), '--' + key)
    for (const key of ['places', 'items', 'footprints']) if (input[key] !== undefined) options[key] = await entityIdOf(ctx, workspace_id, requiredInputString(input, key))
    return aiws(ctx, 'dir.query', { workspace_id, entity_ids, ...options })
  },
}

const sqlCommand: CommandDefinition = {
  verb: 'sql',
  summary: 'One SQL SELECT over the tables of a workspace: a table is named by its path in double quotes (FROM "/data/销售"), "~<entity_id>", or an alias of --table',
  description: 'Columns: _id (record id), _rev, _body (path of the record body), _record (the record as doc.read gives it, JSON), and per field "<name>" (display value: select label, multi-select JSON array of labels, reference path, decimal / currency amount as a number, boolean 1/0) and "<name>#raw" (stored value: option ids, exact decimal, reference / currency JSON); currency also "<name>#currency". SELECT only (WITH, subqueries and window functions included); at most --max-rows rows (truncated tells), 4 MiB and 2 s. URL tables have no local rows (NOT_MATERIALIZED).',
  positionals: [{ name: 'sql', description: 'The SELECT statement', required: true }],
  options: [
    WORKSPACE_OPTION,
    ...viewOptions,
    { name: 'table', property: 'table', description: 'Aliases: alias=<path or entity id>[,alias=…]; only these tables are visible then', type: 'string' },
    { name: 'params', property: 'params', description: 'Positional parameters (?) as a JSON array', type: 'string' },
    { name: 'max-rows', property: 'max_rows', description: 'Rows at most (≤ 5000, default 1000)', type: 'integer' },
  ],
  inputSchema: workspaceInput({ sql: { type: 'string', minLength: 1 }, table: { type: 'string' }, view: { type: 'string' }, param: { type: 'string' }, params: { type: 'string' }, max_rows: { type: 'integer', minimum: 1 } }, ['sql']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: READ_ACCESS,
  asyncMode: 'sync',
  requiresSession: true,
  examples: [
    'buckyos aiws sql \'SELECT "客户", SUM("金额") AS total FROM "/data/销售" GROUP BY "客户" ORDER BY total DESC LIMIT 10\' --workspace ws_abc',
    'buckyos aiws sql \'SELECT "_id", "客户", "金额" FROM t WHERE "状态" = ? LIMIT 20\' --table t=/data/销售 --params \'["已完成"]\' --workspace ws_abc',
  ],
  handler: (ctx, input) => {
    const table = inputString(input, 'table')
    const params = inputString(input, 'params')
    const view = inputString(input, 'view')
    const param = inputString(input, 'param')
    if (view && table) throw new UsageError('AIWS_USAGE', 'choose one of --table and --view')
    if (param && !view) throw new UsageError('AIWS_USAGE', '--param requires --view')
    const tables = view ? { v: { cell_id: view, ...(param ? { params: viewParams(param) } : {}) } } : table ? tableAliases(table) : undefined
    const values = params ? jsonArg(params, '--params') : undefined
    if (values !== undefined && !Array.isArray(values)) throw new UsageError('AIWS_USAGE', '--params is a JSON array')
    return aiws(ctx, 'doc.query', {
      workspace_id: requiredInputString(input, 'workspace_id'), sql: requiredInputString(input, 'sql'),
      ...(tables ? { tables } : {}), ...(values ? { params: values } : {}), ...given(input, { max_rows: 'max_rows' }),
    })
  },
}

// ---- writing: the operations of buckyos-websdk src/aiws_write.ts, committed as one Commit each (an idempotency key, and
// on an unknown result doc.get_submission, then the same key again). Field names, option labels and `expect` come from
// what is read just before.

type TableRead = Parameters<typeof tableInsert>[0]
type RichTextRead = Parameters<typeof textReplaceBlock>[0]
type EntityRead = Parameters<typeof rename>[0]

/** The service as the SDK's write helpers take it: a business failure is an `AiwsFailure`, never an unknown result. */
function writeTransport(ctx: CommandContext) {
  return {
    call: async <T,>(method: string, params: Record<string, unknown>): Promise<T> => {
      const result = expectObject(await callService<unknown>(ctx, SERVICE, method, params), method)
      if (result.ok === false) {
        const error = expectObject(result.error, `${method}.error`)
        throw new AiwsFailure({ code: String(error.code ?? 'AIWS_ERROR'), retryable: Boolean(error.retryable), detail: String(error.detail ?? error.code ?? ''), sub_code: typeof error.sub_code === 'string' ? error.sub_code : undefined, data: error.data })
      }
      return result as T
    },
  }
}

/** A refusal (of the service, or of a helper: an unknown field, a block not read) as the CLI's error, its code first. */
async function writing<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof AiwsFailure) throw new ToolError(error.code, error.message, undefined, false, { ...(error.subCode ? { sub_code: error.subCode } : {}), ...(error.data !== undefined ? { data: error.data } : {}) })
    throw error
  }
}

async function commit(ctx: CommandContext, ws: string, ops: Record<string, unknown>[], message: string): Promise<Record<string, unknown>> {
  const result = await commitOps(writeTransport(ctx), ws, ops as never, { message, ...(ctx.idempotencyKey ? { idempotencyKey: ctx.idempotencyKey } : {}) })
  return { ok: true, status: result.status, commit_id: result.commit_id, seq: result.seq }
}

/** The envelope of an entity (ids and revs) without its content. */
function envelopeOf(ctx: CommandContext, ws: string, target: string): Promise<Record<string, unknown>> {
  return aiws(ctx, 'doc.read', { workspace_id: ws, ...aiwsTarget(target), selector: { kind: 'doc_key', key: 'title' } })
}

const ids = (text: string) => text.split(',').map((s) => s.trim()).filter(Boolean)

async function markdownInput(input: Record<string, unknown>): Promise<string> {
  const text = typeof input.text === 'string' ? input.text : undefined
  const file = inputString(input, 'file')
  if ((text !== undefined) === (file !== undefined)) throw new UsageError('AIWS_USAGE', 'pass --file <md> or --text <markdown>')
  return file ? await getHost().readTextFile(file) : text!
}

const tableCommand: CommandDefinition = {
  verb: 'table',
  summary: 'Write a table: `add <table> --values` (records), `set <table> <record_id> --values` (cells), `rm <table> <record_id>[,…]`, `field-add <table> --name --type`, `option-add <table> <field> <label>`, `tree <table> --parent <field>` (a tree of its records), `base-date <table> --date` (the day relative dates count from), `view <table> [--json]` (its view part: computed columns or the SELECT of a query table), `config <table> [--json]` (its forms, displays and card)',
  description: '--values is JSON keyed by field name with display values (a select takes its label, a multi-select labels, a reference an entity id, a record reference a record id, a person a principal id or several as an array; null clears a cell on set); add takes an object or an array of them, "_id" naming a record id. A date or datetime of a table with a base date also takes a day counted from it, written loosely: -3, -3d, D+2, "D0 9:15" are stored as D-3, D2, D0T09:15 (D0 is the base date itself). Each change is expected at the version just read: a concurrent change of the same cell is a REVISION_CONFLICT (read again). field-add --type: text, number, decimal, boolean, date, datetime, select, multi_select, object_ref, person, currency, json; --options gives a select its labels; --default is what new records get when they do not give the field (a display value, like --values: a select takes its label; not on object_ref); --record-of <table> makes an object_ref a record reference to that table\'s records ("." is this table: a parent field); --multiple lets a person field hold several people. tree declares the table a tree: --parent names the record reference to the table itself, --order a text field of order keys among siblings; --off removes the declaration. A tree table reads in tree order (cat indents its title column by level). base-date sets the day relative dates count from: --date YYYY-MM-DD (--date none: declared, not decided yet: relative values stay as written), or --ref-table / --ref-record / --ref-field to use a date cell kept in another table; --name says what the day is called, --tz (IANA) is the zone of relative times without an offset; --off removes it (refused while the table holds relative values). tree and base-date need the table\'s structure capability.',
  positionals: [
    { name: 'action', description: 'add | set | rm | field-add | option-add | tree | base-date', required: true },
    { name: 'table', description: `The table: ${PATH_HELP}`, required: true },
    { name: 'target', description: 'set: record id; rm: record ids, comma-separated; option-add: field name', required: false },
    { name: 'label', description: 'option-add: the new option label', required: false },
  ],
  options: [
    WORKSPACE_OPTION,
    { name: 'values', property: 'values', description: 'add / set: JSON keyed by field name', type: 'string' },
    { name: 'name', property: 'name', description: 'field-add: the field name', type: 'string' },
    { name: 'type', property: 'type', description: 'field-add: the field type', type: 'string', enum: ['text', 'number', 'decimal', 'boolean', 'date', 'datetime', 'select', 'multi_select', 'object_ref', 'person', 'currency', 'json'] },
    { name: 'options', property: 'options', description: 'field-add: option labels of a select, a JSON array or comma-separated', type: 'string' },
    { name: 'default', property: 'default', description: 'field-add: the value new records get when they do not give the field (display form)', type: 'string' },
    { name: 'record-of', property: 'record_of', description: 'field-add --type object_ref: a record reference to the records of this table ("." is the table itself)', type: 'string' },
    { name: 'multiple', property: 'multiple', description: 'field-add --type person: the field holds several people', type: 'boolean' },
    { name: 'parent', property: 'parent', description: 'tree: the field that names a record\'s parent (a record reference to the table itself)', type: 'string' },
    { name: 'order', property: 'order', description: 'tree: the text field of order keys among siblings', type: 'string' },
    { name: 'date', property: 'date', description: 'base-date: YYYY-MM-DD, or none (declared, not decided yet)', type: 'string' },
    { name: 'ref-table', property: 'ref_table', description: 'base-date: the table that keeps the date', type: 'string' },
    { name: 'ref-record', property: 'ref_record', description: 'base-date: the record of --ref-table', type: 'string' },
    { name: 'ref-field', property: 'ref_field', description: 'base-date: the date field of --ref-table (name or id)', type: 'string' },
    { name: 'tz', property: 'tz', description: 'base-date: the IANA zone of relative times without an offset', type: 'string' },
    { name: 'off', property: 'off', description: 'tree / base-date / view / config: remove the declaration', type: 'boolean' },
    { name: 'json', property: 'json', description: 'view / config: the definition as JSON (without it the current one is printed)', type: 'string' },
    { name: 'json-file', property: 'json_file', description: 'view / config: the definition from a local JSON file', type: 'string' },
  ],
  inputSchema: workspaceInput({
    action: { type: 'string', enum: ['add', 'set', 'rm', 'field-add', 'option-add', 'tree', 'base-date', 'view', 'config'] }, table: { type: 'string', minLength: 1 }, target: { type: 'string' }, label: { type: 'string' },
    values: { type: 'string' }, name: { type: 'string' }, type: { type: 'string' }, options: { type: 'string' }, default: { type: 'string' },
    record_of: { type: 'string' }, multiple: { type: 'boolean' }, parent: { type: 'string' }, order: { type: 'string' }, date: { type: 'string' },
    ref_table: { type: 'string' }, ref_record: { type: 'string' }, ref_field: { type: 'string' }, tz: { type: 'string' }, off: { type: 'boolean' },
    json: { type: 'string' }, json_file: { type: 'string' },
  }, ['action', 'table']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: 'sync',
  requiresSession: true,
  examples: [
    'buckyos aiws table add /data/销售 --values \'{"客户":"ACME","金额":"1200.50","状态":"进行中"}\' --workspace ws_abc',
    'buckyos aiws table set /data/销售 r123 --values \'{"状态":"已完成"}\' --workspace ws_abc',
    'buckyos aiws table rm /data/销售 r123,r124 --workspace ws_abc',
    'buckyos aiws table field-add /data/销售 --name 负责人 --type text --workspace ws_abc',
    'buckyos aiws table field-add /data/销售 --name 阶段 --type select --options 线索,成交 --default 线索 --workspace ws_abc',
    'buckyos aiws table option-add /data/销售 状态 已取消 --workspace ws_abc',
    'buckyos aiws table field-add /data/筹备 --name 上级 --type object_ref --record-of . --workspace ws_abc',
    'buckyos aiws table tree /data/筹备 --parent 上级 --order order --workspace ws_abc',
    'buckyos aiws table base-date /data/筹备 --date 2027-03-24 --name 出发日 --tz Asia/Tokyo --workspace ws_abc',
    'buckyos aiws table set /data/筹备 r123 --values \'{"截止":"-3"}\' --workspace ws_abc',
    'buckyos aiws table view /data/行程 --workspace ws_abc',
    'buckyos aiws table view /data/行程 --json \'{"tables":{"places":{"entity_id":"places"}},"columns":{"place_address":"(SELECT l.address FROM places AS l WHERE l._id = self.place)"}}\' --workspace ws_abc',
    'buckyos aiws table config /data/地点 --json-file ./places-config.json --workspace ws_abc',
  ],
  handler: (ctx, input) => writing(async () => {
    const ws = requiredInputString(input, 'workspace_id')
    const action = requiredInputString(input, 'action')
    const tablePath = requiredInputString(input, 'table')
    const values = () => {
      const v = jsonArg(requiredInputString(input, 'values'), '--values')
      if (!v || typeof v !== 'object') throw new UsageError('AIWS_USAGE', '--values is a JSON object keyed by field name')
      return v as Record<string, unknown> | Record<string, unknown>[]
    }
    if (action === 'rm') {
      const records = ids(requiredInputString(input, 'target'))
      const reads = await Promise.all(records.map((record_id) => aiws(ctx, 'doc.read', { workspace_id: ws, ...aiwsTarget(tablePath), selector: { kind: 'table_record', record_id } })))
      const table = String(reads[0].entity_id)
      return { ...await commit(ctx, ws, tableDelete(table, records, reads as never), `delete ${records.length} record(s)`), table, removed: records }
    }
    const table = await aiws(ctx, 'doc.read', { workspace_id: ws, ...aiwsTarget(tablePath) }) as unknown as TableRead
    switch (action) {
      case 'add': {
        const rows = values()
        const ops = tableInsert(table, Array.isArray(rows) ? rows : [rows])
        const record_ids = ((ops[0]?.records ?? []) as { record_id: string }[]).map((r) => r.record_id)
        return { ...await commit(ctx, ws, ops, `add ${record_ids.length} record(s)`), table: table.entity_id, record_ids }
      }
      case 'set': {
        const record_id = requiredInputString(input, 'target')
        const v = values()
        if (Array.isArray(v)) throw new UsageError('AIWS_USAGE', 'set takes one --values object')
        const read = await aiws(ctx, 'doc.read', { workspace_id: ws, entity_id: table.entity_id, selector: { kind: 'table_record', record_id } })
        const ops = tableSet(table, record_id, v, read as never)
        if (ops.length === 0) return { ok: true, status: 'unchanged', table: table.entity_id, record_id }
        return { ...await commit(ctx, ws, ops, `update record ${record_id}`), table: table.entity_id, record_id }
      }
      case 'field-add': {
        const options = inputString(input, 'options')
        const labels = options === undefined ? undefined : options.startsWith('[') ? jsonArg(options, '--options') as string[] : ids(options)
        const fallback = inputString(input, 'default')
        const recordOf = inputString(input, 'record_of')
        const refTable = recordOf === undefined ? undefined : recordOf === '.' ? table.entity_id : String((await aiws(ctx, 'doc.read', { workspace_id: ws, ...aiwsTarget(recordOf), as: 'meta' })).entity_id)
        const op = fieldAdd(table, {
          name: requiredInputString(input, 'name'), type: requiredInputString(input, 'type'), ...(labels ? { options: labels } : {}), ...(fallback !== undefined ? { default: fallback } : {}),
          ...(refTable ? { ref_purpose: 'record' as const, ref_table: refTable, nullable: true } : {}), ...(input.multiple === true ? { multiple: true } : {}),
        })
        const field = op.field as { field_id: string; options?: unknown[] }
        return { ...await commit(ctx, ws, [op], `add field ${requiredInputString(input, 'name')}`), table: table.entity_id, field_id: field.field_id, ...(field.options ? { options: field.options } : {}) }
      }
      case 'option-add': {
        const op = optionAdd(table, requiredInputString(input, 'target'), requiredInputString(input, 'label'))
        return { ...await commit(ctx, ws, [op], `add option ${requiredInputString(input, 'label')}`), table: table.entity_id, field_id: op.field_id, option: op.option }
      }
      case 'tree': {
        if (input.off === true) return { ...await commit(ctx, ws, [tableTree(table as never, null)], 'remove the tree declaration'), table: table.entity_id }
        const parent = fieldNamed(table, requiredInputString(input, 'parent'))
        const orderName = inputString(input, 'order')
        const tree = { parent_field: parent.field_id, ...(orderName ? { order_field: fieldNamed(table, orderName).field_id } : {}) }
        return { ...await commit(ctx, ws, [tableTree(table as never, tree)], 'declare the table a tree'), table: table.entity_id, tree }
      }
      case 'base-date': {
        if (input.off === true) return { ...await commit(ctx, ws, [tableBaseDate(table as never, null)], 'remove the base date'), table: table.entity_id }
        const date = inputString(input, 'date')
        const refPath = inputString(input, 'ref_table')
        if ((date === undefined) === (refPath === undefined)) throw new UsageError('AIWS_USAGE', 'base-date: --date YYYY-MM-DD (or none), or --ref-table with --ref-record and --ref-field; --off removes it')
        let base: Parameters<typeof tableBaseDate>[1]
        if (refPath !== undefined) {
          const other = await aiws(ctx, 'doc.read', { workspace_id: ws, ...aiwsTarget(refPath) }) as unknown as TableRead
          base = { ref: { entity_id: other.entity_id, selector: { kind: 'table_cell', record_id: requiredInputString(input, 'ref_record'), field_id: fieldNamed(other, requiredInputString(input, 'ref_field')).field_id } } }
        } else {
          if (date !== 'none' && !/^\d{4}-\d{2}-\d{2}$/.test(date!)) throw new UsageError('AIWS_USAGE', '--date is YYYY-MM-DD, or none')
          base = { date: date === 'none' ? null : date! }
        }
        const name = inputString(input, 'name'), tz = inputString(input, 'tz')
        const op = tableBaseDate(table as never, { ...base, ...(name ? { name } : {}), ...(tz ? { tz } : {}) })
        return { ...await commit(ctx, ws, [op], 'set the base date'), table: table.entity_id, base_date: (op.keys as { value: unknown }[])[0].value }
      }
      case 'view':
      case 'config': {
        const payload = (table.content as { payload?: Record<string, unknown>; diagnostics?: unknown[] } | undefined)?.payload ?? {}
        const shown = { table: table.entity_id, data_mode: payload.data_mode ?? 'embedded', [action]: payload[action] ?? null }
        if (input.off === true) return { ...await commit(ctx, ws, [action === 'view' ? tableView(table as never, null) : tableConfig(table as never, null)], `remove the table's ${action}`), table: table.entity_id }
        const text = inputString(input, 'json'), file = inputString(input, 'json_file')
        if (text !== undefined && file !== undefined) throw new UsageError('AIWS_USAGE', '--json and --json-file are exclusive')
        if (text === undefined && file === undefined) {
          const diagnostics = (table.content as { diagnostics?: unknown[] } | undefined)?.diagnostics ?? []
          const computed = new Set(Object.keys((payload.view as { columns?: Record<string, unknown> } | undefined)?.columns ?? {}))
          const fields: { field_id: string; name: string; type: string }[] = table.content?.fields ?? []
          return { ...shown, ...(action === 'view' ? { computed_fields: fields.filter((f) => computed.has(f.field_id)).map((f) => ({ field_id: f.field_id, name: f.name, type: f.type })), diagnostics } : {}) }
        }
        const value = jsonArg(text ?? await getHost().readTextFile(file!), text !== undefined ? '--json' : '--json-file')
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new UsageError('AIWS_USAGE', `${action}: a JSON object`)
        const op = action === 'view' ? tableView(table as never, value as never) : tableConfig(table as never, value as never)
        return { ...await commit(ctx, ws, [op], `set the table's ${action}`), table: table.entity_id, [action]: value }
      }
      default:
        throw new UsageError('AIWS_USAGE', `table: add, set, rm, field-add, option-add, tree, base-date, view or config, not ${action}`)
    }
  }),
}

const textCommand: CommandDefinition = {
  verb: 'text',
  summary: 'Write a rich text by blocks from Markdown: `append <doc> --file <md>`, `replace <doc> <block_id> --file <md>`, `replace <doc> --all --file <md>`, `rm <doc> <block_id>[,…]`; <doc> may be a Block showing the rich text',
  description: 'Markdown: headings, paragraphs, bullet / ordered / task lists, fenced code, quotes, rules, pipe tables, inline code, strong, emphasis, strike and links ([label](entity:<id>) links an entity). Underline, highlight and text colour are inline HTML, these tags only: <u>text</u>, <mark>text</mark> (another colour than yellow: <mark style="background:teal">; yellow, orange, red, purple, blue, teal, green, gray) and <span style="color:red">text</span> (red, orange, ochre, green, blue, purple, gray); another CSS colour is read as the closest of these, any other HTML stays text. A picture the workspace has (an asset-ref, readable by you) is a block between paragraphs: ![description](image:<asset id> "caption"){width=60%}, caption and width (percent of the text column) optional; an embedded Block is ![name](embed:<cell id>). `cat` writes both the same way. <doc> is the rich text or a Block (Cell) showing it: the ids `template create` answers (`ids["<role>"]`) fill their Blocks. Block ids are in the rich text as `doc.read` answers it (content.blocks) and in the selectors of `grep` hits; a replaced or removed block is expected at the version just read (REVISION_CONFLICT when it changed meanwhile). replace <block_id> keeps the block id for the first block of the Markdown and inserts the rest after it, so Markdown of several blocks (a blank line starts another) adds them again when run again. replace --all makes the whole rich text the Markdown in one Commit: its first block keeps its id (what is anchored there stays), the other blocks go; running it again gives the same text.',
  positionals: [
    { name: 'action', description: 'append | replace | rm', required: true },
    { name: 'doc', description: `The rich text, or a Block showing it: ${PATH_HELP}`, required: true },
    { name: 'block', description: 'replace: block id (or --all); rm: block ids, comma-separated', required: false },
  ],
  options: [
    WORKSPACE_OPTION,
    { name: 'file', property: 'file', description: 'append / replace: a local Markdown file', type: 'string' },
    { name: 'text', property: 'text', description: 'append / replace: the Markdown itself', type: 'string' },
    { name: 'all', property: 'all', description: 'replace: the whole rich text, instead of one block', type: 'boolean' },
  ],
  inputSchema: workspaceInput({ action: { type: 'string', enum: ['append', 'replace', 'rm'] }, doc: { type: 'string', minLength: 1 }, block: { type: 'string' }, file: { type: 'string' }, text: { type: 'string' }, all: { type: 'boolean' } }, ['action', 'doc']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: 'sync',
  requiresSession: true,
  examples: [
    'buckyos aiws text append /docs/周报 --file notes.md --workspace ws_abc',
    'buckyos aiws text replace /docs/周报 b12 --text "## 下周计划" --workspace ws_abc',
    'buckyos aiws text replace c7d1… --all --file story.md --workspace ws_abc',
    'buckyos aiws text rm /docs/周报 b12,b13 --workspace ws_abc',
  ],
  handler: (ctx, input) => writing(async () => {
    const ws = requiredInputString(input, 'workspace_id')
    const action = requiredInputString(input, 'action')
    const target = requiredInputString(input, 'doc')
    if (action === 'append') {
      const markdown = await markdownInput(input)
      const doc = String((await richTextOf(ctx, ws, target, true)).entity_id)
      const ops = textAppend(doc, markdown)
      const blocks = (ops[0].blocks as { attrs: { block_id: string } }[]).map((b) => b.attrs.block_id)
      return { ...await commit(ctx, ws, ops, 'append text'), doc, blocks }
    }
    if (action !== 'replace' && action !== 'rm') throw new UsageError('AIWS_USAGE', `text: append, replace or rm, not ${action}`)
    const all = action === 'replace' && input.all === true
    if (all && inputString(input, 'block')) throw new UsageError('AIWS_USAGE', 'text replace: a block id or --all, not both')
    const markdown = action === 'replace' ? await markdownInput(input) : ''
    const doc = await richTextOf(ctx, ws, target) as unknown as RichTextRead
    if (action === 'rm') {
      const blocks = ids(requiredInputString(input, 'block'))
      return { ...await commit(ctx, ws, textDeleteBlocks(doc, blocks), `delete ${blocks.length} block(s)`), doc: doc.entity_id, removed: blocks }
    }
    const block = all ? undefined : requiredInputString(input, 'block')
    const ops = all ? textReplaceAll(doc, markdown) : textReplaceBlock(doc, block!, markdown)
    const written = (ops as Record<string, unknown>[]).flatMap((op) => (op.op === 'richtext.replace_block' ? [String(op.block_id)] : op.op === 'richtext.insert_blocks' ? (op.blocks as { attrs: { block_id: string } }[]).map((b) => b.attrs.block_id) : []))
    return { ...await commit(ctx, ws, ops, all ? 'replace the text' : `replace block ${block}`), doc: doc.entity_id, blocks: written }
  }),
}

/** The rich text a path or an id names, or the one a Block (Cell) there shows; `meta`: its envelope only. */
async function richTextOf(ctx: CommandContext, ws: string, target: string, meta = false): Promise<Record<string, unknown>> {
  const as = meta ? { as: 'meta' } : {}
  const read = await aiws(ctx, 'doc.read', { workspace_id: ws, ...aiwsTarget(target), ...as })
  if (read.type_id !== 'buckyos.cell') return read
  const cell = meta ? await aiws(ctx, 'doc.read', { workspace_id: ws, entity_id: String(read.entity_id) }) : read
  const source = (cell.content as { payload?: { source_ref?: { entity_id?: unknown } } } | undefined)?.payload?.source_ref?.entity_id
  if (typeof source !== 'string') throw new UsageError('AIWS_USAGE', `${target} is a Block showing no data`)
  return aiws(ctx, 'doc.read', { workspace_id: ws, entity_id: source, ...as })
}

const mvCommand: CommandDefinition = {
  verb: 'mv',
  summary: 'Move an entity under another parent, after its last child (a following name moves aside if taken there)',
  positionals: [{ name: 'path', description: PATH_HELP, required: true }, { name: 'parent', description: `The new parent: ${PATH_HELP}`, required: true }],
  options: [WORKSPACE_OPTION],
  inputSchema: workspaceInput({ path: { type: 'string', minLength: 1 }, parent: { type: 'string', minLength: 1 } }, ['path', 'parent']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws mv /data/草稿 /archive --workspace ws_abc'],
  handler: (ctx, input) => writing(async () => {
    const ws = requiredInputString(input, 'workspace_id')
    const entity = await envelopeOf(ctx, ws, requiredInputString(input, 'path'))
    const parent = String((await aiws(ctx, 'doc.read', { workspace_id: ws, ...aiwsTarget(requiredInputString(input, 'parent')), as: 'meta' })).entity_id)
    // the new place: after the last child the caller sees there
    let last: string | undefined
    let cursor: string | undefined
    for (let page = 0; page < 100; page++) {
      const listed = await aiws(ctx, 'doc.list', { workspace_id: ws, at: parent, limit: 1000, ...(cursor ? { cursor } : {}) })
      const items = (Array.isArray(listed.items) ? listed.items : []) as { entity_id: string }[]
      last = items.map((i) => i.entity_id).filter((id) => id !== entity.entity_id).at(-1) ?? last
      if (typeof listed.next_cursor !== 'string' || items.length === 0) break
      cursor = listed.next_cursor
    }
    const after = last ? (await envelopeOf(ctx, ws, last)).order_key : undefined
    const op = move(entity as unknown as EntityRead, parent, typeof after === 'string' ? after : null)
    return { ...await commit(ctx, ws, [op], `move ${entity.entity_id}`), entity_id: entity.entity_id, parent }
  }),
}

const renameCommand: CommandDefinition = {
  verb: 'rename',
  summary: 'Give an entity a name of its own (its path segment), or --auto to let it follow its title again',
  positionals: [{ name: 'path', description: PATH_HELP, required: true }, { name: 'name', description: 'The new name (1–128 characters, no /, not starting with ~)', required: false }],
  options: [WORKSPACE_OPTION, { name: 'auto', property: 'auto', description: 'Name it after its title again (or a counter)', type: 'boolean' }],
  inputSchema: workspaceInput({ path: { type: 'string', minLength: 1 }, name: { type: 'string' }, auto: { type: 'boolean' } }, ['path']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws rename /data/销售 销售-2026 --workspace ws_abc', 'buckyos aiws rename ~sales --auto --workspace ws_abc'],
  handler: (ctx, input) => writing(async () => {
    const ws = requiredInputString(input, 'workspace_id')
    const name = inputString(input, 'name')
    if ((name === undefined) === (input.auto !== true)) throw new UsageError('AIWS_USAGE', 'rename: pass a new name or --auto')
    const entity = await envelopeOf(ctx, ws, requiredInputString(input, 'path'))
    return { ...await commit(ctx, ws, [rename(entity as unknown as EntityRead, name ?? null)], `rename ${entity.entity_id}`), entity_id: entity.entity_id, ...(name ? { name } : {}) }
  }),
}

const setPropCommand: CommandDefinition = {
  verb: 'set-prop',
  summary: 'Set properties of a Block or a container: `config`, `bindings` or `on`, as JSON { <name>: value | null } (null removes one), each expected at the version just read',
  positionals: [
    { name: 'path', description: `The Block or container: ${PATH_HELP}`, required: true },
    { name: 'key', description: 'config | bindings | on', required: true },
    { name: 'props', description: 'JSON object { <name>: value | null }', required: true },
  ],
  options: [WORKSPACE_OPTION],
  inputSchema: workspaceInput({ path: { type: 'string', minLength: 1 }, key: { type: 'string', enum: ['config', 'bindings', 'on'] }, props: { type: 'string', minLength: 1 } }, ['path', 'key', 'props']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws set-prop /surfaces/看板/kpi config \'{"label":"本月销售"}\' --workspace ws_abc'],
  handler: (ctx, input) => writing(async () => {
    const ws = requiredInputString(input, 'workspace_id')
    const key = requiredInputString(input, 'key')
    if (key !== 'config' && key !== 'bindings' && key !== 'on') throw new UsageError('AIWS_USAGE', 'set-prop: the key is config, bindings or on')
    const props = jsonArg(requiredInputString(input, 'props'), 'props')
    if (!props || typeof props !== 'object' || Array.isArray(props)) throw new UsageError('AIWS_USAGE', 'props is a JSON object { <name>: value | null }')
    const entity = await aiws(ctx, 'doc.read', { workspace_id: ws, ...aiwsTarget(requiredInputString(input, 'path')) })
    return { ...await commit(ctx, ws, [setProps(entity as unknown as EntityRead, key, props as Record<string, unknown>)], `set ${key} of ${entity.entity_id}`), entity_id: entity.entity_id }
  }),
}

// ---- new folders, canvases and Blocks, and the notes people leave on canvases: placed against the readable tree
// (`doc.outline`, as the Desktop places them), written with the helpers of buckyos-websdk src/aiws_write.ts.

type Envelope = Record<string, unknown> & {
  entity_id: string
  type_id?: string
  parent_id?: string | null
  order_key?: string | null
  kind?: string | null
  layout?: { mode?: string } | null
  content_folder_id?: string | null
  source_id?: string | null
  bindings?: Record<string, string | string[]>
  target_id?: string | null
  placement?: { x?: unknown; y?: unknown; w?: unknown; h?: unknown; viewport?: {device?: string} } | null
}

/** The live entities the caller reads, by id, and each parent's children in tree order. */
async function outlineOf(ctx: CommandContext, ws: string) {
  const answer = await aiws(ctx, 'doc.outline', { workspace_id: ws })
  const live = ((Array.isArray(answer.entities) ? answer.entities : []) as Envelope[]).filter((e) => !e.deleted)
  const kids = new Map<string, Envelope[]>()
  for (const e of live) {
    if (!e.parent_id) continue
    if (!kids.has(e.parent_id)) kids.set(e.parent_id, [])
    kids.get(e.parent_id)!.push(e)
  }
  const children = (id: string) => kids.get(id) ?? []
  const descendants = (id: string): Envelope[] => children(id).flatMap((e) => [e, ...descendants(e.entity_id)])
  const lastKey = (id: string) => children(id).map((e) => e.order_key).filter((k): k is string => typeof k === 'string' && k !== '').at(-1) ?? null
  return { byId: new Map(live.map((e) => [e.entity_id, e])), children, descendants, lastKey, epoch: String(answer.epoch ?? '') }
}

/** A folder of the canvas tree: under /surfaces, holding canvases and folders. */
function inCanvasTree(tree: Awaited<ReturnType<typeof outlineOf>>, e: Envelope): boolean {
  const under = (x?: Envelope): boolean => !!x?.parent_id && (x.parent_id === 'surfaces' || under(tree.byId.get(x.parent_id)))
  return e.kind === 'folder' && under(e)
}

/** The entity a path names (`doc.resolve` answers its reference), or the id itself. */
async function entityIdOf(ctx: CommandContext, ws: string, target: string): Promise<string> {
  const t = aiwsTarget(target)
  if ('entity_id' in t) return t.entity_id
  return String((expectObject((await aiws(ctx, 'doc.resolve', { workspace_id: ws, path: t.path })).reference, 'doc.resolve.reference')).entity_id)
}

/** `--id`, an entity id that leaves room for the `suffix` of the entity made with it. */
function chosenId(input: Record<string, unknown>, suffix: string): string | undefined {
  const id = inputString(input, 'id')
  if (id !== undefined && !(/^[a-z0-9][a-z0-9_-]*$/.test(id) && id.length + suffix.length <= 64)) {
    throw new UsageError('AIWS_USAGE', `--id ${id}: [a-z0-9][a-z0-9_-], at most ${64 - suffix.length} characters`)
  }
  return id
}

/** A chosen id already in use: the same kind of entity under the same parent is what an earlier run made (nothing is
 * written again); anything else is the service's ID_CONFLICT. */
function madeBefore(found: Envelope | undefined, parentId: string, same: (e: Envelope) => boolean): boolean {
  if (!found) return false
  if (found.parent_id === parentId && same(found)) return true
  throw new ToolError('INVALID_OPERATION', `INVALID_OPERATION/ID_CONFLICT: entity_id ${found.entity_id} is already something else here`, undefined, false, { sub_code: 'ID_CONFLICT' })
}

const pathOf = async (ctx: CommandContext, ws: string, id: string) => (await aiws(ctx, 'doc.read', { workspace_id: ws, entity_id: id, as: 'meta' })).path

const newCommand: CommandDefinition = {
  verb: 'new',
  summary: 'Create a folder (--folder: in a data folder, or a canvas folder under /surfaces) or an empty canvas (--canvas: under /surfaces or a canvas folder, with its content folder) after the last child of a parent',
  description: 'Its name (path segment) follows --title (`-2`, `-3`… when taken there). --id gives it a chosen entity id ([a-z0-9][a-z0-9_-]; a canvas\'s content folder is `<id>-content`): when that id already is such a folder or canvas under the same parent nothing is written and the answer says `created: false`, so a job can run it again; elsewhere it is ID_CONFLICT. A canvas is a flow page (Blocks one below the other, what `add` fills without coordinates) unless --layout free. Answers entity_id, path, kind (folder | surface), created and, for a canvas, content_folder_id.',
  positionals: [{ name: 'parent', description: `The parent: ${PATH_HELP}`, required: true }],
  options: [
    WORKSPACE_OPTION,
    { name: 'folder', property: 'folder', description: 'Create a folder', type: 'boolean' },
    { name: 'canvas', property: 'canvas', description: 'Create an empty canvas', type: 'boolean' },
    { name: 'layout', property: 'layout', description: 'canvas: flow (default) or free', type: 'string', enum: ['flow', 'free'] },
    { name: 'title', property: 'title', description: 'Its title', type: 'string', required: true },
    { name: 'id', property: 'id', description: 'A chosen entity id: running again with it writes nothing', type: 'string' },
  ],
  inputSchema: workspaceInput({ parent: { type: 'string', minLength: 1 }, folder: { type: 'boolean' }, canvas: { type: 'boolean' }, layout: { type: 'string', enum: ['flow', 'free'] }, title: { type: 'string', minLength: 1 }, id: { type: 'string' } }, ['parent', 'title']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: 'sync',
  requiresSession: true,
  examples: [
    'buckyos aiws new /surfaces --folder --title "AI 芯片" --workspace ws_abc',
    'buckyos aiws new "/surfaces/AI 芯片" --folder --title 2026-11 --id ai-chips-2611 --workspace ws_abc',
    'buckyos aiws new "/surfaces/AI 芯片" --canvas --title 赛季进展 --workspace ws_abc',
  ],
  handler: (ctx, input) => writing(async () => {
    const ws = requiredInputString(input, 'workspace_id')
    if ((input.folder === true) === (input.canvas === true)) throw new UsageError('AIWS_USAGE', 'new: pass --folder or --canvas')
    if (input.layout !== undefined && input.canvas !== true) throw new UsageError('AIWS_USAGE', '--layout goes with --canvas')
    const kind = input.canvas === true ? 'surface' : 'folder'
    const id = chosenId(input, kind === 'surface' ? '-content' : '')
    const title = requiredInputString(input, 'title')
    const tree = await outlineOf(ctx, ws)
    const parent = await entityIdOf(ctx, ws, requiredInputString(input, 'parent'))
    const found = id ? tree.byId.get(id) : undefined
    if (madeBefore(found, parent, (e) => e.type_id === 'buckyos.container' && e.kind === kind)) {
      return { ok: true, created: false, entity_id: id, kind, path: await pathOf(ctx, ws, id!), ...(kind === 'surface' ? { content_folder_id: found!.content_folder_id } : {}) }
    }
    const after = tree.lastKey(parent)
    const ops = kind === 'folder'
      ? [folderCreate(parent, title, { id, after })]
      : canvasCreate(parent, title, { id, after, layout: input.layout === 'free' ? 'free' : 'flow', contentAfter: tree.lastKey('canvas-content') })
    const entity_id = String(ops.at(-1)!.entity_id)
    const result = await commit(ctx, ws, ops, `new ${kind} ${title}`)
    return { ...result, created: true, entity_id, kind, path: await pathOf(ctx, ws, entity_id), ...(kind === 'surface' ? { content_folder_id: `${entity_id}-content` } : {}) }
  }),
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/** `x,y` of --at. */
function pointOf(text: string): { x: number; y: number } {
  const [x, y] = text.split(',').map((s) => (s.trim() === '' ? NaN : Number(s)))
  if (!Number.isFinite(x) || !Number.isFinite(y) || text.split(',').length !== 2) throw new UsageError('AIWS_USAGE', `--at ${text}: x,y`)
  return { x, y }
}

/** A new Block's size as the Desktop inserts it: a picture at its proportions within 480, else the default of its kind. */
function blockSize(picture: boolean, image?: { width: number; height: number }): { w: number; h: number } {
  if (!image) return picture ? { w: 320, h: 240 } : { w: 420, h: 220 }
  const k = Math.min(1, 480 / Math.max(image.width, image.height, 1))
  return { w: Math.max(24, Math.round(image.width * k)), h: Math.max(24, Math.round(image.height * k)) }
}

/** Where a new Block goes on a free canvas: --at, below the Block it follows, or below everything there. */
function freeSpot(siblings: Envelope[], after: Envelope | undefined, at: { x: number; y: number } | undefined): { x: number; y: number } {
  if (at) return at
  if (after && (!after.placement?.viewport || after.placement.viewport.device === 'phone')) return { x: num(after.placement?.x) ?? 40, y: (num(after.placement?.y) ?? 0) + (num(after.placement?.h) ?? 0) + 24 }
  const bottom = Math.max(0, ...siblings.filter((e) => !e.placement?.viewport || e.placement.viewport.device === 'phone').map((e) => (num(e.placement?.y) ?? 0) + (num(e.placement?.h) ?? 0)))
  return { x: 40, y: bottom > 0 ? bottom + 40 : 40 }
}

const addCommand: CommandDefinition = {
  verb: 'add',
  summary: 'Add a Block to a canvas (or a group on one) with data of its own: rich text from Markdown (--richtext <file.md> or --text), or a picture or file already in the Zone (--asset <ObjId>: referenced, not uploaded again)',
  description: 'The data goes into the canvas\'s content folder and the Block owns it; one Commit. A flow page takes the Block at its end or right after --after <Block id>; a free canvas below what is on it, below --after, or at --at x,y. --asset stages a ready FileObject you may read (`asset.import_object { obj_id }`: a cyfile picture of the Spider library, a generated picture) without copying it. Markdown: as `text append`. --id gives the Block a chosen id (its data is `<id>-d`): when that Block already is on this canvas nothing is written and the answer says `created: false`. Give it a --title (an article\'s title): the data is named after it too (moved aside, `-2`, from a name the content folder holds). Change it later with `text replace|append <data_id>`, `set-prop`, `mv`, `rename`. Answers entity_id (the Block), data_id, created and, for an asset, object_id and media_type.',
  positionals: [{ name: 'canvas', description: `The canvas, or a group on one: ${PATH_HELP}`, required: true }],
  options: [
    WORKSPACE_OPTION,
    { name: 'richtext', property: 'file', description: 'A local Markdown file: a rich-text Block', type: 'string' },
    { name: 'text', property: 'text', description: 'The Markdown itself: a rich-text Block', type: 'string' },
    { name: 'asset', property: 'asset', description: 'An object id (cyfile:…): a picture or file Block', type: 'string' },
    { name: 'title', property: 'title', description: 'The Block\'s title and its data\'s name (an article\'s title): what comments on it, its context window and comments left after it is deleted call it', type: 'string' },
    { name: 'id', property: 'id', description: 'A chosen Block id: running again with it writes nothing', type: 'string' },
    { name: 'after', property: 'after', description: 'Right after this Block (id)', type: 'string' },
    { name: 'at', property: 'at', description: 'x,y on a free canvas', type: 'string' },
  ],
  inputSchema: workspaceInput({ canvas: { type: 'string', minLength: 1 }, file: { type: 'string' }, text: { type: 'string' }, asset: { type: 'string' }, title: { type: 'string' }, id: { type: 'string' }, after: { type: 'string' }, at: { type: 'string' } }, ['canvas']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: 'sync',
  requiresSession: true,
  examples: [
    'buckyos aiws add "/surfaces/AI 芯片/2026-11/11-30" --richtext lead.md --after c3f2a… --workspace ws_abc',
    'buckyos aiws add "/surfaces/AI 芯片/赛季进展" --text "## 11 月 30 日" --id s-1130 --workspace ws_abc',
    'buckyos aiws add "/surfaces/AI 芯片/赛季进展" --asset cyfile:1a2b… --after s-1130 --workspace ws_abc',
    'buckyos aiws add /surfaces/看板 --text "**本周**" --at 40,600 --workspace ws_abc',
  ],
  handler: (ctx, input) => writing(async () => {
    const ws = requiredInputString(input, 'workspace_id')
    if (['file', 'text', 'asset'].filter((k) => input[k] !== undefined).length !== 1) throw new UsageError('AIWS_USAGE', 'add: pass one of --richtext <file.md>, --text <markdown> or --asset <ObjId>')
    const afterId = inputString(input, 'after')
    const at = inputString(input, 'at') ? pointOf(inputString(input, 'at')!) : undefined
    if (afterId && at) throw new UsageError('AIWS_USAGE', '--after and --at are exclusive')
    const id = chosenId(input, '-d')
    const assetId = inputString(input, 'asset')
    const markdown = assetId ? undefined : await markdownInput(input)
    const canvas = requiredInputString(input, 'canvas')
    const tree = await outlineOf(ctx, ws)
    const parentId = await entityIdOf(ctx, ws, canvas)
    const parent = tree.byId.get(parentId)
    let surface = parent
    while (surface && surface.kind !== 'surface') surface = surface.parent_id ? tree.byId.get(surface.parent_id) : undefined
    if (!parent || parent.type_id !== 'buckyos.container' || (parent.kind !== 'surface' && parent.kind !== 'group') || !surface?.content_folder_id) {
      throw new UsageError('AIWS_USAGE', `${canvas} is not a canvas or a group on one`)
    }
    const found = id ? tree.byId.get(id) : undefined
    if (madeBefore(found, parentId, (e) => e.type_id === 'buckyos.cell')) return { ok: true, created: false, entity_id: id, data_id: found!.source_id ?? null }
    const flow = parent.layout?.mode === 'flow'
    if (flow && at) throw new UsageError('AIWS_USAGE', '--at places a Block on a free canvas; a flow page orders its Blocks (--after <Block id>)')
    const siblings = tree.children(parentId)
    const index = afterId ? siblings.findIndex((e) => e.entity_id === afterId) : -1
    if (afterId && index < 0) throw new UsageError('AIWS_USAGE', `--after ${afterId} is not a Block of ${canvas}`)
    const staged = assetId ? await aiws(ctx, 'asset.import_object', { workspace_id: ws, obj_id: assetId }) : undefined
    const image = staged?.image as { width: number; height: number } | undefined
    const spot = flow ? undefined : freeSpot(siblings, afterId ? siblings[index] : undefined, at)
    const ops = blockCreate(parentId, surface.content_folder_id, staged ? { asset: { object_id: String(staged.object_id), ...(image ? { image } : {}) } } : { markdown: markdown! }, {
      id, ...(inputString(input, 'title') ? { title: inputString(input, 'title') } : {}),
      takenNames: new Set(tree.children(surface.content_folder_id).map((e) => e.name).filter((n): n is string => typeof n === 'string')),
      after: afterId ? siblings[index].order_key ?? null : tree.lastKey(parentId),
      before: afterId ? siblings.slice(index + 1).map((e) => e.order_key).find((k) => typeof k === 'string' && k !== '') ?? null : null,
      ...(spot ? { placement: { ...spot, ...blockSize(Boolean(staged), image) } } : {}),
      dataAfter: tree.lastKey(surface.content_folder_id),
    })
    const result = await commit(ctx, ws, ops, `add a ${staged ? 'picture' : 'text'} Block`)
    return { ...result, created: true, entity_id: ops[1].entity_id, data_id: ops[0].entity_id, ...(staged ? { object_id: staged.object_id, media_type: staged.media_type } : {}) }
  }),
}

const rmCommand: CommandDefinition = {
  verb: 'rm',
  summary: 'Delete an entity with everything under it (`entity.delete` with its subtree), one Commit: a Block (its own data goes with it unless something else shows it), a canvas (and its content folder), a canvas folder (and the canvases in it), a data folder or entity',
  description: 'What is under it is listed as it is read now: something added there meanwhile is REVISION_CONFLICT (run it again). Data another Block shows, a record or a rich text links, refuses with REFERENCE_BROKEN (`data.referrers`). Comments anchored on what goes stay, their anchor `target_deleted` (`notes`): take in what they say first. Nothing to delete — a path that resolves nothing, an id that is no live entity you read — answers `deleted: false` and writes nothing, so a job can run it again. Undo is the Desktop\'s (or `doc.undo` of the Commit). Answers entity_id, deleted and, when written, the Commit.',
  positionals: [{ name: 'path', description: PATH_HELP, required: true }],
  options: [WORKSPACE_OPTION],
  inputSchema: workspaceInput({ path: { type: 'string', minLength: 1 } }, ['path']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'destructive' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws rm c3f2a… --workspace ws_abc', 'buckyos aiws rm "/surfaces/AI 芯片/2026-10" --workspace ws_abc'],
  handler: (ctx, input) => writing(async () => {
    const ws = requiredInputString(input, 'workspace_id')
    const path = requiredInputString(input, 'path')
    const tree = await outlineOf(ctx, ws)
    let id: string
    try {
      id = await entityIdOf(ctx, ws, path)
    } catch (error) {
      if (error instanceof ToolError && error.code === 'NOT_FOUND') return { ok: true, deleted: false, path }
      throw error
    }
    const entity = tree.byId.get(id)
    if (!entity) return { ok: true, deleted: false, entity_id: id }
    // a canvas folder goes only when empty: its canvases (each with its content folder) and folders go first, deepest first
    const ops: Record<string, unknown>[] = []
    const remove = (e: Envelope) => {
      const subtree = tree.descendants(e.entity_id).map((d) => d.entity_id)
      ops.push({ op: 'entity.delete', entity_id: e.entity_id, ...(subtree.length ? { subtree: { delete: subtree } } : {}), expect: { rev: e.life_rev } })
    }
    const visit = (e: Envelope) => {
      if (inCanvasTree(tree, e)) {
        tree.children(e.entity_id).forEach(visit)
        ops.push({ op: 'entity.delete', entity_id: e.entity_id, expect: { rev: e.life_rev } })
        return
      }
      remove(e)
      const folder = e.kind === 'surface' && e.content_folder_id ? tree.byId.get(e.content_folder_id) : undefined
      if (folder) remove(folder)
    }
    visit(entity)
    return { ...await commit(ctx, ws, ops, `delete ${entity.title ?? entity.name ?? id}`), deleted: true, entity_id: id }
  }),
}

/** Unix ms of the Commits `seqs` (`doc.get_changes`, a window at a time); null for one below the retained history. */
async function commitTimes(ctx: CommandContext, ws: string, epoch: string, seqs: number[]): Promise<Map<number, number | null>> {
  const out = new Map<number, number | null>()
  const pending = [...new Set(seqs)].filter((s) => s > 0).sort((a, b) => a - b)
  while (pending.length > 0) {
    let changes: { seq: number; accepted_at?: string }[]
    try {
      changes = (await aiws(ctx, 'doc.get_changes', { workspace_id: ws, epoch, after_seq: pending[0] - 1, limit: 200, filter: { detail: 'touched' } })).changes as typeof changes
    } catch (error) {
      if (!(error instanceof ToolError && error.code === 'BASE_TOO_OLD')) throw error
      out.set(pending.shift()!, null)
      continue
    }
    for (const c of changes) if (typeof c.accepted_at === 'string') out.set(c.seq, Date.parse(c.accepted_at))
    const last = changes.at(-1)?.seq ?? Infinity
    while (pending.length > 0 && pending[0] <= last) {
      const seq = pending.shift()!
      if (!out.has(seq)) out.set(seq, null)
    }
  }
  return out
}

const notesCommand: CommandDefinition = {
  verb: 'notes',
  summary: 'The comments and sticky notes on the canvases under a path (a canvas, a canvas folder, /surfaces) or on another entity: body, author, the Block each is on, and when it was written',
  description: 'kind: comment (anchored: `block` is the Block it is on, `target` the reference, `quote` the text it marks, `anchor` resolved | degraded | target_deleted | unsupported — a deleted Block leaves target_deleted) or sticky_note (a note of its own on the canvas: `block` is the Block showing it). created_at / updated_at are unix ms of the Commits that made it and last changed it (null past the Workspace\'s history, 30 days); --since <ms> keeps those changed after it. Each includes reply_to, replies (text only), resolution (by, at), and poll with counts and current votes when present. Notes can include image_ref, checklist with current checks, and likes. Each like or check is a separate reaction, keyed by author or item id respectively. Oldest first, canvas by canvas.',
  positionals: [{ name: 'path', description: PATH_HELP, required: true }],
  options: [WORKSPACE_OPTION, { name: 'since', property: 'since', description: 'Only notes made or changed after this time (unix ms)', type: 'integer' }],
  inputSchema: workspaceInput({ path: { type: 'string', minLength: 1 }, since: { type: 'integer', minimum: 0 } }, ['path']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: READ_ACCESS,
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws notes "/surfaces/AI 芯片" --workspace ws_abc', 'buckyos aiws notes "/surfaces/AI 芯片/赛季进展" --since 1764460800000 --workspace ws_abc'],
  handler: async (ctx, input) => {
    const ws = requiredInputString(input, 'workspace_id')
    const path = requiredInputString(input, 'path')
    const tree = await outlineOf(ctx, ws)
    const root = tree.byId.get(await entityIdOf(ctx, ws, path))
    if (!root) throw new ToolError('NOT_FOUND', `NOT_FOUND: ${path}`)
    // a canvas: what its Blocks show and its content folder; under a folder each canvas; anything else itself
    const scopes = root.kind === 'surface' ? [root] : tree.descendants(root.entity_id).filter((e) => e.kind === 'surface')
    if (scopes.length === 0) scopes.push(root)
    const seen = new Set<string>()
    const found: { note: Record<string, unknown>; created: number; updated: number }[] = []
    const withReplies = new Set([...tree.byId.values()].filter((e) => e.type_id === 'buckyos.annotation').map((e) => e.target_id))
    for (const scope of scopes) {
      const blocks = [scope, ...tree.descendants(scope.entity_id)]
      const folder = scope.kind === 'surface' ? scope.content_folder_id ?? undefined : undefined
      const sources = (e: Envelope) => [e.entity_id, e.source_id ?? '', ...Object.values(e.bindings ?? {}).flat()]
      const targets = [...new Set([...blocks.flatMap(sources), ...(folder ? tree.descendants(folder).map((e) => e.entity_id) : [])].filter(Boolean))]
      const shownBy = (id: string) => blocks.find((e) => e !== scope && sources(e).includes(id))?.entity_id ?? null
      const annotations: Record<string, unknown>[] = []
      for (let i = 0; i < targets.length; i += 1000) {
        const listed = await aiws(ctx, 'doc.list_annotations', { workspace_id: ws, target_ids: targets.slice(i, i + 1000), ...(i === 0 ? { parent_id: folder ?? scope.entity_id } : {}) })
        if (Array.isArray(listed.annotations)) annotations.push(...listed.annotations)
      }
      const present = new Set(annotations.map((a) => a.entity_id))
      const missing = targets.filter((id) => !seen.has(id) && !present.has(id) && tree.byId.get(id)?.type_id === 'buckyos.annotation' && (id === scope.entity_id || shownBy(id)))
      for (let i = 0; i < missing.length; i += 100) {
        const batch = await aiws(ctx, 'doc.read', { workspace_id: ws, targets: missing.slice(i, i + 100).map((entity_id) => ({ entity_id })) })
        if (Array.isArray(batch.results)) annotations.push(...batch.results.filter((r) => r.type_id === 'buckyos.annotation' && !r.error))
      }
      const requested = new Set(targets)
      const threads = [...new Set(annotations.map((a) => String(a.entity_id)).filter((id) => !requested.has(id) && withReplies.has(id)))]
      for (let i = 0; i < threads.length; i += 1000) {
        const listed = await aiws(ctx, 'doc.list_annotations', { workspace_id: ws, target_ids: threads.slice(i, i + 1000) })
        if (Array.isArray(listed.annotations)) annotations.push(...listed.annotations)
      }
      if (threads.length || missing.length || targets.length > 1000) {
        annotations.sort((a, b) => Number(a.created_seq ?? a.life_rev) - Number(b.created_seq ?? b.life_rev))
      }
      for (const a of annotations) {
        const id = String(a.entity_id)
        if (seen.has(id)) continue
        seen.add(id)
        const content = (a.content ?? {}) as { payload?: Record<string, unknown>; anchor?: { state?: string } }
        const p = content.payload ?? {}
        const target = p.target as { entity_id?: string } | undefined
        const quote = (p.context as { quote?: { exact?: string } } | undefined)?.quote?.exact
        found.push({
          note: {
            entity_id: id, reply_to: target?.entity_id && tree.byId.get(target.entity_id)?.type_id === 'buckyos.annotation' ? target.entity_id : null, replies: 0,
            kind: target ? 'comment' : 'sticky_note', canvas: scope.kind === 'surface' ? scope.entity_id : null,
            ...(p.resolution ? { resolution: { ...(p.resolution as object), by: a.resolution_by, at: a.resolution_at } } : {}),
            ...(p.poll ? { poll: p.poll } : {}), ...(p.vote ? { vote: p.vote } : {}),
            ...(p.image_ref ? { image_ref: p.image_ref } : {}), ...(p.checklist ? { checklist: p.checklist } : {}),
            ...(typeof p.like === 'boolean' ? { like: p.like } : {}), ...(p.check ? { check: p.check } : {}),
            ...(p.notify_all ? { notify_all: true } : {}), ...(p.reaction_order != null ? { reaction_order: p.reaction_order } : {}),
            block: shownBy(target?.entity_id ?? id) ?? shownBy(id), body: p.body ?? '', author: p.author ?? a.created_by ?? null,
            ...(p.author_name ? { author_name: p.author_name } : {}), ...(target ? { target } : {}), ...(quote ? { quote } : {}),
            ...(target && content.anchor?.state ? { anchor: content.anchor.state } : {}),
            created_at: a.created_at,
          },
          created: Number(a.created_seq ?? a.life_rev ?? 0), updated: Math.max(Number(a.life_rev ?? 0), Number(a.content_rev ?? 0)),
        })
      }
    }
    const replies = new Map<string, typeof found>()
    for (const item of found) {
      const target = (item.note.target as { entity_id?: string } | undefined)?.entity_id
      if (target && seen.has(target)) item.note.reply_to = target
      const parent = item.note.reply_to
      if (typeof parent !== 'string') continue
      const group = replies.get(parent) ?? []
      group.push(item)
      replies.set(parent, group)
    }
    for (const { note } of found) {
      const group = replies.get(String(note.entity_id)) ?? []
      note.replies = group.filter(r => String(r.note.body ?? '').trim()).length
      const likes = new Map<string, boolean>()
      const checks = new Map<string, boolean>()
      group.sort((a, b) => a.created - b.created || Number(a.note.reaction_order ?? 0) - Number(b.note.reaction_order ?? 0) ||
        (String(a.note.entity_id) < String(b.note.entity_id) ? -1 : a.note.entity_id === b.note.entity_id ? 0 : 1))
      for (const { note: reply } of group) {
        if (typeof reply.like === 'boolean') likes.set(String(reply.author), reply.like)
        const check = reply.check as { id: string; checked: boolean } | undefined
        if (check) checks.set(check.id, check.checked)
      }
      if (likes.size) note.likes = [...likes.values()].filter(Boolean).length
      if (Array.isArray(note.checklist)) note.checklist = note.checklist.map(item => ({ ...item, checked: checks.get(item.id) ?? false }))
      const poll = note.poll as { options: { id: string }[] } | undefined
      if (!poll) continue
      const votes = new Map<string, string[]>()
      for (const { note: reply } of group) {
        if (!Array.isArray(reply.vote)) continue
        const ids = reply.vote.filter((id) => poll.options.some((o) => o.id === id))
        if (ids.length) votes.set(String(reply.author), ids)
        else votes.delete(String(reply.author))
      }
      note.poll = { ...poll, votes: Object.fromEntries(votes), options: poll.options.map((o) => ({ ...o, count: [...votes.values()].filter((ids) => ids.includes(o.id)).length })) }
    }
    const times = await commitTimes(ctx, ws, tree.epoch, found.flatMap((f) => [f.created, f.updated]))
    const since = typeof input.since === 'number' ? input.since : undefined
    const notes = found
      .map((f) => ({ ...f.note, created_at: f.note.created_at ?? times.get(f.created) ?? null, updated_at: times.get(f.updated) ?? null }))
      .filter((n) => since === undefined || (n.updated_at !== null && n.updated_at > since))
    return { ok: true, notes }
  },
}

const infoCommand: CommandDefinition = {
  verb: 'info',
  summary: 'Workspace info: versions, capabilities of the caller, usage, where wish runs execute by default',
  options: [WORKSPACE_OPTION],
  inputSchema: workspaceInput({}),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'read' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws info --workspace ws_abc'],
  handler: (ctx, input) => aiws(ctx, 'ws.get_info', { workspace_id: requiredInputString(input, 'workspace_id') }),
}

const wsEnsureCommand: CommandDefinition = {
  verb: 'ws-ensure',
  summary: 'Your workspace of a name, created when you have none: workspace_id, name, title, epoch, head_seq, created',
  description: 'The name ([a-z0-9][a-z0-9._-], ≤ 64) is unique among your workspaces and fixed; the title (--title when it is created, else the name) stays editable. Concurrent calls create one. For a workspace a job keeps coming back to, e.g. one per kind of paper.',
  positionals: [{ name: 'name', description: 'The workspace name', required: true }],
  options: [{ name: 'title', property: 'title', description: 'Its title when it is created (default: the name)', type: 'string' }],
  inputSchema: { type: 'object', properties: { name: { type: 'string', minLength: 1 }, title: { type: 'string' } }, required: ['name'], additionalProperties: false },
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws ws-ensure paper-reading --title 阅读画报'],
  handler: (ctx, input) => aiws(ctx, 'ws.ensure', { name: requiredInputString(input, 'name'), ...given(input, { title: 'title' }) }),
}

const runGetCommand: CommandDefinition = {
  verb: 'run-get',
  summary: 'A wish run: state, progress, execution context, the brief an executor starts from, what it wrote (applied) and the record it added to the wish\'s history (record)',
  options: [WORKSPACE_OPTION, RUN_OPTION],
  inputSchema: workspaceInput({ run_id: { type: 'string', minLength: 1 } }, ['run_id']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'read' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws run-get --workspace ws_abc --run run_xyz'],
  handler: (ctx, input) => aiws(ctx, 'proc.get', { workspace_id: requiredInputString(input, 'workspace_id'), run_id: requiredInputString(input, 'run_id') }),
}

const runClaimCommand: CommandDefinition = {
  verb: 'run-claim',
  summary: 'Take a run as its executor: starts an attempt, answers the attempt number, a run token and the lease',
  options: [WORKSPACE_OPTION, RUN_OPTION, { name: 'claim-token', property: 'claim_token', description: 'The claim token the run was dispatched with (ct_…)', type: 'string', required: true, secret: true }],
  inputSchema: workspaceInput({ run_id: { type: 'string', minLength: 1 }, claim_token: { type: 'string', minLength: 1 } }, ['run_id', 'claim_token']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'write' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws run-claim --workspace ws_abc --run run_xyz --claim-token ct_…'],
  handler: (ctx, input) => aiws(ctx, 'proc.claim', {
    workspace_id: requiredInputString(input, 'workspace_id'), run_id: requiredInputString(input, 'run_id'), claim_token: requiredInputString(input, 'claim_token'),
    executor: { kind: 'agent', principal: ctx.principal.id },
  }),
}

const runHeartbeatCommand: CommandDefinition = {
  verb: 'run-heartbeat',
  summary: 'Keep the lease of a claimed run alive (every minute while working); optionally report progress',
  options: [WORKSPACE_OPTION, RUN_OPTION, ATTEMPT_OPTION, { name: 'phase', property: 'phase', description: 'A short progress phase, e.g. "reading inputs"', type: 'string' }],
  inputSchema: workspaceInput({ run_id: { type: 'string', minLength: 1 }, attempt: { type: 'integer', minimum: 1 }, phase: { type: 'string' } }, ['run_id', 'attempt']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'write' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws run-heartbeat --workspace ws_abc --run run_xyz --attempt 1 --phase "reading inputs"'],
  handler: (ctx, input) => {
    const phase = inputString(input, 'phase')
    return aiws(ctx, 'proc.heartbeat', { workspace_id: requiredInputString(input, 'workspace_id'), run_id: requiredInputString(input, 'run_id'), attempt: input.attempt, ...(phase ? { progress: { phase } } : {}) })
  },
}

const runFilesCommand: CommandDefinition = {
  verb: 'run-files',
  summary: 'Write the stage of a claimed run into a directory: the snapshot (context/), request.json, the Renderer catalog, the program host (lib/, with the stage budget and manifest in lib/stage.json) and, when there is one, program/main.js',
  description: 'Run the macro there with `run-exec` (or `run-program`, which also hands it in): it reads program/main.js and writes output/.aiws/results.json, exactly as every executor runs it.',
  options: [WORKSPACE_OPTION, RUN_OPTION, ATTEMPT_OPTION, { name: 'dir', property: 'dir', description: 'Directory to write into (created)', type: 'string', required: true }],
  inputSchema: workspaceInput({ run_id: { type: 'string', minLength: 1 }, attempt: { type: 'integer', minimum: 1 }, dir: { type: 'string', minLength: 1 } }, ['run_id', 'attempt', 'dir']),
  outputSchema: { type: 'object', properties: { dir: { type: 'string' }, files: { type: 'array', items: { type: 'string' } } }, required: ['dir', 'files'], additionalProperties: true },
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'read' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws run-files --workspace ws_abc --run run_xyz --attempt 1 --dir work'],
  handler: async (ctx, input) => {
    const result = await aiws(ctx, 'proc.files', { workspace_id: requiredInputString(input, 'workspace_id'), run_id: requiredInputString(input, 'run_id'), attempt: input.attempt })
    const dir = requiredInputString(input, 'dir')
    const host = getHost()
    const written: string[] = []
    for (const [path, file] of Object.entries(expectObject(result.files, 'proc.files.files'))) {
      const f = expectObject(file, path)
      if (typeof f.text !== 'string' && typeof f.base64 !== 'string') continue
      const target = `${dir}/${path}`
      await host.mkdir(target.slice(0, target.lastIndexOf('/')), { recursive: true })
      if (typeof f.text === 'string') await host.writeTextFile(target, f.text)
      else await host.writeFile(target, Uint8Array.from(atob(f.base64 as string), (c) => c.charCodeAt(0)))
      written.push(path)
    }
    await host.mkdir(`${dir}/output`, { recursive: true })
    await host.mkdir(`${dir}/program`, { recursive: true })
    await host.mkdir(`${dir}/lib`, { recursive: true })
    await host.writeTextFile(`${dir}/lib/stage.json`, JSON.stringify(result.stage ?? {}))
    return { dir, files: written }
  },
}

const runToolCommand: CommandDefinition = {
  verb: 'run-tool',
  summary: 'Call one stage tool of a claimed run (ws_profile, ws_read, ws_query, submit_analysis, check_results, finish, …): the service answers as it answers the model',
  options: [WORKSPACE_OPTION, RUN_OPTION, ATTEMPT_OPTION, { name: 'name', property: 'name', description: 'Tool name (the claim answered the list, with their argument schemas)', type: 'string', required: true }, { name: 'args', property: 'args', description: 'Arguments JSON', type: 'string' }, { name: 'args-file', property: 'args_file', description: 'Path of a JSON file holding the arguments', type: 'string' }],
  inputSchema: workspaceInput({ run_id: { type: 'string', minLength: 1 }, attempt: { type: 'integer', minimum: 1 }, name: { type: 'string', minLength: 1 }, args: { type: 'string' }, args_file: { type: 'string' } }, ['run_id', 'attempt', 'name']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'write' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws run-tool --workspace ws_abc --run run_xyz --attempt 1 --name ws_profile --args \'{"target":"@B1"}\'', 'buckyos aiws run-tool --workspace ws_abc --run run_xyz --attempt 1 --name finish --args \'{"summary":"done"}\''],
  handler: async (ctx, input) => {
    const args = inputString(input, 'args') || inputString(input, 'args_file') ? await jsonInput(input, 'args', 'args_file', 'arguments') : {}
    return aiws(ctx, 'proc.tool', { workspace_id: requiredInputString(input, 'workspace_id'), run_id: requiredInputString(input, 'run_id'), attempt: input.attempt, name: requiredInputString(input, 'name'), args })
  },
}

// ---- running a wish macro the way every executor runs it (AI Native phase 1, section 2.6): a Deno child that reads only
// the stage directory, writes only its output/, reaches only the Zone's host, with an empty environment and no token; its
// bridge calls (`aiws.sql`, `aiws.ai.complete`, `aiws.llm.map`, `aiws.zone.fetch`) come back over stdio and are answered
// here with the stage's lib/host.js: SQL by the service, AI with this session's own AICC, Zone resources with this session.

const BRIDGE_PREFIX = '\x1eaiws '
/** The run's sub-code of an AICC refusal; one this does not know is AI_UNAVAILABLE, never a used-up quota. */
const REFUSALS: Record<string, string> = {
  quota_exhausted: 'AI_QUOTA_EXHAUSTED', credit_insufficient: 'AI_CREDIT_INSUFFICIENT', resource_not_permitted: 'AI_RESOURCE_NOT_PERMITTED',
  attribution_unavailable: 'AI_ATTRIBUTION_UNAVAILABLE', no_candidate_model: 'AI_NO_CANDIDATE_MODEL', unsupported_operation: 'AI_UNSUPPORTED_OPERATION',
  policy_denied: 'AI_POLICY_DENIED', credentials: 'AI_UNAVAILABLE',
}

interface MacroRun { source: string; results: unknown; log: string; code: number }

/** An AICC refusal as the run's sub-code (AI_QUOTA_EXHAUSTED…), anything else as it came. */
function refusalOf(error: unknown): unknown {
  if (error instanceof LLMComputeException && error.error.kind === 'provider' && typeof error.error.failure === 'object' && 'refused' in error.error.failure) {
    const e = new Error(error.message) as Error & { code?: string }
    e.code = REFUSALS[error.error.failure.refused.code] ?? 'AI_UNAVAILABLE'
    return e
  }
  return error
}

/** One AICC call of a macro's generated picture or clip, with this session; a refusal carries the run's sub-code. */
function sessionAicc(ctx: CommandContext) {
  return async (method: string, params: Record<string, unknown>) => {
    try {
      return await ctx.clients.call('aicc', method, params, rpcOptions(ctx))
    } catch (error) {
      throw refusalOf(providerErrorFromRpc(`aicc ${method} failed`, error))
    }
  }
}

/** One inference with this session's AICC; a refusal carries the run's sub-code. */
function sessionInfer(ctx: CommandContext) {
  const call = async (method: string, params: unknown) => {
    try {
      return await ctx.clients.call('aicc', method, params as Record<string, unknown>, rpcOptions(ctx))
    } catch (error) {
      throw providerErrorFromRpc(`aicc ${method} failed`, error)
    }
  }
  const client = new AiccLlmClient({ chatCompletionsCreate: (r: unknown) => call('chat.completions.create', r), helperLlmChat: (r: unknown) => call('helper.llm_chat', r) } as never)
  return async (req: { model: string; messages: { role: 'system' | 'user' | 'assistant'; text: string }[]; schema: unknown; max_tokens: number }) => {
    try {
      const r: { message: { content: { type: string; text?: string }[] }; usage?: { input_tokens?: number; output_tokens?: number }; extra?: unknown } = await client.infer({
        messages: req.messages.map((m) => ({ role: m.role, content: [{ type: 'text' as const, text: m.text }] })), model_alias: req.model, fallbacks: [], temperature: 0,
        max_completion_tokens: req.max_tokens, force_json: req.schema !== null, ...(req.schema !== null ? { json_schema: req.schema as never } : {}),
        disable_capabilities: [], tool_specs: [], allow_tool_calls: false, signal: ctx.signal,
      })
      // AICC names the model its route ended at (`extra.model`): the run's record shows it
      const model = (r.extra as { model?: unknown } | undefined)?.model
      return {
        text: r.message.content.map((c) => (c.type === 'text' ? c.text ?? '' : '')).join(''), tokens: r.usage?.output_tokens, input_tokens: r.usage?.input_tokens,
        ...(typeof model === 'string' && model ? { model } : {}),
      }
    } catch (error) {
      throw refusalOf(error)
    }
  }
}

async function execMacro(ctx: CommandContext, input: Record<string, unknown>): Promise<MacroRun> {
  const host = getHost()
  // Subprocess cwd resolves directory aliases (e.g. /var -> /private/var on macOS).
  // Use the same canonical path for the macro's read/write permission scopes.
  const dir = await host.realPath(host.path.resolve(ctx.cwd, requiredInputString(input, 'dir')))
  const ids = { workspace_id: requiredInputString(input, 'workspace_id'), run_id: requiredInputString(input, 'run_id'), attempt: input.attempt }
  const source = await host.readTextFile(`${dir}/program/main.js`)
  let stage: { budget?: Record<string, unknown>; manifest?: unknown } = {}
  try { stage = JSON.parse(await host.readTextFile(`${dir}/lib/stage.json`)) } catch { stage = {} }
  const budget = stage.budget ?? {}
  const manifest = stage.manifest && typeof stage.manifest === 'object' ? stage.manifest as { resources?: { timeout_secs?: number } } : null
  if (manifest && ('commands' in manifest || 'targets' in manifest) || 'delegation' in stage) {
    throw new ToolError('COMMAND_DENIED', 'use aiws macro run for published background macros')
  }
  const { createBridgeHost } = await import(new URL(`file://${dir}/lib/host.js`).href) as { createBridgeHost: (o: Record<string, unknown>) => { handle(op: string, req: unknown): Promise<unknown> } }
  const origin = gatewayOrigin(ctx.connection.endpoint)
  const zoneHost = new URL(origin).hostname
  const bridge = createBridgeHost({
    tool: async (name: string, args: unknown) => {
      try {
        return await aiws(ctx, 'proc.tool', { ...ids, name, args })
      } catch (error) {
        return { status: 'error', text: error instanceof Error ? error.message : String(error) }
      }
    },
    infer: sessionInfer(ctx),
    zoneFetch: async (url: string, init: { method: string; headers: Record<string, string>; body: string | null }) => {
      const res = await fetch(url, { method: init.method, headers: { ...init.headers, Authorization: `Bearer ${await sessionToken(ctx)}` }, body: init.body ?? undefined, signal: ctx.signal })
      const bytes = new Uint8Array(await res.arrayBuffer())
      const headers: Record<string, string> = {}
      res.headers.forEach((v, k) => { headers[k] = v })
      try { return { status: res.status, headers, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) } } catch { return { status: res.status, headers, base64: btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')) } }
    },
    aicc: sessionAicc(ctx),
    task: (id: string) => ctx.clients.call('task-manager', 'get_task', { task_id: id }, rpcOptions(ctx)),
    // a generated picture off the shape it was asked in comes back as its centred crop (`original` names it as it came)
    importAsset: (objId: string, options?: { aspect?: string }) =>
      aiws(ctx, 'asset.import_object', { workspace_id: ids.workspace_id, obj_id: objId, ...(options?.aspect ? { aspect: options.aspect } : {}) }),
    zoneHosts: [zoneHost], zoneOrigin: origin, budget, manifest,
  })
  await host.remove(`${dir}/output/.aiws/results.json`).catch(() => undefined)
  await host.mkdir(`${dir}/output`, { recursive: true })
  // under Deno the tool's own runtime runs the macro; the Node distribution uses the Deno on PATH
  const child = host.spawn(host.kind === 'deno' ? host.runtimeExecutable : 'deno', [
    'run', '--no-prompt', '--quiet', '--no-config', '--no-lock', '--no-remote', '--no-npm', `--allow-read=${dir}`, `--allow-write=${dir}/output`, 'lib/run.js', '--bridge',
  ], { cwd: dir, env: { NO_COLOR: '1', DENO_NO_UPDATE_CHECK: '1', DENO_DIR: `${dir}/.deno` } })
  const cap = Number(budget.program_timeout_secs) || 120
  const limit = Math.min(cap, Number(manifest?.resources?.timeout_secs) || cap)
  let timedOut = false
  // the time the macro itself took: waits for generated pictures and clips have their own limit
  const started = Date.now()
  let media = 0
  let mediaSince = 0
  let mediaMs = 0
  const timer = setInterval(() => {
    if (Date.now() - started - mediaMs - (media ? Date.now() - mediaSince : 0) > limit * 1000) { timedOut = true; child.kill() }
  }, 1000)
  const out: string[] = []
  const pending = new Set<Promise<void>>()
  try {
    for await (const line of child.lines()) {
      if (!line.startsWith(BRIDGE_PREFIX)) { out.push(line); continue }
      const msg = JSON.parse(line.slice(BRIDGE_PREFIX.length)) as { id: number; op: string; req: unknown }
      // answered as they come: a macro that generates several pictures at once waits for the slowest, not the sum
      const waiting = msg.op === 'ai.image' || msg.op === 'ai.video'
      if (waiting && media++ === 0) mediaSince = Date.now()
      const answer: Promise<void> = bridge.handle(msg.op, msg.req)
        .then((body) => child.writeLine(JSON.stringify({ id: msg.id, body })))
        .finally(() => { if (waiting && --media === 0) mediaMs += Date.now() - mediaSince; pending.delete(answer) })
      pending.add(answer)
    }
    await Promise.allSettled([...pending])
  } finally {
    clearInterval(timer)
    await child.closeInput()
  }
  const code = await child.status
  const log = [...out, await child.stderr, ...(timedOut ? [`The macro timed out (${limit} s)`] : [])].filter(Boolean).join('\n')
  let results: unknown = null
  try { results = JSON.parse(await host.readTextFile(`${dir}/output/.aiws/results.json`)) } catch { results = null }
  if (timedOut) results = { error: `The macro timed out (${limit} s)` }
  return { source, results, log, code }
}

const RUN_EXEC_OPTIONS: OptionDefinition[] = [
  WORKSPACE_OPTION, RUN_OPTION, ATTEMPT_OPTION,
  { name: 'dir', property: 'dir', description: 'The stage directory written by run-files (program/main.js, lib/, output/), under the current directory', type: 'string', required: true },
]
const RUN_EXEC_INPUT = workspaceInput({ run_id: { type: 'string', minLength: 1 }, attempt: { type: 'integer', minimum: 1 }, dir: { type: 'string', minLength: 1 } }, ['run_id', 'attempt', 'dir'])

const runExecCommand: CommandDefinition = {
  verb: 'run-exec',
  summary: 'Debug an ordinary wish macro in a stage directory. Only the bridge can call the Zone. Use aiws macro trial or run for background commands.',
  description: 'The macro gets no token and no environment. Use it to debug a macro; `run-program` runs it the same way and hands it in. API: the wish macro guide (src/frame/aiworkspace/aiws/README.md in buckyos).',
  options: RUN_EXEC_OPTIONS,
  inputSchema: RUN_EXEC_INPUT,
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'write' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws run-exec --workspace ws_abc --run run_xyz --attempt 1 --dir work'],
  handler: async (ctx, input) => {
    const run = await execMacro(ctx, input)
    const r = (run.results ?? {}) as Record<string, unknown>
    return { exit_code: run.code, error: r.error ?? null, error_code: r.error_code ?? null, ai: r.ai ?? null, declare: r.declare ?? null, log: run.log }
  },
}

const runProgramCommand: CommandDefinition = {
  verb: 'run-program',
  summary: 'Run the macro of a stage directory (as run-exec) and hand the run in: the source, its results, the files under output/ and its log; the service judges it against the contract',
  description: 'While coding, the answer is what the model would read (previews, checks, manifest, problems); running a stored macro, a failure ends the run. Then `run-report --finished`.',
  options: RUN_EXEC_OPTIONS,
  inputSchema: RUN_EXEC_INPUT,
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'write' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws run-program --workspace ws_abc --run run_xyz --attempt 1 --dir work'],
  handler: async (ctx, input) => {
    const host = getHost()
    const dir = host.path.resolve(ctx.cwd, requiredInputString(input, 'dir'))
    const run = await execMacro(ctx, input)
    const files: Record<string, unknown> = {}
    const walk = async (rel: string) => {
      for (const entry of await host.readDir(`${dir}/output${rel ? `/${rel}` : ''}`)) {
        const name = rel ? `${rel}/${entry.name}` : entry.name
        if (name === '.aiws' || name.startsWith('.aiws/')) continue
        if (entry.isDirectory) await walk(name)
        else {
          const bytes = await host.readFile(`${dir}/output/${name}`)
          let text: string | null = null
          try { text = bytes.includes(0) ? null : new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { text = null }
          files[`output/${name}`] = text ?? { base64: btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')) }
        }
      }
    }
    await walk('')
    return aiws(ctx, 'proc.program', { workspace_id: requiredInputString(input, 'workspace_id'), run_id: requiredInputString(input, 'run_id'), attempt: input.attempt, source: run.source, results: run.results, log: run.log, files })
  },
}

const runStartCommand: CommandDefinition = {
  verb: 'run-start',
  summary: 'Start a wish run that you execute yourself (an analysis you work out in a conversation, coding, running): answers the run and its claim token; your AI resources pay',
  description: 'Then `run-claim` with that token and work it like any run. An analysis is handed in with `run-tool --name submit_analysis` then `run-report --finished`, or `run-report --analysis-file`. Needs update on the wish.',
  options: [WORKSPACE_OPTION, { name: 'wish', property: 'wish_id', description: 'The wish (its entity id)', type: 'string', required: true },
    { name: 'stage', property: 'stage', description: 'analyze | code | run (default analyze)', type: 'string' }],
  inputSchema: workspaceInput({ wish_id: { type: 'string', minLength: 1 }, stage: { type: 'string', enum: ['analyze', 'code', 'run'] } }, ['wish_id']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'write' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws run-start --workspace ws_abc --wish wish_q3 --stage analyze'],
  handler: (ctx, input) => aiws(ctx, 'proc.start', {
    workspace_id: requiredInputString(input, 'workspace_id'), program: 'wish.xllm@1', idempotency_key: ctx.idempotencyKey ?? `cli-${ctx.traceId}`,
    params: { wish_id: requiredInputString(input, 'wish_id'), stage: inputString(input, 'stage') || 'analyze', execution: { mode: 'local' } },
  }),
}

const runReportCommand: CommandDefinition = {
  verb: 'run-report',
  summary: 'End a claimed run: --finished after the stage is done (submit_analysis or finish accepted, or the stored macro handed in), an analysis made elsewhere, or a failure — with what your model loop used',
  description: 'The service then checks the stage and writes it at once: an analysis its task contract, coding only the macro, a run its results; each stage adds a record to the wish\'s history, a failure too (and writes nothing else). Results always come from the macro (run-program). --model, --input-tokens, --output-tokens and --calls go into that record as they are: what the model turns of this stage used (leave them out when you called no model, as when you only ran the stored macro). A superseded attempt or a cancelled run gets RUN_REVOKED.',
  options: [
    WORKSPACE_OPTION, RUN_OPTION, ATTEMPT_OPTION,
    { name: 'finished', property: 'finished', description: 'The stage is done: the service writes what it produced', type: 'boolean' },
    { name: 'analysis', property: 'analysis', description: 'Analysis JSON (analyze runs, wish.analysis.v3)', type: 'string' },
    { name: 'analysis-file', property: 'analysis_file', description: 'Path of a JSON file holding the analysis', type: 'string' },
    { name: 'summary', property: 'summary', description: 'One paragraph on what was done', type: 'string' },
    { name: 'warning', property: 'warnings', description: 'A warning for the user (repeatable)', type: 'string' },
    { name: 'error', property: 'error', description: 'Report a failure instead: its reason', type: 'string' },
    { name: 'model', property: 'model', description: 'The model that answered your last model turn (the stage\'s model when you cannot tell)', type: 'string' },
    { name: 'input-tokens', property: 'input_tokens', description: 'Input tokens of all your model turns in this stage', type: 'integer' },
    { name: 'output-tokens', property: 'output_tokens', description: 'Output tokens of all your model turns in this stage', type: 'integer' },
    { name: 'calls', property: 'calls', description: 'How many model turns this stage took', type: 'integer' },
  ],
  inputSchema: workspaceInput({
    run_id: { type: 'string', minLength: 1 }, attempt: { type: 'integer', minimum: 1 }, finished: { type: 'boolean' }, analysis: { type: 'string' }, analysis_file: { type: 'string' }, summary: { type: 'string' }, warnings: { type: 'string' }, error: { type: 'string' },
    model: { type: 'string', minLength: 1 }, input_tokens: { type: 'integer', minimum: 0 }, output_tokens: { type: 'integer', minimum: 0 }, calls: { type: 'integer', minimum: 0 },
  }, ['run_id', 'attempt']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'write' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: [
    'buckyos aiws run-report --workspace ws_abc --run run_xyz --attempt 1 --finished',
    'buckyos aiws run-report --workspace ws_abc --run run_xyz --attempt 1 --finished --model gpt-6-astra --input-tokens 12340 --output-tokens 1205 --calls 7',
    'buckyos aiws run-report --workspace ws_abc --run run_xyz --attempt 1 --analysis-file out/analysis.json',
    'buckyos aiws run-report --workspace ws_abc --run run_xyz --attempt 1 --error "the input table is empty"',
  ],
  handler: async (ctx, input) => {
    const params: Record<string, unknown> = { workspace_id: requiredInputString(input, 'workspace_id'), run_id: requiredInputString(input, 'run_id'), attempt: input.attempt }
    const error = inputString(input, 'error')
    if (error) {
      params.error = { code: 'EXECUTOR_FAILED', detail: error }
    } else if (input.finished === true) {
      params.finished = true
    } else {
      params.analysis = await jsonInput(input, 'analysis', 'analysis_file', 'an analysis')
    }
    const summary = inputString(input, 'summary')
    if (summary) params.summary = summary
    const warning = inputString(input, 'warnings')
    if (warning) params.warnings = [warning]
    const usage: Record<string, unknown> = {}
    const model = inputString(input, 'model')
    if (model) usage.model = model
    for (const key of ['input_tokens', 'output_tokens', 'calls']) if (typeof input[key] === 'number') usage[key] = input[key]
    if (Object.keys(usage).length) params.usage = usage
    return aiws(ctx, 'proc.report', params)
  },
}

const runRollbackCommand: CommandDefinition = {
  verb: 'run-rollback',
  summary: 'Roll a wish run back: what it wrote (its analysis, its macro or its results) returns to the stage\'s previous version; only the run whose record is current for its stage',
  description: 'Results the run updated return to what they were before it (a person\'s edits it overwrote included), results it created go with their Blocks; a macro or an analysis returns to the one of the previous record. When what the run wrote was changed since, nothing is written: the answer is `status: needs_confirm` with what would be lost (`lost`, `hidden_lost`); run it again with --confirm to go ahead. Otherwise one Commit: `commit` and the `rollback` record added to the history. Another record than the current one: INVALID_OPERATION / NOT_CURRENT_RECORD. Needs update on the wish.',
  options: [WORKSPACE_OPTION, RUN_OPTION, { name: 'confirm', property: 'confirm', description: 'Go ahead although the later changes listed by a first try are lost', type: 'boolean' }],
  inputSchema: workspaceInput({ run_id: { type: 'string', minLength: 1 }, confirm: { type: 'boolean' } }, ['run_id']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'write' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws run-rollback --workspace ws_abc --run run_xyz', 'buckyos aiws run-rollback --workspace ws_abc --run run_xyz --confirm'],
  handler: (ctx, input) => aiws(ctx, 'proc.rollback', {
    workspace_id: requiredInputString(input, 'workspace_id'), run_id: requiredInputString(input, 'run_id'), ...(input.confirm === true ? { confirm: true } : {}),
  }),
}

const MACRO_ACTIONS = ['list', 'get', 'commands', 'set-commands', 'allow', 'publish', 'open', 'stop', 'schedule', 'trial', 'run', 'cancel', 'resume', 'retry-write']
const RUN_ENDED = ['succeeded', 'failed', 'cancelled', 'interrupted']

const names = (text: string | undefined) => (text ?? '').split(',').map((p) => p.trim()).filter(Boolean)

const macroCommand: CommandDefinition = {
  verb: 'macro',
  summary: 'The commands background macros of a workspace may use: look at them, change the table, allow them; publish, run and schedule the macros',
  description: 'A background macro runs as an Agent of the owner, on the machines of that Agent. commands lists what the macros of the workspace ask for, each with its full command line, the level (2: BuckyOS commands; 3: programs on a machine, which needs the developer mode of BuckyOS), the Agent and the revision. set-commands replaces the table of custom commands ([{"name","line"}]; an empty line is the name). allow names the commands the owner allows from now on, at the revision that was looked at, and publishes the macros that wait for them; --names none takes all of it back. publish releases a changed macro; open lets members run it. run and trial show a preview first: pass its --confirm-token with --yes to start exactly that. trial runs the owner\'s draft and writes nothing. --runtime chooses the machine when the preview asks for one. resume checks an interrupted run by its operations, retry-write applies its kept results again.',
  positionals: [
    { name: 'action', description: MACRO_ACTIONS.join(' | '), required: true },
    { name: 'wish', description: `The wish holding the macro: ${PATH_HELP}`, required: false },
  ],
  options: [
    WORKSPACE_OPTION,
    { name: 'commands', description: 'set-commands: the whole table as a JSON array of { name, line }', type: 'string' },
    { name: 'commands-file', property: 'commands_file', description: 'set-commands: file holding that array', type: 'string' },
    { name: 'revision', description: 'set-commands, allow: the revision commands answered', type: 'string' },
    { name: 'names', description: 'allow: every command allowed from now on, comma-separated, or none', type: 'string' },
    { name: 'agent', description: 'allow: the Agent that runs the macros (needed when the owner has several and none is chosen yet)', type: 'string' },
    { name: 'draft-digest', property: 'draft_digest', description: 'publish, trial: reviewed source digest from get', type: 'string' },
    { name: 'limits', description: 'publish, trial: JSON limits such as {"max_concurrent":1}', type: 'string' },
    { name: 'open-to', property: 'open_to', description: 'publish, open: everyone who may run it, comma-separated (a user id or @group), whoever is left out no longer may; nobody: only the owner', type: 'string' },
    { name: 'every', property: 'every', description: 'schedule: seconds between two runs, or off', type: 'string' },
    { name: 'params', property: 'params', description: 'run, trial, schedule: the macro\'s parameters as JSON', type: 'string' },
    { name: 'params-file', property: 'params_file', description: 'Path of a JSON file holding the parameters', type: 'string' },
    { name: 'runtime', description: 'run, trial, schedule: the machine to run on, one of those the preview lists', type: 'string' },
    { name: 'confirm-token', property: 'confirm_token', description: 'run, trial: the exact confirm_token returned by the preview', type: 'string', secret: true },
    { name: 'yes', description: 'run, trial: start the reviewed preview with --confirm-token', type: 'boolean' },
    { name: 'no-wait', property: 'no_wait', description: 'run: do not wait for the end', type: 'boolean' },
    { name: 'run', property: 'run_id', description: 'cancel, resume, retry-write: the run (run_…)', type: 'string' },
    { name: 'overwrite', property: 'overwrite', description: 'retry-write: replace rows that were changed since the run read them', type: 'boolean' },
  ],
  inputSchema: workspaceInput({
    action: { type: 'string', enum: MACRO_ACTIONS }, wish: { type: 'string' },
    commands: { type: 'string' }, commands_file: { type: 'string' }, revision: { type: 'string' }, names: { type: 'string' }, agent: { type: 'string' }, runtime: { type: 'string' },
    draft_digest: { type: 'string' }, limits: { type: 'string' }, open_to: { type: 'string' }, every: { type: 'string' },
    params: { type: 'string' }, params_file: { type: 'string' }, confirm_token: { type: 'string', secret: true },
    yes: { type: 'boolean' }, no_wait: { type: 'boolean' }, run_id: { type: 'string' }, overwrite: { type: 'boolean' },
  }, ['action']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: 'sync',
  requiresSession: true,
  examples: [
    'buckyos aiws macro commands --workspace ws_abc',
    `buckyos aiws macro set-commands --workspace ws_abc --revision rev_1 --commands '[{"name":"gh","line":""}]'`,
    'buckyos aiws macro allow --workspace ws_abc --revision rev_2 --names bucket.ls,gh',
    'buckyos aiws macro publish /surfaces/reports/list --open-to @developers --workspace ws_abc',
    'buckyos aiws macro run /surfaces/reports/list --workspace ws_abc',
    'buckyos aiws macro run /surfaces/reports/list --confirm-token cf_1 --yes --workspace ws_abc',
    'buckyos aiws macro schedule /surfaces/issues/sync --every 900 --workspace ws_abc',
  ],
  handler: async (ctx, input) => {
    const workspace_id = requiredInputString(input, 'workspace_id')
    const action = requiredInputString(input, 'action')
    if (action === 'list' || action === 'commands') return aiws(ctx, 'macro.' + action, { workspace_id })
    if (action === 'set-commands') {
      const commands = await jsonInput(input, 'commands', 'commands_file', 'command table')
      if (!Array.isArray(commands)) throw new UsageError('AIWS_USAGE', 'commands must be a JSON array of { name, line }')
      return aiws(ctx, 'macro.set_commands', { workspace_id, revision: requiredInputString(input, 'revision'), commands })
    }
    if (action === 'allow') {
      const asked = { workspace_id, revision: requiredInputString(input, 'revision'), ...given(input, { agent: 'agent' }) }
      const allowed = names(requiredInputString(input, 'names'))
      if (allowed.join() === 'none') return aiws(ctx, 'macro.grant', { ...asked, commands: [] })
      const settings = await aiws(ctx, 'macro.commands', { workspace_id })
      const lines = new Map((settings.commands as { name: string; line: string }[]).map((c) => [c.name, c.line]))
      const commands = allowed.map((name) => ({ name, line: lines.get(name) ?? name }))
      const macros = (settings.macros as { wish_id: string; draft_digest: string; release: unknown; draft: { missing: string[] } }[])
        .filter((m) => !m.release || m.draft.missing.length).map(({ wish_id, draft_digest }) => ({ wish_id, draft_digest }))
      return aiws(ctx, 'macro.grant', { ...asked, commands, macros })
    }
    if (action === 'cancel' || action === 'resume' || action === 'retry-write') {
      const run = { workspace_id, run_id: requiredInputString(input, 'run_id') }
      if (action === 'cancel') return aiws(ctx, 'proc.cancel', run)
      if (action === 'resume') return aiws(ctx, 'proc.resume', run)
      return aiws(ctx, 'proc.retry_write', { ...run, ...(input.overwrite === true ? { overwrite: true } : {}) })
    }
    const wish_id = await entityIdOf(ctx, workspace_id, requiredInputString(input, 'wish'))
    const base = { workspace_id, wish_id }
    if (action === 'get') return aiws(ctx, 'macro.get', base)
    if (action === 'stop') return aiws(ctx, 'macro.stop', base)
    const open_to = inputString(input, 'open_to')
    const subjects = open_to === 'nobody' ? [] : names(open_to)
    if (action === 'open') {
      const [newest] = (await aiws(ctx, 'macro.get', base)).versions as { release_id?: string }[] ?? []
      if (!newest?.release_id) throw new ToolError('AIWS_MACRO_NOT_PUBLISHED', 'no version of this macro is published')
      return aiws(ctx, 'macro.open', { workspace_id, release_id: newest.release_id, subjects })
    }
    const review = {
      ...given(input, { draft_digest: 'draft_digest' }),
      ...(input.limits ? { limits: jsonArg(requiredInputString(input, 'limits'), '--limits') } : {}),
    }
    if (action === 'publish') {
      return aiws(ctx, 'macro.publish', { ...base, ...review, ...(open_to ? { open: true, subjects } : {}) })
    }
    const confirm_token = inputString(input, 'confirm_token')
    if (!confirm_token) {
      if (input.yes === true || ctx.confirmed) throw new UsageError('AIWS_USAGE', 'preview first and pass --confirm-token with --yes')
      const asked = {
        ...base, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...given(input, { runtime: 'runtime' }),
        ...(input.params || input.params_file ? { params: await jsonInput(input, 'params', 'params_file', 'parameters') } : {}),
      }
      if (action === 'schedule') {
        const every = requiredInputString(input, 'every')
        if (every === 'off') return aiws(ctx, 'macro.schedule', base)
        if (!/^\d+$/.test(every)) throw new UsageError('AIWS_USAGE', '--every: seconds, or off')
        return aiws(ctx, 'macro.schedule', { ...asked, every_secs: Number(every) })
      }
      return aiws(ctx, 'macro.prepare', { ...asked, ...(action === 'trial' ? { trial: review } : {}) })
    }
    if (!['run', 'trial'].includes(action) || !(input.yes === true || ctx.confirmed) ||
      input.params !== undefined || input.params_file !== undefined || input.runtime !== undefined || Object.keys(review).length) {
      throw new UsageError('AIWS_USAGE', 'use run or trial with --confirm-token and --yes, without changing the preview')
    }
    const started = await aiws(ctx, 'proc.start', {
      workspace_id, program: 'wish.xllm@1', idempotency_key: ctx.idempotencyKey ?? `cli-${ctx.traceId}`,
      params: { wish_id, stage: 'run', execution: { mode: 'delegated', confirm_token } },
    })
    if (input.no_wait === true) return started
    for (;;) {
      const run = await aiws(ctx, 'proc.get', { workspace_id, run_id: started.run_id })
      if (RUN_ENDED.includes(String(run.state))) return run
      await new Promise((resolve) => setTimeout(resolve, 2000))
      ctx.signal?.throwIfAborted()
    }
  },
}

// Block-controls (a mind map…): the catalogue each control describes itself in, and its exchange formats
// (脑图方案 §8.1). The service dispatches by control kind: `control.*` in buckyos/src/frame/aiworkspace/README.md.
const controlsCommand: CommandDefinition = {
  verb: 'controls',
  summary: 'Block-controls a canvas offers: `list` (kind, what it is, when to use it), `describe <kind>` (the full self-description to follow)',
  positionals: [{ name: 'action', description: 'list | describe', required: true }, { name: 'kind', description: 'Control kind for describe, e.g. mindmap', required: false }],
  options: [],
  inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'describe'] }, kind: { type: 'string' } }, required: ['action'], additionalProperties: false },
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'read' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws controls list', 'buckyos aiws controls describe mindmap'],
  handler: (ctx, input) => {
    const action = requiredInputString(input, 'action')
    if (action === 'list') return aiws(ctx, 'control.list', {})
    if (action !== 'describe') throw new UsageError('AIWS_USAGE', 'controls: list or describe <kind>')
    return aiws(ctx, 'control.describe', { kind: requiredInputString(input, 'kind') })
  },
}

/** `markdown` / `opml` from an explicit option or the file name. */
function exchangeFormat(explicit: string | undefined, file: string): string {
  if (explicit) return explicit
  return /\.(opml|xml)$/i.test(file) ? 'opml' : 'markdown'
}

const importCommand: CommandDefinition = {
  verb: 'import',
  summary: 'Create a Block-control from an exchange file: a mind map from a Markdown outline (nested list) or OPML',
  positionals: [{ name: 'file', description: 'Local file (.md / .opml)', required: true }],
  options: [
    WORKSPACE_OPTION,
    { name: 'parent', property: 'parent_id', description: 'Surface (or group) id to put the control on', type: 'string', required: true },
    { name: 'kind', property: 'kind', description: 'Control kind (default mindmap)', type: 'string' },
    { name: 'format', property: 'format', description: 'markdown | opml (default: by the file extension)', type: 'string', enum: ['markdown', 'opml'] },
    { name: 'at', property: 'at', description: 'x,y on a free canvas: where the first root goes', type: 'string' },
    { name: 'title', property: 'title', description: 'Title of the control (default: the single root, or the OPML title)', type: 'string' },
  ],
  inputSchema: workspaceInput({ file: { type: 'string', minLength: 1 }, parent_id: { type: 'string', minLength: 1 }, kind: { type: 'string' }, format: { type: 'string' }, at: { type: 'string' }, title: { type: 'string' } }, ['file', 'parent_id']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'write' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws import plan.md --workspace ws_abc --parent sf_main --at 100,80', 'buckyos aiws import ideas.opml --workspace ws_abc --parent sf_main'],
  handler: async (ctx, input) => {
    const file = requiredInputString(input, 'file')
    const params: Record<string, unknown> = {
      workspace_id: requiredInputString(input, 'workspace_id'), parent_id: requiredInputString(input, 'parent_id'),
      kind: inputString(input, 'kind') ?? 'mindmap', format: exchangeFormat(inputString(input, 'format'), file), text: await getHost().readTextFile(file),
    }
    const at = inputString(input, 'at')
    if (at) {
      const [x, y] = at.split(',').map(Number)
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new UsageError('AIWS_USAGE', '--at is x,y')
      params.at = { x, y }
    }
    const title = inputString(input, 'title')
    if (title) params.title = title
    return aiws(ctx, 'control.import', params)
  },
}

const exportCommand: CommandDefinition = {
  verb: 'export',
  summary: 'A Block-control in an exchange format: a mind map as a Markdown outline or OPML',
  positionals: [{ name: 'entity_id', description: 'The control (container) id', required: true }],
  options: [
    WORKSPACE_OPTION,
    { name: 'format', property: 'format', description: 'markdown (default) | opml', type: 'string', enum: ['markdown', 'opml'] },
    { name: 'out', property: 'out', description: 'Write the text to this file instead of answering it', type: 'string' },
  ],
  inputSchema: workspaceInput({ entity_id: { type: 'string', minLength: 1 }, format: { type: 'string' }, out: { type: 'string' } }, ['entity_id']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'read' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws export mm_plan --workspace ws_abc', 'buckyos aiws export mm_plan --workspace ws_abc --format opml --out plan.opml'],
  handler: async (ctx, input) => {
    const result = await aiws(ctx, 'control.export', { workspace_id: requiredInputString(input, 'workspace_id'), entity_id: requiredInputString(input, 'entity_id'), format: inputString(input, 'format') ?? 'markdown' })
    const out = inputString(input, 'out')
    if (!out) return result
    await getHost().writeTextFile(out, String(result.text ?? ''))
    return { ok: true, format: result.format, kind: result.kind, path: out }
  },
}

// ---- extension controls (buckyos aiworkspace README “Extension controls”): source in the Zone's home folders,
// built into a Workspace, exported as a bundle / `aiws` PIKG, installed into the caller's library, imported elsewhere.
// The drivers are buckyos-websdk src/aiws_ext.ts, shared with the Desktop.

async function sessionToken(ctx: CommandContext): Promise<string> {
  const session = ctx.session
  if (!session) throw new ToolError('AUTH_REQUIRED', 'authenticated session is required', EXIT_AUTH)
  return (await session.ensureValid()).token
}

/** The Zone file service (NFSP) with the caller's session: where control sources live. */
async function openHome(ctx: CommandContext): Promise<NfspClient> {
  const session = ctx.session
  if (!session) throw new ToolError('AUTH_REQUIRED', 'authenticated session is required', EXIT_AUTH)
  const nfsp = new NfspClient({ baseUrl: gatewayOrigin(ctx.connection.endpoint), sessionToken: async () => (await session.ensureValid()).token })
  await nfsp.hello(['cli'])
  return nfsp
}

/** The two calls the shared drivers make (`AiwsExtRpc` of buckyos-websdk src/aiws_ext.ts). */
function extRpc(ctx: CommandContext) {
  return {
    extBuild: (workspace_id: string, params: Record<string, unknown>) => aiws(ctx, 'ext.build', { workspace_id, ...params }) as never,
    extExport: (workspace_id: string, entity_ids: string[], purpose: string = 'package') => aiws(ctx, 'ext.export', { workspace_id, entity_ids, purpose }) as never,
  }
}

/** Bytes of a Workspace object (`GET /kapi/aiworkspace/asset/<ws>/<obj_id>`, authorized through what references it). */
function assetFetcher(ctx: CommandContext): (workspaceId: string, objId: string) => Promise<Uint8Array> {
  return async (workspaceId, objId) => {
    const response = await fetch(`${gatewayOrigin(ctx.connection.endpoint)}/kapi/aiworkspace/asset/${encodeURIComponent(workspaceId)}/${encodeURIComponent(objId)}`, {
      headers: { Authorization: `Bearer ${await sessionToken(ctx)}` },
      signal: ctx.signal,
    })
    if (!response.ok) throw new ToolError('AIWS_ASSET_UNAVAILABLE', `asset ${objId}: HTTP ${response.status}`)
    return new Uint8Array(await response.arrayBuffer())
  }
}

/** Source problems (not refusals of the service) as a build failure with diagnostics. */
async function sourceErrors<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof AiwsSourceError) throw new ToolError('BUILD_FAILED', `BUILD_FAILED: ${error.message}`, undefined, false, { data: { diagnostics: error.diagnostics } })
    throw error
  }
}

function list(input: Record<string, unknown>, key: string): string[] {
  return requiredInputString(input, key).split(',').map((s) => s.trim()).filter(Boolean)
}

const IDENT = /^did:[a-z0-9]+:[^/#\s]+#[a-z0-9][a-z0-9._-]{0,63}$/

/** A `--migration` file: `{ "<author_did>#<name>": Migration }` (aiworkspace schemas/migration.schema.json: `config` /
 * `bindings` `{ rename, drop, fill }`, `slots` `{ rename, move }`, `events` `{ rename, drop }`), passed as it is. */
/** A JSON value given inline (`{…}`) or as a file path. */
async function jsonArgument(ctx: CommandContext, flag: string, text: string): Promise<unknown> {
  try {
    return JSON.parse(text.trim().startsWith('{') ? text : await getHost().readTextFile(getHost().path.resolve(ctx.cwd, text)))
  } catch (error) {
    throw new UsageError('AIWS_USAGE', `--${flag} ${text}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** `ext-export --migrations <file>`: `{ "<author_did>#<name>": [{ from, to, config?, bindings?, slots?, events? }] }`,
 * written into each control's manifest entry (manifest 6, M13): how an older version's instances move to this one;
 * `to` defaults to the control's version. */
async function migrationsFile(ctx: CommandContext, path: string, controls: Record<string, unknown>[]): Promise<void> {
  const value = await jsonArgument(ctx, 'migrations', path)
  const shape = `--migrations ${path}: { "<author_did>#<name>": [{ from, to?, config?, bindings?, slots?, events? }] }`
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new UsageError('AIWS_USAGE', shape)
  for (const [ident, steps] of Object.entries(value as Record<string, unknown>)) {
    const control = controls.find((c) => c.ident === ident)
    if (!control) throw new UsageError('AIWS_USAGE', `--migrations: ${ident} is not a control of this export`)
    if (!Array.isArray(steps) || steps.some((m) => !m || typeof m !== 'object' || Array.isArray(m) || typeof (m as Record<string, unknown>).from !== 'number'
      || Object.keys(m).some((k) => !['from', 'to', 'config', 'bindings', 'slots', 'events'].includes(k)))) {
      throw new UsageError('AIWS_USAGE', `${shape} (at ${ident})`)
    }
    control.migrations = steps.map((m) => ({ to: control.version, ...(m as Record<string, unknown>) }))
  }
}

async function migrationFile(ctx: CommandContext, path: string): Promise<Record<string, unknown>> {
  const host = getHost()
  let value: unknown
  try {
    value = JSON.parse(await host.readTextFile(host.path.resolve(ctx.cwd, path)))
  } catch (error) {
    throw new UsageError('AIWS_USAGE', `--migration ${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const shape = `--migration ${path}: { "<author_did>#<name>": { config?, bindings?, slots?, events? } }`
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new UsageError('AIWS_USAGE', shape)
  for (const [ident, m] of Object.entries(value)) {
    if (!IDENT.test(ident) || !m || typeof m !== 'object' || Array.isArray(m) || Object.keys(m).some((k) => !['config', 'bindings', 'slots', 'events'].includes(k))) {
      throw new UsageError('AIWS_USAGE', `${shape} (at ${ident})`)
    }
  }
  return value as Record<string, unknown>
}

// ---- local source folders: a developer's or an Agent's own disk (files go inline; past 4 MiB per build the largest
// are uploaded and sent by reference, Q22)

const LOCAL_STATE = '.aiws-build.json'

async function isLocalDir(path: string): Promise<boolean> {
  try { return (await getHost().stat(path)).isDirectory } catch { return false }
}

/** The files of a local source folder, sub-folders included (names are relative paths; dot entries are skipped). */
async function localFiles(dir: string): Promise<{ name: string; bytes: Uint8Array }[]> {
  const host = getHost()
  const files: { name: string; bytes: Uint8Array }[] = []
  const problems: { file: string; severity: 'error'; message: string }[] = []
  const walk = async (folder: string, prefix: string, depth: number): Promise<void> => {
    for (const entry of await host.readDir(folder)) {
      if (entry.name.startsWith('.')) continue
      const name = `${prefix}${entry.name}`
      if (entry.isDirectory) {
        if (depth >= 8) problems.push({ file: name, severity: 'error', message: 'sub-folders nest at most 8 levels' })
        else await walk(host.path.join(folder, entry.name), `${name}/`, depth + 1)
      } else if (entry.isFile) files.push({ name, bytes: await host.readFile(host.path.join(folder, entry.name)) })
      else problems.push({ file: name, severity: 'error', message: 'only files and folders belong to a control source' })
    }
  }
  await walk(dir, '', 0)
  if (files.length === 0) problems.push({ file: '', severity: 'error', message: `${dir} holds no files` })
  if (problems.length > 0) throw new ToolError('BUILD_FAILED', `BUILD_FAILED: ${problems.map((p) => `${p.file}: ${p.message}`).join('; ')}`, undefined, false, { data: { diagnostics: problems } })
  return files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

/** Put a source file too big to go inline into the caller's own `exports` bucket: the FileObject the build names (the
 * service reads it through the NDM gateway with the caller's token). */
function sourceUploader(ctx: CommandContext): (name: string, bytes: Uint8Array) => Promise<string> {
  return async (name, bytes) => {
    const bucket = `user/aiworkspace/${ctx.principal.id}/exports`
    const key = `aiws-src/${Date.now()}-${name.replaceAll('/', '_')}`
    const url = `${gatewayOrigin(ctx.connection.endpoint)}/bucket/v1/${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`
    const response = await fetch(url, { method: 'PUT', headers: { Authorization: `Bearer ${await sessionToken(ctx)}` }, body: new Blob([bytes as Uint8Array<ArrayBuffer>]), signal: ctx.signal })
    if (!response.ok) throw new ToolError('AIWS_UPLOAD_FAILED', `upload of ${name}: HTTP ${response.status} ${await response.text().catch(() => '')}`)
    const put = await response.json() as { obj_id?: string }
    if (!put.obj_id) throw new ToolError('AIWS_UPLOAD_FAILED', `upload of ${name}: the bucket answered no obj_id`)
    return put.obj_id
  }
}

async function localState(dir: string): Promise<Record<string, unknown> | null> {
  try { return JSON.parse(await getHost().readTextFile(getHost().path.join(dir, LOCAL_STATE))) as Record<string, unknown> } catch { return null }
}

/** Build a local folder into a Workspace; the base it was built on is kept in its `.aiws-build.json`. */
async function buildLocal(ctx: CommandContext, ws: string, dir: string, opts: { idSeed?: string; folderId?: string; force?: boolean; dryRun?: boolean; migration?: Record<string, unknown> }): Promise<Record<string, unknown>> {
  const state = await localState(dir)
  const result = await aiws(ctx, 'ext.build', {
    workspace_id: ws, files: await sourceErrors(async () => packBuildFiles(await localFiles(dir), sourceUploader(ctx))),
    ...(opts.folderId ? { folder_id: opts.folderId } : {}),
    ...(opts.idSeed ? { id_seed: opts.idSeed } : {}),
    ...(state && state.workspace_id === ws ? { expect: { def_rev: state.def_rev, dir_rev: state.dir_rev } } : {}),
    ...(opts.force ? { force: true } : {}), ...(opts.dryRun ? { dry_run: true } : {}), ...(opts.migration ? { migration: opts.migration } : {}),
  })
  if (!opts.dryRun && typeof result.def_entity_id === 'string' && typeof result.def_rev === 'number') {
    await getHost().writeTextFile(getHost().path.join(dir, LOCAL_STATE), `${JSON.stringify({ workspace_id: ws, def_entity_id: result.def_entity_id, def_rev: result.def_rev, dir_rev: result.dir_rev ?? 0, ident: result.ident, at: new Date().toISOString() }, null, 2)}\n`)
  }
  return result
}

const buildCommand: CommandDefinition = {
  verb: 'build',
  summary: 'Build a control from its source folder (local, or in the Zone; component.json + files) into a Workspace; instances update, a failure commits nothing',
  description: 'The folder is a local folder (when it exists here; its files are sent inline, and past 4 MiB per build the largest are uploaded to your exports bucket and sent by reference) or a Zone path (e.g. /home/alice/AI Workspace/Demo/controls/kpi-card; --zone-path forces it); sub-folders are part of the source (file names are relative paths). The base of the last build or pull is kept in its .aiws-build.json; building over a newer Workspace version is refused (pull first, or --force). --watch rebuilds on every change until interrupted, where the Zone reports changes of files; elsewhere it is refused with UNSUPPORTED and builds nothing: run the command again after each change. A build that narrows what instances rely on (a binding renamed, a slot moved, an event dropped) takes --migration, a JSON file { "<author_did>#<name>": Migration } (as ext-upgrade).',
  positionals: [{ name: 'dir', description: 'Local folder, or Zone path of the control source folder', required: true }],
  options: [
    WORKSPACE_OPTION,
    { name: 'id-seed', property: 'id_seed', description: 'Stable identifier seed for reproducible package builds', type: 'string' },
    { name: 'folder', property: 'folder_id', description: 'Data folder for the definition (default: data/extensions)', type: 'string' },
    { name: 'watch', property: 'watch', description: 'Rebuild whenever the folder changes', type: 'boolean' },
    { name: 'dry-run', property: 'dry_run', description: 'Check only: diagnostics, nothing committed', type: 'boolean' },
    { name: 'force', property: 'force', description: 'Build over whatever the Workspace holds now', type: 'boolean' },
    { name: 'zone-path', property: 'zone_path', description: 'Treat the folder as a Zone path even if a local folder has that name', type: 'boolean' },
    { name: 'migration', property: 'migration', description: 'JSON file { "<author_did>#<name>": Migration } rewriting the instances of a build that narrows the contract', type: 'string' },
  ],
  inputSchema: workspaceInput({ dir: { type: 'string', minLength: 1 }, folder_id: { type: 'string' }, id_seed: { type: 'string', minLength: 1 }, watch: { type: 'boolean' }, dry_run: { type: 'boolean' }, force: { type: 'boolean' }, zone_path: { type: 'boolean' }, migration: { type: 'string' } }, ['dir']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'write' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws build "/home/alice/AI Workspace/Demo/controls/kpi-card" --workspace ws_abc', 'buckyos aiws build "/home/alice/AI Workspace/Demo/controls/kpi-card" --workspace ws_abc --watch'],
  handler: async (ctx, input) => {
    const ws = requiredInputString(input, 'workspace_id')
    const dir = requiredInputString(input, 'dir')
    const migration = inputString(input, 'migration')
    const opts = { folderId: inputString(input, 'folder_id'), idSeed: inputString(input, 'id_seed'), force: input.force === true, dryRun: input.dry_run === true, upload: sourceUploader(ctx), ...(migration ? { migration: await migrationFile(ctx, migration) } : {}) }
    if (input.zone_path !== true && await isLocalDir(getHost().path.resolve(ctx.cwd, dir))) {
      const local = getHost().path.resolve(ctx.cwd, dir)
      if (input.watch === true) throw new UsageError('AIWS_USAGE', '--watch follows a Zone folder; rebuild a local folder yourself')
      return buildLocal(ctx, ws, local, opts)
    }
    const nfsp = await openHome(ctx)
    if (input.watch !== true) return sourceErrors(() => buildControl(extRpc(ctx), nfsp, ws, dir, opts))
    let builds = 0
    let failures = 0
    await watchControl(nfsp, dir, async () => {
      try {
        const r = await sourceErrors(() => buildControl(extRpc(ctx), nfsp, ws, dir, opts))
        builds++
        await ctx.io.stderr(`built ${r.ident} v${r.version ?? '?'} (${r.unchanged ? 'unchanged' : r.status})\n`)
      } catch (error) {
        failures++
        const diagnostics = error instanceof ToolError ? (error.details.data as { diagnostics?: unknown[] } | undefined)?.diagnostics : undefined
        await ctx.io.stderr(`build failed: ${error instanceof Error ? error.message : String(error)}\n${diagnostics ? `${JSON.stringify(diagnostics, null, 2)}\n` : ''}`)
      }
    }, { signal: ctx.signal }).catch((error) => {
      if (!(error instanceof NfspError) || error.code !== 'UNSUPPORTED') throw error
      throw new ToolError('UNSUPPORTED', 'this Zone does not report file changes, so --watch cannot rebuild on its own; run the same command without --watch after each change', undefined, false, { data: { builds, failures } })
    })
    return { ok: true, watched: dir, builds, failures }
  },
}

const pullCommand: CommandDefinition = {
  verb: 'pull',
  summary: 'Write a control definition’s Workspace snapshot into a folder — a Zone path (default) or a local one (--local) — as the base of the next build',
  positionals: [{ name: 'def', description: 'Definition (buckyos.block-def) id', required: true }],
  options: [WORKSPACE_OPTION, { name: 'out', property: 'out', description: 'Folder to write (created)', type: 'string', required: true }, { name: 'local', property: 'local', description: 'Write into a local folder instead of the Zone', type: 'boolean' }],
  inputSchema: workspaceInput({ def: { type: 'string', minLength: 1 }, out: { type: 'string', minLength: 1 }, local: { type: 'boolean' } }, ['def', 'out']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'write' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws pull def_abc --workspace ws_abc --out "/home/alice/AI Workspace/Demo/controls/kpi-card"'],
  handler: async (ctx, input) => {
    if (input.local === true) {
      const ws = requiredInputString(input, 'workspace_id')
      const host = getHost()
      const out = host.path.resolve(ctx.cwd, requiredInputString(input, 'out'))
      const r = await aiws(ctx, 'ext.export', { workspace_id: ws, entity_ids: [requiredInputString(input, 'def')], purpose: 'pull' })
      const control = expectObject((r.controls as unknown[])[0], 'ext.export.controls[0]')
      await host.mkdir(out, { recursive: true })
      const fetchAsset = assetFetcher(ctx)
      const files: string[] = []
      for (const f of control.files as { name: string; obj_id?: string; text?: string }[]) {
        const target = host.path.join(out, ...f.name.split('/'))
        await host.mkdir(host.path.dirname(target), { recursive: true })
        if (f.text !== undefined) await host.writeTextFile(target, f.text)
        else await host.writeFile(target, await fetchAsset(ws, String(f.obj_id)))
        files.push(f.name)
      }
      await host.writeTextFile(host.path.join(out, LOCAL_STATE), `${JSON.stringify({ workspace_id: ws, def_entity_id: control.entity_id, def_rev: control.def_rev, dir_rev: control.dir_rev, ident: control.ident, at: new Date().toISOString() }, null, 2)}\n`)
      return { ok: true, out, files }
    }
    const nfsp = await openHome(ctx)
    const r = await pullControl(extRpc(ctx), nfsp, requiredInputString(input, 'workspace_id'), requiredInputString(input, 'def'), requiredInputString(input, 'out'), assetFetcher(ctx))
    return { ok: true, out: requiredInputString(input, 'out'), ...r }
  },
}

/** Run a verb of the pikg module (init / build / pack) with this command's context. */
async function pikgVerb(ctx: CommandContext, verb: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const command = createPikgModule().commands.find((c) => c.verb === verb)
  if (!command) throw new ToolError('INTERNAL', `pikg ${verb} is missing`)
  return expectObject(await command.handler(ctx, input), `pikg ${verb}`)
}

/** Bind a local `.pikg` into the `user/aiworkspace/<owner>/exports` bucket of the library's owner (`ext.list_library`:
 * you; an Agent's owner, whose library it uses and whose buckets its session writes) — the data plane PUT, ≤ 32 MiB:
 * what `ext.install { pikg: { bucket_id, key } }` takes (and consumes once installed). */
async function uploadPackage(ctx: CommandContext, path: string): Promise<{ bucket_id: string; key: string }> {
  const bucket_id = `user/aiworkspace/${String((await aiws(ctx, 'ext.list_library', {})).owner)}/exports`
  const key = `aiws/${Date.now()}-${getHost().path.basename(path)}`
  const bytes = await getHost().readFile(path)
  if (bytes.byteLength > 32 * 1024 * 1024) throw new UsageError('FILE_TOO_LARGE', 'a control package installed from the CLI is limited to 32 MiB')
  const url = `${gatewayOrigin(ctx.connection.endpoint)}/bucket/v1/${bucket_id}/${key.split('/').map(encodeURIComponent).join('/')}`
  const response = await fetch(url, { method: 'PUT', headers: { Authorization: `Bearer ${await sessionToken(ctx)}` }, body: new Blob([bytes as Uint8Array<ArrayBuffer>]), signal: ctx.signal })
  if (!response.ok) throw new ToolError('AIWS_UPLOAD_FAILED', `upload of ${path}: HTTP ${response.status} ${await response.text().catch(() => '')}`)
  return { bucket_id, key }
}

const PACKAGE_INPUT: Record<string, JsonSchema> = { name: { type: 'string' }, version: { type: 'string' }, owner: { type: 'string' }, pikg: { type: 'boolean' }, install: { type: 'boolean' } }

function packageOptions(nameDefault: string): OptionDefinition[] {
  return [
    { name: 'name', property: 'name', description: `Package name (default: ${nameDefault})`, type: 'string' },
    { name: 'version', property: 'version', description: 'Package version (default 0.1.0)', type: 'string' },
    { name: 'owner', property: 'owner', description: 'Owner DID of the package (default did:bns:<you>)', type: 'string' },
    { name: 'pikg', property: 'pikg', description: 'Also pack the bundle as an aiws PIKG (installed with `library install` by an administrator or an administrator’s Agent, or with the system installer)', type: 'boolean' },
    { name: 'install', property: 'install', description: 'Also save it straight into your AI Workspace library (an Agent: its owner\'s); no package file involved', type: 'boolean' },
  ]
}

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

/** Write a bundle (manifest, `controls/<dir>/`, `templates/<id>/`) as `<out>/aiws/`. */
async function writeBundle(out: string, files: Map<string, Uint8Array>): Promise<string> {
  const host = getHost()
  const root = host.path.join(out, 'aiws')
  // a previous export's controls must not linger in the bundle
  await host.remove(root, { recursive: true }).catch(() => undefined)
  for (const [path, bytes] of files) {
    const target = host.path.join(root, path)
    await host.mkdir(host.path.dirname(target), { recursive: true })
    await host.writeFile(target, bytes)
  }
  return root
}

/** `--install` / `--pikg` of a bundle written into `<out>/aiws/`. `--install` saves what was exported straight into your
 * library (`ext.install { from }`: a Workspace's own controls and templates, no package install — anyone who may own a
 * Workspace; an Agent: its owner's library). `--pikg` runs pikg init (once) / build / pack in `<out>` (kind aiws-controls):
 * a package file, which an administrator or an administrator's Agent installs (`library install`, or the system installer dialog). */
async function packBundle(ctx: CommandContext, input: Record<string, unknown>, out: string, defaultName: string, result: Record<string, unknown>, from: Record<string, unknown>): Promise<Record<string, unknown>> {
  const host = getHost()
  const name = inputString(input, 'name') ?? defaultName
  const owner = inputString(input, 'owner') ?? `did:bns:${ctx.principal.id}`
  const version = inputString(input, 'version') ?? '0.1.0'
  if (input.install === true) result.install = await aiws(ctx, 'ext.install', { from, package: { name, version } })
  if (input.pikg !== true) return result
  const appJson = host.path.join(out, 'dapp_meta', 'app.json')
  const existing = await host.readTextFile(appJson).then((t) => JSON.parse(t) as Record<string, unknown>).catch(() => null)
  if (!existing) {
    await pikgVerb(ctx, 'init', { project_dir: out, name, owner, kind: 'aiws-controls', source: './aiws', version })
  } else if (inputString(input, 'version') && existing.version !== version) {
    // a re-export at a new version: the same project, the new version (a library refuses other content at an old one)
    await host.writeTextFile(appJson, `${JSON.stringify({ ...existing, version }, null, 2)}\n`)
    const pikgJson = host.path.join(out, 'dapp_meta', 'pikg.json')
    const meta = JSON.parse(await host.readTextFile(pikgJson)) as Record<string, unknown>
    await host.writeTextFile(pikgJson, `${JSON.stringify({ ...meta, pikg_file: `${existing.name}-${version}.pikg` }, null, 2)}\n`)
  }
  await pikgVerb(ctx, 'build', { meta_dir: host.path.join(out, 'dapp_meta') })
  const packed = await pikgVerb(ctx, 'pack', { dist_dir: host.path.join(out, 'dapp_dist') })
  result.pikg = String(packed.pikg_path)
  return result
}

const controlSummary = (controls: Record<string, unknown>[]) => controls.map((c) => ({ ident: c.ident, kind: c.kind, version: c.version, digest: c.digest }))

const extExportCommand: CommandDefinition = {
  verb: 'ext-export',
  summary: 'Export Workspace controls as a bundle in a local folder; optionally save them into your library, or pack them as an aiws PIKG',
  description: 'Writes <out>/aiws/ (aiws-manifest.json + controls/<dir>/). --migrations puts each control\'s migrations from older versions into the manifest. --install also saves the controls straight into your library (ext.install from the Workspace; an Agent: its owner\'s); --pikg runs pikg init/build/pack in <out> (kind aiws-controls): a package file an administrator, or an administrator’s Agent below high risk, installs (`library install`, or the system installer).',
  positionals: [{ name: 'defs', description: 'Definition (or instance) ids, comma-separated', required: true }],
  options: [
    WORKSPACE_OPTION,
    { name: 'out', property: 'out', description: 'Local folder to write into (created)', type: 'string', required: true },
    { name: 'migrations', property: 'migrations', description: 'JSON file { "<author_did>#<name>": [{ from, to?, config?, bindings?, slots?, events? }] }: how instances of older versions move to this one, carried in the manifest (`ext.upgrade` applies them by default)', type: 'string' },
    ...packageOptions('the first control’s'),
  ],
  inputSchema: workspaceInput({ defs: { type: 'string', minLength: 1 }, out: { type: 'string', minLength: 1 }, migrations: { type: 'string' }, ...PACKAGE_INPUT }, ['defs', 'out']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'write' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws ext-export def_abc,def_xyz --workspace ws_abc --out ./kpi-pack --install'],
  handler: async (ctx, input) => {
    const out = getHost().path.resolve(ctx.cwd, requiredInputString(input, 'out'))
    const bundle = await exportBundle(extRpc(ctx), requiredInputString(input, 'workspace_id'), list(input, 'defs'), assetFetcher(ctx))
    const migrations = inputString(input, 'migrations')
    if (migrations) {
      await migrationsFile(ctx, migrations, bundle.manifest.controls as unknown as Record<string, unknown>[])
      bundle.files.set(AIWS_MANIFEST_FILE, new TextEncoder().encode(`${JSON.stringify(bundle.manifest, null, 2)}\n`))
    }
    const result: Record<string, unknown> = { ok: true, bundle: await writeBundle(out, bundle.files), controls: controlSummary(bundle.manifest.controls) }
    return packBundle(ctx, input, out, bundle.manifest.controls[0]?.name.replace(/[._]/g, '-') ?? 'controls', result, { workspace_id: requiredInputString(input, 'workspace_id'), entity_ids: list(input, 'defs') })
  },
}

const extUpgradeCommand: CommandDefinition = {
  verb: 'ext-upgrade',
  summary: 'Upgrade controls a Workspace imported from your library to the version your library holds now (one Commit; instances keep their overrides and content)',
  description: 'Each definition is rebuilt from its package in your library (--pkg, or the package it was imported from), with what it builds on from the same package, dependencies first. A definition built locally since its import is refused (EXT_LOCAL_CHANGES; the error data lists the changed files) unless --force. A version that narrows what instances rely on takes the package’s own migration from the version the Workspace holds (its manifest’s `migrations`), or --migration, a JSON file { "<author_did>#<name>": Migration } keyed by identity (config / bindings { rename, drop, fill }, slots { rename, move }, events { rename, drop }); --dry-run answers what it would write on each instance. Across Zones: `aiws library bundle <pkg_id> --out <file>` in the Zone of the library, then `aiws ext-import --bundle <file> --upgrade` in the Zone of the Workspace.',
  positionals: [{ name: 'defs', description: 'Definition (buckyos.block-def) ids, comma-separated', required: true }],
  options: [
    WORKSPACE_OPTION,
    { name: 'pkg', property: 'pkg_id', description: 'Library package to upgrade from (default: the one each definition was imported from)', type: 'string' },
    { name: 'migration', property: 'migration', description: 'JSON file { "<author_did>#<name>": Migration } rewriting the instances of a narrowing version', type: 'string' },
    { name: 'dry-run', property: 'dry_run', description: 'Check only: the plan per instance, nothing committed', type: 'boolean' },
    { name: 'force', property: 'force', description: 'Upgrade over local changes (they are replaced)', type: 'boolean' },
  ],
  inputSchema: workspaceInput({ defs: { type: 'string', minLength: 1 }, pkg_id: { type: 'string' }, migration: { type: 'string' }, dry_run: { type: 'boolean' }, force: { type: 'boolean' } }, ['defs']),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'write' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws ext-upgrade def_abc --workspace ws_abc --dry-run', 'buckyos aiws ext-upgrade def_abc,def_xyz --workspace ws_abc --migration ./migration.json'],
  handler: async (ctx, input) => {
    const pkg = inputString(input, 'pkg_id')
    const migration = inputString(input, 'migration')
    return aiws(ctx, 'ext.upgrade', {
      workspace_id: requiredInputString(input, 'workspace_id'),
      items: list(input, 'defs').map((def_entity_id) => ({ def_entity_id, ...(pkg ? { pkg_id: pkg } : {}) })),
      ...(migration ? { migration: await migrationFile(ctx, migration) } : {}),
      ...(input.force === true ? { force: true } : {}), ...(input.dry_run === true ? { dry_run: true } : {}),
      ...(ctx.idempotencyKey ? { idempotency_key: ctx.idempotencyKey } : {}),
    })
  },
}

/** What the source of a package file may be when the caller names it (`system` is the product's preinstalled ones). */
const PACKAGE_SOURCES = ['zone_file', 'upload', 'message', 'link', 'cli', 'shelf']

/** A package install or removal refused under rule A (`[install:<reason>] …` in the service's detail), with what to do
 * next: a high-risk package (`password_required`) is the owner's to confirm with their password, so an Agent hands it
 * over instead of retrying. */
async function packageAction(ctx: CommandContext, method: string, params: Record<string, unknown>, handOver: (owner: string) => string): Promise<Record<string, unknown>> {
  try {
    return await aiws(ctx, method, params)
  } catch (error) {
    if (!(error instanceof ToolError)) throw error
    const at = error.message.indexOf('[install:')
    if (at < 0) throw error
    const reason = /^\[install:([a-z_]+)\]/.exec(error.message.slice(at))?.[1]
    const data = (error.details.data ?? {}) as Record<string, unknown>
    const owner = typeof data.owner === 'string' ? data.owner : 'your owner'
    if (reason === 'password_required') {
      const text = error.message.slice(at)
      // nobody signed it, so an Agent counts it as from outside: a package the Agent packed itself it signs first
      const next = text.includes('buckyos pikg sign')
        ? `if you packed it yourself, sign it (\`buckyos pikg sign <file.pikg> --as-agent\`) and install the signed file; if not, do not sign it: ${handOver(owner)}`
        : handOver(owner)
      throw new ToolError('PASSWORD_REQUIRED', `${text} — ${next}`, EXIT_PERMISSION, false, error.details)
    }
    throw new ToolError('PERMISSION_DENIED', error.message.slice(at), EXIT_PERMISSION, false, error.details)
  }
}

const libraryCommand: CommandDefinition = {
  verb: 'library',
  summary: 'Your AI Workspace control library: `list` (each package with its version, origin, security and risk level, who approved it and the Agent that acted, each control with the identities it depends on, `deps`, and the package’s templates with their category), `install <file.pikg>` (an aiws package: a Zone administrator signed in with their private key, or an administrator’s Agent below high risk), `remove <pkg_id>`, `bundle <pkg_id> --out <file.json>` (the controls with their bytes, for `ext-import --bundle` in another Zone)',
  description: 'An Agent has no library of its own: it uses its owner\'s (`owner` in the `list` answer), as the Workspaces it creates are its owner\'s — the owner\'s packages and templates are there for it, and the packages the product preinstalls (origin `system`, e.g. `paper.buckyos.bns.did`) are in every user\'s library. Installing a package file is a Zone administrator\'s: signed in here with their private key (`--identity <user>`), or, with a password, through the system installer (`buckyos app install <file.pikg>` or its dialog) — and a read-write Agent of an administrator installs one into its owner\'s library when the package is not high risk (`approved_by` the owner, `acting_agent` the Agent). Say where the file came from with --source (a message or a link makes an unsigned package with HTML controls high risk; for an Agent, a package nobody in the Zone signed counts as from outside whatever it says, so it signs what it packed with `buckyos pikg sign <file.pikg> --as-agent` first). A high-risk package fails with PASSWORD_REQUIRED and installs nothing: hand it to the owner, who confirms with their password. An Agent removes a package file only when it was recorded below high risk; entries saved from a Workspace are anyone\'s who may change the library. Versions follow the semantic version: the same version with other content and a lower version are refused (LIBRARY_PACKAGE_INVALID with data.version_rejection), a higher one is `upgraded`. A read-only Agent only lists.',
  positionals: [{ name: 'action', description: 'list | install | remove | bundle', required: true }, { name: 'target', description: 'install: local .pikg path; remove, bundle: package id', required: false }],
  options: [
    { name: 'out', property: 'out', description: 'bundle: the JSON file to write', type: 'string' },
    { name: 'idents', property: 'idents', description: 'bundle: only these controls (and what they build on), comma-separated identities', type: 'string' },
    { name: 'source', property: 'source', description: `install: where the file came from (${PACKAGE_SOURCES.join(' | ')}; default cli)`, type: 'string' },
    { name: 'referrer', property: 'referrer', description: 'install: who passed the file on (their DID), with --source message or link', type: 'string' },
  ],
  inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'install', 'remove', 'bundle'] }, target: { type: 'string' }, out: { type: 'string' }, idents: { type: 'string' }, source: { type: 'string', enum: PACKAGE_SOURCES }, referrer: { type: 'string' } }, required: ['action'], additionalProperties: false },
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'write' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws library list', 'buckyos aiws library install ./kpi-pack-0.1.0.pikg', 'buckyos aiws library install ./clock-1.0.0.pikg --source message --referrer did:bns:carol', 'buckyos aiws library remove kpi-pack.alice.bns.did', 'buckyos aiws library bundle kpi-pack.alice.bns.did --out ./kpi-pack.bundle.json'],
  handler: async (ctx, input) => {
    const action = requiredInputString(input, 'action')
    if (action === 'list') return aiws(ctx, 'ext.list_library', {})
    if (action === 'remove') {
      const pkg_id = requiredInputString(input, 'target')
      return packageAction(ctx, 'ext.uninstall', { pkg_id }, (owner) => `nothing was removed. Ask ${owner} to remove ${pkg_id} themselves (AI Workspace › Extensions, or \`buckyos aiws library remove ${pkg_id}\` on their own command line).`)
    }
    if (action === 'bundle') {
      const host = getHost()
      const out = host.path.resolve(ctx.cwd, requiredInputString(input, 'out'))
      const idents = inputString(input, 'idents')
      const r = await aiws(ctx, 'ext.library_bundle', { pkg_id: requiredInputString(input, 'target'), ...(idents ? { idents: list(input, 'idents') } : {}) })
      const controls = (Array.isArray(r.controls) ? r.controls : []) as Record<string, unknown>[]
      await host.writeTextFile(out, `${JSON.stringify({ pkg_id: r.pkg_id, controls }, null, 2)}\n`)
      return { ok: true, out, pkg_id: r.pkg_id, controls: controls.map((c) => ({ ident: c.ident, version: c.version, digest: c.digest, deps: c.deps })) }
    }
    if (action !== 'install') throw new UsageError('AIWS_USAGE', 'library: list, install <file.pikg>, remove <pkg_id> or bundle <pkg_id> --out <file.json>')
    const path = getHost().path.resolve(ctx.cwd, requiredInputString(input, 'target'))
    const kind = inputString(input, 'source')
    const referrer = inputString(input, 'referrer')
    if (referrer && !kind) throw new UsageError('AIWS_USAGE', '--referrer goes with --source (message or link)')
    const source = kind ? { source: { kind, ...(referrer ? { referrer } : {}) } } : {}
    return packageAction(ctx, 'ext.install', { pikg: await uploadPackage(ctx, path), mode: 'dev', ...source },
      (owner) => `nothing was installed; do not retry. Hand the package to ${owner}: put ${getHost().path.basename(path)} where they can open it (their Zone files) and ask them to install it — the system installer asks for their password — or to run \`buckyos app install <file>\` on their own command line.`)
  },
}

interface BundleControl { ident: string; deps?: string[]; provenance?: Record<string, unknown>; files: { name: string; base64: string }[] }

/** Build the controls of a library bundle (`library bundle` in the Zone of the library) into a Workspace of this Zone:
 * their bytes with their `provenance`, what they build on first (README “Import” across Zones). `upgrade` replaces what
 * the Workspace holds of these identities (`migration` per identity, Q30); without it a dependency the Workspace already
 * holds from another source is met by that definition, as `ext.import` does. */
async function relayBundle(ctx: CommandContext, ws: string, controls: BundleControl[], opts: { folderId?: string; upgrade: boolean; migration?: Record<string, unknown> }): Promise<Record<string, unknown>[]> {
  const pending = [...controls]
  const needed = new Set(controls.flatMap((c) => c.deps ?? []))
  const out: Record<string, unknown>[] = []
  while (pending.length > 0) {
    const left = new Set(pending.map((c) => c.ident))
    const c = pending.splice(Math.max(0, pending.findIndex((p) => (p.deps ?? []).every((d) => !left.has(d) || d === p.ident))), 1)[0]
    try {
      const r = await aiws(ctx, 'ext.build', {
        workspace_id: ws, files: await sourceErrors(() => packBuildFiles(c.files.map((f) => ({ name: f.name, bytes: fromBase64(f.base64) })), sourceUploader(ctx))), provenance: c.provenance,
        ...(opts.folderId ? { folder_id: opts.folderId } : {}),
        ...(opts.upgrade ? { upgrade: true } : {}),
        ...(opts.migration?.[c.ident] ? { migration: { [c.ident]: opts.migration[c.ident] } } : {}),
      })
      out.push({ ident: c.ident, def_entity_id: r.def_entity_id, action: r.action ?? r.status, version: r.version })
    } catch (error) {
      if (opts.upgrade || !needed.has(c.ident) || !(error instanceof ToolError) || error.details.sub_code !== 'EXT_IDENT_EXISTS') throw error
      out.push({ ident: c.ident, def_entity_id: (error.details.data as { def_entity_id?: unknown } | undefined)?.def_entity_id, action: 'satisfied' })
    }
  }
  return out
}

const extImportCommand: CommandDefinition = {
  verb: 'ext-import',
  summary: 'Bring controls of your library into a Workspace (one Commit): <pkg_id>#<ident>, comma-separated; what they build on (deps) comes along, dependencies first, and an identity the Workspace already has satisfies it. --bundle builds a library bundle of another Zone instead',
  description: 'Across Zones: `aiws library bundle <pkg_id> --out <file>` in the Zone of the library, then `aiws ext-import --bundle <file> --workspace <ws>` in the Zone of the Workspace: each control is built with its package provenance, dependencies first; a dependency the Workspace already holds is met by that definition. --upgrade (with --bundle) upgrades the identities the Workspace holds from another version, --migration naming a JSON file { "<author_did>#<name>": Migration } for a version that narrows what instances rely on. Upgrades from your library in the same Zone are `aiws ext-upgrade`.',
  positionals: [{ name: 'items', description: '<pkg_id>#<author_did>#<name>[,…] (ext.list_library names them); not with --bundle', required: false }],
  options: [
    WORKSPACE_OPTION,
    { name: 'folder', property: 'folder_id', description: 'Data folder for the definitions (default: data/extensions)', type: 'string' },
    { name: 'bundle', property: 'bundle', description: 'A library bundle file (`aiws library bundle`, any Zone) to build instead of items', type: 'string' },
    { name: 'upgrade', property: 'upgrade', description: 'With --bundle: upgrade identities the Workspace holds from another version', type: 'boolean' },
    { name: 'migration', property: 'migration', description: 'With --upgrade: JSON file { "<author_did>#<name>": Migration }', type: 'string' },
  ],
  inputSchema: workspaceInput({ items: { type: 'string', minLength: 1 }, folder_id: { type: 'string' }, bundle: { type: 'string' }, upgrade: { type: 'boolean' }, migration: { type: 'string' } }),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'write' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: ['buckyos aiws ext-import kpi-pack.alice.bns.did#did:bns:alice#kpi-card --workspace ws_abc', 'buckyos aiws ext-import --bundle ./kpi-pack.bundle.json --workspace ws_abc --upgrade'],
  handler: async (ctx, input) => {
    const ws = requiredInputString(input, 'workspace_id')
    const folder = inputString(input, 'folder_id')
    const bundle = inputString(input, 'bundle')
    const migration = inputString(input, 'migration')
    if (migration && input.upgrade !== true) throw new UsageError('AIWS_USAGE', '--migration goes with --upgrade')
    if (!bundle) {
      if (input.upgrade === true) throw new UsageError('AIWS_USAGE', '--upgrade goes with --bundle (a library bundle of another Zone); upgrade what came from your own library with `aiws ext-upgrade`')
      const items = list(input, 'items').map((item) => {
        const cut = item.indexOf('#')
        if (cut <= 0) throw new UsageError('AIWS_USAGE', `${item}: <pkg_id>#<ident>`)
        return { pkg_id: item.slice(0, cut), ident: item.slice(cut + 1) }
      })
      return aiws(ctx, 'ext.import', { workspace_id: ws, items, ...(folder ? { folder_id: folder } : {}) })
    }
    if (inputString(input, 'items')) throw new UsageError('AIWS_USAGE', 'pass items or --bundle, not both')
    const host = getHost()
    const file = JSON.parse(await host.readTextFile(host.path.resolve(ctx.cwd, bundle))) as { controls?: unknown }
    if (!Array.isArray(file.controls) || file.controls.some((c) => !c || typeof c.ident !== 'string' || !Array.isArray(c.files))) {
      throw new UsageError('AIWS_USAGE', `--bundle ${bundle}: not a library bundle ({ pkg_id, controls: [{ ident, provenance, files }] }, from \`aiws library bundle\`)`)
    }
    const controls = await relayBundle(ctx, ws, file.controls as BundleControl[], { folderId: folder, upgrade: input.upgrade === true, ...(migration ? { migration: await migrationFile(ctx, migration) } : {}) })
    return { ok: true, controls }
  },
}

/** `template create --param k=v[,k=v…]`, typed by the template's `params` (string | number | boolean); a comma not
 * followed by `<name>=` belongs to the value. */
function createParams(text: string, declared: Record<string, { type?: string }>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {}
  for (const pair of text.split(/,(?=\s*[^\s,=]+=)/).map((s) => s.trim()).filter(Boolean)) {
    const cut = pair.indexOf('=')
    const name = cut > 0 ? pair.slice(0, cut) : ''
    if (!Object.hasOwn(declared, name)) throw new UsageError('AIWS_USAGE', `--param ${pair}: the template's params are ${Object.keys(declared).join(', ') || '(none)'}`)
    out[name] = typedValue(declared[name].type, pair.slice(cut + 1), `--param ${pair}`)
  }
  return out
}

/** `template export --param name:type[:default][,…]`: the params a new Workspace is created with. */
function exportParams(text: string): Record<string, { type: string; default?: string | number | boolean }> {
  const out: Record<string, { type: string; default?: string | number | boolean }> = {}
  for (const item of text.split(',').map((s) => s.trim()).filter(Boolean)) {
    const [name, type, ...rest] = item.split(':')
    if (!name || !['string', 'number', 'boolean'].includes(type)) throw new UsageError('AIWS_USAGE', `--param ${item}: <name>:<string | number | boolean>[:<default>]`)
    out[name] = { type, ...(rest.length > 0 ? { default: typedValue(type, rest.join(':'), `--param ${item}`) } : {}) }
  }
  return out
}

function typedValue(type: string | undefined, raw: string, label: string): string | number | boolean {
  if (type === 'number') {
    const n = Number(raw)
    if (!raw.trim() || !Number.isFinite(n)) throw new UsageError('AIWS_USAGE', `${label}: a number`)
    return n
  }
  if (type === 'boolean') {
    if (raw !== 'true' && raw !== 'false') throw new UsageError('AIWS_USAGE', `${label}: true or false`)
    return raw === 'true'
  }
  return raw
}

/** `template export`: the template snapshot (`ext.export_template`) and the controls it needs (`ext.export`, package)
 * as one bundle in `<out>/aiws/`, then packed / installed as `ext-export` does. */
async function exportTemplate(ctx: CommandContext, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const ws = requiredInputString(input, 'workspace_id')
  const id = requiredInputString(input, 'id')
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) throw new UsageError('AIWS_USAGE', `--id ${id}: [a-z0-9][a-z0-9-]{0,63}`)
  const description = inputString(input, 'description')
  const param = inputString(input, 'param')
  const category = inputString(input, 'category')
  if (category && !TEMPLATE_CATEGORIES.includes(category)) throw new UsageError('AIWS_USAGE', `--category ${category}: ${TEMPLATE_CATEGORIES.join(' | ')}`)
  const metaText = inputString(input, 'meta')
  const meta = metaText ? await jsonArgument(ctx, 'meta', metaText) : undefined
  if (meta !== undefined && (!meta || typeof meta !== 'object' || Array.isArray(meta) || JSON.stringify(meta).length > 4096)) {
    throw new UsageError('AIWS_USAGE', '--meta: a JSON object of at most 4096 bytes (inline or a file)')
  }
  // a scene template (manifest 7): the data declaration { schema, wizard?, bindings? } and the caller's own schema documents
  const sceneText = inputString(input, 'scene')
  const scene = sceneText ? await jsonArgument(ctx, 'scene', sceneText) : undefined
  if (scene !== undefined && (!scene || typeof scene !== 'object' || Array.isArray(scene) || typeof (scene as Record<string, unknown>).schema !== 'string')) {
    throw new UsageError('AIWS_USAGE', '--scene: a JSON object { schema: <URL>, schema_obj_id?, wizard?, bindings? } (inline or a file)')
  }
  const schemaDocs = inputString(input, 'schema_docs') ? await Promise.all(list(input, 'schema_docs').map((f) => jsonArgument(ctx, 'schema-docs', f))) : undefined
  if (schemaDocs && !scene) throw new UsageError('AIWS_USAGE', '--schema-docs go with --scene')
  const template = {
    id, title: requiredInputString(input, 'title'), ...(description ? { description } : {}), ...(param ? { params: exportParams(param) } : {}),
    ...(inputString(input, 'reset') ? { reset: { tables: list(input, 'reset') } } : {}), ...(meta ? { meta } : {}), category: category ?? 'workspace',
    ...(scene ? { data: scene } : {}), ...(schemaDocs ? { schemas: schemaDocs } : {}),
  }
  const out = getHost().path.resolve(ctx.cwd, requiredInputString(input, 'out'))
  const spec = { surfaces: list(input, 'surfaces'), ...(inputString(input, 'data') ? { data: list(input, 'data') } : {}), template }
  const r = await aiws(ctx, 'ext.export_template', { workspace_id: ws, ...spec })
  const item = expectObject(r.template, 'ext.export_template.template')
  const defs = (Array.isArray(r.controls) ? r.controls : []).map((c) => typeof c === 'string' ? c : String(expectObject(c, 'ext.export_template.controls[]').entity_id))
  const files = new Map<string, Uint8Array>()
  let manifest: Record<string, unknown> = { manifest_version: AIWS_MANIFEST_VERSION, purpose: 'aiws', host_api: {}, controls: [] }
  if (defs.length > 0) {
    const bundle = await exportBundle(extRpc(ctx), ws, defs, assetFetcher(ctx))
    for (const [path, bytes] of bundle.files) files.set(path, bytes)
    manifest = bundle.manifest
  }
  const dir = templateDir(id)
  for (const f of (Array.isArray(r.files) ? r.files : []) as { path: string; base64: string }[]) {
    const path = f.path.startsWith(dir) ? f.path : `${dir}${f.path}`
    if (!isSourcePath(path)) throw new ToolError('INVALID_SERVICE_RESPONSE', `ext.export_template: ${f.path} is not a file of the template`)
    files.set(path, fromBase64(f.base64))
  }
  manifest = { ...manifest, manifest_version: AIWS_MANIFEST_VERSION, workspace_templates: [item] }
  files.set(AIWS_MANIFEST_FILE, new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`))
  const result: Record<string, unknown> = {
    ok: true, bundle: await writeBundle(out, files), template: { id: item.id, title: item.title, category: item.category, digest: item.digest, requires: item.requires, ...(item.data ? { data: item.data } : {}) },
    controls: controlSummary(manifest.controls as Record<string, unknown>[]),
  }
  return packBundle(ctx, input, out, id, result, { workspace_id: ws, templates: [spec] })
}

const templateCommand: CommandDefinition = {
  verb: 'template',
  summary: 'Workspace templates include `migrate <pkg_id>#<template_id>` for previewing and applying updates, `list` (the templates of your library; --schema filters scene templates by the schema of their data), `schema <pkg_id>#<template_id>` (what a scene template\'s data is: its schema with every $ref expanded, the wizard\'s steps, the bindings), `create <pkg_id>#<template_id>` (a new Workspace from one: answers its workspace_id; --data hands a scene template its data; with --workspace --parent its canvases in a Workspace you have), `export` (Surfaces of a Workspace as a template bundle with the controls it needs; --install saves it into your library, --pikg packs it)',
  description: 'migrate with --workspace previews the package migration. Apply the reviewed plan with the same --expect-digest, --expect-epoch and --expect-head-seq returned by the preview. create: --title names the new Workspace; --param k=v[,k=v…] sets the template’s params (typed as the template declares them; `template list` shows them; a comma not followed by `<name>=` stays in the value). Installing a template never creates a Workspace; each create makes an independent one. create --workspace <ws> --parent <path or id> puts the template’s canvases with their Blocks, content and the controls they need into that Workspace under the parent (/surfaces or a canvas folder) in one Commit, --title naming the first canvas: ids are remapped from --seed (default: --idempotency-key, else a new one), so the same seed again makes nothing and answers what that first time made, by the version it was made from (`created: false`). It answers root_id (the first canvas), roots, ids (the template’s entity ids → the new ones: find a Block the template names, e.g. `ids.lead`), created, version (of the package it was made from), trusted_html (false: the HTML controls it brought run only once a manager trusts them — the package’s risk level is not low and you do not manage them), path and, when the Workspace has a public origin, url (the canvas’s page). A template’s category decides the form: workspace → a new Workspace only, canvas and paper → --workspace only. A scene template (list shows `data: { schema, title }`) is made from data: `template schema <ref>` prints the JSON Schema of that data (every $ref expanded) with the wizard’s steps and the bindings; `template create <ref> --data <file|->` hands the whole JSON over — checked here first (every missing or invalid item by its JSON Pointer, non-zero exit, nothing created), then by the service, which puts it into the new Workspace mechanically (people into a group, rows into tables, {{data:/pointer}} placeholders) and keeps it as `template_data`; no wish runs. list --schema <URL> keeps the templates whose data is that schema (`…/conference/v*` matches every version). export: --workspace, --surfaces s1,s2, --id and --title are required; --category (default workspace), --meta, --data e1,e2 carries data entities along, --param name:type[:default][,…] (type string | number | boolean) declares what a creator fills into {{params.<name>}}, --reset t1,t2 names tables a new Workspace starts without rows, --scene <JSON|file> makes it a scene template ({ schema, wizard?, bindings? }; the schema documents it uses come along, --schema-docs f1,f2 adds your own). It writes <out>/aiws/ (aiws-manifest.json at manifest_version 7 with the template in workspace_templates, controls/<dir>/ of the controls it needs, templates/<id>/); --install saves it straight into your library and --pikg packs it, as `ext-export` does.',
  positionals: [{ name: 'action', description: 'list | schema | create | migrate | export', required: true }, { name: 'target', description: 'schema, create, migrate: <pkg_id>#<template_id>', required: false }],
  options: [
    { name: 'workspace', property: 'workspace_id', description: 'create: the Workspace to put the canvases in (default: a new one); export: Workspace id (ws_…)', type: 'string' },
    { name: 'expect-digest', property: 'expect_digest', description: 'Package digest from the migration preview', type: 'string' },
    { name: 'expect-epoch', property: 'expect_epoch', description: 'Workspace epoch from the migration preview', type: 'string' },
    { name: 'expect-head-seq', property: 'expect_head_seq', description: 'Workspace revision from the migration preview', type: 'integer' },
    { name: 'parent', property: 'parent', description: 'create with --workspace: where the canvases go, /surfaces or a canvas folder (path or id)', type: 'string' },
    { name: 'seed', property: 'seed', description: 'create with --workspace: the seed of the new ids (default: --idempotency-key, else a new one); the same seed again makes nothing', type: 'string' },
    { name: 'surfaces', property: 'surfaces', description: 'export: Surface ids, comma-separated', type: 'string' },
    { name: 'id', property: 'id', description: 'export: template id ([a-z0-9][a-z0-9-]{0,63})', type: 'string' },
    { name: 'title', property: 'title', description: 'create: title of the new Workspace (with --workspace: of the first canvas); export: title of the template', type: 'string' },
    { name: 'description', property: 'description', description: 'export: what the template is for', type: 'string' },
    { name: 'data', property: 'data', description: 'create: a scene template\'s data, a JSON file or - (stdin); export: data entity ids to carry along, comma-separated', type: 'string' },
    { name: 'schema', property: 'schema', description: 'list: only scene templates whose data is this schema (a URL; …/v* matches every version)', type: 'string' },
    { name: 'scene', property: 'scene', description: 'export: make it a scene template, { schema, wizard?, bindings? } as JSON inline or a file', type: 'string' },
    { name: 'schema-docs', property: 'schema_docs', description: 'export with --scene: your own schema documents (JSON files), comma-separated', type: 'string' },
    { name: 'param', property: 'param', description: 'create: k=v[,k=v…]; export: name:type[:default][,…]', type: 'string' },
    { name: 'reset', property: 'reset', description: 'export: tables a new Workspace starts without rows, comma-separated', type: 'string' },
    { name: 'category', property: 'category', description: 'export: workspace (default: a new Workspace, with its permission design) | canvas (added into a Workspace) | paper (a Topic\'s reading paper, a canvas)', type: 'string', enum: [...TEMPLATE_CATEGORIES] },
    { name: 'meta', property: 'meta', description: 'export: the template\'s meta, a JSON object (≤ 4 KiB) inline or a file path; the service never reads it', type: 'string' },
    { name: 'out', property: 'out', description: 'export: local folder to write into (created)', type: 'string' },
    ...packageOptions('the template id'),
  ],
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'schema', 'create', 'migrate', 'export'] }, target: { type: 'string' }, schema: { type: 'string' }, scene: { type: 'string' }, schema_docs: { type: 'string' }, workspace_id: { type: 'string' }, parent: { type: 'string' }, seed: { type: 'string' }, surfaces: { type: 'string' }, id: { type: 'string' },
      title: { type: 'string' }, description: { type: 'string' }, data: { type: 'string' }, param: { type: 'string' }, reset: { type: 'string' }, category: { type: 'string', enum: [...TEMPLATE_CATEGORIES] }, meta: { type: 'string' },
      expect_digest: { type: 'string', minLength: 1 }, expect_epoch: { type: 'string', minLength: 1 }, expect_head_seq: { type: 'integer', minimum: 0 },
      out: { type: 'string' }, ...PACKAGE_INPUT,
    },
    required: ['action'],
    additionalProperties: false,
  },
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: 'fixed', level: 'write' },
  asyncMode: 'sync',
  requiresSession: true,
  examples: [
    'buckyos aiws template list',
    'buckyos aiws template migrate conference.alice.bns.did#conference --workspace ws_abc',
    'buckyos aiws template create team-pack.alice.bns.did#team-board --title "Ops board" --param team_name=Ops',
    'buckyos aiws template list --schema "https://ndn.buckyos.org/schemas/conference/v*"',
    'buckyos aiws template schema conference.alice.bns.did#conference',
    'buckyos aiws template create conference.alice.bns.did#conference --title "Design conference" --data conference.json',
    'buckyos aiws template create paper.alice.bns.did#morning --workspace ws_abc --parent "/surfaces/AI 芯片/2026-11" --seed ai-chips-20261130-am --title "11 月 30 日早报" --param "topic=AI 芯片,date=2026-11-30"',
    'buckyos aiws template export --workspace ws_abc --surfaces sf_board --id team-board --title "Team task board" --param team_name:string:Team --reset tasks --out ./team-pack --install',
    'buckyos aiws template export --workspace ws_abc --surfaces sf_issue --id weekly --title "Weekly issue" --category canvas --meta \'{"kind":"reading"}\' --out ./weekly-pack --pikg',
  ],
  handler: async (ctx, input) => {
    const action = requiredInputString(input, 'action')
    if (action === 'list') {
      const library = await aiws(ctx, 'ext.list_library', {})
      const packages = (Array.isArray(library.packages) ? library.packages : []) as { pkg_id: string; version?: string; templates?: Record<string, unknown>[] }[]
      const schema = inputString(input, 'schema')
      const rows: Record<string, unknown>[] = packages.flatMap((p) => (p.templates ?? []).map((t) => ({ ref: `${p.pkg_id}#${t.id}`, pkg_id: p.pkg_id, version: p.version, ...t })))
      // the filter is the client's (README “Workspace templates”: the list carries data.schema)
      return { ok: true, templates: schema ? rows.filter((t) => schemaMatches(schema, (t.data as { schema?: string } | null | undefined)?.schema)) : rows }
    }
    if (action === 'export') return exportTemplate(ctx, input)
    if (!['create', 'schema', 'migrate'].includes(action)) throw new UsageError('AIWS_USAGE', 'template: list, migrate <pkg_id>#<template_id>, schema <pkg_id>#<template_id>, create <pkg_id>#<template_id> or export --workspace <ws> --surfaces <ids> --id <id> --title <title> --out <dir>')
    const target = requiredInputString(input, 'target')
    const cut = target.indexOf('#')
    if (cut <= 0 || cut === target.length - 1) throw new UsageError('AIWS_USAGE', `${target}: <pkg_id>#<template_id>`)
    const [pkg_id, template_id] = [target.slice(0, cut), target.slice(cut + 1)]
    if (action === 'migrate') {
      const workspace_id = requiredInputString(input, 'workspace_id')
      const expect_digest = inputString(input, 'expect_digest')
      const expect_epoch = inputString(input, 'expect_epoch')
      const expect_head_seq = input.expect_head_seq
      const preview = expect_digest === undefined && expect_epoch === undefined && expect_head_seq === undefined
      if (!preview && (!expect_digest || !expect_epoch || typeof expect_head_seq !== 'number' || !Number.isSafeInteger(expect_head_seq) || expect_head_seq < 0)) {
        throw new UsageError('AIWS_USAGE', 'Confirm with --expect-digest, --expect-epoch and --expect-head-seq from one preview')
      }
      return aiws(ctx, 'ext.add_from_template', {
        workspace_id, pkg_id, template_id, parent_id: 'data', migration: true, dry_run: preview,
        ...(preview ? {} : { expect_digest, expect_epoch, expect_head_seq }),
      })
    }
    if (action === 'schema') {
      const r = await aiws(ctx, 'ext.template_schema', { pkg_id, template_id })
      const schema = r.schema as Record<string, unknown> | undefined
      const data = r.data as Record<string, unknown> | null
      if (!data || !schema) return { ok: true, ref: target, version: r.version, params: r.params, data: null }
      const { documents: _documents, ...shown } = schema
      return { ok: true, ref: target, version: r.version, params: r.params, schema: shown, wizard: data.wizard ?? null, bindings: data.bindings ?? [] }
    }
    // a scene template's data: the whole JSON, checked here against the template's own documents before it is sent
    const dataArg = inputString(input, 'data')
    let sceneData: unknown
    if (dataArg !== undefined) {
      const text = dataArg === '-' ? await getHost().readStdin() : await getHost().readTextFile(getHost().path.resolve(ctx.cwd, dataArg))
      try { sceneData = JSON.parse(text) } catch (error) { throw new UsageError('AIWS_USAGE', `--data ${dataArg}: ${error instanceof Error ? error.message : String(error)}`) }
      if (inputString(input, 'workspace_id')) throw new UsageError('AIWS_USAGE', '--data goes with a new Workspace (a scene template is a workspace template)')
      const r = await aiws(ctx, 'ext.template_schema', { pkg_id, template_id })
      const schema = r.schema as { url: string; documents: Record<string, Record<string, unknown>> } | undefined
      if (!r.data || !schema) throw new UsageError('AIWS_USAGE', `${target} takes no data (it is not a scene template)`)
      const problems = new SceneValidator(schema.documents).problems(schema.url, sceneData)
      if (problems.length > 0) {
        throw new ToolError('TEMPLATE_DATA_INVALID', `the data does not fit ${schema.url}: ${formatSceneProblems(problems)}`, undefined, false, { problems, schema: schema.url })
      }
    }
    const param = inputString(input, 'param')
    let params: Record<string, string | number | boolean> | undefined
    if (param) {
      const library = await aiws(ctx, 'ext.list_library', {})
      const packages = (Array.isArray(library.packages) ? library.packages : []) as { pkg_id: string; templates?: { id: string; params?: Record<string, { type?: string }> }[] }[]
      const found = packages.find((p) => p.pkg_id === pkg_id)?.templates?.find((t) => t.id === template_id)
      if (!found) throw new UsageError('AIWS_USAGE', `${target} is not a template of your library (aiws template list)`)
      params = createParams(param, found.params ?? {})
    }
    const title = inputString(input, 'title')
    const ws = inputString(input, 'workspace_id')
    if (!ws) {
      if (inputString(input, 'parent') || inputString(input, 'seed')) throw new UsageError('AIWS_USAGE', '--parent and --seed go with --workspace')
      return aiws(ctx, 'ext.create_from_template', { pkg_id, template_id, ...(title ? { title } : {}), ...(params ? { params } : {}), ...(sceneData !== undefined ? { data: sceneData } : {}) })
    }
    const parent = inputString(input, 'parent')
    if (!parent) throw new UsageError('AIWS_USAGE', 'template create --workspace: pass --parent <path or id> (/surfaces or a canvas folder)')
    const made = await aiws(ctx, 'ext.add_from_template', {
      workspace_id: ws, pkg_id, template_id, parent_id: await entityIdOf(ctx, ws, parent), id_seed: inputString(input, 'seed') ?? ctx.idempotencyKey ?? crypto.randomUUID(),
      ...(title ? { title } : {}), ...(params ? { params } : {}),
    })
    const root = await aiws(ctx, 'doc.read', { workspace_id: ws, entity_id: String(made.root_id), as: 'meta' })
    const info = await aiws(ctx, 'ws.get_info', { workspace_id: ws })
    const url = aiwsPageUrl(info.public_base as string | null, String(info.title ?? ''), { id: String(made.root_id), title: String(root.title ?? '') })
    return { ...made, path: root.path, ...(url ? { url } : {}) }
  },
}

const selectNameCommand: CommandDefinition = {
  verb: 'select-name', summary: 'Choose the workspace that keeps a conflicting personal name',
  positionals: [{ name: 'name', description: 'Conflicting workspace name', required: true }],
  options: [WORKSPACE_OPTION], inputSchema: workspaceInput({ name: { type: 'string', minLength: 1 } }, ['name']),
  outputSchema: OBJECT_OUTPUT, resultSchemaVersion: 1, access: WRITE_ACCESS, asyncMode: 'sync', requiresSession: true,
  examples: ['buckyos aiws select-name schedule --workspace ws_2611a123'],
  handler: (ctx, input) => aiws(ctx, 'ws.select_name', input),
}

export function createAiwsModule(): CommandModule {
  return {
    name: 'aiws',
    summary: 'AI Workspace: find a workspace by name or make it (ws-ensure), find and read a workspace by path (ls, find, grep, stat, cat, resolve, read) and the notes left on its canvases (notes), its permissions (acl, acl-edit), query its tables in SQL (sql), write tables, rich text and common properties (table, text, mv, rename, set-prop), make and delete folders, canvases and Blocks (new, add, rm), resolve conflicting workspace names (select-name), Block-controls (catalogue, import, export), extension controls (build, pull, export, library, import, upgrade), Workspace templates (list, create — a new Workspace or canvases in one you have —, export), execute wish runs as their executor (claim, heartbeat, report) or roll one back, and manage the commands and releases of background macros (macro)',
    commands: [infoCommand, wsEnsureCommand, selectNameCommand, lsCommand, findCommand, grepCommand, notesCommand, statCommand, aclCommand, aclEditCommand, catCommand, resolveCommand, readCommand, dirCommand, sqlCommand, tableCommand, textCommand, newCommand, addCommand, rmCommand, mvCommand, renameCommand, setPropCommand, placeCommand, controlsCommand, importCommand, exportCommand, buildCommand, pullCommand, extExportCommand, libraryCommand, extImportCommand, extUpgradeCommand, templateCommand, runGetCommand, runClaimCommand, runHeartbeatCommand, runFilesCommand, runToolCommand, runExecCommand, runProgramCommand, runReportCommand, runRollbackCommand, runStartCommand, macroCommand],
  }
}
