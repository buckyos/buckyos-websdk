/* Relative dates and times of AI Workspace (buckyos notepads/aiws-todo-calendar-todo.md R1–R5): a date or datetime
 * field of a table with a base date may hold `D<n>` / `D<n>T<HH:MM>[Z|±HH:MM]` — `D-3` is three days before the base
 * date, `D0T09:15` a quarter past nine on it. What is stored is always the relative form; every reader computes the
 * concrete date from the value and the base date as that reader has it. This is the one implementation the Desktop,
 * the controls and the CLI share; the kernel has the same algorithm (`core/src/reldate.rs`) and both are checked
 * against the same vectors (`tests/fixtures/aiws-reldate-vectors.json`). */

import { isTimeZone, wallToInstant, zonedParts } from './aiws_rrule'

/** The largest `|n|` of `D<n>`. */
export const REL_MAX = 999

export type RelType = 'date' | 'datetime'

/** `D<n>`. */
export interface RelDate {
  n: number
}

/** `D<n>T<HH:MM>` with an optional offset: the wall clock of day `n`. */
export interface RelTime {
  n: number
  /** Minutes after midnight. */
  minute: number
  /** Minutes east of UTC; null: the base date's zone, else the reader's own (a floating time). */
  offset: number | null
}

/** The base date of a table as one reader has it (`doc.read` of the table: `content.base`). `date` null: not set, or
 * not readable by this reader. */
export interface RelBase {
  date: string | null
  /** The zone relative times without an offset are in (`base_date.tz`). */
  tz?: string | null
  /** What the base date is called (“出发日”). */
  name?: string | null
}

/** What a reader computes with: the table's base date (null / undefined: the table declares none) and the reader's
 * own zone (default: this runtime's). */
export interface RelReader {
  base: RelBase | null | undefined
  viewerTz?: string
}

const DAY_MS = 86_400_000
// day numbers of the years 0001…9999: what a date text can say
const DAY_MIN = -719_162
const DAY_MAX = 2_932_896

// ---- the calendar (proleptic Gregorian, any year: `Date.UTC` moves the years 0–99 into the 1900s)

function daysFromCivil(y: number, m: number, d: number): number {
  y -= m <= 2 ? 1 : 0
  const era = Math.floor(y / 400)
  const yoe = y - era * 400
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy
  return era * 146_097 + doe - 719_468
}

function civilFromDays(z: number): [number, number, number] {
  z += 719_468
  const era = Math.floor(z / 146_097)
  const doe = z - era * 146_097
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36_524) - Math.floor(doe / 146_096)) / 365)
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100))
  const mp = Math.floor((5 * doy + 2) / 153)
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1
  const m = mp + (mp < 10 ? 3 : -9)
  return [yoe + era * 400 + (m <= 2 ? 1 : 0), m, d]
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0')

/** Days since 1970-01-01 of a concrete date (`YYYY-MM-DD`), or null. */
export function relDayOf(date: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!m) return null
  const y = +m[1], mo = +m[2], d = +m[3]
  if (y < 1 || mo < 1 || mo > 12 || d < 1) return null
  const day = daysFromCivil(y, mo, d)
  const [yy, mm, dd] = civilFromDays(day)
  return yy === y && mm === mo && dd === d ? day : null
}

