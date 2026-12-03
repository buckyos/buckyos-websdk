/**
 * PIKG packages (buckyos doc/pikg/format.md): read and check a `.pikg` from bytes, a `Blob` or any random-access
 * source, in browsers, Deno and Node. The `buckyos` CLI builds on the same code.
 */
export { isPikgError, PikgError } from './errors'
export {
  blobSource,
  bytesSource,
  cachedSource,
  type PikgHash,
  type PikgHashFactory,
  type PikgSource,
  sha256Hash,
  sha256Hex,
  sourceDigest,
  sourceStream,
  streamChunks,
} from './source'
export {
  concat,
  crc32,
  type FileDigest,
  MAX_PIKG_DIR_ENTRIES,
  MAX_PIKG_ENTRIES,
  openZipSource,
  readZipEntry,
  updateCrc32,
  validateZipEntryName,
  verifyZipEntry,
  type ZipArchive,
  type ZipEntry,
  zipEntryStream,
} from './zip'
export { listTarGzStream, readTarGz, type TarFileEntry, type TarListing, type TarListOptions } from './tar'
export * from './appdoc'
export * from './ext_tools'
export * from './dir'
export { checkPinnedPackage, type GraphContents, type ValidatedPikg, type ValidatedSubpackage, validateObjectGraph } from './graph'
export * from './model'
export { type PikgSignature, signAppDoc, verifyAppDocJwt } from './signature'
export {
  inspectPikgBlob,
  inspectPikgBytes,
  inspectPikgSource,
  type PikgInspection,
  type PikgInspectOptions,
  PIKG_MEDIA_TYPE,
  type PikgSubpackageView,
  verifyAiwsFiles,
  verifyAiwsTarGz,
} from './reader'
