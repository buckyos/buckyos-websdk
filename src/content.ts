import { extensionOf, mediaTypeFromExtension } from './content_mime'
import { encodeObjSegment } from './object_url'
export { extensionOf, heifImageSize, isoBoxes, mediaTypeFromExtension, sniffMagic, stripMediaTypeParams, TEXT_CODE_EXTENSIONS } from './content_mime'
export type { IsoBox } from './content_mime'
export { googleMapsPoint, isGoogleMapsUrl, PLACE_SCHEMA, recognizeShare, type SharedText } from './share_recognize'

/**
 * A content reference that may cross App boundaries. An `object-id` with `innerPath` names a member of an archive
 * object (`/archive/<member path>`): it is as fixed as the object itself.
 */
export type TransferableContentRef =
  | { kind: 'cyfs-path'; path: string; version?: string }
  | { kind: 'object-id'; objectId: string; innerPath?: string; version?: string }
/** `/archive` or `/archive/<segments>`: every segment a valid name, no trailing slash. */
export function isArchiveInnerPath(value: unknown): value is string {
  if (typeof value !== 'string' || (value !== '/archive' && !value.startsWith('/archive/'))) return false
  return value.split('/').slice(2).every(s => !!s && s !== '.' && s !== '..' && s.length <= 255 && !/[\\\0]/.test(s))
}
const objRefString = (objectId: string, innerPath?: string) =>
  `obj://${objectId}${innerPath ? innerPath.split('/').slice(1).map(s => `/${encodeObjSegment(s)}`).join('') : ''}`
/** Inverse of `contentRefString` for `obj://` values. */
export function parseObjRefString(value: string): TransferableContentRef | undefined {
  if (!value.startsWith('obj://')) return undefined
  const rest = value.slice(6)
  const slash = rest.indexOf('/')
  if (slash < 0) return { kind: 'object-id', objectId: rest }
  try {
    const innerPath = '/' + rest.slice(slash + 1).split('/').map(decodeURIComponent).join('/')
    return { kind: 'object-id', objectId: rest.slice(0, slash), innerPath }
  } catch {
    return undefined
  }
}
export type TransferableSessionContext =
  | { kind: 'single' }
  | { kind: 'container'; container: TransferableContentRef; current: TransferableContentRef; sort?: unknown; navigation?: 'wrap' | 'bounded' }
  | { kind: 'list'; sessionId?: string; version?: string; items: Array<{ id?: string; source: TransferableContentRef; title?: string }>; currentIndex: number; navigation?: 'wrap' | 'bounded' }
