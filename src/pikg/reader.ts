import { verifyBundle } from '../aiws_ext'
import { OBJ_TYPE_CHUNK_LIST, ObjId } from '../ndn_types'
import {
  AIWS_SUB_PACKAGE,
  APPDOC_ENTRY,
  APPDOC_JWT_ENTRY,
  appDocObjectId,
  appIdFromDid,
  invalid,
  isUsageError,
  MAX_APPDOC_BYTES,
  MAX_METADATA_ENTRY_BYTES,
  MAX_METADATA_TOTAL_BYTES,
  PACKAGE_META_ENTRY,
  PACKAGE_META_SCHEMA,
  parseJsonObject,
  parseJsonValue,
  parsePackageMeta,
} from './appdoc'
import { CHUNKS_PREFIX, chunkEntryName, type DirWalk, namedObjectId, OBJECTS_PREFIX } from './dir'
import { isPikgError } from './errors'
import { EXT_TOOLS_APP_TYPE, verifyExtToolsPayload } from './ext_tools'
import { type ValidatedPikg, validateObjectGraph } from './graph'
import { type PikgSignature, verifyAppDocJwt } from './signature'
import { blobSource, bytesSource, cachedSource, type PikgHashFactory, type PikgSource, sha256Hash, sourceDigest } from './source'
import { readTarGz } from './tar'
import { MAX_PIKG_DIR_ENTRIES, MAX_PIKG_ENTRIES, openZipSource, readZipEntry, verifyZipEntry, type ZipArchive, zipEntryStream } from './zip'

export const PIKG_MEDIA_TYPE = 'application/vnd.buckyos.pikg+zip'
const MAX_AIWS_PAYLOAD_BYTES = 256 * 1024 * 1024
const LEGACY_APPDOC_WT_ENTRY = 'APPDOC.wt'

export interface PikgSubpackageView {
  key: string
  selector: Record<string, string> | null
  required: boolean
  pkg_id: string
  pkg_objid: string
  payload: { path: string; size: number; digest: string; format: 'tar.gz' | 'dir' }
  docker_image_name?: string
  docker_image_digest?: string
  /** A `dir` sub package: how many files, directories, objects and chunks its closure has. */
  dir?: { files: number; directories: number; objects: number; chunks: number }
}

/** What a package is, after every check passed. */
export interface PikgInspection {
  schema_version: 1
  /** An `aiws` package: its bundle checked like the AI Workspace library does. */
  aiws?: Record<string, unknown>
  /** An `ext_tools` package: what its `ext-manifest.json` says, checked against every payload. */
  ext_tools?: Record<string, unknown>
  protocol: string
  size: number
  /** `sha256:<hex>` of the whole file. */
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
  /** The App Document (the signed claims when there is a signature). */
  app_doc: Record<string, unknown>
  app_doc_form: 'unsigned' | 'signed' | 'both'
  canonical_match: boolean
  /** The verified signer of `APPDOC.jwt`; null without one. A signature that does not verify rejects the package. */
  signature: PikgSignature | null
  subpackages: PikgSubpackageView[]
  /** `objects/` entries outside every `dir` closure (proofs, receipts): id checked, otherwise not used. */
  attached_objects: string[]
  offline_content_validation: 'passed' | 'skipped'
  signature_validation: 'verified' | 'not-present'
  publication_validation: 'not-checked'
}

export interface PikgInspectOptions {
  /** SHA-256 implementation (the CLI passes the host's). */
  hash?: PikgHashFactory
  /** Check payload bytes (hashes, chunks, the aiws bundle, ext_tools payloads). Default true; false checks only the
   * structure, the App Document, the signature and the object graph. */
  contents?: boolean
}

export async function inspectPikgBytes(bytes: Uint8Array, options: PikgInspectOptions = {}): Promise<PikgInspection> {
  return await inspectPikgSource(bytesSource(bytes), options)
}

export async function inspectPikgBlob(blob: Blob, options: PikgInspectOptions = {}): Promise<PikgInspection> {
  return await inspectPikgSource(blobSource(blob), options)
}

/** Read and check a whole package from any random-access source; nothing is written anywhere. */
export async function inspectPikgSource(source: PikgSource, options: PikgInspectOptions = {}): Promise<PikgInspection> {
  try {
    return await inspect(cachedSource(source), options)
  } catch (error) {
    if (isUsageError(error)) throw invalid('appdoc', error.message)
    if (isPikgError(error)) throw error
    throw invalid('container', error instanceof Error ? error.message : String(error))
  }
}

