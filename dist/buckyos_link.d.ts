/**
 * BuckyOS links: whether an address is a page of a Zone that a card can stand for, and what the card shows. MessageHub
 * shows one under a message's link (buckyos notepads/site-group-trip-story-todo.md T1); HomeStation posts and AI
 * Workspace rich text can do the same. Only the address is read, nothing is fetched: the title is the link's own text,
 * else a name the address carries, else a default of its kind. An address it does not know is `null`: show the plain
 * link.
 *
 * What it knows, each in the form the Zone writes it:
 * - `workspace`: an AI Workspace's own origin, `https://aiws-<label>.<zone>/<workspace slug>[/<surface slug>?id=…]`, the
 *   label being the workspace id without `ws_` (aiworkspace `core/src/id.rs`, Desktop `app/aiworkspace/links.ts`). Its
 *   API paths (`/kapi/…`, `/assets/…`) are not pages and are not recognized.
 * - `file_share`: a link share of Files, `https://share.<zone>/s/<token>[/d/…]` (nfs_server `share/`).
 * - `share_invite`: an invitation to a shared resource, `https://<zone>/sso/share/inv-<id>` (Control Panel
 *   `resource.share.issue`: group invitations, Workspace shares), and a share entry `/sso/entry?service=…&entry=…`.
 * - `agent_browser`: the Desktop link to an Agent's browser, `https://<zone>/?agent_browser=<agent>[&mode=…][&url=…]…`
 *   (Desktop `app/agent-browser/launch.ts`).
 * - `app`: an App's page on the Zone root, `/?open-app=<app>&path=…` (`systemOpenAppUrl`); `/app/<app><path>`
 *   (`systemAppUrl`), only on a Zone the caller names because the path is common elsewhere; and
 *   `buckyos://app.open?v=1&zone=…&app=…` (`formatAppOpenUrl`).
 *
 * The Desktop of a Zone also answers on `sys.<zone>`: a Desktop page there belongs to `<zone>`.
 *
 * Not yet: jump links `https://jump.buckyos.org/go/<action>#v=1&…` and `buckyos://<action>` calls other than
 * `app.open` (buckyos notepads/buckyos-scheme-jump-todo.md U1/U2). They name an action rather than a Zone; they join
 * here as kinds of their own, read from the action table of the planned `buckyos/invoke` module, once that exists.
 */
import { type AppOpenRequest } from './open_app';
export type BuckyosLinkKind = 'workspace' | 'file_share' | 'share_invite' | 'agent_browser' | 'app';
/** What the card's icon shows; a caller maps it to its own icons. */
export type BuckyosLinkIcon = 'workspace' | 'file' | 'invite' | 'browser' | 'app';
export interface BuckyosLinkOpen {
    /** Opens it in a browser tab: the link itself, or for a `buckyos://` address the page that opens it on its Zone. */
    url: string;
    /**
     * `desktop`: a page of the current Zone's Desktop; a Desktop opens `app` in a window of its own instead of loading
     * `url`, and falls back to `url` when it cannot. `tab`: `url` in a new tab.
     */
    target: 'desktop' | 'tab';
    /** With `desktop`: the App and its page, a request of the current Zone. */
    app?: Omit<AppOpenRequest, 'zone'>;
}
export interface BuckyosLink {
    kind: BuckyosLinkKind;
    icon: BuckyosLinkIcon;
    title: string;
    /**
     * `text`: the link's text. `address`: a name the address carries (a workspace's slug, an App id, the site an Agent's
     * browser opens). `kind`: the English default of the kind, which a caller with words of its own replaces.
     */
    titleFrom: 'text' | 'address' | 'kind';
    /** The Zone it belongs to: its host name in lower case, without a port and without the `sys.` of a Desktop host. */
    zoneHost: string;
    /** Whether that is the current Zone (`currentZoneHost`). */
    currentZone: boolean;
    open: BuckyosLinkOpen;
    /** `workspace`: the workspace id, `ws_<label>`. */
    workspaceId?: string;
    /** `agent_browser`: the Agent named (AgentId or DID); without one the Desktop opens the browser used last. */
    agent?: string;
    /** `app`: the App id. */
    appId?: string;
    /** `share_invite`: the invitation id (`inv-…`), or the entry of a `/sso/entry` link. */
    inviteId?: string;
}
export interface BuckyosLinkOptions {
    /** The text the link is shown with, such as a Markdown link's label. The address written out counts as no text. */
    text?: string;
    /**
     * The current Zone's host (a `sys.` prefix and a port are ignored). Its Desktop pages open in the Desktop, and a
     * relative address resolves against it unless `base` is given.
     */
    currentZoneHost?: string;
    /** Other Zones the caller knows, such as its contacts' Zones: their `/app/<app>` pages are recognized too. */
    knownZoneHosts?: string[];
    /** What a relative address (`/?agent_browser=…`) is relative to. */
    base?: string;
}
/**
 * The card for a BuckyOS link, or `null` when `address` is not one (a caller then shows the plain link). Takes an
 * `http(s)` address, a `buckyos://app.open` address, or with `base` / `currentZoneHost` a relative one.
 */
export declare function recognizeBuckyosLink(address: string, options?: BuckyosLinkOptions): BuckyosLink | null;
//# sourceMappingURL=buckyos_link.d.ts.map