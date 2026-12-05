import { pikg } from 'buckyos/node'
import { ToolError, UsageError } from '../core/errors.ts'
import {
  getHost,
  type HostDirEntry,
  type HostFile,
  type HostFileInfo,
  isHostError,
} from '../runtime/host.ts'

const dirname = (path: string) => getHost().path.dirname(path)
const relative = (from: string, to: string) => getHost().path.relative(from, to)
const resolve = (...parts: string[]) => getHost().path.resolve(...parts)

const BLOCK_SIZE = 512
const ZIP_LOCAL_SIGNATURE = 0x04034b50
const ZIP_CENTRAL_SIGNATURE = 0x02014b50
const ZIP_EOCD_SIGNATURE = 0x06054b50
const ZIP64_EOCD_SIGNATURE = 0x06064b50
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50
export const MAX_PIKG_ENTRIES: number = pikg.MAX_PIKG_ENTRIES
export const MAX_PIKG_DIR_ENTRIES: number = pikg.MAX_PIKG_DIR_ENTRIES
/** Besides hidden names and `*.cyobj`, what a `dir` closure read in place leaves out, as the download service
 * (cyfs-ndn `NdnDirServer`, `is_not_content`) does: its own files and what file managers leave behind. */
const NOT_SERVED_NAMES = new Set([
  'dirobj.meta',
  'object.template',
  '__MACOSX',
  'Thumbs.db',
  'ehthumbs.db',
  'desktop.ini',
  '$RECYCLE.BIN',
  'System Volume Information',
])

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

/** A ZIP on the host, its directory read and checked by the SDK reader. */
export interface OpenZip {
  path: string
  size: number
  entries: ZipEntry[]
  byName: Map<string, ZipEntry>
}

interface TarSource {
  archivePath: string
  physicalPath: string
  kind: 'file' | 'directory'
  size: number
  executable: boolean
  identity: string
  contentDigest?: string
}

interface ZipWriteSource {
  name: string
  bytes?: Uint8Array
  path?: string
  /** Only these bytes of `path`. */
  range?: { offset: number; length: number }
  /** An entry of another package, copied stored. */
  zip?: { archive: OpenZip; entry: ZipEntry }
}

/** The SDK reader reports a package problem as `PikgError`; the CLI reports `INVALID_PACKAGE` (exit 6) or a usage
 * error (exit 2). */
export function toolError(error: unknown): unknown {
  if (!(error instanceof Error) || error.name !== 'PikgError') return error
  const failure = error as Error & { code: string; stage: string; entry?: string }
  if (failure.code === 'INVALID_PACKAGE') {
    return new ToolError('INVALID_PACKAGE', failure.message, 6, false, {
      stage: failure.stage,
      ...(failure.entry ? { entry: failure.entry } : {}),
    })
  }
  return new UsageError(failure.code, failure.message)
}

export function mapErrors<A extends unknown[], R>(run: (...args: A) => R): (...args: A) => R {
  return (...args: A): R => {
    let result: R
    try {
      result = run(...args)
    } catch (error) {
      throw toolError(error)
    }
    if (result instanceof Promise) {
      return result.catch((error: unknown) => {
        throw toolError(error)
      }) as R
    }
    return result
  }
}

export const hostHash = (): { update(bytes: Uint8Array): void; digestHex(): string } => getHost().createHash('sha256')

/** A host file as a random-access source for the SDK reader: one handle, reads in turn. */
export async function hostFileSource(path: string): Promise<{ size: number; read(offset: number, length: number): Promise<Uint8Array>; close(): Promise<void> }> {
  const stat = await getHost().stat(path)
  if (!stat.isFile) throw new ToolError('INVALID_PACKAGE', 'PIKG is not a ZIP file', 6, false, { stage: 'container' })
  let file: HostFile | undefined
  let queue: Promise<unknown> = Promise.resolve()
  const read = async (offset: number, length: number): Promise<Uint8Array> => {
    file ??= await getHost().open(path, { read: true })
    await file.seek(offset)
    const output = new Uint8Array(length)
    let position = 0
    while (position < length) {
      const count = await file.read(output.subarray(position))
      if (count === null) throw new ToolError('INVALID_PACKAGE', 'ZIP file is truncated', 6, false, { stage: 'container' })
      position += count
    }
    return output
  }
  return {
    size: stat.size,
    read(offset, length) {
      const next = queue.then(() => read(offset, length))
      queue = next.catch(() => undefined)
      return next
    },
    async close() {
      await queue
      await file?.close()
      file = undefined
    },
  }
}

