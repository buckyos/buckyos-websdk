/**
 * AI Workspace extension controls (buckyos src/frame/aiworkspace/README.md “Extension controls”), shared by the
 * Desktop and the CLI: a control's source lives in a home folder of the Zone file service (files may sit in
 * sub-folders: their names are relative paths, Q23); `build` lists it over NFSP and hands each file's object to
 * `ext.build`, `pull` writes a Workspace snapshot back, `watch` rebuilds on change; bundles (the AIWS manifest plus
 * `controls/<dir>/<path>` and Workspace templates under `templates/<id>/`) are what exports, packages and the library
 * carry.
 * Runs in browsers and Deno (fetch, crypto.subtle); no dependencies.
 */
import type { AiwsPlacement } from './aiws_write'
import type { AiwsViewParams, AiwsDirectoryOptions, AiwsDirectoryListing, AiWorkspaceClient, AiwsControlMigration, AiwsMigration, AiwsTemplateItem } from './aiworkspace_client'
import { NfspError, type NfspClient, type WireRef } from './nfsp'
import { checkBindSteps, type BindingDecl } from './aiws_bind'

/** The two service calls these drivers make (an `AiWorkspaceClient`, or a host's own session with the same shape). */
export type AiwsExtRpc = Pick<AiWorkspaceClient, 'extBuild' | 'extExport'>

/** Puts bytes into the Zone's named store as a FileObject the caller may read and answers its `cyfile:` id (the
 * Desktop's asset upload, the CLI's NDM upload): what a build sends by reference when inline bytes would exceed the
 * service's limit (Q22). */
export type AiwsUploader = (name: string, bytes: Uint8Array) => Promise<string>

export const AIWS_COMPONENT_FILE = 'component.json'
/** The entry of a composite control (P1). */
export const AIWS_COMPOSITION_FILE = 'composition.json'
export const AIWS_MANIFEST_FILE = 'aiws-manifest.json'
/** A client's own record of the base it last built or pulled (never part of the source snapshot: dot files are not). */
export const AIWS_BUILD_STATE_FILE = '.aiws-build.json'
/** The newest component.json / AIWS manifest version this module reads (older ones stay readable, Q19). Version 2
 * adds `kind: composite` and non-empty `deps`; version 3 `events`, the declarative `button`, composite `events` and
 * Workspace templates; version 4 `actions` and the composite projections; version 5 a composite's declared
 * `on_bind` / `on_init_control` (控件 on_bind TODO), and an HTML control's `"script"` for them; version 6 a template's
 * `category` and a control's `migrations` in the AIWS manifest (PIKG freeze N2, M13). */
export const AIWS_MANIFEST_VERSION = 7
/** The newest HTML Block host API (`window.aiws` v3: `emit`, `createBlock { parent, slot }`, `context.interactive`; v4:
 * `onConfig`, `serverNow`, `userState`, `mediaUrl`; v5: `aiws.on('bind')` / `aiws.on('init_control')` run without a page
 * before placing; v6: `aiws.query(sql, params?)` runs one SQL SELECT over the logical tables, answered as `doc.query
 * { sql }` (`{ columns, rows, truncated, read, head_seq }`) — 5 and older have no `aiws.query`; v7: `mediaUrl(binding,
 * member?, { purpose })` and `input(name).bytes({ purpose })` give the Preview Pipeline's still for a box or the inline
 * rendition. v8 adds exposed Surface parameters, bound records, pages and context actions) and the declarative interpreter version. */
export const AIWS_HTML_API_VERSION = 8
export const AIWS_DECLARATIVE_API_VERSION = 1
/** The `format` of a Workspace template's `snapshot.json` (Q32). */
export const AIWS_TEMPLATE_FORMAT = 'aiws-template/1'
export const AIWS_MAX_SOURCE_FILES = 64

export type AiwsHtmlRecord = { record_id: string; values: Record<string, unknown>; rev: number; revs: Record<string, number> }
export type AiwsHtmlBinding = { entity_id: string; capabilities: string[]; type_id: string | null; title: string | null; selector: unknown }
export type AiwsPageSpec = {
  seed: string; title: string; layout: 'free' | 'flow'; config?: Record<string, unknown>
  blocks: { id: string; payload: Record<string, unknown>; text?: string; placement?: AiwsPlacement }[]
}
export type AiwsHtmlContextAction = {
  kind: 'record' | 'calendar' | 'discussion'; source: string; record: string | null; date: string | null; note: string | null
}
export interface AiwsHtmlHostV8 {
  readonly version: 8
  readonly locale: string
  readonly host: 'block'
  readonly bindings: Record<string, AiwsHtmlBinding>
  readonly context: {
    workspace_id: string; cell_id: string; surface_id: string | null; principal: string | null; config: Record<string, unknown>
    interactive: boolean; manage: boolean; create: boolean; phone: boolean; reading: boolean
    fullscreen?: string | null; action?: AiwsHtmlContextAction | null; agent?: boolean
  }
  params: {
    get(): Promise<AiwsViewParams>
    set(patch: AiwsViewParams): Promise<AiwsViewParams>
    reset(keys?: string[]): Promise<AiwsViewParams>
    watch(callback: () => void): () => void
  }
  input(name: string): {
    records(): Promise<AiwsHtmlRecord[]>
    rows(options?: { fields?: string[]; filter?: Record<string, unknown> | ((row: Record<string, unknown>) => boolean); sort?: string | string[]; limit?: number }): Promise<Record<string, unknown>[]>
    fields(): Promise<{ id: string; name: string; type: string; options: string[] | null }[]>
    listing(options?: Omit<AiwsDirectoryOptions, 'base_date' | 'names'>): Promise<AiwsDirectoryListing>
  }
  read(entityId: string, selector?: object): Promise<Record<string, unknown>>
  submit(operations: object[], label?: string): Promise<{ status: string; detail?: string }>
  inputs(): string[]
  serverNow(): number
  userState: { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<unknown> }
  watch(name: string, callback: () => void): () => void
  emit(name: string, params?: Record<string, unknown>): Promise<{ handled: boolean; event_id: string | null }>
  page(spec: AiwsPageSpec, open?: boolean): Promise<string>
  openPage(seed: string): Promise<boolean>
  focusBlock?(id: string): Promise<null>
  sendToAgent?(text: string, requestId: string): Promise<boolean>
  expand(height: number): Promise<null>
  confirm(text: string): Promise<boolean>
  copy(text: string, agent?: boolean): Promise<null>
  chooseCover(): Promise<null>
  ready(): void
}

/**
 * One file of a source folder. `obj_id` is set when the file service holds it as a named-store FileObject (`cyfile:`):
 * the service then reads it by reference. Files of a native home folder have none (their `obj_id`, when the file
 * service reports one, is a `sha256:` content hash the service cannot fetch): their bytes travel with the build.
 */
export interface AiwsSourceFile { name: string; obj_id?: string; node_id?: string; etag?: string; size?: number }
export interface AiwsDiagnostic {
  file: string
  line?: number
  col?: number
  severity: 'error' | 'warning'
  message: string
  /** `DEP_MISSING`: a `deps` entry or a slot's `cell:<ident>` names no definition of the Workspace; `EVENT_UNDECLARED`:
   * a composite re-raises an event no `cell:<ident>` of that slot declares, or a button emits an undeclared event. */
  code?: string
  /** Blocks whose contract a rebuild would break. */
  instances?: { entity_id: string; title?: string | null }[]
  /** Definitions that build on the one a rebuild would narrow. */
  dependents?: { ident: string; def_entity_id: string }[]
}
export interface AiwsBuildState { workspace_id: string; def_entity_id: string; def_rev: number; dir_rev: number; ident?: string; at?: string }
export interface AiwsManifestControl { ident: string; name: string; kind: string; version: number; digest: string; dir: string; title?: string; description?: string; catalog?: Record<string, unknown>; deps?: string[]; migrations?: AiwsControlMigration[] }
export interface AiwsManifest { manifest_version: number; purpose: 'aiws'; host_api?: Record<string, number>; controls: AiwsManifestControl[]; workspace_templates: AiwsTemplateItem[] }
export interface AiwsBundle { manifest: AiwsManifest; files: Map<string, Uint8Array> }

