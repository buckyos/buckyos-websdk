import type { kRPCClient } from './krpc_client';
import type { SceneDataDeclaration } from './aiws_scene';
import type { AiwsPageSpec } from './aiws_ext';
export declare const AIWORKSPACE_SERVICE_NAME = "aiworkspace";
export interface AiwsAnnotationTimes {
    created_seq?: number;
    created_at?: number | null;
    resolution_by?: string;
    resolution_at?: number;
}
export interface AiwsNoteRef {
    entity_id: string;
    selector: {
        kind: 'table_record';
        record_id: string;
    };
}
export interface AiwsNoteOption {
    id: string;
    text: string;
    ref?: AiwsNoteRef;
}
export interface AiwsAnnotationRead extends AiwsAnnotationTimes, Record<string, unknown> {
    entity_id: string;
    content: {
        key_revs: Record<string, number>;
        payload: {
            kind: 'note' | 'highlight';
            body?: string;
            author: string;
            author_name?: string;
            target?: {
                entity_id: string;
                selector?: Record<string, unknown>;
            };
            style?: Record<string, unknown>;
            resolution?: {
                text?: string;
                ref?: AiwsNoteRef;
            };
            poll?: {
                options: AiwsNoteOption[];
                multiple?: boolean;
                closed?: boolean;
            };
            vote?: string[];
            image_ref?: {
                entity_id: string;
            };
            notify_all?: boolean;
            checklist?: {
                id: string;
                text: string;
            }[];
            like?: boolean;
            reaction_order?: number;
            check?: {
                id: string;
                checked: boolean;
            };
        };
    };
}
/** Business results of the AI Workspace service: `{ ok, ... }`, `{ ok: false, error }`, or a three-state commit result. */
export interface AiwsError {
    code: string;
    retryable: boolean;
    detail: string;
    sub_code?: string;
    data?: unknown;
}
export type AiwsResult<T> = (T & {
    ok: true;
}) | {
    ok: false;
    error: AiwsError;
};
export declare class AiwsFailure extends Error {
    readonly code: string;
    readonly subCode?: string;
    readonly data?: unknown;
    constructor(error: AiwsError);
}
/** A reference object (内核架构改进 D10): where, and which version. */
export interface AiwsReference {
    zone?: string;
    workspace_id?: string;
    entity_id: string;
    selector?: Record<string, unknown>;
    mode: 'live' | 'fixed';
    version?: {
        epoch: string;
        seq: number;
    } | {
        content_root: string;
        path?: string;
    };
}
/**
 * The Object URL of a Reference (buckyos doc/key url.md §6): the default
 * `obj://aiworkspace/<ws>/entities/<entity_id>` for a live reference without
 * selector; `mode=fixed`, `selector` and `version` go into the query as canonical
 * JSON, so one Reference has exactly one URL. Same rules as buckyos-api `aiws_reference_url`.
 */
export declare function aiwsReferenceUrl(reference: AiwsReference, workspaceId?: string): string;
/** The Reference an `obj://aiworkspace/<ws>/entities/<entity_id>[?...]` URL projects. */
export declare function parseAiwsReferenceUrl(url: string): AiwsReference;
/** A Workspace's page for people: `<public_base>/<workspace slug>[/<surface slug>?id=<surface id>]` (aiworkspace
 * server/src/pages.rs `page_url`); `public_base` is `ws.get_info.public_base`, null without one. */
export declare function aiwsPageUrl(publicBase: string | null | undefined, workspaceTitle: string, surface?: {
    id: string;
    title: string;
} | null): string | null;
/** An entity argument: a path (`/data/销售`, `~<entity_id>/…`, from the Workspace root or an entity) or an entity id. */
export declare function aiwsTarget(target: string): {
    path: string;
} | {
    entity_id: string;
};
/** Type filters of `doc.list` / `doc.find` / a text query: short types (`table`, `richtext`, `record`, `annotation`,
 * `block`, `container`, `asset`, `dir`, `wish`, `def`, `viewport`, `path`, `task`, `response`, `result`) or
 * `container:<kind>`, as a comma string or an array. */
