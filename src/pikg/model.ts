import { buildNamedObjectByJson, OBJ_TYPE_DIR, OBJ_TYPE_PKG, ObjId } from '../ndn_types'
import {
  appDocObjectId,
  appIdFromDid,
  expectSafeInteger,
  invalid,
  isUsageError,
  MODEL_APP_TYPE,
  MODEL_SUB_PACKAGE,
  rejectUnknown,
  validateAppDocShape,
} from './appdoc'
import { type DirWalk, walkDirClosure } from './dir'
import { checkPinnedPackage } from './graph'

/** The model App's artifacts, as buckyos `kernel/buckyos-api/src/local_models.rs` defines them: the `model` section of
 * the weight PackageMeta (`ModelPackageInfo`) and the `local-models` config_feed item (`ModelAppFeedItem`). */
export const MODEL_PACKAGE_SCHEMA = 'buckyos.model/1'
export const MODEL_APP_FEED_SCHEMA_VERSION = 1
export const MODEL_APP_FEED_SUFFIX = '.model_app.json'
export const MODEL_MODES = ['chat', 'embedding', 'rerank', 'tts'] as const
export const MODEL_FILE_ROLE_MODEL = 'model'
/** Formats whose weights are a whole directory the engine reads (`format_is_directory` in Rust): `files` may be empty,
 * names no `model` file and may name files below the top. */
export const MODEL_DIRECTORY_FORMATS = ['mlx'] as const

export function modelFormatIsDirectory(format: string): boolean {
  return MODEL_DIRECTORY_FORMATS.includes(format as never)
}

export interface ModelPackageInfo {
  schema: string
  catalog: { driver: string; id: string }
  variant: string
  format: string
  mode?: (typeof MODEL_MODES)[number]
  files: Array<{ role: string; name: string }>
  mem_mb?: { base: number; per_1k_ctx?: number }
  defaults?: { ctx_size?: number; parallel?: number }
  license: { name: string; url?: string }
  upstream?: Array<{ name: string; url: string; sha256: string; size?: number }>
  origin?: string
}

export interface ModelAppFeedItem {
  schema_version: number
  app_did: string
  app_doc: Record<string, unknown>
  package_meta: Record<string, unknown>
}

export interface ValidatedModelApp {
  app_did: string
  app_id: string
  app_doc_object_id: string
  pkg_id: string
  package_meta_id: string
  /** `cydir:<hex>` of the weight directory. */
  content: string
  size: number
  source_url: string
  model: ModelPackageInfo
  /** The closure, when its objects were given. */
  dir?: DirWalk
}

const PACKAGE_META_FIELDS = ['name', 'author', 'owner', 'create_time', 'last_update_time', 'size', 'content', 'version', 'model']
const SHA256_HEX = /^[0-9a-f]{64}$/

/** The App name of an official model App: `<catalog id>-<variant>`, lower case, every other character a `-`
 * (`model_app_name` in Rust); its DID is `did:bns:<name>.buckyos`. */
export function modelAppName(catalogId: string, variant: string): string {
  return `${catalogId}-${variant}`
    .replace(/[A-Z]/g, (c) => c.toLowerCase())
    .replace(/[^a-z0-9]/g, '-')
    .split('-')
    .filter(Boolean)
    .join('-')
}

/** What is wrong with a PackageMeta `model` section: the checks of `ModelPackageInfo::validate`, and no field it does
 * not know (a typo would silently become part of the Object ID). */
