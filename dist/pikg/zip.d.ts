import { type PikgHashFactory, type PikgSource } from './source';
export declare const MAX_PIKG_ENTRIES = 4096;
/** The entry limit of a package with a `dir` sub package (`objects/` + `chunks/`). */
export declare const MAX_PIKG_DIR_ENTRIES = 100000;
export interface FileDigest {
    size: number;
    sha256: string;
    crc32: number;
}
export interface ZipEntry {
    name: string;
    compressedSize: number;
    size: number;
    crc32: number;
    compression: number;
    flags: number;
    localOffset: number;
    dataOffset: number;
    externalAttributes: number;
    isDirectory: boolean;
}
export interface ZipArchive {
    source: PikgSource;
    size: number;
    entries: ZipEntry[];
    byName: Map<string, ZipEntry>;
}
export declare function crc32(bytes: Uint8Array): number;
export declare function updateCrc32(crc: number, bytes: Uint8Array): number;
export declare function validateZipEntryName(name: string): void;
/** Read and check the central directory and every local header: names, duplicates, encryption, compression, links,
 * file/directory conflicts, bounds and overlaps. Entry bodies are not read. */
export declare function openZipSource(source: PikgSource, maxEntries?: number): Promise<ZipArchive>;
/** The uncompressed bytes of an entry as a stream (not verified: see `readZipEntry` / `verifyZipEntry`). */
export declare function zipEntryStream(archive: ZipArchive, entry: ZipEntry): ReadableStream<Uint8Array>;
export declare function readZipEntry(archive: ZipArchive, entry: ZipEntry, limit: number, hash?: PikgHashFactory): Promise<Uint8Array>;
export declare function verifyZipEntry(archive: ZipArchive, entry: ZipEntry, expectedSha256?: string, hash?: PikgHashFactory): Promise<FileDigest>;
export declare function concat(chunks: Uint8Array[], size?: number): Uint8Array;
//# sourceMappingURL=zip.d.ts.map