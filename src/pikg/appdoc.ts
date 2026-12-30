import * as ndn from '../ndn_types'
import { isBrowserOpenMode, isBrowserOpenModes } from '../open_app'
import { invalid as invalidAt, isPikgError, PikgError, usage } from './errors'
import { sha256Hex } from './source'
import { EXT_TOOLS_APP_TYPE, extToolsPlatformOfKey } from './ext_tools'

/** The sub-package of an `aiws` package: the AIWS bundle (aiws-manifest.json plus controls/<dir>/<file> and, from
 * manifest_version 3, Workspace templates under templates/<id>/). */
export const AIWS_SUB_PACKAGE = 'aiws'

/** A model App (buckyos `local_models.rs`): one weight model, its only sub package `model` a `dir` given by reference
 * (`pkg_objid` + `source_url`), never carried in a `.pikg`. */
export const MODEL_APP_TYPE = 'model'
export const MODEL_SUB_PACKAGE = 'model'

export const PACKAGE_META_SCHEMA = 'buckyos.pikg.package-meta.v1'
export const DIST_MANIFEST_NAME = '.buckyos-pikg-dist.json'
export const APPDOC_ENTRY = 'APPDOC.json'
export const APPDOC_JWT_ENTRY = 'APPDOC.jwt'
export const PACKAGE_META_ENTRY = 'PACKAGE_META.json'
export const MAX_APPDOC_BYTES = 1024 * 1024
export const MAX_METADATA_ENTRY_BYTES = 8 * 1024 * 1024
export const MAX_METADATA_TOTAL_BYTES = 64 * 1024 * 1024

const SAFE_SUBPACKAGE = /^[A-Za-z0-9._-]+$/
const SAFE_BNS_LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/
export const SHA256_DIGEST = /^sha256:([0-9a-fA-F]{64})$/
export const OBJECT_ID = /^(appdoc|pkg):[0-9a-f]{64}$/

export interface ContentIndexEntry {
  sub_pkg_name: string
  path: string
  format: 'tar.gz' | 'dir'
  size: number
  digest: string
}

export interface PackageMetaFile {
  '@schema': typeof PACKAGE_META_SCHEMA
  app_doc_id: string
  package_objects: Record<string, Record<string, unknown>>
  content_index: Record<string, ContentIndexEntry>
}


export function validateSubpackageName(name: string): void {
  if (!SAFE_SUBPACKAGE.test(name) || name === '.' || name === '..') {
    throw usage('INVALID_SUBPACKAGE_NAME', `invalid subpackage name: ${name}`)
  }
}

export function normalizeArch(value: string): string {
  switch (value.trim().toLowerCase()) {
    case 'amd64':
    case 'x86_64':
    case 'x64':
      return 'x86_64'
    case 'arm64':
    case 'aarch64':
      return 'aarch64'
    default:
      return value.trim().toLowerCase()
  }
}

export function normalizeOs(value: string): string {
  switch (value.trim().toLowerCase()) {
    case 'darwin':
    case 'apple':
    case 'macos':
    case 'osx':
      return 'macos'
    case 'win':
    case 'win32':
    case 'windows':
      return 'windows'
    default:
      return value.trim().toLowerCase()
  }
}

export function derivedSelector(key: string): Record<string, string> | undefined {
  const selectors: Record<string, Record<string, string>> = {
    amd64_docker_image: { os: 'linux', arch: 'x86_64' },
    aarch64_docker_image: { os: 'linux', arch: 'aarch64' },
    amd64_linux_app: { os: 'linux', arch: 'x86_64' },
    aarch64_linux_app: { os: 'linux', arch: 'aarch64' },
    amd64_win_app: { os: 'windows', arch: 'x86_64' },
    aarch64_win_app: { os: 'windows', arch: 'aarch64' },
    amd64_apple_app: { os: 'macos', arch: 'x86_64' },
    aarch64_apple_app: { os: 'macos', arch: 'aarch64' },
    web: {},
    agent: {},
    agent_skills: {},
    aiws: {},
    model: {},
    script: {},
  }
  return selectors[key] ?? extToolsPlatformOfKey(key)?.selector
}

export function canonicalSelector(
  value: unknown,
  label: string,
): Record<string, string> | undefined {
  if (value === undefined) return undefined
  const selector = expectObject(value, label)
  rejectUnknown(selector, ['os', 'arch', 'min_kernel_version'], label)
  const output: Record<string, string> = {}
  for (const key of ['os', 'arch', 'min_kernel_version']) {
    if (selector[key] !== undefined) {
      output[key] = expectNonEmptyString(selector[key], `${label}.${key}`)
    }
  }
  if (output.os) output.os = normalizeOs(output.os)
  if (output.arch) output.arch = normalizeArch(output.arch)
  return output
}

export function assertSelectorCompatible(
  key: string,
  selector: Record<string, string> | undefined,
  label: string,
): void {
  const derived = derivedSelector(key)
  if (!derived || !selector) return
  for (const field of ['os', 'arch']) {
    if (derived[field] !== undefined && selector[field] !== derived[field]) {
      throw usage(
        'SELECTOR_CONFLICT',
        `${label}.${field} conflicts with the selector derived from ${key}`,
      )
    }
  }
}

export function deriveAppNamespace(
  appDid: string,
): string {
  return appIdFromDid(appDid)
}

export function appIdFromDid(appDid: string): string {
  const app = parseDid(appDid, 'did')
  if (
    app.id.includes('#') || app.id.includes('/') || app.id.includes('%') || app.id.includes(':')
  ) {
    throw usage(
      'INVALID_APP_ID',
      'App DID must use hostname form without path, fragment, port, or encoding',
    )
  }
  const labels = app.id.split('.')
  if (labels.some((label) => !SAFE_BNS_LABEL.test(label))) {
    throw usage('INVALID_APP_ID', 'App DID must contain canonical lowercase DNS labels')
  }
  if (app.method === 'web') {
    if (labels.length >= 3 && labels[labels.length - 1] === 'did') {
      throw usage(
        'INVALID_APP_ID',
        'did:web hostname conflicts with the reserved non-Web .did form',
      )
    }
    return app.id
  }
  return `${app.id}.${app.method}.did`
}

