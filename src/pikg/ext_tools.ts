import { invalid } from './errors'
import { listTarGzStream } from './tar'

export const EXT_TOOLS_APP_TYPE = 'ext_tools'
export const EXT_TOOLS_MANIFEST_FILE = 'ext-manifest.json'
export const EXT_TOOLS_MANIFEST_SCHEMA = 'buckyos.ext_tools/1'
const MAX_EXT_TOOLS_PAYLOAD_BYTES = 64 * 1024 * 1024 * 1024
/** The standard layer's commands (Rust: `EXT_TOOLS_RESERVED_COMMANDS`, `baseline::STANDARD_TOOLS`): `tools/bin` comes first
 * on the PATH, so a package providing one would shadow an Agent's identity and control commands. */
export const EXT_TOOLS_RESERVED_COMMANDS = [
  'xcall',
  'agent-session', 'agent_tool', 'ai_provider', 'ai_provider_test', 'ai_quota', 'aicc-tool', 'ask_user', 'buckyos',
  'caption_image', 'detect_image', 'edit_image', 'edit_video', 'enhance_audio', 'extend_video', 'gen_image', 'gen_music',
  'gen_video', 'import_office', 'import_table', 'inpaint_image', 'llm_understand_media', 'materialize_resource',
  'ocr_image', 'reflow', 'remove_bg', 'resume_aicc_task', 'segment_image', 'site', 'speech_to_text', 'text_to_speech',
  'upscale_image', 'upscale_video', 'xagent',
]
const MAX_EXT_TOOLS_LAUNCHER_BYTES = 1024 * 1024
const EXT_TOOLS_ID = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/
const EXT_TOOLS_COMMAND = /^[A-Za-z0-9_+-][A-Za-z0-9._+-]*$/
const EXT_TOOLS_WINDOWS_SUFFIXES = ['', '.exe', '.cmd', '.bat', '.ps1']
// A launcher resolves its tree from its own location: these never exist where a package lands.
const BUILD_MACHINE_PATH = /(?:^|[\s"'=:(])(\/home\/|\/Users\/|\/root\/|\/tmp\/|\/var\/folders\/|\/opt\/buckyos\/|[A-Za-z]:\\\\?Users\\)/

export interface ExtToolsPlatform {
  name: string
  key: string
  selector: Record<string, string>
}

export const EXT_TOOLS_PLATFORMS: ExtToolsPlatform[] = [
  { name: 'linux-x86_64', key: 'ext_tools_linux_x86_64', selector: { os: 'linux', arch: 'x86_64' } },
  { name: 'linux-aarch64', key: 'ext_tools_linux_aarch64', selector: { os: 'linux', arch: 'aarch64' } },
  { name: 'darwin-arm64', key: 'ext_tools_darwin_arm64', selector: { os: 'macos', arch: 'aarch64' } },
  { name: 'darwin-x86_64', key: 'ext_tools_darwin_x86_64', selector: { os: 'macos', arch: 'x86_64' } },
  { name: 'windows-x86_64', key: 'ext_tools_windows_x86_64', selector: { os: 'windows', arch: 'x86_64' } },
]

export function extToolsPlatformOfKey(key: string): ExtToolsPlatform | undefined {
  return EXT_TOOLS_PLATFORMS.find((platform) => platform.key === key)
}

/** Where one platform gets an online item: the upstream's own archive, and what to do with it once unpacked. */
export interface ExtToolsOnlineSource {
  url: string
  sha256: string
  size_bytes: number
  format: string
  into?: string
  rename?: Array<[string, string]>
  overlay?: string
}

/** Something a package only declares: a node downloads it from the upstream to `tools/online/<id>/` once the package is
 * installed. A platform without an entry has no such item. */
export interface ExtToolsOnlineItem {
  id: string
  version: string
  desc?: string
  license?: string
  auto?: boolean
  platforms: Record<string, ExtToolsOnlineSource>
}

export interface ExtToolsManifest {
  schema: string
  id: string
  version: string
  requires: Array<{ id: string; version: string }>
  conflicts: string[]
  object_extensions?: string
  provides: Array<{ command: string; version_probe: string; smoke?: string; needs?: string[] }>
  platforms: string[]
  size_bytes?: Record<string, number>
  license?: string
  desc?: string
  online?: ExtToolsOnlineItem[]
}

const EXT_TOOLS_VERSION = /^[A-Za-z0-9._+-]+$/
export const EXT_TOOLS_ONLINE_FORMATS = ['zip', 'tar.gz']

function unknownKeys(value: Record<string, unknown>, allowed: string[]): string[] {
  return Object.keys(value).filter((key) => !allowed.includes(key))
}

function isHttpsUrl(value: unknown): boolean {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname !== ''
  } catch {
    return false
  }
}

/** What is wrong with one platform's source of online item `item` (Rust: `ExtToolsOnlineSource::problem`). */
function extToolsOnlineSourceErrors(item: string, raw: unknown): string[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['must be an object']
  const source = raw as Record<string, unknown>
  const errors = unknownKeys(source, ['url', 'sha256', 'size_bytes', 'format', 'into', 'rename', 'overlay']).map((key) => `${key} is not a field`)
  if (!isHttpsUrl(source.url)) errors.push(`url ${JSON.stringify(source.url)} must be an https address`)
  if (typeof source.sha256 !== 'string' || !/^[0-9a-fA-F]{64}$/.test(source.sha256)) errors.push('sha256 must be 64 hex digits')
  if (!Number.isSafeInteger(source.size_bytes) || (source.size_bytes as number) <= 0) errors.push('size_bytes must be the size of the archive')
  if (typeof source.format !== 'string' || !EXT_TOOLS_ONLINE_FORMATS.includes(source.format)) errors.push(`format ${JSON.stringify(source.format)} must be zip or tar.gz`)
  if (source.into !== undefined && (typeof source.into !== 'string' || !isSafeRelativePath(source.into))) errors.push('into must be a relative path inside the item')
  const pairs = source.rename === undefined ? [] : source.rename
  const renamed = Array.isArray(pairs) && pairs.every((pair) =>
    Array.isArray(pair) && pair.length === 2 && pair.every((path) => typeof path === 'string' && isSafeRelativePath(path)) && pair[0] !== pair[1]
  )
  if (!renamed) errors.push('rename must be [from, to] pairs of relative paths inside the item')
  const root = `online/${item}`
  const overlay = source.overlay
  if (overlay !== undefined && !(typeof overlay === 'string' && isSafeRelativePath(overlay) && (overlay === root || overlay.startsWith(`${root}/`)))) {
    errors.push(`overlay must be ${root} or a directory below it`)
  }
  return errors
}

/** The `online` list of a manifest (Rust: `ExtToolsManifest::validate`), and the ids it declares. */
function extToolsOnlineErrors(manifest: Record<string, unknown>): { errors: string[]; items: Set<string> } {
  const errors: string[] = []
  const items = new Set<string>()
  if (manifest.online === undefined) return { errors, items }
  if (!Array.isArray(manifest.online)) return { errors: ['online must be a list of items'], items }
  const platforms = Array.isArray(manifest.platforms) ? manifest.platforms : []
  for (const raw of manifest.online) {
    const item = (raw ?? {}) as Record<string, unknown>
    const id = item.id
    if (typeof id !== 'string' || !EXT_TOOLS_ID.test(id)) {
      errors.push(`online: id ${JSON.stringify(id)} must be lowercase letters, digits and -`)
      continue
    }
    if (items.has(id)) errors.push(`online: ${id} is listed twice`)
    items.add(id)
    for (const key of unknownKeys(item, ['id', 'version', 'desc', 'license', 'auto', 'platforms'])) errors.push(`online ${id}: ${key} is not a field`)
    if (typeof item.version !== 'string' || !EXT_TOOLS_VERSION.test(item.version)) errors.push(`online ${id}: version must be letters, digits and ._+-`)
    for (const text of ['desc', 'license']) if (item[text] !== undefined && typeof item[text] !== 'string') errors.push(`online ${id}: ${text} must be a string`)
    if (item.auto !== undefined && typeof item.auto !== 'boolean') errors.push(`online ${id}: auto must be true or false`)
    const sources = item.platforms
    if (!sources || typeof sources !== 'object' || Array.isArray(sources) || Object.keys(sources).length === 0) {
      errors.push(`online ${id}: platforms must not be empty`)
      continue
    }
    for (const [platform, source] of Object.entries(sources)) {
      if (!platforms.includes(platform)) errors.push(`online ${id}: ${platform} is not a platform of the package`)
      for (const problem of extToolsOnlineSourceErrors(id, source)) errors.push(`online ${id} on ${platform}: ${problem}`)
    }
  }
  return { errors, items }
}

/** The manifest's own rules (`buckyos.ext_tools/1`, doc/pikg/format.md §5), each problem one line. */
export function extToolsManifestErrors(value: unknown): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ['must be a JSON object']
  const manifest = value as Record<string, unknown>
  const errors: string[] = []
  const allowed = ['schema', 'id', 'version', 'requires', 'conflicts', 'object_extensions', 'provides', 'platforms', 'size_bytes', 'license', 'desc', 'online']
  for (const key of Object.keys(manifest)) if (!allowed.includes(key)) errors.push(`${key} is not a field of the manifest`)
  if (manifest.schema !== EXT_TOOLS_MANIFEST_SCHEMA) errors.push(`schema must be ${EXT_TOOLS_MANIFEST_SCHEMA}`)
  if (typeof manifest.id !== 'string' || !EXT_TOOLS_ID.test(manifest.id)) errors.push('id must be lowercase letters, digits and -')
  if (typeof manifest.version !== 'string' || !EXT_TOOLS_VERSION.test(manifest.version)) errors.push('version must be letters, digits and ._+-')
  const extensions = manifest.object_extensions
  if (extensions !== undefined && !(typeof extensions === 'string' && isSafeRelativePath(extensions) && extensions.startsWith(`store/${String(manifest.id)}/`))) {
    errors.push('object_extensions must be under the package store directory')
  }
  if (manifest.provides !== undefined && !Array.isArray(manifest.provides)) errors.push('provides must be a list')
  else if (!(Array.isArray(manifest.provides) && manifest.provides.length > 0) && !(Array.isArray(manifest.online) && manifest.online.length > 0) && extensions === undefined) {
    errors.push('a package provides commands or declares online items')
  }
  const online = extToolsOnlineErrors(manifest)
  errors.push(...online.errors)
  const commands = new Set<string>()
  for (const raw of Array.isArray(manifest.provides) ? manifest.provides : []) {
    const entry = (raw ?? {}) as Record<string, unknown>
    const command = entry.command
    if (typeof command !== 'string' || !EXT_TOOLS_COMMAND.test(command)) {
      errors.push(`provides: ${JSON.stringify(command)} is not a command name`)
      continue
    }
    if (commands.has(command)) errors.push(`provides: command ${command} is listed twice`)
    if (EXT_TOOLS_RESERVED_COMMANDS.includes(command)) errors.push(`provides: ${command} is a standard command and cannot be provided by a package`)
    commands.add(command)
    for (const key of unknownKeys(entry, ['command', 'version_probe', 'smoke', 'needs'])) errors.push(`provides: ${key} is not a field of ${command}`)
    if (typeof entry.version_probe !== 'string' || !entry.version_probe.trim()) errors.push(`provides: ${command} has no version_probe`)
    const smoke = entry.smoke
    if (smoke !== undefined && (typeof smoke !== 'string' || !isSafeRelativePath(smoke))) {
      errors.push(`provides: the smoke of ${command} must be a relative path inside the payload`)
    }
    const needs = entry.needs === undefined ? [] : entry.needs
    if (!Array.isArray(needs) || !needs.every((need) => typeof need === 'string')) {
      errors.push(`provides: the needs of ${command} must list online items by id`)
      continue
    }
    for (const need of needs as string[]) if (!online.items.has(need)) errors.push(`provides: ${command} needs ${need}, which is not an online item of the package`)
    if (new Set(needs).size !== needs.length) errors.push(`provides: ${command} needs an online item twice`)
  }
  if (!Array.isArray(manifest.platforms) || manifest.platforms.length === 0) errors.push('platforms must not be empty')
  for (const platform of Array.isArray(manifest.platforms) ? manifest.platforms : []) {
    if (!EXT_TOOLS_PLATFORMS.some((known) => known.name === platform)) errors.push(`unknown platform ${JSON.stringify(platform)}`)
  }
  for (const raw of Array.isArray(manifest.requires) ? manifest.requires : manifest.requires === undefined ? [] : [null]) {
    const required = (raw ?? {}) as Record<string, unknown>
    if (typeof required.id !== 'string' || !EXT_TOOLS_ID.test(required.id) || required.id === manifest.id || typeof required.version !== 'string') {
      errors.push(`requires: ${JSON.stringify(raw)} is not another package's {id, version}`)
    }
  }
  if (manifest.conflicts !== undefined && !(Array.isArray(manifest.conflicts) && manifest.conflicts.every((id) => typeof id === 'string' && id !== manifest.id))) {
    errors.push('conflicts must list other packages by id')
  }
  return errors
}

