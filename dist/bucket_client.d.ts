import { type BucketKeyWatch, type WatchKeysOptions } from './bucket_key_watch';
import type { kRPCClient } from './krpc_client';
export type { BucketKeyWatch, WatchKeysOptions };
export declare const BUCKET_SERVICE_NAME = "nfs-server";
export declare const BUCKET_DATA_PATH = "/bucket/v1/";
/** Largest single-request PUT; bigger files go through `ndm.startUpload({ bind })`. */
export declare const BUCKET_MAX_PUT_BYTES: number;
export type BucketKind = 'data' | 'object';
export type DataPolicy = 'documents' | 'app_data' | 'collected' | 'ambient' | 'temp' | 'cache';
export type BucketScope = 'user' | 'zone';
export type BucketAction = 'list' | 'read' | 'create' | 'write' | 'delete' | 'manage';
export type Availability = 'local' | 'evicted' | 'remote' | 'fetching';
export type LifecycleRule = {
    rule: 'expire';
    prefix?: string;
    days: number;
} | {
    rule: 'noncurrent_expire';
    days: number;
} | {
    rule: 'expired_delete_marker';
};
/** `install_config.buckets.<name>`. */
export interface BucketDecl {
    kind: BucketKind;
    data_policy: DataPolicy;
    scope?: BucketScope;
    versioning?: boolean;
    quota_mib?: number;
    max_objects?: number;
    default_ttl_days?: number;
    lifecycle?: LifecycleRule[];
}
export interface BucketInfo {
    bucket_id: string;
    kind: BucketKind;
    data_policy: DataPolicy;
    scope: BucketScope;
    appid: string;
    owner: string;
    name: string;
    versioning: boolean;
    quota_bytes?: number;
    max_objects?: number;
    default_ttl_secs?: number;
    lifecycle?: LifecycleRule[];
    unique_bytes: number;
    key_bytes: number;
    key_count: number;
    version_count: number;
    snapshot_only_bytes: number;
    orphaned_at?: number;
    created_at: number;
}
export interface Origin {
    author: string;
    source: string;
    collected_at: number;
    proof?: string;
}
export interface Binding {
    bucket_id: string;
    key: string;
    version: number;
    is_current: boolean;
    is_delete_marker?: boolean;
    obj_id?: string;
    obj_type?: string;
    size: number;
    etag: string;
    etag_md5?: string;
    content_type?: string;
    metadata?: Record<string, string>;
    tags?: Record<string, string>;
    http_headers?: Record<string, string>;
    expires_at?: number;
    origin?: Origin;
    last_access_at?: number;
    created_at: number;
    created_by: string;
}
export interface Conditions {
    if_none_match?: string;
    if_match?: string;
    if_version?: number;
}
export interface PutRequest extends Conditions {
    key: string;
    obj_id: string;
    content_type?: string;
    metadata?: Record<string, string>;
    tags?: Record<string, string>;
    http_headers?: Record<string, string>;
    expires_at?: number;
    origin?: Origin;
}
export interface PutResult {
    version: number;
    etag: string;
    created: boolean;
}
export interface DeleteResult {
    deleted: boolean;
    version?: number;
    delete_marker?: boolean;
}
export interface ListRequest {
    prefix?: string;
    delimiter?: string;
    start_after?: string;
    limit?: number;
}
export interface ListResult {
    items: Binding[];
    common_prefixes: string[];
    next_start_after?: string;
}
export interface CopyRequest extends Conditions {
    src_bucket_id: string;
    src_key: string;
    src_version?: number;
    dst_bucket_id: string;
    dst_key: string;
    metadata_directive?: 'copy' | 'replace';
    content_type?: string;
    metadata?: Record<string, string>;
    tags?: Record<string, string>;
    origin?: Origin;
}
export type BatchOp = ({
    op: 'put';
} & PutRequest) | {
    op: 'delete';
    key: string;
    version?: number;
    if_match?: string;
};
export type BatchResult = ({
    op: 'put';
} & PutResult) | ({
    op: 'delete';
} & DeleteResult);
/** What this Zone's bucket service can do (`bucket.capabilities`). */
export interface BucketCapabilities {
    /** `keyState` and `commit`. */
    strict_commit: boolean;
    /** False: other clients may still write without a checkpoint and so bring a deleted key back. */
    strict_commit_enforced: boolean;
    /** Reminders of changed keys for `watchKeys`; without them it only polls. */
    key_events: boolean;
}
/**
 * What is known about a key. `never`: not written since the bucket was created.
 * `unknown`: not bound now, and the record does not reach back to the bucket's creation.
 */
