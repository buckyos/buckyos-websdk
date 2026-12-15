import type { Ed25519Jwk } from './types';
import { ObjId } from './ndn_types';
export { OBJ_TYPE_FOOTPRINT } from './feed_object';
export declare const RECORD_MAX_OBJECT_BYTES = 65536;
export declare const RECORD_MAX_SAFE_INTEGER: number;
export declare const RECORD_MAX_IMAGES = 9;
export declare const RECORD_MAX_URL_CHARS = 2048;
export declare const RECORD_MAX_VARIANT_ITEMS = 8;
/** `amount` in the currency's minor unit (cents for USD, yen for JPY), never a float; ISO 4217 `currency`. */
export interface Money {
    amount: number;
    currency: string;
}
export type PartyRsvp = 'accepted' | 'declined' | 'tentative' | 'needs_action';
export declare const PARTY_RSVP: readonly PartyRsvp[];
/** A person or an organization: at least a name, an email (lower case) or a URL. `rsvp` / `self` only on an event's attendees. */
export interface Party {
    name?: string;
    email?: string;
    url?: string;
    did?: string;
    role?: string;
    rsvp?: PartyRsvp;
    self?: true;
}
/** The shape and rules of a `cyfile`'s `geo`: `lat` / `lon` with 6 decimals, the rest with 1. */
export interface RecordGeo {
    lat: number;
    lon: number;
    alt?: number;
    heading?: number;
    accuracy_m?: number;
}
export interface Place {
    name?: string;
    /** One line. */
    address?: string;
    locality?: string;
    region?: string;
    /** ISO 3166-1 alpha-2. */
    country?: string;
    postal_code?: string;
    geo?: RecordGeo;
}
/** Who an order ships or bills to. `phone` as the page shows it, only whitespace removed; no `geo`. */
export interface Recipient {
    name?: string;
    phone?: string;
    place: Place;
}
declare function validDate(value: string): boolean;
declare function validLocalDatetime(value: string): boolean;
/** `YYYY-MM-DD`, a real calendar day. */
export declare const isRecordDate: typeof validDate;
/** `YYYY-MM-DDTHH:MM:SS`, wall clock without offset. */
export declare const isLocalDatetime: typeof validLocalDatetime;
/** `cyfile:<hex>` exactly. */
export declare function isFileRef(value: string): boolean;
/** A lowercase host name without a leading `www.`. */
export declare function isRecordSite(value: string): boolean;
/** One line of text as a record holds it: whitespace runs collapsed, control characters gone, trimmed, cut to `max`; `undefined` when empty. */
export declare function cleanLine(text: string | null | undefined, max: number): string | undefined;
/** A paragraph: line breaks kept (CRLF → LF, at most one blank line), other control characters gone, trimmed, cut to `max`. */
export declare function cleanPara(text: string | null | undefined, max: number): string | undefined;
/** Drop `undefined`, `null`, `''`, `false`, empty arrays and empty objects, recursively: the canonical form omits them. */
export declare function pruneEmpty<T>(value: T): T;
/** The number of decimals of an ISO 4217 currency (2 unless listed). */
export declare function currencyMinorUnits(currency: string): number;
/**
 * A price as Money: `value` is a number or a decimal string ("1,299.00", "12.900,50"), the amount in the
 * currency's minor unit. `null` when it cannot be read exactly.
 */