export interface OpenRequest {
  requestId: string
  source: TransferableContentRef
  session?: TransferableSessionContext
  mode?: 'view' | 'edit'
  origin?: { appInstanceId?: string; windowId?: string; hostContext?: string }
}
export type ContentOpenTarget = 'default' | 'preview' | 'chooser'
export interface ContentHints {
  name?: string
  mime?: string
  size?: number
  /**
   * Which document format the object named by the request's `object-id` holds, with its version (`binder.page.v1`).
   * It only chooses among handlers that declare a `schema`; whoever opens the object checks what it really holds.
   */
  schema?: string
}
export function readContentHints(value: unknown): ContentHints {
  if (!value || typeof value !== 'object') return {}
  const v = value as Record<string, unknown>
  const hints: ContentHints = {}
  if (typeof v.name === 'string' && v.name && v.name.length <= 255 && !/[\/\\\0]/.test(v.name)) hints.name = v.name
  if (typeof v.mime === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(v.mime)) hints.mime = v.mime.toLowerCase()
  const size = typeof v.size === 'string' ? Number(v.size) : v.size
  if (typeof size === 'number' && Number.isSafeInteger(size) && size >= 0) hints.size = size
  if (typeof v.schema === 'string' && /^[\w.+:/-]{1,128}$/.test(v.schema)) hints.schema = v.schema
  return hints
}
export interface ContentSelector {
  objType?: string | string[]
  mime?: string | string[]
  schema?: string | string[]
  ext?: string[]
  maxSize?: number
}
export interface ContentDescriptor {
  source: TransferableContentRef
  objType?: string
  mime?: string
  schema?: string
  ext?: string
  name?: string
  size?: number
}
/** What a selector looks at. Shared text and links have no source, only these. */
export type ContentTraits = Omit<ContentDescriptor, 'source'>
export interface OpenBinding {
  entry: { type: 'web'; path: string } | { type: 'builtin'; target: string }
  modes?: Array<'view' | 'edit'>
  fidelity?: 'full' | 'partial'
  window?: 'reuse' | 'new'
  multiSource?: boolean
  priority?: number
}
/** What a handler does with content. `open` shows one item, `share` takes what the user shares with it. */
export type ContentIntent = 'open' | 'share'
export interface ContentHandlerEntry {
  provider: 'app' | 'system'
  app_instance_id?: string
  app_doc_object_id?: string
  app_version?: string
  handler_id: string
  handler_version: number
  selectors: ContentSelector[]
  intents: Partial<Record<ContentIntent, OpenBinding>>
  permissions?: string[]
  enabled: boolean
  registered_at?: number
}
export interface ContentRegistry { schema_version: 1; updated_at?: number; handlers: Record<string, ContentHandlerEntry> }
export interface ContentDefaults { schema_version: 1; defaults: { open?: Record<string, string> }; disabled: string[] }
export interface HandlerPlan {
  handlerKey: string
  handlerRef: string
  appInstanceId?: string
  appDocObjectId?: string
  handlerVersion: number
  intent: ContentIntent
  binding: OpenBinding
  matched: { selector: ContentSelector; specificity: number }
  reason: 'user-default' | 'system-default' | 'ranked'
}
export const previewHandler: ContentHandlerEntry = {
  provider: 'system', handler_id: 'preview', handler_version: 1,
  selectors: [{ mime: '*/*' }], enabled: true,
  intents: { open: { entry: { type: 'builtin', target: 'preview' }, modes: ['view'], fidelity: 'partial', window: 'reuse', priority: 90 } },
}
export const emptyDefaults = (): ContentDefaults => ({ schema_version: 1, defaults: {}, disabled: [] })
export const contentRefString = (ref: TransferableContentRef): string => ref.kind === 'cyfs-path' ? ref.path : objRefString(ref.objectId, ref.innerPath)
export function isTransferableRef(value: unknown): value is TransferableContentRef {
  if (!value || typeof value !== 'object') return false
  const v = value as TransferableContentRef
  return (v.kind === 'cyfs-path' && typeof v.path === 'string' && /^cyfs:\/\/\/[^\0]*$/.test(v.path)) ||
    (v.kind === 'object-id' && typeof v.objectId === 'string' && /^[\w.-]+:[\w-]+$/.test(v.objectId) &&
      (v.innerPath === undefined || isArchiveInnerPath(v.innerPath)))
}
export function isOpenRequest(value: unknown): value is OpenRequest {
  if (!value || typeof value !== 'object') return false
  const v = value as OpenRequest
  return typeof v.requestId === 'string' && isTransferableRef(v.source) &&
    (v.mode === undefined || v.mode === 'view' || v.mode === 'edit') &&
    (v.session === undefined || isTransferableSession(v.session))
}
export function isTransferableSession(value: unknown): value is TransferableSessionContext {
  if (!value || typeof value !== 'object') return false
  const v = value as TransferableSessionContext
  return v.kind === 'single' ||
    (v.kind === 'container' && isTransferableRef(v.container) && isTransferableRef(v.current)) ||
    (v.kind === 'list' && Array.isArray(v.items) && v.items.every(i => i && isTransferableRef(i.source)) &&
      Number.isInteger(v.currentIndex) && v.currentIndex >= 0 && v.currentIndex < v.items.length)
}
export function contentDescriptor(source: TransferableContentRef, hints: ContentHints = {}): ContentDescriptor {
  const tail = source.kind === 'cyfs-path' ? source.path : source.innerPath ?? ''
  const name = hints.name ?? tail.split('/').pop() ?? ''
  const ext = extensionOf(name)
  const object = source.kind === 'object-id' && !source.innerPath
  return { source, name, size: hints.size, ext: ext ? `.${ext}` : undefined,
    objType: object ? source.objectId.split(':')[0] : 'cyfile',
    // What a path holds can change after the hint was given; an object id always names the same content.
    ...(object && hints.schema ? { schema: hints.schema } : {}),
    mime: hints.mime || mediaTypeFromExtension(ext) || 'application/octet-stream' }
}
const values = (v?: string | string[]) => v === undefined ? [] : Array.isArray(v) ? v : [v]
export function matchSelector(s: ContentSelector, d: ContentTraits): number {
  if (s.maxSize !== undefined && d.size !== undefined && d.size > s.maxSize) return 0
  if (s.objType && !values(s.objType).includes(d.objType ?? '')) return 0
  let score = s.objType ? 2 : 1
  if (s.schema) {
    const matches = values(s.schema).filter(v => v.endsWith('*') ? d.schema?.startsWith(v.slice(0, -1)) : d.schema === v)
    if (!matches.length) return 0
    score = matches.some(v => v === d.schema) ? 7 : 6
  }
  if (s.mime) {
    const mime = (d.mime ?? '').toLowerCase().split(';')[0].trim()
    const scores = values(s.mime).map(v => {
      v = v.toLowerCase()
      if (v === '*/*') return 1
      if (v.split(';')[0].trim() === mime) return s.objType ? 6 : 5
      if (v.includes('/*+') && mime.startsWith(v.split('/')[0] + '/') && mime.endsWith(v.slice(v.indexOf('+')))) return 4
      if (v.endsWith('/*') && mime.startsWith(v.slice(0, -1))) return 3
      return 0
    })
    const best = Math.max(...scores, 0)
    if (!best) return 0
    score = Math.max(score, best)
  }
  if (!s.mime && !s.objType && !s.schema && !s.ext?.includes(d.ext ?? '')) return 0
  return score
}
function compactSelector(value: string): ContentSelector {
  const out: ContentSelector = {}
  for (const part of value.split(';')) {
    const i = part.indexOf(':'); const key = part.slice(0, i); const v = part.slice(i + 1)
    if (key === 'obj') out.objType = v
    else if (key === 'mime') out.mime = v
    else if (key === 'schema') out.schema = v
    else if (key === 'ext') out.ext = [v]
    else return {}
  }
  return out
}
/** The best selector for each of `items`, and of those the one that fits worst; undefined when an item has none. */
export function matchSelectors(selectors: ContentSelector[], items: ContentTraits[]): HandlerPlan['matched'] | undefined {
  let worst: HandlerPlan['matched'] | undefined
  for (const item of items) {
    const best = selectors.map(selector => ({ selector, specificity: matchSelector(selector, item) }))
      .sort((a, b) => b.specificity - a.specificity)[0]
    if (!best?.specificity) return undefined
    if (!worst || best.specificity < worst.specificity) worst = best
  }
  return worst
}
/**
 * The handlers that can take the content, best first. For `share`, `descriptor` is what `shareTraits` says about each
 * item: a handler has to take all of them, and several only with `multiSource`. Users set no default for `share`.
 * For `open` an App is one choice, shown by its name: of its handlers only the best is listed.
 */
