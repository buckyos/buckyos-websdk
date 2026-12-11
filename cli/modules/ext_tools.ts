import type { CommandDefinition, CommandModule, JsonSchema } from '../core/command.ts'
import { readEnvironment } from '../core/config.ts'
import type { CommandContext } from '../core/context.ts'
import { EXIT_TIMEOUT, ToolError, UsageError } from '../core/errors.ts'
import { readCurrentDeviceIdentity } from '../core/identity.ts'
import { getHost, isHostError } from '../runtime/host.ts'
import { installRefusal, stageLocalPikg } from './app.ts'

const OBJECT_OUTPUT: JsonSchema = { type: 'object', additionalProperties: true }
const ID = { type: 'string' as const, minLength: 1 }

async function call<T = Record<string, unknown>>(
  ctx: CommandContext,
  method: string,
  params: Record<string, unknown>,
  timeoutMs = Math.max(1, (ctx.deadline ?? Date.now() + 60000) - Date.now()),
): Promise<T> {
  try {
    return await ctx.clients.call<T>('control-panel', method, params, { traceId: ctx.traceId, signal: ctx.signal, timeoutMs })
  } catch (error) {
    throw installRefusal(error instanceof Error ? error.message : String(error)) ?? error
  }
}

export interface ExtToolsModuleDependencies {
  /** How `ensure` waits between two looks. */
  sleep?: (milliseconds: number, signal: AbortSignal) => Promise<void>
  now?: () => number
  /** An environment variable as the tool's policy lets it be read. */
  env?: (name: string) => string | undefined
  /** This node's name (`etc/node_identity.json`); `undefined`: not known here. */
  nodeIdentityName?: () => Promise<string | undefined>
}

function requestOf(input: Record<string, unknown>, enabled: boolean): Record<string, unknown> {
  const id = typeof input.id === 'string' ? input.id : ''
  if (!id) throw new UsageError('MISSING_ARGUMENT', 'a package id is required')
  if (input.rollback === true && typeof input.version === 'string') {
    throw new UsageError('INVALID_ARGUMENT', '--rollback goes to the previous version; it takes no --version')
  }
  return {
    id,
    enabled,
    ...(typeof input.version === 'string' ? { version: input.version } : {}),
    ...(typeof input.app_id === 'string' ? { app_id: input.app_id } : {}),
    ...(input.rollback === true ? { rollback: true } : {}),
    ...(input.replace === true ? { replace: true } : {}),
  }
}

function read(verb: string, summary: string, method: string): CommandDefinition {
  return {
    verb, summary,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    outputSchema: OBJECT_OUTPUT, resultSchemaVersion: 1, access: { mode: 'fixed', level: 'read' },
    asyncMode: 'sync', requiresSession: true,
    handler: (ctx) => call(ctx, method, {}),
  }
}

function desired(verb: string, summary: string, enabled: boolean): CommandDefinition {
  const properties: Record<string, JsonSchema> = {
    id: ID,
    ...(enabled
      ? {
        version: { type: 'string', minLength: 1 },
        app_id: { type: 'string', minLength: 1 },
        rollback: { type: 'boolean' },
        replace: { type: 'boolean' },
      }
      : {}),
    dry_run: { type: 'boolean' },
  }
  return {
    verb, summary,
    positionals: [{ name: 'id', description: 'Package id, e.g. ext-core' }],
    options: [
      ...(enabled
        ? [
          { name: 'version', description: 'A version in the Repo or the seed; the newest of the package\'s publisher without it. Lower than the enabled one only with --rollback', type: 'string' as const },
          { name: 'app-id', property: 'app_id', description: 'Whose package of that id (its AppId); needed when more than one publisher has one', type: 'string' as const },
          { name: 'rollback', description: 'Go back to the version the enabled one replaced: the only way to a lower version', type: 'boolean' as const },
          { name: 'replace', description: 'Let another publisher\'s package take the place of the enabled one of the same id', type: 'boolean' as const },
        ]
        : []),
      { name: 'dry-run', property: 'dry_run', description: 'Only show what would change', type: 'boolean' as const },
    ],
    inputSchema: { type: 'object', properties, required: ['id'], additionalProperties: false },
    outputSchema: OBJECT_OUTPUT, resultSchemaVersion: 1, access: { mode: 'fixed', level: 'write' },
    asyncMode: 'sync', requiresSession: true,
    handler: (ctx, input) => call(ctx, input.dry_run === true ? 'ext_tools.plan' : 'ext_tools.set_desired', requestOf(input, enabled)),
  }
}