/** A source directory that cannot be built as it is (not a service refusal: `diagnostics` say why). */
export class AiwsSourceError extends Error {
  readonly diagnostics: AiwsDiagnostic[]
  constructor(diagnostics: AiwsDiagnostic[]) {
    super(diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.file ? `${d.file}: ` : ''}${d.message}`).join('; ') || 'invalid control source')
    this.name = 'AiwsSourceError'
    this.diagnostics = diagnostics
  }
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export function joinPath(dir: string, name: string): string {
  return `${dir.replace(/\/+$/, '')}/${name}`
}

/** A Workspace title as one folder name (no `/`, no leading dot). */
export function folderName(title: string): string {
  const cleaned = title.replace(/[/\\\u0000-\u001f]/g, ' ').replace(/^\.+/, '').trim()
  return cleaned.slice(0, 80) || 'Workspace'
}

/** The suggested home folder of a control (README: a suggestion; the definition never stores it). */
export function homeControlDir(owner: string, workspaceTitle: string, name: string): string {
  return `/home/${owner}/AI Workspace/${folderName(workspaceTitle)}/controls/${name}`
}

/** Where a client writes an export bundle before packing it. */
export function homeExportDir(owner: string, pkg: string): string {
  return `/home/${owner}/AI Workspace/exports/${pkg}`
}

/** `user_state` key under which each person remembers the home folder of a definition. */
export function sourceStateKey(defEntityId: string): string {
  return `aiws:src:${defEntityId}`
}

// ---- digests (same canonical forms as the service: store/src/ext.rs)

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** `sha256:` over `[[name, sha256 hex of its bytes], …]` sorted by name: a control's content digest. */
export async function aiwsContentDigest(files: Iterable<[string, Uint8Array]>): Promise<string> {
  const pairs: [string, string][] = []
  for (const [name, bytes] of files) pairs.push([name, await sha256Hex(bytes)])
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  return `sha256:${await sha256Hex(encoder.encode(JSON.stringify(pairs)))}`
}

/** What a set of sources is, for "nothing changed since the last build" (names, objects or versions). */
export function sourcesKey(files: AiwsSourceFile[]): string {
  return JSON.stringify([...files].sort((a, b) => a.name.localeCompare(b.name)).map((f) => [f.name, f.obj_id ?? f.etag ?? '']))
}

/** Bytes a single build may carry inline (the service's limit). */
export const AIWS_MAX_INLINE_BYTES = 4 * 1024 * 1024

function base64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

export type AiwsBuildFile = { name: string; obj_id: string } | { name: string; base64: string }

/**
 * The `files` of `ext.build` from bytes the client holds: inline while the total stays within the service's limit;
 * beyond it, the largest files go to the named store through `upload` and are sent by reference (Q22) — without an
 * uploader the build is refused. `byRef` are files already held as FileObjects.
 */
export async function packBuildFiles(files: { name: string; bytes: Uint8Array }[], upload?: AiwsUploader, byRef: { name: string; obj_id: string }[] = []): Promise<AiwsBuildFile[]> {
  let total = files.reduce((n, f) => n + f.bytes.length, 0)
  const uploaded = new Map<string, string>()
  if (total > AIWS_MAX_INLINE_BYTES) {
    if (!upload) throw new AiwsSourceError([{ file: '', severity: 'error', message: `a control's inline files are limited to ${AIWS_MAX_INLINE_BYTES} bytes per build` }])
    for (const f of [...files].sort((a, b) => b.bytes.length - a.bytes.length)) {
      if (total <= AIWS_MAX_INLINE_BYTES) break
      uploaded.set(f.name, await upload(f.name, f.bytes))
      total -= f.bytes.length
    }
  }
  const out: AiwsBuildFile[] = [...byRef]
  for (const f of files) {
    const obj = uploaded.get(f.name)
    out.push(obj ? { name: f.name, obj_id: obj } : { name: f.name, base64: base64(f.bytes) })
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

/** The `files` of `ext.build`: FileObjects by reference, everything else read over the file service and sent inline
 * (or, past the inline limit, uploaded through `upload`). */
export async function buildFiles(nfsp: NfspClient, files: AiwsSourceFile[], upload?: AiwsUploader): Promise<AiwsBuildFile[]> {
  const byRef: { name: string; obj_id: string }[] = []
  const inline: { name: string; bytes: Uint8Array }[] = []
  for (const f of files) {
    if (f.obj_id?.startsWith('cyfile:')) { byRef.push({ name: f.name, obj_id: f.obj_id }); continue }
    if (!f.node_id) throw new AiwsSourceError([{ file: f.name, severity: 'error', message: 'the file service did not name this file' }])
    inline.push({ name: f.name, bytes: new Uint8Array(await (await nfsp.readFile(f.node_id)).arrayBuffer()) })
  }
  return packBuildFiles(inline, upload, byRef)
}

// ---- component.json pre-check (the service's composer is authoritative; this catches the usual mistakes early)

const OUTPUT_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
const OUTPUT_TYPES = ['text', 'number', 'boolean', 'record', 'json']
const COMPONENT_KEYS = ['manifest_version', 'ident', 'kind', 'title', 'description', 'host_api', 'accepts', 'allow_no_source', 'default_size', 'config_schema', 'bindings', 'entry', 'assets', 'catalog', 'agent', 'deps', 'events', 'actions', 'on_bind', 'on_init_control', 'outputs']
const SCHEMA_KEYWORDS = ['type', 'enum', 'default', 'required', 'title', 'description', 'minimum', 'maximum', 'minLength', 'maxLength', 'properties', 'items']
const NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/
const DID = /^did:[a-z0-9]+:[^/#\s]+$/
const BINDING = /^[a-z][a-z0-9_]{0,31}$/
const IDENT = /^did:[a-z0-9]+:[^/#\s]+#[a-z0-9][a-z0-9._-]{0,63}$/
const V2_HINT = 'needs manifest_version 2 (raise it in component.json)'
const V3_HINT = 'needs manifest_version 3 (raise it in component.json)'
const V4_HINT = 'needs manifest_version 4 (raise it in component.json)'
const V5_HINT = 'needs manifest_version 5 (raise it in component.json)'
const EVENT_PARAM_TYPES = ['string', 'number', 'boolean', 'object', 'entity']
const ITEM_KINDS = ['text', 'value', 'metric', 'bar', 'list', 'badge']
const ITEM_KEYS = ['kind', 'text', 'label', 'bind', 'by', 'format', 'limit']
const ACTION_COMMANDS = ['open_source', 'activate_editor', 'open_definition']
const INSPECTOR_KINDS = ['text', 'number', 'select', 'boolean', 'color']

/** What another control declares (the `events` names of its component.json), `undefined` when it is not at hand:
 * whether a composite's slot children raise an event can be judged only then (otherwise the build judges it). */
export type AiwsCellEvents = (ident: string) => string[] | undefined

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

/** Problems of an HTML control's `outputs` (manifest 5): `{ <name>: { type, title?, description?, from? } }`, what a
 * front-end macro may read from this control by name; the service applies the same rules. */
export function outputProblems(outputs: unknown): string[] {
  if (!isRecord(outputs) || Object.keys(outputs).length > 16) return ['outputs must be an object of at most 16 names']
  const text = (v: unknown, max: number) => v === undefined || (typeof v === 'string' && [...v].length <= max)
  return Object.entries(outputs).flatMap(([name, output]) => {
    const at = `outputs.${name}`
    if (!OUTPUT_NAME.test(name) || !isRecord(output)) return [`${at}: a name and { type, title?, description?, from? }`]
    const extra = Object.keys(output).find((k) => !['type', 'title', 'description', 'from'].includes(k))
    if (extra) return [`${at}: unknown key ${extra}`]
    if (!OUTPUT_TYPES.includes(output.type as string)) return [`${at}: type is one of ${OUTPUT_TYPES.join(', ')}`]
    const from = output.from === undefined || (typeof output.from === 'string' && /^config\..{1,128}$/.test(output.from))
    return text(output.title, 128) && text(output.description, 1000) && from ? [] : [`${at}: title and description are texts, from is config.<key>`]
  })
}

/** A file name of a source folder: a relative path whose parts are non-empty and do not start with `.` (Q23). */
export function isSourcePath(name: string): boolean {
  return name.length > 0 && encoder.encode(name).length <= 255 && !name.includes('\0') && name.split('/').every((seg) => seg.length > 0 && !seg.startsWith('.'))
}

function configProps(configSchema: unknown): Record<string, unknown> {
  const props = isRecord(configSchema) ? configSchema.properties : undefined
  return isRecord(props) ? props : {}
}

/** `{{config.<key>}}` placeholders of a string: each names a property of `config_schema`. */
function configPlaceholders(text: string, at: string, props: Record<string, unknown>, error: (message: string) => void): void {
  for (const m of text.matchAll(/\{\{([^}]*)\}\}/g)) {
    const inner = m[1].trim()
    if (!inner.startsWith('config.')) error(`${at}: only {{config.<key>}} may be used here`)
    else if (!(inner.slice(7) in props)) error(`${at}: {{${inner}}} names no property of config_schema`)
  }
}

/** A render control's `events` (Q26): ≤ 16 names `[a-z][a-z0-9_]{0,31}`, each `{ title?, description?, params? }` with
 * ≤ 16 params `{ type: string | number | boolean | object | entity, required?, description? }`. */
function eventProblems(v: unknown, out: string[]): void {
  if (!isRecord(v)) { out.push('events must be an object { <name>: { title?, description?, params? } }'); return }
  if (Object.keys(v).length > 16) out.push('events: at most 16')
  for (const [name, raw] of Object.entries(v)) {
    const at = `events.${name}`
    if (!BINDING.test(name)) out.push(`${at}: an event name is [a-z][a-z0-9_]{0,31}`)
    if (!isRecord(raw)) { out.push(`${at} must be an object { title?, description?, params? }`); continue }
    for (const [k, x] of Object.entries(raw)) {
      if (k === 'title') { if (typeof x !== 'string' || x.length > 256) out.push(`${at}.title: at most 256 characters`) }
      else if (k === 'description') { if (typeof x !== 'string' || x.length > 4000) out.push(`${at}.description: at most 4000 characters`) }
      else if (k !== 'params') out.push(`${at}: unknown key ${k} (title, description, params)`)
    }
    if (raw.params === undefined) continue
    if (!isRecord(raw.params)) { out.push(`${at}.params must be an object { <param>: { type, required?, description? } }`); continue }
    if (Object.keys(raw.params).length > 16) out.push(`${at}.params: at most 16`)
    for (const [p, spec] of Object.entries(raw.params)) {
      const pat = `${at}.params.${p}`
      if (!BINDING.test(p)) out.push(`${pat}: a param name is [a-z][a-z0-9_]{0,31}`)
      if (!isRecord(spec)) { out.push(`${pat} must be an object { type, required?, description? }`); continue }
      for (const [k, x] of Object.entries(spec)) {
        if (k === 'type') { if (typeof x !== 'string' || !EVENT_PARAM_TYPES.includes(x)) out.push(`${pat}.type: ${EVENT_PARAM_TYPES.join(', ')}`) }
        else if (k === 'required') { if (typeof x !== 'boolean') out.push(`${pat}.required must be a boolean`) }
        else if (k === 'description') { if (typeof x !== 'string' || x.length > 1000) out.push(`${pat}.description: at most 1000 characters`) }
        else out.push(`${pat}: unknown key ${k} (type, required, description)`)
      }
      if (spec.type === undefined) out.push(`${pat}.type required`)
    }
  }
}

function schemaProblems(v: unknown, path: string, out: string[]): void {
  if (!v || typeof v !== 'object' || Array.isArray(v)) { out.push(`${path}: a schema is an object`); return }
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (!SCHEMA_KEYWORDS.includes(k)) { out.push(`${path}/${k}: keyword ${k} is outside the supported subset`); continue }
    if (k === 'properties' && x && typeof x === 'object') for (const [n, s] of Object.entries(x as Record<string, unknown>)) schemaProblems(s, `${path}/properties/${n}`, out)
    if (k === 'items') schemaProblems(x, `${path}/items`, out)
  }
}

/**
 * Check a declarative control's entry file the way `ext.build` does (store/src/ext.rs `check_declarative`): what the
 * interpreter draws (`layout`, `items` / `view.items`, `accent`, `actions`, `inspector`) and, with manifest_version 3,
 * the item `{ kind: "button", label, emit, params? }` raising an event of `events` (`EVENT_UNDECLARED` otherwise;
 * strings in `params` may hold `{{config.<key>}}`). Without `events` the emitted names are not judged.
 */
export function checkDeclarative(text: string, context: { bindings?: unknown; events?: string[]; configSchema?: unknown; manifestVersion?: number } = {}, file = 'declarative.json'): AiwsDiagnostic[] {
  const out: AiwsDiagnostic[] = []
  const error = (message: string, code?: string) => out.push({ file, severity: 'error', message, ...(code ? { code } : {}) })
  const warn = (message: string) => out.push({ file, severity: 'warning', message })
  let o: Record<string, unknown>
  try {
    const parsed = JSON.parse(text) as unknown
    if (!isRecord(parsed)) { error('a declarative definition is a JSON object'); return out }
    o = parsed
  } catch (e) {
    error(e instanceof Error ? e.message : String(e))
    return out
  }
  const bindings = isRecord(context.bindings) ? context.bindings : {}
  const props = configProps(context.configSchema)
  const strings = (v: unknown, at: string): void => {
    if (typeof v === 'string') configPlaceholders(v, at, props, error)
    else if (Array.isArray(v)) v.forEach((x, i) => strings(x, `${at}[${i}]`))
    else if (isRecord(v)) for (const [k, x] of Object.entries(v)) strings(x, `${at}.${k}`)
  }
  const button = (it: Record<string, unknown>, at: string) => {
    if (context.manifestVersion !== undefined && context.manifestVersion < 3) error(`${at}: a button ${V3_HINT}`)
    for (const k of Object.keys(it)) if (!['kind', 'label', 'emit', 'params'].includes(k)) warn(`${at}: key ${k} is ignored by the interpreter`)
    if (typeof it.label !== 'string' || !it.label) error(`${at}.label: the button's text (required)`)
    if (typeof it.emit !== 'string' || !it.emit) error(`${at}.emit: the event the button raises (required)`)
    else if (context.events && !context.events.includes(it.emit)) error(`${at}.emit ${it.emit}: not an event of component.json`, 'EVENT_UNDECLARED')
    if (it.params !== undefined) { if (isRecord(it.params)) strings(it.params, `${at}.params`); else error(`${at}.params must be an object`) }
  }
  const items = (list: unknown, at: string) => {
    if (list === undefined) return
    if (!Array.isArray(list)) { error(`${at} must be an array`); return }
    list.forEach((it, i) => {
      const iat = `${at}[${i}]`
      if (!isRecord(it)) { error(`${iat} must be an object`); return }
      if (it.kind === 'button') { button(it, iat); return }
      if (typeof it.kind !== 'string' || !ITEM_KINDS.includes(it.kind)) error(`${iat}.kind ${JSON.stringify(it.kind)}: one of ${[...ITEM_KINDS, 'button'].join(', ')}`)
      for (const k of Object.keys(it)) if (!ITEM_KEYS.includes(k)) warn(`${iat}: key ${k} is ignored by the interpreter`)
      if (it.format !== undefined && !['text', 'number', 'percent', 'currency'].includes(it.format as string)) error(`${iat}.format ${JSON.stringify(it.format)}: text, number, percent or currency`)
      if (typeof it.bind === 'string' && it.bind.includes('.')) {
        const prefix = it.bind.slice(0, it.bind.indexOf('.'))
        if (prefix !== 'props' && !(prefix in bindings)) warn(`${iat}.bind ${JSON.stringify(it.bind)}: ${prefix} is not a declared binding, so it reads the field ${JSON.stringify(it.bind)} of the main source`)
      }
    })
  }
  for (const [k, v] of Object.entries(o)) {
    if (k === 'layout') { if (v !== 'stack' && v !== 'row') error('layout: stack or row') }
    else if (k === 'items') items(v, 'items')
    else if (k === 'view') items(isRecord(v) ? v.items : undefined, 'view.items')
    else if (k === 'accent') { if (typeof v !== 'string') error('accent must be a colour string') }
    else if (k === 'actions') {
      (Array.isArray(v) ? v : []).forEach((a: unknown, i) => {
        const r = isRecord(a) ? a : {}
        if (typeof r.command !== 'string' || !ACTION_COMMANDS.includes(r.command)) error(`actions[${i}].command: one of ${ACTION_COMMANDS.join(', ')}`)
        if (typeof r.id !== 'string' || typeof r.label !== 'string') error(`actions[${i}] needs id and label`)
      })
    } else if (k === 'inspector') {
      (Array.isArray(v) ? v : []).forEach((f: unknown, i) => {
        const r = isRecord(f) ? f : {}
        if (typeof r.kind !== 'string' || !INSPECTOR_KINDS.includes(r.kind)) error(`inspector[${i}].kind: one of ${INSPECTOR_KINDS.join(', ')}`)
        if (typeof r.key !== 'string' || typeof r.label !== 'string') error(`inspector[${i}] needs key and label`)
      })
    } else warn(`key ${k} is not part of the declarative vocabulary`)
  }
  if (o.items === undefined && o.view === undefined) warn('no items: the control draws nothing')
  return out
}

/** A composite's `composition.json` (K3): what the slots accept and their counts, the layout, the Chrome and the
 * events it re-raises from its children (P2). */
export interface AiwsComposition {
  layout: { algorithm: 'stack' | 'fixed' | 'grid'; direction?: 'column' | 'row'; spacing?: number | string; padding?: number | string | { t?: number; r?: number; b?: number; l?: number }; columns?: number; gap?: number | string }
  slots: Record<string, { accepts?: string[]; min?: number; max?: number; placement?: 'stack' | 'top' | 'bottom' | 'free'; title?: string }>
  chrome?: { background?: string; radius?: number | string; border?: string; title?: { text: string; slot?: string }; empty?: string }
  events?: Record<string, { from: { slot: string; event: string }; title?: string; description?: string }>
}

/**
 * Check a `composition.json` the way `ext.build` does (store/src/ext.rs `check_composition`): `layout` is `stack`,
 * `fixed` or `grid` (`columns` 1…12, `gap`; a grid fills its cells with the slots' children in slot order, so its slots
 * take placement `stack` only), at most 16 slots named `[a-z][a-z0-9_]{0,31}` accepting `cell:<ident>`, a view type or
 * `container`, the Chrome's strings, `{{config.<key>}}` naming properties of `config_schema`, and `events`
 * (manifest_version 3) re-raising an event of a slot's children: `EVENT_UNDECLARED` when no `cell:<ident>` of that slot
 * declares it, judged as far as `cellEvents` knows those controls.
 */
export function checkComposition(text: string, configSchema?: unknown, file = AIWS_COMPOSITION_FILE, context: { manifestVersion?: number; cellEvents?: AiwsCellEvents } = {}): AiwsDiagnostic[] {
  const out: AiwsDiagnostic[] = []
  const error = (message: string, code?: string) => out.push({ file, severity: 'error', message, ...(code ? { code } : {}) })
  let o: Record<string, unknown>
  try {
    const parsed = JSON.parse(text) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) { error('a composition is a JSON object { layout, slots, chrome?, events? }'); return out }
    o = parsed as Record<string, unknown>
  } catch (e) {
    error(e instanceof Error ? e.message : String(e))
    return out
  }
  const props = configProps(configSchema)
  const placeholders = (t: string, at: string) => configPlaceholders(t, at, props, error)
  const dimension = (v: unknown, at: string, max: number) => {
    if (typeof v === 'number' && v >= 0 && v <= max) return
    if (typeof v === 'string' && /^\s*\{\{.*\}\}\s*$/.test(v)) { placeholders(v, at); return }
    error(`${at}: a number in [0, ${max}] or {{config.<key>}}`)
  }
  const before4 = context.manifestVersion !== undefined && context.manifestVersion < 4
  for (const k of Object.keys(o)) {
    if (!['layout', 'slots', 'chrome', 'events', 'projections', 'media'].includes(k)) error(`unknown key ${k} (a composition says layout, slots, chrome, events, projections and media)`)
    else if ((k === 'projections' || k === 'media') && before4) error(`${k} ${V4_HINT}`)
  }
  const layout = o.layout as Record<string, unknown> | undefined
  let algorithm = 'stack'
  if (!layout || typeof layout !== 'object') error('layout { algorithm: stack | fixed | grid } required')
  else {
    if (layout.algorithm === 'stack' || layout.algorithm === 'fixed' || layout.algorithm === 'grid') algorithm = layout.algorithm
    else error(`layout.algorithm ${JSON.stringify(layout.algorithm)}: stack, fixed or grid (the algorithms the host ships)`)
    for (const [k, v] of Object.entries(layout)) {
      if (k === 'algorithm') continue
      if ((k === 'direction' || k === 'spacing') && algorithm !== 'stack') { error(`layout.${k} belongs to the stack layout`); continue }
      if ((k === 'columns' || k === 'gap') && algorithm !== 'grid') { error(`layout.${k} belongs to the grid layout`); continue }
      if (k === 'direction') { if (v !== 'column' && v !== 'row') error('layout.direction: column or row') }
      else if (k === 'spacing') dimension(v, 'layout.spacing', 2000)
      else if (k === 'columns') { if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > 12) error('layout.columns: an integer in [1, 12]') }
      else if (k === 'gap') dimension(v, 'layout.gap', 2000)
      else if (k === 'padding') {
        if (v && typeof v === 'object' && !Array.isArray(v)) for (const [side, n] of Object.entries(v)) { if (!['t', 'r', 'b', 'l'].includes(side)) error(`layout.padding.${side}: t, r, b or l`); dimension(n, `layout.padding.${side}`, 2000) }
        else dimension(v, 'layout.padding', 2000)
      } else error(`layout: unknown key ${k}`)
    }
    if (algorithm === 'grid' && layout.columns === undefined) error('layout.columns (1…12) required: the cells of a grid row')
  }
  const slots = (o.slots && typeof o.slots === 'object' && !Array.isArray(o.slots) ? o.slots : null) as Record<string, unknown> | null
  if (!slots) error('slots { <name>: { accepts?, min?, max?, placement? } } required')
  else {
    if (Object.keys(slots).length > 16) error('at most 16 slots')
    for (const [name, raw] of Object.entries(slots)) {
      const at = `slots.${name}`
      if (!BINDING.test(name)) error(`${at}: a slot name is [a-z][a-z0-9_]{0,31}`)
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { error(`${at} must be an object`); continue }
      const slot = raw as Record<string, unknown>
      for (const [k, v] of Object.entries(slot)) {
        if (k === 'accepts') {
          if (!Array.isArray(v) || v.length === 0 || v.length > 32) { error(`${at}.accepts: 1…32 entries (cell:<ident>, a view type, container)`); continue }
          for (const a of v) {
            if (typeof a === 'string' && a.startsWith('cell:')) { if (!IDENT.test(a.slice(5)) || encoder.encode(a.slice(5)).length > 128) error(`${at}.accepts ${JSON.stringify(a)}: cell:<author_did>#<name>`) }
            else if (a !== 'container' && !(typeof a === 'string' && NAME.test(a))) error(`${at}.accepts ${JSON.stringify(a)}: cell:<ident>, a view type or container`)
          }
        } else if (k === 'min') { if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 64) error(`${at}.min: an integer in [0, 64]`) }
        else if (k === 'max') { if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > 1000) error(`${at}.max: an integer in [1, 1000]`) }
        else if (k === 'placement') {
          if (v !== 'stack' && v !== 'top' && v !== 'bottom' && v !== 'free') error(`${at}.placement: stack, top, bottom or free`)
          else if (algorithm === 'fixed' && v !== 'free') error(`${at}.placement: a fixed layout keeps every child where it is (free)`)
          else if (algorithm === 'grid' && v !== 'stack') error(`${at}.placement: a grid fills its cells with the slots' children in slot order (stack)`)
        } else if (k === 'title') { if (typeof v !== 'string' || v.length > 256) error(`${at}.title: at most 256 characters`) }
        else if (k === 'visible') {
          if (before4) { error(`${at}.visible ${V4_HINT}`); continue }
          const vis = v as Record<string, unknown> | null
          if (!isRecord(vis) || vis.from !== 'first_open' || Object.keys(vis).some((x) => x !== 'from' && x !== 'for_ms')) error(`${at}.visible: { from: "first_open", for_ms }`)
          else if (typeof vis.for_ms === 'string') placeholders(vis.for_ms, `${at}.visible.for_ms`)
          else if (!Number.isInteger(vis.for_ms) || (vis.for_ms as number) < 1 || (vis.for_ms as number) > 366 * 86_400_000) error(`${at}.visible.for_ms: milliseconds (≤ a year) or {{config.<key>}}`)
        } else error(`${at}: unknown key ${k}`)
      }
      if (Number.isInteger(slot.min) && Number.isInteger(slot.max) && (slot.min as number) > (slot.max as number)) error(`${at}: min exceeds max`)
    }
  }
  const chrome = o.chrome
  if (chrome !== undefined) {
    if (!chrome || typeof chrome !== 'object' || Array.isArray(chrome)) error('chrome must be an object')
    else for (const [k, v] of Object.entries(chrome as Record<string, unknown>)) {
      const at = `chrome.${k}`
      if (k === 'background' || k === 'border') { if (typeof v === 'string' && v.length <= 64) placeholders(v, at); else error(`${at}: a colour (≤ 64 characters) or {{config.<key>}}`) }
      else if (k === 'radius') dimension(v, at, 200)
      else if (k === 'empty') { if (typeof v === 'string' && v.length <= 1000) placeholders(v, at); else error(`${at}: a text of at most 1000 characters`) }
      else if (k === 'title') {
        const t = v as Record<string, unknown> | null
        if (!t || typeof t !== 'object' || Array.isArray(t)) { error(`${at}: { text, slot? }`); continue }
        for (const [tk, tv] of Object.entries(t)) {
          if (tk === 'text') { if (typeof tv === 'string' && tv.length <= 256) placeholders(tv, 'chrome.title.text'); else error('chrome.title.text: at most 256 characters') }
          else if (tk === 'slot') { if (typeof tv !== 'string' || !slots || !(tv in slots)) error(`chrome.title.slot ${JSON.stringify(tv)}: a slot of this composition`) }
          else error(`chrome.title: unknown key ${tk}`)
        }
        if (typeof t.text !== 'string') error('chrome.title.text required')
      } else error(`chrome: unknown key ${k} (background, radius, border, title, empty)`)
    }
  }
  if (o.events !== undefined) {
    if (context.manifestVersion !== undefined && context.manifestVersion < 3) error(`events ${V3_HINT}`)
    if (!isRecord(o.events)) error('events must be an object { <name>: { from: { slot, event }, title?, description? } }')
    else {
      if (Object.keys(o.events).length > 16) error('events: at most 16')
      for (const [name, raw] of Object.entries(o.events)) {
        const at = `events.${name}`
        if (!BINDING.test(name)) error(`${at}: an event name is [a-z][a-z0-9_]{0,31}`)
        if (!isRecord(raw)) { error(`${at} must be an object { from: { slot, event }, title?, description? }`); continue }
        for (const [k, v] of Object.entries(raw)) {
          if (k === 'title') { if (typeof v !== 'string' || v.length > 256) error(`${at}.title: at most 256 characters`) }
          else if (k === 'description') { if (typeof v !== 'string' || v.length > 4000) error(`${at}.description: at most 4000 characters`) }
          else if (k === 'on') {
            // (manifest 4) what the event does when the instance binds no handler of its own
            const list = Array.isArray(v) ? v : [v]
            if (before4) error(`${at}.on ${V4_HINT}`)
            else if (list.length === 0 || list.length > 4 || list.some((h) => !isRecord(h) || !['write', 'wish', 'open', 'notify'].includes(String(h.kind)))) error(`${at}.on: a handler (write, wish, open, notify) or 1…4 of them`)
          }
          else if (k !== 'from') error(`${at}: unknown key ${k} (from, title, description, on)`)
        }
        const from = raw.from
        if (!isRecord(from)) { error(`${at}.from { slot, event } required: the child event it re-raises`); continue }
        // (manifest 4) a press on a role of a projection's template raises it
        if (from.projection !== undefined) {
          if (before4) { error(`${at}.from.projection ${V4_HINT}`); continue }
          const projections = isRecord(o.projections) ? o.projections : {}
          if (typeof from.projection !== 'string' || !(from.projection in projections)) error(`${at}.from.projection ${JSON.stringify(from.projection)}: a projection of this composition`)
          if (from.role !== undefined && !(typeof from.role === 'string' && BINDING.test(from.role))) error(`${at}.from.role: a role name of its template`)
          for (const k of Object.keys(from)) if (k !== 'projection' && k !== 'role') error(`${at}.from: unknown key ${k} (projection, role)`)
          continue
        }
        for (const k of Object.keys(from)) if (k !== 'slot' && k !== 'event') error(`${at}.from: unknown key ${k} (slot, event)`)
        const event = typeof from.event === 'string' && BINDING.test(from.event) ? from.event : undefined
        if (!event) error(`${at}.from.event: an event name [a-z][a-z0-9_]{0,31}`)
        const slot = typeof from.slot === 'string' && slots ? slots[from.slot] : undefined
        if (!isRecord(slot)) { error(`${at}.from.slot ${JSON.stringify(from.slot)}: a slot of this composition`); continue }
        if (!event) continue
        const cells = (Array.isArray(slot.accepts) ? slot.accepts : []).filter((a): a is string => typeof a === 'string' && a.startsWith('cell:')).map((a) => a.slice(5))
        if (cells.length === 0) { error(`${at}: slot ${from.slot} accepts no cell:<ident>, so no control there declares ${event}`, 'EVENT_UNDECLARED'); continue }
        const declared = cells.map((ident) => context.cellEvents?.(ident))
        if (declared.every((names) => names !== undefined && !names.includes(event))) error(`${at}: no control slot ${from.slot} accepts (${cells.join(', ')}) declares the event ${event}`, 'EVENT_UNDECLARED')
      }
    }
  }
  if (o.projections !== undefined && !before4) {
    if (!isRecord(o.projections) || Object.keys(o.projections).length > 8) error('projections: at most 8 of name → { source, template, layout }')
    else for (const [name, raw] of Object.entries(o.projections)) {
      const at = `projections.${name}`
      if (!BINDING.test(name)) error(`${at}: a projection name is [a-z][a-z0-9_]{0,31}`)
      if (!isRecord(raw)) { error(`${at} must be an object`); continue }
      for (const k of Object.keys(raw)) if (!['source', 'mark', 'template', 'layout', 'placement', 'max_items'].includes(k)) error(`${at}: unknown key ${k} (source, mark, template, layout, placement, max_items)`)
      const src = raw.source
      const kind = isRecord(src) ? src.kind : undefined
      if (!isRecord(src) || !['records', 'members', 'counts', 'viewer'].includes(String(kind)) || (kind !== 'viewer' && typeof src.binding !== 'string') || (kind === 'counts' && typeof src.field !== 'string')) {
        error(`${at}.source: { kind: records | members | counts | viewer, binding (a binding name), field? (counts) }`)
      }
      const nodes = isRecord(raw.template) && Array.isArray(raw.template.nodes) ? raw.template.nodes : null
      if (!nodes || nodes.length === 0 || nodes.length > 32) error(`${at}.template: { nodes: [1…32 of { id, view: label | shape | asset, box?, config?, when?, role? }] }`)
      else nodes.forEach((n, i) => {
        if (!isRecord(n) || typeof n.id !== 'string' || !BINDING.test(n.id)) error(`${at}.template.nodes[${i}].id: a name [a-z][a-z0-9_]{0,31}`)
        else if (!['label', 'shape', 'asset'].includes(String(n.view))) error(`${at}.template.nodes[${i}].view: label, shape or asset`)
      })
      const lay = raw.layout
      if (!isRecord(lay) || (lay.algorithm !== 'list' && lay.algorithm !== 'grid') || !isRecord(lay.item) || lay.item.h === undefined) error(`${at}.layout: { algorithm: list | grid, columns? (grid), gap?, item: { w?, h } }`)
      else if (lay.algorithm === 'grid' && lay.columns === undefined) error(`${at}.layout.columns required (grid)`)
      if (raw.placement !== undefined && !['top', 'stack', 'bottom'].includes(String(raw.placement))) error(`${at}.placement: top, stack or bottom`)
    }
  }
  if (o.media !== undefined && !before4) {
    const m = o.media
    if (!isRecord(m) || typeof m.slot !== 'string' || !slots || !(m.slot in slots) || typeof m.anchor !== 'string' || (Object.keys(props).length > 0 && !(m.anchor in props))) {
      error('media: { slot (a slot of this composition), anchor (a config property), loop? (a config property) }')
    }
  }
  return out
}