export function resolveContentHandlers(registry: ContentRegistry, defaults: ContentDefaults, descriptor: ContentDescriptor | ContentTraits | ContentTraits[],
  intent: ContentIntent = 'open', _host: unknown = {}, availableApps: Iterable<string> = []): HandlerPlan[] {
  const visible = new Set(availableApps)
  const items = Array.isArray(descriptor) ? descriptor : [descriptor]
  const handlers = { ...registry.handlers, 'system#preview': previewHandler }
  const preferred = Object.entries(intent === 'open' ? defaults.defaults.open ?? {} : {})
    .map(([s, key]) => ({ key, score: matchSelectors([compactSelector(s)], items)?.specificity ?? 0 }))
    .filter(v => v.score > 0).sort((a, b) => b.score - a.score || a.key.localeCompare(b.key))
  const matches = Object.entries(handlers).flatMap(([key, h]) => {
    const binding = h.intents[intent]
    if (!binding || !h.enabled || (key !== 'system#preview' && defaults.disabled.includes(key))) return []
    if (h.provider === 'app' && (!h.app_instance_id || !visible.has(h.app_instance_id) || binding.entry.type !== 'web')) return []
    if (items.length > 1 && !binding.multiSource) return []
    const matched = matchSelectors(h.selectors, items)
    return matched ? [{ key, h, binding, matched }] : []
  })
  const preferredKey = preferred.find(p => matches.some(m => m.key === p.key))?.key
  matches.sort((a, b) => Number(b.key === preferredKey) - Number(a.key === preferredKey) ||
    Number(b.matched.specificity > 1 || b.h.provider === 'system') - Number(a.matched.specificity > 1 || a.h.provider === 'system') ||
    b.matched.specificity - a.matched.specificity || (b.binding.priority ?? 0) - (a.binding.priority ?? 0) ||
    Number(b.h.provider === 'system') - Number(a.h.provider === 'system') ||
    (a.h.registered_at ?? 0) - (b.h.registered_at ?? 0) || a.key.localeCompare(b.key))
  const listed = new Set<string>()
  const choices = intent !== 'open' ? matches : matches.filter(({ h }) => {
    if (h.provider !== 'app') return true
    const first = !listed.has(h.app_instance_id!)
    listed.add(h.app_instance_id!)
    return first
  })
  return choices.map(m => ({ handlerKey: m.key, handlerRef: `${m.h.app_instance_id?.split('@')[0] ?? 'system'}#${m.h.handler_id}`,
    appInstanceId: m.h.app_instance_id, appDocObjectId: m.h.app_doc_object_id, handlerVersion: m.h.handler_version,
    intent, binding: m.binding, matched: m.matched,
    reason: m.key === preferredKey ? 'user-default' : m.h.provider === 'system' ? 'system-default' : 'ranked' }))
}
export function parentSource(source: TransferableContentRef): TransferableContentRef | undefined {
  if (source.kind !== 'cyfs-path') {
    if (!source.innerPath || source.innerPath === '/archive') return undefined
    return { kind: 'object-id', objectId: source.objectId, innerPath: source.innerPath.slice(0, source.innerPath.lastIndexOf('/')) }
  }
  const i = source.path.lastIndexOf('/')
  return i >= 7 ? { kind: 'cyfs-path', path: source.path.slice(0, i) || 'cyfs:///' } : undefined
}
export function encodeSession(session: TransferableSessionContext | undefined, source: TransferableContentRef): string {
  if (!session) return ''
  const encode = (v: TransferableSessionContext) => btoa(Array.from(new TextEncoder().encode(JSON.stringify(v)), b => String.fromCharCode(b)).join(''))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const encoded = encode(session)
  if (encoded.length <= 2048 || session.kind !== 'list') return encoded
  const parent = parentSource(source)
  if (parent && session.items.every(i => contentRefString(parentSource(i.source) ?? i.source) === contentRefString(parent))) {
    return encode({ kind: 'container', container: parent, current: source })
  }
  return ''
}
export function expandOpenPath(path: string, request: OpenRequest, modes: Array<'view' | 'edit'> = ['view', 'edit']): string {
  if (!path.startsWith('/') || path.startsWith('//') || /(?:\.\.|\\|[\r\n])/.test(decodeURIComponent(path))) throw new Error('Invalid App entry path')
  const params: Record<string, string> = { source: contentRefString(request.source), mode: request.mode ?? (modes.includes('edit') ? 'edit' : 'view'), session: encodeSession(request.session, request.source) }
  const expanded = path.replace(/\{(source|mode|session)\}/g, (_, key: string) => encodeURIComponent(params[key]))
  return expanded + (expanded.includes('?') ? '&' : '?') + 'requestId=' + encodeURIComponent(request.requestId)
}
export interface SystemOpenRequest {
  request: Omit<OpenRequest, 'requestId'>
  target: ContentOpenTarget
  hints: ContentHints
  /** AppId of the App asking the system to open this content; its own handlers are not offered back to it. */
  from?: string
}
export function systemOpenUrl(systemOrigin: string, open: SystemOpenRequest): string {
  const url = new URL('/', systemOrigin)
  url.searchParams.set('open', contentRefString(open.request.source))
  url.searchParams.set('intent', open.target)
  const session = encodeSession(open.request.session, open.request.source)
  if (session) url.searchParams.set('session', session)
  if (open.request.mode) url.searchParams.set('mode', open.request.mode)
  for (const key of ['name', 'mime', 'size', 'schema'] as const) if (open.hints[key] !== undefined) url.searchParams.set(key, String(open.hints[key]))
  if (open.from) url.searchParams.set('from', open.from)
  return url.href
}
export function parseSystemOpen(params: URLSearchParams): SystemOpenRequest | undefined {
  const value = params.get('open')
  if (!value) return undefined
  const source: TransferableContentRef | undefined = value.startsWith('obj://') ? parseObjRefString(value) : { kind: 'cyfs-path', path: value }
  if (!isTransferableRef(source)) return undefined
  const intent = params.get('intent')
  const target: ContentOpenTarget = intent === 'preview' || intent === 'chooser' ? intent : 'default'
  const request: Omit<OpenRequest, 'requestId'> = { source }
  const mode = params.get('mode')
  if (mode === 'view' || mode === 'edit') request.mode = mode
  const encoded = params.get('session')
  if (encoded) {
    try {
      const session = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(encoded.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))))
      if (isTransferableSession(session)) request.session = session
    } catch {}
  }
  const from = params.get('from')
  return { request, target, hints: readContentHints({ name: params.get('name') ?? undefined, mime: params.get('mime') ?? undefined, size: params.get('size') ?? undefined, schema: params.get('schema') ?? undefined }), from: from && /^[\w.@-]+$/.test(from) ? from : undefined }
}
/** Whether a handler belongs to the App identified by `appId` (an AppId, or an AppInstanceId `<appId>@<owner>`). */
export const handlerOfApp = (plan: Pick<HandlerPlan, 'appInstanceId'>, appId: string): boolean =>
  !!plan.appInstanceId && plan.appInstanceId.split('@')[0] === appId.split('@')[0]
