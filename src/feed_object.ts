// ============================================================
// FeedObject v1 (from feedobj.rs, `CYFS 标准对象` §18), frozen
// ============================================================
//
// An announcement: "someone observed something happen". Facts about the thing
// live in the object it wraps (`cyprod`, `cyorder`, `cyevent`, `cymail`, a
// file); the envelope says who observed what, when, where, and what happened.
// Checked against `tests/feed_object_vectors.json`, written by ndn-lib.

import { ObjId, OBJ_TYPE_DIR, OBJ_TYPE_FILE, buildNamedObjectByJson } from './ndn_types'
import {
    RUST_WHITESPACE, arr, charCount, fromJsonChecked, hasFloat, invalid, isHttpUrl, json, obj, parseObjIdLoose, str, u64, utf8Length,
    type FieldSpec, type Shape,
} from './internal/json_shape'

export const OBJ_TYPE_FEED = 'cyfeed'
export const OBJ_TYPE_PRODUCT = 'cyprod'
export const OBJ_TYPE_ORDER = 'cyorder'
export const OBJ_TYPE_EVENT = 'cyevent'
export const OBJ_TYPE_MAIL = 'cymail'
export const OBJ_TYPE_FOOTPRINT = 'cyfoot'
/** The ObjTypes of the noun objects a FeedObject announces. */
export const FEED_NOUN_TYPES: readonly string[] = [OBJ_TYPE_PRODUCT, OBJ_TYPE_ORDER, OBJ_TYPE_EVENT, OBJ_TYPE_MAIL, OBJ_TYPE_FOOTPRINT]

export const FEED_MAX_OBJECT_BYTES = 65536
export const FEED_MAX_INLINE_TEXT = 8000
export const FEED_MAX_MEDIA_PARTS = 9
export const FEED_TAG_LIMITS: readonly (readonly ['topic' | 'person' | 'place', number])[] = [['topic', 16], ['person', 16], ['place', 4]]
export const FEED_MAX_TAG_CHARS = 64
export const FEED_MAX_MENTIONS = 20
export const FEED_MAX_STATUS_TEXT = 40
export const FEED_MAX_STATUS_PRESET = 64
export const FEED_MAX_SOURCE_NAME = 120

/** Closed value domains: an unknown value is refused. */
export type FeedKind = 'post' | 'comment'
export type FeedCommentType = 'text' | 'like' | 'dislike' | 'bookmark' | 'repost' | 'quote'
export type FeedAct = 'added' | 'changed' | 'removed'
export const FEED_KINDS: readonly FeedKind[] = ['post', 'comment']
export const FEED_COMMENT_TYPES: readonly FeedCommentType[] = ['text', 'like', 'dislike', 'bookmark', 'repost', 'quote']
export const FEED_ACTS: readonly FeedAct[] = ['added', 'changed', 'removed']

/** Open value domains: unknown values are kept and shown through `content`. */
export type FeedContentType =
    | 'files' | 'text' | 'image' | 'video' | 'audio' | 'article' | 'link' | 'product' | 'order' | 'event' | 'email' | 'footprint'
    | (string & {})
export type FeedSection =
    | 'page' | 'search' | 'cart' | 'wishlist' | 'orders' | 'calendar' | 'listing' | 'inbox' | 'sent'
    | (string & {})
export type FeedSourceKind = 'web' | 'rss' | 'platform' | (string & {})
export type FeedPublicationCategory = 'work' | 'product' | (string & {})

const KNOWN_CONTENT_TYPES: readonly string[] = ['files', 'text', 'image', 'video', 'audio', 'article', 'link', 'product', 'order', 'event', 'email', 'footprint']

/** The `wraps` a known content type requires (`null` allows no `wraps`). */
const WRAPS_RULE: Record<string, readonly (string | null)[]> = {
    product: [null, OBJ_TYPE_PRODUCT],
    order: [OBJ_TYPE_ORDER],
    event: [OBJ_TYPE_EVENT],
    footprint: [OBJ_TYPE_FOOTPRINT],
    email: [OBJ_TYPE_MAIL],
    article: [null, OBJ_TYPE_FILE, OBJ_TYPE_DIR],
}

export interface FeedMediaPart {
    object: string
    alt?: string
}

/** The publisher's status carried on a post: a preset of the system list and/or a short text. */
export interface FeedUserStatus {
    preset?: string
    text?: string
}

