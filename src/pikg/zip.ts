import { invalid } from './errors'
import { decompress, type PikgHashFactory, type PikgSource, sha256Hash, sourceStream, streamChunks } from './source'

const ZIP_LOCAL_SIGNATURE = 0x04034b50
const ZIP_CENTRAL_SIGNATURE = 0x02014b50
const ZIP_EOCD_SIGNATURE = 0x06054b50
const ZIP64_EOCD_SIGNATURE = 0x06064b50
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50
const MAX_CENTRAL_DIRECTORY = 64 * 1024 * 1024
export const MAX_PIKG_ENTRIES = 4096
/** The entry limit of a package with a `dir` sub package (`objects/` + `chunks/`). */
export const MAX_PIKG_DIR_ENTRIES = 100000

const CRC_TABLE = new Uint32Array(256)
for (let index = 0; index < CRC_TABLE.length; index++) {
  let value = index
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  CRC_TABLE[index] = value >>> 0
}

export interface FileDigest {
  size: number
  sha256: string
  crc32: number
}

export interface ZipEntry {
  name: string
  compressedSize: number
  size: number
  crc32: number
  compression: number
  flags: number
  localOffset: number
  dataOffset: number
  externalAttributes: number
  isDirectory: boolean
}

export interface ZipArchive {
  source: PikgSource
  size: number
  entries: ZipEntry[]
  byName: Map<string, ZipEntry>
}

export function crc32(bytes: Uint8Array): number {
  return (updateCrc32(0xffffffff, bytes) ^ 0xffffffff) >>> 0
}

export function updateCrc32(crc: number, bytes: Uint8Array): number {
  let value = crc
  for (let index = 0; index < bytes.length; index++) value = CRC_TABLE[(value ^ bytes[index]) & 0xff] ^ (value >>> 8)
  return value >>> 0
}

export function validateZipEntryName(name: string): void {
  if (!name || name.includes('\0') || name.includes('\\') || name.startsWith('/')) {
    throw invalid('structure', `unsafe entry name: ${JSON.stringify(name)}`)
  }
  if (/^[A-Za-z]:/.test(name)) throw invalid('structure', `absolute entry name: ${name}`)
  const directory = name.endsWith('/')
  const segments = name.split('/')
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index]
    if (segment === '.' || segment === '..' || (!segment && !(directory && index === segments.length - 1))) {
      throw invalid('structure', `unsafe entry name: ${name}`)
    }
  }
}

/** Read and check the central directory and every local header: names, duplicates, encryption, compression, links,
 * file/directory conflicts, bounds and overlaps. Entry bodies are not read. */
