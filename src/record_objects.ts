// ============================================================
// Noun objects a FeedObject announces (from record_common.rs, prodobj.rs,
// eventobj.rs, mailobj.rs; `CYFS 标准对象` §19–§23)
// ============================================================
//
// Product (`cyprod`), order (`cyorder`), event (`cyevent`) and email
// (`cymail`). Only facts the source published: who captured it, when and
// where are on the FeedObject. The writer cleans text (`cleanLine`,
// `cleanPara`) and omits empty values; receivers reject anything else, so one
// meaning has one spelling. Checked against `tests/record_object_vectors.json`,
// written by ndn-lib.

import { base64UrlDecodeToBytes, decodeJwtHeaderWithoutVerify, verifyJwtEdDSA } from './namelib'
import type { Ed25519Jwk } from './types'
import { ObjId, OBJ_TYPE_FILE, buildNamedObjectByJson, sha256Utf8, bytesToHex } from './ndn_types'
import { OBJ_TYPE_EVENT, OBJ_TYPE_FOOTPRINT, OBJ_TYPE_MAIL, OBJ_TYPE_ORDER, OBJ_TYPE_PRODUCT } from './feed_object'
export { OBJ_TYPE_FOOTPRINT } from './feed_object'
import {
    MAX_SAFE, RUST_ANY_WHITESPACE, RUST_SURROUNDING_WHITESPACE, RUST_WHITESPACE, arr, bool, charCount, f64, fromJsonChecked, hasFloat,
    invalid, isHttpUrl, obj, str, strmap, u64, utf8Length, type FieldSpec, type Shape,
} from './internal/json_shape'

export const RECORD_MAX_OBJECT_BYTES = 65536
export const RECORD_MAX_SAFE_INTEGER = MAX_SAFE
export const RECORD_MAX_IMAGES = 9
export const RECORD_MAX_URL_CHARS = 2048
export const RECORD_MAX_VARIANT_ITEMS = 8

// ---- shared structures

/** `amount` in the currency's minor unit (cents for USD, yen for JPY), never a float; ISO 4217 `currency`. */
export interface Money {
    amount: number
    currency: string
}

export type PartyRsvp = 'accepted' | 'declined' | 'tentative' | 'needs_action'
export const PARTY_RSVP: readonly PartyRsvp[] = ['accepted', 'declined', 'tentative', 'needs_action']

/** A person or an organization: at least a name, an email (lower case) or a URL. `rsvp` / `self` only on an event's attendees. */
export interface Party {
    name?: string
    email?: string
    url?: string
    did?: string
    role?: string
    rsvp?: PartyRsvp
    self?: true
}

/** The shape and rules of a `cyfile`'s `geo`: `lat` / `lon` with 6 decimals, the rest with 1. */
export interface RecordGeo {
    lat: number
    lon: number
    alt?: number
    heading?: number
    accuracy_m?: number
}

export interface Place {
    name?: string
    /** One line. */
    address?: string
    locality?: string
    region?: string
    /** ISO 3166-1 alpha-2. */
    country?: string
    postal_code?: string
    geo?: RecordGeo
}

/** Who an order ships or bills to. `phone` as the page shows it, only whitespace removed; no `geo`. */
export interface Recipient {
    name?: string
    phone?: string
    place: Place
}

const F = (key: string, shape: Shape, extra: Partial<FieldSpec> = {}): FieldSpec => ({ key, shape, ...extra })
const OPT_LIST = { omit: 'empty' as const }

const MONEY = obj([F('amount', u64, { req: true }), F('currency', str, { req: true })])
const PARTY = obj([
    F('name', str), F('email', str), F('url', str), F('did', str), F('role', str), F('rsvp', str),
    F('self', bool, { omit: 'false' }),
])
const GEO = obj([F('lat', f64, { req: true }), F('lon', f64, { req: true }), F('alt', f64), F('heading', f64), F('accuracy_m', f64)])
const PLACE = obj([
    F('name', str), F('address', str), F('locality', str), F('region', str), F('country', str), F('postal_code', str),
    F('geo', GEO),
])
const RECIPIENT = obj([F('name', str), F('phone', str), F('place', PLACE, { req: true })])

// ---- checks (same order and messages as record_common.rs)

function checkText(field: string, value: string, max: number, multiline: boolean): void {
    if (value === '') throw invalid(`${field} is empty`)
    for (const char of value) {
        const code = char.codePointAt(0) ?? 0
        const control = code <= 0x1f || (code >= 0x7f && code <= 0x9f)
        if (control && !(multiline && (char === '\n' || char === '\t'))) throw invalid(`${field} has control characters`)
    }
    if (RUST_SURROUNDING_WHITESPACE.test(value)) throw invalid(`${field} has surrounding whitespace`)
    if (charCount(value) > max) throw invalid(`${field} exceeds ${max} characters`)
}
const checkLine = (field: string, value: string, max: number) => checkText(field, value, max, false)
const checkPara = (field: string, value: string, max: number) => checkText(field, value, max, true)
const checkOptLine = (field: string, value: string | undefined, max: number) => { if (value !== undefined) checkLine(field, value, max) }

function checkUrl(field: string, value: string): void {
    checkLine(field, value, RECORD_MAX_URL_CHARS)
    if (!isHttpUrl(value)) throw invalid(`${field} must be an http(s) URL`)
}
const checkOptUrl = (field: string, value: string | undefined) => { if (value !== undefined) checkUrl(field, value) }

function checkSafe(field: string, value: number): void {
    if (value > MAX_SAFE) throw invalid(`${field} exceeds 2^53-1`)
}

function checkOneOf(field: string, value: string, allowed: readonly string[]): void {
    if (!allowed.includes(value)) throw invalid(`${field} must be one of ${allowed.join(', ')}`)
}
const checkOptOneOf = (field: string, value: string | undefined, allowed: readonly string[]) => { if (value !== undefined) checkOneOf(field, value, allowed) }

