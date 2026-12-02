import { invalid } from './errors'
import { decompress, streamChunks } from './source'

const BLOCK_SIZE = 512
const MAX_META_ENTRY_BYTES = 1024 * 1024

export interface TarFileEntry {
  path: string
  executable: boolean
  bytes: Uint8Array
}

export interface TarListing {
  files: Map<string, { size: number; executable: boolean }>
  directories: Set<string>
  /** The contents of the files `capture` asked for. */
  captured: Map<string, Uint8Array>
  /** Symbolic and hard links (only when `links` was allowed), by path: their target. */
  links: Map<string, string>
}

export interface TarListOptions {
  /** Accept symbolic links that resolve inside the tree and hard links to a path of the tree (ext_tools payloads). */
  links?: boolean
}

interface TarHeader {
  path: string
  kind: 'file' | 'directory' | 'root' | 'symlink' | 'hardlink' | 'pax' | 'pax-global' | 'gnu-name' | 'gnu-link'
  size: number
  executable: boolean
  link: string
}

function bytesToGzipStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
}

/** Every regular file of a small tar.gz, in memory. */
export async function readTarGz(bytes: Uint8Array, limit: number): Promise<TarFileEntry[]> {
  const listing = await listTarGzStream(bytesToGzipStream(bytes), limit, () => true)
  return [...listing.files].map(([path, file]) => ({ path, executable: file.executable, bytes: listing.captured.get(path)! }))
}

/** List a tar.gz too large to hold: a package's payload is gigabytes, and only its few small files need reading. */
export async function listTarGzStream(
  gzip: ReadableStream<Uint8Array>,
  limit: number,
  capture: (path: string, size: number) => boolean,
  options: TarListOptions = {},
): Promise<TarListing> {
  const listing: TarListing = { files: new Map(), directories: new Set(), captured: new Map(), links: new Map() }
  const header = new Uint8Array(BLOCK_SIZE)
  let headerFill = 0
  let skip = 0
  let body: { bytes: Uint8Array; fill: number; done: (bytes: Uint8Array) => void } | undefined
  let ended = false
  let total = 0
  let pending: { path?: string; link?: string; size?: number } = {}
  const seen = new Set<string>()
  const take = (entry: TarHeader) => {
    const override = pending
    pending = {}
    const path = override.path !== undefined ? normalizePath(override.path) : entry.path
    const link = override.link ?? entry.link
    const size = override.size ?? entry.size
    if (entry.kind === 'root' || path === '' && entry.kind === 'directory') return 0
    checkPath(path)
    if (entry.kind === 'directory') {
      listing.directories.add(path)
      return size
    }
    if (seen.has(path)) throw invalid('payload', `duplicate tar entry: ${path}`)
    seen.add(path)
    if (entry.kind === 'symlink' || entry.kind === 'hardlink') {
      if (!options.links) throw invalid('payload', `tar entry is not a regular file or directory: ${path}`)
      const inside = entry.kind === 'symlink' ? symlinkInside(path, link) : safeRelative(link)
      if (!inside) throw invalid('payload', `tar entry links outside the payload: ${path} -> ${link}`)
      listing.links.set(path, link)
      listing.files.set(path, { size: 0, executable: true })
      return size
    }
    listing.files.set(path, { size, executable: entry.executable })
    if (capture(path, size)) {
      if (size === 0) listing.captured.set(path, new Uint8Array())
      else body = { bytes: new Uint8Array(size), fill: 0, done: (bytes) => listing.captured.set(path, bytes) }
    }
    return size
  }
  try {
    for await (const chunk of streamChunks(decompress(gzip, 'gzip'))) {
      total += chunk.length
      if (total > limit) throw invalid('limits', 'payload expands beyond the size limit')
      let offset = 0
      while (offset < chunk.length && !ended) {
        if (skip > 0) {
          const step = Math.min(skip, chunk.length - offset)
          if (body && body.fill < body.bytes.length) {
            const part = Math.min(step, body.bytes.length - body.fill)
            body.bytes.set(chunk.subarray(offset, offset + part), body.fill)
            body.fill += part
            if (body.fill === body.bytes.length) {
              body.done(body.bytes)
              body = undefined
            }
          }
          skip -= step
          offset += step
          continue
        }
        const step = Math.min(BLOCK_SIZE - headerFill, chunk.length - offset)
        header.set(chunk.subarray(offset, offset + step), headerFill)
        headerFill += step
        offset += step
        if (headerFill < BLOCK_SIZE) break
        headerFill = 0
        if (!header.some(Boolean)) {
          ended = true
          break
        }
        const entry = parseTarHeader(header)
        const padded = Math.ceil(entry.size / BLOCK_SIZE) * BLOCK_SIZE
        if (entry.kind === 'pax' || entry.kind === 'pax-global' || entry.kind === 'gnu-name' || entry.kind === 'gnu-link') {
          if (entry.size > MAX_META_ENTRY_BYTES) throw invalid('payload', 'tar extended header is too large')
          const kind = entry.kind
          skip = padded
          if (entry.size === 0) continue
          body = {
            bytes: new Uint8Array(entry.size),
            fill: 0,
            done: (bytes) => {
              if (kind === 'pax') pending = { ...pending, ...parsePax(bytes) }
              else if (kind === 'gnu-name') pending.path = cString(bytes)
              else if (kind === 'gnu-link') pending.link = cString(bytes)
            },
          }
          continue
        }
        const size = take(entry)
        skip = Math.ceil(size / BLOCK_SIZE) * BLOCK_SIZE
      }
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'PikgError') throw error
    throw invalid('compression', 'payload is not a valid gzip stream')
  }
  if (skip > 0 || headerFill > 0 || body) throw invalid('payload', 'tar stream is truncated')
  return listing
}