/** `YYYY-MM-DD` of a day number. */
export function relDateOf(day: number): string {
  const [y, m, d] = civilFromDays(day)
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`
}

// ---- the canonical forms (what the kernel stores)

function parseN(s: string): number | null {
  if (!/^-?(0|[1-9]\d{0,2})$/.test(s) || s === '-0') return null
  return Number(s)
}

function clock(s: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(s)
  if (!m) return null
  const h = +m[1], mi = +m[2]
  return h <= 23 && mi <= 59 ? h * 60 + mi : null
}

/** `D<n>`: `n` in −999…999, no plus sign, no leading zeros. */
export function parseRelDate(s: string): RelDate | null {
  if (typeof s !== 'string' || s[0] !== 'D') return null
  const n = parseN(s.slice(1))
  return n === null ? null : { n }
}

/** `D<n>T<HH:MM>` with an optional `Z` / `±HH:MM` (`+00:00` and `-00:00` are `Z`). */
export function parseRelTime(s: string): RelTime | null {
  if (typeof s !== 'string' || s[0] !== 'D') return null
  const t = s.indexOf('T')
  if (t < 0) return null
  const n = parseN(s.slice(1, t))
  const rest = s.slice(t + 1)
  if (n === null || rest.length < 5) return null
  const minute = clock(rest.slice(0, 5))
  if (minute === null) return null
  const zone = rest.slice(5)
  let offset: number | null = null
  if (zone === 'Z') offset = 0
  else if (zone !== '') {
    const sign = zone[0] === '+' ? 1 : zone[0] === '-' ? -1 : 0
    const c = clock(zone.slice(1))
    if (!sign || c === null) return null
    offset = sign * c + 0
  }
  return { n, minute, offset }
}

export function formatRelDate(d: RelDate): string {
  return `D${d.n}`
}

export function formatRelTime(t: RelTime): string {
  const head = `D${t.n}T${pad(Math.floor(t.minute / 60))}:${pad(t.minute % 60)}`
  if (t.offset === null) return head
  if (t.offset === 0) return `${head}Z`
  const o = Math.abs(t.offset)
  return `${head}${t.offset < 0 ? '-' : '+'}${pad(Math.floor(o / 60))}:${pad(o % 60)}`
}

/** Is `v` a relative value (of either kind) in its canonical form? */
export function isRelative(v: unknown): v is string {
  return typeof v === 'string' && v[0] === 'D' && (parseRelDate(v) !== null || parseRelTime(v) !== null)
}

// ---- what a person may type (R1, R4)

const UNIT = '(?:d|days?|天|日)'

/** The canonical relative form of what was typed into a date (`-3`, `-3d`, `-3 day`, `d-3`, `D+2`, `3天`) or a
 * datetime field (`D0 9:15`, `d1 6:10 +8`, `-1 23:59`), or null when it is no relative value — a concrete date, text.
 * The kernel takes the canonical form only. */
export function parseRelativeInput(type: RelType, text: string): string | null {
  const s = (text ?? '').trim()
  const day = (sign: string, digits: string): number | null => {
    const n = Number(digits) * (sign === '-' ? -1 : 1)
    return Number.isInteger(n) && Math.abs(n) <= REL_MAX ? n + 0 : null
  }
  if (type === 'date') {
    const m = new RegExp(`^d?\\s*([+-]?)\\s*(\\d{1,4})\\s*${UNIT}?$`, 'i').exec(s)
    if (!m) return null
    const n = day(m[1], m[2])
    return n === null ? null : formatRelDate({ n })
  }
  const m = new RegExp(`^d?\\s*([+-]?)\\s*(\\d{1,4})\\s*${UNIT}?(?:t|\\s+)(\\d{1,2})(?::(\\d{2}))?\\s*(z|[+-]\\d{1,2}(?::?\\d{2})?)?$`, 'i').exec(s)
  if (!m) return null
  const n = day(m[1], m[2])
  const h = +m[3], mi = m[4] === undefined ? 0 : +m[4]
  if (n === null || h > 23 || mi > 59) return null
  let offset: number | null = null
  if (m[5]) {
    if (/^z$/i.test(m[5])) offset = 0
    else {
      const z = /^([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(m[5])!
      const oh = +z[2], om = z[3] === undefined ? 0 : +z[3]
      if (oh > 23 || om > 59) return null
      offset = (z[1] === '-' ? -1 : 1) * (oh * 60 + om) + 0
    }
  }
  return formatRelTime({ n, minute: h * 60 + mi, offset })
}

/** A relative value as people read it: `D-3`, `D0 09:15`, `D1 06:10 +08:00`. */
export function relativeText(value: string): string {
  const t = parseRelTime(value)
  if (!t) return value
  const s = formatRelTime(t)
  const at = s.indexOf('T')
  const zone = s.slice(at + 6)
  return `${s.slice(0, at)} ${s.slice(at + 1, at + 6)}${zone === 'Z' ? ' UTC' : zone ? ` ${zone}` : ''}`
}

// ---- computing (R3)

/** The base date of a table from its `doc.read` content (`content.base`: `{ date | null, tz?, name? }`), or null when
 * the table declares none. */
export function relBaseOf(content: unknown): RelBase | null {
  const b = (content as { base?: unknown } | null | undefined)?.base as Record<string, unknown> | undefined
  if (!b || typeof b !== 'object') return null
  return {
    date: typeof b.date === 'string' && relDayOf(b.date) !== null ? b.date : null,
    tz: typeof b.tz === 'string' ? b.tz : null,
    name: typeof b.name === 'string' ? b.name : null,
  }
}

function runtimeZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { return 'UTC' }
}

const baseDay = (reader: RelReader): number | null => (reader.base?.date ? relDayOf(reader.base.date) : null)

/** The zone a relative time without an offset is in: the base date's, else the reader's own; a name this runtime does
 * not know is no zone (the reader's own, then UTC). */
export function relZone(reader: RelReader): string {
  const tz = reader.base?.tz
  if (tz && isTimeZone(tz)) return tz
  const own = reader.viewerTz ?? runtimeZone()
  return isTimeZone(own) ? own : 'UTC'
}

/** A date value as a reader has it: the concrete date, or null when it is relative and the base date unknown. */
export function resolveRelDate(value: string, reader: RelReader): string | null {
  const r = parseRelDate(value)
  if (!r) return relDayOf(value) === null ? null : value
  const base = baseDay(reader)
  if (base === null) return null
  const day = base + r.n
  return day < DAY_MIN || day > DAY_MAX ? null : relDateOf(day)
}

/** A datetime value as a reader has it: the instant (ms), or null when it is relative and the base date unknown. */
export function resolveRelTimeMs(value: string, reader: RelReader): number | null {
  const t = parseRelTime(value)
  if (!t) {
    const ms = Date.parse(value)
    return Number.isFinite(ms) && /^\d{4}-\d{2}-\d{2}T/.test(value) ? ms : null
  }
  const base = baseDay(reader)
  if (base === null) return null
  const day = base + t.n
  // a day off the edge of the calendar is no instant either (a zone may move it by one more)
  if (day < DAY_MIN + 2 || day > DAY_MAX - 2) return null
  if (t.offset !== null) return day * DAY_MS + (t.minute - t.offset) * 60_000
  return wallToInstant(day * DAY_MS + t.minute * 60_000, relZone(reader))
}

/** The stored value of a date / datetime field as a reader computes it: `YYYY-MM-DD`, or the canonical RFC 3339
 * instant; null when it cannot be computed. */
export function resolveRelative(type: RelType, value: string, reader: RelReader): string | null {
  if (type === 'date') return resolveRelDate(value, reader)
  const ms = resolveRelTimeMs(value, reader)
  return ms === null ? null : new Date(ms).toISOString()
}

const sign = (n: number): -1 | 0 | 1 => (n < 0 ? -1 : n > 0 ? 1 : 0)

// what two relative times compare by while the base date is unknown: the day, then the clock — after their offsets
// when both carry one
function relTimeOrder(a: RelTime, b: RelTime): -1 | 0 | 1 {
  if (a.offset !== null && b.offset !== null) return sign(a.n * 1440 + a.minute - a.offset - (b.n * 1440 + b.minute - b.offset))
  return sign(a.n - b.n || a.minute - b.minute)
}

/** Compare two values of a date or datetime field (R3). With a known base date both are computed first. Without one,
 * relative values compare among themselves and concrete ones among themselves; a relative against a concrete value has
 * no order (null: a condition between the two does not hold). */
export function compareRelative(type: RelType, a: string, b: string, reader: RelReader): -1 | 0 | 1 | null {
  const known = baseDay(reader) !== null
  if (type === 'datetime') {
    const x = parseRelTime(a), y = parseRelTime(b)
    if ((!x && !y) || known) {
      const p = resolveRelTimeMs(a, reader), q = resolveRelTimeMs(b, reader)
      return p === null || q === null ? null : sign(p - q)
    }
    return x && y ? relTimeOrder(x, y) : null
  }
  const x = parseRelDate(a), y = parseRelDate(b)
  if (!x && !y) return a < b ? -1 : a > b ? 1 : 0
  if (known) {
    const p = resolveRelDate(a, reader), q = resolveRelDate(b, reader)
    return p === null || q === null ? null : p < q ? -1 : p > q ? 1 : 0
  }
  return x && y ? sign(x.n - y.n) : null
}

/** A total order for sorting (R3), as `[class, key]`: by the computed date or instant with a known base date; without
 * one, relative values first (by day, then clock), then the concrete ones. */
export function relativeSortKey(type: RelType, value: string, reader: RelReader): [number, number] {
  if (type === 'datetime') {
    const ms = resolveRelTimeMs(value, reader)
    if (ms !== null) return [1, ms]
    const t = parseRelTime(value)
    return t ? [0, t.n * 1440 + t.minute - (t.offset ?? 0)] : [1, Number.MAX_SAFE_INTEGER]
  }
  const date = resolveRelDate(value, reader)
  if (date !== null) return [1, relDayOf(date)!]
  const r = parseRelDate(value)
  return r ? [0, r.n] : [1, Number.MAX_SAFE_INTEGER]
}

/** `relativeSortKey` as a comparator. */
export function sortRelative(type: RelType, reader: RelReader): (a: string, b: string) => number {
  return (a, b) => {
    const x = relativeSortKey(type, a, reader), y = relativeSortKey(type, b, reader)
    return x[0] - y[0] || sign(x[1] - y[1])
  }
}

/** A relative value moved by whole days and minutes (a drag in the calendar keeps it relative); null when the result
 * leaves −999…999 or the value is not relative. */
export function shiftRelative(value: string, days: number, minutes = 0): string | null {
  const r = parseRelDate(value)
  if (r) {
    const n = r.n + days
    return Math.abs(n) <= REL_MAX ? formatRelDate({ n: n + 0 }) : null
  }
  const t = parseRelTime(value)
  if (!t) return null
  const total = (t.n + days) * 1440 + t.minute + minutes
  const n = Math.floor(total / 1440), minute = total - n * 1440
  return Math.abs(n) <= REL_MAX ? formatRelTime({ n: n + 0, minute, offset: t.offset }) : null
}

/** Which day a value is, counted from the base date (`D几`): of a relative value its `n`, of a concrete one the days
 * between it and the base date (a datetime on the calendar of the zone relative times are in). Null without a base
 * date, or when the value is no date. */
export function relativeDayNumber(type: RelType, value: string, reader: RelReader): number | null {
  const rel = type === 'date' ? parseRelDate(value) : parseRelTime(value)
  if (rel) return rel.n
  const base = baseDay(reader)
  if (base === null) return null
  if (type === 'date') {
    const day = relDayOf(value)
    return day === null ? null : day - base
  }
  const ms = resolveRelTimeMs(value, reader)
  if (ms === null) return null
  const p = zonedParts(ms, relZone(reader))
  return daysFromCivil(p.y, p.m, p.d) - base
}

/** “改成相对出发日”: the relative value that computes to this concrete one for this reader — a date as `D<n>`, an
 * instant as the wall clock `D<n>T<HH:MM>` of the zone relative times are in (seconds are dropped). Null without a
 * base date, or when it would leave −999…999. */
export function toRelative(type: RelType, value: string, reader: RelReader): string | null {
  if (isRelative(value)) return value
  const n = relativeDayNumber(type, value, reader)
  if (n === null || Math.abs(n) > REL_MAX) return null
  if (type === 'date') return formatRelDate({ n })
  const p = zonedParts(resolveRelTimeMs(value, reader)!, relZone(reader))
  return formatRelTime({ n, minute: p.h * 60 + p.mi, offset: null })
}

/** “固定为…”: the concrete value a relative one computes to now (a concrete value is returned as it is); null while the
 * base date is unknown. */
export function toConcrete(type: RelType, value: string, reader: RelReader): string | null {
  return resolveRelative(type, value, reader)
}

/** A date moved by whole days, staying what it is: a relative value stays relative (`D-3` → `D-2`), a concrete date
 * stays concrete. Null when a relative value would leave its range. */
export function shiftDateValue(value: string, days: number): string | null {
  if (parseRelDate(value)) return shiftRelative(value, days)
  const day = relDayOf(value)
  return day === null ? null : relDateOf(day + days)
}