export async function digestFile(path: string, range?: { offset: number; length: number }): Promise<FileDigest> {
  const file = await getHost().open(path, { read: true })
  const sha = getHost().createHash('sha256')
  let crc = 0xffffffff
  let size = 0
  try {
    if (range) await file.seek(range.offset)
    const buffer = new Uint8Array(256 * 1024)
    while (!range || size < range.length) {
      const read = await file.read(range ? buffer.subarray(0, Math.min(buffer.length, range.length - size)) : buffer)
      if (read === null) {
        if (range) throw new ToolError('SOURCE_CHANGED', `file is shorter than expected: ${path}`)
        break
      }
      const chunk = buffer.subarray(0, read)
      sha.update(chunk)
      crc = pikg.updateCrc32(crc, chunk)
      size += read
      if (!Number.isSafeInteger(size)) throw new UsageError('FILE_TOO_LARGE', 'file is too large')
    }
  } finally {
    await file.close()
  }
  return { size, sha256: sha.digestHex(), crc32: (crc ^ 0xffffffff) >>> 0 }
}

export function sha256Bytes(bytes: Uint8Array): string {
  const sha = getHost().createHash('sha256')
  sha.update(bytes)
  return sha.digestHex()
}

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
  links: Map<string, string>
}

export const readTarGz: (bytes: Uint8Array, limit: number) => Promise<TarFileEntry[]> = mapErrors(pikg.readTarGz)

/** List a tar.gz too large to hold: a package's payload is gigabytes, and only its few small files need reading. */
export const listTarGzStream: (
  gzip: ReadableStream<Uint8Array>,
  limit: number,
  capture: (path: string, size: number) => boolean,
  options?: { links?: boolean },
) => Promise<TarListing> = mapErrors(pikg.listTarGzStream)

export function fileReadableStream(path: string): ReadableStream<Uint8Array> {
  let file: HostFile | undefined
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      file ??= await getHost().open(path, { read: true })
      const buffer = new Uint8Array(256 * 1024)
      const read = await file.read(buffer)
      if (read === null) {
        await file.close()
        controller.close()
        return
      }
      controller.enqueue(buffer.subarray(0, read))
    },
    async cancel() {
      await file?.close()
    },
  })
}

/** Open a package on the host and check its ZIP directory (no entry body is read). */
export async function openZip(path: string, maxEntries = MAX_PIKG_ENTRIES): Promise<OpenZip> {
  const source = await hostFileSource(path)
  try {
    const archive = await mapErrors(pikg.openZipSource)(pikg.cachedSource(source), maxEntries)
    return { path: resolve(path), size: archive.size, entries: archive.entries, byName: archive.byName }
  } finally {
    await source.close()
  }
}

async function withArchive<T>(archive: OpenZip, run: (open: unknown) => Promise<T>): Promise<T> {
  const source = await hostFileSource(archive.path)
  try {
    return await mapErrors(run)({ source, size: archive.size, entries: archive.entries, byName: archive.byName })
  } finally {
    await source.close()
  }
}

export async function readZipEntry(archive: OpenZip, entry: ZipEntry, limit: number): Promise<Uint8Array> {
  return await withArchive(archive, (open) => pikg.readZipEntry(open, entry, limit, hostHash))
}

export async function verifyZipEntry(archive: OpenZip, entry: ZipEntry, expectedSha256?: string): Promise<FileDigest> {
  return await withArchive(archive, (open) => pikg.verifyZipEntry(open, entry, expectedSha256, hostHash))
}

/** The uncompressed bytes of an entry; the file stays open until the stream ends or is cancelled. */
export function zipEntryStream(path: string, entry: ZipEntry): ReadableStream<Uint8Array> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let source: Awaited<ReturnType<typeof hostFileSource>> | undefined
  return new ReadableStream<Uint8Array>({
    async start() {
      source = await hostFileSource(path)
      reader = (pikg.zipEntryStream({ source, size: source.size, entries: [], byName: new Map() }, entry) as ReadableStream<Uint8Array>).getReader()
    },
    async pull(controller) {
      try {
        const { done, value } = await reader!.read()
        if (done) {
          await source?.close()
          controller.close()
        } else controller.enqueue(value)
      } catch (error) {
        await source?.close()
        controller.error(toolError(error))
      }
    },
    async cancel() {
      await reader?.cancel()
      await source?.close()
    },
  })
}

