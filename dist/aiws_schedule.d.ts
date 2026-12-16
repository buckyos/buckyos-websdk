import { type RelBase, type RelReader } from './aiws_reldate';
export declare const TODO_SCHEMA_ID = "buckyos.todo@1";
export declare const CALENDAR_SCHEMA_ID = "buckyos.calendar@1";
export declare const PLACE_SCHEMA_ID = "buckyos.place@1";
/** The options of a place's `category`. */
export declare const PLACE_CATEGORIES: string[];
export declare const SCHEDULE_WORKSPACE_NAME = "schedule";
export declare const SCHEDULE_TODO_ID = "todo";
export declare const SCHEDULE_CALENDAR_ID = "calendar";
export declare const SCHEDULE_SURFACE_ID = "schedule-board";
export declare const TODO_DONE = "done";
/** “不适用”: a to-do that will not be done. Closed like `done` — no reminders, never overdue — but not done. */
export declare const TODO_SKIPPED = "skipped";
/** A to-do table's tree declaration (subtasks): the standard `parent` field, siblings by `order`. */
export declare const TODO_TREE: {
    readonly parent_field: "parent";
    readonly order_field: "order";
};
export declare const AIWS_PROTOCOL_VERSION = "1.3";
export type Json = null | boolean | number | string | Json[] | {
    [key: string]: Json;
};
export type Op = Record<string, Json>;
/** The languages standard tables are named in: Simplified Chinese ('zh'), Traditional Chinese, English, Japanese,
 * Korean, French, German, Spanish, Russian and Arabic (any other value reads English). */
export type ScheduleLocale = 'zh' | 'zh-TW' | 'en' | 'ja' | 'ko' | 'fr' | 'de' | 'es' | 'ru' | 'ar';
export interface FieldDef {
    field_id: string;
    name: string;
    type: string;
    required?: boolean;
    default?: Json;
    nullable?: boolean;
    options?: {
        option_id: string;
        label: string;
        color?: string;
        icon?: Json;
    }[];
    /** `object_ref` fields: `record` for a reference to a record of `ref_table`. */
    ref_purpose?: string;
    ref_table?: string;
    /** `person` fields: several people. */
    multiple?: boolean;
    submitter?: boolean;
    once?: boolean;
}
export declare function scheduleLabel(locale: ScheduleLocale, key: string): string;
/** The standard fields of a to-do table (`buckyos.todo@1`). */
export declare function todoFields(locale?: ScheduleLocale): FieldDef[];
/** The optional standard field `parent` of a to-do table: a reference to a record of the table itself (subtasks). The
 * table then declares `tree: TODO_TREE`. */
export declare function todoParentField(tableId: string, locale?: ScheduleLocale): FieldDef;
/** The optional standard field `assignee` of a to-do table: the people a to-do is given to. */
export declare function todoAssigneeField(locale?: ScheduleLocale): FieldDef;
/** The ops that give an older to-do table what a new one has: the `parent` field with the tree declaration (subtasks)
 * and / or the `assignee` field — whichever the table (`content` of its `doc.read`) lacks. They need the table's
 * `structure`. */
export declare function todoUpgradeOps(tableId: string, content: {
    fields?: {
        field_id: string;
    }[];
    payload?: Record<string, unknown> | null;
    key_revs?: Record<string, number>;
} | null | undefined, want: {
    subtasks?: boolean;
    assignee?: boolean;
}, locale?: ScheduleLocale): Op[];
/** The standard fields of a calendar table (`buckyos.calendar@1`). */
export declare function calendarFields(locale?: ScheduleLocale): FieldDef[];
/** The standard fields of a place table (`buckyos.place@1`): a place of a trip, a visit, a round — where it is (WGS 84
 * degrees), which day and in what order. */
export declare function placeFields(locale?: ScheduleLocale): FieldDef[];
export type StandardTableKind = 'todo' | 'calendar' | 'place' | 'footprint';
/** The standard table kind of a schema id, or null. */
export declare function standardTableKind(schemaId: string | null | undefined): StandardTableKind | null;
/** `entity.create` of a standard table. A new to-do table comes with subtasks (the `parent` field and the tree
 * declaration) and the `assignee` field; `base_date` gives the table a base date its dates may be relative to. */
