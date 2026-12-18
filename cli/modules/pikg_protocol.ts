import { pikg } from 'buckyos/node'
import { ToolError } from '../core/errors.ts'
import { getHost } from '../runtime/host.ts'
import {
  digestFile,
  type FileDigest,
  fileReadableStream,
  hostFileSource,
  hostHash,
  mapErrors,
  MAX_PIKG_DIR_ENTRIES,
  MAX_PIKG_ENTRIES,
  type OpenZip,
  openZip,
  writeStoredZip,
} from './pikg_archive.ts'

const join = (...parts: string[]) => getHost().path.join(...parts)
const resolve = (...parts: string[]) => getHost().path.resolve(...parts)

export const PACKAGE_META_SCHEMA: string = pikg.PACKAGE_META_SCHEMA
export const DIST_MANIFEST_NAME: string = pikg.DIST_MANIFEST_NAME
export const APPDOC_ENTRY: string = pikg.APPDOC_ENTRY
export const APPDOC_JWT_ENTRY: string = pikg.APPDOC_JWT_ENTRY
export const PACKAGE_META_ENTRY: string = pikg.PACKAGE_META_ENTRY
export const MAX_APPDOC_BYTES: number = pikg.MAX_APPDOC_BYTES
export const MAX_METADATA_ENTRY_BYTES: number = pikg.MAX_METADATA_ENTRY_BYTES
export const MAX_METADATA_TOTAL_BYTES: number = pikg.MAX_METADATA_TOTAL_BYTES
export const AIWS_SUB_PACKAGE: string = pikg.AIWS_SUB_PACKAGE
export const EXT_TOOLS_APP_TYPE: string = pikg.EXT_TOOLS_APP_TYPE
export const EXT_TOOLS_MANIFEST_FILE: string = pikg.EXT_TOOLS_MANIFEST_FILE
export const EXT_TOOLS_MANIFEST_SCHEMA: string = pikg.EXT_TOOLS_MANIFEST_SCHEMA
export const EXT_TOOLS_RESERVED_COMMANDS: string[] = pikg.EXT_TOOLS_RESERVED_COMMANDS
export const EXT_TOOLS_ONLINE_FORMATS: string[] = pikg.EXT_TOOLS_ONLINE_FORMATS
export const EXT_TOOLS_PLATFORMS: ExtToolsPlatform[] = pikg.EXT_TOOLS_PLATFORMS
/** A `dir` sub package's snapshot in `dapp_dist`: its objects and the chunks they name. */
export const DIR_SNAPSHOT_SUFFIX = '.dir.json'
export const DIR_CHUNKS_SUFFIX = '.dir.chunks'

export interface ContentIndexEntry {
  sub_pkg_name: string
  path: string
  format: 'tar.gz' | 'dir'
  size: number
  digest: string
}

export interface PackageMetaFile {
  '@schema': string
  app_doc_id: string
  package_objects: Record<string, Record<string, unknown>>
  content_index: Record<string, ContentIndexEntry>
}

export interface DirWalk {
  totalSize: number
  files: Array<{ path: string; size: number; chunks: string[] }>
  directories: string[]
  objects: Set<string>
  chunks: Map<string, number>
}

export interface ValidatedSubpackage {
  key: string
  selector: Record<string, string> | null
  required: boolean
  pkg_id: string
  pkg_objid: string
  format: 'tar.gz' | 'dir'
  payload_path: string
  payload_size: number
  payload_digest: string
  docker_image_name?: string
  docker_image_digest?: string
  dir?: DirWalk
}

export interface ValidatedPikg {
  appDoc: Record<string, unknown>
  appDocObjectId: string
  packageMeta: PackageMetaFile
  subpackages: ValidatedSubpackage[]
}

export interface PikgSignature {
  signer_did: string
  public_key: string
}