export function createPackageMeta(
  packageName: string,
  version: string,
  author: string,
  owner: string,
  payload: { size: number; sha256: string } | { size: number; content: string },
  timestamp: number,
  /** More fields, part of the Object ID (a model App's `model` section). */
  extra: Record<string, unknown> = {},
): { value: Record<string, unknown>; objectId: string } {
  const content = 'content' in payload
    ? payload.content
    : ndn.ChunkId.fromMix256Result(payload.size, ndn.hexToBytes(payload.sha256)).toString()
  const value: Record<string, unknown> = {
    name: packageName,
    author,
    owner,
    create_time: timestamp,
    last_update_time: timestamp,
    size: payload.size,
    content,
    version,
    ...extra,
  }
  const objectId = ndn.buildNamedObjectByJson(ndn.OBJ_TYPE_PKG, value)[0].toString()
  return { value, objectId }
}

export function validatePermissions(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw invalid('schema', `${label} must be an array`)
  return value.map((raw, index) => {
    const item = expectObject(raw, `${label}[${index}]`)
    assertKnownFields(item, ['scope_path', 'required', 'actions', 'exp'], `${label}[${index}]`)
    expectNonEmptyString(item.scope_path, `${label}[${index}].scope_path`)
    if (typeof item.required !== 'boolean') {
      throw invalid('schema', `${label}[${index}].required must be boolean`)
    }
    if (
      item.actions !== undefined &&
      (!Array.isArray(item.actions) || item.actions.some((action) => typeof action !== 'string'))
    ) {
      throw invalid('schema', `${label}[${index}].actions must be a string array`)
    }
    if (
      item.exp !== null && item.exp !== undefined &&
      (typeof item.exp !== 'number' || !Number.isInteger(item.exp) || item.exp < 0 ||
        item.exp > 0xffffffff)
    ) {
      throw invalid('schema', `${label}[${index}].exp must be null or a uint32`)
    }
    return raw
  })
}

const BUCKET_POLICIES = ['documents', 'app_data', 'collected', 'ambient', 'temp', 'cache']

/** `buckets` / `storage_quota_mib` (BuckyOS 应用对象桶设计 §4.3, §4.5.3, D17). */
function validateBuckets(config: Record<string, unknown>, label: string): void {
  if (config.storage_quota_mib !== undefined) {
    expectUint(config.storage_quota_mib, `${label}.storage_quota_mib`, Number.MAX_SAFE_INTEGER)
  }
  let needsAppPool = false
  for (const [name, raw] of Object.entries(expectObject(config.buckets ?? {}, `${label}.buckets`))) {
    const at = `${label}.buckets.${name}`
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(name) || name === '.' || name === '..') {
      throw invalid('schema', `${at} is not a valid bucket name`)
    }
    const bucket = expectObject(raw, at)
    assertKnownFields(
      bucket,
      ['kind', 'data_policy', 'scope', 'versioning', 'quota_mib', 'max_objects', 'default_ttl_days', 'lifecycle'],
      at,
    )
    if (!['data', 'object'].includes(String(bucket.kind))) throw invalid('schema', `${at}.kind is data or object`)
    const policy = String(bucket.data_policy)
    if (!BUCKET_POLICIES.includes(policy)) throw invalid('schema', `${at}.data_policy is invalid`)
    if (bucket.scope !== undefined && !['user', 'zone'].includes(String(bucket.scope))) {
      throw invalid('schema', `${at}.scope is user or zone`)
    }
    // The AppDoc carries the declaration without defaults, as BuckyOS serializes it.
    if (bucket.scope === 'user') delete bucket.scope
    optionalBoolean(bucket.versioning, `${at}.versioning`)
    const userOwned = policy === 'documents' || policy === 'collected'
    if (bucket.quota_mib !== undefined) {
      expectUint(bucket.quota_mib, `${at}.quota_mib`, Number.MAX_SAFE_INTEGER)
      if (userOwned) throw invalid('schema', `${at}: a ${policy} bucket uses the user's quota`)
    }
    if (bucket.max_objects !== undefined) expectUint(bucket.max_objects, `${at}.max_objects`, Number.MAX_SAFE_INTEGER)
    if (bucket.versioning === true && !['documents', 'app_data', 'collected'].includes(policy)) {
      throw invalid('schema', `${at}: a ${policy} bucket cannot be versioned`)
    }
    if (bucket.default_ttl_days !== undefined) {
      expectUint(bucket.default_ttl_days, `${at}.default_ttl_days`, 0xffffffff)
      if (!['ambient', 'temp', 'cache'].includes(policy)) {
        throw invalid('schema', `${at}: a ${policy} bucket cannot declare default_ttl_days`)
      }
    }
    if (policy === 'temp') {
      const days = bucket.default_ttl_days
      if (typeof days !== 'number' || days < 1 || days > 30) {
        throw invalid('schema', `${at}: a temp bucket declares default_ttl_days 1..30`)
      }
    }
    if (bucket.lifecycle !== undefined) {
      const lifecycle = bucket.lifecycle
      if (!Array.isArray(lifecycle)) throw invalid('schema', `${at}.lifecycle must be an array`)
      if (lifecycle.length === 0) delete bucket.lifecycle
      for (const [index, rule] of lifecycle.entries()) {
        const kind = String(expectObject(rule, `${at}.lifecycle[${index}]`).rule)
        if (!['expire', 'noncurrent_expire', 'expired_delete_marker'].includes(kind)) {
          throw invalid('schema', `${at}.lifecycle[${index}].rule is invalid`)
        }
        if (policy === 'temp' || (userOwned && kind !== 'noncurrent_expire')) {
          throw invalid('schema', `${at}: a ${policy} bucket does not accept the ${kind} rule`)
        }
      }
    }
    needsAppPool ||= policy === 'app_data' || policy === 'temp'
  }
  if (needsAppPool && config.storage_quota_mib === undefined) {
    throw invalid('schema', `${label}.storage_quota_mib is required when app_data or temp buckets are declared`)
  }
}