/** An online item is what a package only declares: each node downloads it from its upstream once, when the package is
 * installed, and again whenever someone asks for it, which is what this does. */
function download(): CommandDefinition {
  return {
    verb: 'download',
    summary: 'Ask the nodes to download an online item of a package again: after a failure, or to replace what is there',
    description:
      'Anyone signed in to the Zone may ask. Only an item a package installed on the node declares is downloaded. After downloads that failed several times in a row a node waits before it tries again ' +
      '(1, 2, 4 … minutes, at most 30): a request before then is answered with the last failure and the time it tries again. To ask and wait for the outcome, use `ensure`.',
    positionals: [
      { name: 'id', description: 'Package id, e.g. ext-core' },
      { name: 'item', description: 'Online item id, e.g. chromium (see `online` in ext-tools status)' },
    ],
    options: [{ name: 'node', description: 'Only this node; without it every node that has the item', type: 'string' as const }],
    inputSchema: {
      type: 'object',
      properties: { id: ID, item: ID, node: { type: 'string', minLength: 1 } },
      required: ['id', 'item'],
      additionalProperties: false,
    },
    outputSchema: OBJECT_OUTPUT, resultSchemaVersion: 1, access: { mode: 'fixed', level: 'write' },
    asyncMode: 'sync', requiresSession: true,
    handler: (ctx, input) => {
      for (const name of ['id', 'item']) {
        if (typeof input[name] !== 'string' || !input[name]) throw new UsageError('MISSING_ARGUMENT', `a package id and an online item id are required`)
      }
      return call(ctx, 'ext_tools.download', { id: input.id, item: input.item, ...(typeof input.node === 'string' ? { node: input.node } : {}) })
    },
  }
}

// `ensure`: the rules of `ensure_online_items` in buckyos `src/kernel/buckyos-api/src/ext_tools_install/ensure.rs`, on
// the record `online/<item>.json` (`buckyos.ext_tools.online/1`, `online.rs`). Only a node's reconciler downloads; a
// use asks at most once and waits for the answer to its request. Keep the two in step.

/** How often a waiting use looks at the record again. */
export const ONLINE_POLL_MS = 2_000
/** A request nothing picks up (the node's reconciler is not running) fails after this long. */
export const ONLINE_UNANSWERED_MS = 300_000
/** How often a waiting use says how far the download got. */
export const ONLINE_PROGRESS_MS = 10_000
const ONLINE_DIR = 'online'

type OnlineState = 'missing' | 'downloading' | 'ready' | 'failed'
const ONLINE_STATES: readonly string[] = ['missing', 'downloading', 'ready', 'failed']

/** Where an online item stands: the record's view of it (`ExtToolsOnlineStatus`). */
export interface OnlineStatus {
  state: OnlineState
  size_bytes: number
  downloaded_bytes: number
  error?: string
  updated_at_ms: number
}

type Json = Record<string, unknown>

function object(value: unknown): Json | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Json : undefined
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

function statusOf(value: Json): OnlineStatus | undefined {
  const state = typeof value.state === 'string' && ONLINE_STATES.includes(value.state) ? value.state as OnlineState : undefined
  if (!state) return undefined
  const error = typeof value.error === 'string' && value.error.trim() ? value.error.trim() : undefined
  return {
    state,
    size_bytes: count(value.size_bytes),
    downloaded_bytes: count(value.downloaded_bytes),
    ...(error ? { error } : {}),
    updated_at_ms: count(value.updated_at_ms),
  }
}

/**
 * What a record says of its item (Rust: `ExtToolsOnlineRecord::status`): a download under way, or of another version,
 * is what `next` says; a failed fetch again of the version in place leaves that one ready, with the reason.
 */
export function onlineRecordStatus(record: Json): OnlineStatus | undefined {
  const inPlace = statusOf(record)
  const next = object(record.next)
  const attempt = next ? statusOf(next) : undefined
  if (!next || !attempt) return inPlace
  const same = next.version === record.version &&
    String(next.sha256 ?? '').toLowerCase() === String(record.sha256 ?? '').toLowerCase()
  if (attempt.state === 'downloading' || !same) return attempt
  if (!inPlace) return undefined
  const { error: _kept, ...rest } = inPlace
  return { ...rest, ...(attempt.error ? { error: attempt.error } : {}) }
}