/** A `dir` sub package from a directory: every file cut into 32 MiB `mix256` chunks, written once each to
 * `chunksPath`, and the closure (`pikg.buildDirClosure`) with where each chunk sits written to `jsonPath`. */
export async function createDirSnapshot(
  sourceDir: string,
  rootName: string,
  jsonPath: string,
  chunksPath: string,
): Promise<{ root: string; totalSize: number; objects: number; chunks: number }> {
  const placed = new Map<string, [number, number]>()
  let offset = 0
  const output = await getHost().open(chunksPath, { createNew: true, write: true, mode: 0o600 })
  let closure: DirClosure
  try {
    closure = await chunkTree(sourceDir, rootName, { digest: true, served: false }, async (id, piece) => {
      if (placed.has(id)) return
      await writeAll(output, piece)
      placed.set(id, [offset, piece.length])
      offset += piece.length
    })
    await output.sync()
  } finally {
    await output.close()
  }
  const snapshot = {
    root: closure.root,
    objects: Object.fromEntries([...closure.objects].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)),
    chunks: [...placed].map(([id, [at, length]]) => [id, at, length]),
  }
  await getHost().writeTextFile(jsonPath, `${JSON.stringify(snapshot, null, 2)}\n`, { createNew: true, mode: 0o600 })
  return { root: closure.root, totalSize: closure.totalSize, objects: closure.objects.size, chunks: placed.size }
}

export interface DirClosure {
  root: string
  totalSize: number
  objects: Map<string, unknown>
  /** sha256 hex of every whole file, by its path in the tree. */
  sha256: Map<string, string>
}

/** The `dir` closure of a directory read where it is (a model's weights: gigabytes, nothing copied), with the sha256 of
 * every whole file from the same read. A file that changes while it is read fails the build. The download service
 * serves the same directory, so the closure holds what it serves (`snapshotTree`'s `served`). */
export async function dirClosureInPlace(sourceDir: string, rootName: string): Promise<DirClosure> {
  return await chunkTree(sourceDir, rootName, { digest: false, served: true })
}

/** Cut every file of a tree into 32 MiB `mix256` chunks (`piece` sees each one) and build its closure
 * (`pikg.buildDirClosure`). `digest`: whether the before/after check of the tree hashes the contents too, or only
 * compares what `stat` reports; `served`: as `snapshotTree`. */
async function chunkTree(
  sourceDir: string,
  rootName: string,
  options: { digest: boolean; served: boolean },
  piece?: (id: string, bytes: Uint8Array) => Promise<void>,
): Promise<DirClosure> {
  const before = await snapshotTree(sourceDir, options)
  const files: Array<{ path: string; size: number; chunks: string[] }> = []
  const directories: string[] = []
  const sha256 = new Map<string, string>()
  for (const source of before.sources) {
    if (source.kind === 'directory') {
      directories.push(source.path)
      continue
    }
    const chunks: string[] = []
    const whole = getHost().createHash('sha256')
    const input = await getHost().open(source.physicalPath, { read: true })
    try {
      let remaining = source.size
      while (remaining > 0) {
        const bytes = new Uint8Array(Math.min(pikg.DIR_CHUNK_SIZE, remaining))
        let filled = 0
        while (filled < bytes.length) {
          const read = await input.read(bytes.subarray(filled))
          if (read === null) throw new ToolError('SOURCE_CHANGED', `subpackage source changed while it was read: ${source.path}`)
          filled += read
        }
        whole.update(bytes)
        const id: string = pikg.mixChunkId(bytes.length, sha256Bytes(bytes))
        if (piece) await piece(id, bytes)
        chunks.push(id)
        remaining -= bytes.length
      }
    } finally {
      await input.close()
    }
    files.push({ path: source.path, size: source.size, chunks })
    sha256.set(source.path, whole.digestHex())
  }
  const after = await snapshotTree(sourceDir, options)
  if (after.identity !== before.identity) throw new ToolError('SOURCE_CHANGED', 'subpackage source changed while it was read')
  const closure = mapErrors(pikg.buildDirClosure)(rootName, files, directories) as Omit<DirClosure, 'sha256'>
  return { ...closure, sha256 }
}