// Match rdb_mgr::app::valid_segment, which the node applies to App SQLite
// instance names and to each segment of their database paths.
function portableSegment(segment: string): boolean {
  if (
    !segment || segment.trim() !== segment || segment.endsWith('.') ||
    segment.startsWith('.node-updater-') || /[\p{Cc}/\\:?*$%<>"|]/u.test(segment)
  ) {
    return false
  }
  const base = segment.split('.')[0].trimEnd().replace(/[A-Z]/g, (c) => c.toLowerCase())
  return !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(base)
}

// Match rdb_mgr::app::validate_app_config and layout. Returns the database
// file of each partition, relative to the partition directory, or a reason.
// $appdata is the user_data directory. Partition directories never nest.
function appSqliteFiles(
  name: string,
  connection: string,
  partitions: string[],
): string[] | 'outside_partition' {
  if (!connection) return partitions.map((part) => `${part}/${name}.db`)
  const body = connection.startsWith('sqlite://')
    ? connection.slice('sqlite://'.length)
    : connection.startsWith('sqlite:') ? connection.slice('sqlite:'.length) : connection
  const path = body.endsWith('?mode=rwc') ? body.slice(0, -'?mode=rwc'.length) : body
  const prefix = ['$partdata/', '$appdata/'].find((item) => path.startsWith(item))
  if (!prefix) return 'outside_partition'
  const relative = path.slice(prefix.length)
  const segments = relative.split('/')
  const fill = (part: string) => (segment: string) =>
    segment.split('$partition').join(part).split('$instance').join(name)
  const resolved = segments.map(fill('user_data'))
  if (!resolved.every(portableSegment) || resolved[0].toLowerCase() === '.buckyos-rdb' ||
    resolved.some(segment => /-(wal|shm|journal)$/i.test(segment))) return 'outside_partition'
  return partitions.map((part) =>
    `${prefix === '$appdata/' ? 'user_data' : part}/${segments.map(fill(part)).join('/')}`
  )
}

// The node compares database paths case-insensitively after NFC and refuses
// one instance's file inside another's.
function assertSeparateSqliteFiles(files: Map<string, string[]>, label: string): void {
  const claimed = new Map<string, string>()
  for (const name of [...files.keys()].sort()) {
    for (const file of files.get(name)!) {
      const key = file.toLowerCase().normalize('NFC')
      const other = claimed.get(key)
      if (other !== undefined) {
        throw invalid(
          'schema',
          `${label}.rdb_instances.${other} and ${name} use the same database file. Choose a separate database for each instance`,
        )
      }
      claimed.set(key, name)
    }
  }
  for (const [key, name] of claimed) {
    const parts = key.split('/')
    for (let end = parts.length - 1; end > 1; end -= 1) {
      const other = claimed.get(parts.slice(0, end).join('/'))
      if (other !== undefined) {
        throw invalid(
          'schema',
          `${label}.rdb_instances.${name} puts its database inside the database path of ${other}. Choose a separate database for each instance`,
        )
      }
    }
  }
}

// Match rdb_mgr::validate_rdb_instance_config. Leaving partitions out selects
// user_data in Rust. Keep the omission intact for the AppDoc ObjectId.
function validateRdbPartitions(value: unknown, label: string, systemService: boolean): void {
  if (value === undefined) return
  const allowed = systemService ? ['user_data', 'cache', 'local', 'storage'] : ['user_data', 'cache']
  const hint = `Choose one or more of ${allowed.join(', ')}`
  if (!Array.isArray(value) || value.length === 0) {
    throw invalid('schema', `${label} must be a non-empty array. ${hint}`)
  }
  const seen = new Set<string>()
  for (const [index, item] of value.entries()) {
    if (typeof item !== 'string' || !allowed.includes(item)) {
      const reason = typeof item === 'string' ? `does not allow ${JSON.stringify(item)}` : 'must be a string'
      throw invalid('schema', `${label}[${index}] ${reason}. ${hint}`)
    }
    if (seen.has(item)) {
      throw invalid('schema', `${label}[${index}] repeats ${item}. Remove the duplicate`)
    }
    seen.add(item)
  }
}

export interface RdbUpgradeDeclaration {
  mode: 'offline' | 'progressive'
  resources: Array<{
    name: string
    partition: 'user_data'
    target: number
    readable: number[]
    steps: Array<{ from: number, to: number, id: string, digest: string }>
  }>
}

function validateRdbUpgrade(value: unknown, instances: Record<string, unknown>, at: string): void {
  const upgrade = expectObject(value, at)
  assertKnownFields(upgrade, ['mode', 'resources'], at)
  if (upgrade.mode !== 'offline' && upgrade.mode !== 'progressive') {
    throw invalid('schema', `${at}.mode must be offline or progressive`)
  }
  if (!Array.isArray(upgrade.resources) || !upgrade.resources.length) {
    throw invalid('schema', `${at}.resources must list the user_data instances`)
  }
  const remaining = new Map<string, unknown>()
  for (const [name, raw] of Object.entries(instances)) {
    const db = expectObject(raw, name)
    if (!Array.isArray(db.partitions) || db.partitions.includes('user_data')) remaining.set(name, db.version ?? 1)
  }
  for (const [index, item] of upgrade.resources.entries()) {
    const label = `${at}.resources[${index}]`
    const resource = expectObject(item, label)
    assertKnownFields(resource, ['name', 'partition', 'target', 'readable', 'steps'], label)
    const version = (raw: unknown) => {
      const n = expectUint(raw, `${label} version`, 2_147_483_647)
      if (!n) throw invalid('schema', `${label} versions start at 1`)
      return n
    }
    const name = expectNonEmptyString(resource.name, `${label}.name`)
    const target = version(resource.target)
    if (resource.partition !== 'user_data' || remaining.get(name) !== target ||
      expectObject(instances[name], name).backend !== 'sqlite') {
      throw invalid('schema', `${label} must match one distinct SQLite user_data instance and its target version`)
    }
    remaining.delete(name)
    if (!Array.isArray(resource.readable) || !Array.isArray(resource.steps)) {
      throw invalid('schema', `${label} requires readable and steps arrays`)
    }
    const readable = new Set(resource.readable.map(version))
    if (readable.size !== resource.readable.length) throw invalid('schema', `${label}.readable repeats a version`)
    const ids = new Set<string>()
    const next = new Map<number, number>()
    for (const raw of resource.steps) {
      const step = expectObject(raw, `${label}.steps`)
      assertKnownFields(step, ['from', 'to', 'id', 'digest'], `${label}.steps`)
      const id = expectNonEmptyString(step.id, `${label}.steps.id`)
      const from = version(step.from)
      const to = version(step.to)
      if (!readable.has(from) || next.has(from) || from === target || from === to ||
        ids.has(id) || new TextEncoder().encode(id).length > 128 ||
        typeof step.digest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(step.digest)) {
        throw invalid('schema', `${label} requires a unique step and SHA-256 digest for each readable source`)
      }
      ids.add(id)
      next.set(from, to)
    }
    const reachesTarget = new Set([target])
    for (const start of next.keys()) {
      const visited = new Set<number>()
      let n = start
      while (!reachesTarget.has(n)) {
        const to = next.get(n)
        if (to === undefined || visited.has(n)) throw invalid('schema', `${label} has no path from ${start} to ${target}`)
        visited.add(n)
        n = to
      }
      for (const item of visited) reachesTarget.add(item)
    }
  }
  if (remaining.size) throw invalid('schema', `${at}.resources must include ${[...remaining.keys()].join(', ')}`)
}

/** Pass app_type = 'service' for a system service. Ordinary App rules apply by default. */
export function validateServiceConfigTips(
  value: unknown,
  label: string,
  appType?: string,
): Record<string, unknown> {
  const config = expectObject(value, label)
  for (
    const field of [
      'service_endpoints',
      'data_mount_points',
      'local_cache_mount_points',
      'external_mount_points',
      'rdb_instances',
      'bash_envs',
      'runtime_caps',
    ]
  ) {
    if (config[field] !== undefined) expectObject(config[field], `${label}.${field}`)
  }
  for (
    const [name, raw] of Object.entries(
      expectObject(config.service_endpoints ?? {}, `${label}.service_endpoints`),
    )
  ) {
    const endpoint = expectObject(raw, `${label}.service_endpoints.${name}`)
    assertKnownFields(
      endpoint,
      ['protocol', 'inner_port', 'required', 'description', 'expose'],
      `${label}.service_endpoints.${name}`,
    )
    if (!['http', 'https', 'tcp', 'udp'].includes(String(endpoint.protocol))) {
      throw invalid('schema', `${label}.service_endpoints.${name}.protocol is invalid`)
    }
    expectUint(endpoint.inner_port, `${label}.service_endpoints.${name}.inner_port`, 0xffff)
    optionalBoolean(endpoint.required, `${label}.service_endpoints.${name}.required`)
    validateStringMap(
      endpoint.description ?? {},
      `${label}.service_endpoints.${name}.description`,
    )
    if (endpoint.expose !== undefined && endpoint.expose !== null) {
      const expose = expectObject(endpoint.expose, `${label}.service_endpoints.${name}.expose`)
      assertKnownFields(
        expose,
        ['route', 'scope', 'allow_guest'],
        `${label}.service_endpoints.${name}.expose`,
      )
      const route = expectObject(expose.route, `${label}.service_endpoints.${name}.expose.route`)
      if (route.type === 'web') {
        assertKnownFields(route, ['type'], `${label}.service_endpoints.${name}.expose.route`)
      } else if (route.type === 'port') {
        assertKnownFields(
          route,
          ['type', 'preferred_port'],
          `${label}.service_endpoints.${name}.expose.route`,
        )
        if (route.preferred_port !== undefined) {
          expectUint(
            route.preferred_port,
            `${label}.service_endpoints.${name}.expose.route.preferred_port`,
            0xffff,
          )
        }
      } else {
        throw invalid('schema', `${label}.service_endpoints.${name}.expose.route.type is invalid`)
      }
      optionalString(expose.scope, `${label}.service_endpoints.${name}.expose.scope`)
      optionalBoolean(
        expose.allow_guest,
        `${label}.service_endpoints.${name}.expose.allow_guest`,
      )
    }
  }
  for (
    const field of [
      'data_mount_points',
      'local_cache_mount_points',
      'external_mount_points',
    ]
  ) {
    for (
      const [name, raw] of Object.entries(expectObject(config[field] ?? {}, `${label}.${field}`))
    ) {
      const inside = name.endsWith('/') ? name.slice(0, -1) : name
      if (
        !inside.startsWith('/') || /[\\:\0]/.test(name) ||
        inside.slice(1).split('/').some((segment) => !segment || segment === '.' || segment === '..')
      ) {
        throw invalid(
          'schema',
          `${label}.${field} key ${JSON.stringify(name)} must be an absolute Linux path in the container, without ".", "..", "\\" or ":"`,
        )
      }
      if (raw === null) continue
      const mount = expectObject(raw, `${label}.${field}.${name}`)
      assertKnownFields(
        mount,
        ['mount_point_name', 'access', 'reason'],
        `${label}.${field}.${name}`,
      )
      expectNonEmptyString(mount.mount_point_name, `${label}.${field}.${name}.mount_point_name`)
      expectNonEmptyString(mount.access, `${label}.${field}.${name}.access`)
      validateStringMap(mount.reason, `${label}.${field}.${name}.reason`)
    }
  }
  const sqliteFiles = new Map<string, string[]>()
  for (
    const [name, raw] of Object.entries(
      expectObject(config.rdb_instances ?? {}, `${label}.rdb_instances`),
    )
  ) {
    const at = `${label}.rdb_instances.${name}`
    if (!name.trim() || name === '.' || name === '..' || /[/\\\0]/.test(name)) {
      throw invalid('schema', `${label}.rdb_instances must use instance names without path components`)
    }
    const database = expectObject(raw, at)
    assertKnownFields(database, ['backend', 'version', 'schema', 'connection', 'partitions'], at)
    validateRdbPartitions(database.partitions, `${at}.partitions`, appType === 'service')
    if (database.backend !== 'sqlite' && database.backend !== 'postgres') {
      throw invalid('schema', `${at}.backend must be sqlite or postgres`)
    }
    const managedSqlite = appType !== 'service' && database.backend === 'sqlite'
    if (managedSqlite && !portableSegment(name)) {
      throw invalid(
        'schema',
        `${at} is not a portable SQLite instance name. Use a plain name without reserved characters or Windows device names such as con, nul or com1`,
      )
    }
    if (database.version !== undefined) {
      const version = expectUint(database.version, `${at}.version`, managedSqlite ? 2_147_483_647 : Number.MAX_SAFE_INTEGER)
      if (appType !== 'service' && version === 0) {
        throw invalid('schema', `${at}.version must start at 1`)
      }
    }
    const schemas = validateStringMap(database.schema ?? {}, `${at}.schema`)
    for (const backend of Object.keys(schemas)) {
      if (!['sqlite', 'postgres'].includes(backend)) {
        throw invalid('schema', `${at}.schema.${backend} is invalid`)
      }
    }
    optionalString(database.connection, `${at}.connection`)
    if (managedSqlite && typeof database.connection === 'string' && database.connection.includes('$appdata')
      && Array.isArray(database.partitions) && database.partitions.includes('cache')) {
      throw invalid('schema', `${at}.connection uses $appdata outside user_data. Omit it or use $partdata`)
    }
    if (managedSqlite) {
      const partitions = (database.partitions as string[] | undefined) ?? ['user_data']
      const files = appSqliteFiles(name, (database.connection as string | undefined) ?? '', partitions)
      if (files === 'outside_partition') {
        throw invalid(
          'schema',
          `${at}.connection must name a private file under $partdata or $appdata. Omit it, or use a path such as sqlite:$partdata/${name}.db`,
        )
      }
      sqliteFiles.set(name, files)
    }
    if (appType !== 'service' && database.backend === 'postgres' && database.connection) {
      throw invalid('schema', `Omit ${at}.connection because the node supplies PostgreSQL credentials`)
    }
  }
  assertSeparateSqliteFiles(sqliteFiles, label)
  if (config.rdb_upgrade !== undefined) {
    if (appType !== 'dapp') throw invalid('schema', `${label}.rdb_upgrade requires a script dapp`)
    validateRdbUpgrade(config.rdb_upgrade, expectObject(config.rdb_instances, `${label}.rdb_instances`), `${label}.rdb_upgrade`)
  }
  validateBuckets(config, label)
  if (config.instance_volume !== undefined) {
    const volume = expectObject(config.instance_volume, `${label}.instance_volume`)
    assertKnownFields(
      volume,
      ['mode', 'quota_mib', 'ephemeral_contents'],
      `${label}.instance_volume`,
    )
    if (
      volume.mode !== undefined &&
      !['required', 'optional', 'disabled'].includes(String(volume.mode))
    ) {
      throw invalid('schema', `${label}.instance_volume.mode is invalid`)
    }
    if (volume.quota_mib !== undefined) {
      expectUint(volume.quota_mib, `${label}.instance_volume.quota_mib`, Number.MAX_SAFE_INTEGER)
    }
    if (
      volume.ephemeral_contents !== undefined &&
      (!Array.isArray(volume.ephemeral_contents) ||
        volume.ephemeral_contents.some((item) => typeof item !== 'string'))
    ) {
      throw invalid('schema', `${label}.instance_volume.ephemeral_contents must be a string array`)
    }
  }
  for (
    const [name, raw] of Object.entries(expectObject(config.bash_envs ?? {}, `${label}.bash_envs`))
  ) {
    const environment = expectObject(raw, `${label}.bash_envs.${name}`)
    assertKnownFields(environment, ['required', 'description'], `${label}.bash_envs.${name}`)
    if (typeof environment.required !== 'boolean') {
      throw invalid('schema', `${label}.bash_envs.${name}.required must be boolean`)
    }
    validateStringMap(environment.description ?? {}, `${label}.bash_envs.${name}.description`)
  }
  validateStringMap(config.runtime_caps ?? {}, `${label}.runtime_caps`)
  optionalString(config.container_param, `${label}.container_param`)
  optionalString(config.start_param, `${label}.start_param`)
  return config
}

export function appDocObjectId(value: Record<string, unknown>): string {
  return ndn.buildNamedObjectByJson('appdoc', value)[0].toString()
}

export function parsePackageMeta(value: Record<string, unknown>): PackageMetaFile {
  try {
    rejectUnknown(
      value,
      ['@schema', 'app_doc_id', 'package_objects', 'content_index'],
      PACKAGE_META_ENTRY,
    )
  } catch (error) {
    if (isUsageError(error)) throw invalid('package-meta', error.message)
    throw error
  }
  if (value['@schema'] !== PACKAGE_META_SCHEMA) {
    throw invalid('package-meta', `unsupported PACKAGE_META.json schema: ${value['@schema']}`)
  }
  const appDocId = expectNonEmptyString(value.app_doc_id, 'PACKAGE_META.json.app_doc_id')
  if (!OBJECT_ID.test(appDocId) || !appDocId.startsWith('appdoc:')) {
    throw invalid('package-meta', 'PACKAGE_META.json.app_doc_id is invalid')
  }
  const packageObjects = expectObject(value.package_objects, 'PACKAGE_META.json.package_objects')
  const contentIndex = expectObject(value.content_index, 'PACKAGE_META.json.content_index')
  return {
    '@schema': PACKAGE_META_SCHEMA,
    app_doc_id: appDocId,
    package_objects: packageObjects as Record<string, Record<string, unknown>>,
    content_index: contentIndex as Record<string, ContentIndexEntry>,
  }
}


export function validateAppPresentation(value: unknown, label: string): Record<string, unknown> {
  const presentation = expectObject(value, label)
  rejectUnknown(presentation, ['title', 'summary', 'description', 'icons', 'links', 'license'], label)
  for (const field of ['title', 'summary', 'description', 'icons', 'links']) {
    const values = expectObject(presentation[field], `${label}.${field}`)
    for (const [key, item] of Object.entries(values)) {
      if (typeof item !== 'string') {
        throw invalid('appdoc', `${label}.${field}.${key} must be a string`)
      }
      if (field === 'icons') {
        try {
          ndn.ObjId.fromString(item)
        } catch {
          throw invalid('appdoc', `${label}.${field}.${key} must be an ObjectId`)
        }
      }
    }
  }
  if (typeof presentation.license !== 'string') {
    throw invalid('appdoc', `${label}.license must be a string`)
  }
  return presentation
}

export function validateAppDocShape(appDoc: Record<string, unknown>): void {
  if (appDoc.presentation !== undefined && appDoc.presentation !== null) {
    validateAppPresentation(appDoc.presentation, 'APPDOC.presentation')
  }
  rejectUnknown(
    appDoc,
    [
      'schema_version',
      'doc_type',
      'did',
      'name',
      'copyright',
      'tags',
      'categories',
      'base_on',
      'directory',
      'references',
      'version',
      'version_tag',
      'app_type',
      'owner',
      'controller',
      'author',
      'create_time',
      'last_update_time',
      'exp',
      'pkg_list',
      'show_name',
      'presentation',
      'sdk_version',
      'req_capbilities',
      'permissions',
      'content_handlers',
      'window',
      'selector_type',
      'service_config_tips',
    ],
    'APPDOC',
  )
  const upgrading = expectObject(appDoc.service_config_tips, 'APPDOC.service_config_tips').rdb_upgrade !== undefined
  if (appDoc.schema_version !== (upgrading ? 2 : 1)) {
    throw invalid('appdoc', `APPDOC.schema_version must be ${upgrading ? 2 : 1} for this RDB declaration`)
  }
  for (
    const field of [
      'did',
      'version',
      'app_type',
      'owner',
      'controller',
      'author',
      'show_name',
      'selector_type',
    ]
  ) {
    expectNonEmptyString(appDoc[field], `APPDOC.${field}`)
  }
  if (appDoc.doc_type !== 'app') throw invalid('appdoc', 'APPDOC.doc_type must be app')
  if (!['service', 'dapp', 'web', 'agent', 'agent_skills', 'aiws', EXT_TOOLS_APP_TYPE, MODEL_APP_TYPE].includes(String(appDoc.app_type))) {
    throw invalid('appdoc', 'APPDOC.app_type is invalid')
  }
  if (appDoc.name !== undefined) expectNonEmptyString(appDoc.name, 'APPDOC.name')
  optionalString(appDoc.copyright, 'APPDOC.copyright')
  for (const field of ['tags', 'categories']) {
    const values = appDoc[field]
    if (
      values !== undefined &&
      (!Array.isArray(values) || values.length === 0 ||
        values.some((value) => typeof value !== 'string'))
    ) {
      throw invalid('appdoc', `APPDOC.${field} must be a non-empty string array when present`)
    }
  }
  if (appDoc.base_on !== undefined) {
    const baseOn = expectNonEmptyString(appDoc.base_on, 'APPDOC.base_on')
    try {
      ndn.ObjId.fromString(baseOn)
    } catch {
      throw invalid('appdoc', 'APPDOC.base_on must be an ObjectId')
    }
  }
  for (const field of ['directory', 'references']) {
    if (appDoc[field] === undefined) continue
    const entries = expectObject(appDoc[field], `APPDOC.${field}`)
    if (Object.keys(entries).length === 0) {
      throw invalid('appdoc', `APPDOC.${field} must not be empty when present`)
    }
    for (const [key, value] of Object.entries(entries)) {
      expectObject(value, `APPDOC.${field}.${key}`)
    }
  }
  const createTime = expectSafeInteger(appDoc.create_time, 'APPDOC.create_time')
  if (expectSafeInteger(appDoc.last_update_time, 'APPDOC.last_update_time') < createTime) {
    throw invalid('appdoc', 'APPDOC.last_update_time is earlier than create_time')
  }
  const exp = expectSafeInteger(appDoc.exp, 'APPDOC.exp')
  if (exp === 0) throw invalid('appdoc', 'APPDOC.exp must be greater than zero')
  if (exp < createTime) throw invalid('appdoc', 'APPDOC.exp is earlier than create_time')
  appIdFromDid(String(appDoc.did))
  parseDid(String(appDoc.owner), 'owner')
  parseDid(String(appDoc.controller), 'controller')
  parseDid(String(appDoc.author), 'author')
  if (appDoc.permissions !== undefined && !Array.isArray(appDoc.permissions)) {
    throw invalid('appdoc', 'APPDOC.permissions must be an array')
  }
  validatePermissions(appDoc.permissions ?? [], 'APPDOC.permissions')
  if (appDoc.content_handlers !== undefined && !Array.isArray(appDoc.content_handlers)) {
    throw invalid('appdoc', 'APPDOC.content_handlers must be an array')
  }
  if (appDoc.window !== undefined) validateAppWindow(appDoc.window, 'APPDOC.window')
  validateServiceConfigTips(appDoc.service_config_tips, 'APPDOC.service_config_tips', String(appDoc.app_type))
  const pkgList = expectObject(appDoc.pkg_list, 'APPDOC.pkg_list')
  if (upgrading && (appDoc.selector_type !== 'single' || !pkgList.script)) {
    throw invalid('appdoc', 'rdb_upgrade requires a single-instance script App')
  }
  if (Object.keys(pkgList).length === 0) {
    throw invalid('appdoc', 'APPDOC.pkg_list must not be empty')
  }
  if (appDoc.app_type === 'agent_skills') {
    expectNonEmptyString(appDoc.name, 'APPDOC.name')
    if (Object.keys(pkgList).join() !== 'agent_skills') {
      throw invalid('appdoc', 'an agent_skills App must contain only the agent_skills sub package')
    }
  }
  // AI Workspace controls (buckyos aiworkspace README “Extension controls”): one bundle, nothing to run
  if (appDoc.app_type === 'aiws' && Object.keys(pkgList).join() !== AIWS_SUB_PACKAGE) {
    throw invalid('appdoc', 'an aiws package must contain only the aiws sub package')
  }
  if (appDoc.app_type !== MODEL_APP_TYPE && pkgList[MODEL_SUB_PACKAGE] !== undefined) {
    throw invalid('appdoc', 'pkg_list.model belongs to a model App')
  }
  if (appDoc.app_type === MODEL_APP_TYPE) {
    if (Object.keys(pkgList).join() !== MODEL_SUB_PACKAGE) {
      throw invalid('appdoc', 'a model App must contain only the model sub package')
    }
    validateModelReference(expectObject(pkgList[MODEL_SUB_PACKAGE], 'APPDOC.pkg_list.model'))
    // the engine is started by node_daemon with the scheduler's port; the App itself runs nothing
    const tips = expectObject(appDoc.service_config_tips, 'APPDOC.service_config_tips')
    if (
      (appDoc.permissions as unknown[] | undefined)?.length || appDoc.content_handlers !== undefined ||
      appDoc.window !== undefined || Object.keys(tips).length > 0
    ) {
      throw invalid('appdoc', 'a model App declares no permissions, service config, content handlers or window')
    }
  }
  // Extension tools: one payload per platform, nothing to run
  if (appDoc.app_type === EXT_TOOLS_APP_TYPE) {
    expectNonEmptyString(appDoc.name, 'APPDOC.name')
    const unknown = Object.keys(pkgList).find((key) => !extToolsPlatformOfKey(key))
    if (unknown) throw invalid('appdoc', `an ext_tools package must contain only ext_tools_<os>_<arch> sub packages, not ${unknown}`)
  } else {
    const stray = Object.keys(pkgList).find((key) => extToolsPlatformOfKey(key))
    if (stray) throw invalid('appdoc', `${stray} belongs to an ext_tools package`)
  }
  deriveNamespaceForPackage(appDoc)
}

/** `pkg_list.model`: the PackageMeta pinned by id, fetched from `source_url` (`<download prefix>/<pkg_objid>`), for
 * any platform. */
function validateModelReference(desc: Record<string, unknown>): void {
  const pkgObjid = desc.pkg_objid
  if (typeof pkgObjid !== 'string' || !OBJECT_ID.test(pkgObjid) || !pkgObjid.startsWith('pkg:')) {
    throw invalid('appdoc', 'APPDOC.pkg_list.model.pkg_objid must pin the PackageMeta')
  }
  let url: URL | undefined
  try {
    url = typeof desc.source_url === 'string' ? new URL(desc.source_url) : undefined
  } catch {
    url = undefined
  }
  if (
    !url || (url.protocol !== 'https:' && url.protocol !== 'http:') || url.search || url.hash ||
    !String(desc.source_url).endsWith(`/${pkgObjid}`)
  ) {
    throw invalid('appdoc', 'APPDOC.pkg_list.model.source_url must be <download prefix>/<pkg_objid> over http(s)')
  }
  const selector = desc.selector
  if (!selector || typeof selector !== 'object' || Array.isArray(selector) || Object.keys(selector).length > 0) {
    throw invalid('appdoc', 'APPDOC.pkg_list.model.selector must be {} (any platform)')
  }
  if (desc.required === false || desc.docker_image_name !== undefined || desc.docker_image_digest !== undefined) {
    throw invalid('appdoc', 'APPDOC.pkg_list.model is required and has no Docker image')
  }
}

export function deriveNamespaceForPackage(appDoc: Record<string, unknown>): string {
  try {
    return deriveAppNamespace(String(appDoc.did))
  } catch (error) {
    if (isUsageError(error)) throw invalid('namespace', error.message)
    throw error
  }
}


export function parsePackageId(value: string, key: string): { name: string; version: string } {
  const parts = value.split('#')
  if (parts.length !== 2 || !parts[0] || !parts[1] || parts[1].startsWith('$')) {
    throw invalid('namespace', `subpackage ${key} must use an exact-version pkg_id`)
  }
  return { name: parts[0], version: parts[1] }
}

export function packageUniqueName(packageName: string, key: string): string {
  const parts = packageName.split('.')
  const environments = new Set([
    'all',
    'nightly-linux-amd64',
    'nightly-linux-aarch64',
    'nightly-windows-amd64',
    'nightly-windows-aarch64',
    'nightly-apple-amd64',
    'nightly-apple-aarch64',
  ])
  const unique = parts.length > 1 && environments.has(parts[0])
    ? parts.slice(1).join('.')
    : parts.join('.')
  if (!unique || unique.split('.').some((label) => !/^[a-z0-9][a-z0-9_-]*$/.test(label))) {
    throw invalid('namespace', `subpackage ${key} has an invalid package name`)
  }
  return unique
}


export function parseJsonObject(bytes: Uint8Array, label: string): Record<string, unknown> {
  return expectObject(parseJsonValue(bytes, label), label)
}

export function parseJsonValue(bytes: Uint8Array, label: string): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch (error) {
    if (isPikgError(error)) throw error
    throw invalid('metadata', `${label} is not valid JSON`)
  }
}