export function modelPackageInfoErrors(value: unknown): string[] {
  const errors: string[] = []
  if (!isRecord(value)) return ['model must be an object']
  const unknown = Object.keys(value).filter((key) =>
    !['schema', 'catalog', 'variant', 'format', 'mode', 'files', 'mem_mb', 'defaults', 'license', 'upstream', 'origin'].includes(key)
  )
  if (unknown.length) errors.push(`model has unknown fields: ${unknown.join(', ')}`)
  if (value.schema !== MODEL_PACKAGE_SCHEMA) errors.push(`model.schema must be ${MODEL_PACKAGE_SCHEMA}`)
  const catalog = value.catalog
  if (!isRecord(catalog) || !nonEmpty(catalog.driver) || !nonEmpty(catalog.id) || Object.keys(catalog).length !== 2) {
    errors.push('model.catalog is {driver, id}')
  }
  if (!nonEmpty(value.variant) || !nonEmpty(value.format)) errors.push('model.variant and model.format are required')
  if (value.mode !== undefined && !MODEL_MODES.includes(value.mode as never)) {
    errors.push(`model.mode is one of ${MODEL_MODES.join(', ')}`)
  }
  const directory = typeof value.format === 'string' && modelFormatIsDirectory(value.format)
  const files = Array.isArray(value.files) ? value.files : []
  const fileName = directory ? safePath : safeName
  if (!Array.isArray(value.files) || files.some((file) => !isRecord(file) || !nonEmpty(file.role) || !fileName(file.name) || Object.keys(file).length !== 2)) {
    errors.push(
      directory
        ? 'model.files is a list of {role, name}, each name a path in the weight directory'
        : 'model.files is a list of {role, name}, each name a file at the top of the weight directory',
    )
  } else {
    if (!directory && !files.some((file) => file.role === MODEL_FILE_ROLE_MODEL)) errors.push('model.files needs a file with role `model`')
    if (new Set(files.map((file) => file.name)).size !== files.length) errors.push('model.files names a file twice')
  }
  if (value.mem_mb !== undefined) {
    const mem = value.mem_mb
    if (!isRecord(mem) || !uint(mem.base) || (mem.per_1k_ctx !== undefined && !uint(mem.per_1k_ctx)) || Object.keys(mem).some((key) => key !== 'base' && key !== 'per_1k_ctx')) {
      errors.push('model.mem_mb is {base, per_1k_ctx?} in MiB')
    }
  }
  if (value.defaults !== undefined) {
    const defaults = value.defaults
    const positive = (field: unknown) => field === undefined || uint(field) && Number(field) > 0 && Number(field) <= 0xffffffff
    if (!isRecord(defaults) || !positive(defaults.ctx_size) || !positive(defaults.parallel) || Object.keys(defaults).some((key) => key !== 'ctx_size' && key !== 'parallel')) {
      errors.push('model.defaults is {ctx_size, parallel}, both positive')
    }
  }
  const license = value.license
  if (!isRecord(license) || !nonEmpty(license.name) || (license.url !== undefined && typeof license.url !== 'string') || Object.keys(license).some((key) => key !== 'name' && key !== 'url')) {
    errors.push('model.license is {name, url?}')
  }
  if (value.upstream !== undefined) {
    const upstream = value.upstream
    if (
      !Array.isArray(upstream) ||
      upstream.some((item) =>
        !isRecord(item) || !safePath(item.name) || !nonEmpty(item.url) || typeof item.sha256 !== 'string' || !SHA256_HEX.test(item.sha256) ||
        (item.size !== undefined && !uint(item.size)) || Object.keys(item).some((key) => !['name', 'url', 'sha256', 'size'].includes(key))
      )
    ) {
      errors.push('model.upstream is a list of {name, url, sha256 (64 lower-case hex), size?}')
    }
  }
  if (value.origin !== undefined && typeof value.origin !== 'string') errors.push('model.origin must be a string')
  return errors
}

/** A model App: its AppDoc (`app_type` `model`, only `pkg_list.model`) and the PackageMeta it pins — id, identity,
 * owner and author, a `cydir` content with its total size, a valid `model` section. With the closure's objects, the
 * DirObject is walked too: its size is the PackageMeta's and every file `files` names is in it. `upstream` is where
 * the weights come from: the same files, or for converted weights the sources of the conversion, which are not in
 * the directory (the files of it that are, `pikg build` checks against their digests). */