export type AiwsTypeFilter = string | string[];
export interface AiwsListItem {
    entity_id: string;
    name: string;
    path: string;
    type: string;
    type_id: string;
    kind?: string | null;
    title: string | null;
    children: number;
    content_rev: number;
    body: {
        state: string;
        format: string | null;
    };
    schema_id?: string | null;
    scope?: string;
    /** A personal entity a shared one of the same name hides: reach it as `~<entity_id>`. */
    shadowed?: boolean;
}
export interface AiwsListParams {
    /** A path or an entity id (default `/`). */
    at?: string;
    type?: AiwsTypeFilter;
    not_type?: AiwsTypeFilter;
    schema?: string;
    limit?: number;
    cursor?: string;
}
export interface AiwsListResult {
    at: {
        entity_id: string;
        path: string;
    };
    items: AiwsListItem[];
    next_cursor?: string | null;
    head_seq: number;
}
export interface AiwsFindParams extends AiwsListParams {
    depth?: number;
    /** A literal, case-insensitive, in the name or the title. */
    name?: string;
}
export interface AiwsFindResult {
    at: {
        entity_id: string;
        path: string;
    };
    items: (AiwsListItem & {
        match?: 'name' | 'title';
    })[];
    complete: boolean;
    visited: number;
    next_cursor?: string | null;
    head_seq: number;
}
export interface AiwsTextQueryParams {
    case?: boolean;
    at?: string;
    depth?: number;
    type?: AiwsTypeFilter;
    not_type?: AiwsTypeFilter;
    limit?: number;
    cursor?: string;
}
export interface AiwsTextHit {
    entity_id: string;
    path: string;
    type: string;
    on: 'name' | 'title' | 'body';
    selector?: Record<string, unknown>;
    snippet: string;
    more?: number;
}
export interface AiwsTextQueryResult {
    hits: AiwsTextHit[];
    /** An empty result means “none” only when `complete`. */
    coverage: {
        complete: boolean;
        scanned: number;
        bytes: number;
        skipped: {
            entity_id: string;
            reason: string;
        }[];
    };
    at: {
        entity_id: string;
        path: string;
    };
    next_cursor?: string | null;
    head_seq: number;
}
export type AiwsViewParams = Record<string, string | number | null>;
export type AiwsSurfaceParameter = {
    id: string;
    title?: string;
    type: 'text' | 'number' | 'select' | 'person' | 'record' | 'date';
    options?: (string | number | {
        value: string | number;
        label?: string;
    })[];
    from?: {
        entity_id?: string;
        table?: string;
        field: string;
    };
    default?: string | number | null | {
        $viewer: true;
    };
    expose?: boolean;
    all_value?: string;
    empty_value?: string;
};
export interface AiwsSurfaceParams {
    definitions: AiwsSurfaceParameter[];
    embedded?: boolean;
    defaults?: AiwsViewParams;
}
export type AiwsDirectoryOptions = {
    names?: string[];
    places?: string;
    items?: string;
    footprints?: string;
    base_date?: unknown;
    timezone?: string;
    place_fields?: Partial<Record<'lat' | 'lon' | 'title' | 'day' | 'order' | 'radius_km', string>>;
    footprint_fields?: Partial<Record<'added_by' | 'object_id' | 'place' | 'item', string>>;
    item_fields?: Partial<Record<'place' | 'date' | 'time' | 'duration' | 'title' | 'timezone', string>>;
};
export type AiwsDirectoryMember = Record<string, unknown> & {
    object_id?: string;
    duration_ms?: number;
};
export type AiwsDirectoryListing = {
    entity_id: string;
    mount: string | null;
    truncated: boolean;
    photo_comments?: boolean;
    places?: {
        record_id: string;
        values: Record<string, unknown>;
    }[];
    items?: {
        record_id: string;
        values: Record<string, unknown>;
    }[];
    members: Record<string, AiwsDirectoryMember>;
    can: {
        append: boolean;
        update: boolean;
    };
    raters: number;
};
export type AiwsTableView = {
    cell_id: string;
    params?: AiwsViewParams;
};
export type AiwsViewPage = {
    rows: {
        record_id: string;
        values: Record<string, unknown>;
        rev: number;
    }[];
    source_id: string;
    total: number;
    next_cursor?: string | null;
    params: AiwsViewParams;
};
export interface AiwsSqlParams {
    /** Positional parameters (`?`). */
    params?: unknown[];
    /** `{ alias: path | entity_id }`: only these tables, named by their alias in the SQL. */
    tables?: Record<string, string | AiwsTableView>;
    /** ≤ 5000 (default 1000). */
    max_rows?: number;
    /** Run only on this head (`SNAPSHOT_EXPIRED` / `HEAD_MISMATCH` otherwise). */
    expect_head?: {
        epoch: string;
        seq: number;
    };
}
export interface AiwsSqlResult {
    columns: string[];
    rows: unknown[][];
    truncated: boolean;
    read: {
        table: string;
        entity_id: string;
        path: string;
        content_rev: number;
    }[];
    head_seq: number;
}
/** `doc.source_query`: rows of a URL table (`data_mode: url_query`) from its remote source. */
export interface AiwsSourceQueryParams {
    filter?: unknown;
    sorts?: unknown[];
    fields?: string[];
    limit: number;
    cursor?: string;
    consistency?: string;
    source_revision?: string;
}
export type AiwsSourceSummary = Record<string, unknown> & ({
    kind: 'builtin';
    provider: 'contacts';
    refresh?: {
        interval_s: number;
    };
} | {
    kind: 'url' | 'workspace' | 'zone' | 'session';
});
/** `doc.read { as: "meta" }`: what an entity is, without scanning its content. */
export interface AiwsMeta {
    entity_id: string;
    path: string;
    name: string;
    name_follows: boolean;
    title: string | null;
    type: string;
    type_id: string;
    kind: string | null;
    schema_id: string | null;
    schema_version: number;
    scope: string;
    parent: {
        entity_id: string;
        path: string;
    } | null;
    version: {
        content_rev: number;
        meta_rev: number;
        life_rev: number;
        struct_rev: number;
        epoch: string;
        head_seq: number;
    };
    body: {
        state: string;
        format: string | null;
        format_version: number;
        etag: string;
        records: number | null;
        bytes: number | null;
        reason?: string;
    };
    /** Data entities: where the content comes from and who writes it — `edit` (Commits under `capabilities`),
     * `refresh` (only the Source's refresh; edits are `SOURCE_READ_ONLY`), `none` (a URL table: rows are remote). */
    data?: {
        mode: 'local' | 'synced' | 'url_query';
        write: 'edit' | 'refresh' | 'none';
        source?: AiwsSourceSummary;
        binding?: 'bound' | 'needs_rebind';
        owner_did?: string;
        localize_after_refresh?: boolean;
        last_success_at?: string;
        derived?: Record<string, unknown>;
    };
    children: number;
    capabilities: string[];
    ops: string[];
    shows?: (Record<string, unknown> & {
        view_sql?: string;
        view_params?: unknown[];
        view_count_sql?: string;
        view_group_sql?: string;
    }) | null;
    definition?: Record<string, unknown>;
    ref: AiwsReference;
    head_seq: number;
}
export interface AiwsBodyParams {
    selector?: Record<string, unknown>;
    cursor?: string;
    /** 64…262 144 (default 32 768). */
    max_bytes?: number;
    /** Each part's selector and its offsets in `text`. */
    parts?: boolean;
}
/** `doc.read { as: "body" }`: one page of the entity's plain-text rendering. */
export interface AiwsBody {
    entity_id: string;
    path: string;
    text: string;
    format: string;
    format_version: number;
    etag: string;
    state: string;
    complete: boolean;
    next_cursor?: string | null;
    parts?: {
        selector: Record<string, unknown>;
        start: number;
        end: number;
        partial?: boolean;
    }[];
}
/** What `ext.upgrade` / `ext.build` rewrite on the instances of a definition whose new version narrows what they rely
 * on (schemas/migration.schema.json, Q30). */