function checkMax(field: string, length: number, max: number): void {
    if (length > max) throw invalid(`${field} has more than ${max} entries`)
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
function validDate(value: string): boolean {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
    if (!m) return false
    const y = +m[1], mo = +m[2], d = +m[3]
    const days = [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1]
    return mo >= 1 && mo <= 12 && d >= 1 && d <= days
}
function validLocalDatetime(value: string): boolean {
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(value)
    return !!m && validDate(m[1]) && +m[2] <= 23 && +m[3] <= 59 && +m[4] <= 59
}
/** `YYYY-MM-DD`, a real calendar day. */
export const isRecordDate = validDate
/** `YYYY-MM-DDTHH:MM:SS`, wall clock without offset. */
export const isLocalDatetime = validLocalDatetime

function checkDate(field: string, value: string): void {
    if (!validDate(value)) throw invalid(`${field} must be a date YYYY-MM-DD`)
}
const checkOptDate = (field: string, value: string | undefined) => { if (value !== undefined) checkDate(field, value) }
function checkLocalDatetime(field: string, value: string): void {
    if (!validLocalDatetime(value)) throw invalid(`${field} must be a local time YYYY-MM-DDTHH:MM:SS`)
}

/** `cyfile:<hex>` exactly. */
export function isFileRef(value: string): boolean {
    try {
        const id = ObjId.fromString(value)
        return id.objType === OBJ_TYPE_FILE && id.objHash.length === 32 && id.toString() === value
    } catch {
        return false
    }
}
function checkFileRef(field: string, value: string): void {
    if (!isFileRef(value)) throw invalid(`${field} must be a cyfile ObjId`)
}
const checkOptFileRef = (field: string, value: string | undefined) => { if (value !== undefined) checkFileRef(field, value) }

function checkImages(field: string, images: readonly string[]): void {
    checkMax(field, images.length, RECORD_MAX_IMAGES)
    images.forEach((image, i) => checkFileRef(`${field}[${i}]`, image))
}

/** A lowercase host name without a leading `www.`. */
export function isRecordSite(value: string): boolean {
    const label = (part: string) => /^[a-z0-9-]{1,63}$/.test(part) && !part.startsWith('-') && !part.endsWith('-')
    return value.length <= 253 && !value.startsWith('www.') && value.split('.').every(label)
}
function checkSite(field: string, value: string): void {
    if (!isRecordSite(value)) throw invalid(`${field} must be a lowercase host name without www.`)
}

function checkLang(field: string, value: string): void {
    const parts = value.split('-')
    const ok = value.length <= 35 && /^[A-Za-z]{2,8}$/.test(parts[0]) && parts.slice(1).every(p => /^[A-Za-z0-9]{1,8}$/.test(p))
    if (!ok) throw invalid(`${field} must be a BCP 47 language tag`)
}
const checkOptLang = (field: string, value: string | undefined) => { if (value !== undefined) checkLang(field, value) }

function checkTz(field: string, value: string): void {
    if (!/^[A-Za-z0-9_+/-]{1,64}$/.test(value) || value.startsWith('/') || value.endsWith('/')) {
        throw invalid(`${field} must be an IANA time zone name`)
    }
}

function checkEmail(field: string, value: string): void {
    checkLine(field, value, 254)
    const at = value.indexOf('@')
    const ok = at > 0 && at < value.length - 1 && !RUST_ANY_WHITESPACE.test(value) && !/[A-Z]/.test(value)
    if (!ok) throw invalid(`${field} must be a lowercase email address`)
}

function compareCodePoints(a: string, b: string): number {
    const x = Array.from(a, c => c.codePointAt(0)!)
    const y = Array.from(b, c => c.codePointAt(0)!)
    for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i]
    return x.length - y.length
}

function checkVariant(field: string, variant: Record<string, string> | undefined): void {
    const entries = Object.entries(variant ?? {})
    checkMax(field, entries.length, RECORD_MAX_VARIANT_ITEMS)
    // BTreeMap order: UTF-8 bytes, that is code points (not UTF-16 units).
    entries.sort(([a], [b]) => compareCodePoints(a, b))
    for (const [key, value] of entries) {
        checkLine(`${field} key`, key, 64)
        checkLine(`${field}.${key}`, value, 120)
    }
}

function checkItemIndexes(field: string, indexes: readonly number[] | undefined, items: number): void {
    const list = indexes ?? []
    checkMax(field, list.length, 100)
    const seen = new Set<number>()
    for (const index of list) {
        if (index >= items || seen.has(index)) throw invalid(`${field} must list distinct indexes into items`)
        seen.add(index)
    }
}

function checkMoney(field: string, money: Money): void {
    checkSafe(`${field}.amount`, money.amount)
    if (!/^[A-Z]{3}$/.test(money.currency)) throw invalid(`${field}.currency must be an ISO 4217 code`)
}
const checkOptMoney = (field: string, money: Money | undefined) => { if (money !== undefined) checkMoney(field, money) }

function checkPriceSet(field: string, price: Money | undefined, low: Money | undefined, high: Money | undefined, others: (Money | undefined)[]): void {
    checkOptMoney(`${field}.price`, price)
    checkOptMoney(`${field}.low_price`, low)
    checkOptMoney(`${field}.high_price`, high)
    if (price && (low || high)) throw invalid(`${field}.price cannot be combined with low_price/high_price`)
    if (low && high && low.amount > high.amount) throw invalid(`${field}.low_price is above high_price`)
    const currencies = [price, low, high, ...others].filter((m): m is Money => m !== undefined).map(m => m.currency)
    if (currencies.some(c => c !== currencies[0])) throw invalid(`${field} uses more than one currency`)
}

function checkParty(field: string, party: Party, attendee: boolean): void {
    if (party.name === undefined && party.email === undefined && party.url === undefined) {
        throw invalid(`${field} needs a name, email or url`)
    }
    checkOptLine(`${field}.name`, party.name, 200)
    if (party.email !== undefined) checkEmail(`${field}.email`, party.email)
    checkOptUrl(`${field}.url`, party.url)
    if (party.did !== undefined) {
        checkLine(`${field}.did`, party.did, 256)
        if (!party.did.startsWith('did:')) throw invalid(`${field}.did must be a DID`)
    }
    checkOptLine(`${field}.role`, party.role, 64)
    if (attendee) {
        if (party.rsvp === undefined) throw invalid(`${field}.rsvp is required`)
        checkOneOf(`${field}.rsvp`, party.rsvp, PARTY_RSVP)
    } else if (party.rsvp !== undefined || party.self === true) {
        throw invalid(`${field}: rsvp and self are only for attendees`)
    }
}
const checkOptParty = (field: string, party: Party | undefined) => { if (party !== undefined) checkParty(field, party, false) }
function checkParties(field: string, parties: readonly Party[] | undefined, max: number): void {
    const list = parties ?? []
    checkMax(field, list.length, max)
    list.forEach((party, i) => checkParty(`${field}[${i}]`, party, false))
}

const rounded = (value: number, scale: number) => Number.isFinite(value) && Math.round(value * scale) / scale === value

function checkPlace(field: string, place: Place, geoAllowed: boolean): void {
    if (place.name === undefined && place.address === undefined) throw invalid(`${field} needs a name or an address`)
    checkOptLine(`${field}.name`, place.name, 300)
    checkOptLine(`${field}.address`, place.address, 500)
    checkOptLine(`${field}.locality`, place.locality, 120)
    checkOptLine(`${field}.region`, place.region, 120)
    if (place.country !== undefined && !/^[A-Z]{2}$/.test(place.country)) {
        throw invalid(`${field}.country must be an ISO 3166-1 alpha-2 code`)
    }
    checkOptLine(`${field}.postal_code`, place.postal_code, 32)
    const geo = place.geo
    if (geo) {
        if (!geoAllowed) throw invalid(`${field} has no geo`)
        const inRange = geo.lat >= -90 && geo.lat <= 90 && geo.lon >= -180 && geo.lon <= 180
        const tenths = [geo.alt, geo.heading, geo.accuracy_m].every(v => v === undefined || rounded(v, 10))
        if (!inRange || !rounded(geo.lat, 1e6) || !rounded(geo.lon, 1e6) || !tenths) {
            throw invalid(`${field}.geo must be lat/lon with 6 decimals in range`)
        }
    }
}

function checkRecipient(field: string, recipient: Recipient): void {
    checkOptLine(`${field}.name`, recipient.name, 200)
    if (recipient.phone !== undefined) {
        checkLine(`${field}.phone`, recipient.phone, 40)
        if (RUST_ANY_WHITESPACE.test(recipient.phone)) throw invalid(`${field}.phone must not contain whitespace`)
    }
    checkPlace(`${field}.place`, recipient.place, false)
}

