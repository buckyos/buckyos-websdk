import {
  buildNamedObjectByJson,
  ChunkId,
  hexToBytes,
  OBJ_TYPE_CHUNK_LIST,
  OBJ_TYPE_DIR,
  OBJ_TYPE_FILE,
  ObjId,
  SimpleChunkList,
  toCanonicalJsonString,
} from '../ndn_types'
import { invalid } from './errors'

/** A `dir` sub package (doc/pikg/format.md): a DirObject and every object it reaches, each an entry
 * `objects/<objid>.json` holding the canonical JSON its id is computed from, and every chunk an entry
 * `chunks/<chunk id>` stored as is. A file is one `mix256` chunk up to 32 MiB, a chunk list beyond, nothing when empty
 * (cyfs-ndn `store_bytes`). A DirObject names its children by object id (`SimpleMapItem::ObjId`), so its JSON is the
 * one `DirObject::gen_obj_id` hashes; `meta` is not used. */
export const DIR_CHUNK_SIZE = 32 * 1024 * 1024
export const OBJECTS_PREFIX = 'objects/'
export const CHUNKS_PREFIX = 'chunks/'
/** Depth and expanded entries (files and directories, a shared sub tree counted each time it is reached) of one
 * `dir` sub package. */
export const MAX_DIR_DEPTH = 64
export const MAX_DIR_NODES = 100000

const BASE_FIELDS = [
  'did', 'name', 'author', 'owner', 'create_time', 'last_update_time', 'copyright', 'tags', 'categories', 'base_on',
  'directory', 'references', 'exp',
]

export function objectEntryName(id: string): string {
  return `${OBJECTS_PREFIX}${id}.json`
}

export function chunkEntryName(id: string): string {
  return `${CHUNKS_PREFIX}${id}`
}

/** The id of an object as carried in `objects/`: the canonical JSON hash, except a chunk list whose id also carries
 * its total size. */
export function namedObjectId(objType: string, value: unknown): string {
  if (objType === OBJ_TYPE_CHUNK_LIST) {
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
      throw invalid('object-graph', 'a chunk list must be an array of chunk ids')
    }
    value.forEach((chunk) => mixChunkLength(chunk as string))
    return SimpleChunkList.fromJsonValue(value).genObjId()[0].toString()
  }
  return buildNamedObjectByJson(objType, value)[0].toString()
}

export function canonicalObjectJson(value: unknown): string {
  return toCanonicalJsonString(value)
}

export function mixChunkId(size: number, sha256Hex: string): string {
  return ChunkId.fromMix256Result(size, hexToBytes(sha256Hex)).toString()
}

export interface DirFileInput {
  /** `/`-separated, relative to the sub package root. */
  path: string
  size: number
  /** The `mix256` ids of its 32 MiB pieces, in order. */
  chunks: string[]
}

export interface DirClosure {
  root: string
  totalSize: number
  /** Object id → the JSON value of `objects/<id>.json`. */
  objects: Map<string, unknown>
}

interface TreeNode {
  dirs: Map<string, TreeNode>
  files: Map<string, DirFileInput>
}

