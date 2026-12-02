import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { invalid } from './errors'

/** Random-access bytes of a package: a host file, a `Blob`, or bytes in memory. */
export interface PikgSource {
  readonly size: number
  read(offset: number, length: number): Promise<Uint8Array>
  close?(): Promise<void>
}

export interface PikgHash {
  update(bytes: Uint8Array): void
  digestHex(): string
}

/** Where SHA-256 comes from: a host can give a native one (the CLI does); the default runs everywhere. */
export type PikgHashFactory = () => PikgHash

export const sha256Hash: PikgHashFactory = () => {
  const state = sha256.create()
  return {
    update(bytes) {
      state.update(bytes)
    },
    digestHex() {
      return bytesToHex(state.digest())
    },
  }
}

export function sha256Hex(bytes: Uint8Array, hash: PikgHashFactory = sha256Hash): string {
  const state = hash()
  state.update(bytes)
  return state.digestHex()
}

export function bytesSource(bytes: Uint8Array): PikgSource {
  return {
    size: bytes.length,
    read(offset, length) {
      checkRange(offset, length, bytes.length)
      return Promise.resolve(bytes.subarray(offset, offset + length))
    },
  }
}

export function blobSource(blob: Blob): PikgSource {
  return {
    size: blob.size,
    async read(offset, length) {
      checkRange(offset, length, blob.size)
      return new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer())
    },
  }
}

const BLOCK = 64 * 1024
const SMALL_READ = 4096
const CACHED_BLOCKS = 8

/** Small reads (local headers, small entries) served from a few cached blocks: a package of many small entries is
 * read in a few large reads instead of one per entry. */
export function cachedSource(source: PikgSource): PikgSource {
  const blocks = new Map<number, Uint8Array>()
  const block = async (index: number): Promise<Uint8Array> => {
    const cached = blocks.get(index)
    if (cached) {
      blocks.delete(index)
      blocks.set(index, cached)
      return cached
    }
    const start = index * BLOCK
    const bytes = await source.read(start, Math.min(BLOCK, source.size - start))
    blocks.set(index, bytes)
    if (blocks.size > CACHED_BLOCKS) blocks.delete(blocks.keys().next().value as number)
    return bytes
  }
  return {
    size: source.size,
    async read(offset, length) {
      checkRange(offset, length, source.size)
      if (length > SMALL_READ) return await source.read(offset, length)
      const first = Math.floor(offset / BLOCK)
      const last = Math.floor((offset + length - 1) / BLOCK)
      if (length === 0) return new Uint8Array()
      if (first === last) {
        const bytes = await block(first)
        return bytes.subarray(offset - first * BLOCK, offset - first * BLOCK + length)
      }
      const output = new Uint8Array(length)
      let filled = 0
      for (let index = first; index <= last; index++) {
        const bytes = await block(index)
        const from = Math.max(offset, index * BLOCK) - index * BLOCK
        const to = Math.min(offset + length, (index + 1) * BLOCK) - index * BLOCK
        output.set(bytes.subarray(from, to), filled)
        filled += to - from
      }
      return output
    },
    close: source.close ? () => source.close!() : undefined,
  }
}

/** The bytes `[offset, offset + length)` of a source as a stream. */
export function sourceStream(source: PikgSource, offset: number, length: number, label: string): ReadableStream<Uint8Array> {
  let position = offset
  const end = offset + length
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (position >= end) {
        controller.close()
        return
      }
      const take = Math.min(256 * 1024, end - position)
      let bytes: Uint8Array
      try {
        bytes = await source.read(position, take)
      } catch (error) {
        controller.error(error)
        return
      }
      if (bytes.length !== take) {
        controller.error(invalid('container', `truncated entry: ${label}`))
        return
      }
      position += take
      controller.enqueue(bytes)
    },
  })
}

/** Iterate a stream without relying on `ReadableStream` being async iterable (Safari). */
export async function* streamChunks(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader()
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return
      if (value) yield value
    }
  } finally {
    reader.releaseLock()
  }
}

export async function sourceDigest(source: PikgSource, hash: PikgHashFactory = sha256Hash): Promise<string> {
  const state = hash()
  for await (const chunk of streamChunks(sourceStream(source, 0, source.size, 'package'))) state.update(chunk)
  return state.digestHex()
}

interface DecompressionStreamConstructor {
  new (format: string): { readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array> }
}

export function decompress(stream: ReadableStream<Uint8Array>, format: 'gzip' | 'deflate-raw'): ReadableStream<Uint8Array> {
  const Decompression = (globalThis as { DecompressionStream?: DecompressionStreamConstructor }).DecompressionStream
  if (!Decompression) throw invalid('compression', 'this runtime has no DecompressionStream')
  return stream.pipeThrough(new Decompression(format))
}

function checkRange(offset: number, length: number, size: number): void {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > size) {
    throw invalid('container', 'ZIP file is truncated')
  }
}
