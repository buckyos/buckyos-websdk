/** Hands every JSON line of `body` to `onFrame` until it ends, `controller` aborts or it falls silent. */
export declare function readNdjsonStream<TFrame>(body: ReadableStream<Uint8Array>, controller: AbortController, keepaliveMs: number, onFrame: (frame: TFrame) => void): Promise<void>;
//# sourceMappingURL=ndjson_stream.d.ts.map