function checkMeta(record: Record<string, unknown>, reserved: readonly string[]): void {
    for (const [key, value] of Object.entries(record)) {
        if (!reserved.includes(key) && hasFloat(value, key)) throw invalid('floating point numbers are not allowed')
    }
}

function checkSize(record: object): void {
    if (utf8Length(JSON.stringify(record)) > RECORD_MAX_OBJECT_BYTES) throw invalid('object too large')
}

const isEmpty = (value: object) => Object.keys(value).length === 0

// ---- writing helpers

const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g
const RUST_WS_EDGES = new RegExp(`^[${RUST_WHITESPACE}]+|[${RUST_WHITESPACE}]+$`, 'g')

function cut(text: string, max: number): string {
    const chars = Array.from(text)
    return chars.length <= max ? text : chars.slice(0, max).join('').replace(RUST_WS_EDGES, '')
}

/** One line of text as a record holds it: whitespace runs collapsed, control characters gone, trimmed, cut to `max`; `undefined` when empty. */
export function cleanLine(text: string | null | undefined, max: number): string | undefined {
    if (typeof text !== 'string') return undefined
    const line = cut(text.replace(/[\s\u0085]+/g, ' ').replace(CONTROL, '').replace(RUST_WS_EDGES, ''), max)
    return line === '' ? undefined : line
}

/** A paragraph: line breaks kept (CRLF → LF, at most one blank line), other control characters gone, trimmed, cut to `max`. */
export function cleanPara(text: string | null | undefined, max: number): string | undefined {
    if (typeof text !== 'string') return undefined
    const para = text
        .replace(/\r\n?/g, '\n')
        .replace(CONTROL, '')
        .split('\n')
        .map(line => line.replace(/[ \t\u00a0]+/g, ' ').replace(RUST_WS_EDGES, ''))
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .replace(RUST_WS_EDGES, '')
    const out = cut(para, max)
    return out === '' ? undefined : out
}

/** Drop `undefined`, `null`, `''`, `false`, empty arrays and empty objects, recursively: the canonical form omits them. */
export function pruneEmpty<T>(value: T): T {
    if (Array.isArray(value)) return value.map(pruneEmpty) as T
    if (value === null || typeof value !== 'object') return value
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        const pruned = pruneEmpty(item)
        if (pruned === undefined || pruned === null || pruned === '' || pruned === false) continue
        if (Array.isArray(pruned) && pruned.length === 0) continue
        if (typeof pruned === 'object' && !Array.isArray(pruned) && Object.keys(pruned as object).length === 0) continue
        out[key] = pruned
    }
    return out as T
}

/** ISO 4217 minor units that are not 2. */
const MINOR_UNITS: Record<string, number> = {
    BHD: 3, BIF: 0, CLF: 4, CLP: 0, DJF: 0, GNF: 0, IQD: 3, ISK: 0, JOD: 3, JPY: 0, KMF: 0, KRW: 0, KWD: 3, LYD: 3,
    OMR: 3, PYG: 0, RWF: 0, TND: 3, UGX: 0, UYI: 0, UYW: 4, VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
}

/** The number of decimals of an ISO 4217 currency (2 unless listed). */
export function currencyMinorUnits(currency: string): number {
    return MINOR_UNITS[currency] ?? 2
}

/**
 * A price as Money: `value` is a number or a decimal string ("1,299.00", "12.900,50"), the amount in the
 * currency's minor unit. `null` when it cannot be read exactly.
 */
export function moneyFromDecimal(value: number | string, currency: string): Money | null {
    const code = currency.trim().toUpperCase()
    if (!/^[A-Z]{3}$/.test(code)) return null
    const units = currencyMinorUnits(code)
    let text = typeof value === 'number' ? value.toFixed(Math.min(units + 2, 8)) : value.replace(/[^\d.,]/g, '')
    if (!/\d/.test(text)) return null
    const lastDot = text.lastIndexOf('.')
    const lastComma = text.lastIndexOf(',')
    const decimalAt = Math.max(lastDot, lastComma)
    let intPart = text
    let frac = ''
    if (decimalAt >= 0) {
        const tail = text.slice(decimalAt + 1)
        const separators = (text.match(/[.,]/g) ?? []).length
        // "1,299" / "1.299" with one separator and three digits after it is a thousands separator.
        const isDecimal = !(separators === 1 && tail.length === 3 && units !== 3) || (lastDot >= 0 && lastComma >= 0)
        if (isDecimal) {
            intPart = text.slice(0, decimalAt)
            frac = tail
        }
    }
    intPart = intPart.replace(/[.,]/g, '')
    frac = frac.replace(/0+$/, '')
    if (frac.length > units) return null
    const amount = Number((intPart || '0') + frac.padEnd(units, '0'))
    return Number.isSafeInteger(amount) ? { amount, currency: code } : null
}

/** GTIN check digit (mod 10, weights 3 and 1 from the right). */
export function gtinCheckDigitOk(digits: string): boolean {
    if (!/^\d+$/.test(digits)) return false
    const values = Array.from(digits, Number)
    const check = values.pop()!
    const sum = values.reverse().reduce((s, v, i) => s + (i % 2 === 0 ? v * 3 : v), 0)
    return (10 - (sum % 10)) % 10 === check
}

/** A GTIN-8/12/13/14 (ISBN-13 included) as a product holds it: digits only, left-padded to 14; `undefined` when the check digit is wrong. */
export function normalizeGtin(value: string | number | null | undefined): string | undefined {
    if (value === null || value === undefined) return undefined
    const digits = String(value).replace(/\D/g, '')
    if (![8, 12, 13, 14].includes(digits.length)) return undefined
    const padded = digits.padStart(14, '0')
    return gtinCheckDigitOk(padded) ? padded : undefined
}

/** The record site of a URL: its host name, lower case, without `www.`. */
export function recordSiteOf(url: string): string | undefined {
    try {
        const host = new URL(url).hostname.toLowerCase().replace(/\.$/, '')
        const site = host.startsWith('www.') ? host.slice(4) : host
        return isRecordSite(site) ? site : undefined
    } catch {
        return undefined
    }
}

// ---- cyprod

export type ProductAvailability = 'in_stock' | 'out_of_stock' | 'preorder' | 'backorder' | 'limited' | 'discontinued'
export type ProductCondition = 'new' | 'used' | 'refurbished' | 'damaged'
export const PRODUCT_AVAILABILITY: readonly ProductAvailability[] = ['in_stock', 'out_of_stock', 'preorder', 'backorder', 'limited', 'discontinued']
export const PRODUCT_CONDITION: readonly ProductCondition[] = ['new', 'used', 'refurbished', 'damaged']

export interface ProductOffer {
    price?: Money
    low_price?: Money
    high_price?: Money
    list_price?: Money
    availability?: ProductAvailability
    condition?: ProductCondition
    seller?: string
    shipping?: Money
}

/** One item (the chosen variant) of one site as published now, price included. Unknown keys are `meta`. */
export interface ProductObject {
    site: string
    site_id?: string
    url: string
    name: string
    brand?: string
    mpn?: string
    gtin?: string
    variant?: Record<string, string>
    category?: string
    images?: string[]
    offer?: ProductOffer
    rating_permille?: number
    lang?: string
    [key: string]: unknown
}