export interface AiwsMigration {
    config?: {
        rename?: Record<string, string>;
        drop?: string[];
        fill?: Record<string, unknown>;
    };
    bindings?: {
        rename?: Record<string, string>;
        drop?: string[];
        fill?: Record<string, {
            entity_id: string;
        }>;
    };
    slots?: {
        rename?: Record<string, string>;
        move?: Record<string, string>;
    };
    events?: {
        rename?: Record<string, string>;
        drop?: string[];
    };
}
export interface AiwsExtBuildParams {
    id_seed?: string;
    files: ({
        name: string;
        obj_id: string;
    } | {
        name: string;
        base64: string;
    })[];
    folder_id?: string;
    expect?: {
        def_rev: number;
        dir_rev: number;
    };
    force?: boolean;
    dry_run?: boolean;
    provenance?: {
        pkg_id?: string;
        version?: string;
        digest?: string;
    };
    /** With `provenance`: rebuild an identity the folder holds from another source (an upgrade across Zones, Q30). */
    upgrade?: boolean;
    /** `{ <ident>: Migration }` for a build that narrows what instances rely on. */
    migration?: Record<string, AiwsMigration>;
    idempotency_key?: string;
}
export interface AiwsExtUpgradeParams {
    workspace_id: string;
    /** `pkg_id` default: the package the definition was imported from (`provenance.pkg_id`). */
    items: {
        def_entity_id: string;
        pkg_id?: string;
    }[];
    migration?: Record<string, AiwsMigration>;
    force?: boolean;
    dry_run?: boolean;
    idempotency_key?: string;
}
export interface AiwsExtUpgradeResult {
    status: 'accepted' | 'unchanged' | 'checked';
    commit_id?: string;
    seq?: number;
    controls: {
        ident: string;
        def_entity_id: string;
        action: 'upgraded' | 'unchanged';
        from?: string;
        to?: string;
        migrated?: string[];
    }[];
    /** `dry_run`: what the migration writes on each instance. */
    plan?: {
        instance: string;
        ops: Record<string, unknown>[];
    }[];
}
export interface AiwsTemplateParam {
    type: 'string' | 'number' | 'boolean';
    title?: string;
    default?: string | number | boolean;
}
/** A Workspace template of a control package (aiws-manifest.json `workspace_templates`, schemas/template.schema.json,
 * Q32): a snapshot under `templates/<id>/` and the controls of the same package it needs. */