export type KeyStateKind = 'never' | 'live' | 'deleted' | 'unknown';
export interface KeyState {
    state: KeyStateKind;
    /** The bucket instance; it changes when the bucket is recreated or restored. Stop merging automatically then. */
    epoch: string;
    /** Opaque: shows a `commit` what the caller saw. Not a credential. */
    checkpoint: string;
    /** The current binding of a `live` key. */
    binding?: Binding;
}
/**
 * One key of a strict commit. Each intent fits one state: `create_first` never,
 * `replace` and `delete` live, `restore` deleted (after the user agreed),
 * `initialize` unknown (after the user agreed).
 */
export type CommitOp = ({
    intent: 'create_first' | 'replace' | 'restore' | 'initialize';
    checkpoint: string;
} & Omit<PutRequest, keyof Conditions>) | {
    intent: 'delete';
    checkpoint: string;
    key: string;
};
export interface CommitResult {
    epoch: string;
    /** In the order of the operations, with the checkpoint after the commit. */
    results: (BatchResult & {
        key: string;
        checkpoint: string;
    })[];
}
export interface Grantee {
    kind: 'app' | 'user' | 'group' | 'zone_users' | 'agent';
    id?: string;
}
export interface GrantRequest {
    grantee: Grantee;
    prefix?: string;
    actions: BucketAction[];
    expires_at?: number;
}
export interface Grant extends GrantRequest {
    grant_id: string;
    bucket_id: string;
    granted_by: string;
    created_at: number;
}
export interface TokenRequest {
    key?: string;
    prefix?: string;
    actions: BucketAction[];
    expires_at: number;
    max_uses?: number;
    bind_user_id?: string;
    bind_app_id?: string;
}
export interface IssuedToken {
    token_id: string;
    token: string;
    path: string;
    expires_at: number;
}
export interface AccessCheck {
    allowed: boolean;
    via?: {
        kind: 'identity';
    } | {
        kind: 'grant';
        id: string;
    } | {
        kind: 'token';
        id: string;
    };
}
export interface QuotaUpdate {
    max_bytes?: number;
    soft_bytes?: number;
    max_objects?: number;
    max_object_bytes?: number;
    warn_percent?: number[];
}
export interface SnapshotInfo {
    snapshot_id: string;
    bucket_id: string;
    label?: string;
    root_obj_id: string;
    manifest_obj_id: string;
    tree_obj_id: string;
    key_count: number;
    unique_bytes: number;
    snapshot_only_bytes: number;
    created_at: number;
    created_by: string;
}
export type Reference = {
    key: string;
    version?: number;
} | {
    obj_id: string;
};
/** What `bucket.release_app` did with one bucket of an uninstalled app instance. */
export interface ReleasedBucket {
    bucket_id: string;
    data_policy: DataPolicy;
    unique_bytes: number;
    action: 'deleted' | 'orphaned';
}
export interface AppRelease {
    appid: string;
    owner: string;
    buckets: ReleasedBucket[];
}
/** An S3 access key of the S3 compatible face (`https://<zone>/s3` or `https://s3.<zone>`), bound to (user, app). */
export interface S3Key {
    access_key_id: string;
    /** Only in the result of `createS3Key`. */
    secret?: string;
    user_id: string;
    appid: string;
    scope?: {
        buckets?: string[];
        prefix?: string;
        actions?: BucketAction[];
    };
    expires_at?: number;
    revoked_at?: number;
    created_at: number;
}
export interface BucketPutOptions extends Conditions {
    contentType?: string;
    metadata?: Record<string, string>;
    tags?: Record<string, string>;
    /** Deletion time (ms since epoch); HTTP `Expires` stays a caching header. */
    expiresAt?: number;
    origin?: Origin;
}
export interface BucketClientOptions {
    /** Origin + path prefix of the data plane, e.g. `https://zone.example` or `''` for same origin. */
    dataPlaneBase: string;
    sessionTokenProvider?: () => Promise<string | null>;
    fetcher?: typeof fetch;
}
/** A named object a page built itself, e.g. from `ndn.buildNamedObjectByJson('jobj', …)`. */
export interface NamedObjectBody {
    obj_id: string;
    /** The canonical JSON the id hashes. */
    obj_data: string;
}
export type NamedObjectPutOptions = Omit<PutRequest, 'key' | 'obj_id'>;
/**
 * Which step of `putNamedObject` failed. `register`: nothing was bound. `bind`:
 * the object is registered (held by this user and app for a day) and the key
 * was not changed, or, for `transport`, the outcome is unknown.
 */