function parseTarHeader(block: Uint8Array): TarHeader {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const text = (offset: number, length: number) => decoder.decode(block.subarray(offset, offset + length)).replace(/\0.*$/s, '')
  let raw: string
  let link: string
  let mode: number
  try {
    const prefix = text(257, 6) === 'ustar' ? text(345, 155) : ''
    raw = prefix ? `${prefix}/${text(0, 100)}` : text(0, 100)
    link = text(157, 100)
    mode = Number.parseInt(text(100, 8).trim() || '0', 8)
  } catch {
    throw invalid('payload', 'tar header is not valid UTF-8')
  }
  const size = tarNumber(block.subarray(124, 136))
  if (!Number.isSafeInteger(size) || size < 0) throw invalid('payload', `tar entry is truncated: ${raw}`)
  const type = String.fromCharCode(block[156] || 0x30)
  const path = normalizePath(raw)
  const kinds: Record<string, TarHeader['kind']> = {
    '0': 'file',
    '7': 'file',
    '5': 'directory',
    '2': 'symlink',
    '1': 'hardlink',
    x: 'pax',
    g: 'pax-global',
    L: 'gnu-name',
    K: 'gnu-link',
  }
  const kind = kinds[type]
  if (!kind) throw invalid('payload', `tar entry is not a regular file or directory: ${path}`)
  if (kind === 'directory' && (path === '' || path === '.')) return { path, kind: 'root', size, executable: false, link }
  return { path, kind, size, executable: (mode & 0o111) !== 0, link }
}

function tarNumber(field: Uint8Array): number {
  if (field[0] & 0x80) {
    let value = 0
    for (let index = 1; index < field.length; index++) value = value * 256 + field[index]
    return field[0] === 0x80 ? value : -1
  }
  const text = new TextDecoder().decode(field).replace(/\0.*$/s, '').trim()
  return text ? Number.parseInt(text, 8) : 0
}

function parsePax(bytes: Uint8Array): { path?: string; link?: string; size?: number } {
  const out: { path?: string; link?: string; size?: number } = {}
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let position = 0
  while (position < bytes.length) {
    const space = bytes.indexOf(0x20, position)
    const length = space < 0 ? NaN : Number.parseInt(new TextDecoder().decode(bytes.subarray(position, space)), 10)
    if (!Number.isSafeInteger(length) || length <= space - position + 1 || position + length > bytes.length) {
      throw invalid('payload', 'tar extended header is malformed')
    }
    let field: string
    try {
      field = decoder.decode(bytes.subarray(space + 1, position + length)).replace(/\n$/, '')
    } catch {
      throw invalid('payload', 'tar extended header is not valid UTF-8')
    }
    const at = field.indexOf('=')
    const key = field.slice(0, at)
    const data = field.slice(at + 1)
    if (key === 'path') out.path = data
    else if (key === 'linkpath') out.link = data
    else if (key === 'size') {
      const size = Number(data)
      if (!Number.isSafeInteger(size) || size < 0) throw invalid('payload', 'tar extended header has a bad size')
      out.size = size
    }
    position += length
  }
  return out
}

function cString(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes).replace(/\0.*$/s, '')
}

function normalizePath(raw: string): string {
  return raw.replace(/^(?:\.\/)+/, '').replace(/\/$/, '')
}

function checkPath(path: string): void {
  if (!path || path.startsWith('/') || /^[A-Za-z]:/.test(path) || path.includes('\\') || !safeRelative(path)) {
    throw invalid('payload', `unsafe tar entry path: ${JSON.stringify(path)}`)
  }
}

function safeRelative(path: string): boolean {
  return !path.startsWith('/') && !path.includes('\\') && path.split('/').every((segment) => segment && segment !== '.' && segment !== '..')
}

function symlinkInside(path: string, target: string): boolean {
  if (!target || target.startsWith('/') || target.includes('\\')) return false
  const parts = path.split('/').slice(0, -1)
  for (const segment of target.split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (parts.length === 0) return false
      parts.pop()
    } else parts.push(segment)
  }
  return parts.length > 0
}