/**
 * Check a `component.json` text against the files of its directory (and its declarative file or composition when
 * `readText` gives the entry's text; `cellEvents` says what other controls declare, for a composite's re-raised
 * events). Errors make a build fail; warnings do not.
 */
export function checkComponent(text: string, fileNames: string[], readText?: (name: string) => string | undefined, cellEvents?: AiwsCellEvents): AiwsDiagnostic[] {
  const out: AiwsDiagnostic[] = []
  const f = AIWS_COMPONENT_FILE
  const error = (message: string) => out.push({ file: f, severity: 'error', message })
  let c: Record<string, unknown>
  try {
    const parsed = JSON.parse(text) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) { error('must be a JSON object'); return out }
    c = parsed as Record<string, unknown>
  } catch (e) {
    error(e instanceof Error ? e.message : String(e))
    return out
  }
  for (const k of Object.keys(c)) if (!COMPONENT_KEYS.includes(k)) error(`unknown key ${k}`)
  const mv = c.manifest_version
  const version = typeof mv === 'number' && Number.isInteger(mv) && mv >= 1 ? mv : 0
  // (manifest 4, H2) actions the host offers before the control runs
  if (c.actions !== undefined) {
    if (version > 0 && version < 4) error(`actions ${V4_HINT}`)
    else if (!Array.isArray(c.actions) || c.actions.length > 16) error('actions: at most 16 of { id, title, icon?, modes?, needs?, run }')
    else c.actions.forEach((a, i) => {
      if (!isRecord(a) || typeof a.id !== 'string' || !BINDING.test(a.id) || typeof a.title !== 'string' || !a.title) error(`actions[${i}]: { id, title, run } (id a name [a-z][a-z0-9_]{0,31})`)
      else {
        const run = Array.isArray(a.run) ? a.run : [a.run]
        if (run.length === 0 || run.length > 4 || run.some((h) => !isRecord(h) || !['write', 'wish', 'open', 'notify', 'config', 'forward'].includes(String(h.kind)))) error(`actions[${i}].run: a handler (write, wish, open, notify, config, forward) or 1…4 of them`)
      }
    })
  }
  if (!version) error(`manifest_version (1…${AIWS_MANIFEST_VERSION}) required`)
  else if (version > AIWS_MANIFEST_VERSION) error(`manifest_version ${mv} is newer than this client reads (${AIWS_MANIFEST_VERSION})`)
  const before3 = version > 0 && version < 3
  const ident = c.ident as Record<string, unknown> | undefined
  let self = ''
  if (!ident || typeof ident !== 'object') error('ident { author_did, name } required')
  else {
    if (typeof ident.author_did !== 'string' || !DID.test(ident.author_did)) error('ident.author_did must be a DID (did:<method>:<id>)')
    if (typeof ident.name !== 'string' || !NAME.test(ident.name)) error('ident.name must be [a-z0-9][a-z0-9._-]{0,63}')
    if (typeof ident.author_did === 'string' && typeof ident.name === 'string') {
      self = `${ident.author_did}#${ident.name}`
      if (encoder.encode(self).length > 128) error('an identity is at most 128 bytes')
    }
  }
  const composite = c.kind === 'composite'
  if (c.kind !== 'declarative' && c.kind !== 'html' && !composite) error('kind must be declarative, html or composite')
  if (composite && version === 1) error(`kind composite ${V2_HINT}`)
  if (composite) for (const k of ['accepts', 'allow_no_source']) if (c[k] !== undefined) error(`${k}: a composite is a container of Blocks, not a Cell showing data`)
  if (typeof c.title !== 'string' || !c.title || c.title.length > 256) error('title: 1…256 characters')
  if (c.config_schema !== undefined) { const p: string[] = []; schemaProblems(c.config_schema, 'config_schema', p); p.forEach(error) }
  if (c.bindings !== undefined) {
    if (!c.bindings || typeof c.bindings !== 'object') error('bindings must be an object')
    else for (const [n, d] of Object.entries(c.bindings as Record<string, unknown>)) {
      if (!BINDING.test(n) || n === 'props') error(`binding name ${n}: [a-z][a-z0-9_]{0,31}, not props`)
      if (!isRecord(d)) { error(`binding ${n} must be an object`); continue }
      for (const k of Object.keys(d)) if (!['accepts', 'required', 'many', 'schema_id', 'title', 'description'].includes(k)) error(`binding ${n}: unknown key ${k}`)
      if (d.many !== undefined && typeof d.many !== 'boolean') error(`binding ${n}.many: true or false`)
      if (d.schema_id !== undefined && (typeof d.schema_id !== 'string' || !d.schema_id || d.schema_id.length > 128)) error(`binding ${n}.schema_id: a schema id such as buckyos.todo@1`)
    }
  }
  // (manifest 5) what the composite binds when placed: its steps, against its bindings and actions
  if (c.outputs !== undefined) {
    if (version > 0 && version < 5) error(`outputs ${V5_HINT}`)
    else if (c.kind !== 'html') error("outputs: an HTML control answers them (aiws.on('output'))")
    else outputProblems(c.outputs).forEach(error)
  }
  if (c.on_bind !== undefined || c.on_init_control !== undefined) {
    if (version > 0 && version < 5) error(`on_bind / on_init_control ${V5_HINT}`)
    else if (c.kind === 'html') {
      // (host API 5) the control's behavior.js decides: aiws.on('bind') / aiws.on('init_control')
      for (const [k, ev] of [['on_bind', 'bind'], ['on_init_control', 'init_control']] as const) {
        if (c[k] !== undefined && c[k] !== 'script') error(`${k}: an HTML control writes "script" (its behavior.js handles aiws.on('${ev}'))`)
      }
      if (!(typeof c.host_api === 'number' && c.host_api >= 5)) error('on_bind / on_init_control "script": aiws.on(\'bind\') / aiws.on(\'init_control\') need host_api 5')
    } else if (c.kind !== 'composite') error('on_bind / on_init_control: declared steps are for a composite, "script" for an HTML control')
    else {
      const actionIds = Array.isArray(c.actions) ? c.actions.filter(isRecord).map((a) => String(a.id)) : []
      checkBindSteps(c.on_bind, c.on_init_control, isRecord(c.bindings) ? c.bindings as Record<string, BindingDecl> : {}, actionIds).forEach(error)
    }
  }
  if (c.deps !== undefined) {
    if (!Array.isArray(c.deps) || c.deps.length > 32) error('deps: at most 32 identities <author_did>#<name>')
    else if (c.deps.length > 0 && version === 1) error(`deps ${V2_HINT}`)
    else {
      const seen = new Set<string>()
      for (const d of c.deps) {
        if (typeof d !== 'string' || !IDENT.test(d)) error(`deps: ${JSON.stringify(d)} is not an identity <author_did>#<name>`)
        else if (d === self) error('deps: a control cannot depend on itself')
        else if (seen.has(d)) error(`deps lists ${d} twice`)
        seen.add(String(d))
      }
    }
  }
  let events: string[] = []
  if (c.events !== undefined) {
    if (composite) error('events: a composite declares its events in composition.json (events.<name>.from re-raises an event of a child)')
    else if (before3) error(`events ${V3_HINT}`)
    else { const p: string[] = []; eventProblems(c.events, p); p.forEach(error) }
    if (!composite && isRecord(c.events)) events = Object.keys(c.events)
  }
  const has = (n: unknown) => typeof n === 'string' && fileNames.includes(n)
  const named = new Set([f])
  if (c.kind === 'html') {
    const e = c.entry as Record<string, unknown> | undefined
    if (!e || typeof e !== 'object' || typeof e.html !== 'string') error('entry must be { html, css?, js? }')
    else for (const [k, n] of Object.entries(e)) { if (!has(n)) error(`entry.${k} ${JSON.stringify(n)} is not in the directory`); else named.add(String(n)) }
    if (c.host_api !== undefined && (!Number.isInteger(c.host_api) || Number(c.host_api) < 2 || Number(c.host_api) > AIWS_HTML_API_VERSION)) error(`host_api: the HTML Block host speaks API 2 to ${AIWS_HTML_API_VERSION}`)
    else if (typeof c.host_api === 'number' && c.host_api >= 5 && version < 5) error(`host_api ${c.host_api} ${V5_HINT}`)
    else if (c.host_api === 4 && version < 4) error(`host_api 4 ${V4_HINT}`)
    else if (c.host_api === 3 && before3) error(`host_api 3 ${V3_HINT}`)
    if (events.length > 0 && !(typeof c.host_api === 'number' && c.host_api >= 3)) out.push({ file: f, severity: 'warning', message: 'events: an HTML control raises them with aiws.emit, which is host API 3 (set host_api to 3 or later)' })
  } else if (c.kind === 'declarative' || composite) {
    if (!has(c.entry)) error(`entry ${JSON.stringify(c.entry)} is not in the directory`)
    else {
      named.add(String(c.entry))
      const entryText = readText?.(String(c.entry))
      const manifestVersion = version || undefined
      if (entryText !== undefined && composite) out.push(...checkComposition(entryText, c.config_schema, String(c.entry), { manifestVersion, cellEvents }))
      else if (entryText !== undefined) out.push(...checkDeclarative(entryText, { bindings: c.bindings, events, configSchema: c.config_schema, manifestVersion }, String(c.entry)))
    }
    if (composite && c.host_api !== undefined) error('host_api: a composite runs no code of its own (its layout and chrome are the host\'s)')
    if (!composite && c.host_api !== undefined && c.host_api !== AIWS_DECLARATIVE_API_VERSION) error(`host_api: the declarative interpreter is version ${AIWS_DECLARATIVE_API_VERSION}`)
  }
  for (const a of Array.isArray(c.assets) ? c.assets : []) { if (!has(a)) error(`asset ${JSON.stringify(a)} is not in the directory`); else named.add(String(a)) }
  if (c.agent !== undefined) { if (!has(c.agent)) error(`agent ${JSON.stringify(c.agent)} is not in the directory`); else named.add(String(c.agent)) }
  for (const n of fileNames) {
    if (!isSourcePath(n)) out.push({ file: n, severity: 'error', message: 'a file of a source directory: a relative path whose parts do not start with \'.\'' })
    else if (!named.has(n)) out.push({ file: n, severity: 'warning', message: 'not named by component.json: kept in the source snapshot only' })
  }
  return out
}