export interface FeedContent {
    type: FeedContentType
    text?: string
    title?: string
    summary?: string
    cover?: string
    media?: FeedMediaPart[]
    user_status?: FeedUserStatus
}

/** People the object @-mentions; omit the whole field when there are none. */
export interface FeedMentions {
    dids: string[]
}

export interface FeedReference {
    /** Open; `comment_on` is the one with rules. */
    relation: string
    object_id: string
}

export interface FeedSource {
    kind: FeedSourceKind
    original_url: string
    original_author?: string
    /** Display name of the site or source, 1–120 characters. */
    name?: string
    captured_at_ms: number
    /** Which part of the source it was seen in; only together with `act`. */
    section?: FeedSection
}

/**
 * The immutable announcement unit. Unknown top-level keys are the flattened
 * `meta` of Rust and are kept as they are.
 */
export interface FeedObject {
    kind: FeedKind
    comment_type?: FeedCommentType
    publisher: string
    /** Unix seconds (a JWT registered claim). */
    iat: number
    nonce?: string
    /** A DID, or an `https://` / `cyfs://` URL. */
    entry?: string
    content?: FeedContent
    wraps?: string
    references?: FeedReference[]
    tags?: string[]
    source?: FeedSource
    act?: FeedAct
    link?: string
    publication_category?: FeedPublicationCategory
    /** The previous announcement about the same thing. */
    base_on?: string
    mentions?: FeedMentions
    [key: string]: unknown
}

export const FEED_OBJECT_RESERVED_KEYS: readonly string[] = [
    'kind', 'comment_type', 'publisher', 'iat', 'nonce', 'entry', 'content', 'wraps', 'references', 'tags', 'source',
    'act', 'link', 'publication_category', 'base_on', 'mentions',
]

const FIELD = (key: string, shape: Shape, extra: Partial<FieldSpec> = {}): FieldSpec => ({ key, shape, ...extra })

const FEED_SHAPE = obj([
    FIELD('kind', str, { req: true }),
    FIELD('comment_type', str),
    FIELD('publisher', str, { req: true }),
    FIELD('iat', u64, { req: true }),
    FIELD('nonce', str),
    FIELD('entry', str),
    FIELD('content', obj([
        FIELD('type', str, { req: true }),
        FIELD('text', str),
        FIELD('title', str),
        FIELD('summary', str),
        FIELD('cover', str),
        FIELD('media', arr(obj([FIELD('object', str, { req: true }), FIELD('alt', str)])), { omit: 'empty' }),
        FIELD('user_status', obj([FIELD('preset', str), FIELD('text', str)])),
    ])),
    FIELD('wraps', str),
    FIELD('references', arr(obj([FIELD('relation', str, { req: true }), FIELD('object_id', str, { req: true })])), { omit: 'empty' }),
    FIELD('tags', arr(str), { omit: 'empty' }),
    FIELD('source', obj([
        FIELD('kind', str, { req: true }),
        FIELD('original_url', str, { req: true }),
        FIELD('original_author', str),
        FIELD('name', str),
        FIELD('captured_at_ms', u64, { req: true }),
        FIELD('section', str),
    ])),
    FIELD('act', str),
    FIELD('link', str),
    FIELD('publication_category', str),
    FIELD('base_on', str),
    FIELD('mentions', obj([FIELD('dids', arr(str), { omit: 'empty' })]), { omit: 'empty', nullable: true }),
], true)

/** `person` / `place` for tags with that prefix, `topic` otherwise. */
export function feedTagDimension(tag: string): 'topic' | 'person' | 'place' {
    if (tag.startsWith('person:')) return 'person'
    if (tag.startsWith('place:')) return 'place'
    return 'topic'
}

/** The tag without its dimension prefix. */
export function feedTagValue(tag: string): string {
    const dimension = feedTagDimension(tag)
    return dimension === 'topic' ? tag : tag.slice(dimension.length + 1)
}

// `str::trim` of Rust for these short labels: Unicode White_Space.
const RUST_TRIM = new RegExp(`^[${RUST_WHITESPACE}]+|[${RUST_WHITESPACE}]+$`, 'g')
const rustTrim = (text: string) => text.replace(RUST_TRIM, '')