async function copyZipEntryToWriter(archive: OpenZip, entry: ZipEntry, output: HostFile): Promise<void> {
  const reader = zipEntryStream(archive.path, entry).getReader()
  const crc = { value: 0xffffffff, size: 0 }
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    crc.value = pikg.updateCrc32(crc.value, value)
    crc.size += value.length
    await writeAll(output, value)
  }
  if (crc.size !== entry.size || ((crc.value ^ 0xffffffff) >>> 0) !== entry.crc32) {
    throw new ToolError('INVALID_PACKAGE', `entry changed while copied: ${entry.name}`, 6, false, { stage: 'content' })
  }
}

/** Every regular file and directory under `root`, links followed while they stay inside, as `pikg build` archives
 * them; `before`/`after` of the same tree let a build notice a source changing under it. `served`: only what the
 * download service serves of it (`notServed` names left out, wherever they are), and a link to a folder, which that
 * service does not follow, refused. */
export async function snapshotTree(
  root: string,
  options: { digest?: boolean; served?: boolean } = {},
): Promise<{ sources: Array<{ path: string; physicalPath: string; kind: 'file' | 'directory'; size: number }>; identity: string }> {
  const sources = await collectTarSources(await getHost().realPath(root), options)
  return {
    sources: sources.map((source) => ({
      path: source.archivePath.replace(/\/$/, ''),
      physicalPath: source.physicalPath,
      kind: source.kind,
      size: source.size,
    })),
    identity: JSON.stringify(sources.map(sourceIdentity)),
  }
}

export async function createDeterministicTarGz(
  sourceDir: string,
  destination: string,
): Promise<void> {
  const root = await getHost().realPath(sourceDir)
  const before = await collectTarSources(root)
  const tarPath = `${destination}.tar-${crypto.randomUUID()}`
  const tar = await getHost().open(tarPath, { createNew: true, write: true, mode: 0o600 })
  try {
    for (const source of before) {
      const header = tarHeader(source)
      await writeAll(tar, header)
      if (source.kind === 'file') {
        await copyFileToWriter(source.physicalPath, tar)
        const padding = (BLOCK_SIZE - source.size % BLOCK_SIZE) % BLOCK_SIZE
        if (padding) await writeAll(tar, new Uint8Array(padding))
      }
    }
    await writeAll(tar, new Uint8Array(BLOCK_SIZE * 2))
    await tar.sync()
  } finally {
    await tar.close()
  }

  try {
    const after = await collectTarSources(root)
    if (JSON.stringify(before.map(sourceIdentity)) !== JSON.stringify(after.map(sourceIdentity))) {
      throw new ToolError('SOURCE_CHANGED', 'subpackage source changed while it was archived')
    }
    await gzipFile(tarPath, destination)
  } finally {
    await removeIfExists(tarPath)
  }
}

export async function gzipFile(source: string, destination: string): Promise<void> {
  await getHost().gzipFile(source, destination)
}