export interface PikgInspectionResult {
  schema_version: 1
  aiws?: Record<string, unknown>
  ext_tools?: Record<string, unknown>
  protocol: string
  pikg_path: string
  size: number
  pikg_digest: string
  valid: true
  app: {
    did: string
    app_id: string
    name?: string
    app_type: string
    version: string
    owner: string
    app_doc_object_id: string
  }
  app_doc: Record<string, unknown>
  app_doc_form: 'unsigned' | 'signed' | 'both'
  canonical_match: boolean
  signature: PikgSignature | null
  subpackages: Array<Record<string, unknown>>
  attached_objects: string[]
  offline_content_validation: 'passed' | 'skipped'
  signature_validation: 'verified' | 'not-present'
  publication_validation: 'not-checked'
}

export interface ExtToolsPlatform {
  name: string
  key: string
  selector: Record<string, string>
}

export interface ExtToolsOnlineSource {
  url: string
  sha256: string
  size_bytes: number
  format: string
  into?: string
  rename?: Array<[string, string]>
  overlay?: string
}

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

export interface ExtToolsPayloadTree {
  files: Map<string, { executable: boolean }>
  directories: Set<string>
  /** The contents of the small files under `bin/`. */
  launchers: Map<string, Uint8Array>
}

export const validateSubpackageName: (name: string) => void = mapErrors(pikg.validateSubpackageName)
export const normalizeArch: (value: string) => string = pikg.normalizeArch
export const normalizeOs: (value: string) => string = pikg.normalizeOs
export const derivedSelector: (key: string) => Record<string, string> | undefined = pikg.derivedSelector
export const canonicalSelector: (value: unknown, label: string) => Record<string, string> | undefined = mapErrors(pikg.canonicalSelector as (value: unknown, label: string) => Record<string, string> | undefined)
export const assertSelectorCompatible: (key: string, selector: Record<string, string> | undefined, label: string) => void = mapErrors(
  pikg.assertSelectorCompatible,
)
export const deriveAppNamespace: (appDid: string) => string = mapErrors(pikg.deriveAppNamespace)
export const appIdFromDid: (appDid: string) => string = mapErrors(pikg.appIdFromDid)
export const createPackageMeta: (
  packageName: string,
  version: string,
  author: string,
  owner: string,
  payload: { size: number; sha256: string } | { size: number; content: string },
  timestamp: number,
  extra?: Record<string, unknown>,
) => { value: Record<string, unknown>; objectId: string } = mapErrors(pikg.createPackageMeta)
export const MODEL_APP_TYPE: string = pikg.MODEL_APP_TYPE
export const MODEL_SUB_PACKAGE: string = pikg.MODEL_SUB_PACKAGE
export const MODEL_PACKAGE_SCHEMA: string = pikg.MODEL_PACKAGE_SCHEMA
export const MODEL_APP_FEED_SUFFIX: string = pikg.MODEL_APP_FEED_SUFFIX
/** A checked model App (SDK `pikg.validateModelApp`). */
export interface ValidatedModelApp {
  app_did: string
  app_id: string
  app_doc_object_id: string
  pkg_id: string
  package_meta_id: string
  content: string
  size: number
  source_url: string
  model: { catalog: { driver: string; id: string }; variant: string; files: Array<{ role: string; name: string }>; upstream?: Array<{ name: string; sha256: string; size?: number }> }
  dir?: DirWalk
}
export const validateModelApp: (
  appDoc: Record<string, unknown>,
  packageMeta: Record<string, unknown>,
  objects?: Map<string, unknown>,
) => ValidatedModelApp = mapErrors(pikg.validateModelApp)
export const modelAppFeedItem: (appDoc: Record<string, unknown>, packageMeta: Record<string, unknown>) => Record<string, unknown> = mapErrors(
  pikg.modelAppFeedItem,
)
export const modelPackageInfoErrors: (value: unknown) => string[] = pikg.modelPackageInfoErrors
export const modelAppName: (catalogId: string, variant: string) => string = pikg.modelAppName
export const packageMetaCyobj: (packageMeta: Record<string, unknown>) => Record<string, unknown> & { obj_id: string } = pikg.packageMetaCyobj
export const validatePermissions: (value: unknown, label: string) => unknown[] = mapErrors(pikg.validatePermissions)
export const validateServiceConfigTips: (value: unknown, label: string, appType?: string) => Record<string, unknown> = mapErrors(
  pikg.validateServiceConfigTips,
)
export const appDocObjectId: (value: Record<string, unknown>) => string = mapErrors(pikg.appDocObjectId)
export const parsePackageMeta: (value: Record<string, unknown>) => PackageMetaFile = mapErrors(pikg.parsePackageMeta)
export const validateAppPresentation: (value: unknown, label: string) => Record<string, unknown> = mapErrors(pikg.validateAppPresentation)
export const validateAppDocShape: (appDoc: Record<string, unknown>) => void = mapErrors(pikg.validateAppDocShape)
export const validateAppWindow: (value: unknown, label: string) => Record<string, unknown> = mapErrors(pikg.validateAppWindow)
export const validateContentHandlers: (value: unknown, permissions: unknown[]) => unknown[] = mapErrors(pikg.validateContentHandlers)
export const expectObject: (value: unknown, label: string) => Record<string, unknown> = mapErrors(pikg.expectObject)
export const expectNonEmptyString: (value: unknown, label: string) => string = mapErrors(pikg.expectNonEmptyString)
export const rejectUnknown: (value: Record<string, unknown>, allowed: string[], label: string) => void = mapErrors(pikg.rejectUnknown)
export const stableJsonDigest: (value: unknown) => string = pikg.stableJsonDigest
export const extToolsPlatformOfKey: (key: string) => ExtToolsPlatform | undefined = pikg.extToolsPlatformOfKey
export const extToolsManifestErrors: (value: unknown) => string[] = pikg.extToolsManifestErrors
export const parseExtToolsManifest: (bytes: Uint8Array) => ExtToolsManifest = mapErrors(pikg.parseExtToolsManifest)
export const extToolsPayloadErrors: (
  manifest: ExtToolsManifest,
  platform: string,
  tree: ExtToolsPayloadTree,
  buildPaths?: string[],
) => string[] = pikg.extToolsPayloadErrors
export const verifyAiwsPayload: (tarGz: Uint8Array) => Promise<Record<string, unknown>> = mapErrors(pikg.verifyAiwsTarGz)
export const signAppDoc: (appDoc: Record<string, unknown>, privateKeyPem: string, signerDid: string) => Promise<string> = mapErrors(
  pikg.signAppDoc,
)
const validateObjectGraph: (
  appDoc: Record<string, unknown>,
  packageMeta: PackageMetaFile,
  contents: { payload(path: string): { size: number; sha256?: string } | undefined; objects: Map<string, unknown> },
) => ValidatedPikg = mapErrors(pikg.validateObjectGraph)
const verifyExtToolsPayload: (gzip: ReadableStream<Uint8Array>, key: string, appDoc: Record<string, unknown>) => Promise<ExtToolsManifest> =
  mapErrors(pikg.verifyExtToolsPayload)

