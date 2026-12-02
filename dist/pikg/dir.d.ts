/** A `dir` sub package (doc/pikg/format.md): a DirObject and every object it reaches, each an entry
 * `objects/<objid>.json` holding the canonical JSON its id is computed from, and every chunk an entry
 * `chunks/<chunk id>` stored as is. A file is one `mix256` chunk up to 32 MiB, a chunk list beyond, nothing when empty
 * (cyfs-ndn `store_bytes`). A DirObject names its children by object id (`SimpleMapItem::ObjId`), so its JSON is the
 * one `DirObject::gen_obj_id` hashes; `meta` is not used. */
export declare const DIR_CHUNK_SIZE: number;
export declare const OBJECTS_PREFIX = "objects/";
export declare const CHUNKS_PREFIX = "chunks/";
/** Depth and expanded entries (files and directories, a shared sub tree counted each time it is reached) of one
 * `dir` sub package. */
export declare const MAX_DIR_DEPTH = 64;
export declare const MAX_DIR_NODES = 100000;
export declare function objectEntryName(id: string): string;
export declare function chunkEntryName(id: string): string;
/** The id of an object as carried in `objects/`: the canonical JSON hash, except a chunk list whose id also carries
 * its total size. */
export declare function namedObjectId(objType: string, value: unknown): string;
export declare function canonicalObjectJson(value: unknown): string;
export declare function mixChunkId(size: number, sha256Hex: string): string;
export interface DirFileInput {
    /** `/`-separated, relative to the sub package root. */
    path: string;
    size: number;
    /** The `mix256` ids of its 32 MiB pieces, in order. */
    chunks: string[];
}
export interface DirClosure {
    root: string;
    totalSize: number;
    /** Object id → the JSON value of `objects/<id>.json`. */
    objects: Map<string, unknown>;
}
/** Build the objects of a directory tree whose files are already cut into chunks. */
export declare function buildDirClosure(rootName: string, files: DirFileInput[], directories?: string[]): DirClosure;
export interface DirWalkFile {
    path: string;
    size: number;
    chunks: string[];
}
export interface DirWalk {
    totalSize: number;
    files: DirWalkFile[];
    directories: string[];
    /** Every object id the closure reaches. */
    objects: Set<string>;
    /** Every chunk id the closure reaches, with its length. */
    chunks: Map<string, number>;
}
/** Check the closure of `root` against the objects of the package: every object present and well formed, sizes and
 * counts adding up, names safe, chunks named by `mix256` ids. Chunk bytes are checked by the reader. */
export declare function walkDirClosure(root: string, objects: Map<string, unknown>): DirWalk;
/** The length a `mix256` chunk id carries. */
export declare function mixChunkLength(id: string): number;
//# sourceMappingURL=dir.d.ts.map