export declare function moneyFromDecimal(value: number | string, currency: string): Money | null;
/** GTIN check digit (mod 10, weights 3 and 1 from the right). */
export declare function gtinCheckDigitOk(digits: string): boolean;
/** A GTIN-8/12/13/14 (ISBN-13 included) as a product holds it: digits only, left-padded to 14; `undefined` when the check digit is wrong. */
export declare function normalizeGtin(value: string | number | null | undefined): string | undefined;
/** The record site of a URL: its host name, lower case, without `www.`. */
export declare function recordSiteOf(url: string): string | undefined;
export type ProductAvailability = 'in_stock' | 'out_of_stock' | 'preorder' | 'backorder' | 'limited' | 'discontinued';
export type ProductCondition = 'new' | 'used' | 'refurbished' | 'damaged';
export declare const PRODUCT_AVAILABILITY: readonly ProductAvailability[];
export declare const PRODUCT_CONDITION: readonly ProductCondition[];
export interface ProductOffer {
    price?: Money;
    low_price?: Money;
    high_price?: Money;
    list_price?: Money;
    availability?: ProductAvailability;
    condition?: ProductCondition;
    seller?: string;
    shipping?: Money;
}
/** One item (the chosen variant) of one site as published now, price included. Unknown keys are `meta`. */
export interface ProductObject {
    site: string;
    site_id?: string;
    url: string;
    name: string;
    brand?: string;
    mpn?: string;
    gtin?: string;
    variant?: Record<string, string>;
    category?: string;
    images?: string[];
    offer?: ProductOffer;
    rating_permille?: number;
    lang?: string;
    [key: string]: unknown;
}
export declare const PRODUCT_OBJECT_RESERVED_KEYS: readonly string[];
export declare function validateProductObject(p: ProductObject): void;
export declare function productObjectFromJsonChecked(value: unknown): [ProductObject, ObjId];
export type OrderStatus = 'placed' | 'processing' | 'shipped' | 'delivered' | 'cancelled' | 'returned' | 'refunded';
export declare const ORDER_STATUS: readonly OrderStatus[];
/** An order no longer changes after one of these. */
export declare const ORDER_FINAL_STATUS: readonly OrderStatus[];
export declare const ORDER_CHARGE_KIND: readonly ["subtotal", "shipping", "tax", "discount", "fee", "gift_card", "other"];
export declare const ORDER_SHIPMENT_STATUS: readonly ["shipped", "delivered", "returned"];
export declare const ORDER_DOCUMENT_KIND: readonly ["invoice", "receipt", "credit_note", "packing_slip", "return_label", "other"];
export declare const ORDER_MAX_ITEMS = 100;
export declare const ORDER_MAX_QUANTITY = 1000000;
export interface OrderItem {
    name: string;
    site_id?: string;
    url?: string;
    variant?: Record<string, string>;
    image?: string;
    quantity: number;
    unit_price?: Money;
    total?: Money;
    seller?: Party;
    condition?: ProductCondition;
    /** Only when it differs from the order's. */
    status?: OrderStatus;
    return_by?: string;
    review_url?: string;
}
export interface OrderCharge {
    label: string;
    kind?: (typeof ORDER_CHARGE_KIND)[number];
    amount: Money;
}
export interface OrderPayment {
    method: string;
    last4?: string;
    amount?: Money;
}
export interface OrderShipment {
    carrier?: string;
    tracking?: string;
    tracking_url?: string;
    status?: (typeof ORDER_SHIPMENT_STATUS)[number];
    shipped_on?: string;
    expected_on?: string;
    delivered_on?: string;
    /** Indexes into `items`. */
    items?: number[];
}
export interface OrderRefund {
    amount: Money;
    on?: string;
    reason?: string;
    items?: number[];
}
export interface OrderDocument {
    kind: (typeof ORDER_DOCUMENT_KIND)[number];
    number?: string;
    issued_on?: string;
    name?: string;
    object: string;
}
/** One order the owner placed on one site (a merchant's order id), as complete as the pages show it. */
export interface OrderObject {
    site: string;
    order_id: string;
    url?: string;
    placed_on: string;
    status: OrderStatus;
    seller?: Party;
    buyer?: Party;
    items: OrderItem[];
    total?: Money;
    charges?: OrderCharge[];
    payments?: OrderPayment[];
    ship_to?: Recipient;
    bill_to?: Recipient;
    shipments?: OrderShipment[];
    refunds?: OrderRefund[];
    documents?: OrderDocument[];
    notes?: string;
    [key: string]: unknown;
}
export declare const ORDER_OBJECT_RESERVED_KEYS: readonly string[];
export declare function validateOrderObject(o: OrderObject): void;
export declare function orderObjectFromJsonChecked(value: unknown): [OrderObject, ObjId];
export type EventStatus = 'confirmed' | 'tentative' | 'cancelled' | 'postponed';
export type EventAttendance = 'offline' | 'online' | 'mixed';
export declare const EVENT_STATUS: readonly EventStatus[];
export declare const EVENT_ATTENDANCE: readonly EventAttendance[];
export declare const EVENT_MAX_EXDATE = 1000;
export interface EventTicket {
    name?: string;
    price?: Money;
    low_price?: Money;
    high_price?: Money;
    availability?: ProductAvailability;
}
/**
 * A public event or a calendar entry. Times are wall clock (`YYYY-MM-DDTHH:MM:SS`) in `tz`; an all-day one has
 * `start_date` / `end_date` (inclusive) instead.
 */
