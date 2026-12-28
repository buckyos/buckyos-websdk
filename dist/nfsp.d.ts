/**
 * NFSP v0 client for nfs_server (buckyos/src/frame/nfs_server).
 *
 * Speaks the control plane (`POST /nfs/v1/{method}`), the data plane
 * (`GET /nfs/v1/read/{node_id}`), the minimal tus upload area
 * (`PATCH|HEAD /nfs/v1/uploads/{fb}`) and the watch SSE stream
 * (`GET /nfs/v1/watch`).
 *
 * Protocol references:
 * - cyfs-ndn/doc/NamedFileSystem_Protocol_v0.md (NFSP v0)
 * - buckyos/product/bucky_file/nfs_server.md
 * - buckyos/src/frame/nfs_server/README.md (v1 降级契约)
 *
 * Client contract highlights (nfs_server README §4.2):
 * - `revision` is an opaque equality token: only compare, never order.
 * - Write ops require `seq` (exactly-once); the client auto-assigns one per
 *   write and replays with the SAME seq on network retry.
 * - Leases are advisory versus server-local bypass writers: commit may fail
 *   with TARGET_MISMATCH{reason:"bypass_modified"} — surface, don't retry.
 * - watch is lossy: any `resync` event means "re-list what you care about".
 *
 * Uses only fetch/WHATWG streams, so it runs in the browser and in Node ≥ 18.
 */
export declare const NFSP_VERSION = "nfsp/0";
/** `{"type":"live",...}` or `{"type":"object",...}` (NFSP §3.1.2). */
export type LiveRef = {
    type: 'live';
    node_id: string;
    gen?: number;
};
export type ObjectRef = {
    type: 'object';
    obj_id: string;
    inner_path?: string;
};
export type WireRef = LiveRef | ObjectRef;
export declare const liveRef: (nodeId: string, gen?: number) => LiveRef;
/** The `at` locator: ref > uri > path (NFSP §3.4). */
export interface Locator {
    realm?: string;
    path?: string;
    uri?: string;
    ref?: WireRef;
}
/** Sugar: accept a dfs path string, a `xxx://` uri, a WireRef or a Locator. */
export type LocatorLike = string | WireRef | Locator;
/** `<file>/@/archive/<member>`: the path segments that enter an archive. */
export declare const ARCHIVE_SEGMENT = "@";
export declare const ARCHIVE_BRANCH = "archive";
export declare const ARCHIVE_INNER_ROOT = "/archive";
/** `inner_path` of a member (`''` = the archive root). */
export declare const archiveInnerPath: (member: string) => string;
/** A member of an archive object (fixed: the object never changes). */
export declare const archiveObjectRef: (objId: string, member?: string) => ObjectRef;
/** The address of a member of an archive file in the Zone (live: STALE once the file changes). */
export declare const archivePath: (filePath: string, member?: string) => string;
/**
 * The archive extension `name` ends with, the longest of `extensions` (`a.tar.gz` is `tar.gz`, not `gz`);
 * null when none matches or nothing comes before it. Extensions are lower case, without the leading dot.
 */
export declare const archiveExtensionOf: (name: string, extensions: Iterable<string>) => string | null;
/** Archive error codes (nfs_server README). */
export type ArchiveErrorCode = 'PASSWORD_REQUIRED' | 'PASSWORD_INVALID' | 'ARCHIVE_CORRUPT';
export declare const ARCHIVE_ERROR_CODES: readonly ArchiveErrorCode[];
/** `zip`, `tar` (plain or compressed), `7z`, or one compressed file (`compressed`: a one-member archive). */
export type ArchiveFormatName = 'zip' | 'tar' | '7z' | 'compressed';
/** One format in `hello.archive.formats`. */
export interface ArchiveFormat {
    format: ArchiveFormatName;
    /** File extensions it opens, lower case; may hold dots (`tar.gz`). */
    extensions: string[];
    /** Compression methods it decodes (zip, 7z). */
    methods?: string[];
    /** 7z filters it decodes. */
    filters?: string[];
    encryption?: string[];
    /** Stream compressions around a tar or a single file (`none`, `gzip`, `xz`, `bzip2`, `zstd`). */
    compression?: string[];
}
/** `hello.archive`: what archives this server opens. Clients enter an archive only when it lists the format. */
export interface ArchiveCapability {
    available: boolean;
    formats: ArchiveFormat[];
    limits?: {
        max_central_directory_bytes: number;
        max_entries: number;
        max_materialize_bytes: number;
        max_decoder_memory?: number;
    };
}
/** `attrs.archive` of an archive root (stat, and the container of its listing). */
export interface ArchiveSummary {
    format: ArchiveFormatName;
    /** Stream compression of a tar or a single file. */
    compression?: string;
    /** 7z: some block holds several files (first reads of them decode the block once). */
    solid?: boolean;
    /** 7z: names are encrypted too; listing needs the password (`PASSWORD_REQUIRED`). */
    header_encrypted?: boolean;
    entries: number;
    /** Members that cannot be addressed (unsafe or clashing names, links); not listed. */
    hidden_entries: number;
    encrypted_entries: number;
    /** How names were decoded (`format`: the format fixes it, as 7z's UTF-16 names). */
    name_encoding: {
        encoding: string;
        by: 'flag' | 'utf8' | 'detected' | 'preference' | 'fallback' | 'format';
    };
}
export declare const toLocator: (at: LocatorLike) => Locator;
export type WantGroup = 'base' | 'ident' | 'access' | 'meta';
export type NodeKind = 'dir' | 'file' | 'symlink' | 'view' | 'collection' | 'group';
/**
 * The caller's effective permission on a node. `traverse` = only the way to
 * something shared deeper down: listable, but only those children are shown.
 */
