import { type BuckyOSConfig } from './runtime';
export type RdbBackend = 'sqlite' | 'postgres';
export type RdbPartition = 'user_data' | 'cache';
export interface RdbOpenOptions {
    partition?: RdbPartition;
    /** First creation only, when the installed spec has no schema for the selected backend. */
    create?: Partial<Record<RdbBackend, string>>;
}
export type RdbValue = null | string | number | bigint | Uint8Array;
export type RdbRow = Record<string, RdbValue>;
export interface RdbExecuteResult {
    rowsAffected: number;
}
export interface RdbTransaction {
    query(sql: string, params?: readonly RdbValue[]): Promise<RdbRow[]>;
    execute(sql: string, params?: readonly RdbValue[]): Promise<RdbExecuteResult>;
}
export interface RdbDatabase extends RdbTransaction {
    readonly backend: RdbBackend;
    readonly version: number;
    readonly partition: RdbPartition;
    transaction<T>(fn: (tx: RdbTransaction) => T | Promise<T>): Promise<T>;
    close(): Promise<void>;
}
export declare class RdbError extends Error {
    readonly code: string;
    readonly retryable: boolean;
    constructor(code: string, retryable?: boolean);
}
type Session = {
    getBuckyOSConfig(): BuckyOSConfig | null;
    createSessionTokenProvider(): () => Promise<string | null>;
};
export declare function createOpenRdb(sdk: Session): (name: string, options?: RdbOpenOptions) => Promise<RdbDatabase>;
export {};
//# sourceMappingURL=rdb_client.d.ts.map