export function validateModelApp(
  appDoc: Record<string, unknown>,
  packageMeta: Record<string, unknown>,
  objects?: Map<string, unknown>,
): ValidatedModelApp {
  validateAppDocShape(appDoc)
  if (appDoc.app_type !== MODEL_APP_TYPE) throw invalid('appdoc', 'APPDOC.app_type must be model')
  const desc = (appDoc.pkg_list as Record<string, Record<string, unknown>>)[MODEL_SUB_PACKAGE]
  const pinned = checkPinnedPackage(appDoc, MODEL_SUB_PACKAGE, desc, () => packageMeta)
  try {
    rejectUnknown(packageMeta, PACKAGE_META_FIELDS, 'PackageMeta(model)')
  } catch (error) {
    if (isUsageError(error)) throw invalid('package-meta', error.message)
    throw error
  }
  const content = packageMeta.content
  let contentId: ObjId | undefined
  try {
    contentId = typeof content === 'string' ? ObjId.fromString(content) : undefined
  } catch {
    contentId = undefined
  }
  if (!contentId || contentId.objType !== OBJ_TYPE_DIR || contentId.toString() !== content) {
    throw invalid('content', 'PackageMeta(model).content must be the cydir of the weight directory')
  }
  const size = expectSafeInteger(packageMeta.size, 'PackageMeta(model).size')
  if (size === 0) throw invalid('content', 'PackageMeta(model).size must be the total size of the weights')
  const modelErrors = modelPackageInfoErrors(packageMeta.model)
  if (modelErrors.length) throw invalid('model', modelErrors.join('; '))
  const model = packageMeta.model as ModelPackageInfo
  let dir: DirWalk | undefined
  if (objects) {
    dir = walkDirClosure(content as string, objects)
    if (dir.totalSize !== size) throw invalid('dir', 'the weight directory is not the size the PackageMeta gives')
    const present = new Set(dir.files.map((file) => file.path))
    const missing = model.files.map((file) => file.name).filter((name) => !present.has(name))
    if (missing.length) throw invalid('dir', `the weight directory has no ${[...new Set(missing)].join(', ')}`)
  }
  const appDid = String(appDoc.did)
  return {
    app_did: appDid,
    app_id: appIdFromDid(appDid),
    app_doc_object_id: appDocObjectId(appDoc),
    pkg_id: pinned.pkgId,
    package_meta_id: pinned.pkgObjid,
    content: content as string,
    size,
    source_url: String(desc.source_url),
    model,
    ...(dir ? { dir } : {}),
  }
}

/** The `local-models` config_feed item of a checked model App (`<app name>.model_app.json` under `model_apps/apps/`). */
export function modelAppFeedItem(appDoc: Record<string, unknown>, packageMeta: Record<string, unknown>): ModelAppFeedItem {
  const validated = validateModelApp(appDoc, packageMeta)
  return { schema_version: MODEL_APP_FEED_SCHEMA_VERSION, app_did: validated.app_did, app_doc: appDoc, package_meta: packageMeta }
}

/** Read a feed item back: its schema version and DID, then the model App it carries. */
export function validateModelAppFeedItem(value: unknown): ValidatedModelApp {
  if (!isRecord(value) || value.schema_version !== MODEL_APP_FEED_SCHEMA_VERSION || !isRecord(value.app_doc) || !isRecord(value.package_meta)) {
    throw invalid('feed', `a model_app item is {schema_version: ${MODEL_APP_FEED_SCHEMA_VERSION}, app_did, app_doc, package_meta}`)
  }
  const validated = validateModelApp(value.app_doc, value.package_meta)
  if (value.app_did !== validated.app_did) throw invalid('feed', 'the item app_did is not the AppDoc DID')
  return validated
}

/** `.cyobj` record (cyfs-ndn-dir `SidecarRecord`) that puts the PackageMeta on a download server next to the weights. */
export function packageMetaCyobj(packageMeta: Record<string, unknown>): { obj_type: string; obj_id: string; obj_json: Record<string, unknown> } {
  return { obj_type: OBJ_TYPE_PKG, obj_id: buildNamedObjectByJson(OBJ_TYPE_PKG, packageMeta)[0].toString(), obj_json: packageMeta }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function nonEmpty(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0
}

function uint(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/** A relative path of safe names: no empty, `.` or `..` part, no `\\`. */
function safePath(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0 && value.split('/').every(safeName)
}

function safeName(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0 && value !== '.' && value !== '..' && !/[/\\\0]/.test(value)
}