export async function writeStoredZip(
  destination: string,
  sources: ZipWriteSource[],
  maxEntries = MAX_PIKG_ENTRIES,
): Promise<void> {
  if (sources.length > maxEntries) {
    throw new UsageError('TOO_MANY_ENTRIES', 'PIKG contains too many entries')
  }
  const names = new Set<string>()
  const prepared = [] as Array<
    ZipWriteSource & { nameBytes: Uint8Array; digest: FileDigest; offset: number; zip64: boolean }
  >
  for (const source of sources) {
    validateZipEntryName(source.name)
    if (names.has(source.name)) throw invalidZip('structure', `duplicate entry: ${source.name}`)
    names.add(source.name)
    if ([source.bytes, source.path, source.zip].filter((body) => body !== undefined).length !== 1) {
      throw new Error(`zip source ${source.name} must provide exactly one body`)
    }
    const digest = source.bytes
      ? { size: source.bytes.byteLength, sha256: '', crc32: pikg.crc32(source.bytes) }
      : source.zip
      ? { size: source.zip.entry.size, sha256: '', crc32: source.zip.entry.crc32 }
      : await digestFile(source.path!, source.range)
    prepared.push({
      ...source,
      nameBytes: new TextEncoder().encode(source.name),
      digest,
      offset: 0,
      zip64: digest.size > 0xffffffff,
    })
  }

  await getHost().mkdir(dirname(destination), { recursive: true })
  const output = await getHost().open(destination, { createNew: true, write: true, mode: 0o600 })
  let offset = 0
  const centralRecords: Uint8Array[] = []
  try {
    for (const source of prepared) {
      source.offset = offset
      source.zip64 ||= offset > 0xffffffff
      const localExtra = source.zip64 ? zip64Extra([source.digest.size, source.digest.size]) : EMPTY
      const local = new Uint8Array(30 + source.nameBytes.length + localExtra.length)
      const view = new DataView(local.buffer)
      view.setUint32(0, ZIP_LOCAL_SIGNATURE, true)
      view.setUint16(4, source.zip64 ? 45 : 20, true)
      view.setUint16(6, 0x0800, true)
      view.setUint16(8, 0, true)
      view.setUint32(14, source.digest.crc32, true)
      view.setUint32(18, source.zip64 ? 0xffffffff : source.digest.size, true)
      view.setUint32(22, source.zip64 ? 0xffffffff : source.digest.size, true)
      view.setUint16(26, source.nameBytes.length, true)
      view.setUint16(28, localExtra.length, true)
      local.set(source.nameBytes, 30)
      local.set(localExtra, 30 + source.nameBytes.length)
      await writeAll(output, local)
      offset += local.length
      if (source.bytes) {
        await writeAll(output, source.bytes)
      } else if (source.zip) {
        await copyZipEntryToWriter(source.zip.archive, source.zip.entry, output)
      } else {
        await copyFileToWriter(source.path!, output, source.range)
      }
      offset += source.digest.size

      const centralExtra = source.zip64
        ? zip64Extra([source.digest.size, source.digest.size, source.offset])
        : EMPTY
      const central = new Uint8Array(46 + source.nameBytes.length + centralExtra.length)
      const centralView = new DataView(central.buffer)
      centralView.setUint32(0, ZIP_CENTRAL_SIGNATURE, true)
      centralView.setUint16(4, (3 << 8) | 45, true)
      centralView.setUint16(6, source.zip64 ? 45 : 20, true)
      centralView.setUint16(8, 0x0800, true)
      centralView.setUint16(10, 0, true)
      centralView.setUint32(16, source.digest.crc32, true)
      centralView.setUint32(20, source.zip64 ? 0xffffffff : source.digest.size, true)
      centralView.setUint32(24, source.zip64 ? 0xffffffff : source.digest.size, true)
      centralView.setUint16(28, source.nameBytes.length, true)
      centralView.setUint16(30, centralExtra.length, true)
      centralView.setUint32(38, 0o100644 << 16, true)
      centralView.setUint32(42, source.zip64 ? 0xffffffff : source.offset, true)
      central.set(source.nameBytes, 46)
      central.set(centralExtra, 46 + source.nameBytes.length)
      centralRecords.push(central)
    }

    const centralOffset = offset
    for (const record of centralRecords) {
      await writeAll(output, record)
      offset += record.length
    }
    const centralSize = offset - centralOffset
    const needsZip64 = prepared.some((source) => source.zip64) || centralOffset > 0xffffffff ||
      centralSize > 0xffffffff
    if (needsZip64) {
      const zip64Offset = offset
      const eocd64 = new Uint8Array(56)
      const view64 = new DataView(eocd64.buffer)
      view64.setUint32(0, ZIP64_EOCD_SIGNATURE, true)
      setUint64(view64, 4, 44)
      view64.setUint16(12, (3 << 8) | 45, true)
      view64.setUint16(14, 45, true)
      setUint64(view64, 24, prepared.length)
      setUint64(view64, 32, prepared.length)
      setUint64(view64, 40, centralSize)
      setUint64(view64, 48, centralOffset)
      await writeAll(output, eocd64)
      offset += eocd64.length
      const locator = new Uint8Array(20)
      const locatorView = new DataView(locator.buffer)
      locatorView.setUint32(0, ZIP64_LOCATOR_SIGNATURE, true)
      setUint64(locatorView, 8, zip64Offset)
      locatorView.setUint32(16, 1, true)
      await writeAll(output, locator)
      offset += locator.length
    }
    const eocd = new Uint8Array(22)
    const view = new DataView(eocd.buffer)
    view.setUint32(0, ZIP_EOCD_SIGNATURE, true)
    view.setUint16(8, needsZip64 ? 0xffff : prepared.length, true)
    view.setUint16(10, needsZip64 ? 0xffff : prepared.length, true)
    view.setUint32(12, needsZip64 ? 0xffffffff : centralSize, true)
    view.setUint32(16, needsZip64 ? 0xffffffff : centralOffset, true)
    await writeAll(output, eocd)
    await output.sync()
  } finally {
    await output.close()
  }
}

