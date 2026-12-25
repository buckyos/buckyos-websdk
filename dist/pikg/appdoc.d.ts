import { PikgError } from './errors';
/** The sub-package of an `aiws` package: the AIWS bundle (aiws-manifest.json plus controls/<dir>/<file> and, from
 * manifest_version 3, Workspace templates under templates/<id>/). */
export declare const AIWS_SUB_PACKAGE = "aiws";
/** A model App (buckyos `local_models.rs`): one weight model, its only sub package `model` a `dir` given by reference
 * (`pkg_objid` + `source_url`), never carried in a `.pikg`. */
export declare const MODEL_APP_TYPE = "model";
export declare const MODEL_SUB_PACKAGE = "model";
export declare const PACKAGE_META_SCHEMA = "buckyos.pikg.package-meta.v1";
export declare const DIST_MANIFEST_NAME = ".buckyos-pikg-dist.json";
export declare const APPDOC_ENTRY = "APPDOC.json";
export declare const APPDOC_JWT_ENTRY = "APPDOC.jwt";
export declare const PACKAGE_META_ENTRY = "PACKAGE_META.json";
export declare const MAX_APPDOC_BYTES: number;
export declare const MAX_METADATA_ENTRY_BYTES: number;
export declare const MAX_METADATA_TOTAL_BYTES: number;
export declare const SHA256_DIGEST: RegExp;
export declare const OBJECT_ID: RegExp;
export interface ContentIndexEntry {
    sub_pkg_name: string;
    path: string;
    format: 'tar.gz' | 'dir';
    size: number;
    digest: string;
}
export interface PackageMetaFile {
    '@schema': typeof PACKAGE_META_SCHEMA;
    app_doc_id: string;
    package_objects: Record<string, Record<string, unknown>>;
    content_index: Record<string, ContentIndexEntry>;
}
export declare function validateSubpackageName(name: string): void;
export declare function normalizeArch(value: string): string;
export declare function normalizeOs(value: string): string;
export declare function derivedSelector(key: string): Record<string, string> | undefined;
export declare function canonicalSelector(value: unknown, label: string): Record<string, string> | undefined;
export declare function assertSelectorCompatible(key: string, selector: Record<string, string> | undefined, label: string): void;
export declare function deriveAppNamespace(appDid: string): string;
export declare function appIdFromDid(appDid: string): string;
export declare function createPackageMeta(packageName: string, version: string, author: string, owner: string, payload: {
    size: number;
    sha256: string;
} | {
    size: number;
    content: string;
}, timestamp: number, 
/** More fields, part of the Object ID (a model App's `model` section). */
extra?: Record<string, unknown>): {
    value: Record<string, unknown>;
    objectId: string;
};
export declare function validatePermissions(value: unknown, label: string): unknown[];
export interface RdbUpgradeDeclaration {
    mode: 'offline' | 'progressive';
    resources: Array<{
        name: string;
        partition: 'user_data';
        target: number;
        readable: number[];
        steps: Array<{
            from: number;
            to: number;
            id: string;
            digest: string;
        }>;
    }>;
}
/** Pass app_type = 'service' for a system service. Ordinary App rules apply by default. */
export declare function validateServiceConfigTips(value: unknown, label: string, appType?: string): Record<string, unknown>;
export declare function appDocObjectId(value: Record<string, unknown>): string;
export declare function parsePackageMeta(value: Record<string, unknown>): PackageMetaFile;
export declare function validateAppPresentation(value: unknown, label: string): Record<string, unknown>;
export declare function validateAppDocShape(appDoc: Record<string, unknown>): void;
export declare function deriveNamespaceForPackage(appDoc: Record<string, unknown>): string;
export declare function parsePackageId(value: string, key: string): {
    name: string;
    version: string;
};
export declare function packageUniqueName(packageName: string, key: string): string;
export declare function parseJsonObject(bytes: Uint8Array, label: string): Record<string, unknown>;
export declare function parseJsonValue(bytes: Uint8Array, label: string): unknown;
export declare function parseSha256(value: string, label: string): string;
export declare function canonicalSelectorForPackage(value: unknown, label: string): Record<string, string> | undefined;
export declare function assertSelectorForPackage(key: string, selector: Record<string, string> | undefined): void;
export declare function validateSubpackageNameForPackage(name: string): void;
export declare function expectObject(value: unknown, label: string): Record<string, unknown>;
export declare function expectNonEmptyString(value: unknown, label: string): string;
export declare function optionalNonEmptyString(value: unknown, label: string): string | undefined;
export declare function expectSafeInteger(value: unknown, label: string): number;
export declare function rejectUnknown(value: Record<string, unknown>, allowed: string[], label: string): void;
export declare function stableJsonDigest(value: unknown): string;
export declare function invalid(stage: string, message: string, entry?: string): PikgError;
export declare function isUsageError(error: unknown): error is PikgError;
/** A field left out is the default and stays out: the declaration is part of the AppDoc ObjectId. */
export declare function validateAppWindow(value: unknown, label: string): Record<string, unknown>;
export declare function validateContentHandlers(value: unknown, permissions: unknown[]): unknown[];
//# sourceMappingURL=appdoc.d.ts.map