export interface AiwsTemplateItem {
    id: string;
    title: string;
    description?: string;
    snapshot: string;
    digest: string;
    requires: {
        host_api?: {
            html?: number;
            declarative?: number;
        };
        controls: string[];
    };
    params?: Record<string, AiwsTemplateParam>;
    reset?: {
        tables?: string[];
    };
    /** Anything the template's author keeps with it (a picture template's `{ kind, mode, roles }`): a JSON object of at
     * most 4096 bytes of JSON text, never read by the service. */
    meta?: Record<string, unknown>;
    /** Manifest 6 (N2): `workspace` makes a new Workspace; `canvas` and `paper` are added into one. */
    category?: AiwsTemplateCategory;
    /** Manifest 7, `workspace` only: a scene template's data — its JSON Schema, wizard and bindings (aiws_scene). */
    data?: SceneDataDeclaration;
}
export type AiwsTemplateCategory = 'workspace' | 'canvas' | 'paper';
export type AiwsTemplateMigration = {
    workspace_id: string;
    pkg_id: string;
    template_id: string;
    parent_id: 'data';
    migration: true;
} & ({
    dry_run: true;
} | {
    dry_run: false;
    expect_digest: string;
    expect_epoch: string;
    expect_head_seq: number;
});
export type AiwsTemplateMigrationResult = {
    changes: string[];
    warnings: string[];
    digest: string;
    epoch: string;
    head_seq: number;
    workspace_id: string;
    created: boolean;
    commit_id?: string;
};
export type AiwsAddPage = {
    workspace_id: string;
    instance_id: string;
    parent_id: 'surfaces';
    id_seed: string;
    page: AiwsPageSpec;
};
export type AiwsAddTemplate = {
    migration?: false;
    workspace_id: string;
    pkg_id: string;
    template_id: string;
    parent_id: string;
    theme_only?: false;
    id_seed?: string;
    title?: string;
    params?: Record<string, string | number | boolean>;
};
export type AiwsAddTheme = {
    migration?: false;
    workspace_id: string;
    pkg_id: string;
    template_id: string;
    parent_id: 'data';
    theme_only: true;
    expect_theme_rev: number;
    dry_run?: boolean;
    variant?: string;
    expect_digest?: string;
};
export type AiwsAddTemplateResult = {
    workspace_id: string;
    root_id: string;
    roots: string[];
    ids: Record<string, string>;
    created: boolean;
    head_seq: number;
    commit_id?: string;
};
export type AiwsAddThemeResult = Omit<AiwsAddTemplateResult, 'roots' | 'root_id'> & {
    pkg_id: string;
    template_id: string;
    version: string;
    digest: string;
    theme_rev: number;
    theme: Record<string, unknown>;
    previews?: Record<string, string>;
    count: number;
};
/** One template to export (`ext.export_template`, `ext.pack` / `ext.install` `templates`): chosen Surfaces (and data
 * entities) of the Workspace. */
export interface AiwsTemplateExport {
    surfaces: string[];
    data?: string[];
    template: {
        id: string;
        title: string;
        description?: string;
        params?: Record<string, AiwsTemplateParam>;
        reset?: {
            tables: string[];
        };
        meta?: Record<string, unknown>;
        category?: AiwsTemplateCategory;
        /** a scene template's data declaration, and the caller's own schema documents it uses (the system's come along) */
        data?: SceneDataDeclaration;
        schemas?: Record<string, unknown>[];
    };
}
/** `ext.build` / `ext.import`: one entry per control (`created | rebuilt | unchanged | satisfied`), the first also at the top. */
export interface AiwsExtBuildResult {
    status: 'accepted' | 'unchanged' | 'checked';
    commit_id?: string;
    seq?: number;
    unchanged?: boolean;
    ident?: string;
    def_entity_id?: string;
    dir_entity_id?: string;
    version?: number;
    def_rev?: number;
    dir_rev?: number;
    action?: string;
    build?: {
        input_digest: string;
        builder_version: string;
        built_at: string;
    };
    controls: Record<string, unknown>[];
    diagnostics: Record<string, unknown>[];
}
export interface AiwsLibraryPackage {
    pkg_id: string;
    version: string;
    title: string;
    author: string;
    /** `system` (preinstalled by the product), `pikg` (a package file), `workspace` (saved from a Workspace). */
    origin: 'system' | 'pikg' | 'workspace';
    installed_at: string;
    /** The package's manifest_version is above what the service reads: listed, not importable. */
    needs_newer?: boolean;
    /** What rule 3 recorded for a package file (doc/pikg/types.md); null for a Workspace's own entry. */
    app_doc_object_id: string | null;
    pikg_digest: string | null;
    security_level: 'system' | 'trusted' | 'friend' | 'self_signed' | 'stranger' | 'unsigned' | null;
    risk_level: 'low' | 'medium' | 'high' | null;
    signer_did: string | null;
    approved_by: string | null;
    source: {
        kind: string;
        referrer?: string;
        curator?: string;
        note?: string;
    } | null;
    controls: {
        ident: string;
        name: string;
        kind: string;
        version: number;
        digest: string;
        dir: string;
        title?: string;
        description?: string;
        catalog?: Record<string, unknown>;
        deps?: string[];
        migrations?: AiwsControlMigration[];
    }[];
    templates?: {
        id: string;
        title: string;
        description?: string;
        params?: Record<string, AiwsTemplateParam>;
        requires: AiwsTemplateItem['requires'];
        meta: Record<string, unknown> | null;
        category: AiwsTemplateCategory | null;
        /** A scene template: which schema its data is (by URL and title); `null` otherwise. */
        data?: {
            schema: string;
            schema_obj_id: string | null;
            title: string | null;
        } | null;
    }[];
}
/** `ext.template_schema`: what a scene template's data is. `schema.dereferenced` is the schema with every `$ref`
 * replaced (to build a form from); `schema.documents` the documents it uses by URL (for `SceneValidator`). */