export const PRODUCT_OBJECT_RESERVED_KEYS: readonly string[] = [
    'site', 'site_id', 'url', 'name', 'brand', 'mpn', 'gtin', 'variant', 'category', 'images', 'offer', 'rating_permille', 'lang',
]

const PRODUCT_SHAPE = obj([
    F('site', str, { req: true }), F('site_id', str), F('url', str, { req: true }), F('name', str, { req: true }),
    F('brand', str), F('mpn', str), F('gtin', str), F('variant', strmap, OPT_LIST), F('category', str),
    F('images', arr(str), OPT_LIST),
    F('offer', obj([
        F('price', MONEY), F('low_price', MONEY), F('high_price', MONEY), F('list_price', MONEY),
        F('availability', str), F('condition', str), F('seller', str), F('shipping', MONEY),
    ])),
    F('rating_permille', u64), F('lang', str),
], true)

export function validateProductObject(p: ProductObject): void {
    checkSite('site', p.site)
    checkOptLine('site_id', p.site_id, 128)
    checkUrl('url', p.url)
    checkLine('name', p.name, 300)
    checkOptLine('brand', p.brand, 120)
    checkOptLine('mpn', p.mpn, 64)
    if (p.gtin !== undefined && (p.gtin.length !== 14 || !gtinCheckDigitOk(p.gtin))) {
        throw invalid('gtin must be 14 digits with a valid check digit')
    }
    checkVariant('variant', p.variant)
    checkOptLine('category', p.category, 300)
    checkImages('images', p.images ?? [])
    const offer = p.offer
    if (offer) {
        if (isEmpty(offer)) throw invalid('offer is empty')
        checkOptMoney('offer.list_price', offer.list_price)
        checkOptMoney('offer.shipping', offer.shipping)
        checkPriceSet('offer', offer.price, offer.low_price, offer.high_price, [offer.list_price, offer.shipping])
        checkOptOneOf('offer.availability', offer.availability, PRODUCT_AVAILABILITY)
        checkOptOneOf('offer.condition', offer.condition, PRODUCT_CONDITION)
        checkOptLine('offer.seller', offer.seller, 120)
    }
    if (p.rating_permille !== undefined && p.rating_permille > 1000) throw invalid('rating_permille must be 0–1000')
    checkOptLang('lang', p.lang)
    checkMeta(p, PRODUCT_OBJECT_RESERVED_KEYS)
    checkSize(p)
}

export function productObjectFromJsonChecked(value: unknown): [ProductObject, ObjId] {
    return fromJsonChecked(OBJ_TYPE_PRODUCT, value, PRODUCT_SHAPE, validateProductObject)
}

// ---- cyorder

export type OrderStatus = 'placed' | 'processing' | 'shipped' | 'delivered' | 'cancelled' | 'returned' | 'refunded'
export const ORDER_STATUS: readonly OrderStatus[] = ['placed', 'processing', 'shipped', 'delivered', 'cancelled', 'returned', 'refunded']
/** An order no longer changes after one of these. */
export const ORDER_FINAL_STATUS: readonly OrderStatus[] = ['delivered', 'cancelled', 'returned', 'refunded']
export const ORDER_CHARGE_KIND = ['subtotal', 'shipping', 'tax', 'discount', 'fee', 'gift_card', 'other'] as const
export const ORDER_SHIPMENT_STATUS = ['shipped', 'delivered', 'returned'] as const
export const ORDER_DOCUMENT_KIND = ['invoice', 'receipt', 'credit_note', 'packing_slip', 'return_label', 'other'] as const
export const ORDER_MAX_ITEMS = 100
export const ORDER_MAX_QUANTITY = 1_000_000

export interface OrderItem {
    name: string
    site_id?: string
    url?: string
    variant?: Record<string, string>
    image?: string
    quantity: number
    unit_price?: Money
    total?: Money
    seller?: Party
    condition?: ProductCondition
    /** Only when it differs from the order's. */
    status?: OrderStatus
    return_by?: string
    review_url?: string
}

export interface OrderCharge {
    label: string
    kind?: (typeof ORDER_CHARGE_KIND)[number]
    amount: Money
}

export interface OrderPayment {
    method: string
    last4?: string
    amount?: Money
}

export interface OrderShipment {
    carrier?: string
    tracking?: string
    tracking_url?: string
    status?: (typeof ORDER_SHIPMENT_STATUS)[number]
    shipped_on?: string
    expected_on?: string
    delivered_on?: string
    /** Indexes into `items`. */
    items?: number[]
}

export interface OrderRefund {
    amount: Money
    on?: string
    reason?: string
    items?: number[]
}

export interface OrderDocument {
    kind: (typeof ORDER_DOCUMENT_KIND)[number]
    number?: string
    issued_on?: string
    name?: string
    object: string
}

/** One order the owner placed on one site (a merchant's order id), as complete as the pages show it. */
export interface OrderObject {
    site: string
    order_id: string
    url?: string
    placed_on: string
    status: OrderStatus
    seller?: Party
    buyer?: Party
    items: OrderItem[]
    total?: Money
    charges?: OrderCharge[]
    payments?: OrderPayment[]
    ship_to?: Recipient
    bill_to?: Recipient
    shipments?: OrderShipment[]
    refunds?: OrderRefund[]
    documents?: OrderDocument[]
    notes?: string
    [key: string]: unknown
}

export const ORDER_OBJECT_RESERVED_KEYS: readonly string[] = [
    'site', 'order_id', 'url', 'placed_on', 'status', 'seller', 'buyer', 'items', 'total', 'charges', 'payments',
    'ship_to', 'bill_to', 'shipments', 'refunds', 'documents', 'notes',
]

const INDEXES = arr(u64)
const ORDER_SHAPE = obj([
    F('site', str, { req: true }), F('order_id', str, { req: true }), F('url', str), F('placed_on', str, { req: true }),
    F('status', str, { req: true }), F('seller', PARTY), F('buyer', PARTY),
    F('items', arr(obj([
        F('name', str, { req: true }), F('site_id', str), F('url', str), F('variant', strmap, OPT_LIST), F('image', str),
        F('quantity', u64, { req: true }), F('unit_price', MONEY), F('total', MONEY), F('seller', PARTY), F('condition', str),
        F('status', str), F('return_by', str), F('review_url', str),
    ])), { req: true }),
    F('total', MONEY),
    F('charges', arr(obj([F('label', str, { req: true }), F('kind', str), F('amount', MONEY, { req: true })])), OPT_LIST),
    F('payments', arr(obj([F('method', str, { req: true }), F('last4', str), F('amount', MONEY)])), OPT_LIST),
    F('ship_to', RECIPIENT), F('bill_to', RECIPIENT),
    F('shipments', arr(obj([
        F('carrier', str), F('tracking', str), F('tracking_url', str), F('status', str), F('shipped_on', str),
        F('expected_on', str), F('delivered_on', str), F('items', INDEXES, OPT_LIST),
    ])), OPT_LIST),
    F('refunds', arr(obj([F('amount', MONEY, { req: true }), F('on', str), F('reason', str), F('items', INDEXES, OPT_LIST)])), OPT_LIST),
    F('documents', arr(obj([
        F('kind', str, { req: true }), F('number', str), F('issued_on', str), F('name', str), F('object', str, { req: true }),
    ])), OPT_LIST),
    F('notes', str),
], true)

