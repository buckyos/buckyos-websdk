export interface WatchKeysOptions {
    /** How often every key is checked whatever the reminders say (they may be lost). */
    pollIntervalMs?: number;
}
export interface BucketKeyWatch {
    close(): void;
}
export interface KeyStreamSource {
    supported(): Promise<boolean>;
    open(keepaliveMs: number, signal: AbortSignal): Promise<Response>;
}
export declare class KeyWatcher implements BucketKeyWatch {
    private readonly keys;
    private readonly source;
    private readonly onCheck;
    private readonly pending;
    private readonly pollIntervalMs;
    private readonly pollTimer;
    private controller;
    private wake;
    private checking;
    private closed;
    constructor(keys: string[], source: KeyStreamSource, onCheck: (keys: string[]) => void | Promise<void>, options: WatchKeysOptions);
    close(): void;
    /** One check at a time; what changes meanwhile makes one more. */
    private check;
    private run;
    private follow;
    private pause;
}
//# sourceMappingURL=bucket_key_watch.d.ts.map