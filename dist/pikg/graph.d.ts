import { type PackageMetaFile } from './appdoc';
import { type DirWalk } from './dir';
export interface ValidatedSubpackage {
    key: string;
    selector: Record<string, string> | null;
    required: boolean;
    pkg_id: string;
    pkg_objid: string;
    format: 'tar.gz' | 'dir';
    payload_path: string;
    payload_size: number;
    payload_digest: string;
    docker_image_name?: string;
    docker_image_digest?: string;
    /** A `dir` sub package: what its closure holds. */
    dir?: DirWalk;
}
export interface ValidatedPikg {
    appDoc: Record<string, unknown>;
    appDocObjectId: string;
    packageMeta: PackageMetaFile;
    subpackages: ValidatedSubpackage[];
}
export interface GraphContents {
    /** A `tar.gz` payload by its path: its size and, when contents are checked, its sha256 hex. */
    payload(path: string): {
        size: number;
        sha256?: string;
    } | undefined;
    /** The objects of the package (`objects/<id>.json`), id → value, ids already checked. */
    objects: Map<string, unknown>;
}
/** The AppDoc, PACKAGE_META.json and the payloads agree: one payload per sub package, names in the App's namespace,
 * PackageMeta ids, owners, sizes and contents; a `dir` sub package's closure complete and well formed. */
export declare function validateObjectGraph(appDoc: Record<string, unknown>, packageMeta: PackageMetaFile, contents: GraphContents): ValidatedPikg;
/** One `pkg_list` entry and the PackageMeta it pins: an exact App version, a name inside the App's namespace, the
 * PackageMeta's own Object ID, identity, owner and author, no third-party dependencies. */
export declare function checkPinnedPackage(appDoc: Record<string, unknown>, key: string, desc: Record<string, unknown>, packageObjectOf: (pkgObjid: string) => Record<string, unknown> | undefined): {
    pkgId: string;
    pkgObjid: string;
    name: string;
    packageObject: Record<string, unknown>;
};
//# sourceMappingURL=graph.d.ts.map