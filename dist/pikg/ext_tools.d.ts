export declare const EXT_TOOLS_APP_TYPE = "ext_tools";
export declare const EXT_TOOLS_MANIFEST_FILE = "ext-manifest.json";
export declare const EXT_TOOLS_MANIFEST_SCHEMA = "buckyos.ext_tools/1";
/** The standard layer's commands (Rust: `EXT_TOOLS_RESERVED_COMMANDS`, `baseline::STANDARD_TOOLS`): `tools/bin` comes first
 * on the PATH, so a package providing one would shadow an Agent's identity and control commands. */
export declare const EXT_TOOLS_RESERVED_COMMANDS: string[];
export interface ExtToolsPlatform {
    name: string;
    key: string;
    selector: Record<string, string>;
}
export declare const EXT_TOOLS_PLATFORMS: ExtToolsPlatform[];
export declare function extToolsPlatformOfKey(key: string): ExtToolsPlatform | undefined;
/** Where one platform gets an online item: the upstream's own archive, and what to do with it once unpacked. */
export interface ExtToolsOnlineSource {
    url: string;
    sha256: string;
    size_bytes: number;
    format: string;
    into?: string;
    rename?: Array<[string, string]>;
    overlay?: string;
}
/** Something a package only declares: a node downloads it from the upstream to `tools/online/<id>/` once the package is
 * installed. A platform without an entry has no such item. */
export interface ExtToolsOnlineItem {
    id: string;
    version: string;
    desc?: string;
    license?: string;
    auto?: boolean;
    platforms: Record<string, ExtToolsOnlineSource>;
}
export interface ExtToolsManifest {
    schema: string;
    id: string;
    version: string;
    requires: Array<{
        id: string;
        version: string;
    }>;
    conflicts: string[];
    object_extensions?: string;
    provides: Array<{
        command: string;
        version_probe: string;
        smoke?: string;
        needs?: string[];
    }>;
    platforms: string[];
    size_bytes?: Record<string, number>;
    license?: string;
    desc?: string;
    online?: ExtToolsOnlineItem[];
}
export declare const EXT_TOOLS_ONLINE_FORMATS: string[];
/** The manifest's own rules (`buckyos.ext_tools/1`, doc/pikg/format.md §5), each problem one line. */
export declare function extToolsManifestErrors(value: unknown): string[];
export declare function parseExtToolsManifest(bytes: Uint8Array): ExtToolsManifest;
/** A payload's tree, from a directory or from its tar: the regular files, as `pikg build` would archive them. */
export interface ExtToolsPayloadTree {
    files: Map<string, {
        executable: boolean;
    }>;
    directories: Set<string>;
    /** The contents of the small files under `bin/`. */
    launchers: Map<string, Uint8Array>;
}
/** What is wrong with a payload of `platform`: its layout, a launcher for every command it provides and for nothing
 * else, the smoke scripts, and launchers that only name paths of the machine that built them. */
export declare function extToolsPayloadErrors(manifest: ExtToolsManifest, platform: string, tree: ExtToolsPayloadTree, buildPaths?: string[]): string[];
/** Check one payload of an `ext_tools` package (a tar.gz stream, never held whole) and return its manifest. */
export declare function verifyExtToolsPayload(gzip: ReadableStream<Uint8Array>, key: string, appDoc: Record<string, unknown>): Promise<ExtToolsManifest>;
//# sourceMappingURL=ext_tools.d.ts.map