export async function openZipSource(source: PikgSource, maxEntries = MAX_PIKG_ENTRIES): Promise<ZipArchive> {
  const size = source.size
  if (size < 22) throw invalid('container', 'PIKG is not a ZIP file')
  if (u32(await source.read(0, 4), 0) !== ZIP_LOCAL_SIGNATURE) throw invalid('container', 'PIKG magic mismatch')
  const tailLength = Math.min(size, 22 + 65535)
  const tail = await source.read(size - tailLength, tailLength)
  const eocdPosition = findLastSignature(tail, ZIP_EOCD_SIGNATURE)
  if (eocdPosition < 0 || eocdPosition + 22 > tail.length) {
    throw invalid('container', 'ZIP end-of-central-directory record is missing')
  }
  const eocd = new DataView(tail.buffer, tail.byteOffset + eocdPosition, tail.length - eocdPosition)
  const commentLength = eocd.getUint16(20, true)
  if (eocdPosition + 22 + commentLength !== tail.length) {
    throw invalid('container', 'ZIP has trailing data or a truncated comment')
  }
  if (eocd.getUint16(4, true) !== 0 || eocd.getUint16(6, true) !== 0) {
    throw invalid('container', 'multi-disk ZIP files are not supported')
  }
  let count = eocd.getUint16(10, true)
  if (eocd.getUint16(8, true) !== count) throw invalid('container', 'ZIP entry counts disagree')
  let centralSize = eocd.getUint32(12, true)
  let centralOffset = eocd.getUint32(16, true)
  if (count === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    const eocdAbsolute = size - tailLength + eocdPosition
    if (eocdAbsolute < 20) throw invalid('container', 'ZIP64 locator is missing')
    const locatorBytes = await source.read(eocdAbsolute - 20, 20)
    const locator = new DataView(locatorBytes.buffer, locatorBytes.byteOffset, 20)
    if (locator.getUint32(0, true) !== ZIP64_LOCATOR_SIGNATURE) throw invalid('container', 'ZIP64 locator signature mismatch')
    if (locator.getUint32(4, true) !== 0 || locator.getUint32(16, true) !== 1) {
      throw invalid('container', 'multi-disk ZIP64 files are not supported')
    }
    const recordOffset = uint64(locator, 8)
    if (recordOffset + 56 > size) throw invalid('container', 'ZIP64 end record is out of bounds')
    const recordBytes = await source.read(recordOffset, 56)
    const record = new DataView(recordBytes.buffer, recordBytes.byteOffset, 56)
    if (record.getUint32(0, true) !== ZIP64_EOCD_SIGNATURE) throw invalid('container', 'ZIP64 end record signature mismatch')
    if (record.getUint32(16, true) !== 0 || record.getUint32(20, true) !== 0) {
      throw invalid('container', 'multi-disk ZIP64 files are not supported')
    }
    if (uint64(record, 24) !== uint64(record, 32)) throw invalid('container', 'ZIP64 entry counts disagree')
    count = uint64(record, 32)
    centralSize = uint64(record, 40)
    centralOffset = uint64(record, 48)
  }
  if (count > maxEntries) throw invalid('structure', 'PIKG has too many entries')
  if (centralSize > MAX_CENTRAL_DIRECTORY) throw invalid('structure', 'PIKG central directory exceeds the size limit')
  if (centralOffset + centralSize > size) throw invalid('container', 'ZIP central directory is out of bounds')
  const central = await source.read(centralOffset, centralSize)
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const entries: ZipEntry[] = []
  const byName = new Map<string, ZipEntry>()
  const fileNames = new Set<string>()
  const directories = new Set<string>()
  let position = 0
  for (let index = 0; index < count; index++) {
    if (position + 46 > central.length || u32(central, position) !== ZIP_CENTRAL_SIGNATURE) {
      throw invalid('structure', `central directory entry #${index} is truncated`)
    }
    const flags = u16(central, position + 8)
    const compression = u16(central, position + 10)
    const crc = u32(central, position + 16)
    let compressedSize = u32(central, position + 20)
    let entrySize = u32(central, position + 24)
    const nameLength = u16(central, position + 28)
    const extraLength = u16(central, position + 30)
    const commentLength = u16(central, position + 32)
    const externalAttributes = u32(central, position + 38)
    let localOffset = u32(central, position + 42)
    const end = position + 46 + nameLength + extraLength + commentLength
    if (end > central.length) throw invalid('structure', 'central directory is truncated')
    let name: string
    try {
      name = decoder.decode(central.subarray(position + 46, position + 46 + nameLength))
    } catch {
      throw invalid('structure', `entry #${index} name is not UTF-8`)
    }
    validateZipEntryName(name)
    if (byName.has(name)) throw invalid('structure', `duplicate entry: ${name}`)
    if (flags & 0x0001) throw invalid('structure', `encrypted entry is not allowed: ${name}`)
    if (compression !== 0 && compression !== 8) throw invalid('structure', `unsupported compression method for ${name}`)
    const extra = central.subarray(position + 46 + nameLength, position + 46 + nameLength + extraLength)
    if (entrySize === 0xffffffff || compressedSize === 0xffffffff || localOffset === 0xffffffff) {
      const values = parseZip64Extra(extra)
      let valueIndex = 0
      if (entrySize === 0xffffffff) entrySize = requiredZip64(values, valueIndex++, name)
      if (compressedSize === 0xffffffff) compressedSize = requiredZip64(values, valueIndex++, name)
      if (localOffset === 0xffffffff) localOffset = requiredZip64(values, valueIndex++, name)
    }
    const mode = (externalAttributes >>> 16) & 0xffff
    if ((mode & 0xf000) === 0xa000) throw invalid('structure', `symlink entry is not allowed: ${name}`)
    const isDirectory = name.endsWith('/')
    if (isDirectory) directories.add(name.replace(/\/$/, ''))
    else fileNames.add(name)
    const entry: ZipEntry = {
      name,
      compressedSize,
      size: entrySize,
      crc32: crc,
      compression,
      flags,
      localOffset,
      dataOffset: 0,
      externalAttributes,
      isDirectory,
    }
    entries.push(entry)
    byName.set(name, entry)
    position = end
  }
  if (position !== central.length) throw invalid('structure', 'central directory size mismatch')
  for (const fileName of fileNames) {
    const parts = fileName.split('/')
    let prefix = ''
    for (const part of parts.slice(0, -1)) {
      prefix = prefix ? `${prefix}/${part}` : part
      directories.add(prefix)
    }
  }
  for (const fileName of fileNames) {
    if (directories.has(fileName)) throw invalid('structure', `path is both file and directory: ${fileName}`)
  }

  const intervals: Array<[number, number, string]> = []
  const encoder = new TextEncoder()
  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name)
    if (entry.localOffset + 30 + nameBytes.length > centralOffset) {
      throw invalid('structure', `local header is missing for ${entry.name}`)
    }
    const local = await source.read(entry.localOffset, 30 + nameBytes.length)
    if (u32(local, 0) !== ZIP_LOCAL_SIGNATURE) throw invalid('structure', `local header is missing for ${entry.name}`)
    const localFlags = u16(local, 6)
    const localCompression = u16(local, 8)
    const localNameLength = u16(local, 26)
    const localExtraLength = u16(local, 28)
    if (localFlags !== entry.flags || localCompression !== entry.compression) {
      throw invalid('structure', `local header disagrees for ${entry.name}`)
    }
    if (localNameLength !== nameBytes.length || !local.subarray(30).every((byte, index) => byte === nameBytes[index])) {
      throw invalid('structure', `local entry name disagrees for ${entry.name}`)
    }
    entry.dataOffset = entry.localOffset + 30 + localNameLength + localExtraLength
    const end = entry.dataOffset + entry.compressedSize
    if (end > centralOffset) throw invalid('structure', `entry data is out of bounds: ${entry.name}`)
    intervals.push([entry.localOffset, end, entry.name])
  }
  intervals.sort((left, right) => left[0] - right[0])
  for (let index = 1; index < intervals.length; index++) {
    if (intervals[index][0] < intervals[index - 1][1]) {
      throw invalid('structure', `overlapping ZIP entries: ${intervals[index][2]}`)
    }
  }
  return { source, size, entries, byName }
}