export type AccessLevel = 'none' | 'traverse' | 'read' | 'write' | 'manage';
/** `user:<user_id>`, `zone_users` (any signed-in user) or `public` (anyone, read only). */
export type AclPrincipal = `user:${string}` | 'zone_users' | 'public';
export interface AclEntry {
    principal: AclPrincipal;
    level: Exclude<AccessLevel, 'none' | 'traverse'>;
}
/** `get_acl` result; the entry lists only appear for callers who may manage. */
export interface AclInfo {
    path: string;
    access_level: AccessLevel;
    can_manage: boolean;
    revision: string;
    inherit?: boolean;
    entries?: AclEntry[];
    /** Grants arriving from ancestors, with the directory they come from. */
    inherited?: (AclEntry & {
        from: string;
    })[];
    /** Built-in rules (zone owner, home owner) that no record can remove. */
    builtin?: (AclEntry & {
        reason: 'zone_owner' | 'home_owner';
    })[];
    updated_by?: string;
    updated_at?: number;
}
export interface AclRecordInfo {
    path: string;
    inherit: boolean;
    entries: AclEntry[];
    home_owner: string | null;
    updated_by: string;
    updated_at: number;
    revision: string;
    /** The path no longer exists (removed outside the protocol). */
    missing: boolean;
}
export interface Capabilities {
    list: boolean;
    read: boolean;
    accepts_content: boolean;
    accepts_references: boolean;
    remove_semantics: 'destroy' | 'unlink' | 'none';
    ordered: boolean;
}
/** resolve/stat result (fields beyond `base` appear per the `want` mask). */
export interface NodeInfo {
    kind: NodeKind;
    state: string;
    ref: WireRef;
    copy_ref?: WireRef | null;
    capabilities: Capabilities;
    access_level?: AccessLevel;
    revision?: string;
    locations?: unknown[];
    name?: string;
    size?: number;
    mtime?: number;
    ctime?: number;
    flags?: string[];
    node_id?: string;
    gen?: number;
    etag?: string;
    obj_id?: string;
    access_urls?: {
        kind: string;
        url: string;
    }[];
    meta_summary?: Record<string, number>;
    /** Set on archive roots and members (read-only, `remove_semantics: none`). */
    archive_member?: boolean;
    canonical_path?: string;
    attrs?: {
        archive?: ArchiveSummary;
        compressed_size?: number;
        encrypted?: boolean;
        method?: string;
    } & Record<string, unknown>;
    view_id?: string;
    collection_id?: string;
    title?: string;
    origin?: string;
    stale?: boolean;
}
export type EntryBinding = 'native' | 'reference' | 'member' | 'derived' | 'projection';
/** Compact target of a listing entry (not a full NodeInfo). */
export interface EntryTarget {
    ref: WireRef;
    copy_ref?: WireRef | null;
    kind: NodeKind;
    /** Attribute groups per the `want` mask: base → size/mtime/flags, ident → etag/obj_id, access → access_urls. */
    attrs?: {
        size?: number;
        mtime?: number;
        flags?: string[];
        etag?: string;
        obj_id?: string;
        access_urls?: {
            kind: string;
            url: string;
        }[];
    } & Record<string, unknown>;
    /** `stale` when a referenced target no longer resolves, `denied` when the caller may not see it. */
    target_state?: string;
    access_level?: AccessLevel;
}
export interface Entry {
    name: string;
    binding: EntryBinding;
    entry_ref?: string;
    target: EntryTarget;
    canonical_path?: string;
    context?: {
        count?: number;
        provenance?: Record<string, unknown>;
    } & Record<string, unknown>;
}
export interface Listing {
    container: NodeInfo;
    entries: Entry[];
    truncated?: boolean;
    next_cursor?: string;
    revision_changed?: boolean;
    watch_token?: string;
    /** Same-name virtual bindings shadowed by native entries (`native_shadow`). */
    conflicts?: {
        name: string;
        reason: string;
        entry_ref?: string;
        target?: EntryTarget;
    }[];
}
export interface ListOptions {
    cursor?: string;
    limit?: number;
    order?: 'name' | 'mtime' | 'size' | 'manual';
    filter?: {
        kind?: NodeKind[];
        name_glob?: string;
    };
}
export interface HelloResult {
    version: string;
    session: string;
    features: string[];
    limits: {
        max_batch: number;
        max_list: number;
        replay_window: number;
        attr_ttl_ms: number;
    };
    realms: {
        id: string;
        writable: boolean;
        label?: string;
    }[];
    /** Who this session acts as (`admin` = the zone owner or a trusted service). */
    identity?: {
        user_id: string | null;
        role: 'admin' | 'user' | 'delegated' | 'anonymous';
    };
    /** The Preview Pipeline's converter, also when `repr` is not advertised. */
    repr?: ReprCapability;
    archive?: ArchiveCapability;
}
/** What the node converts with: ffmpeg / ffprobe found on it, or why not. */
export type ReprCapability = {
    available: true;
    ffmpeg: {
        path: string;
        version: string;
    };
    ffprobe: {
        path: string;
        version: string;
    };
    tonemap: boolean;
    h264_encoder: boolean;
    heif: boolean;
    profiles: string[];
    /** The long edges `thumbnail` comes in; present when the node accepts `ReprArgs.max_edge`. */
    thumbnail_edges?: number[];
} | {
    available: false;
    missing?: string[];
    detail?: string;
};
/** Content that is not an NFSP path / ref (those go in `at`). */
export type ReprSource = {
    bucket: {
        bucket_id: string;
        key: string;
        version?: number;
        access_token?: string;
    };
} | {
    obj_id: string;
};
/** Runtime capability hints; `video_codecs.hevc` lets the node remux instead of transcoding. */
export interface ReprRuntime {
    accept?: string[];
    image?: string[];
    video?: string[];
    audio?: string[];
    video_codecs?: {
        h264: boolean;
        hevc: boolean;
    };
    heic?: boolean;
    pdf_inline?: boolean;
}
export interface ReprArgs {
    /**
     * `preview`: for a viewer. `thumbnail`: a still (JPEG) for lists, cards and bubbles, `max_edge` choosing its size.
     * `inline`: a small MP4 (≤720p, ≤30 fps, ~1.5 Mbps) that plays in a feed, a canvas or a bubble; for a video or an
     * animated GIF (profile `inline-video`).
     */
    purpose?: 'preview' | 'thumbnail' | 'inline';
    /**
     * `thumbnail` only, and only to a node whose `hello.repr.thumbnail_edges` lists sizes: the smallest of them not
     * below this long edge (the largest above it); 640 when left out.
     */
    max_edge?: number;
    source?: ReprSource;
    runtime?: ReprRuntime;
    /** Explicit Retry: a new attempt only if `expected_attempt_id` is still the current one. */
    retry?: boolean;
    expected_attempt_id?: string;
}
export interface ReprResult {
    media_type: string;
    /** `document`: a PDF; `sheet`: an xlsx workbook; `html`: a self-contained HTML page. */
    result_type: 'image' | 'video' | 'audio' | 'document' | 'sheet' | 'html';
    /** Bucket data-plane URL with a short-lived read token (Range supported). */
    read_url: string;
    result_obj_id: string;
    source_version: string;
    width?: number;
    height?: number;
    duration?: number;
    fidelity?: string;
    size: number;
    plan: string;
}
/** `unsupported` is a planning result (`reason` + `detail`), `failed` an execution failure. */
export type ReprRecord = {
    state: 'unsupported';
    reason: 'no-pipeline' | 'no-renderer' | 'not-content';
    detail?: string;
} | {
    work_key: string;
    state: 'processing';
    attempt_id: string;
    retry_after_ms?: number;
    progress?: {
        completed: number;
        total?: number;
        message?: string;
    };
} | {
    work_key: string;
    state: 'completed';
    attempt_id: string;
    result: ReprResult;
} | {
    work_key: string;
    state: 'failed';
    attempt_id: string;
    error: {
        code: string;
        message: string;
        retryable: boolean;
        retry_after?: number;
    };
};
export type BatchOp = {
    m: 'walk';
    args: {
        name?: string;
        names?: string[];
        entry_ref?: string;
    };
} | {
    m: 'stat' | 'resolve';
    args?: {
        name?: string;
    };
    want?: WantGroup[];
} | {
    m: 'list';
    args?: ListOptions;
    want?: WantGroup[];
};
export interface BatchResult {
    completed: number;
    results: ({
        ok: true;
        result: unknown;
    } | {
        ok: false;
        error: NfspErrorBody;
    })[];
}
export interface OpenWriteResult {
    fb_handle: string;
    upload_url: string;
    lease: {
        lease_id: string;
        seq: number;
        ttl_ms: number;
    };
    target: {
        path: string;
        exists: boolean;
    };
}
export interface CommitResult {
    ref: WireRef;
    entry_ref: string;
    revision: string;
    obj: {
        sha256: string;
        size: number;
    };
}
export interface CommitObjectResult {
    ref: WireRef;
    entry_ref: string;
    revision: string;
    obj_id: string;
    kind: 'file' | 'dir';
    obj: {
        size: number;
        sha256?: string;
    };
    /** The name the entry was written under. */
    name?: string;
    /** Names the server changed so that every host can store them, as paths from the parent (buckyos doc/path_usage.md "文件名规则"). */
    renamed?: {
        from: string;
        to: string;
    }[];
}
export interface MetaRecord {
    ns: string;
    key: string;
    value: unknown;
    source?: unknown;
    confidence?: number;
    anchor?: string;
    visibility?: string;
}
/** A rating: 0–5. Not rated is `null` (a sum may count it as 3; show it as not rated). */
export type RatingValue = 0 | 1 | 2 | 3 | 4 | 5;
/** The ratings of one file's content (nfs_server `rating.get`). */
export interface RatingItem {
    /** The content ID they hang on: a cyfile's `content` (`mix256:…` up to 32 MiB), `obj:sha256:<hash>` for a larger local file. */
    anchor: string;
    /** Every rater's rating: a user id for a Zone account, a DID for anyone else. */
    ratings: Record<string, RatingValue>;
    /** The caller's own, or null. */
    mine: RatingValue | null;
}
/** What `rating.set` names: a cyfile (or chunk) object id, or a path / ref the caller can read. */
export type RatingTarget = {
    obj: string;
} | LocatorLike;
/** One `rating.get` answer, in request order (`objs` first, then `ats`), echoing what it answers. */
export type RatingGetItem = {
    obj?: string;
    at?: Locator;
} & (RatingItem | {
    error: NfspErrorBody;
});
export interface SearchHit {
    copy_ref?: WireRef | null;
    match_source: string;
    canonical_path: string;
    explain?: Record<string, unknown>;
    [k: string]: unknown;
}
export interface SearchResult {
    hits: SearchHit[];
    partial: boolean;
    sources: {
        mode: string;
        state: string;
        took_ms?: number;
        reason?: string;
    }[];
    next_cursor?: string;
}
/** `grant` in `hello.features`: folders can be opened to Apps. */
export declare const APP_GRANT_FEATURE = "grant.app";
/** A folder an App may read as itself, also while the user is away. */
export interface AppGrant {
    cap_id: string;
    /** `cyfs:///<root>/<path>` */
    subtree: string;
    /** `<app id>@<user>` */
    app_instance: string;
    issuer: string;
    /** `list` (names, sizes, times), `read` (contents and previews). */
    ops: ('list' | 'read')[];
    /** Unix seconds. */
    created_at: number;
    expires_at: number;
}
export type ShareAccess = 'holder' | 'password';
/** `handed_off` is all an App learns about a share it gave to another App. */
export type ShareStatus = 'active' | 'stopping' | 'stopped' | 'expired' | 'failed' | 'handed_off';
export type ShareKind = 'link' | 'app_delivery';
export type ShareTargetApp = 'messagehub' | 'homestation';
/** `images`: several pictures shared together. */
export type ShareContentKind = 'image' | 'images' | 'video' | 'audio' | 'file' | 'folder';
export type ShareDeliveryState = 'handed_off' | 'confirmed' | 'canceled' | 'failed' | 'unknown';
export type ShareOperationState = 'preparing' | 'running' | 'completed' | 'failed' | 'canceled';
/**
 * One version of a key in a bucket of the user, or an object brought into this Zone; both are standard Files or Dirs.
 * `obj_ids`: 1 to 9 pictures as one share, in their order. An error about one of them says which (`index`, from 0).
 */