/** Build the objects of a directory tree whose files are already cut into chunks. */
export function buildDirClosure(rootName: string, files: DirFileInput[], directories: string[] = []): DirClosure {
  const root: TreeNode = { dirs: new Map(), files: new Map() }
  const nodeAt = (parts: string[]): TreeNode => {
    let node = root
    for (const part of parts) {
      checkName(part)
      if (node.files.has(part)) throw invalid('dir', `path is both file and directory: ${parts.join('/')}`)
      let child = node.dirs.get(part)
      if (!child) {
        child = { dirs: new Map(), files: new Map() }
        node.dirs.set(part, child)
      }
      node = child
    }
    return node
  }
  for (const directory of directories) if (directory) nodeAt(directory.split('/'))
  for (const file of files) {
    const parts = file.path.split('/')
    const name = parts.pop()!
    checkName(name)
    const parent = nodeAt(parts)
    if (parent.dirs.has(name) || parent.files.has(name)) throw invalid('dir', `duplicate path: ${file.path}`)
    parent.files.set(name, file)
  }
  const objects = new Map<string, unknown>()
  const store = (name: string, node: TreeNode): { id: string; size: number } => {
    const body: Record<string, string> = {}
    let fileCount = 0
    let fileSize = 0
    let totalSize = 0
    for (const [childName, child] of node.dirs) {
      const built = store(childName, child)
      body[childName] = built.id
      totalSize += built.size
    }
    for (const [fileName, file] of node.files) {
      const content = fileContent(file, objects)
      const value: Record<string, unknown> = { name: fileName, create_time: 0, last_update_time: 0 }
      if (file.size !== 0) value.size = file.size
      if (content) value.content = content
      const id = namedObjectId(OBJ_TYPE_FILE, value)
      objects.set(id, value)
      body[fileName] = id
      fileCount += 1
      fileSize += file.size
      totalSize += file.size
    }
    const value: Record<string, unknown> = {
      ...(name ? { name } : {}),
      create_time: 0,
      last_update_time: 0,
      total_size: totalSize,
      file_count: fileCount,
      file_size: fileSize,
      body,
    }
    const id = namedObjectId(OBJ_TYPE_DIR, value)
    objects.set(id, value)
    return { id, size: totalSize }
  }
  const built = store(rootName, root)
  return { root: built.id, totalSize: built.size, objects }
}

function fileContent(file: DirFileInput, objects: Map<string, unknown>): string {
  let sum = 0
  for (const chunk of file.chunks) sum += mixChunkLength(chunk)
  if (sum !== file.size) throw invalid('dir', `chunks of ${file.path} do not add up to its size`)
  if (file.chunks.length === 0) return ''
  if (file.chunks.length === 1) return file.chunks[0]
  const id = namedObjectId(OBJ_TYPE_CHUNK_LIST, file.chunks)
  objects.set(id, [...file.chunks])
  return id
}

export interface DirWalkFile {
  path: string
  size: number
  chunks: string[]
}

export interface DirWalk {
  totalSize: number
  files: DirWalkFile[]
  directories: string[]
  /** Every object id the closure reaches. */
  objects: Set<string>
  /** Every chunk id the closure reaches, with its length. */
  chunks: Map<string, number>
}

/** Check the closure of `root` against the objects of the package: every object present and well formed, sizes and
 * counts adding up, names safe, chunks named by `mix256` ids. Chunk bytes are checked by the reader. */