export declare function standardTableOp(kind: StandardTableKind, args: {
    entity_id: string;
    parent_id: string;
    order_key: string;
    name?: string;
    locale?: ScheduleLocale;
    base_date?: Json;
}): Op;
export declare function isOrderKey(k: unknown): k is string;
/** A key strictly between `a` and `b` (null: open end), as the core computes it. */
export declare function orderKeyBetween(a?: string | null, b?: string | null): string;
/** `count` keys spread between `a` and `b`, in order. */
export declare function orderKeysBetween(a: string | null, b: string | null, count: number): string[];
/** A record as `doc.read` (`table_record`) and the SQL `_record` column answer it. */
export interface RowLike {
    record_id: string;
    created_seq?: number;
    rev?: number;
    revs?: Record<string, number>;
    values: Record<string, Json | undefined>;
    /** The record's rich-text body (notes), when it has one. */
    body_ref?: {
        entity_id: string;
    };
}
/** A record id: `r` + time + a counter + randomness (lower case, ≤ 64). */
export declare function newRecordId(prefix?: string): string;
/** The value a record-reference field stores for `recordId` of table `tableId` (a to-do's `parent`). */
export declare function recordRef(tableId: string, recordId: string): Json;
/** The record a record-reference value names (into `tableId` when given), or null. SQL columns and older readers give
 * the bare record id: that is taken as it is. */
export declare function recordRefId(value: unknown, tableId?: string): string | null;
/** The people of a `person` value: one principal id, or a list of them. */
export declare function peopleOf(value: unknown): string[];
/** `table.set_values` / `table.unset_values` of `changes` (null or undefined unsets), each cell expected at the rev the
 * row was read with — the core requires it: concurrent writers of other cells merge, the same cell conflicts. */
export declare function setValuesOps(sourceId: string, row: RowLike, changes: Record<string, Json | undefined>): Op[];
export declare function insertRecordOp(sourceId: string, records: {
    record_id: string;
    values: Record<string, Json | undefined>;
}[]): Op;
/** `table.delete_records` of rows as read (each expected at its record rev, as the core requires). */
export declare function deleteRecordsOp(sourceId: string, rows: RowLike[]): Op;
/** An original start as the series writes it: a date as it is, an instant as canonical UTC (`ext` keeps what was
 * written, any RFC 3339 offset). */
export declare function canonicalOriginal(x: string): string;
export interface TodoValues {
    title?: string;
    status?: string;
    /** A date, or `D<n>` in a table with a base date. */
    due?: string | null;
    order?: string | null;
    done_at?: string | null;
    /** The parent to-do's record id (a table with subtasks). */
    parent?: string | null;
    /** Who it is given to: principal ids. */
    assignee?: string[] | null;
    ext?: Record<string, Json> | null;
}
/** A to-do as the controls read it; still the record it came from (`values`, `revs`), so the operations take it. */
export interface TodoItem extends RowLike {
    title: string;
    status: string;
    /** As stored: a date, or `D<n>` (see `todoDueDate`). */
    due: string | null;
    order: string | null;
    /** Its status is `done`. */
    done: boolean;
    /** It is over — `done` or `skipped` (“不适用”): no reminders, never overdue. */
    closed: boolean;
    done_at: string | null;
    /** The parent to-do's record id. */
    parent: string | null;
    /** Who it is given to (principal ids): the `assignee` field, else `ext.assignee`. */
    assignee: string[];
    ext: Record<string, Json>;
}
/** Is a to-do of this status over? `done` and `skipped`; every other status — the ones people add — is open. */
export declare const isClosedStatus: (status: unknown) => boolean;
export declare function todoItem(row: RowLike): TodoItem;
/** A to-do's due date as a reader has it: the date, or null when it has none or it is relative and the base date
 * unknown. */
export declare function todoDueDate(item: {
    due: string | null;
}, reader: RelReader): string | null;
/** Is an open to-do past its due date (`today`: the viewer's date)? One whose date cannot be computed is not. */
export declare function todoOverdue(item: {
    due: string | null;
    closed: boolean;
}, today: string, reader: RelReader): boolean;
/** The built-in icons of a status (an option's `icon`), drawn where the check box is. */
export declare const STATUS_ICONS: readonly ["circle", "half", "check", "dash", "star", "flag", "clock", "pause", "question", "bed", "plane", "ticket", "utensils"];
/** The theme colours of an option's `color` (besides `#rrggbb`): they follow light and dark. */
export declare const OPTION_COLORS: readonly ["accent", "green", "amber", "red", "blue", "purple", "gray"];
/** How the title of a to-do in a status is written. */
export type TitleStyle = 'plain' | 'dim' | 'strike';
export interface StatusLook {
    /** A built-in icon name, or an image of the Workspace. */
    icon: string | {
        entity_id: string;
    };
    /** `#rrggbb`, a theme colour, or null: the text colour. */
    color: string | null;
    title: TitleStyle;
}
/** How a status looks: the option's `icon` and `color` (shared by every reader of the table) and the to-do control's
 * `config.status_style` for the title, over the defaults — an empty circle for `todo` and for statuses people add, a
 * half circle for `doing`, a check and a struck title for `done`, a dash and a dimmed title for `skipped`. */