function parseDid(value: string, label: string): { method: string; id: string } {
  const match = /^did:([a-z0-9]+):(.+)$/.exec(value)
  if (!match) throw usage('INVALID_DID', `${label} must be a DID`)
  return { method: match[1], id: match[2] }
}

export function parseSha256(value: string, label: string): string {
  const match = SHA256_DIGEST.exec(value)
  if (!match) throw invalid('digest', `${label} must be sha256:<64 lowercase hex>`)
  return match[1].toLowerCase()
}

export function canonicalSelectorForPackage(
  value: unknown,
  label: string,
): Record<string, string> | undefined {
  try {
    return canonicalSelector(value, label)
  } catch (error) {
    if (isUsageError(error)) throw invalid('appdoc', error.message)
    throw error
  }
}

export function assertSelectorForPackage(key: string, selector: Record<string, string> | undefined): void {
  try {
    assertSelectorCompatible(key, selector, `APPDOC.pkg_list.${key}.selector`)
  } catch (error) {
    if (isUsageError(error)) throw invalid('appdoc', error.message)
    throw error
  }
}

export function validateSubpackageNameForPackage(name: string): void {
  try {
    validateSubpackageName(name)
  } catch (error) {
    if (isUsageError(error)) throw invalid('appdoc', error.message)
    throw error
  }
}