/** The uncompressed bytes of an entry as a stream (not verified: see `readZipEntry` / `verifyZipEntry`). */
export function zipEntryStream(archive: ZipArchive, entry: ZipEntry): ReadableStream<Uint8Array> {
  const compressed = sourceStream(archive.source, entry.dataOffset, entry.compressedSize, entry.name)
  return entry.compression === 0 ? compressed : decompress(compressed, 'deflate-raw')
}

export async function readZipEntry(
  archive: ZipArchive,
  entry: ZipEntry,
  limit: number,
  hash: PikgHashFactory = sha256Hash,
): Promise<Uint8Array> {
  if (entry.size > limit) throw invalid('limits', `entry exceeds size limit: ${entry.name}`)
  const chunks: Uint8Array[] = []
  let size = 0
  const verification = entryVerification(entry, hash)
  try {
    for await (const chunk of streamChunks(zipEntryStream(archive, entry))) {
      size += chunk.byteLength
      if (size > limit || size > entry.size) {
        throw invalid('limits', `entry expands beyond its declared size: ${entry.name}`)
      }
      verification.update(chunk)
      chunks.push(chunk.slice())
    }
  } catch (error) {
    throw rethrowRead(error, entry)
  }
  verification.finish(size)
  return concat(chunks, size)
}