export declare function statusLook(status: string, option?: {
    color?: unknown;
    icon?: unknown;
} | null, style?: unknown): StatusLook;
/** To-do items in list order: by `order`, items without one last (by id, stable). */
export declare function sortTodos<T extends {
    order: string | null;
    record_id: string;
}>(items: T[]): T[];
/** Add a to-do: `order` between its neighbours (`after` / `before` keys, default: at the end of `items` — of a subtask,
 * its siblings). */
export declare function todoAddOps(sourceId: string, input: TodoValues & {
    title: string;
    record_id?: string;
}, place?: {
    after?: string | null;
    before?: string | null;
    items?: {
        order: string | null;
    }[];
}): {
    record_id: string;
    ops: Op[];
    order: string;
};
/** Complete (or reopen) a to-do: status `done` and `done_at`, or back to `reopenStatus` (default `todo`). */
export declare function todoCompleteOps(sourceId: string, row: RowLike, done: boolean, opts?: {
    now?: string;
    reopenStatus?: string;
}): Op[];
/** “标为不适用”: the to-do will not be done (status `skipped`; the table has that option). */
export declare function todoSkipOps(sourceId: string, row: RowLike): Op[];
/** Move a to-do: to another status (column) and / or a new place (`order`). Completing by moving to `done` stamps
 * `done_at`, leaving it clears it. */
export declare function todoMoveOps(sourceId: string, row: RowLike, to: {
    status?: string;
    order?: string | null;
}, opts?: {
    now?: string;
}): Op[];
/** Change fields of a to-do (title, due, ext …). `ext` is merged into the stored one (null removes a key). */
export declare function todoUpdateOps(sourceId: string, row: RowLike, changes: TodoValues & {
    ext_merge?: Record<string, Json | null>;
}): Op[];
/** The order key for placing an item at `index` among `items` (sorted, the moved one excluded). */
export declare function orderAt(items: {
    order: string | null;
}[], index: number): string;
export interface EventValues {
    title?: string;
    all_day?: boolean;
    start?: string | null;
    end?: string | null;
    start_date?: string | null;
    end_date?: string | null;
    status?: string | null;
    ext?: Record<string, Json> | null;
}
/** One shown occurrence of an event: a single event, an occurrence of a series, or the record overriding one. */
export interface EventOccurrence {
    /** `record_id`, or `<master>@<original>` for an occurrence of a series. */
    id: string;
    /** The record holding what is shown (the master, or the override). */
    row: RowLike;
    /** The series' master when this is an occurrence of a series. */
    master?: RowLike;
    /** The occurrence's original start (its identity in the series). */
    original?: string;
    title: string;
    allDay: boolean;
    /** Timed: instants (ms). */
    startMs?: number;
    endMs?: number;
    /** All-day: dates, end inclusive. */
    startDate?: string;
    endDate?: string;
    status: string | null;
    ext: Record<string, Json>;
    /** The record repeats (a master or an occurrence of one). */
    recurring: boolean;
    /** The record overrides one occurrence of a series (`ext.recurrence_id`). */
    override: boolean;
    /** Shown from `ext.occurrences` an Agent wrote (a rule the subset cannot express). */
    agentWritten: boolean;
    /** The event is written relative to its table's base date: its start as stored (`D0T09:15`, `D-3`). What is shown
     * is computed from it; a move keeps it relative (`eventMoveTimes`). */
    relStart?: string;
    relEnd?: string;
}
/** Is an event written relative to its table's base date? */
export declare function eventIsRelative(row: RowLike): boolean;
/** The date of an instant on a zone's calendar. */
export declare function localDate(ms: number, tz: string): string;
export declare function viewerTimeZone(): string;
/** Every occurrence of the calendar's records overlapping `[fromMs, toMs)`: single events, expanded series (EXDATE
 * removed, overridden occurrences replaced by their override records), and the occurrences an Agent wrote for rules
 * outside the subset. Sorted by start. A series whose rule cannot be read shows its first occurrence only.
 * `base`: the table's base date as this reader has it (`relBaseOf` of the table's read) — events written relative to it
 * are placed where they compute to; while it is unknown they are in no window (`pendingEvents` lists them). */
