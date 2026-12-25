import { type BuckyOSConfig } from './runtime';
import type { RdbUpgradeDeclaration } from './pikg/appdoc';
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
export interface RdbCopy {
    readonly copyId: string;
    readonly name: string;
    readonly partition: 'user_data';
    readonly version: number;
}
export interface RdbCopyDatabase extends RdbDatabase {
    readonly copyId: string;
    readonly readOnly: boolean;
}
export interface RdbDeployment {
    app_instance_id: string;
    task_id: string;
    app_doc_object_id: string;
    spec_generation: number;
    pikg_digest?: string;
}
export interface RdbUpgradeStatus {
    taskId: string;
    mode: 'offline' | 'progressive';
    phase: 'preparing' | 'serving' | 'failed' | 'draining';
    reason: 'install' | 'start' | 'upgrade' | 'resume' | 'rollback' | 'reinstall';
    previousDeployment?: RdbDeployment | null;
    targetDeployment: RdbDeployment;
    activeDeployment?: RdbDeployment | null;
    activeVersion?: string | null;
    targetVersion: string;
    sources: RdbCopy[];
    targets: RdbCopy[];
    reused: string[];
    inheritedTask?: {
        taskId: string;
        steps: RdbUpgradeDeclaration['resources'][number]['steps'];
        progress: unknown;
    } | null;
    progress?: unknown;
    error?: string | null;
    retainedBytes: number;
}
export interface RdbUpgradeContext {
    readonly status: RdbUpgradeStatus;
    openSources(name: string, partition?: 'user_data'): Promise<RdbCopyDatabase[]>;
    openTarget(name: string, partition?: 'user_data', create?: RdbOpenOptions['create']): Promise<RdbCopyDatabase>;
    reportReady(): Promise<void>;
    reportProgress(progress: unknown): Promise<void>;
    releaseSources(copyIds: readonly string[]): Promise<void>;
    fail(error: string): Promise<void>;
    stopWatching(): void;
}
export declare function createRdbUpgrade(sdk: Session): {
    rdbUpgradeStatus: () => Promise<RdbUpgradeStatus | null>;
    prepareRdbUpgrade: (prepare: (ctx: RdbUpgradeContext) => Promise<void>, onDrain?: ((ctx: RdbUpgradeContext) => Promise<void>) | undefined) => Promise<RdbUpgradeContext>;
};
export {};
//# sourceMappingURL=rdb_client.d.ts.map