export function expectObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw invalid('schema', `${label} must be an object`)
  }
  return value as Record<string, unknown>
}

export function expectNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw invalid('schema', `${label} must be a string`)
  }
  return value
}

export function optionalNonEmptyString(value: unknown, label: string): string | undefined {
  return value === undefined ? undefined : expectNonEmptyString(value, label)
}

export function expectSafeInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw invalid('schema', `${label} must be a non-negative safe integer`)
  }
  return value
}

function expectUint(value: unknown, label: string, maximum: number): number {
  const result = expectSafeInteger(value, label)
  if (result > maximum) throw invalid('schema', `${label} is too large`)
  return result
}

function optionalBoolean(value: unknown, label: string): void {
  if (value !== undefined && typeof value !== 'boolean') {
    throw invalid('schema', `${label} must be boolean`)
  }
}

function optionalString(value: unknown, label: string): void {
  if (value !== undefined && typeof value !== 'string') {
    throw invalid('schema', `${label} must be a string`)
  }
}

function validateStringMap(value: unknown, label: string): Record<string, unknown> {
  const result = expectObject(value, label)
  if (Object.values(result).some((item) => typeof item !== 'string')) {
    throw invalid('schema', `${label} values must be strings`)
  }
  return result
}

function assertKnownFields(
  value: Record<string, unknown>,
  allowed: string[],
  label: string,
): void {
  const accepted = new Set(allowed)
  const unknown = Object.keys(value).find((key) => !accepted.has(key))
  if (unknown) throw invalid('schema', `${label}.${unknown} is not allowed`)
}