/** Whether the download service leaves an entry of this name out of a `dir` closure: hidden names (`.DS_Store`, `._*`,
 * `.git`, `.cache`, …), `*.cyobj` and `NOT_SERVED_NAMES`. */
function notServed(name: string): boolean {
  return name.startsWith('.') || name.endsWith('.cyobj') || NOT_SERVED_NAMES.has(name)
}

async function collectTarSources(
  root: string,
  { digest = true, served = false }: { digest?: boolean; served?: boolean } = {},
): Promise<TarSource[]> {
  const output: TarSource[] = []
  const activeDirectories = new Set<string>()
  async function walk(physicalDirectory: string, archivePrefix: string): Promise<void> {
    const realDirectory = await getHost().realPath(physicalDirectory)
    assertWithin(root, realDirectory, archivePrefix || '.')
    if (activeDirectories.has(realDirectory)) {
      throw new UsageError('INVALID_SOURCE', `symlink cycle in source: ${archivePrefix}`)
    }
    activeDirectories.add(realDirectory)
    try {
      const children = [] as HostDirEntry[]
      for (const child of await getHost().readDir(realDirectory)) children.push(child)
      children.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)
      for (const child of children) {
        if (served && notServed(child.name)) continue
        if (child.name.includes('\0') || child.name.includes('/') || child.name.includes('\\')) {
          throw new UsageError('INVALID_SOURCE', 'source contains an unsafe file name')
        }
        const archivePath = archivePrefix ? `${archivePrefix}/${child.name}` : child.name
        const unresolved = resolve(realDirectory, child.name)
        const info = await getHost().lstat(unresolved)
        const physical = info.isSymlink ? await linkTarget(unresolved, archivePath) : unresolved
        assertWithin(root, physical, archivePath)
        const target = info.isSymlink ? await getHost().stat(physical) : info
        if (target.isDirectory) {
          if (served && info.isSymlink) {
            throw new UsageError('INVALID_SOURCE', `symlink to a folder, which the download service does not follow: ${archivePath}`)
          }
          output.push({
            archivePath: `${archivePath}/`,
            physicalPath: physical,
            kind: 'directory',
            size: 0,
            executable: true,
            identity: fileIdentity(info, physical, target),
          })
          await walk(physical, archivePath)
        } else if (target.isFile) {
          output.push({
            archivePath,
            physicalPath: physical,
            kind: 'file',
            size: target.size,
            executable: ((target.mode ?? 0) & 0o111) !== 0,
            identity: fileIdentity(info, physical, target),
            ...(digest ? { contentDigest: (await digestFile(physical)).sha256 } : {}),
          })
        } else {
          throw new UsageError('INVALID_SOURCE', `unsupported special file: ${archivePath}`)
        }
      }
    } finally {
      activeDirectories.delete(realDirectory)
    }
  }
  await walk(root, '')
  return output
}

async function linkTarget(link: string, archivePath: string): Promise<string> {
  try {
    return await getHost().realPath(link)
  } catch (error) {
    if (isHostError(error, 'NotFound')) throw new UsageError('INVALID_SOURCE', `dangling symlink: ${archivePath}`)
    throw error
  }
}

function fileIdentity(link: HostFileInfo, realPath: string, target: HostFileInfo): string {
  return JSON.stringify({
    realPath,
    linkMtime: link.mtime?.getTime() ?? null,
    mtime: target.mtime?.getTime() ?? null,
    size: target.size,
    dev: target.dev,
    ino: target.ino,
    mode: target.mode,
  })
}

function sourceIdentity(source: TarSource): unknown {
  return [
    source.archivePath,
    source.kind,
    source.size,
    source.executable,
    source.identity,
    source.contentDigest ?? null,
  ]
}

function assertWithin(root: string, candidate: string, label: string): void {
  const path = relative(root, candidate)
  if (
    path === '..' || path.startsWith(`..${getHost().path.sep}`) ||
    resolve(candidate) === resolve(root) && label !== '.'
  ) {
    throw new UsageError('INVALID_SOURCE', `symlink escapes source root: ${label}`)
  }
}

