import { formatAppOpenUrl, parseAppOpenUrl, parseBuckyosUrl, systemAppUrl } from './open_app'

export const DEFAULT_JUMP_BASE_URL = 'https://jump.buckyos.org'
export const JUMP_ACTION_PATHS = Object.freeze({
  'app.install': '/sysdlg/app_installer',
  'file.saveas': '/sysdlg/saveas',
})
export type DialogAction = keyof typeof JUMP_ACTION_PATHS
export type InvokeAction = DialogAction | 'app.open' | 'dialog.open' | 'share.open' | 'owner.reset'
type Params = Record<string, string>
export interface Invocation {
  action: InvokeAction
  params: Params
  targetHost?: string
}
export interface JumpOptions {
  targetHost?: string
  jumpBase?: string
}

const encoder = new TextEncoder()
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid BuckyOS invocation')
}
function bounded(value: string, max = 8192) {
  check(typeof value === 'string' && !/[\u0000-\u001f\u007f\ufffd]/.test(value) && encoder.encode(value).length <= max)
  return value
}
export function normalizeZoneHostname(input: string): string | null {
  if (typeof input !== 'string') return null
  const host = input.trim().toLowerCase().replace(/\.$/, '')
  if (!host.includes('.') || host.length > 253 || !/^[a-z0-9.-]+$/.test(host)) return null
  if (host.split('.').some(label => !label || label.length > 63 || label.startsWith('-') || label.endsWith('-'))) return null
  try { return new URL('https://' + host).hostname === host ? host : null } catch { return null }
}
function zoneHost(value: string) {
  const host = normalizeZoneHostname(value)
  check(host && !/^(jump|share)\./.test(host) && host !== 'buckyos.org' && !/^sys\.(jump|share|sys)\./.test(host))
  return host
}
export function isDialogAction(action: string): action is DialogAction {
  return Object.prototype.hasOwnProperty.call(JUMP_ACTION_PATHS, action)
}
function fields(query: URLSearchParams): Params {
  const result: Params = Object.create(null)
  query.forEach((value, key) => {
    check(!(key in result))
    result[key] = bounded(value)
  })
  return result
}
function only(p: Params, allowed: string[]) {
  check(Object.keys(p).every(k => allowed.includes(k)))
}
function webUrl(value: string) {
  check(/^https?:\/\/[^/\\\s]/i.test(bounded(value, 4096)) && !value.includes('\\'))
  const url = new URL(value)
  check(!url.username && !url.password && url.hostname)
}
export function dialogParams(action: string, source: URLSearchParams): Params {
  const p = fields(source)
  check(isDialogAction(action))
  if (action === 'app.install') {
    only(p, ['identifier', 'ref'])
    const id = bounded(p.identifier, 4096).trim()
    check(id && !/^(?:[/{]|pikg-stage-)/.test(id) && !(id.startsWith('eyJ') && id.split('.').length === 3))
    if (p.ref !== undefined) check(bounded(p.ref, 2048).trim())
  } else {
    only(p, ['url', 'name', 'page_url'])
    webUrl(p.url)
    if (p.page_url !== undefined) webUrl(p.page_url)
    if (p.name !== undefined) check(bounded(p.name, 200).trim() && !/[/\\]|^\.{1,2}$/.test(p.name))
  }
  return p
}
export function zoneActionUrl(hostname: string, action: string): string | null {
  if (!isDialogAction(action)) return null
  try { return `https://${zoneHost(hostname)}${JUMP_ACTION_PATHS[action]}` } catch { return null }
}
export function zoneDialogUrl(host: string, action: string, params: Params): string {
  const base = zoneActionUrl(host, action)
  check(base)
  const query = new URLSearchParams(params)
  for (const key of ['zone', 'v', 'choose']) query.delete(key)
  dialogParams(action, query)
  return bounded(base + '?' + query)
}
function decode(raw: string): Invocation {
  check(!bounded(raw).includes('#') && /^buckyos:\/\/[a-z0-9.-]+\/?\?/.test(raw))
  const parsed = parseBuckyosUrl(raw)
  check(parsed?.version === 1)
  const { action, params } = parsed
  const { v, ...p } = fields(params)
  check(v === '1')
  if (isDialogAction(action)) {
    const { zone, choose, ...data } = p
    if (zone !== undefined) zoneHost(zone)
    check(choose === undefined || choose === '1')
    dialogParams(action, new URLSearchParams(data))
    return { action, params: p }
  }
  const { zone, ...data } = p
  const targetHost = zoneHost(zone)
  switch (action) {
    case 'app.open': {
      only(data, ['app', 'path', 'window'])
      check(parseAppOpenUrl(raw) && !/^\.{1,2}$/.test(data.app))
      const path = bounded(data.path ?? '/', 4096).split(/[?#]/)[0]
      check(!path.includes('\\') && !path.split('/').some(part => /^(?:\.|%2e){1,2}$/i.test(part)))
      bounded(data.window ?? '', 512)
      break
    }
    case 'share.open':
      only(data, ['token'])
      check(!targetHost.startsWith('sys.') && data.token && /^[\w-]{1,64}$/.test(data.token))
      break
    case 'owner.reset':
      only(data, [])
      break
    case 'dialog.open': {
      const { intent, direct, ...business } = data
      check(direct === undefined || direct === '1')
      dialogParams(intent, new URLSearchParams(business))
      break
    }
    default: throw new Error('Unsupported action')
  }
  return { action, targetHost, params: data }
}
export function parseInvokeUrl(raw: string): Invocation | undefined {
  try { return decode(raw) } catch { return undefined }
}
export function formatInvokeUrl(action: string, params: Params, targetHost?: string): string {
  let name = action
  let values = params
  if (targetHost !== undefined) {
    check(!('zone' in params) && !('choose' in params))
    const zone = zoneHost(targetHost)
    if (isDialogAction(action)) {
      dialogParams(action, new URLSearchParams(params))
      name = 'dialog.open'
      values = { zone, intent: action, ...params }
    } else values = { zone, ...params }
  }
  check(!('v' in values))
  const query = new URLSearchParams({ v: '1', ...values })
  const raw = `buckyos://${name}?${query}`
  const call = decode(raw)
  if (call.action === 'app.open') {
    const app = formatAppOpenUrl({ zoneHost: call.targetHost!, app: values.app, path: values.path, window: values.window })
    return bounded('buckyos://app.open?' + new URLSearchParams(app.split('?')[1]))
  }
  return raw
}
function publicOrigin(base = DEFAULT_JUMP_BASE_URL) {
  const url = new URL(base)
  check(url.protocol === 'https:' && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash)
  return url.origin
}
export function buildJumpUrl(action: string, params: Params, options: JumpOptions = {}): string {
  const { targetHost, jumpBase } = options
  const raw = formatInvokeUrl(action, params, targetHost)
  if (targetHost === undefined) {
    check(isDialogAction(action))
    return bounded(`${publicOrigin(jumpBase)}/go/${action}#${raw.split('?')[1]}`)
  }
  const host = zoneHost(targetHost)
  const root = zoneHost(host.replace(/^sys\./, ''))
  check(root.length <= 248 && (action !== 'dialog.open' || params.direct === '1'))
  const marker: Params = host === root ? {} : { desktop: 'sys' }
  return bounded(`https://jump.${root}/go/${action}#${new URLSearchParams({ v: '1', ...marker, ...params })}`)
}
export function jumpToInvoke(raw: string, jumpBase?: string): string {
  const match = /^https:\/\/([^/?#]+)\/go\/([a-z0-9.-]+)#([^#]+)$/.exec(bounded(raw))
  check(match)
  const [, host, action, hash] = match
  if ('https://' + host === publicOrigin(jumpBase)) {
    check(isDialogAction(action))
    const link = `buckyos://${action}?${hash}`
    decode(link)
    return link
  }
  check(host.startsWith('jump.') && host !== 'jump.buckyos.org' && !host.startsWith('jump.sys.'))
  const { v, desktop, ...p } = fields(new URLSearchParams(hash))
  check(v === '1' && (desktop === undefined || desktop === 'sys'))
  check(action !== 'dialog.open' || p.direct === '1')
  return formatInvokeUrl(action, p, (desktop ? 'sys.' : '') + host.slice(5))
}
export function invokeToJump(raw: string, jumpBase?: string): string {
  const { action, params, targetHost } = decode(raw)
  if (isDialogAction(action)) return bounded(`${publicOrigin(jumpBase)}/go/${action}#${raw.split('?')[1]}`)
  if (action === 'dialog.open' && !params.direct) {
    const { intent, ...business } = params
    return buildJumpUrl(intent, business, { targetHost })
  }
  return buildJumpUrl(action, params, { targetHost })
}
export function invokeToZoneUrl(raw: string, selectedHost?: string): string {
  const { action, params, targetHost } = decode(raw)
  const host = targetHost ?? zoneHost(selectedHost!)
  switch (action) {
    case 'app.open': return systemAppUrl('https://' + host, { app: params.app, path: params.path })
    case 'share.open': return `https://share.${host}/s/${params.token}`
    case 'owner.reset': return `https://${host}/login#forgot-password`
    case 'dialog.open': {
      const { intent, direct, ...business } = params
      return zoneDialogUrl(host, intent, business) + (direct ? '#direct' : '')
    }
    default: return zoneDialogUrl(host, action, params)
  }
}
export function zoneUrlToInvoke(raw: string): string {
  const url = new URL(bounded(raw))
  check(url.protocol === 'https:' && !url.username && !url.password && !url.port && raw.startsWith(url.origin + url.pathname))
  const { hostname, pathname, search, hash } = url
  if (hostname.startsWith('share.')) {
    const share = /^\/s\/([\w-]+)$/.exec(pathname)
    check(share && !search && !hash)
    return formatInvokeUrl('share.open', { token: share[1] }, hostname.slice(6))
  }
  if (pathname === '/login' && !search && hash === '#forgot-password') return formatInvokeUrl('owner.reset', {}, hostname)
  const app = /^\/app\/([^/]+)(\/.*)?$/.exec(pathname)
  if (app) return formatInvokeUrl('app.open', { app: app[1], path: (app[2] || '/') + search + hash }, hostname)
  const intent = Object.keys(JUMP_ACTION_PATHS).find(a => isDialogAction(a) && JUMP_ACTION_PATHS[a] === pathname)
  check(intent && (!hash || hash === '#direct'))
  return formatInvokeUrl('dialog.open', { intent, direct: '1', ...dialogParams(intent, url.searchParams) }, hostname)
}
