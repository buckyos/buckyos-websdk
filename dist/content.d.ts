export { extensionOf, heifImageSize, isoBoxes, mediaTypeFromExtension, sniffMagic, stripMediaTypeParams, TEXT_CODE_EXTENSIONS } from './content_mime';
export type { IsoBox } from './content_mime';
export { googleMapsPoint, isGoogleMapsUrl, PLACE_SCHEMA, recognizeShare, type SharedText } from './share_recognize';
/**
 * A content reference that may cross App boundaries. An `object-id` with `innerPath` names a member of an archive
 * object (`/archive/<member path>`): it is as fixed as the object itself.
 */
export type TransferableContentRef = {
    kind: 'cyfs-path';
    path: string;
    version?: string;
} | {
    kind: 'object-id';
    objectId: string;
    innerPath?: string;
    version?: string;
};
/** `/archive` or `/archive/<segments>`: every segment a valid name, no trailing slash. */
export declare function isArchiveInnerPath(value: unknown): value is string;
/** Inverse of `contentRefString` for `obj://` values. */
export declare function parseObjRefString(value: string): TransferableContentRef | undefined;
export type TransferableSessionContext = {
    kind: 'single';
} | {
    kind: 'container';
    container: TransferableContentRef;
    current: TransferableContentRef;
    sort?: unknown;
    navigation?: 'wrap' | 'bounded';
} | {
    kind: 'list';
    sessionId?: string;
    version?: string;
    items: Array<{
        id?: string;
        source: TransferableContentRef;
        title?: string;
    }>;
    currentIndex: number;
    navigation?: 'wrap' | 'bounded';
};
export interface OpenRequest {
    requestId: string;
    source: TransferableContentRef;
    session?: TransferableSessionContext;
    mode?: 'view' | 'edit';
    origin?: {
        appInstanceId?: string;
        windowId?: string;
        hostContext?: string;
    };
}
export type ContentOpenTarget = 'default' | 'preview' | 'chooser';
export interface ContentHints {
    name?: string;
    mime?: string;
    size?: number;
    /**
     * Which document format the object named by the request's `object-id` holds, with its version (`binder.page.v1`).
     * It only chooses among handlers that declare a `schema`; whoever opens the object checks what it really holds.
     */
    schema?: string;
}
export declare function readContentHints(value: unknown): ContentHints;
export interface ContentSelector {
    objType?: string | string[];
    mime?: string | string[];
    schema?: string | string[];
    ext?: string[];
    maxSize?: number;
}
export interface ContentDescriptor {
    source: TransferableContentRef;
    objType?: string;
    mime?: string;
    schema?: string;
    ext?: string;
    name?: string;
    size?: number;
}
/** What a selector looks at. Shared text and links have no source, only these. */
export type ContentTraits = Omit<ContentDescriptor, 'source'>;
export interface OpenBinding {
    entry: {
        type: 'web';
        path: string;
    } | {
        type: 'builtin';
        target: string;
    };
    modes?: Array<'view' | 'edit'>;
    fidelity?: 'full' | 'partial';
    window?: 'reuse' | 'new';
    multiSource?: boolean;
    priority?: number;
}
/** What a handler does with content. `open` shows one item, `share` takes what the user shares with it. */
export type ContentIntent = 'open' | 'share';
export interface ContentHandlerEntry {
    provider: 'app' | 'system';
    app_instance_id?: string;
    app_doc_object_id?: string;
    app_version?: string;
    handler_id: string;
    handler_version: number;
    selectors: ContentSelector[];
    intents: Partial<Record<ContentIntent, OpenBinding>>;
    permissions?: string[];
    enabled: boolean;
    registered_at?: number;
}
export interface ContentRegistry {
    schema_version: 1;
    updated_at?: number;
    handlers: Record<string, ContentHandlerEntry>;
}
export interface ContentDefaults {
    schema_version: 1;
    defaults: {
        open?: Record<string, string>;
    };
    disabled: string[];
}
export interface HandlerPlan {
    handlerKey: string;
    handlerRef: string;
    appInstanceId?: string;
    appDocObjectId?: string;
    handlerVersion: number;
    intent: ContentIntent;
    binding: OpenBinding;
    matched: {
        selector: ContentSelector;
        specificity: number;
    };
    reason: 'user-default' | 'system-default' | 'ranked';
}
export declare const previewHandler: ContentHandlerEntry;
export declare const emptyDefaults: () => ContentDefaults;
export declare const contentRefString: (ref: TransferableContentRef) => string;
export declare function isTransferableRef(value: unknown): value is TransferableContentRef;
export declare function isOpenRequest(value: unknown): value is OpenRequest;
export declare function isTransferableSession(value: unknown): value is TransferableSessionContext;
export declare function contentDescriptor(source: TransferableContentRef, hints?: ContentHints): ContentDescriptor;
export declare function matchSelector(s: ContentSelector, d: ContentTraits): number;
/** The best selector for each of `items`, and of those the one that fits worst; undefined when an item has none. */
export declare function matchSelectors(selectors: ContentSelector[], items: ContentTraits[]): HandlerPlan['matched'] | undefined;
/**
 * The handlers that can take the content, best first. For `share`, `descriptor` is what `shareTraits` says about each
 * item: a handler has to take all of them, and several only with `multiSource`. Users set no default for `share`.
 * For `open` an App is one choice, shown by its name: of its handlers only the best is listed.
 */