function tarHeader(source: TarSource): Uint8Array {
  const header = new Uint8Array(BLOCK_SIZE)
  const { name, prefix } = splitUstarPath(source.archivePath)
  writeString(header, 0, 100, name)
  writeOctal(
    header,
    100,
    8,
    source.kind === 'directory' ? 0o755 : source.executable ? 0o755 : 0o644,
  )
  writeOctal(header, 108, 8, 0)
  writeOctal(header, 116, 8, 0)
  writeOctal(header, 124, 12, source.size)
  writeOctal(header, 136, 12, 0)
  header.fill(0x20, 148, 156)
  header[156] = source.kind === 'directory' ? 0x35 : 0x30
  writeString(header, 257, 6, 'ustar\0')
  writeString(header, 263, 2, '00')
  writeString(header, 345, 155, prefix)
  let checksum = 0
  for (const byte of header) checksum += byte
  writeChecksum(header, checksum)
  return header
}

function splitUstarPath(path: string): { name: string; prefix: string } {
  const encoder = new TextEncoder()
  if (encoder.encode(path).length <= 100) return { name: path, prefix: '' }
  const directory = path.endsWith('/')
  const core = directory ? path.slice(0, -1) : path
  const parts = core.split('/')
  for (let index = parts.length - 1; index > 0; index--) {
    const prefix = parts.slice(0, index).join('/')
    const name = `${parts.slice(index).join('/')}${directory ? '/' : ''}`
    if (encoder.encode(prefix).length <= 155 && encoder.encode(name).length <= 100) {
      return { name, prefix }
    }
  }
  throw new UsageError('INVALID_SOURCE', `source path is too long for a portable tar: ${path}`)
}

function writeString(target: Uint8Array, offset: number, length: number, value: string): void {
  const bytes = new TextEncoder().encode(value)
  if (bytes.length > length) throw new UsageError('INVALID_SOURCE', 'tar field is too long')
  target.set(bytes, offset)
}

function writeOctal(target: Uint8Array, offset: number, length: number, value: number): void {
  const text = value.toString(8).padStart(length - 1, '0')
  if (text.length >= length) throw new UsageError('FILE_TOO_LARGE', 'tar field overflows')
  writeString(target, offset, length, `${text}\0`)
}

function writeChecksum(target: Uint8Array, value: number): void {
  const text = value.toString(8).padStart(6, '0')
  writeString(target, 148, 8, `${text}\0 `)
}

function invalidZip(stage: string, message: string, entry?: string): ToolError {
  return new ToolError('INVALID_PACKAGE', message, 6, false, {
    stage,
    ...(entry ? { entry } : {}),
  })
}

function validateZipEntryName(name: string): void {
  try {
    pikg.validateZipEntryName(name)
  } catch (error) {
    throw toolError(error)
  }
}

async function writeAll(file: HostFile, bytes: Uint8Array): Promise<void> {
  let offset = 0
  while (offset < bytes.length) offset += await file.write(bytes.subarray(offset))
}

async function copyFileToWriter(path: string, output: HostFile, range?: { offset: number; length: number }): Promise<void> {
  const input = await getHost().open(path, { read: true })
  try {
    if (range) await input.seek(range.offset)
    const buffer = new Uint8Array(256 * 1024)
    let copied = 0
    while (!range || copied < range.length) {
      const read = await input.read(range ? buffer.subarray(0, Math.min(buffer.length, range.length - copied)) : buffer)
      if (read === null) break
      await writeAll(output, buffer.subarray(0, read))
      copied += read
    }
  } finally {
    await input.close()
  }
}

function zip64Extra(values: number[]): Uint8Array {
  const output = new Uint8Array(4 + values.length * 8)
  const view = new DataView(output.buffer)
  view.setUint16(0, 0x0001, true)
  view.setUint16(2, values.length * 8, true)
  values.forEach((value, index) => setUint64(view, 4 + index * 8, value))
  return output
}

function setUint64(view: DataView, offset: number, value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('uint64 value is unsafe')
  view.setBigUint64(offset, BigInt(value), true)
}

async function removeIfExists(path: string): Promise<void> {
  try {
    await getHost().remove(path)
  } catch (error) {
    if (!isHostError(error, 'NotFound')) throw error
  }
}

const EMPTY = new Uint8Array()