export type NamedObjectStage = 'register' | 'bind';
export declare class BucketError extends Error {
    readonly code: string;
    readonly status?: number | undefined;
    readonly data?: unknown;
    readonly stage?: NamedObjectStage | undefined;
    constructor(code: string, message: string, status?: number | undefined, data?: unknown, stage?: NamedObjectStage | undefined);
}
/** Derives the data-plane base from a service kRPC URL (`…/kapi/nfs-server`). */
export declare function bucketDataPlaneBase(serviceUrl: string): string;
export declare const ZONE_BUCKET_OWNER = "_";
/** `user/<appid>/<owner>/<name>`: a per-user bucket an app or service declared. */
export declare function userBucketId(appid: string, owner: string, name: string): string;
/** `zone/<appid>/_/<name>`: a bucket owned by a service, not by a user. */
export declare function zoneBucketId(appid: string, name: string): string;
export interface ParsedBucketId {
    scope: BucketScope;
    appid: string;
    owner: string;
    name: string;
}
/** Splits `<scope>/<appid>/<owner>/<name>[/<key>]`; `null` when it is not one. */
export declare function parseBucketPath(path: string): {
    bucketId: string;
    parts: ParsedBucketId;
    key: string;
} | null;
export declare const BUCKET_OBJ_URL_PREFIX = "obj://bucket/";
/** `obj://bucket/<bucket_id>/<key>`: how Agents, CLIs and stored references name a binding. */
export declare function bucketObjUrl(bucketId: string, key: string): string;
export declare function parseBucketObjUrl(url: string): {
    bucketId: string;
    key: string;
} | null;
export declare function bucketObjectPath(bucketId: string, key: string): string;
/** kRPC client of the bucket service plus the `/bucket/v1` data plane. */
export declare class BucketClient {
    private rpcClient;
    private options;
    constructor(rpcClient: kRPCClient, options?: BucketClientOptions);
    call<T>(method: string, params: Record<string, unknown>): Promise<T>;
    list(filter?: {
        scope?: BucketScope;
        appid?: string;
    }): Promise<BucketInfo[]>;
    stat(bucketId: string): Promise<BucketInfo & {
        issues: unknown[];
    }>;
    /** Unbinds everything and drops the bucket; a documents / collected bucket takes the user's sudo session token. */
    deleteBucket(bucketId: string, options?: {
        sessionToken?: string | null;
    }): Promise<{
        deleted: boolean;
    }>;
    /**
     * Disposes of an uninstalled app instance's buckets by data policy (control-panel or a Zone admin):
     * documents / collected (and app_data with `keepAppData`) become orphans, the rest are deleted.
     */
    releaseApp(appid: string, owner: string, options?: {
        keepAppData?: boolean;
    }): Promise<AppRelease>;
    put(bucketId: string, req: PutRequest): Promise<PutResult>;
    get(bucketId: string, key: string, version?: number): Promise<Binding>;
    /**
     * Asks the Zone to download a file that is already anonymously readable at another
     * Zone's `https://<zone>/ndn/<root_obj_id>` and re-serve it on `/ndn/`. Accepted now,
     * readable once a real download verified it.
     */
    cachePublic(rootObjId: string, source: string): Promise<{
        accepted: boolean;
    }>;
    /** Starts pulling ambient content that is not here; `bucket.head` shows `fetching` meanwhile. */
    prefetch(bucketId: string, prefix?: string): Promise<{
        triggered: number;
    }>;
    head(bucketId: string, key: string, version?: number): Promise<{
        binding: Binding;
        availability: Availability;
    }>;
    delete(bucketId: string, key: string, options?: {
        version?: number;
        ifMatch?: string;
    }): Promise<DeleteResult>;
    listObjects(bucketId: string, req?: ListRequest): Promise<ListResult>;
    listVersions(bucketId: string, key: string): Promise<Binding[]>;
    copy(req: CopyRequest): Promise<PutResult>;
    batch(bucketId: string, ops: BatchOp[]): Promise<BatchResult[]>;
    private supported?;
    /** Asked once per client. A Zone too old to answer has none of them. */
    capabilities(): Promise<BucketCapabilities>;
    private requireStrictCommit;
    /**
     * What is known about `key`, and the checkpoint a `commit` of it needs. Only in user
     * `documents` / `app_data` / `collected` buckets. `BucketError` `unsupported` on an older Zone.
     */
    keyState(bucketId: string, key: string): Promise<KeyState>;
    /**
     * Writes 1 to 100 distinct keys only if each is still as its checkpoint says; all or
     * nothing. `precondition_failed`: read the states again and decide again. When the answer
     * was lost, `keyState` shows the current state, not whether this request succeeded.
     * On an older Zone this fails with `unsupported`; it never turns into an unconditional write.
     */
    commit(bucketId: string, ops: CommitOp[]): Promise<CommitResult>;
    /**
     * Calls `onCheck` with keys to read again: once following starts, after a reminder, and all of
     * them every `pollIntervalMs`. Reminders carry no content and may be lost, repeated or merged,
     * a change of one's own included, so `onCheck` compares the current binding with what it has.
     * Only exact keys (1 to 100, `*` is a character) of the user's own buckets of this app; without
     * the right to follow them, or on an older Zone, it polls. Calls do not overlap.
     */
    watchKeys(bucketId: string, keys: string[], onCheck: (keys: string[]) => void | Promise<void>, options?: WatchKeysOptions): BucketKeyWatch;
    setMetadata(bucketId: string, key: string, update: {
        content_type?: string;
        metadata?: Record<string, string>;
        tags?: Record<string, string>;
    }): Promise<Binding>;
    grant(bucketId: string, req: GrantRequest): Promise<Grant>;
    revoke(grantId: string): Promise<{
        revoked: boolean;
    }>;
    listGrants(bucketId: string): Promise<Grant[]>;
    createAccessToken(bucketId: string, req: TokenRequest): Promise<IssuedToken>;
    revokeAccessToken(tokenId: string): Promise<{
        revoked: boolean;
    }>;
    listAccessTokens(bucketId: string): Promise<Record<string, unknown>[]>;
    checkAccess(bucketId: string, action: BucketAction, target?: {
        key?: string;
        prefix?: string;
    }): Promise<AccessCheck>;
    getQuota(bucketId: string): Promise<Record<string, unknown>>;
    setQuota(bucketId: string, update: QuotaUpdate): Promise<Record<string, unknown>>;
    getPoolQuota(kind: 'user' | 'app', id: string): Promise<Record<string, unknown>>;
    usageReport(kind: 'user' | 'app' | 'zone', id?: string, days?: number): Promise<Record<string, unknown>>;
    getLifecycle(bucketId: string): Promise<LifecycleRule[]>;
    setLifecycle(bucketId: string, rules: LifecycleRule[]): Promise<LifecycleRule[]>;
    snapshot(bucketId: string, options?: {
        label?: string;
        includeNoncurrent?: boolean;
    }): Promise<SnapshotInfo>;
    listSnapshots(bucketId: string): Promise<SnapshotInfo[]>;
    deleteSnapshot(bucketId: string, snapshotId: string): Promise<{
        deleted: boolean;
    }>;
    restoreFromSnapshot(bucketId: string, rootObjId: string): Promise<{
        restored: number;
        missing: unknown[];
    }>;
    exportSnapshot(bucketId: string, snapshotId: string, target: string): Promise<{
        target: string;
    }>;
    verifyReferences(bucketId: string, refs: Reference[]): Promise<Reference[]>;
    /** Issues an S3 access key for the signed-in user and `appid` (the user's own session only). */
    createS3Key(appid: string, options?: {
        scope?: S3Key['scope'];
        expiresAt?: number;
    }): Promise<S3Key>;
    listS3Keys(): Promise<S3Key[]>;
    revokeS3Key(accessKeyId: string): Promise<{
        revoked: boolean;
    }>;
    /** URL of a key on the data plane; same-origin browser pages read it with the SSO cookie. */
    objectUrl(bucketId: string, key: string, options?: {
        version?: number;
        token?: string;
    }): string;
    private authHeaders;
    /** `PUT /bucket/v1/...`: stores up to 32 MiB and binds it; success means it is retained. */
    putBytes(bucketId: string, key: string, body: Blob | ArrayBuffer | Uint8Array | string, options?: BucketPutOptions): Promise<PutResult & {
        obj_id: string;
    }>;
    /**
     * Registers an object the page built and binds it under `key` in an `object` bucket.
     * Both steps are safe to repeat with the same arguments:
     * 1. `POST /ndm/v1/store/put_object`: the body must hash to `obj_id`, every object it
     *    references must be uploaded or registered by this session, and the request is at
     *    most 1 MiB. The object is then held by this user and app for a day; unbound, it
     *    may be reclaimed after that (repeating the registration renews it).
     * 2. `bucket.put`, the same checks as `put`: write access, holding, bucket kind, size,
     *    quota, and the conditions guarding the key.
     * A failure is a `BucketError` whose `stage` names the step. After a `bind` failure
     * with code `transport` the outcome is unknown: `get(bucketId, key)` shows whether the
     * current binding has this `obj_id`.
     */
    putNamedObject(bucketId: string, key: string, object: NamedObjectBody, options?: NamedObjectPutOptions): Promise<PutResult & {
        obj_id: string;
    }>;
    /** Reads a key's content (a `Response` to stream or `.blob()`). */
    fetchObject(bucketId: string, key: string, options?: {
        version?: number;
        token?: string;
        range?: string;
    }): Promise<Response>;
    private json;
}
//# sourceMappingURL=bucket_client.d.ts.map