/** A `dir` sub package in `dapp_dist`: `<key>.dir.json` (the DirObject id, every object of the closure, and where
 * each chunk sits in `<key>.dir.chunks`). */
export interface DirSnapshot {
  root: string
  objects: Record<string, unknown>
  chunks: Array<[string, number, number]>
}

/** Check a `dapp_dist` snapshot as `pikg info` checks a package: payload digests, `dir` closures and chunks, the
 * object graph, the aiws bundle and the ext_tools payloads. */
export async function validateSnapshot(
  distDir: string,
  appDoc: Record<string, unknown>,
  packageMeta: PackageMetaFile,
): Promise<ValidatedPikg> {
  const payloads = new Map<string, FileDigest>()
  const objects = new Map<string, unknown>()
  const chunkPlaces = new Map<string, { path: string; offset: number; length: number }>()
  for (const raw of Object.values(packageMeta.content_index)) {
    const entry = raw as ContentIndexEntry
    if (entry?.format === 'dir') {
      const snapshot = await readDirSnapshot(distDir, entry.sub_pkg_name)
      if (snapshot.root !== entry.digest) throw invalidSnapshot(`${entry.sub_pkg_name}${DIR_SNAPSHOT_SUFFIX} is not the indexed DirObject`)
      for (const [id, value] of Object.entries(snapshot.objects)) {
        if (mapErrors(pikg.namedObjectId)(String(id.split(':')[0]), value) !== id) {
          throw invalidSnapshot(`${entry.sub_pkg_name}${DIR_SNAPSHOT_SUFFIX}: object ${id} does not match its id`)
        }
        objects.set(id, value)
      }
      const chunkFile = join(distDir, `${entry.sub_pkg_name}${DIR_CHUNKS_SUFFIX}`)
      for (const [id, offset, length] of snapshot.chunks) {
        const digest = await digestFile(chunkFile, { offset, length })
        if (pikg.mixChunkId(length, digest.sha256) !== id) throw invalidSnapshot(`${chunkFile}: chunk ${id} does not match its bytes`)
        chunkPlaces.set(id, { path: chunkFile, offset, length })
      }
    } else if (typeof entry?.path === 'string' && /^[A-Za-z0-9._-]+\.tar\.gz$/.test(entry.path)) {
      payloads.set(entry.path, await digestFile(join(distDir, entry.path)))
    }
  }
  const validated = validateObjectGraph(appDoc, packageMeta, { payload: (path) => payloads.get(path), objects })
  const reached = new Set<string>()
  for (const sub of validated.subpackages) {
    for (const chunk of sub.dir?.chunks.keys() ?? []) {
      if (!chunkPlaces.has(chunk)) throw invalidSnapshot(`chunk ${chunk} of ${sub.key} is not in the snapshot`)
      reached.add(chunk)
    }
  }
  const stray = [...chunkPlaces.keys()].find((chunk) => !reached.has(chunk))
  if (stray) throw invalidSnapshot(`chunk ${stray} belongs to no dir sub package`)
  if (appDoc.app_type === 'aiws') {
    for (const sub of validated.subpackages) {
      if (sub.dir) await mapErrors(pikg.verifyAiwsFiles)(await dirSnapshotFiles(sub.dir, chunkPlaces))
      else await verifyAiwsPayload(await getHost().readFile(join(distDir, sub.payload_path)))
    }
  }
  if (appDoc.app_type === EXT_TOOLS_APP_TYPE) {
    for (const sub of validated.subpackages) {
      await verifyExtToolsPayload(fileReadableStream(join(distDir, sub.payload_path)), sub.key, appDoc)
    }
  }
  return validated
}