function isSafeRelativePath(path: string): boolean {
  return !path.includes('\\') && !path.startsWith('/') && path.split('/').every((part) => part && part !== '.' && part !== '..')
}

export function parseExtToolsManifest(bytes: Uint8Array): ExtToolsManifest {
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch (error) {
    throw invalid('ext_tools', `${EXT_TOOLS_MANIFEST_FILE} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  const errors = extToolsManifestErrors(value)
  if (errors.length > 0) throw invalid('ext_tools', `${EXT_TOOLS_MANIFEST_FILE}: ${errors.join('; ')}`)
  const manifest = value as ExtToolsManifest
  manifest.requires ??= []
  manifest.conflicts ??= []
  manifest.provides ??= []
  return manifest
}

/** A payload's tree, from a directory or from its tar: the regular files, as `pikg build` would archive them. */
export interface ExtToolsPayloadTree {
  files: Map<string, { executable: boolean }>
  directories: Set<string>
  /** The contents of the small files under `bin/`. */
  launchers: Map<string, Uint8Array>
}

/** What is wrong with a payload of `platform`: its layout, a launcher for every command it provides and for nothing
 * else, the smoke scripts, and launchers that only name paths of the machine that built them. */
export function extToolsPayloadErrors(manifest: ExtToolsManifest, platform: string, tree: ExtToolsPayloadTree, buildPaths: string[] = []): string[] {
  const errors: string[] = []
  const windows = platform.startsWith('windows-')
  const suffixes = windows ? EXT_TOOLS_WINDOWS_SUFFIXES : ['']
  const online = manifest.online ?? []
  for (const path of [...tree.files.keys(), ...tree.directories]) {
    const [top, second] = path.split('/')
    const isTop = !path.includes('/')
    const known = top === EXT_TOOLS_MANIFEST_FILE && isTop || top === 'bin' || top === 'smoke' || top === 'store' || top === 'online'
    if (!known) errors.push(`${path}: a package only holds ${EXT_TOOLS_MANIFEST_FILE}, bin/, smoke/, store/${manifest.id}/ and online/<item>/`)
    if (top === 'store' && second !== undefined && second !== manifest.id) errors.push(`${path}: a package only writes store/${manifest.id}/`)
    if (top === 'online' && second !== undefined && !online.some((item) => item.id === second)) errors.push(`${path}: not an online item of the package`)
  }
  for (const item of online) {
    const overlay = item.platforms[platform]?.overlay
    const present = overlay !== undefined && (tree.directories.has(overlay) || [...tree.files.keys()].some((path) => path.startsWith(`${overlay}/`)))
    if (overlay !== undefined && !present) errors.push(`${overlay}: the overlay of online item ${item.id} is missing`)
  }
  if (manifest.object_extensions !== undefined && !tree.files.has(manifest.object_extensions)) {
    errors.push(`${manifest.object_extensions}: the object extensions of the package are missing`)
  }
  const declared = new Set(manifest.provides.map((provided) => provided.command))
  for (const provided of manifest.provides) {
    const launcher = suffixes.map((suffix) => tree.files.get(`bin/${provided.command}${suffix}`)).find(Boolean)
    if (!launcher) errors.push(`bin/${provided.command}: the launcher of a provided command is missing`)
    else if (!windows && !launcher.executable) errors.push(`bin/${provided.command}: the launcher is not executable`)
    const smoke = provided.smoke && windows ? provided.smoke.replace(/\.[^./]+$/, '.ps1') : provided.smoke
    if (smoke && !tree.files.has(smoke)) errors.push(`${smoke}: the smoke script of ${provided.command} is missing`)
  }
  for (const path of tree.files.keys()) {
    if (!path.startsWith('bin/')) continue
    const name = path.slice('bin/'.length)
    const command = suffixes.map((suffix) => suffix && name.endsWith(suffix) ? name.slice(0, -suffix.length) : name).find((candidate) => declared.has(candidate))
    if (!command) errors.push(`${path}: not in provides, so nothing knows this package provides it`)
  }
  const decoder = new TextDecoder()
  for (const [path, bytes] of tree.launchers) {
    const text = decoder.decode(bytes)
    const named = buildPaths.find((dir) => text.includes(dir))
    if (named) errors.push(`${path}: names ${named} on the machine that built it`)
    else if (BUILD_MACHINE_PATH.test(text)) errors.push(`${path}: names an absolute path of the machine that built it (${BUILD_MACHINE_PATH.exec(text)?.[1]})`)
  }
  return errors
}

function assertExtToolsOf(appDoc: Record<string, unknown>, manifest: ExtToolsManifest, platform: string, platforms: string[]): void {
  if (manifest.id !== appDoc.name) throw invalid('ext_tools', `${EXT_TOOLS_MANIFEST_FILE} id ${manifest.id} is not the App name ${appDoc.name}`)
  if (manifest.version !== appDoc.version) throw invalid('ext_tools', `${EXT_TOOLS_MANIFEST_FILE} version ${manifest.version} is not the App version ${appDoc.version}`)
  if (!manifest.platforms.includes(platform)) throw invalid('ext_tools', `${EXT_TOOLS_MANIFEST_FILE} does not list the payload's platform ${platform}`)
  const missing = manifest.platforms.filter((name) => !platforms.includes(name))
  if (missing.length > 0) throw invalid('ext_tools', `${EXT_TOOLS_MANIFEST_FILE} lists platforms without a payload: ${missing.join(', ')}`)
}

/** Check one payload of an `ext_tools` package (a tar.gz stream, never held whole) and return its manifest. */
export async function verifyExtToolsPayload(
  gzip: ReadableStream<Uint8Array>,
  key: string,
  appDoc: Record<string, unknown>,
): Promise<ExtToolsManifest> {
  const platform = extToolsPlatformOfKey(key)
  if (!platform) throw invalid('appdoc', `an ext_tools package has no sub package ${key}`)
  const listing = await listTarGzStream(
    gzip,
    MAX_EXT_TOOLS_PAYLOAD_BYTES,
    (path, size) => path === EXT_TOOLS_MANIFEST_FILE || (path.startsWith('bin/') && size <= MAX_EXT_TOOLS_LAUNCHER_BYTES),
    { links: true },
  )
  const raw = listing.captured.get(EXT_TOOLS_MANIFEST_FILE)
  if (!raw) throw invalid('ext_tools', `${key}: ${EXT_TOOLS_MANIFEST_FILE} is not at the root of the payload`)
  const manifest = parseExtToolsManifest(raw)
  assertExtToolsOf(appDoc, manifest, platform.name, Object.keys(appDoc.pkg_list as Record<string, unknown>).flatMap((k) => extToolsPlatformOfKey(k)?.name ?? []))
  const launchers = new Map([...listing.captured].filter(([path]) => path.startsWith('bin/')))
  const errors = extToolsPayloadErrors(manifest, platform.name, { files: listing.files, directories: listing.directories, launchers })
  if (errors.length > 0) throw invalid('ext_tools', `${key}: ${errors.join('; ')}`)
  return manifest
}

