/** Random-access bytes of a package: a host file, a `Blob`, or bytes in memory. */
export interface PikgSource {
    readonly size: number;
    read(offset: number, length: number): Promise<Uint8Array>;
    close?(): Promise<void>;
}
export interface PikgHash {
    update(bytes: Uint8Array): void;
    digestHex(): string;
}
/** Where SHA-256 comes from: a host can give a native one (the CLI does); the default runs everywhere. */
export type PikgHashFactory = () => PikgHash;
export declare const sha256Hash: PikgHashFactory;
export declare function sha256Hex(bytes: Uint8Array, hash?: PikgHashFactory): string;
export declare function bytesSource(bytes: Uint8Array): PikgSource;
export declare function blobSource(blob: Blob): PikgSource;
/** Small reads (local headers, small entries) served from a few cached blocks: a package of many small entries is
 * read in a few large reads instead of one per entry. */
export declare function cachedSource(source: PikgSource): PikgSource;
/** The bytes `[offset, offset + length)` of a source as a stream. */
export declare function sourceStream(source: PikgSource, offset: number, length: number, label: string): ReadableStream<Uint8Array>;
/** Iterate a stream without relying on `ReadableStream` being async iterable (Safari). */
export declare function streamChunks(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array>;
export declare function sourceDigest(source: PikgSource, hash?: PikgHashFactory): Promise<string>;
export declare function decompress(stream: ReadableStream<Uint8Array>, format: 'gzip' | 'deflate-raw'): ReadableStream<Uint8Array>;
//# sourceMappingURL=source.d.ts.map