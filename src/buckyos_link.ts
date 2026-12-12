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

import { isAppPath, parseAppOpenUrl, parseSystemOpenApp, readAppOpenRequest, systemOpenAppUrl, type AppOpenRequest } from './open_app'

export type BuckyosLinkKind = 'workspace' | 'file_share' | 'share_invite' | 'agent_browser' | 'app'

/** What the card's icon shows; a caller maps it to its own icons. */
export type BuckyosLinkIcon = 'workspace' | 'file' | 'invite' | 'browser' | 'app'

export interface BuckyosLinkOpen {
  /** Opens it in a browser tab: the link itself, or for a `buckyos://` address the page that opens it on its Zone. */
  url: string
  /**
   * `desktop`: a page of the current Zone's Desktop; a Desktop opens `app` in a window of its own instead of loading
   * `url`, and falls back to `url` when it cannot. `tab`: `url` in a new tab.
   */
  target: 'desktop' | 'tab'
  /** With `desktop`: the App and its page, a request of the current Zone. */
  app?: Omit<AppOpenRequest, 'zone'>
}

export interface BuckyosLink {
  kind: BuckyosLinkKind
  icon: BuckyosLinkIcon
  title: string
  /**
   * `text`: the link's text. `address`: a name the address carries (a workspace's slug, an App id, the site an Agent's
   * browser opens). `kind`: the English default of the kind, which a caller with words of its own replaces.
   */
  titleFrom: 'text' | 'address' | 'kind'
  /** The Zone it belongs to: its host name in lower case, without a port and without the `sys.` of a Desktop host. */
  zoneHost: string
  /** Whether that is the current Zone (`currentZoneHost`). */
  currentZone: boolean
  open: BuckyosLinkOpen
  /** `workspace`: the workspace id, `ws_<label>`. */
  workspaceId?: string
  /** `agent_browser`: the Agent named (AgentId or DID); without one the Desktop opens the browser used last. */
  agent?: string
  /** `app`: the App id. */
  appId?: string
  /** `share_invite`: the invitation id (`inv-…`), or the entry of a `/sso/entry` link. */
  inviteId?: string
}

export interface BuckyosLinkOptions {
  /** The text the link is shown with, such as a Markdown link's label. The address written out counts as no text. */
  text?: string
  /**
   * The current Zone's host (a `sys.` prefix and a port are ignored). Its Desktop pages open in the Desktop, and a
   * relative address resolves against it unless `base` is given.
   */
  currentZoneHost?: string
  /** Other Zones the caller knows, such as its contacts' Zones: their `/app/<app>` pages are recognized too. */
  knownZoneHosts?: string[]
  /** What a relative address (`/?agent_browser=…`) is relative to. */
  base?: string
}

const DEFAULT_TITLES: Readonly<Record<BuckyosLinkKind, string>> = {
  workspace: 'AI Workspace',
  file_share: 'Shared files',
  share_invite: 'Invitation',
  agent_browser: 'Agent browser',
  app: 'App',
}

const ICONS: Readonly<Record<BuckyosLinkKind, BuckyosLinkIcon>> = {
  workspace: 'workspace',
  file_share: 'file',
  share_invite: 'invite',
  agent_browser: 'browser',
  app: 'app',
}

const MAX_ADDRESS = 8192
/** `aiws-<label>.<zone>`: the gateway folds `^aiws-[a-z0-9]+$` onto the aiworkspace service. */
const WORKSPACE_HOST = /^aiws-([a-z0-9]+)\.(.+)$/
const SHARE_HOST = /^share\.(.+)$/
/** The token is the base64url of an HMAC (43 characters); a shorter one is accepted for test Zones. */
const SHARE_PATH = /^\/s\/[A-Za-z0-9_-]{8,128}(?:\/|$)/
const INVITE_PATH = /^\/sso\/share\/(inv-[A-Za-z0-9_-]{1,128})\/?$/
const APP_PAGE_PATH = /^\/app\/([^/]+)(\/.*)?$/
/** First path segments the gateway routes elsewhere on every host: no Workspace page. */
const NON_PAGE_SEGMENTS = new Set(['kapi', 'api', 's3', 'bucket', 'ndm', 'nfs', 'assets'])
/** A workspace slug as the service writes it (`pub_name`); `workspace` is the one it falls back to. */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const AGENT_BROWSER_APP = 'agent-browser'

/** A host as a Zone host: lower case, without a port, a trailing dot or the `sys.` of a Desktop host. */
function zoneHostOf(value: string | undefined): string {
  let host = (value ?? '').trim().toLowerCase()
  if (!host) return ''
  if (host.includes('://')) {
    try { host = new URL(host).host } catch { return '' }
  }
  host = host.replace(/:\d+$/, '').replace(/\.$/, '')
  return host.startsWith('sys.') ? host.slice(4) : host
}

/** The text without the address written out in it: `https://a.b/c`, `a.b/c` and `a.b/c/` are all the address. */
function titleText(text: string | undefined, addresses: string[]): string | undefined {
  const value = text?.replace(/\s+/g, ' ').trim()
  if (!value) return undefined
  const bare = (s: string) => s.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/+$/, '').toLowerCase()
  const forms = new Set<string>()
  for (const address of addresses) {
    forms.add(bare(address))
    try { forms.add(bare(decodeURI(address))) } catch { /* not percent-encoded text */ }
  }
  return forms.has(bare(value)) ? undefined : value
}

function decoded(segment: string): string | undefined {
  try { return decodeURIComponent(segment) } catch { return undefined }
}