function checkOrderItem(field: string, item: OrderItem): void {
    checkLine(`${field}.name`, item.name, 300)
    checkOptLine(`${field}.site_id`, item.site_id, 128)
    checkOptUrl(`${field}.url`, item.url)
    checkVariant(`${field}.variant`, item.variant)
    checkOptFileRef(`${field}.image`, item.image)
    if (item.quantity === 0 || item.quantity > ORDER_MAX_QUANTITY) throw invalid(`${field}.quantity must be 1–${ORDER_MAX_QUANTITY}`)
    checkOptMoney(`${field}.unit_price`, item.unit_price)
    checkOptMoney(`${field}.total`, item.total)
    checkOptParty(`${field}.seller`, item.seller)
    checkOptOneOf(`${field}.condition`, item.condition, PRODUCT_CONDITION)
    checkOptOneOf(`${field}.status`, item.status, ORDER_STATUS)
    checkOptDate(`${field}.return_by`, item.return_by)
    checkOptUrl(`${field}.review_url`, item.review_url)
}

export function validateOrderObject(o: OrderObject): void {
    checkSite('site', o.site)
    checkLine('order_id', o.order_id, 128)
    checkOptUrl('url', o.url)
    checkDate('placed_on', o.placed_on)
    checkOneOf('status', o.status, ORDER_STATUS)
    checkOptParty('seller', o.seller)
    checkOptParty('buyer', o.buyer)
    if (o.items.length === 0) throw invalid('items has no entries')
    checkMax('items', o.items.length, ORDER_MAX_ITEMS)
    o.items.forEach((item, i) => checkOrderItem(`items[${i}]`, item))
    checkOptMoney('total', o.total)
    const charges = o.charges ?? []
    checkMax('charges', charges.length, 20)
    charges.forEach((charge, i) => {
        const field = `charges[${i}]`
        checkLine(`${field}.label`, charge.label, 120)
        checkOptOneOf(`${field}.kind`, charge.kind, ORDER_CHARGE_KIND)
        checkMoney(`${field}.amount`, charge.amount)
    })
    const payments = o.payments ?? []
    checkMax('payments', payments.length, 10)
    payments.forEach((payment, i) => {
        const field = `payments[${i}]`
        checkLine(`${field}.method`, payment.method, 60)
        if (payment.last4 !== undefined && !/^\d{4}$/.test(payment.last4)) throw invalid(`${field}.last4 must be 4 digits`)
        checkOptMoney(`${field}.amount`, payment.amount)
    })
    if (o.ship_to) checkRecipient('ship_to', o.ship_to)
    if (o.bill_to) checkRecipient('bill_to', o.bill_to)
    const shipments = o.shipments ?? []
    checkMax('shipments', shipments.length, 20)
    shipments.forEach((shipment, i) => {
        const field = `shipments[${i}]`
        if (isEmpty(shipment)) throw invalid(`${field} is empty`)
        checkOptLine(`${field}.carrier`, shipment.carrier, 60)
        checkOptLine(`${field}.tracking`, shipment.tracking, 64)
        checkOptUrl(`${field}.tracking_url`, shipment.tracking_url)
        checkOptOneOf(`${field}.status`, shipment.status, ORDER_SHIPMENT_STATUS)
        checkOptDate(`${field}.shipped_on`, shipment.shipped_on)
        checkOptDate(`${field}.expected_on`, shipment.expected_on)
        checkOptDate(`${field}.delivered_on`, shipment.delivered_on)
        checkItemIndexes(`${field}.items`, shipment.items, o.items.length)
    })
    const refunds = o.refunds ?? []
    checkMax('refunds', refunds.length, 20)
    refunds.forEach((refund, i) => {
        const field = `refunds[${i}]`
        checkMoney(`${field}.amount`, refund.amount)
        checkOptDate(`${field}.on`, refund.on)
        if (refund.reason !== undefined) checkPara(`${field}.reason`, refund.reason, 300)
        checkItemIndexes(`${field}.items`, refund.items, o.items.length)
    })
    const documents = o.documents ?? []
    checkMax('documents', documents.length, 20)
    documents.forEach((document, i) => {
        const field = `documents[${i}]`
        checkOneOf(`${field}.kind`, document.kind, ORDER_DOCUMENT_KIND)
        checkOptLine(`${field}.number`, document.number, 64)
        checkOptDate(`${field}.issued_on`, document.issued_on)
        checkOptLine(`${field}.name`, document.name, 200)
        checkFileRef(`${field}.object`, document.object)
    })
    if (o.notes !== undefined) checkPara('notes', o.notes, 1000)
    checkMeta(o, ORDER_OBJECT_RESERVED_KEYS)
    checkSize(o)
}

export function orderObjectFromJsonChecked(value: unknown): [OrderObject, ObjId] {
    return fromJsonChecked(OBJ_TYPE_ORDER, value, ORDER_SHAPE, validateOrderObject)
}

// ---- cyevent

export type EventStatus = 'confirmed' | 'tentative' | 'cancelled' | 'postponed'
export type EventAttendance = 'offline' | 'online' | 'mixed'
export const EVENT_STATUS: readonly EventStatus[] = ['confirmed', 'tentative', 'cancelled', 'postponed']
export const EVENT_ATTENDANCE: readonly EventAttendance[] = ['offline', 'online', 'mixed']
export const EVENT_MAX_EXDATE = 1000

export interface EventTicket {
    name?: string
    price?: Money
    low_price?: Money
    high_price?: Money
    availability?: ProductAvailability
}

/**
 * A public event or a calendar entry. Times are wall clock (`YYYY-MM-DDTHH:MM:SS`) in `tz`; an all-day one has
 * `start_date` / `end_date` (inclusive) instead.
 */
export interface EventObject {
    uid: string
    recurrence_id?: string
    sequence?: number
    url?: string
    title: string
    summary?: string
    body?: string
    all_day?: true
    start?: string
    end?: string
    start_date?: string
    end_date?: string
    tz?: string
    rrule?: string
    exdate?: string[]
    status?: EventStatus
    attendance?: EventAttendance
    place?: Place
    online_url?: string
    organizer?: Party
    performers?: Party[]
    attendees?: Party[]
    tickets?: EventTicket[]
    images?: string[]
    categories?: string[]
    lang?: string
    [key: string]: unknown
}

export const EVENT_OBJECT_RESERVED_KEYS: readonly string[] = [
    'uid', 'recurrence_id', 'sequence', 'url', 'title', 'summary', 'body', 'all_day', 'start', 'end', 'start_date',
    'end_date', 'tz', 'rrule', 'exdate', 'status', 'attendance', 'place', 'online_url', 'organizer', 'performers',
    'attendees', 'tickets', 'images', 'categories', 'lang',
]

const EVENT_SHAPE = obj([
    F('uid', str, { req: true }), F('recurrence_id', str), F('sequence', u64), F('url', str), F('title', str, { req: true }),
    F('summary', str), F('body', str), F('all_day', bool, { omit: 'false' }), F('start', str), F('end', str),
    F('start_date', str), F('end_date', str), F('tz', str), F('rrule', str), F('exdate', arr(str), OPT_LIST),
    F('status', str), F('attendance', str), F('place', PLACE), F('online_url', str), F('organizer', PARTY),
    F('performers', arr(PARTY), OPT_LIST), F('attendees', arr(PARTY), OPT_LIST),
    F('tickets', arr(obj([F('name', str), F('price', MONEY), F('low_price', MONEY), F('high_price', MONEY), F('availability', str)])), OPT_LIST),
    F('images', arr(str), OPT_LIST), F('categories', arr(str), OPT_LIST), F('lang', str),
], true)