export function walkDirClosure(root: string, objects: Map<string, unknown>): DirWalk {
  const walk: DirWalk = { totalSize: 0, files: [], directories: [], objects: new Set(), chunks: new Map() }
  let nodes = 0
  const visitDir = (id: string, path: string, depth: number): number => {
    if (depth > MAX_DIR_DEPTH) throw invalid('dir', `directory tree is deeper than ${MAX_DIR_DEPTH}: ${path}`)
    const value = objectOf(objects, id, OBJ_TYPE_DIR, path)
    walk.objects.add(id)
    const dir = expectRecord(value, `DirObject ${id}`)
    const allowed = [...BASE_FIELDS, 'total_size', 'file_count', 'file_size', 'body']
    const stray = Object.keys(dir).find((key) => !allowed.includes(key))
    if (stray) throw invalid('dir', `DirObject ${id} has a field it does not hash: ${stray}`)
    checkTimes(dir, `DirObject ${id}`)
    const body = expectRecord(dir.body ?? {}, `DirObject ${id}.body`)
    let fileCount = 0
    let fileSize = 0
    let totalSize = 0
    for (const [name, raw] of Object.entries(body)) {
      checkName(name)
      if (++nodes > MAX_DIR_NODES) throw invalid('dir', `a dir sub package expands to more than ${MAX_DIR_NODES} entries`)
      const childPath = path ? `${path}/${name}` : name
      if (typeof raw !== 'string') throw invalid('dir', `${childPath}: a child is named by its object id`)
      const child = parseObjId(raw, childPath)
      if (child.objType === OBJ_TYPE_DIR) {
        walk.directories.push(childPath)
        totalSize += visitDir(raw, childPath, depth + 1)
      } else if (child.objType === OBJ_TYPE_FILE) {
        const size = visitFile(raw, childPath)
        fileCount += 1
        fileSize += size
        totalSize += size
      } else {
        throw invalid('dir', `${childPath}: ${child.objType} is not a file or a directory`)
      }
    }
    if (dir.total_size !== totalSize || dir.file_count !== fileCount || dir.file_size !== fileSize) {
      throw invalid('dir', `DirObject ${id} sizes or counts do not add up`)
    }
    return totalSize
  }
  const visitFile = (id: string, path: string): number => {
    const file = expectRecord(objectOf(objects, id, OBJ_TYPE_FILE, path), `FileObject ${id}`)
    walk.objects.add(id)
    checkTimes(file, `FileObject ${id}`)
    const size = file.size === undefined ? 0 : file.size
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) throw invalid('dir', `${path}: size is invalid`)
    const content = file.content === undefined ? '' : file.content
    if (typeof content !== 'string') throw invalid('dir', `${path}: content is invalid`)
    let chunks: string[] = []
    if (content === '') {
      if (size !== 0) throw invalid('dir', `${path}: a file with bytes names its content`)
    } else {
      const contentId = parseObjId(content, path)
      if (contentId.objType === OBJ_TYPE_CHUNK_LIST) {
        const list = objectOf(objects, content, OBJ_TYPE_CHUNK_LIST, path)
        walk.objects.add(content)
        chunks = list as string[]
      } else {
        chunks = [content]
      }
    }
    let sum = 0
    for (const chunk of chunks) {
      const length = mixChunkLength(chunk)
      walk.chunks.set(chunk, length)
      sum += length
    }
    if (sum !== size) throw invalid('dir', `${path}: its chunks do not add up to its size`)
    walk.files.push({ path, size, chunks })
    return size
  }
  walk.totalSize = visitDir(root, '', 0)
  return walk
}

/** The length a `mix256` chunk id carries. */
export function mixChunkLength(id: string): number {
  let chunk: ChunkId
  try {
    chunk = ChunkId.fromString(id)
  } catch {
    throw invalid('dir', `not a chunk id: ${id}`)
  }
  const length = chunk.chunkType === 'mix256' && chunk.hashResult.length > 32 ? chunk.getLength() : null
  if (length === null || chunk.hashResult.length - varintLength(length) !== 32) {
    throw invalid('dir', `a chunk of a dir sub package is a mix256 id: ${id}`)
  }
  return length
}

function varintLength(value: number): number {
  let length = 1
  while (value >= 0x80) {
    value = Math.floor(value / 0x80)
    length += 1
  }
  return length
}

function objectOf(objects: Map<string, unknown>, id: string, type: string, path: string): unknown {
  if (!objects.has(id)) throw invalid('dir', `${path || 'the root'}: object ${id} is not in the package`)
  if (parseObjId(id, path).objType !== type) throw invalid('dir', `${path || 'the root'}: ${id} is not a ${type}`)
  return objects.get(id)
}

function parseObjId(value: string, path: string): ObjId {
  try {
    const id = ObjId.fromString(value)
    if (id.toString() !== value) throw new Error('not canonical')
    return id
  } catch {
    throw invalid('dir', `${path || 'the root'}: not an object id: ${value}`)
  }
}

function expectRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid('dir', `${label} must be an object`)
  return value as Record<string, unknown>
}

function checkTimes(value: Record<string, unknown>, label: string): void {
  for (const field of ['create_time', 'last_update_time']) {
    const time = value[field]
    if (typeof time !== 'number' || !Number.isSafeInteger(time) || time < 0) throw invalid('dir', `${label}.${field} must be a non-negative integer`)
  }
}

function checkName(name: string): void {
  if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\') || name.includes('\0')) {
    throw invalid('dir', `unsafe name in a dir sub package: ${JSON.stringify(name)}`)
  }
}
