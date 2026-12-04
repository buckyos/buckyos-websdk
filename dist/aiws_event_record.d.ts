import type { EventValues } from './aiws_schedule';
import type { EventObject } from './record_objects';
export interface EventToCalendarOptions {
    /** The zone of a floating time (an event without `tz`) and of an unknown `tz`; defaults to this runtime's zone. */
    tz?: string;
}
/**
 * One `buckyos.calendar@1` record for a `cyevent`. `objectId` is the event's ObjId, kept in `ext.source` with its
 * `uid`, `url` and `recurrence_id` so a later version of the same event finds the record.
 */
export declare function eventToCalendarRecord(event: EventObject, objectId: string, opts?: EventToCalendarOptions): EventValues & {
    title: string;
};
//# sourceMappingURL=aiws_event_record.d.ts.map