export function validateEventObject(e: EventObject): void {
    const allDay = e.all_day === true
    const startLike = (field: string, value: string) => (allDay ? checkDate(field, value) : checkLocalDatetime(field, value))
    checkLine('uid', e.uid, 512)
    if (e.sequence !== undefined) checkSafe('sequence', e.sequence)
    checkOptUrl('url', e.url)
    checkLine('title', e.title, 300)
    if (e.summary !== undefined) checkPara('summary', e.summary, 1000)
    checkOptFileRef('body', e.body)
    if (allDay) {
        if (e.start !== undefined || e.end !== undefined) throw invalid('an all-day event has start_date / end_date, not start / end')
        if (e.start_date === undefined) throw invalid('an all-day event needs start_date')
        checkDate('start_date', e.start_date)
        if (e.end_date !== undefined) {
            checkDate('end_date', e.end_date)
            if (e.end_date < e.start_date) throw invalid('end_date is before start_date')
        }
    } else {
        if (e.start_date !== undefined || e.end_date !== undefined) throw invalid('a timed event has start / end, not start_date / end_date')
        if (e.start === undefined) throw invalid('a timed event needs start')
        checkLocalDatetime('start', e.start)
        if (e.end !== undefined) {
            checkLocalDatetime('end', e.end)
            if (e.end < e.start) throw invalid('end is before start')
        }
    }
    if (e.recurrence_id !== undefined) startLike('recurrence_id', e.recurrence_id)
    if (e.tz !== undefined) checkTz('tz', e.tz)
    checkOptLine('rrule', e.rrule, 1000)
    const exdate = e.exdate ?? []
    checkMax('exdate', exdate.length, EVENT_MAX_EXDATE)
    exdate.forEach((x, i) => startLike(`exdate[${i}]`, x))
    checkOptOneOf('status', e.status, EVENT_STATUS)
    checkOptOneOf('attendance', e.attendance, EVENT_ATTENDANCE)
    if (e.place) checkPlace('place', e.place, true)
    checkOptUrl('online_url', e.online_url)
    checkOptParty('organizer', e.organizer)
    checkParties('performers', e.performers, 50)
    const attendees = e.attendees ?? []
    checkMax('attendees', attendees.length, 200)
    attendees.forEach((a, i) => checkParty(`attendees[${i}]`, a, true))
    if (attendees.filter(a => a.self === true).length > 1) throw invalid('attendees has more than one self')
    const tickets = e.tickets ?? []
    checkMax('tickets', tickets.length, 10)
    tickets.forEach((ticket, i) => {
        const field = `tickets[${i}]`
        if (isEmpty(ticket)) throw invalid(`${field} is empty`)
        checkOptLine(`${field}.name`, ticket.name, 120)
        checkPriceSet(field, ticket.price, ticket.low_price, ticket.high_price, [])
        checkOptOneOf(`${field}.availability`, ticket.availability, PRODUCT_AVAILABILITY)
    })
    checkImages('images', e.images ?? [])
    const categories = e.categories ?? []
    checkMax('categories', categories.length, 8)
    categories.forEach((c, i) => checkLine(`categories[${i}]`, c, 120))
    checkOptLang('lang', e.lang)
    checkMeta(e, EVENT_OBJECT_RESERVED_KEYS)
    checkSize(e)
}

/** `place.geo` holds floats, like a `cyfile`'s `geo`. */
export function eventObjectFromJsonChecked(value: unknown): [EventObject, ObjId] {
    return fromJsonChecked(OBJ_TYPE_EVENT, value, EVENT_SHAPE, validateEventObject, { floatPaths: ['place.geo'] })
}

// ---- cymail

export const MAIL_MAX_TEXT = 8000
export const MAIL_MAX_HEADER = 998
export const MAIL_MAX_REFERENCES = 20
export const MAIL_MAX_RECIPIENTS = 200
export const MAIL_MAX_ATTACHMENTS = 32

export interface MailAttachment {
    name?: string
    mime?: string
    size?: number
    object?: string
    cid?: string
}

/** One RFC 5322 message. With the original, every field is parsed from it mechanically. */
export interface MailObject {
    message_id?: string
    from: Party
    sender?: Party
    reply_to?: Party[]
    to?: Party[]
    cc?: Party[]
    bcc?: Party[]
    subject?: string
    date_ms?: number
    in_reply_to?: string
    references?: string[]
    list_id?: string
    text?: string
    body?: string
    html?: string
    raw?: string
    attachments?: MailAttachment[]
    lang?: string
    [key: string]: unknown
}

export const MAIL_OBJECT_RESERVED_KEYS: readonly string[] = [
    'message_id', 'from', 'sender', 'reply_to', 'to', 'cc', 'bcc', 'subject', 'date_ms', 'in_reply_to', 'references',
    'list_id', 'text', 'body', 'html', 'raw', 'attachments', 'lang',
]

const MAIL_SHAPE = obj([
    F('message_id', str), F('from', PARTY, { req: true }), F('sender', PARTY), F('reply_to', arr(PARTY), OPT_LIST),
    F('to', arr(PARTY), OPT_LIST), F('cc', arr(PARTY), OPT_LIST), F('bcc', arr(PARTY), OPT_LIST), F('subject', str),
    F('date_ms', u64), F('in_reply_to', str), F('references', arr(str), OPT_LIST), F('list_id', str), F('text', str),
    F('body', str), F('html', str), F('raw', str),
    F('attachments', arr(obj([F('name', str), F('mime', str), F('size', u64), F('object', str), F('cid', str)])), OPT_LIST),
    F('lang', str),
], true)

export function validateMailObject(m: MailObject): void {
    checkOptLine('message_id', m.message_id, MAIL_MAX_HEADER)
    checkParty('from', m.from, false)
    checkOptParty('sender', m.sender)
    checkParties('reply_to', m.reply_to, MAIL_MAX_RECIPIENTS)
    checkParties('to', m.to, MAIL_MAX_RECIPIENTS)
    checkParties('cc', m.cc, MAIL_MAX_RECIPIENTS)
    checkParties('bcc', m.bcc, MAIL_MAX_RECIPIENTS)
    checkOptLine('subject', m.subject, MAIL_MAX_HEADER)
    if (m.date_ms !== undefined) checkSafe('date_ms', m.date_ms)
    checkOptLine('in_reply_to', m.in_reply_to, MAIL_MAX_HEADER)
    const references = m.references ?? []
    checkMax('references', references.length, MAIL_MAX_REFERENCES)
    references.forEach((r, i) => checkLine(`references[${i}]`, r, MAIL_MAX_HEADER))
    checkOptLine('list_id', m.list_id, MAIL_MAX_HEADER)
    if (m.text !== undefined) checkPara('text', m.text, MAIL_MAX_TEXT)
    checkOptFileRef('body', m.body)
    checkOptFileRef('html', m.html)
    checkOptFileRef('raw', m.raw)
    const attachments = m.attachments ?? []
    checkMax('attachments', attachments.length, MAIL_MAX_ATTACHMENTS)
    attachments.forEach((a, i) => {
        const field = `attachments[${i}]`
        if (isEmpty(a)) throw invalid(`${field} is empty`)
        checkOptLine(`${field}.name`, a.name, 255)
        checkOptLine(`${field}.mime`, a.mime, 255)
        if (a.size !== undefined) checkSafe(`${field}.size`, a.size)
        checkOptFileRef(`${field}.object`, a.object)
        checkOptLine(`${field}.cid`, a.cid, MAIL_MAX_HEADER)
    })
    checkOptLang('lang', m.lang)
    checkMeta(m, MAIL_OBJECT_RESERVED_KEYS)
    checkSize(m)
}