export interface AiwsTemplateSchema {
    pkg_id: string;
    template_id: string;
    version: string;
    params: Record<string, AiwsTemplateParam>;
    data: SceneDataDeclaration | null;
    schema?: {
        url: string;
        obj_id: string;
        obj_type: string;
        title: string | null;
        final: boolean;
        dereferenced: Record<string, unknown>;
        documents: Record<string, Record<string, unknown>>;
    };
}
/** A control's migration from an older version (manifest 6, M13): `ext.upgrade` applies the one from the version a
 * Workspace holds when its caller gives none. */
export interface AiwsControlMigration extends AiwsMigration {
    from: number;
    to: number;
}
/** `ext.pack`: the `.pikg` the service wrote into the caller's `exports` bucket. */
export interface AiwsExtPackResult {
    bucket_id: string;
    key: string;
    obj_id: string;
    size: number;
    digest: string;
    app_doc_object_id: string;
    app_did: string;
    pkg_id: string;
    version: string;
    /** The bucket binding with a read token (as `doc.export`'s `download`). */
    download: {
        bucket_id: string;
        key: string;
        version: number;
        obj_id: string;
        token: string;
    };
}
/** What a stage's model loop used, as its executor reports it (`proc.report { usage }`): the model of the last turn,
 * the tokens of all turns, how many turns. A macro's own AI calls are counted by the program host. */
export interface AiwsRunUsage {
    model?: string;
    input_tokens?: number;
    output_tokens?: number;
    calls?: number;
}
/** What an executor outside the service reports for a run (M3): the stage is done, an analysis made elsewhere, or a
 * failure — each with what it used. Results always come from the macro (`proc.program`). */
export interface AiwsRunReport {
    run_id: string;
    attempt: number;
    progress?: Record<string, unknown>;
    finished?: boolean;
    error?: {
        code: string;
        detail: string;
    };
    summary?: string;
    warnings?: string[];
    assumptions?: string[];
    analysis?: Record<string, unknown>;
    usage?: AiwsRunUsage;
}
/** One request of `doc.stage` / `doc.commit` stays under the service's 8 MiB body limit. */
export declare const AIWS_COMMIT_PART_BYTES: number;
/** What one Commit may hold once its parts are assembled (aiworkspace-core `Limits`). */
export declare const AIWS_COMMIT_MAX_BYTES: number;
export declare const AIWS_COMMIT_MAX_OPERATIONS = 50000;
export type AiwsCall = (method: string, params: Record<string, unknown>) => Promise<unknown>;
export interface AiwsCommitPartsOptions {
    /** Largest serialized size of the operations of one request (default `AIWS_COMMIT_PART_BYTES`). */
    partBytes?: number;
    /** Called before request `part` of `total` is sent (1-based; the last one is the commit itself). Only when
     * the Commit is sent in more than one request. */
    onPart?: (part: number, total: number) => void;
    /** `doc.prepare` instead of `doc.commit` (the parts it stages expire on their own). */
    method?: 'doc.commit' | 'doc.prepare';
}
/** `operations` cut into runs of at most `partBytes` serialized bytes, in order; an operation larger than that
 * is a run of its own. */
export declare function splitCommitOperations<T>(operations: T[], partBytes?: number): T[][];
/** Whether a Commit of these operations is within what the service assembles (`null`), or which limit it passes. */
export declare function commitOverLimit(operations: unknown[]): {
    limit: 'operations' | 'bytes';
    value: number;
    max: number;
} | null;
/**
 * Send one Commit, whatever its size: a request whose operations fit `partBytes` is one `doc.commit`; a larger one
 * has its leading parts held by `doc.stage` and the last part sent as `doc.commit { staged: [digests] }`, which the
 * service assembles into the same single Commit (one transaction, one undo unit). Every call stages all parts again,
 * so resending the same request after an unknown result is safe. The three-state result is returned as it is; a
 * refused `doc.stage` comes back as a `rejected` result.
 */
