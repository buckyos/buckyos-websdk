/* A captured event (`cyevent`, cyfs-ndn `CYFS 标准对象` §22) as one record of the standard calendar table
 * (`buckyos.calendar@1`, buckyos src/frame/aiworkspace/schemas/standard-tables.md). The mapping is mechanical
 * (buckyos notepads/agent-browser-capture-objects-todo.md §5.4); whether it goes into the owner's calendar is the
 * product's decision. The result is the input of `eventAddOps`. */

import { dayOf, isTimeZone, parseRRule, zonedToUtc } from './aiws_rrule'
import type { EventValues, Json } from './aiws_schedule'
import type { EventObject } from './record_objects'

const MAX_LOCATION = 1024
const MAX_RULE_TEXT = 256

export interface EventToCalendarOptions {
    /** The zone of a floating time (an event without `tz`) and of an unknown `tz`; defaults to this runtime's zone. */
    tz?: string
}

function runtimeZone(): string {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    } catch {
        return 'UTC'
    }
}

const cut = (text: string, max: number) => Array.from(text).slice(0, max).join('')

/** `YYYY-MM-DDTHH:MM:SS` in `tz` as the instant the calendar stores (ISO UTC). */
function localToInstant(local: string, tz: string): string {
    const [date, time] = local.split('T')
    const [h, mi, s] = time.split(':').map(Number)
    return new Date(zonedToUtc(dayOf(date), h * 60 + mi, s, tz)).toISOString()
}

/**
 * One `buckyos.calendar@1` record for a `cyevent`. `objectId` is the event's ObjId, kept in `ext.source` with its
 * `uid`, `url` and `recurrence_id` so a later version of the same event finds the record.
 */
export function eventToCalendarRecord(event: EventObject, objectId: string, opts: EventToCalendarOptions = {}): EventValues & { title: string } {
    const fallback = opts.tz && isTimeZone(opts.tz) ? opts.tz : runtimeZone()
    const zone = event.tz && isTimeZone(event.tz) ? event.tz : fallback
    const ext: Record<string, Json> = {}
    const values: EventValues & { title: string } = { title: event.title }

    if (event.all_day) {
        values.all_day = true
        values.start_date = event.start_date
        if (event.end_date && event.end_date !== event.start_date) values.end_date = event.end_date
        if (event.tz) ext.tz = zone
        if (event.exdate?.length) ext.exdate = [...event.exdate]
    } else if (event.start) {
        values.start = localToInstant(event.start, zone)
        if (event.end) values.end = localToInstant(event.end, zone)
        ext.tz = zone
        if (event.exdate?.length) ext.exdate = event.exdate.map(x => localToInstant(x, zone))
    }

    if (event.status) values.status = event.status === 'postponed' ? 'tentative' : event.status

    if (event.rrule) {
        try {
            parseRRule(event.rrule)
            ext.rrule = event.rrule
        } catch {
            ext.rule_text = cut(event.rrule, MAX_RULE_TEXT)
        }
    }

    const location = [event.place?.name, event.place?.address].filter(Boolean).join(', ') || event.online_url
    if (location) ext.location = cut(location, MAX_LOCATION)

    const source: Record<string, Json> = { object: objectId, uid: event.uid }
    if (event.url) source.url = event.url
    if (event.recurrence_id) source.recurrence_id = event.recurrence_id
    ext.source = source

    values.ext = ext
    return values
}