export function rejectUnknown(
  value: Record<string, unknown>,
  allowed: string[],
  label: string,
): void {
  const accepted = new Set(allowed)
  const unknown = Object.keys(value).filter((key) => !accepted.has(key))
  if (unknown.length) {
    throw usage('SCHEMA_VALIDATION_FAILED', `${label}.${unknown[0]} is not allowed`)
  }
}


export function stableJsonDigest(value: unknown): string {
  return sha256Hex(new TextEncoder().encode(ndn.toCanonicalJsonString(value)))
}

export function invalid(stage: string, message: string, entry?: string): PikgError {
  return invalidAt(stage, message, entry === undefined ? undefined : entry.split('/').pop())
}

export function isUsageError(error: unknown): error is PikgError {
  return isPikgError(error) && error.code !== 'INVALID_PACKAGE'
}

const APP_WINDOW_CHOICES: Record<string, readonly string[]> = {
  instance: ['single', 'multi'],
  default_mode: ['windowed', 'maximized'],
  mobile_header: ['immersive', 'standard'],
}
const APP_BROWSER_PREFERENCES = ['desktop_browser_open', 'mobile_browser_open']
const APP_WINDOW_SIZES = ['width', 'height', 'min_width', 'min_height']
const APP_WINDOW_FLAGS = ['resizable', 'allow_minimize', 'allow_maximize']
const APP_WINDOW_MAX_SIZE = 16384

