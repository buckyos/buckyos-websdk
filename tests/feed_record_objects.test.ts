import fs from 'fs'
import path from 'path'
import {
    feedObjectFromJsonChecked,
    feedObjectId,
    validateFeedObject,
    type FeedObject,
} from '../src/feed_object'
import {
    cleanLine,
    cleanPara,
    moneyFromDecimal,
    normalizeGtin,
    pruneEmpty,
    recordKey,
    recordObjectFromJsonChecked,
    recordObjectId,
    recordSiteOf,
    validateRecordObject,
    type EventObject,
    type RecordObjType,
} from '../src/record_objects'
import { eventToCalendarRecord } from '../src/aiws_event_record'
import { eventAddOps } from '../src/aiws_schedule'

interface ValidVector {
    name: string
    obj_type?: RecordObjType
    object: Record<string, unknown>
    object_id: string
    identity_key?: string
}

interface InvalidVector {
    name: string
    obj_type?: RecordObjType
    object: unknown
    problem: string
}

interface VectorFile {
    valid: ValidVector[]
    invalid: InvalidVector[]
}

// Written by `feed_object_vectors` / `record_object_vectors` of cyfs-ndn ndn-lib, the reference implementation.
const load = (name: string) => JSON.parse(fs.readFileSync(path.join(__dirname, name), 'utf8')) as VectorFile
const FEED = load('feed_object_vectors.json')
const RECORDS = load('record_object_vectors.json')

function errorOf(fn: () => unknown): string {
    try {
        fn()
    } catch (e) {
        return (e as Error).message
    }
    return ''
}

describe('FeedObject vectors', () => {
    it('holds the expected set', () => {
        expect(FEED.valid.length).toBeGreaterThanOrEqual(20)
        expect(FEED.invalid.length).toBeGreaterThanOrEqual(30)
    })

    for (const vector of FEED.valid) {
        it(`accepts ${vector.name}`, () => {
            const [feed, id] = feedObjectFromJsonChecked(vector.object)
            expect(id.toString()).toBe(vector.object_id)
            expect(feedObjectId(feed).toString()).toBe(vector.object_id)
            expect(() => validateFeedObject(feed)).not.toThrow()
        })
    }

    for (const vector of FEED.invalid) {
        it(`rejects ${vector.name}`, () => {
            expect(errorOf(() => feedObjectFromJsonChecked(vector.object))).toContain(vector.problem)
        })
    }
})

describe('record object vectors', () => {
    it('holds the expected set', () => {
        for (const objType of ['cyprod', 'cyorder', 'cyevent', 'cymail']) {
            expect(RECORDS.valid.some(v => v.obj_type === objType)).toBe(true)
            expect(RECORDS.invalid.some(v => v.obj_type === objType)).toBe(true)
        }
    })

    for (const vector of RECORDS.valid) {
        it(`accepts ${vector.name}`, () => {
            const objType = vector.obj_type!
            const [record, id] = recordObjectFromJsonChecked(objType, vector.object)
            expect(id.toString()).toBe(vector.object_id)
            expect(recordObjectId(objType, record).toString()).toBe(vector.object_id)
            expect(recordKey(objType, record)).toBe(vector.identity_key)
            expect(() => validateRecordObject(objType, record)).not.toThrow()
        })
    }

    for (const vector of RECORDS.invalid) {
        it(`rejects ${vector.name}`, () => {
            expect(errorOf(() => recordObjectFromJsonChecked(vector.obj_type!, vector.object))).toContain(vector.problem)
        })
    }
})

