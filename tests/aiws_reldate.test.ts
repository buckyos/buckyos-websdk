import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  compareRelative, formatRelDate, formatRelTime, isRelative, parseRelDate, parseRelTime, parseRelativeInput, relBaseOf, relativeDayNumber, relativeSortKey, relativeText,
  resolveRelative, shiftDateValue, shiftRelative, sortRelative, toConcrete, toRelative, type RelReader, type RelType,
} from '../src/aiws_reldate'

const FIXTURE = join(__dirname, 'fixtures', 'aiws-reldate-vectors.json')
const KERNEL = join(__dirname, '..', '..', 'buckyos', 'src', 'frame', 'aiworkspace', 'fixtures', 'vectors', 'reldate.json')

interface Vectors {
  literals: { date: { valid: string[]; invalid: string[] }; datetime: { valid: [string, string][]; invalid: string[] } }
  loose: [RelType, string, string | null][]
  resolve: { reader: VReader; cases: [RelType, string, string | null][] }[]
  order: { reader: VReader; cases: [RelType, string, string, -1 | 0 | 1 | null][] }[]
  sort: { reader: VReader; type: RelType; values: string[]; sorted: string[] }[]
  shift: [string, number, number, string | null][]
}
interface VReader { base: { date: string | null; tz: string | null }; viewer_tz: string | null }

const vectors: Vectors = JSON.parse(readFileSync(FIXTURE, 'utf8'))
const reader = (r: VReader): RelReader => ({ base: r.base, viewerTz: r.viewer_tz ?? 'UTC' })

describe('relative dates: the kernel vectors', () => {
  it('is the copy the kernel wrote', () => {
    // the kernel checks its own copy on every test run; side by side the two must be the same file
    if (existsSync(KERNEL)) expect(JSON.parse(readFileSync(KERNEL, 'utf8'))).toEqual(vectors)
  })
  it('reads and writes the canonical forms', () => {
    for (const ok of vectors.literals.date.valid) expect(formatRelDate(parseRelDate(ok)!)).toBe(ok)
    for (const bad of vectors.literals.date.invalid) expect([bad, parseRelDate(bad)]).toEqual([bad, null])
    for (const [input, canonical] of vectors.literals.datetime.valid) expect(formatRelTime(parseRelTime(input)!)).toBe(canonical)
    for (const bad of vectors.literals.datetime.invalid) expect([bad, parseRelTime(bad)]).toEqual([bad, null])
  })
  it('takes what people type', () => {
    for (const [type, text, canonical] of vectors.loose) expect([type, text, parseRelativeInput(type, text)]).toEqual([type, text, canonical])
  })
  it('computes dates and instants for each reader', () => {
    for (const group of vectors.resolve) {
      for (const [type, value, computed] of group.cases) {
        expect([group.reader, type, value, resolveRelative(type, value, reader(group.reader))]).toEqual([group.reader, type, value, computed])
      }
    }
  })
  it('orders values as conditions do', () => {
    for (const group of vectors.order) {
      for (const [type, a, b, order] of group.cases) {
        expect([group.reader, type, a, b, compareRelative(type, a, b, reader(group.reader))]).toEqual([group.reader, type, a, b, order])
      }
    }
  })
  it('sorts as views do', () => {
    for (const s of vectors.sort) {
      const sorted = [...s.values].sort(sortRelative(s.type, reader(s.reader)))
      expect([s.reader, s.type, sorted]).toEqual([s.reader, s.type, s.sorted])
    }
  })
  it('moves a relative value and keeps it relative', () => {
    for (const [value, days, minutes, moved] of vectors.shift) expect([value, days, minutes, shiftRelative(value, days, minutes)]).toEqual([value, days, minutes, moved])
  })
})

describe('relative dates: what the screens need', () => {
  const tokyo: RelReader = { base: { date: '2027-03-24', tz: 'Asia/Tokyo', name: '出发日' }, viewerTz: 'America/Los_Angeles' }
  const unknown: RelReader = { base: { date: null, tz: 'Asia/Tokyo' }, viewerTz: 'UTC' }

  it('tells a relative value from the rest', () => {
    expect(isRelative('D-3')).toBe(true)
    expect(isRelative('D0T09:15+09:00')).toBe(true)
    expect(isRelative('2027-03-24')).toBe(false)
    expect(isRelative('Done')).toBe(false)
    expect(isRelative(3)).toBe(false)
  })
  it('reads a relative value out loud', () => {
    expect(relativeText('D-3')).toBe('D-3')
    expect(relativeText('D0T09:15')).toBe('D0 09:15')
    expect(relativeText('D1T06:10+08:00')).toBe('D1 06:10 +08:00')
    expect(relativeText('D1T06:10Z')).toBe('D1 06:10 UTC')
  })
  it('reads the base date of a table', () => {
    expect(relBaseOf({ base: { date: '2027-03-24', tz: 'Asia/Tokyo', name: '出发日' } })).toEqual({ date: '2027-03-24', tz: 'Asia/Tokyo', name: '出发日' })
    expect(relBaseOf({ base: { date: null } })).toEqual({ date: null, tz: null, name: null })
    expect(relBaseOf({ base: { date: 'soon' } })?.date).toBeNull()
    expect(relBaseOf({})).toBeNull()
    expect(relBaseOf(null)).toBeNull()
  })
  it('numbers the days from the base date', () => {
    expect(relativeDayNumber('date', 'D-3', tokyo)).toBe(-3)
    expect(relativeDayNumber('date', '2027-03-21', tokyo)).toBe(-3)
    expect(relativeDayNumber('date', '2027-03-26', tokyo)).toBe(2)
    // an instant is a day on the calendar of the base date's zone: 16:00 UTC on the 23rd is the 24th in Tokyo
    expect(relativeDayNumber('datetime', '2027-03-23T16:00:00Z', tokyo)).toBe(0)
    expect(relativeDayNumber('datetime', 'D1T06:10', tokyo)).toBe(1)
    expect(relativeDayNumber('date', '2027-03-21', unknown)).toBeNull()
    expect(relativeDayNumber('date', 'D-3', unknown)).toBe(-3)
  })
  it('switches a value between relative and fixed and back', () => {
    expect(toRelative('date', '2027-03-21', tokyo)).toBe('D-3')
    expect(toConcrete('date', 'D-3', tokyo)).toBe('2027-03-21')
    expect(toRelative('datetime', '2027-03-24T00:15:00.000Z', tokyo)).toBe('D0T09:15')
    expect(toConcrete('datetime', 'D0T09:15', tokyo)).toBe('2027-03-24T00:15:00.000Z')
    expect(toRelative('date', 'D5', tokyo)).toBe('D5')
    expect(toRelative('date', '2027-03-21', unknown)).toBeNull()
    expect(toConcrete('date', 'D-3', unknown)).toBeNull()
    expect(toRelative('date', '2035-01-01', tokyo)).toBeNull()
  })
  it('moves a date by days whatever it is', () => {
    expect(shiftDateValue('D-3', 1)).toBe('D-2')
    expect(shiftDateValue('2027-02-28', 1)).toBe('2027-03-01')
    expect(shiftDateValue('D999', 1)).toBeNull()
    expect(shiftDateValue('later', 1)).toBeNull()
  })
  it('keeps uncomputed relative values before the dates in a sort', () => {
    expect(relativeSortKey('date', 'D-3', unknown)[0]).toBe(0)
    expect(relativeSortKey('date', '2027-03-21', unknown)[0]).toBe(1)
    expect(relativeSortKey('date', 'D-3', tokyo)).toEqual(relativeSortKey('date', '2027-03-21', tokyo))
  })
})
