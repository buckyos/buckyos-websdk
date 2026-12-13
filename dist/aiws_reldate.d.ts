/** The largest `|n|` of `D<n>`. */
export declare const REL_MAX = 999;
export type RelType = 'date' | 'datetime';
/** `D<n>`. */
export interface RelDate {
    n: number;
}
/** `D<n>T<HH:MM>` with an optional offset: the wall clock of day `n`. */
export interface RelTime {
    n: number;
    /** Minutes after midnight. */
    minute: number;
    /** Minutes east of UTC; null: the base date's zone, else the reader's own (a floating time). */
    offset: number | null;
}
/** The base date of a table as one reader has it (`doc.read` of the table: `content.base`). `date` null: not set, or
 * not readable by this reader. */
export interface RelBase {
    date: string | null;
    /** The zone relative times without an offset are in (`base_date.tz`). */
    tz?: string | null;
    /** What the base date is called (“出发日”). */
    name?: string | null;
}
/** What a reader computes with: the table's base date (null / undefined: the table declares none) and the reader's
 * own zone (default: this runtime's). */
export interface RelReader {
    base: RelBase | null | undefined;
    viewerTz?: string;
}
/** Days since 1970-01-01 of a concrete date (`YYYY-MM-DD`), or null. */
export declare function relDayOf(date: string): number | null;
/** `YYYY-MM-DD` of a day number. */
export declare function relDateOf(day: number): string;
/** `D<n>`: `n` in −999…999, no plus sign, no leading zeros. */
export declare function parseRelDate(s: string): RelDate | null;
/** `D<n>T<HH:MM>` with an optional `Z` / `±HH:MM` (`+00:00` and `-00:00` are `Z`). */
export declare function parseRelTime(s: string): RelTime | null;
export declare function formatRelDate(d: RelDate): string;
export declare function formatRelTime(t: RelTime): string;
/** Is `v` a relative value (of either kind) in its canonical form? */
export declare function isRelative(v: unknown): v is string;
/** The canonical relative form of what was typed into a date (`-3`, `-3d`, `-3 day`, `d-3`, `D+2`, `3天`) or a
 * datetime field (`D0 9:15`, `d1 6:10 +8`, `-1 23:59`), or null when it is no relative value — a concrete date, text.
 * The kernel takes the canonical form only. */
export declare function parseRelativeInput(type: RelType, text: string): string | null;
/** A relative value as people read it: `D-3`, `D0 09:15`, `D1 06:10 +08:00`. */
export declare function relativeText(value: string): string;
/** The base date of a table from its `doc.read` content (`content.base`: `{ date | null, tz?, name? }`), or null when
 * the table declares none. */
export declare function relBaseOf(content: unknown): RelBase | null;
/** The zone a relative time without an offset is in: the base date's, else the reader's own; a name this runtime does
 * not know is no zone (the reader's own, then UTC). */
export declare function relZone(reader: RelReader): string;
/** A date value as a reader has it: the concrete date, or null when it is relative and the base date unknown. */
export declare function resolveRelDate(value: string, reader: RelReader): string | null;
/** A datetime value as a reader has it: the instant (ms), or null when it is relative and the base date unknown. */
export declare function resolveRelTimeMs(value: string, reader: RelReader): number | null;
/** The stored value of a date / datetime field as a reader computes it: `YYYY-MM-DD`, or the canonical RFC 3339
 * instant; null when it cannot be computed. */
export declare function resolveRelative(type: RelType, value: string, reader: RelReader): string | null;
/** Compare two values of a date or datetime field (R3). With a known base date both are computed first. Without one,
 * relative values compare among themselves and concrete ones among themselves; a relative against a concrete value has
 * no order (null: a condition between the two does not hold). */
export declare function compareRelative(type: RelType, a: string, b: string, reader: RelReader): -1 | 0 | 1 | null;
/** A total order for sorting (R3), as `[class, key]`: by the computed date or instant with a known base date; without
 * one, relative values first (by day, then clock), then the concrete ones. */
export declare function relativeSortKey(type: RelType, value: string, reader: RelReader): [number, number];
/** `relativeSortKey` as a comparator. */
export declare function sortRelative(type: RelType, reader: RelReader): (a: string, b: string) => number;
/** A relative value moved by whole days and minutes (a drag in the calendar keeps it relative); null when the result
 * leaves −999…999 or the value is not relative. */
export declare function shiftRelative(value: string, days: number, minutes?: number): string | null;
/** Which day a value is, counted from the base date (`D几`): of a relative value its `n`, of a concrete one the days
 * between it and the base date (a datetime on the calendar of the zone relative times are in). Null without a base
 * date, or when the value is no date. */
export declare function relativeDayNumber(type: RelType, value: string, reader: RelReader): number | null;
/** “改成相对出发日”: the relative value that computes to this concrete one for this reader — a date as `D<n>`, an
 * instant as the wall clock `D<n>T<HH:MM>` of the zone relative times are in (seconds are dropped). Null without a
 * base date, or when it would leave −999…999. */
export declare function toRelative(type: RelType, value: string, reader: RelReader): string | null;
/** “固定为…”: the concrete value a relative one computes to now (a concrete value is returned as it is); null while the
 * base date is unknown. */
export declare function toConcrete(type: RelType, value: string, reader: RelReader): string | null;
/** A date moved by whole days, staying what it is: a relative value stays relative (`D-3` → `D-2`), a concrete date
 * stays concrete. Null when a relative value would leave its range. */
export declare function shiftDateValue(value: string, days: number): string | null;
//# sourceMappingURL=aiws_reldate.d.ts.map