/** The identities a composition's slots accept as `cell:<ident>`. */
export function slotCells(composition: AiwsComposition): string[] {
  const out = new Set<string>()
  for (const slot of Object.values(composition.slots ?? {})) for (const a of slot.accepts ?? []) if (a.startsWith('cell:')) out.add(a.slice(5))
  return [...out].sort()
}

// ---- bundles (exports, the `aiws` sub-package of a PIKG)

/** Read an AIWS manifest of any supported version as the current one (Q19); a newer one is refused. */
export function compatManifest(value: unknown): AiwsManifest {
  if (!value || typeof value !== 'object') throw new AiwsSourceError([{ file: AIWS_MANIFEST_FILE, severity: 'error', message: 'must be a JSON object' }])
  const m = value as Record<string, unknown>
  const version = m.manifest_version
  if (typeof version !== 'number' || version < 1) throw new AiwsSourceError([{ file: AIWS_MANIFEST_FILE, severity: 'error', message: 'manifest_version required' }])
  if (version > AIWS_MANIFEST_VERSION) throw new AiwsSourceError([{ file: AIWS_MANIFEST_FILE, severity: 'error', message: `manifest_version ${version} needs a newer client (this one reads ${AIWS_MANIFEST_VERSION})` }])
  if (m.purpose !== 'aiws') throw new AiwsSourceError([{ file: AIWS_MANIFEST_FILE, severity: 'error', message: 'purpose must be aiws' }])
  if (!Array.isArray(m.controls)) throw new AiwsSourceError([{ file: AIWS_MANIFEST_FILE, severity: 'error', message: 'controls must be an array' }])
  for (const [kind, supported] of Object.entries({ html: AIWS_HTML_API_VERSION, declarative: AIWS_DECLARATIVE_API_VERSION })) {
    const api = (m.host_api as Record<string, unknown> | undefined)?.[kind]
    if (typeof api === 'number' && api > supported) throw new AiwsSourceError([{ file: AIWS_MANIFEST_FILE, severity: 'error', message: `${kind} host_api ${api} needs a newer client (this one reads ${supported})` }])
  }
  return { manifest_version: version, purpose: 'aiws', host_api: (m.host_api as Record<string, number>) ?? {}, controls: m.controls as AiwsManifestControl[], workspace_templates: Array.isArray(m.workspace_templates) ? m.workspace_templates : [] }
}