/** What this machine's tools directory says of the item. */
export type LocalOnlineRecord =
  /** No record: the item was never downloaded here. */
  | { kind: 'none' }
  | { kind: 'record'; record: Json; status: OnlineStatus; request_ms: number }
  /** No tools directory here, or one this tool cannot read (a Docker volume inside a VM): the node's report says. */
  | { kind: 'unreadable'; reason: string }

export async function readLocalOnlineRecord(root: string | undefined, item: string): Promise<LocalOnlineRecord> {
  if (!root) return { kind: 'unreadable', reason: 'no tools directory is known on this machine' }
  const host = getHost()
  const path = host.path.join(root, ONLINE_DIR, `${item}.json`)
  let text: string
  try {
    text = await host.readTextFile(path)
  } catch (error) {
    if (isHostError(error, 'NotFound')) {
      return (await isDirectory(root)) ? { kind: 'none' } : { kind: 'unreadable', reason: `no tools directory at ${root}` }
    }
    return { kind: 'unreadable', reason: `${path}: ${error instanceof Error ? error.message : String(error)}` }
  }
  let record: Json | undefined
  try {
    record = object(JSON.parse(text))
  } catch {
    record = undefined
  }
  let status = record ? onlineRecordStatus(record) : undefined
  if (!record || !status) return { kind: 'unreadable', reason: `${path} is not an online item record` }
  // A `ready` record whose directory is gone says nothing (Rust: `online_current`).
  if (status.state === 'ready' && !(await isDirectory(host.path.join(root, ONLINE_DIR, item)))) {
    status = { ...status, state: 'missing', downloaded_bytes: 0 }
  }
  return { kind: 'record', record, status, request_ms: count(record.request_ms) }
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await getHost().stat(path)).isDirectory
  } catch {
    return false
  }
}

const FURTHEST_FROM_READY: readonly OnlineState[] = ['failed', 'missing', 'downloading', 'ready']

/**
 * The item as the nodes report it (`ext_tools.status`: `packages[].nodes.<node>.online.<item>`): of `nodes`, else of
 * every node that has it, the one furthest from ready, with the bytes of all of them.
 */
export function reportedOnlineStatus(answer: unknown, pkg: string, item: string, nodes?: string[]): OnlineStatus | undefined {
  const packages = Array.isArray(object(answer)?.packages) ? (object(answer)!.packages as unknown[]) : []
  const reports = object(packages.map(object).find((entry) => entry?.id === pkg)?.nodes) ?? {}
  const statuses = (nodes ?? Object.keys(reports))
    .map((node) => object(object(object(reports[node])?.online)?.[item]))
    .map((entry) => (entry ? statusOf(entry) : undefined))
    .filter((status): status is OnlineStatus => status !== undefined)
  if (!statuses.length) return undefined
  const furthest = statuses.reduce((a, b) => {
    const rank = FURTHEST_FROM_READY.indexOf(a.state) - FURTHEST_FROM_READY.indexOf(b.state)
    return rank < 0 || (rank === 0 && a.updated_at_ms >= b.updated_at_ms) ? a : b
  })
  return {
    ...furthest,
    size_bytes: statuses.reduce((sum, s) => sum + s.size_bytes, 0),
    downloaded_bytes: statuses.reduce((sum, s) => sum + (s.state === 'ready' ? s.size_bytes : Math.min(s.downloaded_bytes, s.size_bytes || s.downloaded_bytes)), 0),
  }
}

/** The request a use made: `request_ms` as control-panel gave it, `at` by this machine's clock. */
export interface OnlineAsked {
  request_ms: number
  at: number
}

export type OnlineStep =
  | { step: 'ready' }
  /** Not there and this use has not asked: ask now. */
  | { step: 'ask' }
  | { step: 'wait' }
  /** The answer to this use's request was a failure, or nothing answered it. */
  | { step: 'failed'; error: string }

/**
 * What one use does next (Rust: `online_item_step`). `answered`: whether what is seen is the answer to the request made
 * at that `request_ms` — the record's `request_ms` reached it, or a node reported the failure after it.
 */
