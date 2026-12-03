import { ChunkId, hexToBytes, OBJ_TYPE_DIR, OBJ_TYPE_PKG, buildNamedObjectByJson, ObjId } from '../ndn_types'
import {
  appDocObjectId,
  assertSelectorForPackage,
  canonicalSelectorForPackage,
  type ContentIndexEntry,
  deriveNamespaceForPackage,
  derivedSelector,
  expectNonEmptyString,
  expectObject,
  expectSafeInteger,
  invalid,
  isUsageError,
  MODEL_APP_TYPE,
  OBJECT_ID,
  optionalNonEmptyString,
  type PackageMetaFile,
  packageUniqueName,
  parsePackageId,
  parseSha256,
  rejectUnknown,
  SHA256_DIGEST,
  validateAppDocShape,
  validateSubpackageNameForPackage,
} from './appdoc'
import { objectEntryName, walkDirClosure, type DirWalk } from './dir'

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
  /** A `dir` sub package: what its closure holds. */
  dir?: DirWalk
}

export interface ValidatedPikg {
  appDoc: Record<string, unknown>
  appDocObjectId: string
  packageMeta: PackageMetaFile
  subpackages: ValidatedSubpackage[]
}

export interface GraphContents {
  /** A `tar.gz` payload by its path: its size and, when contents are checked, its sha256 hex. */
  payload(path: string): { size: number; sha256?: string } | undefined
  /** The objects of the package (`objects/<id>.json`), id → value, ids already checked. */
  objects: Map<string, unknown>
}

/** The AppDoc, PACKAGE_META.json and the payloads agree: one payload per sub package, names in the App's namespace,
 * PackageMeta ids, owners, sizes and contents; a `dir` sub package's closure complete and well formed. */