async function inspect(source: PikgSource, options: PikgInspectOptions): Promise<PikgInspection> {
  const hash = options.hash ?? sha256Hash
  const contents = options.contents ?? true
  const archive = await openZipSource(source, MAX_PIKG_DIR_ENTRIES)
  let metadataTotal = 0
  for (const entry of archive.entries) {
    if (entry.isDirectory) continue
    if (
      entry.name === APPDOC_ENTRY || entry.name === APPDOC_JWT_ENTRY || entry.name === PACKAGE_META_ENTRY ||
      entry.name.startsWith(OBJECTS_PREFIX) && entry.name.endsWith('.json')
    ) {
      const limit = entry.name === APPDOC_ENTRY || entry.name === APPDOC_JWT_ENTRY ? MAX_APPDOC_BYTES : MAX_METADATA_ENTRY_BYTES
      if (entry.size > limit) throw invalid('limits', `metadata entry exceeds limit: ${entry.name}`)
      metadataTotal += entry.size
    }
  }
  if (metadataTotal > MAX_METADATA_TOTAL_BYTES) throw invalid('limits', 'PIKG metadata exceeds the total size limit')
  if (archive.byName.has(LEGACY_APPDOC_WT_ENTRY)) throw invalid('appdoc', 'legacy APPDOC.wt is not supported')
  const jsonEntry = archive.byName.get(APPDOC_ENTRY)
  const jwtEntry = archive.byName.get(APPDOC_JWT_ENTRY)
  if (!jsonEntry && !jwtEntry) throw invalid('appdoc', 'PIKG has no App Document')

  const jsonDoc = jsonEntry ? parseJsonObject(await readZipEntry(archive, jsonEntry, MAX_APPDOC_BYTES, hash), APPDOC_ENTRY) : undefined
  let signed: { claims: Record<string, unknown>; signature: PikgSignature } | undefined
  if (jwtEntry) {
    let jwt: string
    try {
      jwt = new TextDecoder('utf-8', { fatal: true }).decode(await readZipEntry(archive, jwtEntry, MAX_APPDOC_BYTES, hash)).trim()
    } catch (error) {
      if (isPikgError(error)) throw error
      throw invalid('signature', 'APPDOC.jwt is not UTF-8')
    }
    signed = await verifyAppDocJwt(jwt)
  }
  if (jsonDoc && signed && appDocObjectId(jsonDoc) !== appDocObjectId(signed.claims)) {
    throw invalid('signature', 'APPDOC.json and APPDOC.jwt have different canonical documents')
  }
  const appDoc = signed?.claims ?? jsonDoc!
  const metaEntry = archive.byName.get(PACKAGE_META_ENTRY)
  if (!metaEntry) throw invalid('package-meta', 'PACKAGE_META.json is required')
  const packageMeta = parsePackageMeta(
    parseJsonObject(await readZipEntry(archive, metaEntry, MAX_METADATA_ENTRY_BYTES, hash), PACKAGE_META_ENTRY),
  )
  const usesDir = Object.values(packageMeta.content_index).some((entry) => (entry as { format?: unknown })?.format === 'dir')
  if (!usesDir && archive.entries.length > MAX_PIKG_ENTRIES) throw invalid('structure', 'PIKG has too many entries')

  const objects = new Map<string, unknown>()
  const chunkEntries = new Map<string, string>()
  for (const entry of archive.entries) {
    if (entry.isDirectory) continue
    if (entry.name.startsWith(OBJECTS_PREFIX)) {
      const match = /^objects\/([^/]+)\.json$/.exec(entry.name)
      if (!match) throw invalid('object-graph', `invalid object entry path: ${entry.name}`, entry.name)
      const id = parseId(match[1], entry.name)
      const value = parseJsonValue(await readZipEntry(archive, entry, MAX_METADATA_ENTRY_BYTES, hash), entry.name)
      let computed: string
      try {
        computed = namedObjectId(id.objType, value)
      } catch (error) {
        if (isPikgError(error) && id.objType === OBJ_TYPE_CHUNK_LIST) throw invalid('object-graph', error.message, entry.name)
        throw invalid('object-graph', `object entry cannot be hashed: ${entry.name}`, entry.name)
      }
      if (computed !== match[1]) throw invalid('object-graph', `object entry ID mismatch: ${entry.name}`, entry.name)
      objects.set(match[1], value)
    } else if (entry.name.startsWith(CHUNKS_PREFIX)) {
      const id = entry.name.slice(CHUNKS_PREFIX.length)
      if (id.includes('/') || !parseId(id, entry.name).isChunk()) {
        throw invalid('dir', `invalid chunk entry path: ${entry.name}`, entry.name)
      }
      if (entry.compression !== 0) throw invalid('dir', `a chunk entry is stored, not compressed: ${entry.name}`, entry.name)
      chunkEntries.set(id, entry.name)
    }
  }

  const payloads = new Map<string, { size: number; sha256?: string }>()
  for (const value of Object.values(packageMeta.content_index)) {
    const content = value as { path?: unknown; format?: unknown; size?: unknown; digest?: unknown }
    if (content?.format !== 'tar.gz' || typeof content.path !== 'string') continue
    const entry = archive.byName.get(content.path)
    if (!entry || entry.isDirectory) throw invalid('content-index', `content entry is missing: ${content.path}`)
    if (entry.size !== content.size) throw invalid('content-index', `content entry size mismatch: ${content.path}`, content.path)
    const expected = typeof content.digest === 'string' ? /^sha256:([0-9a-fA-F]{64})$/.exec(content.digest)?.[1] : undefined
    if (!expected) throw invalid('digest', `content_index digest must be sha256:<64 lowercase hex>: ${content.path}`)
    if (contents) {
      const digest = await verifyZipEntry(archive, entry, expected, hash)
      payloads.set(content.path, { size: digest.size, sha256: digest.sha256 })
    } else {
      payloads.set(content.path, { size: entry.size })
    }
  }
  const validated = validateObjectGraph(appDoc, packageMeta, {
    payload: (path) => payloads.get(path),
    objects,
  })

  const closures = new Set<string>()
  const closureChunks = new Map<string, number>()
  for (const sub of validated.subpackages) {
    if (!sub.dir) continue
    for (const id of sub.dir.objects) closures.add(id)
    for (const [chunk, length] of sub.dir.chunks) closureChunks.set(chunk, length)
  }
  for (const [chunk, length] of closureChunks) {
    const name = chunkEntries.get(chunk)
    if (!name) throw invalid('dir', `chunk is not in the package: ${chunk}`)
    const entry = archive.byName.get(name)!
    if (entry.size !== length) throw invalid('dir', `chunk entry size mismatch: ${name}`, name)
    if (contents) {
      const digest = await verifyZipEntry(archive, entry, undefined, hash)
      if (digest.sha256 !== chunk.slice(-64)) {
        throw invalid('content', `chunk does not match its id: ${name}`, name)
      }
    }
  }
  for (const [chunk, name] of chunkEntries) {
    if (!closureChunks.has(chunk)) throw invalid('dir', `chunk entry belongs to no dir sub package: ${name}`, name)
  }

  let aiws: Record<string, unknown> | undefined
  if (contents && appDoc.app_type === 'aiws') {
    const sub = validated.subpackages.find((item) => item.key === AIWS_SUB_PACKAGE)!
    const files = sub.dir
      ? await dirFiles(archive, sub.dir, hash)
      : new Map((await readTarGz(await readZipEntry(archive, archive.byName.get(sub.payload_path)!, MAX_AIWS_PAYLOAD_BYTES, hash), MAX_AIWS_PAYLOAD_BYTES)).map((file) => [file.path, file.bytes]))
    aiws = await verifyAiwsFiles(files)
  }
  let extTools: Record<string, unknown> | undefined
  if (contents && appDoc.app_type === EXT_TOOLS_APP_TYPE) {
    for (const sub of validated.subpackages) {
      const manifest = await verifyExtToolsPayload(zipEntryStream(archive, archive.byName.get(sub.payload_path)!), sub.key, appDoc)
      extTools ??= { ...manifest }
    }
  }
  const pikgDigest = await sourceDigest(source, hash)
  return inspectionView(validated, {
    size: source.size,
    pikgDigest: `sha256:${pikgDigest}`,
    form: jsonEntry && jwtEntry ? 'both' : jwtEntry ? 'signed' : 'unsigned',
    signature: signed?.signature ?? null,
    attached: [...objects.keys()].filter((id) => !closures.has(id)).sort(),
    contents,
    aiws,
    extTools,
  })
}