const PRE_RELEASE_DATA_HINT = 'Incompatible data: it was written by a pre-release build of BuckyOS. Uninstall BuckyOS completely, including its data, then install the official release.'
function readSchemaV1<T>(key: string, text: string): T {
  const value = JSON.parse(text) as { schema_version?: unknown } | null
  if (value?.schema_version !== 1) throw new Error(`${key}: found schema_version ${JSON.stringify(value?.schema_version) ?? 'nothing'}, expected 1. ${PRE_RELEASE_DATA_HINT}`)
  return value as T
}
export class ContentRegistryClient {
  registry: ContentRegistry = { schema_version: 1, handlers: {} }
  defaults = emptyDefaults()
  updatedAt = 0
  private listeners = new Set<() => void>()
  constructor(private config: { get(key: string): Promise<{ value: string }>; set(key: string, value: string): Promise<unknown> }, private userId: string) {}
  async refresh(): Promise<void> {
    const defaultsKey = `users/${this.userId}/content_defaults`
    const [registry, defaults] = await Promise.all([this.config.get('system/content_registry'), this.config.get(defaultsKey).catch(error => { if (/not found|not_found/i.test(String(error))) return null; throw error })])
    this.registry = readSchemaV1<ContentRegistry>('system/content_registry', registry.value)
    this.defaults = defaults ? readSchemaV1<ContentDefaults>(defaultsKey, defaults.value) : emptyDefaults()
    this.updatedAt = Date.now()
    this.listeners.forEach(cb => cb())
  }
  async setDefault(intent: 'open', selector: string, handlerKey: string | null): Promise<void> {
    await this.refresh()
    const next = { ...this.defaults.defaults[intent] }
    if (handlerKey) next[selector] = handlerKey
    else delete next[selector]
    await this.persist({ ...this.defaults, defaults: { ...this.defaults.defaults, [intent]: next } })
  }
  async setEnabled(key: string, enabled: boolean): Promise<void> {
    await this.refresh()
    await this.persist({ ...this.defaults, disabled: [...new Set([...this.defaults.disabled.filter(k => k !== key), ...enabled ? [] : [key]])] })
  }
  onChanged(cb: () => void): () => void { this.listeners.add(cb); return () => this.listeners.delete(cb) }
  private async persist(next: ContentDefaults): Promise<void> {
    await this.config.set(`users/${this.userId}/content_defaults`, JSON.stringify(next))
    this.defaults = next
    this.listeners.forEach(cb => cb())
  }
}