export declare function resolveContentHandlers(registry: ContentRegistry, defaults: ContentDefaults, descriptor: ContentDescriptor | ContentTraits | ContentTraits[], intent?: ContentIntent, _host?: unknown, availableApps?: Iterable<string>): HandlerPlan[];
export declare function parentSource(source: TransferableContentRef): TransferableContentRef | undefined;
export declare function encodeSession(session: TransferableSessionContext | undefined, source: TransferableContentRef): string;
export declare function expandOpenPath(path: string, request: OpenRequest, modes?: Array<'view' | 'edit'>): string;
export interface SystemOpenRequest {
    request: Omit<OpenRequest, 'requestId'>;
    target: ContentOpenTarget;
    hints: ContentHints;
    /** AppId of the App asking the system to open this content; its own handlers are not offered back to it. */
    from?: string;
}
export declare function systemOpenUrl(systemOrigin: string, open: SystemOpenRequest): string;
export declare function parseSystemOpen(params: URLSearchParams): SystemOpenRequest | undefined;
/** Whether a handler belongs to the App identified by `appId` (an AppId, or an AppInstanceId `<appId>@<owner>`). */
export declare const handlerOfApp: (plan: Pick<HandlerPlan, 'appInstanceId'>, appId: string) => boolean;
export declare class ContentRegistryClient {
    private config;
    private userId;
    registry: ContentRegistry;
    defaults: ContentDefaults;
    updatedAt: number;
    private listeners;
    constructor(config: {
        get(key: string): Promise<{
            value: string;
        }>;
        set(key: string, value: string): Promise<unknown>;
    }, userId: string);
    refresh(): Promise<void>;
    setDefault(intent: 'open', selector: string, handlerKey: string | null): Promise<void>;
    setEnabled(key: string, enabled: boolean): Promise<void>;
    onChanged(cb: () => void): () => void;
    private persist;
}
/** The system file picker (`sysdlg/select`): one dialog for choosing files, a folder, or where to save. */
export declare const SELECT_DIALOG_PATH: "sysdlg/select";
export interface SelectDialogParams {
    /** open: choose existing files; folder: choose one folder; save: choose a folder and a file name. Defaults to open. */
    mode?: 'open' | 'folder' | 'save';
    title?: string;
    confirmLabel?: string;
    /** Where to start. A folder is opened; a file opens its folder with the file selected. Only `cyfs-path`. */
    start?: TransferableContentRef;
    /** open: allow several items. */
    multiple?: boolean;
    /** open with `multiple`: the most items that can be chosen (1–500, default 100). */
    limit?: number;
    /** open: an item is selectable when it matches any of these (at most 16). */
    accept?: ContentSelector[];
    /** folder: only a folder that can be written to. */
    writable?: boolean;
    /** folder: also let this App read the folder as itself, for work that goes on while the user is away. The dialog says
     * so before the user confirms. `list`: names, sizes and times; `read`: contents too. `ttl` in seconds, 30 days when
     * omitted, at most 365 days. The folder must be in the Zone. */
    grant?: {
        ops?: ('list' | 'read')[];
        ttl?: number;
    };
    /** folder, save: folders that cannot be the target, with everything below them (at most 1000; only `cyfs-path`). */
    exclude?: TransferableContentRef[];
    /** save: the suggested file name. */
    suggestedName?: string;
    /** open, folder: also allow files or a folder from this device. Defaults to false (Zone content only). */
    allowLocal?: boolean;
}
/** A file or folder in the Zone. */
export interface ZoneContent {
    origin: 'zone';
    kind: 'file' | 'folder';
    /** The reference the user chose. A `cyfs-path` follows later changes of the file. */
    source: TransferableContentRef;
    /** The object ID of the content at the moment of confirmation, when it is known. */
    objId?: string;
    hints: ContentHints;
}
/** A file from this device. */
export interface LocalFile {
    origin: 'local';
    kind: 'file';
    file: File;
    hints: ContentHints;
}
/** A folder from this device: every file below it, each with its path relative to (and starting with) the folder. */
export interface LocalFolder {
    origin: 'local';
    kind: 'folder';
    name: string;
    files: Array<{
        file: File;
        relativePath: string;
    }>;
}
export type SelectedContent = ZoneContent | LocalFile | LocalFolder;
/** What the App got with a folder: `capId` goes into `NfspClientOptions.grant`. The user can take it back at any time. */
export interface FolderGrant {
    capId: string;
    ops: ('list' | 'read')[]; /** Unix seconds. */
    expiresAt: number;
}
export type SelectDialogResult = {
    action: 'selected';
    items: SelectedContent[];
    grant?: FolderGrant;
} | {
    action: 'save';
    parent: TransferableContentRef;
    name: string;
    overwrite: boolean;
} | {
    action: 'cancelled';
};
export type SystemDialogErrorCode = 'unsupported' | 'invalid_params' | 'busy' | 'closed' | 'load_failed' | 'protocol';
export declare const SYSTEM_DIALOG_ERROR_CODES: readonly SystemDialogErrorCode[];
/** A system dialog could not be shown or did not complete. Cancelling is a normal result, not this error. */
export declare class SystemDialogError extends Error {
    code: SystemDialogErrorCode;
    constructor(code: SystemDialogErrorCode, message?: string);
}
/** Checks a Zone item that crossed a window or App boundary and returns a clean copy, or undefined when it is not valid. */
export declare function readZoneContent(value: unknown): ZoneContent | undefined;
/**
 * Checks a result that crossed a window boundary and returns a clean copy, or undefined when its shape is not valid.
 * Items of one result share an origin; items from this device are only valid when the caller asked for `allowLocal`,
 * and the one folder of a request with `grant` always comes with it.
 */
