import { type DirWalk } from './dir';
/** The model App's artifacts, as buckyos `kernel/buckyos-api/src/local_models.rs` defines them: the `model` section of
 * the weight PackageMeta (`ModelPackageInfo`) and the `local-models` config_feed item (`ModelAppFeedItem`). */
export declare const MODEL_PACKAGE_SCHEMA = "buckyos.model/1";
export declare const MODEL_APP_FEED_SCHEMA_VERSION = 1;
export declare const MODEL_APP_FEED_SUFFIX = ".model_app.json";
export declare const MODEL_MODES: readonly ["chat", "embedding", "rerank", "tts"];
export declare const MODEL_FILE_ROLE_MODEL = "model";
/** Formats whose weights are a whole directory the engine reads (`format_is_directory` in Rust): `files` may be empty,
 * names no `model` file and may name files below the top. */
export declare const MODEL_DIRECTORY_FORMATS: readonly ["mlx"];
export declare function modelFormatIsDirectory(format: string): boolean;
export interface ModelPackageInfo {
    schema: string;
    catalog: {
        driver: string;
        id: string;
    };
    variant: string;
    format: string;
    mode?: (typeof MODEL_MODES)[number];
    files: Array<{
        role: string;
        name: string;
    }>;
    mem_mb?: {
        base: number;
        per_1k_ctx?: number;
    };
    defaults?: {
        ctx_size?: number;
        parallel?: number;
    };
    license: {
        name: string;
        url?: string;
    };
    upstream?: Array<{
        name: string;
        url: string;
        sha256: string;
        size?: number;
    }>;
    origin?: string;
}
export interface ModelAppFeedItem {
    schema_version: number;
    app_did: string;
    app_doc: Record<string, unknown>;
    package_meta: Record<string, unknown>;
}
export interface ValidatedModelApp {
    app_did: string;
    app_id: string;
    app_doc_object_id: string;
    pkg_id: string;
    package_meta_id: string;
    /** `cydir:<hex>` of the weight directory. */
    content: string;
    size: number;
    source_url: string;
    model: ModelPackageInfo;
    /** The closure, when its objects were given. */
    dir?: DirWalk;
}
/** The App name of an official model App: `<catalog id>-<variant>`, lower case, every other character a `-`
 * (`model_app_name` in Rust); its DID is `did:bns:<name>.buckyos`. */
export declare function modelAppName(catalogId: string, variant: string): string;
/** What is wrong with a PackageMeta `model` section: the checks of `ModelPackageInfo::validate`, and no field it does
 * not know (a typo would silently become part of the Object ID). */
export declare function modelPackageInfoErrors(value: unknown): string[];
/** A model App: its AppDoc (`app_type` `model`, only `pkg_list.model`) and the PackageMeta it pins — id, identity,
 * owner and author, a `cydir` content with its total size, a valid `model` section. With the closure's objects, the
 * DirObject is walked too: its size is the PackageMeta's and every file `files` names is in it. `upstream` is where
 * the weights come from: the same files, or for converted weights the sources of the conversion, which are not in
 * the directory (the files of it that are, `pikg build` checks against their digests). */
export declare function validateModelApp(appDoc: Record<string, unknown>, packageMeta: Record<string, unknown>, objects?: Map<string, unknown>): ValidatedModelApp;
/** The `local-models` config_feed item of a checked model App (`<app name>.model_app.json` under `model_apps/apps/`). */
export declare function modelAppFeedItem(appDoc: Record<string, unknown>, packageMeta: Record<string, unknown>): ModelAppFeedItem;
/** Read a feed item back: its schema version and DID, then the model App it carries. */
export declare function validateModelAppFeedItem(value: unknown): ValidatedModelApp;
/** `.cyobj` record (cyfs-ndn-dir `SidecarRecord`) that puts the PackageMeta on a download server next to the weights. */
export declare function packageMetaCyobj(packageMeta: Record<string, unknown>): {
    obj_type: string;
    obj_id: string;
    obj_json: Record<string, unknown>;
};
//# sourceMappingURL=model.d.ts.map