/** The system file picker (`sysdlg/select`): one dialog for choosing files, a folder, or where to save. */
export const SELECT_DIALOG_PATH = 'sysdlg/select' as const
export interface SelectDialogParams {
  /** open: choose existing files; folder: choose one folder; save: choose a folder and a file name. Defaults to open. */
  mode?: 'open' | 'folder' | 'save'
  title?: string
  confirmLabel?: string
  /** Where to start. A folder is opened; a file opens its folder with the file selected. Only `cyfs-path`. */
  start?: TransferableContentRef
  /** open: allow several items. */
  multiple?: boolean
  /** open with `multiple`: the most items that can be chosen (1–500, default 100). */
  limit?: number
  /** open: an item is selectable when it matches any of these (at most 16). */
  accept?: ContentSelector[]
  /** folder: only a folder that can be written to. */
  writable?: boolean
  /** folder: also let this App read the folder as itself, for work that goes on while the user is away. The dialog says
   * so before the user confirms. `list`: names, sizes and times; `read`: contents too. `ttl` in seconds, 30 days when
   * omitted, at most 365 days. The folder must be in the Zone. */
  grant?: { ops?: ('list' | 'read')[]; ttl?: number }
  /** folder, save: folders that cannot be the target, with everything below them (at most 1000; only `cyfs-path`). */
  exclude?: TransferableContentRef[]
  /** save: the suggested file name. */
  suggestedName?: string
  /** open, folder: also allow files or a folder from this device. Defaults to false (Zone content only). */
  allowLocal?: boolean
}
/** A file or folder in the Zone. */
export interface ZoneContent {
  origin: 'zone'
  kind: 'file' | 'folder'
  /** The reference the user chose. A `cyfs-path` follows later changes of the file. */
  source: TransferableContentRef
  /** The object ID of the content at the moment of confirmation, when it is known. */
  objId?: string
  hints: ContentHints
}
/** A file from this device. */
export interface LocalFile { origin: 'local'; kind: 'file'; file: File; hints: ContentHints }
/** A folder from this device: every file below it, each with its path relative to (and starting with) the folder. */
export interface LocalFolder { origin: 'local'; kind: 'folder'; name: string; files: Array<{ file: File; relativePath: string }> }
export type SelectedContent = ZoneContent | LocalFile | LocalFolder
/** What the App got with a folder: `capId` goes into `NfspClientOptions.grant`. The user can take it back at any time. */
export interface FolderGrant { capId: string; ops: ('list' | 'read')[]; /** Unix seconds. */ expiresAt: number }
export type SelectDialogResult =
  | { action: 'selected'; items: SelectedContent[]; grant?: FolderGrant }
  | { action: 'save'; parent: TransferableContentRef; name: string; overwrite: boolean }
  | { action: 'cancelled' }