describe('writing helpers', () => {
    it('cleans text the way records hold it', () => {
        expect(cleanLine('  Trail\n Jacket\u0000 ', 300)).toBe('Trail Jacket')
        expect(cleanLine('   ', 10)).toBeUndefined()
        expect(cleanLine('abcdef ghi', 7)).toBe('abcdef')
        expect(cleanPara('a\r\n\r\n\r\n\r\nb  c\t', 100)).toBe('a\n\nb c')
    })

    it('reads prices exactly in minor units', () => {
        expect(moneyFromDecimal('1,299.00', 'usd')).toEqual({ amount: 129900, currency: 'USD' })
        expect(moneyFromDecimal('12.900,50', 'EUR')).toEqual({ amount: 1290050, currency: 'EUR' })
        expect(moneyFromDecimal('¥1,280', 'JPY')).toEqual({ amount: 1280, currency: 'JPY' })
        expect(moneyFromDecimal(19.99, 'USD')).toEqual({ amount: 1999, currency: 'USD' })
        expect(moneyFromDecimal('1.005', 'KWD')).toEqual({ amount: 1005, currency: 'KWD' })
        expect(moneyFromDecimal('12.900', 'EUR')).toEqual({ amount: 1290000, currency: 'EUR' })
        expect(moneyFromDecimal('19.9999', 'USD')).toBeNull()
        expect(moneyFromDecimal(19.999, 'USD')).toBeNull()
        expect(moneyFromDecimal('free', 'USD')).toBeNull()
    })

    it('normalizes GTINs with their check digit', () => {
        expect(normalizeGtin('0812345678901')).toBe('00812345678901')
        expect(normalizeGtin('978-0-306-40615-7')).toBe('09780306406157')
        expect(normalizeGtin('00812345678905')).toBeUndefined()
        expect(normalizeGtin('12345')).toBeUndefined()
    })

    it('derives the record site from a URL', () => {
        expect(recordSiteOf('https://WWW.Shop.Example.com/p/1')).toBe('shop.example.com')
        expect(recordSiteOf('not a url')).toBeUndefined()
    })

    it('drops empty values so a built record is canonical', () => {
        const built = pruneEmpty({
            site: 'shop.example.com',
            url: 'https://shop.example.com/p/1',
            name: 'Trail Jacket',
            brand: undefined,
            images: [],
            variant: {},
            offer: { price: { amount: 12900, currency: 'USD' }, seller: '' },
        })
        expect(built).toEqual({
            site: 'shop.example.com',
            url: 'https://shop.example.com/p/1',
            name: 'Trail Jacket',
            offer: { price: { amount: 12900, currency: 'USD' } },
        })
        expect(() => recordObjectFromJsonChecked('cyprod', built)).not.toThrow()
    })

    it('rejects a FeedObject built in code with a section but no act', () => {
        const feed: FeedObject = {
            kind: 'post',
            publisher: 'did:bns:alice',
            iat: 1764001700,
            content: { type: 'link', title: 'x' },
            source: { kind: 'web', original_url: 'https://example.com/', captured_at_ms: 1764001700000, section: 'cart' },
        }
        expect(errorOf(() => validateFeedObject(feed))).toContain('source.section is only allowed with act')
    })
})

describe('eventToCalendarRecord', () => {
    const vector = (name: string) => {
        const found = RECORDS.valid.find(v => v.name === name)!
        const [event] = recordObjectFromJsonChecked('cyevent', found.object)
        return { event: event as EventObject, id: found.object_id }
    }

    it('maps a calendar entry with its zone, rule and exceptions', () => {
        const { event, id } = vector('event_calendar')
        const values = eventToCalendarRecord(event, id)
        expect(values).toEqual({
            title: 'Design review',
            start: '2026-12-08T18:00:00.000Z',
            end: '2026-12-08T19:00:00.000Z',
            status: 'confirmed',
            ext: {
                tz: 'America/Los_Angeles',
                exdate: ['2026-12-22T18:00:00.000Z'],
                rrule: 'FREQ=WEEKLY;BYDAY=TU',
                location: 'https://meet.google.com/abc-defg-hij',
                source: { object: id, uid: event.uid },
            },
        })
        const { ops } = eventAddOps('calendar', { ...values, record_id: 'e1' })
        expect(ops).toHaveLength(1)
    })

    it('keeps a summer start on the same wall clock', () => {
        const { event, id } = vector('event_public')
        const summer = eventToCalendarRecord({ ...event, start: '2026-07-12T18:30:00', end: undefined }, id)
        expect(summer.start).toBe('2026-07-13T01:30:00.000Z')
        expect(eventToCalendarRecord(event, id).start).toBe('2026-12-13T02:30:00.000Z')
    })

    it('maps an all-day override and a public event place', () => {
        const day = vector('event_all_day_override')
        expect(eventToCalendarRecord(day.event, day.id)).toEqual({
            title: 'Office closed',
            all_day: true,
            start_date: '2026-12-24',
            end_date: '2026-12-26',
            ext: { source: { object: day.id, uid: 'holiday-2026-12-24@example.com', recurrence_id: '2026-12-24' } },
        })
        const pub = vector('event_public')
        expect(eventToCalendarRecord(pub.event, pub.id).ext?.location).toBe('Fremont Community Center, 40204 Paseo Padre Pkwy, Fremont, CA 94538')
    })

    it('puts a rule outside the AIWS subset in rule_text, postponed as tentative, floating time in the given zone', () => {
        const { event, id } = vector('event_calendar')
        const values = eventToCalendarRecord({ ...event, tz: undefined, rrule: 'FREQ=HOURLY;INTERVAL=2', status: 'postponed' }, id, { tz: 'Asia/Shanghai' })
        expect(values.start).toBe('2026-12-08T02:00:00.000Z')
        expect(values.status).toBe('tentative')
        expect(values.ext?.rule_text).toBe('FREQ=HOURLY;INTERVAL=2')
        expect(values.ext?.rrule).toBeUndefined()
        expect(values.ext?.tz).toBe('Asia/Shanghai')
    })
})
