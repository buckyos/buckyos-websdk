// What a text shared from another App is: a link, a place on a map, or just text. Only the text is looked at; nothing is
// fetched. A new map needs its own rule next to the ones of Google Maps.
import type { ShareLink, ShareText, TypedData } from './content'

export const PLACE_SCHEMA = 'https://ndn.buckyos.org/schemas/place/v0.json'
/** `title`: what the other App gave as the subject. */
export interface SharedText { title?: string; text?: string }

const MAX_URL = 4096
const MAX_TITLE = 300
const MAX_NAME = 256
const MAX_ADDRESS = 512
/** A text with one link in its middle is still about the link when there is no more than this around it. */
const AROUND_LINK = 300
const LINK = /\b(?:https?|buckyos):\/\/[^\s<>"'`\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]+/gi
const AFTER_LINK = /[.,;:!?)\]}*_~]+$/
const COUNTRY = '(?:com|[a-z]{2}|com?\\.[a-z]{2})'
const GOOGLE = new RegExp(`^(?:www\\.)?google\\.${COUNTRY}$`)
const GOOGLE_MAPS = new RegExp(`^maps\\.google\\.${COUNTRY}$`)

const parse = (value: string): URL | undefined => {
  try { return new URL(value) } catch { return undefined }
}

export function isGoogleMapsUrl(value: string): boolean {
  const url = parse(value)
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) return false
  const inMaps = /^\/maps(?:\/|$)/.test(url.pathname)
  return url.hostname === 'maps.app.goo.gl' || (url.hostname === 'goo.gl' && inMaps) ||
    GOOGLE_MAPS.test(url.hostname) || (GOOGLE.test(url.hostname) && inMaps)
}

/** The point a Google Maps address names (`!3d<lat>!4d<lon>`). `@lat,lon` is only the middle of what was on screen. */
export function googleMapsPoint(value: string): { lat: number; lon: number } | undefined {
  if (!isGoogleMapsUrl(value)) return undefined
  const found = [...value.replace(/%21/g, '!').matchAll(/!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/g)].pop()
  if (!found) return undefined
  const lat = Number(found[1]), lon = Number(found[2])
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : undefined
}

/** `/maps/place/<name>/…`, unless the name is itself a position. */
function nameInAddress(url: string): string | undefined {
  const segment = /^\/maps\/place\/([^/@]+)/.exec(new URL(url).pathname)?.[1]
  if (!segment) return undefined
  try {
    const name = decodeURIComponent(segment.replace(/\+/g, ' ')).trim()
    return /^[-\d.,\s°'"NSEW]+$/.test(name) ? undefined : name || undefined
  } catch { return undefined }
}

/**
 * Google Maps shares a place as lines: its name, its address, maybe its phone number, then the link on a line of its
 * own. A route has the link inside a sentence, or an address of `/maps/dir/`, and names no place.
 */
function place(url: string, title: string | undefined, text: string): TypedData | undefined {
  if (!isGoogleMapsUrl(url) || /^\/maps\/dir(?:\/|$)/.test(new URL(url).pathname)) return undefined
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  if (lines.some(line => line !== url && line.includes(url))) return undefined
  const about = lines.filter(line => line !== url)
  const name = title ?? about[0] ?? nameInAddress(url)
  if (!name) return undefined
  const address = about.filter(line => line !== name && !/^[+\d][\d\s().-]{5,}$/.test(line)).join(', ').slice(0, MAX_ADDRESS)
  const geo = googleMapsPoint(url)
  return { schema: PLACE_SCHEMA, value: { name: name.slice(0, MAX_NAME), ...(address ? { address } : {}), ...(geo ? { geo } : {}) } }
}

/** Undefined when there is nothing in it. A title that is too long is cut; the text is kept as it is. */
export function recognizeShare(shared: SharedText): ShareText | ShareLink | undefined {
  const title = shared.title?.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE) || undefined
  const text = shared.text?.trim() || title
  if (!text) return undefined
  const links = new Set([...text.matchAll(LINK)].map(match => match[0].replace(AFTER_LINK, '')).filter(link => link.length <= MAX_URL && parse(link)))
  const [url] = links
  if (links.size !== 1) return { kind: 'text', text }
  const at = text.indexOf(url)
  const before = text.slice(0, at).trim(), after = text.slice(at + url.length).replace(/^[.,;:!?)\]}*_~]+(?=\s|$)/, '').trim()
  const around = [before, after].filter(Boolean).join('\n')
  if (before && after && around.length > AROUND_LINK) return { kind: 'text', text }
  const data = place(url, title, text)
  const name = title ?? (data?.value.name as string | undefined) ?? (around && around.length <= MAX_TITLE && !around.includes('\n') ? around : undefined)
  return { kind: 'link', url, ...(name ? { title: name } : {}), ...(around && around !== name ? { text: around } : {}), ...(data ? { data } : {}) }
}