export function onlineItemStep(
  item: string,
  status: OnlineStatus,
  answered: (requestMs: number) => boolean,
  asked: OnlineAsked | undefined,
  now: number,
): OnlineStep {
  if (status.state === 'ready') return { step: 'ready' }
  if (status.state === 'downloading') return { step: 'wait' }
  if (!asked) return { step: 'ask' }
  if (answered(asked.request_ms)) {
    if (status.state === 'missing') return { step: 'failed', error: `${item} is still missing after its download request was answered` }
    return { step: 'failed', error: status.error ? `downloading ${item} failed: ${status.error}` : `downloading ${item} failed` }
  }
  if (now - asked.at > ONLINE_UNANSWERED_MS) {
    return { step: 'failed', error: `the node did not answer the download request of ${item} in ${ONLINE_UNANSWERED_MS / 1000}s` }
  }
  return { step: 'wait' }
}

function megabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`
}

/** The line a waiting use prints to stderr. */
export function onlineProgressLine(pkg: string, item: string, where: string, downloaded: number, size: number): string {
  const head = `ext-tools: downloading ${item} (${pkg} online item) on ${where}`
  if (size > 0) return `${head}, ${Math.floor((Math.min(downloaded, size) * 100) / size)}% of ${megabytes(size)}`
  return downloaded > 0 ? `${head}, ${megabytes(downloaded)} so far` : head
}

async function thisNodeName(env: (name: string) => string | undefined, dependencies: ExtToolsModuleDependencies): Promise<string | undefined> {
  try {
    const name = await (dependencies.nodeIdentityName ?? (async () => (await readCurrentDeviceIdentity(readEnvironment()))?.name))()
    if (name) return name
  } catch {
    // an identity this tool cannot read names no node
  }
  try {
    const name = object(JSON.parse(env('BUCKYOS_THIS_DEVICE') ?? ''))?.name
    if (typeof name === 'string' && name.trim()) return name.trim()
  } catch {
    // not a device document
  }
  return undefined
}

function abortableSleep(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new ToolError('CANCELED', 'operation canceled', EXIT_TIMEOUT))
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, milliseconds)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new ToolError('CANCELED', 'operation canceled', EXIT_TIMEOUT))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** Exit code of a download that failed, or that nothing answered. */
export const EXIT_ONLINE_FAILED = 1

async function ensureOnlineItem(ctx: CommandContext, input: Json, dependencies: ExtToolsModuleDependencies): Promise<Json> {
  const pkg = typeof input.package === 'string' ? input.package : ''
  const item = typeof input.item === 'string' ? input.item : ''
  if (!pkg || !item) throw new UsageError('MISSING_ARGUMENT', 'a package id and an online item id are required')
  const host = getHost()
  const env = dependencies.env ?? ((name: string) => host.policy.environment.includes(name) ? host.env(name) : undefined)
  const now = dependencies.now ?? Date.now
  const sleep = dependencies.sleep ?? abortableSleep
  const given = typeof input.root === 'string' && input.root ? input.root : env('BUCKYOS_EXTTOOL_DIR')
  const root = given
    ? host.path.resolve(ctx.cwd, given)
    : host.policy.buckyosRoot
    ? host.path.join(host.policy.buckyosRoot, 'tools')
    : undefined
  const self = await thisNodeName(env, dependencies)
  const named = typeof input.node === 'string' && input.node ? input.node : undefined
  const node = named ?? self
  const where = !node ? 'the nodes that have it' : node === self ? 'this node' : `node ${node}`
  // The record here is this machine's: another node's item is what that node reports.
  const elsewhere = named !== undefined && named !== self && typeof input.root !== 'string'
  const rpcTimeout = ctx.config.timeoutMs

  const started = now()
  let asked: OnlineAsked | undefined
  let askedNodes: string[] | undefined
  /** When the request was made from the nodes' report: the time of what it said then. */
  let reportedBeforeAsk: number | undefined
  let printedAt: number | undefined
  let reportError: string | undefined
  const report = async (): Promise<OnlineStatus | undefined> => {
    try {
      const answer = await call<unknown>(ctx, 'ext_tools.status', {}, rpcTimeout)
      reportError = undefined
      return reportedOnlineStatus(answer, pkg, item, node ? [node] : askedNodes)
    } catch (error) {
      reportError = error instanceof Error ? error.message : String(error)
      return undefined
    }
  }

  while (true) {
    const local: LocalOnlineRecord = elsewhere
      ? { kind: 'unreadable', reason: `the tools directory here is not ${named}'s` }
      : await readLocalOnlineRecord(root, item)
    let reported: OnlineStatus | undefined
    let looked = false
    const nodeReport = async () => {
      if (!looked) [reported, looked] = [await report(), true]
      return reported
    }
    let status: OnlineStatus
    let answered: (requestMs: number) => boolean
    if (local.kind === 'record') {
      status = local.status
      answered = (requestMs) => local.request_ms >= requestMs
    } else if (local.kind === 'none') {
      status = { state: 'missing', size_bytes: 0, downloaded_bytes: 0, updated_at_ms: 0 }
      answered = () => false
    } else {
      const seen = await nodeReport()
      status = seen ?? { state: 'missing', size_bytes: 0, downloaded_bytes: 0, updated_at_ms: 0 }
      // A node's report has no request_ms: a failure it reported after the request, and not the one it reported when
      // the request was made (the clocks of the node and control-panel differ), is the answer to it.
      answered = (requestMs) =>
        seen !== undefined && seen.state === 'failed' && seen.updated_at_ms >= requestMs && seen.updated_at_ms !== reportedBeforeAsk
    }
    const step = onlineItemStep(item, status, answered, asked, now())
    if (step.step === 'ready') {
      if (printedAt !== undefined) await ctx.io.stderr(`ext-tools: ${item} (${pkg} online item) is ready on ${where}\n`)
      return {
        id: pkg,
        item,
        node: node ?? null,
        root: root ?? null,
        state: 'ready',
        requested: asked !== undefined,
        request_ms: asked?.request_ms ?? null,
        ...(askedNodes ? { nodes: askedNodes } : {}),
        waited_ms: now() - started,
        source: local.kind === 'unreadable' ? 'node report' : 'record',
        status,
        record: local.kind === 'record' ? local.record : null,
      }
    }
    if (step.step === 'failed') {
      throw new ToolError('EXT_TOOLS_ONLINE_FAILED', step.error, EXIT_ONLINE_FAILED, false, {
        id: pkg,
        item,
        node: node ?? null,
        ...(asked ? { request_ms: asked.request_ms } : {}),
        status,
        ...(local.kind === 'record' ? { record: local.record } : local.kind === 'unreadable' ? { local: local.reason } : {}),
        ...(reportError ? { report_error: reportError } : {}),
      })
    }
    if (step.step === 'ask') {
      // One use asks once: whatever answers this request is the outcome.
      const answer = object(await call<unknown>(ctx, 'ext_tools.download', { id: pkg, item, ...(node ? { node } : {}) }, rpcTimeout)) ?? {}
      asked = { request_ms: count(answer.request_ms) || now(), at: now() }
      if (local.kind === 'unreadable') reportedBeforeAsk = status.updated_at_ms
      askedNodes = Array.isArray(answer.nodes) ? answer.nodes.map(String) : undefined
      continue
    }
    if (printedAt === undefined || now() - printedAt >= ONLINE_PROGRESS_MS) {
      let { downloaded_bytes: downloaded, size_bytes: size } = status
      // A record that tells no progress (none yet, or a Docker volume in a VM): the node reports it.
      if (local.kind !== 'unreadable' && (size === 0 || (status.state === 'downloading' && downloaded === 0))) {
        const seen = await nodeReport()
        if (seen && size === 0) size = seen.size_bytes
        if (seen?.state === 'downloading' && downloaded === 0) downloaded = seen.downloaded_bytes
      }
      await ctx.io.stderr(`${onlineProgressLine(pkg, item, where, downloaded, size)}\n`)
      printedAt = now()
    }
    await sleep(ONLINE_POLL_MS, ctx.signal)
  }
}