export function validateFeedTags(tags: readonly string[]): void {
    for (const tag of tags) {
        if (rustTrim(feedTagValue(tag)) === '' || charCount(tag) > FEED_MAX_TAG_CHARS) {
            throw invalid(`a tag has 1–${FEED_MAX_TAG_CHARS} characters`)
        }
    }
    for (const [dimension, limit] of FEED_TAG_LIMITS) {
        if (tags.filter(tag => feedTagDimension(tag) === dimension).length > limit) {
            throw invalid(dimension === 'topic' ? `at most ${limit} tags` : `at most ${limit} ${dimension} tags`)
        }
    }
}

export function validateFeedMentions(dids: readonly string[]): void {
    if (dids.length > FEED_MAX_MENTIONS) throw invalid(`at most ${FEED_MAX_MENTIONS} mentions`)
    const seen = new Set<string>()
    for (const did of dids) {
        if (!did.startsWith('did:') || seen.has(did)) throw invalid('mentions are distinct DIDs')
        seen.add(did)
    }
}

export function validateFeedUserStatus(status: FeedUserStatus): void {
    const text = status.text === undefined ? undefined : rustTrim(status.text) || undefined
    const preset = status.preset || undefined
    if (text === undefined && preset === undefined) throw invalid('a status has a preset or a text')
    if ((text !== undefined && charCount(text) > FEED_MAX_STATUS_TEXT) || (preset !== undefined && charCount(preset) > FEED_MAX_STATUS_PRESET)) {
        throw invalid(`a status text has at most ${FEED_MAX_STATUS_TEXT} characters`)
    }
}

function parseObjRef(field: string, value: string): ObjId {
    if (value.includes('://')) throw invalid(`${field} must be an ObjId, not a URL`)
    const id = parseObjIdLoose(value)
    if (!id) throw invalid(`${field}: invalid ObjId ${JSON.stringify(value)}`)
    return id
}

function validEntry(entry: string): boolean {
    if (entry.startsWith('did:')) {
        const second = entry.indexOf(':', 4)
        return second > 4 && second < entry.length - 1
    }
    try {
        const url = new URL(entry)
        return (url.protocol === 'https:' || url.protocol === 'cyfs:') && url.hostname !== ''
    } catch {
        return false
    }
}