function inspectionView(
  validated: ValidatedPikg,
  extra: {
    size: number
    pikgDigest: string
    form: PikgInspection['app_doc_form']
    signature: PikgSignature | null
    attached: string[]
    contents: boolean
    aiws?: Record<string, unknown>
    extTools?: Record<string, unknown>
  },
): PikgInspection {
  const appDoc = validated.appDoc
  return {
    schema_version: 1,
    ...(extra.aiws ? { aiws: extra.aiws } : {}),
    ...(extra.extTools ? { ext_tools: extra.extTools } : {}),
    protocol: PACKAGE_META_SCHEMA,
    size: extra.size,
    pikg_digest: extra.pikgDigest,
    valid: true,
    app: {
      did: String(appDoc.did),
      app_id: appIdFromDid(String(appDoc.did)),
      ...(typeof appDoc.name === 'string' ? { name: appDoc.name } : {}),
      app_type: String(appDoc.app_type),
      version: String(appDoc.version),
      owner: String(appDoc.owner),
      app_doc_object_id: validated.appDocObjectId,
    },
    app_doc: appDoc,
    app_doc_form: extra.form,
    canonical_match: true,
    signature: extra.signature,
    subpackages: validated.subpackages.map((sub) => ({
      key: sub.key,
      selector: sub.selector,
      required: sub.required,
      pkg_id: sub.pkg_id,
      pkg_objid: sub.pkg_objid,
      payload: { path: sub.payload_path, size: sub.payload_size, digest: sub.payload_digest, format: sub.format },
      ...(sub.docker_image_name ? { docker_image_name: sub.docker_image_name } : {}),
      ...(sub.docker_image_digest ? { docker_image_digest: sub.docker_image_digest } : {}),
      ...(sub.dir
        ? { dir: { files: sub.dir.files.length, directories: sub.dir.directories.length, objects: sub.dir.objects.size, chunks: sub.dir.chunks.size } }
        : {}),
    })),
    attached_objects: extra.attached,
    offline_content_validation: extra.contents ? 'passed' : 'skipped',
    signature_validation: extra.signature ? 'verified' : 'not-present',
    publication_validation: 'not-checked',
  }
}