export function validateObjectGraph(
  appDoc: Record<string, unknown>,
  packageMeta: PackageMetaFile,
  contents: GraphContents,
): ValidatedPikg {
  validateAppDocShape(appDoc)
  if (appDoc.app_type === MODEL_APP_TYPE) {
    throw invalid('appdoc', 'a model App has no .pikg: its weights are fetched by reference (pkg_list.model.source_url)')
  }
  const appId = appDocObjectId(appDoc)
  if (packageMeta.app_doc_id !== appId) {
    throw invalid('object-graph', 'PACKAGE_META.json app_doc_id does not match APPDOC')
  }
  const pkgList = appDoc.pkg_list as Record<string, unknown>
  const referenced = new Set<string>()
  const subpackages: ValidatedSubpackage[] = []
  const contentBySubpackage = new Map<string, ContentIndexEntry>()
  for (const [digest, raw] of Object.entries(packageMeta.content_index)) {
    const entry = validateContentIndexEntry(raw, `content_index.${digest}`)
    if (entry.digest !== digest) throw invalid('content-index', `digest key mismatch: ${digest}`)
    if (entry.format === 'dir' && appDoc.app_type !== 'aiws') {
      throw invalid('content-index', `a dir sub package is only accepted in an aiws package: ${entry.sub_pkg_name}`)
    }
    if (entry.format === 'tar.gz') {
      const expectedHex = parseSha256(digest, `content_index.${digest}`)
      const payload = contents.payload(entry.path)
      if (!payload) throw invalid('content-index', `payload is missing: ${entry.path}`, entry.path)
      if (payload.size !== entry.size || payload.sha256 !== undefined && payload.sha256 !== expectedHex) {
        throw invalid('content', `payload does not match content index: ${entry.path}`, entry.path)
      }
    }
    if (contentBySubpackage.has(entry.sub_pkg_name)) {
      throw invalid('content-index', `subpackage has more than one payload: ${entry.sub_pkg_name}`)
    }
    contentBySubpackage.set(entry.sub_pkg_name, entry)
  }

  const dependencyNames = new Set<string>()
  for (const [key, rawDesc] of Object.entries(pkgList).sort(([left], [right]) => left.localeCompare(right))) {
    validateSubpackageNameForPackage(key)
    const desc = expectObject(rawDesc, `APPDOC.pkg_list.${key}`)
    asInvalid('appdoc', () =>
      rejectUnknown(
        desc,
        ['pkg_id', 'pkg_objid', 'docker_image_name', 'docker_image_digest', 'source_url', 'selector', 'required'],
        `APPDOC.pkg_list.${key}`,
      )
    )
    if (desc.source_url !== undefined) {
      throw invalid('self-contained', `source_url is not allowed for bundled App: ${key}`)
    }
    const { pkgId, pkgObjid, name: metaName, packageObject } = checkPinnedPackage(
      appDoc,
      key,
      desc,
      (id) => packageMeta.package_objects[id],
    )
    const entry = contentBySubpackage.get(key)
    if (!entry) throw invalid('content-index', `content index is missing for ${key}`)
    const metaSize = expectSafeInteger(packageObject.size, `PackageMeta(${key}).size`)
    if (metaSize !== entry.size) throw invalid('content', `PackageMeta size mismatch: ${key}`)
    const content = expectNonEmptyString(packageObject.content, `PackageMeta(${key}).content`)
    let dir: DirWalk | undefined
    if (entry.format === 'dir') {
      if (content !== entry.digest) throw invalid('content', `PackageMeta content is not the DirObject of ${key}`)
      dir = walkDirClosure(entry.digest, contents.objects)
      if (dir.totalSize !== entry.size) throw invalid('dir', `DirObject size of ${key} is not the indexed size`)
    } else {
      const sha256 = contents.payload(entry.path)?.sha256
      validateChunkContent(content, entry.size, sha256, parseSha256(entry.digest, `content_index.${entry.digest}`), key)
    }
    const selector = canonicalSelectorForPackage(desc.selector, `APPDOC.pkg_list.${key}.selector`)
    assertSelectorForPackage(key, selector)
    if (desc.required !== undefined && typeof desc.required !== 'boolean') {
      throw invalid('appdoc', `required must be boolean: ${key}`)
    }
    const dockerImageName = optionalNonEmptyString(desc.docker_image_name, `APPDOC.pkg_list.${key}.docker_image_name`)
    const dockerImageDigest = optionalNonEmptyString(desc.docker_image_digest, `APPDOC.pkg_list.${key}.docker_image_digest`)
    if (dockerImageDigest && !SHA256_DIGEST.test(dockerImageDigest)) {
      throw invalid('appdoc', `invalid Docker image digest: ${key}`)
    }
    referenced.add(pkgObjid)
    dependencyNames.add(metaName)
    subpackages.push({
      key,
      selector: selector ?? derivedSelector(key) ?? null,
      required: desc.required === undefined ? true : desc.required,
      pkg_id: pkgId,
      pkg_objid: pkgObjid,
      format: entry.format,
      payload_path: entry.path,
      payload_size: entry.size,
      payload_digest: entry.digest,
      ...(dockerImageName ? { docker_image_name: dockerImageName } : {}),
      ...(dockerImageDigest ? { docker_image_digest: dockerImageDigest } : {}),
      ...(dir ? { dir } : {}),
    })
  }
  if (subpackages.length === 0) throw invalid('appdoc', 'AppDoc.pkg_list must not be empty')
  for (const key of Object.keys(packageMeta.package_objects)) {
    if (!referenced.has(key)) throw invalid('object-graph', `unreferenced PackageMeta object: ${key}`)
  }
  if (contentBySubpackage.size !== subpackages.length) {
    throw invalid('content-index', 'content index and pkg_list have different subpackages')
  }
  if (dependencyNames.size !== subpackages.length) {
    throw invalid('self-contained', 'AppDoc package identities are not unique')
  }
  return { appDoc, appDocObjectId: appId, packageMeta, subpackages }
}

/** One `pkg_list` entry and the PackageMeta it pins: an exact App version, a name inside the App's namespace, the
 * PackageMeta's own Object ID, identity, owner and author, no third-party dependencies. */