export declare function calendarOccurrences(rows: RowLike[], window: {
    fromMs: number;
    toMs: number;
}, opts?: {
    viewerTz?: string;
    limit?: number;
    onTruncated?: () => void;
    base?: RelBase | null;
}): EventOccurrence[];
/** An event waiting for its table's base date: written relative to it, and the base date is not set (or this reader
 * cannot read it). */
export interface PendingEvent {
    row: RowLike;
    title: string;
    allDay: boolean;
    /** As stored: `D0T09:15`, `D-3`. */
    relStart: string;
    relEnd?: string;
    status: string | null;
}
/** The events of a calendar table that cannot be placed while its base date is unknown, by day and clock (“出发日未
 * 定”). Empty when the reader has the base date. */
export declare function pendingEvents(rows: RowLike[], base: RelBase | null | undefined): PendingEvent[];
/** The times of an event moved by `startMinutes` (its end by `endMinutes`: a resize moves one of the two), keeping it
 * what it is: an event written relative to the base date stays relative (D-3 a day later is D-2; a clock moves on the
 * day it is written for), a concrete one stays concrete. All-day events move by whole days. Null when the event has no
 * time, or a relative value would leave −999…999. */
export declare function eventMoveTimes(row: RowLike, startMinutes: number, endMinutes?: number): EventTimes | null;
/** A new event: timed (`start` / `end` ISO) or all-day (`start_date` / `end_date`). */
export declare function eventAddOps(sourceId: string, input: EventValues & {
    title: string;
    record_id?: string;
}): {
    record_id: string;
    ops: Op[];
};
/** When an event happens: timed or all-day. In a table with a base date the values may be relative (`D0T09:15`,
 * `D-3`): both of a pair relative, or both concrete. */
export type EventTimes = {
    allDay: false;
    start: string;
    end: string;
} | {
    allDay: true;
    startDate: string;
    endDate: string;
};
/** What an edit of one occurrence changes: its times and / or other fields. */
export interface EventChange {
    times?: EventTimes;
    values?: Omit<EventValues, 'all_day' | 'start' | 'end' | 'start_date' | 'end_date'>;
    /** Keys merged into `ext` (null removes). */
    ext_merge?: Record<string, Json | null>;
    /** A new rule (`null`: stop repeating); only for `all` / `following`. */
    rrule?: string | null;
}
export type RecurrenceScope = 'one' | 'following' | 'all';
export interface CalendarContext {
    /** Every record of the calendar (or at least the series' master and its overrides). */
    rows: RowLike[];
    newRecordId?: () => string;
}
/** The ops of a change of one occurrence of an event (or of a single event): `one` overrides just that occurrence
 * (“仅此一次”), `following` splits the series there (“此后全部”), `all` changes the series (“全部”), shifting its
 * start, its exclusions and its overrides by the same amount. */
export declare function eventEditOps(sourceId: string, occ: Pick<EventOccurrence, 'row' | 'master' | 'original' | 'allDay' | 'startMs' | 'startDate'>, change: EventChange, scope: RecurrenceScope, ctx: CalendarContext): {
    ops: Op[];
    record_id: string;
};
/** Remove one occurrence (“今天不用了”: an exclusion, and its override goes), this and the following ones (the series
 * ends before it), or the whole series with its overrides. A single event is deleted. */
export declare function eventDeleteOps(sourceId: string, occ: Pick<EventOccurrence, 'row' | 'master' | 'original'>, scope: RecurrenceScope, ctx: CalendarContext): Op[];
/** Skip one occurrence (D4: the notification's “skip”). */
export declare const eventSkipOps: (sourceId: string, occ: Pick<EventOccurrence, 'row' | 'master' | 'original'>, ctx: CalendarContext) => Op[];
/** Postpone one occurrence by `minutes` (D4: the notification's “snooze”): an override of that occurrence. */
export declare function eventPostponeOps(sourceId: string, occ: Pick<EventOccurrence, 'row' | 'master' | 'original' | 'allDay' | 'startMs' | 'endMs' | 'startDate' | 'endDate'>, minutes: number, ctx: CalendarContext): {
    ops: Op[];
    record_id: string;
};
export interface ScheduleHandle {
    workspace_id: string;
    epoch: string;
    created: boolean;
    todo: string;
    calendar: string;
}
/** How the schedule talks to the service: one kRPC call whose business failure (`ok: false`) throws — an
 * `AiWorkspaceClient`, or the CLI's service call. */