export interface EventObject {
    uid: string;
    recurrence_id?: string;
    sequence?: number;
    url?: string;
    title: string;
    summary?: string;
    body?: string;
    all_day?: true;
    start?: string;
    end?: string;
    start_date?: string;
    end_date?: string;
    tz?: string;
    rrule?: string;
    exdate?: string[];
    status?: EventStatus;
    attendance?: EventAttendance;
    place?: Place;
    online_url?: string;
    organizer?: Party;
    performers?: Party[];
    attendees?: Party[];
    tickets?: EventTicket[];
    images?: string[];
    categories?: string[];
    lang?: string;
    [key: string]: unknown;
}
export declare const EVENT_OBJECT_RESERVED_KEYS: readonly string[];
export declare function validateEventObject(e: EventObject): void;
/** `place.geo` holds floats, like a `cyfile`'s `geo`. */
export declare function eventObjectFromJsonChecked(value: unknown): [EventObject, ObjId];
export declare const MAIL_MAX_TEXT = 8000;
export declare const MAIL_MAX_HEADER = 998;
export declare const MAIL_MAX_REFERENCES = 20;
export declare const MAIL_MAX_RECIPIENTS = 200;
export declare const MAIL_MAX_ATTACHMENTS = 32;
export interface MailAttachment {
    name?: string;
    mime?: string;
    size?: number;
    object?: string;
    cid?: string;
}
/** One RFC 5322 message. With the original, every field is parsed from it mechanically. */
export interface MailObject {
    message_id?: string;
    from: Party;
    sender?: Party;
    reply_to?: Party[];
    to?: Party[];
    cc?: Party[];
    bcc?: Party[];
    subject?: string;
    date_ms?: number;
    in_reply_to?: string;
    references?: string[];
    list_id?: string;
    text?: string;
    body?: string;
    html?: string;
    raw?: string;
    attachments?: MailAttachment[];
    lang?: string;
    [key: string]: unknown;
}
export declare const MAIL_OBJECT_RESERVED_KEYS: readonly string[];
export declare function validateMailObject(m: MailObject): void;
export declare function mailObjectFromJsonChecked(value: unknown): [MailObject, ObjId];
export declare const RECORD_OBJ_TYPES: readonly ["cyprod", "cyorder", "cyevent", "cymail", "cyfoot"];
export type RecordObjType = typeof RECORD_OBJ_TYPES[number];
export type RecordObject = ProductObject | OrderObject | EventObject | MailObject | FootprintObject;
/** The checked parse of a noun object of `objType`. */
export declare function recordObjectFromJsonChecked(objType: RecordObjType, value: unknown): [RecordObject, ObjId];
/** Validate a noun object of `objType` built in code. */
export declare function validateRecordObject(objType: RecordObjType, record: RecordObject): void;
/** The ObjId of a noun object as written; validate first. */
export declare function recordObjectId(objType: RecordObjType, record: RecordObject): ObjId;
/**
 * The identity key that chains the versions of one thing: `prod:<site>/<site_id>` (or `prod:<url>`),
 * `order:<site>/<order_id>`, `event:<uid>[#<recurrence_id>]`, `mail:<message_id>` (or `mail:<raw>`, or
 * `mail:<from.email>/<date_ms>/<16 hex of SHA-256(subject)>` read from a web page).
 */
export declare function recordKey(objType: RecordObjType, record: RecordObject): string;
/** The files a noun object holds (its children in the named store). */
export declare function recordChildObjs(objType: RecordObjType, record: RecordObject): string[];
export type FootprintKind = 'arrive' | 'leave' | 'checkin';
export type FootprintOrigin = ({
    url: string;
    app_id?: string;
} | {
    app_id: string;
    url?: string;
}) & {
    workspace_id?: string;
    source_id?: string;
    record_id?: string;
};
export interface FootprintObject {
    v: 1;
    actor: string;
    origin?: FootprintOrigin;
    visit_id: string;
    kind: FootprintKind;
    occurred_at_ms: number;
    tz?: string;
    place: Place;
    companions?: {
        name: string;
        did?: string;
    }[];
    stamp?: string;
    title?: string;
    note?: string;
    attachments?: string[];
}
export declare function footprintObjectFromJsonChecked(value: unknown): [FootprintObject, ObjId];
export declare function validateFootprintObject(f: FootprintObject): void;
export declare function footprintFromObjDataChecked(expected: string, data: string): FootprintObject;
export declare function verifyFootprintJwt(expected: string, jwt: string, signer: string, key: Ed25519Jwk): Promise<FootprintObject>;
export declare function footprintIdentityKey(f: Pick<FootprintObject, 'actor' | 'visit_id' | 'kind'>): string;
export declare function footprintChildObjs(f: FootprintObject): string[];
export declare function newFootprintVisitId(): string;
export type FootprintInput = Omit<FootprintObject, 'v' | 'visit_id' | 'occurred_at_ms'> & Partial<Pick<FootprintObject, 'visit_id' | 'occurred_at_ms'>>;
export declare function buildFootprint(input: FootprintInput, original?: FootprintObject): FootprintObject;
//# sourceMappingURL=record_objects.d.ts.map