export type ShareObjectSource = {
    bucket_id: string;
    key: string;
    version: number;
} | {
    obj_id: string;
} | {
    obj_ids: string[];
};
export type ShareSource = LocatorLike | ShareObjectSource;
export interface ShareStatsTotals {
    views: number;
    downloads: number;
    bytes: number;
    visitors: number;
    last_access_at?: number | null;
}
export interface ShareInfo {
    share_id: string;
    kind: ShareKind;
    title: string;
    status: ShareStatus;
    status_reason?: string | null;
    hidden: boolean;
    revision: number;
    created_at: number;
    updated_at: number;
    stopped_at?: number | null;
    owner_user_id: string;
    created_by_app?: string | null;
    related_share_id?: string | null;
    obj_id: string;
    obj_type?: string;
    name?: string;
    mime?: string | null;
    total_size?: number;
    item_count?: number;
    content_kind?: ShareContentKind;
    excluded?: {
        path: string;
        reason: string;
    }[];
    prepared_at?: number;
    /** `cyfs:///<path>`, or `object:<object id>` when an object was shared. */
    source_path: string;
    retained: boolean;
    /** Link shares. `url` is only returned to the owner. */
    access?: ShareAccess;
    has_password?: boolean;
    allow_download?: boolean;
    expires_at?: number | null;
    url?: string | null;
    /** App deliveries. */
    target_app?: ShareTargetApp;
    delivery_state?: ShareDeliveryState;
    business_ref?: Record<string, unknown> | null;
    handoff_at?: number;
    reported_at?: number | null;
    delivery_error?: string | null;
    stats: ShareStatsTotals;
}
export interface ShareAuditEntry {
    action: string;
    revision_before?: number | null;
    revision_after?: number | null;
    actor_user_id: string;
    actor_app_id?: string | null;
    source: string;
    reason?: string | null;
    outcome: string;
    at: number;
}
export interface ShareDetail extends ShareInfo {
    /** The bucket binding that retains the snapshot (`zone/nfs-server/_/shares`); empty once released. */
    retention: {
        bucket_id: string;
        key: string;
        obj_id: string;
        version: number;
        bound_at: number;
    }[];
    audit: ShareAuditEntry[];
    related?: ShareInfo;
}
export interface ShareCapabilities {
    actions: string[];
    access: ShareAccess[];
    expiry_presets: (number | null)[];
    default_expiry: number;
    /** `max_images`: how many pictures one share takes; missing where they are shared one by one. */
    limits: {
        sync_threshold: number;
        max_total_size: number;
        max_items: number;
        max_images?: number;
    };
    targets: {
        app: ShareTargetApp;
        accepts: string | string[];
        max_item_size: number;
        fallback: 'link';
    }[];
    blocked: {
        action: string;
        reason: string;
    }[];
    share_base_url?: string | null;
    public: {
        dir: string;
        base_url?: string | null;
    };
}
export interface ShareTargetFit {
    app: ShareTargetApp;
    mode: 'attachment' | 'link';
    reason?: 'folder' | 'not_media' | 'too_large' | null;
    kind: ShareContentKind;
}
export interface SharePlan {
    plan_fingerprint: string;
    /** `images`: `name` is the first one's. */
    source: {
        path: string;
        name: string;
        kind: 'file' | 'dir' | 'images';
        mime?: string | null;
    };
    /** `files`: the first files of a folder, by their path in it, or the pictures in their order. */
    estimate: {
        total_size: number;
        item_count: number;
        excluded: {
            path: string;
            reason: string;
        }[];
        files: {
            path: string;
            size: number;
        }[];
    };
    warnings: string[];
    requires_task: boolean;
    existing: ShareInfo[];
    source_public: {
        in_publish_dir: boolean;
        public_acl: boolean;
        public_url?: string | null;
    };
    /** Folders with an index.html may be websites (going live is App Service's job). */
    site: {
        has_index_html: boolean;
    };
    target_fit?: ShareTargetFit;
}
export interface SharePolicyInput {
    access: ShareAccess;
    password?: string;
    /** Unix seconds; `null` = does not expire; omitted = seven days. */
    expires_at?: number | null;
    allow_download?: boolean;
}
/** What the target app takes over. The rest is only there while the handoff is `open`. */
export interface ShareHandoff {
    share_id: string;
    name: string;
    size: number;
    mime?: string | null;
    kind: ShareContentKind;
    mode: 'attachment' | 'link';
    open: boolean;
    delivery_state: ShareDeliveryState;
    /** Milliseconds; without a report by then the outcome stays unknown. */
    deadline?: number | null;
    obj_id?: string;
    /** `kind: 'images'`: the pictures in their order; `obj_id` is a folder of them. */
    images?: {
        obj_id: string;
        name: string;
        mime?: string | null;
        size: number;
    }[];
    title?: string;
    caption?: string | null;
    link_share_id?: string | null;
    url?: string | null;
    /** Carries the share id alone; the target asks for the handoff with it. */
    launch: {
        appId: ShareTargetApp;
        payload: Record<string, unknown>;
    };
}
export interface ShareOperation {
    operation_id: string;
    intent: 'create_link' | 'app_handoff';
    state: ShareOperationState;
    share_id?: string | null;
    task_id?: string | null;
    error?: NfspErrorBody | null;
    progress: {
        done_bytes?: number;
        total_bytes?: number;
    };
    created_at: number;
    updated_at: number;
    source_changed?: boolean;
    obj_id?: string;
    url?: string | null;
    share?: ShareInfo;
    handoff?: ShareHandoff | null;
}
/** On a page of the system: the App (`<app id>@<user>`) whose content is shared for the user. */
export interface ShareForApp {
    sourceApp?: string;
}
export interface ShareListFilter {
    kind?: ShareKind;
    status?: ShareStatus;
    source?: string | Locator | ShareObjectSource;
    objId?: string;
    q?: string;
    includeHidden?: boolean;
    limit?: number;
    cursor?: string;
}
export interface ShareStatsPoint {
    t: number;
    views: number;
    downloads: number;
    bytes: number;
    visitors: number;
}
export interface ShareStatsResult {
    granularity: 'hour' | 'day';
    from: number;
    to: number;
    series: ShareStatsPoint[];
    totals: Omit<ShareStatsTotals, 'last_access_at'>;
    /** `expiring_soon`: active links ending within `expiring_within` seconds. */
    summary: {
        active: number;
        expiring_soon: number;
        expiring_within: number;
    };
    unavailable: string[];
}
export interface PublicEntry {
    rel_path: string;
    entry_kind: 'file' | 'dir' | 'symlink';
    link_target?: string | null;
    link_ok?: boolean | null;
    size?: number | null;
    mtime?: number | null;
    first_seen_at: number;
    last_seen_at: number;
    missing_since?: number | null;
    url?: string | null;
}
export interface PublicListing {
    entries: PublicEntry[];
    last_scan_at: number;
    scan_ok: boolean;
    dir: string;
    base_url?: string | null;
}
export type CollectionPatchOp = {
    add_ref: {
        target_ref: WireRef;
        name?: string;
        position?: number;
        parent_entry_ref?: string;
    };
} | {
    remove_entry: {
        entry_ref: string;
    };
} | {
    move_entries: {
        entry_refs: string[];
        to_index: number;
    };
} | {
    create_group: {
        name: string;
        position?: number;
    };
} | {
    rename_group: {
        entry_ref: string;
        name: string;
    };
};
export interface WatchEvent {
    /** `resync` | `container_changed` | `meta_changed` (extensible). */
    event: string;
    /** Parsed JSON payload of the SSE `data:` line. */
    data: Record<string, unknown>;
    /** SSE `id:` (the server_rev), when present. */
    id?: string;
}
/** Structured NFSP error body (§8 plus implementation extensions). */
export interface NfspErrorBody {
    code: string;
    message: string;
    [k: string]: unknown;
}
export declare class NfspError extends Error {
    readonly code: string;
    readonly httpStatus: number;
    /** Extra structured fields (reason, holder_session, obj_id, expected, ...). */
    readonly details: Record<string, unknown>;
    constructor(body: NfspErrorBody, httpStatus: number);
}
export interface NfspClientOptions {
    sessionToken?: () => Promise<string | null>;
    /** e.g. `http://127.0.0.1:3260` — no trailing slash needed. */
    baseUrl: string;
    /** Override fetch (tests, custom auth wrappers). Defaults to global fetch. */
    fetch?: typeof fetch;
    /** tus PATCH chunk size; server guidance is 4–16 MB. Default 8 MB. */
    uploadChunkSize?: number;
    /** `cap_id` of the folder the user opened to this App: every request reads under it, with the App's own session. */
    grant?: string;
}
interface EnvelopeExtras {
    at?: Locator;
    want?: WantGroup[];
    args?: Record<string, unknown>;
}
export declare class NfspClient {
    private readonly sessionToken?;
    readonly baseUrl: string;
    private readonly fetchFn;
    private readonly chunkSize;
    private readonly grantId?;
    private session;
    private seq;
    private helloResult;
    private clientFeatures;
    /** The one `hello` that replaces an expired session, shared by every request that ran into it. */
    private renewal;
    constructor(opts: NfspClientOptions);
    get sessionId(): string | null;
    /** The Preview Pipeline converter reported by hello (null before hello). */
    get reprCapability(): ReprCapability | null;
    /** Archive formats this server opens (null before hello or when it opens none). */
    get archiveCapability(): ArchiveCapability | null;
    /** Whether files with this name open as archives here (`hello.archive`). */
    opensArchive(name: string): boolean;
    /** Features advertised by the server in hello (empty before hello). */
    get features(): string[];
    get limits(): HelloResult['limits'] | null;
    /**
     * Opens the session every other call needs. It is needed once: the server forgets sessions when
     * it restarts, and the client then opens a new one for the same identity on its own. When the
     * caller is somebody else by then, calls fail with `reason: "session_principal_changed"` until
     * `hello()` is called again; drop what was cached for the previous identity first.
     */
    hello(clientFeatures?: string[]): Promise<HelloResult>;
    private requestHello;
    private adopt;
    bye(): Promise<void>;
    /** Replaces the session `expired` unless another request already did; the identity must not change. */
    private renewSession;
    resolve(at: LocatorLike, want?: WantGroup[]): Promise<NodeInfo>;
    /** stat with an optional child `name` step (server-side walk). */
    stat(at: LocatorLike, opts?: {
        name?: string;
        want?: WantGroup[];
    }): Promise<NodeInfo>;
    list(at: LocatorLike, opts?: ListOptions, want?: WantGroup[]): Promise<Listing>;
    batch(start: LocatorLike, ops: BatchOp[], onError?: 'abort' | 'continue'): Promise<BatchResult>;
    /**
     * Ref form: create one child under `parent` (optional CAS via
     * `expectedRevision`). Path form: pass a dfs path string and no name —
     * behaves like `mkdir -p` (idempotent, no CAS).
     */
    mkdir(parent: LocatorLike, name?: string, opts?: {
        expectedRevision?: string;
    }): Promise<{
        ref: WireRef;
        existed: boolean;
        revision?: string;
    }>;
    move(from: {
        parentRef: WireRef;
        name: string;
    }, to: {
        parentRef: WireRef;
        name: string;
    }, opts?: {
        expectedFromRevision?: string;
        expectedToRevision?: string;
    }): Promise<{
        from_revision: string;
        to_revision: string;
    }>;
    /** Destroys a native entry. Reference entries must use `unlink` instead. */
    delete(parent: LocatorLike, name: string, opts?: {
        recursive?: boolean;
        expectedRevision?: string;
    }): Promise<{
        revision: string;
    }>;
    bindRef(parentRef: WireRef, name: string, targetRef: WireRef, opts?: {
        expectedRevision?: string;
    }): Promise<{
        entry_ref: string;
        revision: string;
    }>;
    /** Removes a reference entry (`be_*`) only; the target is never touched. */
    unlink(entryRef: string, opts?: {
        expectedRevision?: string;
    }): Promise<{
        revision: string;
    }>;
    openWrite(target: {
        parentRef: WireRef;
        name: string;
        size?: number;
    } | {
        ref: WireRef;
    }): Promise<OpenWriteResult>;
    /** Current upload offset (tus HEAD) — resume point after interruption. */
    uploadOffset(fbHandle: string): Promise<number>;
    /** One tus PATCH. Returns the new offset. */
    uploadChunk(fbHandle: string, offset: number, chunk: Uint8Array): Promise<number>;
    /** Uploads a whole buffer in chunks, resuming from the server's offset. */
    uploadContent(fbHandle: string, content: Uint8Array, onProgress?: (sent: number, total: number) => void): Promise<void>;
    abortWrite(leaseId: string): Promise<void>;
    private authHeaders;
    commitFile(parent: LocatorLike, name: string, source: {
        fbHandle: string;
        leaseId?: string;
    } | {
        hash: string;
    }, opts?: {
        overwrite?: boolean;
        expectedRevision?: string;
    }): Promise<CommitResult>;
    commitObject(parent: LocatorLike, name: string, objId: string, opts?: {
        overwrite?: boolean;
        expectedRevision?: string;
        leaseId?: string;
    }): Promise<CommitObjectResult>;
    /** Which of these digests must be uploaded (§ probe / 秒传). */
    probe(digests: {
        hash: string;
        size?: number;
    }[]): Promise<{
        missing: {
            hash: string;
            size?: number;
        }[];
    }>;
    /**
     * Convenience: open_write + chunked tus upload + commit_file.
     * Overwrites an existing file only when `opts.overwrite` is set.
     */
    uploadFile(parentRef: WireRef, name: string, content: Uint8Array, opts?: {
        overwrite?: boolean;
        onProgress?: (sent: number, total: number) => void;
    }): Promise<CommitResult>;
    /**
     * URL for `GET /nfs/v1/read/{node_id}` (usable in <img>, <a download>, …).
     * It carries no token: same-origin requests authenticate with the SSO cookie,
     * anything else only reads public paths.
     */
    readUrl(nodeId: string, opts?: {
        download?: boolean;
        name?: string;
    }): string;
    /** Reads file content; `range` is inclusive byte positions. */
    readFile(nodeId: string, opts?: {
        range?: {
            start: number;
            end?: number;
        };
        ifNoneMatch?: string;
    }): Promise<Response>;
    getMeta(target: LocatorLike, ns?: string[]): Promise<{
        records: MetaRecord[];
    }>;
    /** v1: only `ns: "user"` records are writable. */
    setMeta(target: LocatorLike, records: {
        ns: string;
        key: string;
        value: unknown;
        visibility?: string;
    }[]): Promise<{
        updated: number;
    }>;
    /**
     * Sets (0–5) or clears (`null`) one rating on the target's content. A user sets their own;
     * a service (the Admin session) sets the rating of the `rater` it names.
     */
    ratingSet(target: RatingTarget, value: RatingValue | null, opts?: {
        rater?: string;
    }): Promise<RatingItem & {
        rater: string;
    }>;
    /** All ratings of each object (`objs`) and path (`ats`) the caller can read, with the caller's own. */
    ratingGet(items: {
        objs?: string[];
        ats?: LocatorLike[];
    }): Promise<{
        items: RatingGetItem[];
    }>;
    search(q: string, opts?: {
        limit?: number;
        cursor?: string;
        scope?: LocatorLike;
        modes?: string[];
    }, want?: WantGroup[]): Promise<SearchResult>;
    openView(viewId: string, want?: WantGroup[]): Promise<NodeInfo>;
    createCollection(title: string, collectionId?: string, want?: WantGroup[]): Promise<NodeInfo>;
    openCollection(collectionId: string, want?: WantGroup[]): Promise<NodeInfo>;
    collectionPatch(ref: WireRef, ops: CollectionPatchOp[], opts?: {
        expectedRevision?: string;
    }): Promise<{
        revision: string;
    }>;
    /**
     * Lets one of the user's Apps read a folder as itself, for `ttl` seconds (30 days when omitted).
     * Only the system's own pages may ask; an App opens the system's folder dialog instead.
     */
    grant(subtree: LocatorLike, appInstance: string, opts?: {
        ops?: AppGrant['ops'];
        ttl?: number;
    }): Promise<AppGrant>;
    /** The folders Apps of this user may read right now. */
    listGrants(): Promise<AppGrant[]>;
    revoke(capId: string): Promise<{
        revoked: string;
    }>;
    getAcl(at: LocatorLike): Promise<AclInfo>;
    /** Replaces the node's own record; `inherit: true` with no entries removes it. */
    setAcl(at: LocatorLike, acl: {
        inherit: boolean;
        entries: AclEntry[];
    }, opts?: {
        expectedRevision?: string;
    }): Promise<{
        path: string;
        revision: string;
    }>;
    /** Every ACL record the caller may manage (all of them for the zone owner). */
    listAcls(): Promise<{
        records: AclRecordInfo[];
        zone_owner: string | null;
        is_admin: boolean;
    }>;
    /** Ensures a preview of `at` (or `args.source`); idempotent per work key. */
    repr(at: LocatorLike | null, args?: ReprArgs): Promise<ReprRecord>;
    /** Queries a work this principal ensured; never starts an attempt. */
    getRepr(workKey: string): Promise<ReprRecord>;
    /** Checks a password against an encrypted member (`at` a member or the archive root) and keeps it for this session. */
    archiveUnlock(at: LocatorLike, password: string): Promise<{
        ok: true;
        encrypted: boolean;
    }>;
    /** Forgets this user's passwords for one archive (`at` its root) or for all archives. */
    archiveForget(at: LocatorLike | {
        all: true;
    }): Promise<{
        forgotten: number;
    }>;
    shareCapabilities(): Promise<ShareCapabilities>;
    /** Side-effect free: size, exclusions, existing links, Public state, target fit. */
    sharePlan(source: ShareSource, opts?: {
        intent?: 'create_link' | 'app_handoff';
        target?: ShareTargetApp;
    } & ShareForApp): Promise<SharePlan>;
    /** Snapshots the source and creates a link. Large sources return `state: 'running'`. */
    shareCreate(source: ShareSource, policy: SharePolicyInput, opts?: {
        title?: string;
        idempotencyKey?: string;
        planFingerprint?: string;
        sourceHint?: 'gui' | 'cli' | 'agent';
    } & ShareForApp): Promise<ShareOperation>;
    shareOperation(operationId: string, opts?: {
        cancel?: boolean;
    }): Promise<ShareOperation>;
    /** The handoff a target app was launched with (`handoff.launch` carries its share id). */
    shareHandoff(shareId: string): Promise<ShareHandoff | null>;
    /** Polls a running operation until it settles. */
    waitShareOperation(op: ShareOperation, opts?: {
        intervalMs?: number;
        signal?: AbortSignal;
        onProgress?: (op: ShareOperation) => void;
    }): Promise<ShareOperation>;
    shareGet(shareId: string): Promise<ShareDetail>;
    shareList(filter?: ShareListFilter): Promise<{
        items: ShareInfo[];
        next_cursor?: string | null;
    }>;
    /** `password: null` removes it, `expires_at: null` = no expiry. REVISION_CONFLICT carries `current`. */
    shareUpdate(shareId: string, revision: number, changes: {
        title?: string;
        expires_at?: number | null;
        password?: string | null;
        allow_download?: boolean;
        access?: ShareAccess;
    }, reason?: string): Promise<{
        revision: number;
        share: ShareInfo;
    }>;
    shareStop(shareId: string, revision: number, reason?: string): Promise<{
        status: ShareStatus;
        revision: number;
    }>;
    shareHide(shareId: string, hidden: boolean): Promise<{
        hidden: boolean;
        revision: number;
    }>;
    /** Snapshot for an app target; the result's `handoff.launch` opens the app. `caption` is for the target alone. */
    shareAppHandoff(source: ShareSource, targetApp: ShareTargetApp, opts?: {
        title?: string;
        caption?: string;
        idempotencyKey?: string;
    } & ShareForApp): Promise<ShareOperation>;
    /** What the target app did; older facts (by `observedAt`, ms) are refused. */
    shareAppReport(shareId: string, deliveryState: Exclude<ShareDeliveryState, 'handed_off'>, opts?: {
        businessRef?: Record<string, unknown>;
        error?: string;
        observedAt?: number;
    }): Promise<{
        accepted: boolean;
        delivery_state: string;
    }>;
    sharePublicList(opts?: {
        refresh?: boolean;
    }): Promise<PublicListing>;
    shareStats(opts?: {
        shareId?: string;
        from?: number;
        to?: number;
        granularity?: 'hour' | 'day';
    }): Promise<ShareStatsResult>;
    /** Whether the server offers the watch stream; ask again after every `hello()`. */
    get canWatch(): boolean;
    /**
     * Opens the watch stream. `tokens` filters to specific containers using the
     * `watch_token` returned by list. The stream is lossy by contract: on any
     * `resync` event, re-list watched containers.
     *
     * Throws `UNSUPPORTED`, without asking the server, when it does not offer
     * watch (`canWatch`) or when `tokens` is given but empty: list hands out no
     * token when there is nothing to watch, and an unfiltered stream is not a
     * substitute. Do not retry it; re-check what you care about instead.
     */
    watch(opts?: {
        tokens?: string[];
        signal?: AbortSignal;
    }): AsyncIterableIterator<WatchEvent> & {
        close: () => void;
    };
    /** Read-path call: no seq. Throws NfspError on `ok:false`. */
    call(method: string, extras: EnvelopeExtras): Promise<unknown>;
    /**
     * Runs `request`, and once more in a new session when the server no longer knows this one
     * (it restarted). The server refuses before it executes anything, so the second run is safe.
     */
    private withSession;
    /**
     * Write-path call: assigns the next seq once and reuses it across network
     * retries so the server's replay window guarantees exactly-once.
     *
     * The window is gone when the server restarted between two attempts: whether the first one was
     * carried out is unknown, so the call fails with `reason: "session_expired"` and the caller has
     * to read the state back.
     */
    write(method: string, extras: EnvelopeExtras, retries?: number): Promise<unknown>;
    private envelope;
    private post;
    private httpError;
}
export {};
//# sourceMappingURL=nfsp.d.ts.map