/** The files of a `dir` sub package, from its chunks (checked by the caller). */
async function dirFiles(archive: ZipArchive, walk: DirWalk, hash: PikgHashFactory): Promise<Map<string, Uint8Array>> {
  if (walk.totalSize > MAX_AIWS_PAYLOAD_BYTES) throw invalid('limits', 'payload expands beyond the size limit')
  const files = new Map<string, Uint8Array>()
  for (const file of walk.files) {
    const bytes = new Uint8Array(file.size)
    let offset = 0
    for (const chunk of file.chunks) {
      const entry = archive.byName.get(chunkEntryName(chunk))!
      const part = await readZipEntry(archive, entry, entry.size, hash)
      bytes.set(part, offset)
      offset += part.length
    }
    files.set(file.path, bytes)
  }
  return files
}

/** Check an AIWS bundle the way the AI Workspace library does (digests, component.json, the templates' shape, snapshot,
 * digest and required controls, no file outside a control, a template or the manifest). */
export async function verifyAiwsFiles(files: Map<string, Uint8Array>): Promise<Record<string, unknown>> {
  let checked
  try {
    checked = await verifyBundle(files)
  } catch (error) {
    throw invalid('aiws', `aiws bundle: ${error instanceof Error ? error.message : String(error)}`)
  }
  const errors = checked.diagnostics.filter((d) => d.severity === 'error')
  if (errors.length > 0) throw invalid('aiws', `aiws bundle: ${errors.map((d) => `${d.file}: ${d.message}`).join('; ')}`)
  return {
    manifest_version: checked.manifest.manifest_version,
    controls: checked.manifest.controls.map((c) => ({ ident: c.ident, kind: c.kind, version: c.version, digest: c.digest })),
    templates: (checked.manifest.workspace_templates ?? []).map((t) => ({ id: t.id, title: t.title, ...(t.category ? { category: t.category } : {}), digest: t.digest, requires: t.requires })),
  }
}

export async function verifyAiwsTarGz(tarGz: Uint8Array): Promise<Record<string, unknown>> {
  return await verifyAiwsFiles(new Map((await readTarGz(tarGz, MAX_AIWS_PAYLOAD_BYTES)).map((file) => [file.path, file.bytes])))
}

function parseId(value: string, entry: string): ObjId {
  try {
    const id = ObjId.fromString(value)
    if (id.toString() !== value) throw new Error('not canonical')
    return id
  } catch {
    throw invalid('object-graph', `invalid object entry ID: ${entry}`, entry)
  }
}