export async function readDirSnapshot(distDir: string, key: string): Promise<DirSnapshot> {
  let value: unknown
  try {
    value = JSON.parse(await getHost().readTextFile(join(distDir, `${key}${DIR_SNAPSHOT_SUFFIX}`)))
  } catch {
    throw invalidSnapshot(`${key}${DIR_SNAPSHOT_SUFFIX} is missing or not JSON`)
  }
  const snapshot = value as DirSnapshot
  if (
    !snapshot || typeof snapshot.root !== 'string' || !snapshot.objects || typeof snapshot.objects !== 'object' ||
    !Array.isArray(snapshot.chunks) ||
    snapshot.chunks.some((item) => !Array.isArray(item) || typeof item[0] !== 'string' || !Number.isSafeInteger(item[1]) || !Number.isSafeInteger(item[2]))
  ) {
    throw invalidSnapshot(`${key}${DIR_SNAPSHOT_SUFFIX} is malformed`)
  }
  return snapshot
}

async function dirSnapshotFiles(
  walk: DirWalk,
  places: Map<string, { path: string; offset: number; length: number }>,
): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>()
  for (const file of walk.files) {
    const bytes = new Uint8Array(file.size)
    let offset = 0
    for (const chunk of file.chunks) {
      const place = places.get(chunk)!
      const handle = await getHost().open(place.path, { read: true })
      try {
        await handle.seek(place.offset)
        let read = 0
        while (read < place.length) {
          const count = await handle.read(bytes.subarray(offset + read, offset + place.length))
          if (count === null) throw invalidSnapshot(`${place.path} is truncated`)
          read += count
        }
      } finally {
        await handle.close()
      }
      offset += place.length
    }
    files.set(file.path, bytes)
  }
  return files
}