/** `ensure <package> <item>`: what a command that needs an online item runs when the item is not there yet. */
function ensure(dependencies: ExtToolsModuleDependencies): CommandDefinition {
  return {
    verb: 'ensure',
    summary: 'Have an online item of a package on a node: ask for the download when it is not there and wait for it',
    description:
      'What a command that needs an online item (such as the browser of ext-core) runs when it does not find it. The item\'s record in the tools directory ' +
      '(--root, else $BUCKYOS_EXTTOOL_DIR, else $BUCKYOS_ROOT/tools) says where it stands: ready ends at once; a download under way is waited for; ' +
      'missing or failed asks the node once (as `download` does) and waits for the answer to that request. Every 2 s it looks again; about every 10 s ' +
      'it prints how far the download got on stderr. When the record cannot be read here, or tells no progress, the nodes\' report (ext_tools.status) does. ' +
      `It fails (exit ${EXIT_ONLINE_FAILED}) with the node's reason when the download that answers the request failed (after failures in a row the node says when it tries again), ` +
      `or when no node answered the request in ${ONLINE_UNANSWERED_MS / 1000}s. stdout stays empty unless --json; an error is one line on stderr. ` +
      'Anyone signed in to the Zone may ask; --timeout bounds each call to control-panel, not the wait.',
    positionals: [
      { name: 'package', description: 'Package id, e.g. ext-core' },
      { name: 'item', description: 'Online item id, e.g. chromium (see `online` in ext-tools status)' },
    ],
    options: [
      {
        name: 'node',
        description: 'The node to have it on; without it this node (its node identity, or $BUCKYOS_THIS_DEVICE), else every node that has the item',
        type: 'string' as const,
      },
      { name: 'root', description: 'Tools directory whose record is read (default: $BUCKYOS_EXTTOOL_DIR, else $BUCKYOS_ROOT/tools)', type: 'string' as const },
      { name: 'json', description: 'Print the outcome (and the item\'s record) as JSON on stdout', type: 'boolean' as const },
    ],
    inputSchema: {
      type: 'object',
      properties: { package: ID, item: ID, node: { type: 'string', minLength: 1 }, root: { type: 'string', minLength: 1 }, json: { type: 'boolean' } },
      required: ['package', 'item'],
      additionalProperties: false,
    },
    outputSchema: OBJECT_OUTPUT, resultSchemaVersion: 1, access: { mode: 'fixed', level: 'write' },
    asyncMode: 'sync', requiresSession: true,
    examples: [
      'buckyos ext-tools ensure ext-core chromium',
      'buckyos ext-tools ensure ext-core chromium --node ood1 --json',
    ],
    printsResult: (input) => input.json === true,
    handler: (ctx, input) => ensureOnlineItem(ctx, input, dependencies),
  }
}

