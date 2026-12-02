export interface TarFileEntry {
    path: string;
    executable: boolean;
    bytes: Uint8Array;
}
export interface TarListing {
    files: Map<string, {
        size: number;
        executable: boolean;
    }>;
    directories: Set<string>;
    /** The contents of the files `capture` asked for. */
    captured: Map<string, Uint8Array>;
    /** Symbolic and hard links (only when `links` was allowed), by path: their target. */
    links: Map<string, string>;
}
export interface TarListOptions {
    /** Accept symbolic links that resolve inside the tree and hard links to a path of the tree (ext_tools payloads). */
    links?: boolean;
}
/** Every regular file of a small tar.gz, in memory. */
export declare function readTarGz(bytes: Uint8Array, limit: number): Promise<TarFileEntry[]>;
/** List a tar.gz too large to hold: a package's payload is gigabytes, and only its few small files need reading. */
export declare function listTarGzStream(gzip: ReadableStream<Uint8Array>, limit: number, capture: (path: string, size: number) => boolean, options?: TarListOptions): Promise<TarListing>;
//# sourceMappingURL=tar.d.ts.map