/** Object-level rules (`CYFS 标准对象` §18.4). Throws `NdnError('InvalidData')`. */
export function validateFeedObject(feed: FeedObject): void {
    if (!feed.publisher.startsWith('did:')) throw invalid('publisher must be a DID')
    if (feed.kind === 'post' && feed.comment_type !== undefined) throw invalid('a post has no comment_type')
    if (feed.kind === 'comment' && feed.comment_type === undefined) throw invalid('a comment needs comment_type')
    if (feed.entry !== undefined && !validEntry(feed.entry)) throw invalid('entry must be a DID or an https:// / cyfs:// URL')
    const wraps = feed.wraps === undefined ? undefined : parseObjRef('wraps', feed.wraps)
    if (feed.base_on !== undefined) parseObjRef('base_on', feed.base_on)
    for (const reference of feed.references ?? []) {
        if (reference.relation === '') throw invalid('reference relation is empty')
        parseObjRef('references.object_id', reference.object_id)
    }
    const content = feed.content
    if (content) {
        if (content.type === '') throw invalid('content.type is empty')
        if (content.cover !== undefined) parseObjRef('content.cover', content.cover)
        const media = content.media ?? []
        if (media.length > FEED_MAX_MEDIA_PARTS) throw invalid(`at most ${FEED_MAX_MEDIA_PARTS} media parts`)
        for (const part of media) parseObjRef('content.media.object', part.object)
        if (content.user_status) validateFeedUserStatus(content.user_status)
        const inline = [content.text, content.title, content.summary].reduce((sum, text) => sum + (text === undefined ? 0 : charCount(text)), 0)
        if (inline > FEED_MAX_INLINE_TEXT) {
            throw invalid(`inline content exceeds ${FEED_MAX_INLINE_TEXT} characters; wrap a file instead`)
        }
        const wrapsType = wraps ? wraps.objType : null
        const rule = WRAPS_RULE[content.type]
        const matches = rule
            ? rule.includes(wrapsType)
            : !KNOWN_CONTENT_TYPES.includes(content.type) || wrapsType === null || !FEED_NOUN_TYPES.includes(wrapsType)
        if (!matches) throw invalid(`content.type ${content.type} does not match wraps ${wrapsType ?? '(none)'}`)
    }
    if (feed.link !== undefined && !isHttpUrl(feed.link)) throw invalid('link must be an http(s) URL')
    const source = feed.source
    if (source) {
        if (source.kind === '') throw invalid('source.kind is empty')
        if (!isHttpUrl(source.original_url)) throw invalid('source.original_url must be an http(s) URL')
        if (source.name !== undefined && (rustTrim(source.name) === '' || charCount(source.name) > FEED_MAX_SOURCE_NAME)) {
            throw invalid(`source.name has 1–${FEED_MAX_SOURCE_NAME} characters`)
        }
        if (source.section !== undefined) {
            if (source.section === '') throw invalid('source.section is empty')
            if (feed.act === undefined) throw invalid('source.section is only allowed with act')
        }
    }
    if (feed.act !== undefined) {
        if (!feed.source || feed.wraps === undefined) throw invalid('act requires source and wraps')
        if (feed.act !== 'added' && feed.base_on === undefined) throw invalid(`act ${feed.act} requires base_on`)
    }
    if (feed.publication_category === '') throw invalid('publication_category is empty')
    validateFeedTags(feed.tags ?? [])
    if (feed.mentions) validateFeedMentions(feed.mentions.dids ?? [])
    const commentOn = (feed.references ?? []).filter(r => r.relation === 'comment_on').length
    const hasText = content?.text !== undefined && rustTrim(content.text) !== ''
    switch (feed.comment_type) {
        case 'text':
            if (commentOn !== 1) throw invalid('a text comment references exactly one comment_on target')
            if (!hasText) throw invalid('a text comment needs text')
            break
        case 'like':
        case 'dislike':
        case 'bookmark':
            if (commentOn !== 1 || feed.wraps !== undefined) throw invalid('a like/dislike/bookmark references exactly one comment_on target')
            break
        case 'repost':
            if (feed.wraps === undefined) throw invalid('a repost wraps its target')
            break
        case 'quote':
            if (feed.wraps === undefined || !hasText) throw invalid('a quote wraps its target and carries text')
            break
        default:
            if (feed.content === undefined && feed.wraps === undefined) throw invalid('a post is self-contained or wraps an object')
    }
    // `meta` is flat here: a declared key never lands in it, so only floats remain to check.
    for (const [key, value] of Object.entries(feed)) {
        if (!FEED_OBJECT_RESERVED_KEYS.includes(key) && hasFloat(value, key)) throw invalid('floating point numbers are not allowed')
    }
    if (utf8Length(JSON.stringify(feed)) > FEED_MAX_OBJECT_BYTES) throw invalid('object too large')
}

function checkClosed(raw: Record<string, unknown>, field: string, allowed: readonly string[]): void {
    const value = raw[field]
    if (value === undefined || value === null) return
    if (typeof value !== 'string' || !allowed.includes(value)) throw invalid(`${field} must be one of ${allowed.join(', ')}`)
}

/**
 * Parse a received FeedObject JSON (or JWT claims), validate it and make sure
 * it re-serializes to the same canonical JSON. Returns the normalized object
 * and the ObjId computed from `value` itself.
 */
export function feedObjectFromJsonChecked(value: unknown): [FeedObject, ObjId] {
    return fromJsonChecked<FeedObject>(OBJ_TYPE_FEED, value, FEED_SHAPE, validateFeedObject, {
        label: 'FeedObject',
        before: raw => {
            checkClosed(raw, 'kind', FEED_KINDS)
            checkClosed(raw, 'comment_type', FEED_COMMENT_TYPES)
            checkClosed(raw, 'act', FEED_ACTS)
        },
    })
}

/** The ObjId of a FeedObject as written (`cyfeed:<hex>`); validate first. */
export function feedObjectId(feed: FeedObject): ObjId {
    return buildNamedObjectByJson(OBJ_TYPE_FEED, feed)[0]
}

/** The object a comment or interaction is about: the wrapped object for reposts and quotes, otherwise `comment_on`. */
export function feedCommentTarget(feed: FeedObject): string | undefined {
    if (feed.comment_type === 'repost' || feed.comment_type === 'quote') return feed.wraps
    if (feed.comment_type === undefined) return undefined
    return feed.references?.find(r => r.relation === 'comment_on')?.object_id
}

/** What the announcement fixes as its content: `wraps`, the cover and the media parts. */
export function feedChildObjs(feed: FeedObject): string[] {
    const content = feed.content
    return [feed.wraps, content?.cover, ...(content?.media ?? []).map(m => m.object)].filter((id): id is string => id !== undefined)
}