export interface ScheduleTransport {
    call<T = Record<string, unknown>>(method: string, params: Record<string, unknown>): Promise<T>;
}
/** The person's private schedule (Q5): one Workspace named `schedule`, its to-do table `todo` and calendar table
 * `calendar` (fixed ids), and a page showing both, created the first time. Agents and commands use it by name. */
export declare class ScheduleClient {
    readonly aiws: ScheduleTransport;
    private readonly opts;
    private handle;
    private readonly locale;
    constructor(aiws: ScheduleTransport, opts?: {
        locale?: ScheduleLocale;
        idempotencyKey?: string;
        newRecordId?: () => string;
    });
    /** The schedule Workspace with its two tables (created when missing; concurrent first uses converge). */
    ensure(): Promise<ScheduleHandle>;
    open(ws: {
        workspace_id: string;
        epoch: string;
        created?: boolean;
    }, initialize?: boolean): Promise<ScheduleHandle>;
    private commitTo;
    /** Commit operations into the schedule; a refusal or conflict throws with the service's reason. */
    commit(operations: Op[], message: string): Promise<CommitResult>;
    /** Every live record of a table, as `doc.read` answers one (the SQL `_record` column), by record id. */
    rows(sourceId: string): Promise<RowLike[]>;
    row(sourceId: string, recordId: string): Promise<RowLike>;
    /** The to-dos, open ones by default (`includeDone`: also the closed ones — done, or marked not applicable). */
    todos(opts?: {
        includeDone?: boolean;
    }): Promise<TodoItem[]>;
    addTodo(input: TodoValues & {
        title: string;
        record_id?: string;
    }, place?: {
        after?: string;
        before?: string;
    }): Promise<TodoItem>;
    private commitRowChange;
    completeTodo(recordId: string, done?: boolean): Promise<void>;
    updateTodo(recordId: string, changes: TodoValues & {
        ext_merge?: Record<string, Json | null>;
    }): Promise<void>;
    /** Move a to-do before / after another one, and / or into another status. */
    moveTodo(recordId: string, to: {
        status?: string;
        before?: string;
        after?: string;
    }): Promise<void>;
    removeTodos(recordIds: string[]): Promise<void>;
    /** The base date of a table as the caller has it (null: the table declares none). */
    base(sourceId: string): Promise<RelBase | null>;
    events(window: {
        fromMs: number;
        toMs: number;
    }, opts?: {
        viewerTz?: string;
    }): Promise<EventOccurrence[]>;
    addEvent(input: EventValues & {
        title: string;
        record_id?: string;
    }): Promise<string>;
    /** The occurrence an id names (`record_id` or `<master>@<original>`), from all rows. */
    occurrence(id: string): Promise<{
        occ: EventOccurrence;
        rows: RowLike[];
    }>;
    editEvent(id: string, change: EventChange, scope?: RecurrenceScope): Promise<string>;
    deleteEvent(id: string, scope?: RecurrenceScope): Promise<void>;
}
export interface CommitResult {
    status: 'accepted' | 'conflict' | 'rejected' | 'saved_locally';
    seq?: number;
    commit_id?: string;
    code?: string;
    sub_code?: string;
    detail?: string;
    errors?: {
        code: string;
        sub_code?: string;
        detail?: string;
    }[];
    error?: {
        code: string;
        sub_code?: string;
        detail: string;
        retryable: boolean;
    };
    conflicts?: {
        selector?: unknown;
        entity_id?: string;
        code?: string;
    }[];
}
/** The occurrence an id names among a calendar's rows: a record id, or `<master>@<original>` (an occurrence of a
 * series, overridden or not). `opts.base`: the table's base date, for events written relative to it. */
export declare function findOccurrence(rows: RowLike[], id: string, opts?: {
    base?: RelBase | null;
    viewerTz?: string;
}): EventOccurrence;
/** The schedule page of the private Workspace: a Surface with the calendar and the to-do list side by side. */
export declare function scheduleBoardOps(locale?: ScheduleLocale): Op[];
export { isDate } from './aiws_rrule';
//# sourceMappingURL=aiws_schedule.d.ts.map