/** A field left out is the default and stays out: the declaration is part of the AppDoc ObjectId. */
export function validateAppWindow(value: unknown, label: string): Record<string, unknown> {
  const window = expectObject(value, label)
  assertKnownFields(window, [...Object.keys(APP_WINDOW_CHOICES), ...APP_WINDOW_SIZES, ...APP_WINDOW_FLAGS, ...APP_BROWSER_PREFERENCES, 'browser_open_modes'], label)
  for (const [key, choices] of Object.entries(APP_WINDOW_CHOICES)) {
    if (window[key] !== undefined && !choices.includes(window[key] as string)) {
      throw invalid('appdoc', `${label}.${key} must be one of ${choices.join(', ')}`)
    }
  }
  const modes = window.browser_open_modes
  if (modes !== undefined && !isBrowserOpenModes(modes)) {
    throw invalid('appdoc', `${label}.browser_open_modes must be a non-empty array of unique values from desktop, tab`)
  }
  for (const key of APP_BROWSER_PREFERENCES) {
    const choice = window[key]
    if (choice === undefined) continue
    if (!isBrowserOpenMode(choice)) throw invalid('appdoc', `${label}.${key} must be one of desktop, tab`)
    if (modes && !modes.includes(choice)) throw invalid('appdoc', `${label}.${key} must be in browser_open_modes`)
  }
  for (const key of APP_WINDOW_SIZES) {
    const size = window[key]
    if (size !== undefined && (!Number.isSafeInteger(size) || Number(size) < 1 || Number(size) > APP_WINDOW_MAX_SIZE)) {
      throw invalid('appdoc', `${label}.${key} must be 1..=${APP_WINDOW_MAX_SIZE}`)
    }
  }
  for (const [min, size] of [['min_width', 'width'], ['min_height', 'height']]) {
    if (window[min] !== undefined && window[size] !== undefined && Number(window[min]) > Number(window[size])) {
      throw invalid('appdoc', `${label}.${min} is larger than ${label}.${size}`)
    }
  }
  for (const key of APP_WINDOW_FLAGS) {
    if (window[key] !== undefined && typeof window[key] !== 'boolean') throw invalid('appdoc', `${label}.${key} must be a boolean`)
  }
  return window
}

