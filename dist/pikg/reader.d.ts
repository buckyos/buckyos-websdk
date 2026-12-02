import { type PikgSignature } from './signature';
import { type PikgHashFactory, type PikgSource } from './source';
export declare const PIKG_MEDIA_TYPE = "application/vnd.buckyos.pikg+zip";
export interface PikgSubpackageView {
    key: string;
    selector: Record<string, string> | null;
    required: boolean;
    pkg_id: string;
    pkg_objid: string;
    payload: {
        path: string;
        size: number;
        digest: string;
        format: 'tar.gz' | 'dir';
    };
    docker_image_name?: string;
    docker_image_digest?: string;
    /** A `dir` sub package: how many files, directories, objects and chunks its closure has. */
    dir?: {
        files: number;
        directories: number;
        objects: number;
        chunks: number;
    };
}
/** What a package is, after every check passed. */
export interface PikgInspection {
    schema_version: 1;
    /** An `aiws` package: its bundle checked like the AI Workspace library does. */
    aiws?: Record<string, unknown>;
    /** An `ext_tools` package: what its `ext-manifest.json` says, checked against every payload. */
    ext_tools?: Record<string, unknown>;
    protocol: string;
    size: number;
    /** `sha256:<hex>` of the whole file. */
    pikg_digest: string;
    valid: true;
    app: {
        did: string;
        app_id: string;
        name?: string;
        app_type: string;
        version: string;
        owner: string;
        app_doc_object_id: string;
    };
    /** The App Document (the signed claims when there is a signature). */
    app_doc: Record<string, unknown>;
    app_doc_form: 'unsigned' | 'signed' | 'both';
    canonical_match: boolean;
    /** The verified signer of `APPDOC.jwt`; null without one. A signature that does not verify rejects the package. */
    signature: PikgSignature | null;
    subpackages: PikgSubpackageView[];
    /** `objects/` entries outside every `dir` closure (proofs, receipts): id checked, otherwise not used. */
    attached_objects: string[];
    offline_content_validation: 'passed' | 'skipped';
    signature_validation: 'verified' | 'not-present';
    publication_validation: 'not-checked';
}
export interface PikgInspectOptions {
    /** SHA-256 implementation (the CLI passes the host's). */
    hash?: PikgHashFactory;
    /** Check payload bytes (hashes, chunks, the aiws bundle, ext_tools payloads). Default true; false checks only the
     * structure, the App Document, the signature and the object graph. */
    contents?: boolean;
}
export declare function inspectPikgBytes(bytes: Uint8Array, options?: PikgInspectOptions): Promise<PikgInspection>;
export declare function inspectPikgBlob(blob: Blob, options?: PikgInspectOptions): Promise<PikgInspection>;
/** Read and check a whole package from any random-access source; nothing is written anywhere. */
export declare function inspectPikgSource(source: PikgSource, options?: PikgInspectOptions): Promise<PikgInspection>;
/** Check an AIWS bundle the way the AI Workspace library does (digests, component.json, the templates' shape, snapshot,
 * digest and required controls, no file outside a control, a template or the manifest). */
export declare function verifyAiwsFiles(files: Map<string, Uint8Array>): Promise<Record<string, unknown>>;
export declare function verifyAiwsTarGz(tarGz: Uint8Array): Promise<Record<string, unknown>>;
//# sourceMappingURL=reader.d.ts.map