/** Write the package of a checked snapshot: AppDoc, PACKAGE_META.json, the tar.gz payloads, and for a `dir` sub
 * package every object of its closure and every chunk it names. */
export async function packSnapshot(
  distDir: string,
  destination: string,
  appDoc: Record<string, unknown>,
  packageMeta: PackageMetaFile,
): Promise<void> {
  const validated = await validateSnapshot(distDir, appDoc, packageMeta)
  const encoder = new TextEncoder()
  const sources: Array<{ name: string; bytes?: Uint8Array; path?: string; range?: { offset: number; length: number } }> = [
    { name: APPDOC_ENTRY, bytes: encoder.encode(`${JSON.stringify(appDoc, null, 2)}\n`) },
    { name: PACKAGE_META_ENTRY, bytes: encoder.encode(`${JSON.stringify(packageMeta, null, 2)}\n`) },
  ]
  let usesDir = false
  for (const sub of validated.subpackages) {
    if (!sub.dir) {
      sources.push({ name: sub.payload_path, path: join(distDir, sub.payload_path) })
      continue
    }
    usesDir = true
    const snapshot = await readDirSnapshot(distDir, sub.key)
    for (const id of [...sub.dir.objects].sort()) {
      sources.push({ name: pikg.objectEntryName(id), bytes: encoder.encode(pikg.canonicalObjectJson(snapshot.objects[id])) })
    }
    const places = new Map(snapshot.chunks.map(([id, offset, length]) => [id, { offset, length }]))
    for (const chunk of [...sub.dir.chunks.keys()].sort()) {
      sources.push({ name: pikg.chunkEntryName(chunk), path: join(distDir, `${sub.key}${DIR_CHUNKS_SUFFIX}`), range: places.get(chunk) })
    }
  }
  const unique = new Map(sources.map((source) => [source.name, source]))
  await writeStoredZip(destination, [...unique.values()], usesDir ? MAX_PIKG_DIR_ENTRIES : MAX_PIKG_ENTRIES)
}

/** `pikg info`: read and check a package on the host with the SDK reader. */
export async function inspectPikg(path: string, options: { contents?: boolean } = {}): Promise<PikgInspectionResult> {
  const source = await hostFileSource(path)
  try {
    const inspection = await mapErrors(pikg.inspectPikgSource)(source, { hash: hostHash, contents: options.contents })
    return { ...inspection, pikg_path: resolve(path) } as PikgInspectionResult
  } finally {
    await source.close()
  }
}

/** Write `APPDOC.jwt` into a copy of a checked package: every entry kept as it is, the signature added (or replaced). */
export async function writeSignedPikg(path: string, destination: string, jwt: string): Promise<void> {
  const archive: OpenZip = await openZip(path, MAX_PIKG_DIR_ENTRIES)
  const sources: Array<{ name: string; bytes?: Uint8Array; zip?: { archive: OpenZip; entry: OpenZip['entries'][number] } }> = []
  const order = [APPDOC_ENTRY, APPDOC_JWT_ENTRY, PACKAGE_META_ENTRY]
  const entries = archive.entries.filter((entry) => !entry.isDirectory && entry.name !== APPDOC_JWT_ENTRY)
  entries.sort((left, right) => rank(left.name) - rank(right.name))
  function rank(name: string): number {
    const index = order.indexOf(name)
    return index < 0 ? order.length : index
  }
  for (const entry of entries) {
    if (entry.name === PACKAGE_META_ENTRY) sources.push({ name: APPDOC_JWT_ENTRY, bytes: new TextEncoder().encode(jwt) })
    sources.push({ name: entry.name, zip: { archive, entry } })
  }
  await writeStoredZip(destination, sources, archive.entries.length > MAX_PIKG_ENTRIES ? MAX_PIKG_DIR_ENTRIES : MAX_PIKG_ENTRIES)
}

function invalidSnapshot(message: string): ToolError {
  return new ToolError('INVALID_PACKAGE', message, 6, false, { stage: 'snapshot' })
}