export function validateContentHandlers(value: unknown, permissions: unknown[]): unknown[] {
  if (!Array.isArray(value)) throw invalid('appdoc', 'content_handlers must be an array')
  const ids = new Set<string>()
  for (const raw of value) {
    const h = expectObject(raw, 'content handler')
    const id = expectNonEmptyString(h.handler_id, 'handler_id')
    if (!/^[a-zA-Z0-9_-]+$/.test(id) || ids.has(id)) throw invalid('appdoc', 'invalid or duplicate handler_id')
    ids.add(id)
    if (!Number.isSafeInteger(h.version) || Number(h.version) < 1) throw invalid('appdoc', 'invalid handler version')
    if (!Array.isArray(h.selectors) || !h.selectors.length) throw invalid('appdoc', 'missing selectors')
    for (const rawSelector of h.selectors) {
      const s = expectObject(rawSelector, 'selector')
      if (!['mime', 'objType', 'schema', 'ext'].some(k => k in s)) throw invalid('appdoc', 'empty selector')
      for (const key of ['mime', 'objType', 'schema']) {
        const v = s[key]
        if (v !== undefined && !(typeof v === 'string' && v.length) && !(Array.isArray(v) && v.length && v.every(i => typeof i === 'string' && i.length))) throw invalid('appdoc', 'invalid selector field')
      }
      if (s.maxSize !== undefined && (!Number.isSafeInteger(s.maxSize) || Number(s.maxSize) < 0)) throw invalid('appdoc', 'invalid maxSize')
    }
    const intents = expectObject(h.intents, 'intents')
    const names = Object.keys(intents)
    if (!names.length || names.some(name => name !== 'open' && name !== 'share')) throw invalid('appdoc', 'intents must be open, share or both')
    for (const name of names) {
      const binding = expectObject(intents[name], name)
      const entry = expectObject(binding.entry, 'entry')
      const path = expectNonEmptyString(entry.path, 'entry.path')
      let decoded: string
      try { decoded = decodeURIComponent(path) } catch { throw invalid('appdoc', 'invalid entry path') }
      if (entry.type !== 'web' || !decoded.startsWith('/') || decoded.startsWith('//') || decoded.includes('..') || decoded.includes('\\') || decoded.includes('://') || decoded.includes('#') || /[\r\n]/.test(decoded)) throw invalid('appdoc', 'unsafe Web entry')
      if (binding.priority !== undefined && (!Number.isSafeInteger(binding.priority) || Number(binding.priority) < 0 || Number(binding.priority) > 80)) throw invalid('appdoc', 'priority must be 0..80')
      if (binding.window !== undefined && binding.window !== 'new' && binding.window !== 'reuse') throw invalid('appdoc', 'invalid window policy')
      if (binding.multiSource !== undefined && typeof binding.multiSource !== 'boolean') throw invalid('appdoc', 'invalid multiSource')
      if (binding.modes !== undefined && (!Array.isArray(binding.modes) || !binding.modes.length || binding.modes.some(m => m !== 'view' && m !== 'edit'))) throw invalid('appdoc', 'invalid modes')
    }
    if (h.permissions !== undefined && (!Array.isArray(h.permissions) || h.permissions.some(scope => !permissions.some(p => p && typeof p === 'object' && (p as Record<string, unknown>).scope_path === scope)))) throw invalid('appdoc', 'handler permissions exceed App permissions')
  }
  return value
}