export function checkPinnedPackage(
  appDoc: Record<string, unknown>,
  key: string,
  desc: Record<string, unknown>,
  packageObjectOf: (pkgObjid: string) => Record<string, unknown> | undefined,
): { pkgId: string; pkgObjid: string; name: string; packageObject: Record<string, unknown> } {
  const appVersion = String(appDoc.version)
  const namespace = deriveNamespaceForPackage(appDoc)
  const pkgId = expectNonEmptyString(desc.pkg_id, `APPDOC.pkg_list.${key}.pkg_id`)
  const parsedId = parsePackageId(pkgId, key)
  if (parsedId.version !== appVersion) {
    throw invalid('namespace', `subpackage ${key} must use App version ${appVersion}`)
  }
  const uniqueName = packageUniqueName(parsedId.name, key)
  const namespacePrefix = uniqueName.endsWith(`.${namespace}`) ? uniqueName.slice(0, -namespace.length - 1) : undefined
  if (
    uniqueName !== namespace &&
    (!namespacePrefix || namespacePrefix.includes('.') || !/^[a-z0-9][a-z0-9_-]*$/.test(namespacePrefix))
  ) {
    throw invalid('namespace', `subpackage ${key} is outside App package namespace`)
  }
  const pkgObjid = expectNonEmptyString(desc.pkg_objid, `APPDOC.pkg_list.${key}.pkg_objid`)
  if (!OBJECT_ID.test(pkgObjid) || !pkgObjid.startsWith('pkg:')) {
    throw invalid('object-graph', `subpackage ${key} has an invalid pkg_objid`)
  }
  const packageObject = packageObjectOf(pkgObjid)
  if (!packageObject) throw invalid('object-graph', `PackageMeta is missing for ${key}`)
  const computed = buildNamedObjectByJson(OBJ_TYPE_PKG, packageObject)[0].toString()
  if (computed !== pkgObjid) throw invalid('object-graph', `PackageMeta Object ID mismatch: ${key}`)
  const metaName = expectNonEmptyString(packageObject.name, `PackageMeta(${key}).name`)
  const metaVersion = expectNonEmptyString(packageObject.version, `PackageMeta(${key}).version`)
  if (metaName !== parsedId.name || metaVersion !== parsedId.version) {
    throw invalid('namespace', `PackageMeta identity does not match pkg_id: ${key}`)
  }
  if (packageObject.owner !== appDoc.owner || packageObject.author !== appDoc.author) {
    throw invalid('namespace', `PackageMeta owner/author does not match AppDoc: ${key}`)
  }
  const metaDeps = packageObject.deps
  if (metaDeps !== undefined && Object.keys(expectObject(metaDeps, `PackageMeta(${key}).deps`)).length) {
    throw invalid('self-contained', `third-party PackageMeta dependencies are not allowed: ${key}`)
  }
  return { pkgId, pkgObjid, name: metaName, packageObject }
}

function validateContentIndexEntry(value: unknown, label: string): ContentIndexEntry {
  const entry = expectObject(value, label)
  asInvalid('content-index', () => rejectUnknown(entry, ['sub_pkg_name', 'path', 'format', 'size', 'digest'], label))
  const subpackage = expectNonEmptyString(entry.sub_pkg_name, `${label}.sub_pkg_name`)
  validateSubpackageNameForPackage(subpackage)
  const path = expectNonEmptyString(entry.path, `${label}.path`)
  const size = expectSafeInteger(entry.size, `${label}.size`)
  const digest = expectNonEmptyString(entry.digest, `${label}.digest`)
  if (entry.format === 'tar.gz') {
    if (path !== `${subpackage}.tar.gz`) throw invalid('content-index', `invalid payload path: ${path}`)
    parseSha256(digest, `${label}.digest`)
    return { sub_pkg_name: subpackage, path, format: 'tar.gz', size, digest }
  }
  if (entry.format === 'dir') {
    let id: ObjId
    try {
      id = ObjId.fromString(digest)
    } catch {
      throw invalid('content-index', `${label}.digest of a dir sub package is its DirObject id`)
    }
    if (id.objType !== OBJ_TYPE_DIR || id.toString() !== digest) {
      throw invalid('content-index', `${label}.digest of a dir sub package is its DirObject id`)
    }
    if (path !== objectEntryName(digest)) throw invalid('content-index', `invalid payload path: ${path}`)
    return { sub_pkg_name: subpackage, path, format: 'dir', size, digest }
  }
  throw invalid('content-index', `invalid payload format: ${path}`)
}

function validateChunkContent(content: string, size: number, sha256: string | undefined, indexed: string, key: string): void {
  let chunk: ChunkId
  try {
    chunk = ChunkId.fromString(content)
  } catch {
    throw invalid('content', `PackageMeta content is not a ChunkId: ${key}`)
  }
  if (!['sha256', 'mix256'].includes(chunk.chunkType)) {
    throw invalid('content', `unsupported PackageMeta ChunkId type: ${key}`)
  }
  const hash = hexToBytes(sha256 ?? indexed)
  const expected = chunk.chunkType === 'mix256' ? ChunkId.fromMix256Result(size, hash) : ChunkId.fromSha256Result(hash)
  if (chunk.toString() !== expected.toString()) {
    throw invalid('content', `PackageMeta ChunkId digest mismatch: ${key}`)
  }
}

function asInvalid<T>(stage: string, check: () => T): T {
  try {
    return check()
  } catch (error) {
    if (isUsageError(error)) throw invalid(stage, error.message)
    throw error
  }
}