export type SystemDialogErrorCode = 'unsupported' | 'invalid_params' | 'busy' | 'closed' | 'load_failed' | 'protocol'
export const SYSTEM_DIALOG_ERROR_CODES: readonly SystemDialogErrorCode[] = ['unsupported', 'invalid_params', 'busy', 'closed', 'load_failed', 'protocol']
/** A system dialog could not be shown or did not complete. Cancelling is a normal result, not this error. */
export class SystemDialogError extends Error {
  constructor(public code: SystemDialogErrorCode, message?: string) { super(message ?? `System dialog: ${code}`); this.name = 'SystemDialogError' }
}
const isFile = (value: unknown): value is File => typeof File !== 'undefined' && value instanceof File
const validName = (value: unknown): value is string =>
  typeof value === 'string' && !!value && value.length <= 255 && value !== '.' && value !== '..' && !/[\/\\\0]/.test(value)
/** Checks a Zone item that crossed a window or App boundary and returns a clean copy, or undefined when it is not valid. */
export function readZoneContent(value: unknown): ZoneContent | undefined {
  if (!value || typeof value !== 'object') return undefined
  const v = value as Record<string, unknown>
  if (v.origin !== 'zone' || (v.kind !== 'file' && v.kind !== 'folder') || !isTransferableRef(v.source)) return undefined
  if (v.objId !== undefined && !(typeof v.objId === 'string' && /^[\w.-]+:[\w-]+$/.test(v.objId))) return undefined
  const source: TransferableContentRef = v.source.kind === 'cyfs-path'
    ? { kind: 'cyfs-path', path: v.source.path, ...(typeof v.source.version === 'string' ? { version: v.source.version } : {}) }
    : { kind: 'object-id', objectId: v.source.objectId, ...(v.source.innerPath ? { innerPath: v.source.innerPath } : {}), ...(typeof v.source.version === 'string' ? { version: v.source.version } : {}) }
  return { origin: 'zone', kind: v.kind, source, ...(v.objId ? { objId: v.objId } : {}), hints: readContentHints(v.hints) }
}
function readSelectedContent(value: unknown): SelectedContent | undefined {
  if (!value || typeof value !== 'object') return undefined
  const v = value as Record<string, unknown>
  if (v.origin === 'zone') return readZoneContent(v)
  if (v.origin !== 'local') return undefined
  if (v.kind === 'file') return isFile(v.file) ? { origin: 'local', kind: 'file', file: v.file, hints: readContentHints(v.hints) } : undefined
  if (v.kind !== 'folder' || !validName(v.name) || !Array.isArray(v.files)) return undefined
  const files: LocalFolder['files'] = []
  for (const entry of v.files as Array<{ file?: unknown; relativePath?: unknown }>) {
    if (!entry || !isFile(entry.file) || typeof entry.relativePath !== 'string') return undefined
    const parts = entry.relativePath.split('/')
    if (parts.length < 2 || parts[0] !== v.name || !parts.every(validName)) return undefined
    files.push({ file: entry.file, relativePath: entry.relativePath })
  }
  return { origin: 'local', kind: 'folder', name: v.name, files }
}
const validId = (value: unknown): value is string => typeof value === 'string' && /^[\w.:-]{1,256}$/.test(value)
function readFolderGrant(value: unknown): FolderGrant | undefined {
  if (!value || typeof value !== 'object') return undefined
  const v = value as Record<string, unknown>
  const ops = Array.isArray(v.ops) ? v.ops.filter((op): op is 'list' | 'read' => op === 'list' || op === 'read') : []
  return validId(v.capId) && ops.length && Number.isSafeInteger(v.expiresAt) ? { capId: v.capId, ops, expiresAt: v.expiresAt as number } : undefined
}
/**
 * Checks a result that crossed a window boundary and returns a clean copy, or undefined when its shape is not valid.
 * Items of one result share an origin; items from this device are only valid when the caller asked for `allowLocal`,
 * and the one folder of a request with `grant` always comes with it.
 */