export declare function readSelectDialogResult(value: unknown, options?: {
    allowLocal?: boolean;
    grant?: boolean;
}): SelectDialogResult | undefined;
/** The system share dialog (`sysdlg/share`): the user hands content of an App to people or to another App. */
export declare const SHARE_DIALOG_PATH: "sysdlg/share";
/**
 * What an App may offer: a file or folder of the user, as it is now; a File or Dir object the App brought into this Zone;
 * one version of a key in its own bucket; or 1 to 9 pictures (File objects, as for `object-id`) that belong together, in
 * their order. An object must consist of standard Files and Dirs only. An older Zone rejects `images` with
 * `invalid_params`.
 */
export type ShareDialogSource = {
    kind: 'cyfs-path';
    path: string;
} | {
    kind: 'object-id';
    objectId: string;
} | {
    kind: 'images';
    objectIds: string[];
} | {
    kind: 'bucket';
    bucketId: string;
    key: string;
    version: number;
};
export interface ShareDialogParams {
    source: ShareDialogSource;
    /** The name people see. At most 200 characters. */
    title?: string;
    /** Words for a post or a message; the user can change them there. At most 5000 characters. */
    caption?: string;
    /** Where the dialog starts. The user can still choose something else. */
    preferred?: 'link' | 'messagehub' | 'homestation';
}
/** What the App learns: that a link was made or the content was handed to another App, not to whom or what came of it. */
export type ShareDialogResult = {
    action: 'link' | 'handed_off';
    shareId: string;
} | {
    action: 'cancelled';
};
/** Checks a result that crossed a window boundary; undefined when its shape is not valid. */
export declare function readShareDialogResult(value: unknown): ShareDialogResult | undefined;
/** Structured data that was recognized in an item, by its schema. */
export interface TypedData {
    schema: string;
    value: Record<string, unknown>;
}
export type ShareText = {
    kind: 'text';
    text: string;
    data?: TypedData;
};
/** `text`: what was shared with the link, besides its title. */
export type ShareLink = {
    kind: 'link';
    url: string;
    title?: string;
    text?: string;
    data?: TypedData;
};
export interface ShareFileInfo {
    kind: 'file';
    name: string;
    mime: string;
    size: number;
    data?: TypedData;
}
/** `read` gives the file as if the user had picked it. It fails with a `ShareError` once the share has ended. */
export type ShareItem = ShareText | ShareLink | (ShareFileInfo & {
    read(): Promise<File>;
});
/** What an App gets (`AppFrameClient`'s `onShare`): the content, for the user to confirm in the App. */
export interface ShareRequest {
    requestId: string;
    /** The handler the user chose (its `handler_id`), or the entry of a workspace's `share_targets`. */
    handlerId: string;
    items: ShareItem[];
    /** The name of the App it came from, to show only: nothing vouches for it. */
    origin?: {
        app?: string;
    };
}
/** A shared file on its way to the App: `url` is an address of the App's own origin that the client answers itself. */
export type ShareMessageItem = ShareText | ShareLink | (ShareFileInfo & {
    url: string;
});
/** A `ShareRequest` as it travels in `frame.init.share` and `frame.share`. */
export interface ShareMessage extends Omit<ShareRequest, 'items'> {
    items: ShareMessageItem[];
}
export type ShareStatus = 'done' | 'canceled';
export declare const SHARE_LIMITS: {
    readonly items: 20;
    readonly textBytes: number;
    readonly url: 4096;
    readonly title: 300;
    readonly dataBytes: number;
};
/** Where the client serves the files of a share, on the origin of the page it gave them to: `<prefix><id>/<index>`. */
export declare const SHARE_FILE_PREFIX = "/.buckyos/share/";
/** `unsupported`: the App does not take shares; `expired`: the share has ended; `failed`: the file could not be read. */
export type ShareErrorCode = 'unsupported' | 'expired' | 'failed';
export declare class ShareError extends Error {
    code: ShareErrorCode;
    constructor(code: ShareErrorCode, message?: string);
}
export declare function isShareUrl(value: unknown): value is string;
/** Checks a share that crossed a window or App boundary and returns a clean copy, or undefined when it is not valid. */
export declare function readShareMessage(value: unknown): ShareMessage | undefined;
/** What selectors see of a shared item: text is `text/plain`, a link `text/uri-list`, a file its own type and `cyfile`. */
export declare function shareTraits(item: ShareText | ShareLink | ShareFileInfo): ContentTraits;
//# sourceMappingURL=content.d.ts.map