export function mailObjectFromJsonChecked(value: unknown): [MailObject, ObjId] {
    return fromJsonChecked(OBJ_TYPE_MAIL, value, MAIL_SHAPE, validateMailObject)
}

export const RECORD_OBJ_TYPES = [OBJ_TYPE_PRODUCT, OBJ_TYPE_ORDER, OBJ_TYPE_EVENT, OBJ_TYPE_MAIL, OBJ_TYPE_FOOTPRINT] as const
export type RecordObjType = typeof RECORD_OBJ_TYPES[number]
export type RecordObject = ProductObject | OrderObject | EventObject | MailObject | FootprintObject

/** The checked parse of a noun object of `objType`. */
export function recordObjectFromJsonChecked(objType: RecordObjType, value: unknown): [RecordObject, ObjId] {
    switch (objType) {
        case OBJ_TYPE_PRODUCT: return productObjectFromJsonChecked(value)
        case OBJ_TYPE_ORDER: return orderObjectFromJsonChecked(value)
        case OBJ_TYPE_EVENT: return eventObjectFromJsonChecked(value)
        case OBJ_TYPE_FOOTPRINT: return footprintObjectFromJsonChecked(value)
        case OBJ_TYPE_MAIL: return mailObjectFromJsonChecked(value)
        default: throw invalid(`not a record type: ${String(objType)}`)
    }
}

/** Validate a noun object of `objType` built in code. */
export function validateRecordObject(objType: RecordObjType, record: RecordObject): void {
    switch (objType) {
        case OBJ_TYPE_PRODUCT: return validateProductObject(record as ProductObject)
        case OBJ_TYPE_ORDER: return validateOrderObject(record as OrderObject)
        case OBJ_TYPE_EVENT: return validateEventObject(record as EventObject)
        case OBJ_TYPE_FOOTPRINT: return validateFootprintObject(record as FootprintObject)
        case OBJ_TYPE_MAIL: return validateMailObject(record as MailObject)
        default: throw invalid(`not a record type: ${String(objType)}`)
    }
}

/** The ObjId of a noun object as written; validate first. */
export function recordObjectId(objType: RecordObjType, record: RecordObject): ObjId {
    return buildNamedObjectByJson(objType, record)[0]
}

/**
 * The identity key that chains the versions of one thing: `prod:<site>/<site_id>` (or `prod:<url>`),
 * `order:<site>/<order_id>`, `event:<uid>[#<recurrence_id>]`, `mail:<message_id>` (or `mail:<raw>`, or
 * `mail:<from.email>/<date_ms>/<16 hex of SHA-256(subject)>` read from a web page).
 */
export function recordKey(objType: RecordObjType, record: RecordObject): string {
    switch (objType) {
        case OBJ_TYPE_FOOTPRINT: return footprintIdentityKey(record as FootprintObject)
        case OBJ_TYPE_PRODUCT: {
            const p = record as ProductObject
            return p.site_id !== undefined ? `prod:${p.site}/${p.site_id}` : `prod:${p.url}`
        }
        case OBJ_TYPE_ORDER: {
            const o = record as OrderObject
            return `order:${o.site}/${o.order_id}`
        }
        case OBJ_TYPE_EVENT: {
            const e = record as EventObject
            return e.recurrence_id !== undefined ? `event:${e.uid}#${e.recurrence_id}` : `event:${e.uid}`
        }
        case OBJ_TYPE_MAIL: {
            const m = record as MailObject
            if (m.message_id !== undefined) return `mail:${m.message_id}`
            if (m.raw !== undefined) return `mail:${m.raw}`
            const subject = bytesToHex(sha256Utf8(m.subject ?? '')).slice(0, 16)
            return `mail:${m.from.email ?? ''}/${m.date_ms ?? ''}/${subject}`
        }
        default:
            throw invalid(`not a record type: ${String(objType)}`)
    }
}

/** The files a noun object holds (its children in the named store). */
export function recordChildObjs(objType: RecordObjType, record: RecordObject): string[] {
    switch (objType) {
        case OBJ_TYPE_FOOTPRINT: return footprintChildObjs(record as FootprintObject)
        case OBJ_TYPE_PRODUCT: return [...((record as ProductObject).images ?? [])]
        case OBJ_TYPE_ORDER: {
            const o = record as OrderObject
            return [...o.items.flatMap(i => (i.image ? [i.image] : [])), ...(o.documents ?? []).map(d => d.object)]
        }
        case OBJ_TYPE_EVENT: {
            const e = record as EventObject
            return [...(e.body ? [e.body] : []), ...(e.images ?? [])]
        }
        case OBJ_TYPE_MAIL: {
            const m = record as MailObject
            return [m.body, m.html, m.raw, ...(m.attachments ?? []).map(a => a.object)].filter((x): x is string => x !== undefined)
        }
        default:
            return []
    }
}

export type FootprintKind = 'arrive' | 'leave' | 'checkin'
export type FootprintOrigin = ({ url: string; app_id?: string } | { app_id: string; url?: string }) & {
    workspace_id?: string
    source_id?: string
    record_id?: string
}
export interface FootprintObject {
    v: 1
    actor: string
    origin?: FootprintOrigin
    visit_id: string
    kind: FootprintKind
    occurred_at_ms: number
    tz?: string
    place: Place
    companions?: { name: string; did?: string }[]
    stamp?: string
    title?: string
    note?: string
    attachments?: string[]
}
const FOOTPRINT_FIELDS = [
    F('origin', obj([F('url', str), F('app_id', str), F('workspace_id', str), F('source_id', str), F('record_id', str)])),
    F('v', u64, { req: true }), F('actor', str, { req: true }), F('visit_id', str, { req: true }),
    F('kind', str, { req: true }), F('occurred_at_ms', u64, { req: true }), F('place', PLACE, { req: true }),
    F('tz', str), F('companions', arr(obj([F('name', str, { req: true }), F('did', str)])), OPT_LIST),
    F('stamp', str), F('title', str), F('note', str), F('attachments', arr(str), OPT_LIST),
]
const FOOTPRINT_SHAPE = obj(FOOTPRINT_FIELDS, true)
const FOOTPRINT_KEYS = new Set(FOOTPRINT_FIELDS.map(f => f.key))

function checkDid(did: string): void {
    checkLine('did', did, 256)
    if (!/^did:[a-z0-9]+:(?:[a-zA-Z0-9._:-]|%[a-fA-F0-9]{2})+$/.test(did) || did.endsWith(':')) throw invalid('a bare DID is required')
}