export function readSelectDialogResult(value: unknown, options: { allowLocal?: boolean; grant?: boolean } = {}): SelectDialogResult | undefined {
  if (!value || typeof value !== 'object') return undefined
  const v = value as Record<string, unknown>
  if (v.action === 'cancelled') return { action: 'cancelled' }
  if (v.action === 'save') {
    const parent = v.parent
    return isTransferableRef(parent) && parent.kind === 'cyfs-path' && validName(v.name) && typeof v.overwrite === 'boolean'
      ? { action: 'save', parent, name: v.name, overwrite: v.overwrite } : undefined
  }
  if (v.action !== 'selected' || !Array.isArray(v.items) || !v.items.length || v.items.length > 500) return undefined
  const items: SelectedContent[] = []
  for (const raw of v.items) {
    const item = readSelectedContent(raw)
    if (!item || item.origin !== (items[0]?.origin ?? item.origin) || (item.origin === 'local' && !options.allowLocal)) return undefined
    items.push(item)
  }
  if (!options.grant) return { action: 'selected', items }
  const grant = readFolderGrant(v.grant)
  return grant && items.length === 1 && items[0].origin === 'zone' && items[0].kind === 'folder' ? { action: 'selected', items, grant } : undefined
}

/** The system share dialog (`sysdlg/share`): the user hands content of an App to people or to another App. */
export const SHARE_DIALOG_PATH = 'sysdlg/share' as const
/**
 * What an App may offer: a file or folder of the user, as it is now; a File or Dir object the App brought into this Zone;
 * one version of a key in its own bucket; or 1 to 9 pictures (File objects, as for `object-id`) that belong together, in
 * their order. An object must consist of standard Files and Dirs only. An older Zone rejects `images` with
 * `invalid_params`.
 */
export type ShareDialogSource =
  | { kind: 'cyfs-path'; path: string }
  | { kind: 'object-id'; objectId: string }
  | { kind: 'images'; objectIds: string[] }
  | { kind: 'bucket'; bucketId: string; key: string; version: number }
export interface ShareDialogParams {
  source: ShareDialogSource
  /** The name people see. At most 200 characters. */
  title?: string
  /** Words for a post or a message; the user can change them there. At most 5000 characters. */
  caption?: string
  /** Where the dialog starts. The user can still choose something else. */
  preferred?: 'link' | 'messagehub' | 'homestation'
}
/** What the App learns: that a link was made or the content was handed to another App, not to whom or what came of it. */
export type ShareDialogResult =
  | { action: 'link' | 'handed_off'; shareId: string }
  | { action: 'cancelled' }
/** Checks a result that crossed a window boundary; undefined when its shape is not valid. */
export function readShareDialogResult(value: unknown): ShareDialogResult | undefined {
  if (!value || typeof value !== 'object') return undefined
  const v = value as Record<string, unknown>
  if (v.action === 'cancelled') return { action: 'cancelled' }
  return (v.action === 'link' || v.action === 'handed_off') && validId(v.shareId) ? { action: v.action, shareId: v.shareId } : undefined
}

// ─── share: what the user shares with BuckyOS from another App of the device ───