/** The page inside an App that `/app/<app><rest>` shows, as `OpenAppRequest.path` (the inverse of `systemAppUrl`). */
function appPagePath(rest: string | undefined, url: URL): string | undefined {
  const path = `${rest ?? ''}${url.search}${url.hash}`
  if (!path) return undefined
  return path.startsWith('/') ? path : `/${path}`
}

/** The agent-browser App's own page for the Desktop link: `agent_browser` names the Agent there as `agent`. */
function agentBrowserPath(params: URLSearchParams): string {
  const rest = new URLSearchParams(params)
  const agent = rest.get('agent_browser')
  for (const name of ['agent_browser', 'agent', 'group']) rest.delete(name)
  const query = new URLSearchParams(agent ? { agent } : {})
  rest.forEach((value, name) => query.append(name, value))
  const search = query.toString()
  return search ? `/?${search}` : '/'
}

function siteOf(address: string | null): string | undefined {
  if (!address) return undefined
  try {
    const url = new URL(address)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.hostname.replace(/^www\./, '') || undefined : undefined
  } catch {
    return undefined
  }
}

interface Found {
  kind: BuckyosLinkKind
  zoneHost: string
  /** A title the address carries. */
  name?: string
  /** The App window a Desktop of this Zone opens it in. */
  app?: Omit<AppOpenRequest, 'zone'>
  details?: Pick<BuckyosLink, 'workspaceId' | 'agent' | 'appId' | 'inviteId'>
}

function readWebAddress(url: URL, knownZones: Set<string>): Found | null {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (url.username || url.password) return null
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '')

  const workspace = WORKSPACE_HOST.exec(hostname)
  if (workspace) {
    const first = decoded(url.pathname.split('/')[1] ?? '') ?? ''
    if (NON_PAGE_SEGMENTS.has(first)) return null
    const name = SLUG.test(first) && first !== 'workspace' ? first : undefined
    return { kind: 'workspace', zoneHost: workspace[2], name, details: { workspaceId: `ws_${workspace[1]}` } }
  }

  const share = SHARE_HOST.exec(hostname)
  if (share && SHARE_PATH.test(url.pathname)) return { kind: 'file_share', zoneHost: share[1] }

  // The pages of a Zone's Desktop, which answers on the Zone host and on `sys.<zone>`.
  const zoneHost = hostname.startsWith('sys.') ? hostname.slice(4) : hostname
  const params = url.searchParams
  const invite = INVITE_PATH.exec(url.pathname)
  if (invite) return { kind: 'share_invite', zoneHost, details: { inviteId: invite[1] } }
  if (url.pathname === '/sso/entry' && params.get('service') && params.get('entry')) {
    return { kind: 'share_invite', zoneHost, details: { inviteId: params.get('entry')! } }
  }
  if (url.pathname === '/' && params.has('agent_browser')) {
    const agent = params.get('agent_browser') || undefined
    const path = agentBrowserPath(params)
    return {
      kind: 'agent_browser', zoneHost, name: siteOf(params.get('url')), details: agent ? { agent } : {},
      app: isAppPath(path) ? { app: AGENT_BROWSER_APP, path } : undefined,
    }
  }
  if (url.pathname === '/' && params.has('open-app')) {
    const request = parseSystemOpenApp(params)
    return request ? { kind: 'app', zoneHost, name: request.app, details: { appId: request.app }, app: request } : null
  }
  const page = APP_PAGE_PATH.exec(url.pathname)
  if (page && knownZones.has(zoneHost)) {
    const app = decoded(page[1])
    const path = appPagePath(page[2], url)
    const request = app ? readAppOpenRequest(path === undefined ? { app } : { app, path }) : undefined
    return request ? { kind: 'app', zoneHost, name: request.app, details: { appId: request.app }, app: request } : null
  }
  return null
}

/**
 * The card for a BuckyOS link, or `null` when `address` is not one (a caller then shows the plain link). Takes an
 * `http(s)` address, a `buckyos://app.open` address, or with `base` / `currentZoneHost` a relative one.
 */
export function recognizeBuckyosLink(address: string, options: BuckyosLinkOptions = {}): BuckyosLink | null {
  const raw = (address ?? '').trim()
  if (!raw || raw.length > MAX_ADDRESS) return null
  const current = zoneHostOf(options.currentZoneHost)
  const knownZones = new Set([current, ...(options.knownZoneHosts ?? []).map(zoneHostOf)].filter(Boolean))

  let found: Found | null
  let href: string
  if (/^buckyos:/i.test(raw)) {
    const link = parseAppOpenUrl(raw)
    if (!link) return null
    const request = { app: link.app, ...(link.path !== undefined ? { path: link.path } : {}), ...(link.window !== undefined ? { window: link.window } : {}) }
    href = systemOpenAppUrl(`https://${link.zoneHost}`, request)
    found = { kind: 'app', zoneHost: zoneHostOf(link.zoneHost), name: link.app, details: { appId: link.app }, app: request }
  } else {
    let url: URL
    try {
      const base = options.base || (current ? `https://${current}` : undefined)
      url = base ? new URL(raw, base) : new URL(raw)
    } catch {
      return null
    }
    found = readWebAddress(url, knownZones)
    href = url.href
  }
  if (!found || !found.zoneHost) return null

  const currentZone = !!current && found.zoneHost === current
  const text = titleText(options.text, [raw, href])
  return {
    kind: found.kind,
    icon: ICONS[found.kind],
    title: text ?? found.name ?? DEFAULT_TITLES[found.kind],
    titleFrom: text ? 'text' : found.name ? 'address' : 'kind',
    zoneHost: found.zoneHost,
    currentZone,
    open: currentZone && found.app ? { url: href, target: 'desktop', app: found.app } : { url: href, target: 'tab' },
    ...found.details,
  }
}