function checkFootprintJson(v: unknown): void {
    if (v == null || (Array.isArray(v) && !v.length)) throw invalid('omit null and empty arrays')
    if (typeof v === 'string' && /[\ud800-\udfff]/u.test(v)) throw invalid('invalid Unicode')
    if (typeof v === 'number' && (!Number.isFinite(v) || Math.abs(v) > MAX_SAFE || Object.is(v, -0))) throw invalid('unsafe number')
    if (typeof v === 'object') for (const [key, item] of Object.entries(v)) {
        checkFootprintJson(key)
        checkFootprintJson(item)
    }
}

function checkFootprint(f: FootprintObject): void {
    if (f.v !== 1) throw invalid('unsupported footprint version')
    checkDid(f.actor)
    if (f.origin) {
        const { url, app_id } = f.origin
        if (url !== undefined) {
            checkUrl('origin.url', url)
            if (!/^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(url) || url.includes('\\') || RUST_ANY_WHITESPACE.test(url)) {
                throw invalid('origin.url must be an absolute HTTP(S) URL without credentials')
            }
        } else if (app_id === undefined) throw invalid('origin requires url or app_id')
        for (const k of ['app_id', 'workspace_id', 'source_id', 'record_id'] as const) checkOptLine('origin.' + k, f.origin[k], 256)
    }
    if (!/^[0-9a-f]{32}$/.test(f.visit_id)) throw invalid('invalid visit_id')
    checkOneOf('kind', f.kind, ['arrive', 'leave', 'checkin'])
    if (f.occurred_at_ms > 253402300799999) throw invalid('invalid occurred_at_ms')
    if (f.tz !== undefined) checkTz('tz', f.tz)
    checkPlace('place', f.place, true)
    if ((f.place.geo?.accuracy_m ?? 0) < 0) throw invalid('negative accuracy_m')
    checkParties('companions', f.companions, 20)
    const seen = new Set([f.actor])
    for (const { did } of f.companions ?? []) {
        if (did === undefined) continue
        checkDid(did)
        if (seen.has(did)) throw invalid('duplicate companion or actor')
        seen.add(did)
    }
    checkOptFileRef('stamp', f.stamp)
    checkImages('attachments', f.attachments ?? [])
    if (f.attachments && new Set(f.attachments).size !== f.attachments.length) throw invalid('duplicate attachment')
    checkOptLine('title', f.title, 300)
    if (f.note !== undefined) checkPara('note', f.note, 1000)
    for (const k of Object.keys(f)) if (!FOOTPRINT_KEYS.has(k) && !(k.startsWith('x_') && k.length > 2)) throw invalid('unknown footprint field')
    checkSize(f)
    if (utf8Length(buildNamedObjectByJson(OBJ_TYPE_FOOTPRINT, f)[1]) > RECORD_MAX_OBJECT_BYTES) throw invalid('object too large')
}

export function footprintObjectFromJsonChecked(value: unknown): [FootprintObject, ObjId] {
    return fromJsonChecked(OBJ_TYPE_FOOTPRINT, value, FOOTPRINT_SHAPE, checkFootprint, { floatPaths: ['place.geo'], before: checkFootprintJson })
}

export function validateFootprintObject(f: FootprintObject): void {
    footprintObjectFromJsonChecked(f)
}

function footprintJson(raw: string): unknown {
    if (utf8Length(raw) > RECORD_MAX_OBJECT_BYTES) throw invalid('object too large')
    const value = JSON.parse(raw)
    const stack: { keys: Set<string>; key: string }[] = []
    for (const m of raw.matchAll(/"(?:[^"\\]|\\.)*"|[{}]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
        const token = m[0]
        if (token === '{') stack.push({ keys: new Set(), key: '' })
        else if (token === '}') stack.pop()
        else if (token.startsWith('"')) {
            if (!raw.slice(m.index! + token.length).trimStart().startsWith(':')) continue
            const top = stack[stack.length - 1]
            top.key = JSON.parse(token)
            if (top.keys.has(top.key)) throw invalid('duplicate key')
            top.keys.add(top.key)
        } else if (/[.eE]/.test(token) && !(stack.length === 3 && stack[0].key === 'place' && stack[1].key === 'geo')) {
            throw invalid('floating point numbers are not allowed')
        }
    }
    return value
}

export function footprintFromObjDataChecked(expected: string, data: string): FootprintObject {
    const parts = data.split('.')
    const raw = data.trimStart().startsWith('{') ? data : parts.length === 3 && parts[1].length <= 90000
        ? new TextDecoder('utf-8', { fatal: true }).decode(base64UrlDecodeToBytes(parts[1])) : ''
    const [obj, id] = footprintObjectFromJsonChecked(footprintJson(raw))
    if (id.toString() !== expected) throw invalid('Footprint ObjId mismatch')
    return obj
}

export async function verifyFootprintJwt(expected: string, jwt: string, signer: string, key: Ed25519Jwk): Promise<FootprintObject> {
    const obj = footprintFromObjDataChecked(expected, jwt)
    const header = decodeJwtHeaderWithoutVerify(jwt) as { alg?: string; kid?: string }
    if (header.alg !== 'EdDSA' || obj.actor !== signer || header.kid?.split('#')[0] !== signer) throw invalid('footprint signer must match actor')
    await verifyJwtEdDSA(jwt, key)
    return obj
}

export function footprintIdentityKey(f: Pick<FootprintObject, 'actor' | 'visit_id' | 'kind'>): string {
    return 'footprint:' + bytesToHex(sha256Utf8(JSON.stringify([OBJ_TYPE_FOOTPRINT, f.actor, f.visit_id, f.kind])))
}

export function footprintChildObjs(f: FootprintObject): string[] {
    return [...new Set([...(f.stamp ? [f.stamp] : []), ...(f.attachments ?? [])])]
}

export function newFootprintVisitId(): string {
    return bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(16)))
}

export type FootprintInput = Omit<FootprintObject, 'v' | 'visit_id' | 'occurred_at_ms'> & Partial<Pick<FootprintObject, 'visit_id' | 'occurred_at_ms'>>

export function buildFootprint(input: FootprintInput, original?: FootprintObject): FootprintObject {
    const line = (s?: string) => cleanLine(s, Infinity)
    const p = input.place
    const g = p.geo
    const f = pruneEmpty({
        v: 1, actor: input.actor, visit_id: input.visit_id ?? newFootprintVisitId(), kind: input.kind,
        occurred_at_ms: input.occurred_at_ms ?? Date.now(), tz: line(input.tz),
        place: { name: line(p.name), address: line(p.address), locality: line(p.locality), region: line(p.region),
            country: line(p.country), postal_code: line(p.postal_code),
            geo: g && { lat: g.lat, lon: g.lon, alt: g.alt, accuracy_m: g.accuracy_m, heading: g.heading } },
        companions: input.companions?.map(c => ({ name: line(c.name), did: c.did })),
        title: line(input.title), note: input.note?.replace(/\r\n?/g, '\n').replace(CONTROL, '').replace(RUST_WS_EDGES, ''),
        stamp: input.stamp, attachments: input.attachments,
    })
    const origin = original?.origin ?? input.origin
    if (origin !== undefined) Object.assign(f, { origin })
    if (f.tz) new Intl.DateTimeFormat('en', { timeZone: f.tz })
    for (const [key, value] of Object.entries(original ?? {})) if (key.startsWith('x_')) Object.assign(f, { [key]: value })
    return footprintObjectFromJsonChecked(f)[0]
}
