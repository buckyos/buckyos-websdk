import { ObjId } from './ndn_types';
export declare const OBJ_TYPE_FEED = "cyfeed";
export declare const OBJ_TYPE_PRODUCT = "cyprod";
export declare const OBJ_TYPE_ORDER = "cyorder";
export declare const OBJ_TYPE_EVENT = "cyevent";
export declare const OBJ_TYPE_MAIL = "cymail";
export declare const OBJ_TYPE_FOOTPRINT = "cyfoot";
/** The ObjTypes of the noun objects a FeedObject announces. */
export declare const FEED_NOUN_TYPES: readonly string[];
export declare const FEED_MAX_OBJECT_BYTES = 65536;
export declare const FEED_MAX_INLINE_TEXT = 8000;
export declare const FEED_MAX_MEDIA_PARTS = 9;
export declare const FEED_TAG_LIMITS: readonly (readonly ['topic' | 'person' | 'place', number])[];
export declare const FEED_MAX_TAG_CHARS = 64;
export declare const FEED_MAX_MENTIONS = 20;
export declare const FEED_MAX_STATUS_TEXT = 40;
export declare const FEED_MAX_STATUS_PRESET = 64;
export declare const FEED_MAX_SOURCE_NAME = 120;
/** Closed value domains: an unknown value is refused. */
export type FeedKind = 'post' | 'comment';
export type FeedCommentType = 'text' | 'like' | 'dislike' | 'bookmark' | 'repost' | 'quote';
export type FeedAct = 'added' | 'changed' | 'removed';
export declare const FEED_KINDS: readonly FeedKind[];
export declare const FEED_COMMENT_TYPES: readonly FeedCommentType[];
export declare const FEED_ACTS: readonly FeedAct[];
/** Open value domains: unknown values are kept and shown through `content`. */
export type FeedContentType = 'files' | 'text' | 'image' | 'video' | 'audio' | 'article' | 'link' | 'product' | 'order' | 'event' | 'email' | 'footprint' | (string & {});
export type FeedSection = 'page' | 'search' | 'cart' | 'wishlist' | 'orders' | 'calendar' | 'listing' | 'inbox' | 'sent' | (string & {});
export type FeedSourceKind = 'web' | 'rss' | 'platform' | (string & {});
export type FeedPublicationCategory = 'work' | 'product' | (string & {});
export interface FeedMediaPart {
    object: string;
    alt?: string;
}
/** The publisher's status carried on a post: a preset of the system list and/or a short text. */
export interface FeedUserStatus {
    preset?: string;
    text?: string;
}
export interface FeedContent {
    type: FeedContentType;
    text?: string;
    title?: string;
    summary?: string;
    cover?: string;
    media?: FeedMediaPart[];
    user_status?: FeedUserStatus;
}
/** People the object @-mentions; omit the whole field when there are none. */
export interface FeedMentions {
    dids: string[];
}
export interface FeedReference {
    /** Open; `comment_on` is the one with rules. */
    relation: string;
    object_id: string;
}
export interface FeedSource {
    kind: FeedSourceKind;
    original_url: string;
    original_author?: string;
    /** Display name of the site or source, 1–120 characters. */
    name?: string;
    captured_at_ms: number;
    /** Which part of the source it was seen in; only together with `act`. */
    section?: FeedSection;
}
/**
 * The immutable announcement unit. Unknown top-level keys are the flattened
 * `meta` of Rust and are kept as they are.
 */
export interface FeedObject {
    kind: FeedKind;
    comment_type?: FeedCommentType;
    publisher: string;
    /** Unix seconds (a JWT registered claim). */
    iat: number;
    nonce?: string;
    /** A DID, or an `https://` / `cyfs://` URL. */
    entry?: string;
    content?: FeedContent;
    wraps?: string;
    references?: FeedReference[];
    tags?: string[];
    source?: FeedSource;
    act?: FeedAct;
    link?: string;
    publication_category?: FeedPublicationCategory;
    /** The previous announcement about the same thing. */
    base_on?: string;
    mentions?: FeedMentions;
    [key: string]: unknown;
}
export declare const FEED_OBJECT_RESERVED_KEYS: readonly string[];
/** `person` / `place` for tags with that prefix, `topic` otherwise. */
export declare function feedTagDimension(tag: string): 'topic' | 'person' | 'place';
/** The tag without its dimension prefix. */
export declare function feedTagValue(tag: string): string;
export declare function validateFeedTags(tags: readonly string[]): void;
export declare function validateFeedMentions(dids: readonly string[]): void;
export declare function validateFeedUserStatus(status: FeedUserStatus): void;
/** Object-level rules (`CYFS 标准对象` §18.4). Throws `NdnError('InvalidData')`. */
export declare function validateFeedObject(feed: FeedObject): void;
/**
 * Parse a received FeedObject JSON (or JWT claims), validate it and make sure
 * it re-serializes to the same canonical JSON. Returns the normalized object
 * and the ObjId computed from `value` itself.
 */
export declare function feedObjectFromJsonChecked(value: unknown): [FeedObject, ObjId];
/** The ObjId of a FeedObject as written (`cyfeed:<hex>`); validate first. */
export declare function feedObjectId(feed: FeedObject): ObjId;
/** The object a comment or interaction is about: the wrapped object for reposts and quotes, otherwise `comment_on`. */
export declare function feedCommentTarget(feed: FeedObject): string | undefined;
/** What the announcement fixes as its content: `wraps`, the cover and the media parts. */
export declare function feedChildObjs(feed: FeedObject): string[];
//# sourceMappingURL=feed_object.d.ts.map