const TEMPLATE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
/** A template's `meta`: anything its author keeps with it, a JSON object of at most this many bytes of JSON text (the
 * service's `MAX_META_BYTES`); never read by the service. */
const AIWS_TEMPLATE_META_BYTES = 4096

/** Where a Workspace template's files sit in a bundle: `templates/<id>/` (`snapshot.json`, `objects/`, `chunks/`,
 * `permissions.json`, and a scene template's `schemas/`). */
export function templateDir(id: string): string {
  return `templates/${id}/`
}

/** The content digest of a Workspace template (its manifest `digest`): the files under `templates/<id>/`, named
 * relative to that folder, digested as a control's. */
export async function aiwsTemplateDigest(files: Iterable<[string, Uint8Array]>, id: string): Promise<string> {
  const dir = templateDir(id)
  const own: [string, Uint8Array][] = []
  for (const [path, bytes] of files) if (path.startsWith(dir)) own.push([path.slice(dir.length), bytes])
  return aiwsContentDigest(own)
}

/** The shape of a `workspace_templates` item (schemas/template.schema.json); `controls` are the manifest's identities. */
function templateProblems(t: unknown, controls: Set<string>): string[] {
  if (!isRecord(t)) return ['a template is an object { id, title, snapshot, digest, requires, description?, params?, reset?, meta? }']
  const out: string[] = []
  for (const k of Object.keys(t)) if (!['id', 'title', 'description', 'snapshot', 'digest', 'requires', 'params', 'reset', 'meta', 'category', 'data'].includes(k)) out.push(`unknown key ${k}`)
  // a scene template's data (manifest 7): its shape here, its schema documents by the service (store/src/scene.rs)
  if (t.data !== undefined) {
    if (t.category !== 'workspace') out.push('data: only a workspace template takes data')
    if (!isRecord(t.data) || typeof t.data.schema !== 'string' || !/^https:\/\/[^\s#]+$/.test(t.data.schema)) out.push('data: { schema: <https URL of a schema document>, schema_obj_id?, wizard?, bindings? }')
    else for (const k of Object.keys(t.data)) if (!['schema', 'schema_obj_id', 'wizard', 'bindings'].includes(k)) out.push(`data: unknown key ${k}`)
  }
  if (t.category !== undefined && !['workspace', 'canvas', 'paper'].includes(t.category as string)) out.push('category: workspace, canvas or paper')
  if (t.meta !== undefined && (!isRecord(t.meta) || encoder.encode(JSON.stringify(t.meta)).length > AIWS_TEMPLATE_META_BYTES)) out.push(`meta: a JSON object of at most ${AIWS_TEMPLATE_META_BYTES} bytes (its JSON text)`)
  if (typeof t.id !== 'string' || !TEMPLATE_ID.test(t.id)) out.push('id: [a-z0-9][a-z0-9-]{0,63}')
  else if (t.snapshot !== `${templateDir(t.id)}snapshot.json`) out.push(`snapshot must be ${templateDir(t.id)}snapshot.json`)
  if (typeof t.title !== 'string' || !t.title || t.title.length > 256) out.push('title: 1…256 characters')
  if (t.description !== undefined && (typeof t.description !== 'string' || t.description.length > 4000)) out.push('description: at most 4000 characters')
  if (typeof t.digest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(t.digest)) out.push('digest: sha256:<64 hex digits>')
  const requires = t.requires
  if (!isRecord(requires)) out.push('requires { host_api?, controls } required')
  else {
    for (const k of Object.keys(requires)) if (k !== 'host_api' && k !== 'controls') out.push(`requires: unknown key ${k}`)
    if (requires.host_api !== undefined) {
      if (!isRecord(requires.host_api)) out.push('requires.host_api must be an object { html?, declarative? }')
      else for (const [k, v] of Object.entries(requires.host_api)) if ((k !== 'html' && k !== 'declarative') || !Number.isInteger(v) || (v as number) < 1) out.push(`requires.host_api.${k}: html or declarative, a positive integer`)
    }
    if (!Array.isArray(requires.controls) || requires.controls.length > 256) out.push('requires.controls: at most 256 identities')
    else {
      const seen = new Set<unknown>()
      for (const ident of requires.controls) {
        if (typeof ident !== 'string' || !controls.has(ident)) out.push(`requires.controls: ${JSON.stringify(ident)} is not a control of this manifest`)
        else if (seen.has(ident)) out.push(`requires.controls lists ${ident} twice`)
        seen.add(ident)
      }
    }
  }
  if (t.params !== undefined) {
    if (!isRecord(t.params) || Object.keys(t.params).length > 32) out.push('params: an object of at most 32 { type, title?, default? }')
    else for (const [name, p] of Object.entries(t.params)) {
      const at = `params.${name}`
      if (!BINDING.test(name)) out.push(`${at}: a param name is [a-z][a-z0-9_]{0,31}`)
      if (!isRecord(p)) { out.push(`${at} must be an object { type, title?, default? }`); continue }
      for (const [k, v] of Object.entries(p)) {
        if (k === 'type') { if (v !== 'string' && v !== 'number' && v !== 'boolean') out.push(`${at}.type: string, number or boolean`) }
        else if (k === 'title') { if (typeof v !== 'string' || v.length > 256) out.push(`${at}.title: at most 256 characters`) }
        else if (k === 'default') { if (!['string', 'number', 'boolean'].includes(typeof v)) out.push(`${at}.default: a string, number or boolean`) }
        else out.push(`${at}: unknown key ${k} (type, title, default)`)
      }
      if (p.type === undefined) out.push(`${at}.type required`)
    }
  }
  if (t.reset !== undefined) {
    const tables = isRecord(t.reset) ? t.reset.tables : undefined
    if (!isRecord(t.reset) || Object.keys(t.reset).some((k) => k !== 'tables')) out.push('reset: { tables }')
    else if (tables !== undefined && (!Array.isArray(tables) || tables.length > 64 || new Set(tables).size !== tables.length || tables.some((x) => typeof x !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(x)))) out.push('reset.tables: at most 64 distinct table ids')
  }
  return out
}

/** Verify a bundle the way an installer does: manifest, each control's digest and component.json, each Workspace
 * template's shape, snapshot and digest, no stray files. */
export async function verifyBundle(files: Map<string, Uint8Array>): Promise<{ manifest: AiwsManifest; diagnostics: AiwsDiagnostic[] }> {
  const raw = files.get(AIWS_MANIFEST_FILE)
  if (!raw) throw new AiwsSourceError([{ file: AIWS_MANIFEST_FILE, severity: 'error', message: 'missing' }])
  let parsed: unknown
  try { parsed = JSON.parse(decoder.decode(raw)) } catch (e) { throw new AiwsSourceError([{ file: AIWS_MANIFEST_FILE, severity: 'error', message: String(e) }]) }
  const manifest = compatManifest(parsed)
  const diagnostics: AiwsDiagnostic[] = []
  const templates = manifest.workspace_templates
  if (templates.length > 0 && manifest.manifest_version < 3) diagnostics.push({ file: AIWS_MANIFEST_FILE, severity: 'error', message: `Workspace templates need manifest_version 3 (raise it in ${AIWS_MANIFEST_FILE})` })
  if (templates.length > 32) diagnostics.push({ file: AIWS_MANIFEST_FILE, severity: 'error', message: 'at most 32 Workspace templates' })
  if (manifest.controls.length === 0 && templates.length === 0) diagnostics.push({ file: AIWS_MANIFEST_FILE, severity: 'error', message: 'lists no control' })
  // what the bundle's controls declare: a composite's re-raised events are judged against them
  const declared = new Map<string, string[]>()
  for (const c of manifest.controls) {
    const component = typeof c.dir === 'string' ? files.get(`${c.dir}${AIWS_COMPONENT_FILE}`) : undefined
    try {
      const comp = component ? JSON.parse(decoder.decode(component)) as unknown : undefined
      if (isRecord(comp)) declared.set(c.ident, isRecord(comp.events) ? Object.keys(comp.events) : [])
    } catch { /* reported below */ }
  }
  const dirs = new Set<string>()
  for (const c of manifest.controls) {
    if (typeof c.dir !== 'string' || !/^controls\/[a-z0-9][a-z0-9._-]{0,70}\/$/.test(c.dir) || dirs.has(c.dir)) { diagnostics.push({ file: AIWS_MANIFEST_FILE, severity: 'error', message: `control ${c.ident}: bad or repeated dir` }); continue }
    dirs.add(c.dir)
    const own: [string, Uint8Array][] = [...files].filter(([p]) => p.startsWith(c.dir)).map(([p, b]) => [p.slice(c.dir.length), b])
    if (await aiwsContentDigest(own) !== c.digest) diagnostics.push({ file: c.dir, severity: 'error', message: 'the files do not match the manifest digest' })
    const component = own.find(([n]) => n === AIWS_COMPONENT_FILE)
    if (!component) { diagnostics.push({ file: `${c.dir}${AIWS_COMPONENT_FILE}`, severity: 'error', message: 'missing' }); continue }
    const text = (name: string) => { const hit = own.find(([n]) => n === name); return hit ? decoder.decode(hit[1]) : undefined }
    for (const d of checkComponent(decoder.decode(component[1]), own.map(([n]) => n), text, (ident) => declared.get(ident))) diagnostics.push({ ...d, file: `${c.dir}${d.file}` })
    try {
      const comp = JSON.parse(decoder.decode(component[1])) as { ident?: { author_did?: string; name?: string }; kind?: string; deps?: string[] }
      if (`${comp.ident?.author_did}#${comp.ident?.name}` !== c.ident || comp.kind !== c.kind) diagnostics.push({ file: c.dir, severity: 'error', message: 'ident and kind must match its component.json' })
      if (JSON.stringify([...(comp.deps ?? [])].sort()) !== JSON.stringify([...(c.deps ?? [])].sort())) diagnostics.push({ file: c.dir, severity: 'error', message: 'deps must match its component.json' })
    } catch { /* reported above */ }
  }
  // what a control builds on travels with it (P1): every dependency is another control of the bundle
  const idents = new Set(manifest.controls.map((c) => c.ident))
  for (const c of manifest.controls) for (const d of c.deps ?? []) if (!idents.has(d)) diagnostics.push({ file: AIWS_MANIFEST_FILE, severity: 'error', message: `${c.ident} depends on ${d}, which the bundle does not carry` })
  // a template is a snapshot under templates/<id>/ needing controls of the same manifest (Q32)
  for (const [i, t] of templates.entries()) {
    const label = isRecord(t) && typeof t.id === 'string' ? `template ${t.id}` : `workspace_templates[${i}]`
    for (const p of templateProblems(t, idents)) diagnostics.push({ file: AIWS_MANIFEST_FILE, severity: 'error', message: `${label}: ${p}` })
    if (isRecord(t) && (t.category === undefined) !== (manifest.manifest_version < 6)) diagnostics.push({ file: AIWS_MANIFEST_FILE, severity: 'error', message: `${label}: category (workspace, canvas or paper) is required from manifest_version 6 and unknown before it` })
    if (isRecord(t) && t.data !== undefined && manifest.manifest_version < 7) diagnostics.push({ file: AIWS_MANIFEST_FILE, severity: 'error', message: `${label}: data needs manifest_version 7` })
    if (!isRecord(t) || typeof t.id !== 'string' || !TEMPLATE_ID.test(t.id)) continue
    const dir = templateDir(t.id)
    if (dirs.has(dir)) { diagnostics.push({ file: AIWS_MANIFEST_FILE, severity: 'error', message: `${label} is listed twice` }); continue }
    dirs.add(dir)
    const snapshot = files.get(`${dir}snapshot.json`)
    let format: unknown
    try { format = snapshot ? (JSON.parse(decoder.decode(snapshot)) as { format?: unknown }).format : undefined } catch { format = undefined }
    if (!snapshot) diagnostics.push({ file: `${dir}snapshot.json`, severity: 'error', message: 'missing' })
    else if (format !== AIWS_TEMPLATE_FORMAT) diagnostics.push({ file: `${dir}snapshot.json`, severity: 'error', message: `not a template snapshot (format ${AIWS_TEMPLATE_FORMAT})` })
    if (await aiwsTemplateDigest(files, t.id) !== t.digest) diagnostics.push({ file: dir, severity: 'error', message: 'the files do not match the template digest' })
  }
  for (const p of files.keys()) if (p !== AIWS_MANIFEST_FILE && ![...dirs].some((d) => p.startsWith(d))) diagnostics.push({ file: p, severity: 'error', message: 'belongs to no control or template of the manifest' })
  return { manifest, diagnostics }
}

/** The bundle of Workspace definitions (`ext.export`): the manifest plus every file's bytes. */
export async function exportBundle(client: AiwsExtRpc, workspaceId: string, entityIds: string[], fetchAsset: (workspaceId: string, objId: string) => Promise<Uint8Array>): Promise<AiwsBundle & { controls: Record<string, unknown>[] }> {
  const r = await client.extExport(workspaceId, entityIds, 'package')
  const files = new Map<string, Uint8Array>()
  files.set(AIWS_MANIFEST_FILE, encoder.encode(`${JSON.stringify(r.manifest, null, 2)}\n`))
  for (const f of r.files) files.set(f.path, f.text !== undefined ? encoder.encode(f.text) : await fetchAsset(workspaceId, String(f.obj_id)))
  return { manifest: compatManifest(r.manifest), files, controls: r.controls }
}

// ---- the home folder over NFSP

/** The entry `name` of a folder, found with a filtered listing (no request fails for a missing name). */
async function child(nfsp: NfspClient, folder: WireRef | string, name: string) {
  const glob = /[*?[\]\\]/.test(name) ? undefined : name
  const page = await nfsp.list(typeof folder === 'string' ? folder : { ref: folder }, { limit: glob ? 10 : 1000, ...(glob ? { filter: { name_glob: glob } } : {}) }, ['base', 'ident'])
  return page.entries.find((e) => e.name === name)
}

/** Make sure a folder exists, creating each missing level below the realm root (`/home`); answers its ref. Levels
 * are looked up by listing their parent, so a missing one is not a failed request. */
export async function ensureFolder(nfsp: NfspClient, path: string): Promise<WireRef> {
  const parts = path.split('/').filter(Boolean)
  if (parts.length === 0) throw new Error(`not a folder path: ${path}`)
  let ref = (await nfsp.stat(`/${parts[0]}`)).ref
  for (const name of parts.slice(1)) {
    const hit = await child(nfsp, ref, name)
    if (hit && hit.target.kind !== 'dir') throw new AiwsSourceError([{ file: name, severity: 'error', message: `${name} in ${path} is not a folder` }])
    ref = hit ? hit.target.ref : (await nfsp.mkdir({ ref }, name)).ref
  }
  return ref
}

/** A folder's ref, or null when it (or a level above it) does not exist — found without failed requests. */
export async function findFolder(nfsp: NfspClient, path: string): Promise<WireRef | null> {
  const parts = path.split('/').filter(Boolean)
  if (parts.length === 0) return null
  let ref = (await nfsp.stat(`/${parts[0]}`)).ref
  for (const name of parts.slice(1)) {
    const hit = await child(nfsp, ref, name)
    if (!hit || hit.target.kind !== 'dir') return null
    ref = hit.target.ref
  }
  return ref
}

/** Whether a folder holds a control source (its component.json). */
export async function hasControlSource(nfsp: NfspClient, dir: string): Promise<boolean> {
  const ref = await findFolder(nfsp, dir)
  return ref !== null && (await child(nfsp, ref, AIWS_COMPONENT_FILE)) !== undefined
}

/** Write one file into a folder (replacing it). */
export async function writeHomeFile(nfsp: NfspClient, dir: string | WireRef, name: string, bytes: Uint8Array): Promise<void> {
  const ref = typeof dir === 'string' ? await ensureFolder(nfsp, dir) : dir
  await nfsp.uploadFile(ref, name, bytes, { overwrite: true })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** The files of a control's source folder, sub-folders included (names are relative paths, Q23); dot files and dot
 * folders are the client's own and skipped. */
export async function collectSources(nfsp: NfspClient, dir: string): Promise<AiwsSourceFile[]> {
  const out: AiwsSourceFile[] = []
  const problems: AiwsDiagnostic[] = []
  const walk = async (folder: string | WireRef, prefix: string, depth: number): Promise<void> => {
    let cursor: string | undefined
    do {
      const page = await nfsp.list(typeof folder === 'string' ? folder : { ref: folder }, { limit: 500, ...(cursor ? { cursor } : {}) }, ['base', 'ident'])
      for (const e of page.entries) {
        if (e.name.startsWith('.')) continue
        const name = `${prefix}${e.name}`
        if (e.target.kind === 'dir') {
          if (depth >= 8) problems.push({ file: name, severity: 'error', message: 'sub-folders nest at most 8 levels' })
          else await walk(e.target.ref, `${name}/`, depth + 1)
          continue
        }
        if (e.target.kind !== 'file') { problems.push({ file: name, severity: 'error', message: 'only files and folders belong to a control source' }); continue }
        const ref = e.target.ref
        const objId = ref.type === 'object' ? ref.obj_id : typeof e.target.attrs?.obj_id === 'string' ? e.target.attrs.obj_id : undefined
        out.push({
          name,
          ...(objId ? { obj_id: objId } : {}),
          ...(ref.type === 'live' ? { node_id: ref.node_id } : {}),
          ...(typeof e.target.attrs?.etag === 'string' ? { etag: e.target.attrs.etag } : {}),
          ...(typeof e.target.attrs?.size === 'number' ? { size: e.target.attrs.size } : {}),
        })
      }
      cursor = page.truncated ? page.next_cursor : undefined
    } while (cursor)
  }
  await walk(dir, '', 0)
  if (out.length === 0) problems.push({ file: '', severity: 'error', message: `${dir} holds no files` })
  if (out.length > AIWS_MAX_SOURCE_FILES) problems.push({ file: '', severity: 'error', message: `a control holds at most ${AIWS_MAX_SOURCE_FILES} files` })
  if (problems.some((p) => p.severity === 'error')) throw new AiwsSourceError(problems)
  return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

/** Write a source file whose name may be a relative path (its sub-folders are created). */
export async function writeSourceFile(nfsp: NfspClient, dir: string, name: string, bytes: Uint8Array): Promise<void> {
  const cut = name.lastIndexOf('/')
  await writeHomeFile(nfsp, cut < 0 ? dir : joinPath(dir, name.slice(0, cut)), cut < 0 ? name : name.slice(cut + 1), bytes)
}

/** The content digest of a home folder's sources (what `ext.export` answers as a control's `digest`). */
export async function sourcesDigest(nfsp: NfspClient, files: AiwsSourceFile[]): Promise<string> {
  const pairs: [string, Uint8Array][] = []
  for (const f of files) {
    if (!f.node_id) throw new AiwsSourceError([{ file: f.name, severity: 'error', message: 'the file service did not name this file' }])
    pairs.push([f.name, new Uint8Array(await (await nfsp.readFile(f.node_id)).arrayBuffer())])
  }
  return aiwsContentDigest(pairs)
}

/**
 * Does the home folder of a definition hold changes that were not built (P0 遗留 L3)? Compares its sources with the
 * Workspace snapshot (`ext.export { purpose: pull }`). `null` when the folder holds no control.
 */
export async function unbuiltChanges(client: AiwsExtRpc, nfsp: NfspClient, workspaceId: string, defEntityId: string, dir: string): Promise<{ changed: boolean; home: string; built: string } | null> {
  if (!(await hasControlSource(nfsp, dir))) return null
  const home = await sourcesDigest(nfsp, await collectSources(nfsp, dir))
  const r = await client.extExport(workspaceId, [defEntityId], 'pull')
  const built = String((r.controls[0] as { digest?: string } | undefined)?.digest ?? '')
  return { changed: home !== built, home, built }
}

export async function readBuildState(nfsp: NfspClient, dir: string): Promise<AiwsBuildState | null> {
  try {
    const entry = await child(nfsp, dir, AIWS_BUILD_STATE_FILE)
    const nodeId = entry?.target.ref.type === 'live' ? entry.target.ref.node_id : undefined
    if (!nodeId) return null
    const response = await nfsp.readFile(nodeId)
    return (await response.json()) as AiwsBuildState
  } catch {
    return null
  }
}

export async function writeBuildState(nfsp: NfspClient, dir: string, state: AiwsBuildState): Promise<void> {
  await writeHomeFile(nfsp, dir, AIWS_BUILD_STATE_FILE, encoder.encode(`${JSON.stringify(state, null, 2)}\n`))
}

export interface AiwsBuildOptions { idSeed?: string; folderId?: string; force?: boolean; dryRun?: boolean; upload?: AiwsUploader; migration?: Record<string, AiwsMigration> }

/**
 * Build the control in `dir` into a Workspace: collect the files, call `ext.build` with the base recorded in
 * `.aiws-build.json` (when it is this Workspace's), and record the new base. Service refusals throw `AiwsFailure`
 * (`BUILD_FAILED` carries `data.diagnostics`); source problems throw `AiwsSourceError`.
 */
export async function buildControl(client: AiwsExtRpc, nfsp: NfspClient, workspaceId: string, dir: string, opts: AiwsBuildOptions = {}): Promise<Record<string, unknown> & { files: AiwsSourceFile[] }> {
  const files = await collectSources(nfsp, dir)
  const state = await readBuildState(nfsp, dir)
  const base = state && state.workspace_id === workspaceId ? { def_rev: state.def_rev, dir_rev: state.dir_rev } : undefined
  const result = await client.extBuild(workspaceId, {
    files: await buildFiles(nfsp, files, opts.upload),
    ...(opts.idSeed ? { id_seed: opts.idSeed } : {}),
    ...(opts.folderId ? { folder_id: opts.folderId } : {}),
    ...(base ? { expect: base } : {}),
    ...(opts.force ? { force: true } : {}),
    ...(opts.dryRun ? { dry_run: true } : {}),
    ...(opts.migration ? { migration: opts.migration } : {}),
  })
  if (!opts.dryRun && typeof result.def_entity_id === 'string' && typeof result.def_rev === 'number') {
    await writeBuildState(nfsp, dir, { workspace_id: workspaceId, def_entity_id: result.def_entity_id, def_rev: result.def_rev, dir_rev: Number(result.dir_rev ?? 0), ident: String(result.ident ?? ''), at: new Date().toISOString() })
  }
  return { ...result, files }
}

/**
 * Write a definition's Workspace snapshot into `outDir` (a definition never built from source gets synthesized
 * files) and record it as the base of the next build.
 */
export async function pullControl(client: AiwsExtRpc, nfsp: NfspClient, workspaceId: string, defEntityId: string, outDir: string, fetchAsset: (workspaceId: string, objId: string) => Promise<Uint8Array>): Promise<{ files: string[]; state: AiwsBuildState }> {
  const r = await client.extExport(workspaceId, [defEntityId], 'pull')
  const control = r.controls[0] as { entity_id: string; ident: string; def_rev: number; dir_rev: number; files: { name: string; obj_id?: string; text?: string }[] }
  await ensureFolder(nfsp, outDir)
  for (const f of control.files) await writeSourceFile(nfsp, outDir, f.name, f.text !== undefined ? encoder.encode(f.text) : await fetchAsset(workspaceId, String(f.obj_id)))
  const state: AiwsBuildState = { workspace_id: workspaceId, def_entity_id: control.entity_id, def_rev: control.def_rev, dir_rev: control.dir_rev, ident: control.ident, at: new Date().toISOString() }
  await writeBuildState(nfsp, outDir, state)
  return { files: control.files.map((f) => f.name), state }
}

/**
 * Rebuild whenever the folder changes: NFSP watch events (lossy: a `resync` lists again), debounced, and only when
 * the files' objects differ from the last build. Returns when `signal` aborts. Throws an `UNSUPPORTED` NfspError when
 * the Zone does not report changes of this folder, before the first build or once it stops doing so: build by hand then.
 */
export async function watchControl(nfsp: NfspClient, dir: string, onChange: (files: AiwsSourceFile[]) => Promise<void>, opts: { debounceMs?: number; signal?: AbortSignal } = {}): Promise<void> {
  let last = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = Promise.resolve()
  const check = () => {
    running = running.then(async () => {
      let files: AiwsSourceFile[]
      try { files = await collectSources(nfsp, dir) } catch { return }
      const key = sourcesKey(files)
      if (key === last) return
      last = key
      await onChange(files)
    }).catch(() => undefined)
  }
  const watchToken = async () => {
    const token = nfsp.canWatch ? (await nfsp.list(dir, { limit: 1 }, ['base'])).watch_token : undefined
    if (!token) throw new NfspError({ code: 'UNSUPPORTED', message: `changes of ${dir} are not reported by this Zone` }, 501)
    return token
  }
  let token = await watchToken()
  check()
  try {
    while (!opts.signal?.aborted) {
      const stream = nfsp.watch({ tokens: [token], signal: opts.signal })
      try {
        for await (const _ of stream) {
          if (timer) clearTimeout(timer)
          timer = setTimeout(check, opts.debounceMs ?? 500)
        }
      } catch (error) {
        if (opts.signal?.aborted) break
        if (error instanceof NfspError && error.code === 'UNSUPPORTED') throw error
        await sleep(2_000)
      } finally {
        stream.close()
      }
      token = await watchToken()
    }
  } finally {
    if (timer) clearTimeout(timer)
    await running
  }
}

// ---- skeletons

export interface AiwsSkeletonOptions {
  authorDid: string
  name: string
  title?: string
  kind?: 'declarative' | 'html' | 'composite'
  /** A composite's slots (default: one `items` slot taking any Block) and what it builds on. */
  slots?: AiwsComposition['slots']
  deps?: string[]
  algorithm?: 'stack' | 'fixed'
}

/** The files of a new control: a minimal working declarative or HTML control (with one public event, raised by a
 * button) with one optional binding, or a composite that stacks (or keeps in place) the Blocks of its slots under a
 * titled frame. */
export function controlSkeleton(opts: AiwsSkeletonOptions): Record<string, string> {
  const title = opts.title ?? opts.name
  if (opts.kind === 'composite') {
    const fixed = opts.algorithm === 'fixed'
    const slots = opts.slots ?? { items: { placement: fixed ? 'free' : 'stack', title: 'Items' } }
    const composition: AiwsComposition = {
      layout: fixed ? { algorithm: 'fixed', padding: 12 } : { algorithm: 'stack', direction: 'column', spacing: '{{config.gap}}', padding: 12 },
      slots,
      chrome: { background: '{{config.background}}', radius: 12, title: { text: '{{config.title}}' }, empty: 'Drop Blocks here' },
    }
    const component = {
      manifest_version: AIWS_MANIFEST_VERSION,
      ident: { author_did: opts.authorDid, name: opts.name },
      kind: 'composite',
      title,
      description: `${title}: a panel of Blocks`,
      default_size: { w: 320, h: 360 },
      config_schema: { type: 'object', properties: {
        title: { type: 'string', title: 'Title', default: title },
        background: { type: 'string', title: 'Background', default: '#f6f7fb' },
        gap: { type: 'integer', title: 'Gap (px)', default: 8, minimum: 0, maximum: 64 },
      } },
      entry: AIWS_COMPOSITION_FILE,
      deps: opts.deps ?? [],
      catalog: { group: 'custom', description: `${title}` },
      agent: 'AGENT.md',
    }
    const names = Object.keys(slots).map((n) => `\`${n}\``).join(', ')
    return {
      [AIWS_COMPONENT_FILE]: `${JSON.stringify(component, null, 2)}\n`,
      [AIWS_COMPOSITION_FILE]: `${JSON.stringify(composition, null, 2)}\n`,
      'AGENT.md': `# ${title}\n\nA composite: an instance is a \`buckyos.container { kind: "composite", def_ref }\`; put Blocks under it with \`slot\` set to one of ${names}. Config: \`title\`, \`background\`, \`gap\`.\n`,
    }
  }
  const base = {
    manifest_version: AIWS_MANIFEST_VERSION,
    ident: { author_did: opts.authorDid, name: opts.name },
    kind: opts.kind ?? 'declarative',
    title,
    description: `${title}: a control of this Workspace`,
    accepts: ['buckyos.table-source', 'buckyos.record'],
    allow_no_source: true,
    default_size: { w: 260, h: 140 },
    config_schema: { type: 'object', properties: { label: { type: 'string', title: 'Label', default: title } } },
    bindings: { data: { accepts: ['buckyos.table-source'], title: 'Data', description: 'The table this control summarizes' } },
    catalog: { group: 'custom', description: `${title}` },
    agent: 'AGENT.md',
  }
  const agent = `# ${title}\n\nBind \`data\` to a table. Config: \`label\` (text).\n`
  if (opts.kind === 'html') {
    const events = { clicked: { title: 'Clicked', description: 'Raised when someone clicks the button (in run mode)', params: { count: { type: 'number', description: 'Rows of the bound table' } } } }
    return {
      [AIWS_COMPONENT_FILE]: `${JSON.stringify({ ...base, host_api: AIWS_HTML_API_VERSION, events, entry: { html: 'view.html', css: 'style.css', js: 'behavior.js' } }, null, 2)}\n`,
      'view.html': '<div class="card"><div class="label" id="label"></div><div class="value" id="value">—</div><button id="go" type="button">Go</button></div>\n',
      'style.css': '.card{font:14px system-ui;padding:12px}.label{opacity:.7}.value{font-size:28px;font-weight:600}\n',
      'behavior.js': [
        "document.getElementById('label').textContent = (aiws.context.config || {}).label || ''",
        'var count = 0',
        "if (aiws.bindings.data) aiws.input('data').rows().then(function (rows) { count = rows.length; document.getElementById('value').textContent = String(count) })",
        '// the public event of component.json: an instance binds handlers to it in its `on` (host API 3)',
        "document.getElementById('go').addEventListener('click', function () { aiws.emit('clicked', { count: count }) })",
        '',
      ].join('\n'),
      'AGENT.md': `${agent}Event: \`clicked\` (\`count\`), raised by its button; bind handlers to it in the instance's \`on\`.\n`,
    }
  }
  return {
    [AIWS_COMPONENT_FILE]: `${JSON.stringify({ ...base, entry: 'declarative.json' }, null, 2)}\n`,
    'declarative.json': `${JSON.stringify({ layout: 'stack', items: [{ kind: 'metric', label: title, bind: 'data.count', format: 'number' }, { kind: 'text', text: 'Rows of the bound table' }] }, null, 2)}\n`,
    'AGENT.md': agent,
  }
}

/** Create a control's source folder from a skeleton (refuses to overwrite a folder that has a component.json). */
export async function createControlSource(nfsp: NfspClient, dir: string, files: Record<string, string>): Promise<WireRef> {
  const ref = await ensureFolder(nfsp, dir)
  const existing = await nfsp.list({ ref }, { limit: 500 }, ['base']).catch(() => null)
  if (existing?.entries.some((e) => e.name === AIWS_COMPONENT_FILE)) throw new AiwsSourceError([{ file: AIWS_COMPONENT_FILE, severity: 'error', message: `${dir} already holds a control` }])
  for (const [name, text] of Object.entries(files)) await writeHomeFile(nfsp, ref, name, encoder.encode(text))
  return ref
}