export declare function commitWithParts<T = Record<string, unknown>>(call: AiwsCall, request: Record<string, unknown>, options?: AiwsCommitPartsOptions): Promise<T>;
/**
 * kRPC client of the AI Workspace service (`/kapi/aiworkspace`). Every method takes the business result out of
 * `result` and throws `AiwsFailure` on `{ ok: false }`; commits return the three-state result as it is.
 * Stable methods: see `src/frame/aiworkspace/README.md` (Protocol, method levels).
 */
export declare class AiWorkspaceClient {
    private rpcClient;
    constructor(rpcClient: kRPCClient);
    call<T = Record<string, unknown>>(method: string, params: Record<string, unknown>): Promise<T>;
    /** A new Workspace; `name` (unique among the caller's, fixed) answers `NAME_CONFLICT` when the caller already uses it. */
    create(title: string, opts?: {
        workspace_id?: string;
        name?: string;
    }): Promise<{
        workspace_id: string;
        epoch: string;
        head_seq: number;
        title: string;
        name?: string | undefined;
    }>;
    /** The caller's Workspace named `name`, created (titled `title`, else the name) when it has none. */
    ensure(name: string, title?: string): Promise<{
        workspace_id: string;
        epoch: string;
        head_seq: number;
        title: string;
        name: string;
        created: boolean;
    }>;
    /** The service clock (unix ms): calibrate against half the round trip. */
    time(): Promise<{
        server_ms: number;
    }>;
    list(): Promise<Record<string, unknown>>;
    info(workspace_id: string): Promise<Record<string, unknown>>;
    getUserState(workspace_id: string): Promise<Record<string, unknown>>;
    setUserState(workspace_id: string, entries: Record<string, unknown>, expect?: Record<string, number>): Promise<Record<string, unknown>>;
    resolve(workspace_id: string, reference: AiwsReference | Record<string, unknown>): Promise<Record<string, unknown>>;
    resolvePath(workspace_id: string, path: string): Promise<Record<string, unknown>>;
    /** The native content (`target`: a path or an entity id, see `aiwsTarget`). */
    read(workspace_id: string, target: string, selector?: Record<string, unknown>): Promise<Record<string, unknown> & AiwsAnnotationTimes>;
    readView(workspace_id: string, target: string, view: AiwsTableView & {
        limit?: number;
        cursor?: string;
    }): Promise<{
        entity_id: string;
        content: AiwsViewPage;
    }>;
    readMeta(workspace_id: string, target: string): Promise<AiwsMeta>;
    /** One page of the plain-text body; follow `next_cursor` (bound to `etag`) for the rest. */
    readBody(workspace_id: string, target: string, params?: AiwsBodyParams): Promise<AiwsBody>;
    /** `doc.list`: the readable direct children of `at` (default `/`), in tree order. */
    listEntities(workspace_id: string, params?: AiwsListParams): Promise<AiwsListResult>;
    /** `doc.find`: a pre-order walk under `at` by name / title, type and schema. */
    findEntities(workspace_id: string, params?: AiwsFindParams): Promise<AiwsFindResult>;
    /** `doc.query { text }`: a literal (1–256 characters) in names, titles and bodies. */
    textQuery(workspace_id: string, text: string, params?: AiwsTextQueryParams): Promise<AiwsTextQueryResult>;
    /** `doc.query { sql }`: one SELECT over the logical tables (`FROM "/data/销售"`, `"~<entity_id>"`, an alias of `tables`). */
    sql(workspace_id: string, sql: string, params?: AiwsSqlParams): Promise<AiwsSqlResult>;
    /** `doc.source_query`: rows of a URL table from its remote source. */
    sourceQuery(workspace_id: string, source_id: string, params: AiwsSourceQueryParams): Promise<Record<string, unknown>>;
    /** `doc.list_annotations`: annotations anchored to `target_ids` and / or placed under `parent_id` (a canvas's
     * content folder holds its sticky notes and comments). */
    listAnnotations(workspace_id: string, params: {
        target_ids?: string[];
        parent_id?: string;
    }): Promise<{
        annotations: AiwsAnnotationRead[];
        head_seq: number;
    }>;
    outline(workspace_id: string): Promise<Record<string, unknown>>;
    private raw;
    prepare(workspace_id: string, request: Record<string, unknown>): Promise<Record<string, unknown>>;
    /** The three-state commit result (`status: accepted | conflict | rejected`), never thrown. One call per Commit
     * whatever its size (up to `AIWS_COMMIT_MAX_BYTES` / `AIWS_COMMIT_MAX_OPERATIONS`): a large one is sent in parts. */
    commit(workspace_id: string, request: Record<string, unknown>, options?: Pick<AiwsCommitPartsOptions, 'partBytes' | 'onPart'>): Promise<Record<string, unknown>>;
    getSubmission(workspace_id: string, epoch: string, idempotency_key: string): Promise<Record<string, unknown>>;
    /** Changes after `after_seq` (`filter.detail: "touched"` for the touched entities only). */
    getChanges(workspace_id: string, epoch: string, after_seq: number, opts?: {
        limit?: number;
        touchedOnly?: boolean;
    }): Promise<Record<string, unknown>>;
    /** Long poll until the head passes `after_seq` (or `timeout_ms`). */
    waitChanges(workspace_id: string, after_seq: number, opts?: {
        epoch?: string;
        timeout_ms?: number;
        after_rating?: number;
    }): Promise<{
        epoch: string;
        head_seq: number;
        timed_out: boolean;
        server_ms: number;
        rating_seq?: number | undefined;
        events?: {
            type: string;
            entity_id: string;
            names: string[];
        }[] | undefined;
    }>;
    /** A whole-Workspace package (`.bcanvas`): `download` names it in the owner's exports bucket. */
    exportDoc(workspace_id: string, mode: 'share' | 'personal_backup', self_contained: boolean, include_notes?: boolean): Promise<Record<string, unknown>>;
    /** Register a FileObject as a staged asset: `{ bucket_id, key }` (the uploader's binding) or `{ obj_id }`.
     * `aspect` (`W:H`) centre-crops a picture off that ratio by more than 5%; the answer is then the crop and
     * `original` the picture as it came. */
    assetImportObject(workspace_id: string, source: {
        bucket_id: string;
        key: string;
    } | {
        obj_id: string;
    }, options?: {
        aspect?: string;
    }): Promise<{
        object_id: string;
        media_type: string;
        size: number;
        image?: {
            width: number;
            height: number;
        } | undefined;
    } & {
        original?: {
            object_id: string;
            media_type: string;
            size: number;
            image?: {
                width: number;
                height: number;
            } | undefined;
        } | undefined;
    }>;
    assetBeginUpload(workspace_id: string, file: {
        entity_id: string;
        name: string;
        size: number;
        media_type?: string;
        object_id?: string;
        content?: string;
        replace?: boolean;
    }): Promise<{
        already: string;
        object_id?: string | undefined;
    } | {
        ticket: string;
        endpoint: string;
        mode: 'ndm' | 'nfs';
        expires_at: string;
        max_bytes: number;
    }>;
    assetFinishUpload(workspace_id: string, ticket: string, link?: Record<string, unknown>): Promise<{
        name: string;
        object_id?: string | undefined;
        already?: string | undefined;
    }>;
    dirList(workspace_id: string, entity_id: string, options?: AiwsDirectoryOptions): Promise<AiwsDirectoryListing>;
    dirQuery(workspace_id: string, entity_ids: string[], options?: Omit<AiwsDirectoryOptions, 'names'> & {
        filter?: unknown;
        sort?: unknown;
        group_by?: string;
        top_per_group?: number;
        limit?: number;
        params?: Record<string, unknown>;
    }): Promise<{
        items: (AiwsDirectoryMember & {
            entity_id: string;
            name: string;
        })[];
        truncated?: boolean | undefined;
    }>;
    controlsList(): Promise<Record<string, unknown>>;
    controlsDescribe(kind: string): Promise<Record<string, unknown>>;
    controlsImport(workspace_id: string, params: Record<string, unknown>): Promise<Record<string, unknown>>;
    controlsExport(workspace_id: string, entity_id: string, format?: 'markdown' | 'opml'): Promise<Record<string, unknown>>;
    /** Build one control's source files into the Workspace; `BUILD_FAILED` carries `data.diagnostics`. */
    extBuild(workspace_id: string, params: AiwsExtBuildParams): Promise<AiwsExtBuildResult>;
    /** The bundle of definitions (`purpose: pull` needs read only and synthesizes the source of never-built ones). */
    extExport(workspace_id: string, entity_ids: string[], purpose?: 'package' | 'pull'): Promise<{
        manifest: Record<string, unknown>;
        controls: Record<string, unknown>[];
        files: {
            path: string;
            obj_id?: string;
            size: number;
            text?: string;
        }[];
    }>;
    /** Into the caller's library: a `.pikg` object or one bound into the caller's `exports` bucket (consumed), or
     * definitions of a Workspace (`from` + `package`). */
    extInstall(params: {
        pikg?: {
            obj_id: string;
        } | {
            bucket_id: string;
            key: string;
        };
        from?: {
            workspace_id: string;
            entity_ids: string[];
            templates?: AiwsTemplateExport[];
        };
        package?: {
            name: string;
            version?: string;
            title?: string;
        };
        mode?: 'dev';
    }): Promise<{
        pkg_id: string;
        version: string;
        action: string;
        controls: Record<string, unknown>[];
    }>;
    /** Pack definitions (and what they build on, and templates of the Workspace) as an `aiws` `.pikg` into the caller's
     * `exports` bucket (unsigned). */
    extPack(workspace_id: string, entity_ids: string[], pkg: {
        name: string;
        version?: string;
        title?: string;
    }, templates?: AiwsTemplateExport[]): Promise<AiwsExtPackResult>;
    /** Rebuild imported definitions from the caller's library (same Zone; across Zones `ext.build { provenance, upgrade }`):
     * `EXT_LOCAL_CHANGES` when the snapshot was built locally since, unless `force`. */
    extUpgrade(params: AiwsExtUpgradeParams): Promise<AiwsExtUpgradeResult>;
    /** Chosen Surfaces as a template snapshot: the manifest item, the definitions it needs and the files (base64) of
     * `templates/<id>/`. */
    extExportTemplate(params: {
        workspace_id: string;
    } & AiwsTemplateExport): Promise<{
        template: AiwsTemplateItem;
        controls: Record<string, unknown>[];
        files: {
            path: string;
            base64: string;
        }[];
    }>;
    /** A new Workspace from a template of the caller's library (installing a template never creates one). A scene
     * template takes `data`: refused with `INVALID_SCHEMA` / `TEMPLATE_DATA_INVALID` and `data.problems` when it does not
     * fit, else bound into the Workspace and kept as `template_data`. */
    extCreateFromTemplate(params: {
        pkg_id: string;
        template_id: string;
        title?: string;
        params?: Record<string, string | number | boolean>;
        data?: unknown;
    }): Promise<{
        workspace_id: string;
        template_data?: {
            schema: string;
            obj_id: string;
        } | undefined;
        bindings?: Record<string, unknown>[] | undefined;
    }>;
    /** What a scene template's data is: the schema (expanded and as documents), the wizard, the bindings. */
    extTemplateSchema(pkg_id: string, template_id: string): Promise<AiwsTemplateSchema>;
    /** A template's Surfaces into an existing Workspace, under `parent_id` (`surfaces` or a canvas folder; ids remapped by
     * `id_seed`, default a random one; one Commit): the same seed again answers `created: false` and writes nothing. `ids`
     * maps the template's entity ids to the new ones. */
    extAddFromTemplate(params: AiwsAddTemplate): Promise<AiwsAddTemplateResult>;
    extAddFromTemplate(params: AiwsAddTheme): Promise<AiwsAddThemeResult>;
    extAddFromTemplate(params: AiwsTemplateMigration): Promise<AiwsTemplateMigrationResult>;
    extAddFromTemplate(params: AiwsAddPage): Promise<AiwsAddTemplateResult>;
    extListLibrary(): Promise<{
        packages: AiwsLibraryPackage[];
    }>;
    extUninstall(pkg_id: string): Promise<Record<string, unknown>>;
    /** A library package's controls with their bytes (base64): what a client relays into a Workspace of another Zone. */
    extLibraryBundle(pkg_id: string, idents?: string[]): Promise<{
        pkg_id: string;
        controls: Record<string, unknown>[];
    }>;
    /** Bring library controls into a Workspace of this Zone (one Commit). */
    extImport(workspace_id: string, items: {
        pkg_id: string;
        ident: string;
    }[], opts?: {
        folder_id?: string;
    }): Promise<AiwsExtBuildResult>;
    runStart(workspace_id: string, program: string, params: Record<string, unknown>, idempotency_key: string): Promise<Record<string, unknown>>;
    runGet(workspace_id: string, run_id: string): Promise<Record<string, unknown>>;
    runList(workspace_id: string, wish_id?: string, limit?: number): Promise<Record<string, unknown>>;
    runClaim(workspace_id: string, run_id: string, claim_token: string, executor?: Record<string, unknown>): Promise<{
        run_id: string;
        attempt: number;
        run_token: string;
        lease_until: string;
        lease_ms: number;
    }>;
    runHeartbeat(workspace_id: string, run_id: string, attempt: number, progress?: Record<string, unknown>): Promise<Record<string, unknown>>;
    runReport(workspace_id: string, report: AiwsRunReport): Promise<Record<string, unknown>>;
    /** Take back what the run wrote: only the record that is current for its stage. When the outcome was changed since,
     * nothing is written and the answer is `status: "needs_confirm"` with what would be `lost`; again with `confirm`. */
    runRollback(workspace_id: string, run_id: string, opts?: {
        confirm?: boolean;
        session_id?: string;
    }): Promise<Record<string, unknown>>;
    runCancel(workspace_id: string, run_id: string): Promise<Record<string, unknown>>;
}
//# sourceMappingURL=aiworkspace_client.d.ts.map