/** Structured data that was recognized in an item, by its schema. */
export interface TypedData { schema: string; value: Record<string, unknown> }
export type ShareText = { kind: 'text'; text: string; data?: TypedData }
/** `text`: what was shared with the link, besides its title. */
export type ShareLink = { kind: 'link'; url: string; title?: string; text?: string; data?: TypedData }
export interface ShareFileInfo { kind: 'file'; name: string; mime: string; size: number; data?: TypedData }
/** `read` gives the file as if the user had picked it. It fails with a `ShareError` once the share has ended. */
export type ShareItem = ShareText | ShareLink | (ShareFileInfo & { read(): Promise<File> })
/** What an App gets (`AppFrameClient`'s `onShare`): the content, for the user to confirm in the App. */
export interface ShareRequest {
  requestId: string
  /** The handler the user chose (its `handler_id`), or the entry of a workspace's `share_targets`. */
  handlerId: string
  items: ShareItem[]
  /** The name of the App it came from, to show only: nothing vouches for it. */
  origin?: { app?: string }
}
/** A shared file on its way to the App: `url` is an address of the App's own origin that the client answers itself. */
export type ShareMessageItem = ShareText | ShareLink | (ShareFileInfo & { url: string })
/** A `ShareRequest` as it travels in `frame.init.share` and `frame.share`. */
export interface ShareMessage extends Omit<ShareRequest, 'items'> { items: ShareMessageItem[] }
export type ShareStatus = 'done' | 'canceled'
export const SHARE_LIMITS = { items: 20, textBytes: 64 * 1024, url: 4096, title: 300, dataBytes: 16 * 1024 } as const
/** Where the client serves the files of a share, on the origin of the page it gave them to: `<prefix><id>/<index>`. */
export const SHARE_FILE_PREFIX = '/.buckyos/share/'
/** `unsupported`: the App does not take shares; `expired`: the share has ended; `failed`: the file could not be read. */
export type ShareErrorCode = 'unsupported' | 'expired' | 'failed'
export class ShareError extends Error {
  constructor(public code: ShareErrorCode, message?: string) { super(message ?? `Share: ${code}`); this.name = 'ShareError' }
}
const SHARE_FILE_PATH = /^\/\.buckyos\/share\/[A-Za-z0-9_-]{16,128}\/\d{1,2}$/
const SHARE_PROTOCOLS = ['http:', 'https:', 'buckyos:']
const byteLength = (value: string) => new TextEncoder().encode(value).length
const isText = (value: unknown): value is string => typeof value === 'string' && !!value && byteLength(value) <= SHARE_LIMITS.textBytes
export function isShareUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > SHARE_LIMITS.url) return false
  try { return SHARE_PROTOCOLS.includes(new URL(value).protocol) } catch { return false }
}
function readTypedData(value: unknown): TypedData | undefined {
  if (!value || typeof value !== 'object') return undefined
  const v = value as Record<string, unknown>
  if (typeof v.schema !== 'string' || !v.schema || v.schema.length > 512 || !v.value || typeof v.value !== 'object' || Array.isArray(v.value)) return undefined
  const text = JSON.stringify(v.value)
  return byteLength(text) <= SHARE_LIMITS.dataBytes ? { schema: v.schema, value: JSON.parse(text) as Record<string, unknown> } : undefined
}
function readShareItem(value: unknown): ShareMessageItem | undefined {
  if (!value || typeof value !== 'object') return undefined
  const v = value as Record<string, unknown>
  const data = v.data === undefined ? undefined : readTypedData(v.data)
  if (v.data !== undefined && !data) return undefined
  const extra = data ? { data } : {}
  if (v.kind === 'text') return isText(v.text) ? { kind: 'text', text: v.text, ...extra } : undefined
  if (v.kind === 'link') {
    if (!isShareUrl(v.url) || (v.text !== undefined && !isText(v.text))) return undefined
    if (v.title !== undefined && (typeof v.title !== 'string' || !v.title || v.title.length > SHARE_LIMITS.title)) return undefined
    return { kind: 'link', url: v.url, ...(v.title ? { title: v.title as string } : {}), ...(v.text ? { text: v.text as string } : {}), ...extra }
  }
  const { name, mime, size } = readContentHints(v)
  if (v.kind !== 'file' || !validName(name) || !mime || size === undefined || typeof v.url !== 'string' || !SHARE_FILE_PATH.test(v.url)) return undefined
  return { kind: 'file', name, mime, size, url: v.url, ...extra }
}
/** Checks a share that crossed a window or App boundary and returns a clean copy, or undefined when it is not valid. */
export function readShareMessage(value: unknown): ShareMessage | undefined {
  if (!value || typeof value !== 'object') return undefined
  const v = value as Record<string, unknown>
  if (typeof v.requestId !== 'string' || !/^[\w-]{8,128}$/.test(v.requestId) || typeof v.handlerId !== 'string' || !/^[\w-]{1,128}$/.test(v.handlerId)) return undefined
  if (!Array.isArray(v.items) || !v.items.length || v.items.length > SHARE_LIMITS.items) return undefined
  const items = v.items.map(readShareItem)
  if (!items.every((item): item is ShareMessageItem => !!item)) return undefined
  const app = (v.origin as { app?: unknown } | undefined)?.app
  return { requestId: v.requestId, handlerId: v.handlerId, items, ...(typeof app === 'string' && app ? { origin: { app: app.slice(0, 200) } } : {}) }
}
/** What selectors see of a shared item: text is `text/plain`, a link `text/uri-list`, a file its own type and `cyfile`. */
export function shareTraits(item: ShareText | ShareLink | ShareFileInfo): ContentTraits {
  const schema = item.data ? { schema: item.data.schema } : {}
  if (item.kind !== 'file') return { mime: item.kind === 'text' ? 'text/plain' : 'text/uri-list', ...schema }
  const ext = extensionOf(item.name)
  return { objType: 'cyfile', mime: item.mime, name: item.name, size: item.size, ...(ext ? { ext: `.${ext}` } : {}), ...schema }
}