export async function verifyZipEntry(
  archive: ZipArchive,
  entry: ZipEntry,
  expectedSha256?: string,
  hash: PikgHashFactory = sha256Hash,
): Promise<FileDigest> {
  const verification = entryVerification(entry, hash)
  try {
    for await (const chunk of streamChunks(zipEntryStream(archive, entry))) verification.update(chunk)
  } catch (error) {
    throw rethrowRead(error, entry)
  }
  const result = verification.finish()
  if (expectedSha256 && result.sha256 !== expectedSha256.toLowerCase()) {
    throw invalid('content', `content digest mismatch: ${entry.name}`, entry.name)
  }
  return result
}

function rethrowRead(error: unknown, entry: ZipEntry): unknown {
  if (error instanceof Error && error.name === 'PikgError') return error
  return invalid('compression', `failed to read entry ${entry.name}`)
}

function entryVerification(entry: ZipEntry, hash: PikgHashFactory): {
  update(chunk: Uint8Array): void
  finish(actualSize?: number): FileDigest
} {
  const sha = hash()
  let crc = 0xffffffff
  let size = 0
  return {
    update(chunk) {
      size += chunk.length
      if (size > entry.size) throw invalid('limits', `entry is larger than declared: ${entry.name}`)
      sha.update(chunk)
      crc = updateCrc32(crc, chunk)
    },
    finish(actualSize = size) {
      if (actualSize !== entry.size || size !== entry.size) {
        throw invalid('content', `entry size mismatch: ${entry.name}`, entry.name)
      }
      const actualCrc = (crc ^ 0xffffffff) >>> 0
      if (actualCrc !== entry.crc32) throw invalid('content', `entry CRC mismatch: ${entry.name}`, entry.name)
      return { size, sha256: sha.digestHex(), crc32: actualCrc }
    },
  }
}

export function concat(chunks: Uint8Array[], size = chunks.reduce((total, chunk) => total + chunk.length, 0)): Uint8Array {
  const result = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.length
  }
  return result
}

function findLastSignature(bytes: Uint8Array, signature: number): number {
  for (let index = bytes.length - 4; index >= 0; index--) {
    if (u32(bytes, index) === signature) return index
  }
  return -1
}

function parseZip64Extra(extra: Uint8Array): number[] {
  let position = 0
  while (position + 4 <= extra.length) {
    const id = u16(extra, position)
    const length = u16(extra, position + 2)
    const end = position + 4 + length
    if (end > extra.length) throw invalid('structure', 'ZIP extra field is truncated')
    if (id === 0x0001) {
      if (length % 8 !== 0) throw invalid('structure', 'ZIP64 extra field is malformed')
      const view = new DataView(extra.buffer, extra.byteOffset + position + 4, length)
      const values: number[] = []
      for (let offset = 0; offset < length; offset += 8) values.push(uint64(view, offset))
      return values
    }
    position = end
  }
  throw invalid('structure', 'ZIP64 extra field is missing')
}

function requiredZip64(values: number[], index: number, name: string): number {
  const value = values[index]
  if (value === undefined) throw invalid('structure', `ZIP64 values are missing for ${name}`)
  return value
}

function uint64(view: DataView, offset: number): number {
  const value = view.getBigUint64(offset, true)
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw invalid('limits', 'ZIP64 value is too large')
  return Number(value)
}

function u16(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset + offset, 2).getUint16(0, true)
}

function u32(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, true)
}