/** The Zone's extension packages. The administrator says what the Zone should have; each node's reconciler gets there. */
export function createExtToolsModule(dependencies: ExtToolsModuleDependencies = {}): CommandModule {
  return {
    name: 'ext-tools',
    summary: 'Manage the extension tool packages every Agent of the Zone shares',
    commands: [
      read('list', 'The packages that can be enabled, by publisher (AppId): the Repo\'s versions and the one this BuckyOS came with (seed), and what each provides', 'ext_tools.catalog'),
      read('status', 'Package by node: what is asked for, where each node got to, the online items it downloaded or still waits for, and the upgrade there is (from the Repo or the seed)', 'ext_tools.status'),
      read('skills', 'Command by command, the skills of your Agents that rely on it (each Agent\'s own skill list)', 'ext_tools.skills'),
      desired('enable', 'Enable or upgrade a package, with the packages it requires (installed first); --rollback goes back one version', true),
      desired('disable', 'Disable a package; refused while an enabled package requires it', false),
      download(),
      ensure(dependencies),
      {
        verb: 'import',
        summary: 'Put an already built .pikg (an official release asset, or an integrator\'s package) into the Repo unchanged; enabling it is `enable`',
        description:
          'Administrators only. The same version of the same package (AppId) with other content is refused; the same version with the same content is already there. ' +
          'A package whose id another publisher\'s package has needs --confirm-conflict. --dry-run shows the security and risk level, what is in the Repo, ' +
          'the conflicts and what enabling it would do, without importing.',
        positionals: [{ name: 'pikg', description: 'Local .pikg file' }],
        options: [
          { name: 'dry-run', property: 'dry_run', description: 'Only show what importing (and enabling) it would do', type: 'boolean' as const },
          { name: 'confirm-conflict', property: 'confirm_conflict', description: 'Import although another publisher\'s package has the same id', type: 'boolean' as const },
        ],
        inputSchema: {
          type: 'object',
          properties: { pikg: { type: 'string', minLength: 1 }, dry_run: { type: 'boolean' }, confirm_conflict: { type: 'boolean' } },
          required: ['pikg'],
          additionalProperties: false,
        },
        outputSchema: OBJECT_OUTPUT, resultSchemaVersion: 1, access: { mode: 'fixed', level: 'write' },
        asyncMode: 'sync', requiresSession: true,
        handler: async (ctx, input) => {
          const staging = await stageLocalPikg(ctx, String(input.pikg))
          return await call(ctx, 'ext_tools.import', {
            staging_handle: staging.handle,
            source: { kind: 'cli' },
            ...(input.dry_run === true ? { dry_run: true } : {}),
            ...(input.confirm_conflict === true ? { confirm_conflict: true } : {}),
          })
        },
      },
    ],
  }
}
