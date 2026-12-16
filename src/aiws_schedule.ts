/* The standard to-do and calendar data of AI Workspace (buckyos aiworkspace control mechanism TODO G8–G11): the two
 * table schemas (`buckyos.todo@1`, `buckyos.calendar@1`; and the map's `buckyos.place@1`), the contract is buckyos src/frame/aiworkspace/schemas/
 * standard-tables.md, checked by the core at admission), the operations that read and change them — add, complete,
 * move, reschedule one / following / all occurrences, skip, postpone — and the person's private schedule Workspace
 * (`ws.ensure { name: "schedule" }`, fixed table ids `todo` and `calendar`). The official controls, the Agent commands
 * and notification buttons all use these builders: one meaning per action (07). Pure functions build operations; the
 * `ScheduleClient` at the end commits them over an `AiWorkspaceClient`. */

import { FOOTPRINT_SCHEMA_ID, footprintFields } from './aiws_footprint_record'
import { AiwsFailure } from './aiworkspace_client'
import { dayOf, dateOf, expandSeries, formatRRule, isDate, occurrenceId, parseRRule, seriesStartOf, type Occurrence, type RRule } from './aiws_rrule'
import { isRelative, parseRelDate, parseRelTime, relBaseOf, relDayOf, resolveRelDate, resolveRelTimeMs, shiftRelative, type RelBase, type RelReader } from './aiws_reldate'

export const TODO_SCHEMA_ID = 'buckyos.todo@1'
export const CALENDAR_SCHEMA_ID = 'buckyos.calendar@1'
export const PLACE_SCHEMA_ID = 'buckyos.place@1'
/** The options of a place's `category`. */
export const PLACE_CATEGORIES = ['sight', 'food', 'lodging', 'transport', 'shop', 'other']
export const SCHEDULE_WORKSPACE_NAME = 'schedule'
export const SCHEDULE_TODO_ID = 'todo'
export const SCHEDULE_CALENDAR_ID = 'calendar'
export const SCHEDULE_SURFACE_ID = 'schedule-board'
export const TODO_DONE = 'done'
/** “不适用”: a to-do that will not be done. Closed like `done` — no reminders, never overdue — but not done. */
export const TODO_SKIPPED = 'skipped'
/** A to-do table's tree declaration (subtasks): the standard `parent` field, siblings by `order`. */
export const TODO_TREE = { parent_field: 'parent', order_field: 'order' } as const
export const AIWS_PROTOCOL_VERSION = '1.3'

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export type Op = Record<string, Json>
/** The languages standard tables are named in: Simplified Chinese ('zh'), Traditional Chinese, English, Japanese,
 * Korean, French, German, Spanish, Russian and Arabic (any other value reads English). */
export type ScheduleLocale = 'zh' | 'zh-TW' | 'en' | 'ja' | 'ko' | 'fr' | 'de' | 'es' | 'ru' | 'ar'

export interface FieldDef {
  field_id: string
  name: string
  type: string
  required?: boolean
  default?: Json
  nullable?: boolean
  options?: { option_id: string; label: string; color?: string; icon?: Json }[]
  /** `object_ref` fields: `record` for a reference to a record of `ref_table`. */
  ref_purpose?: string
  ref_table?: string
  /** `person` fields: several people. */
  multiple?: boolean
  submitter?: boolean
  once?: boolean
}

const LABELS: Record<ScheduleLocale, Record<string, string>> = {
  zh: {
    title: '标题', status: '状态', due: '截止', order: '顺序', done_at: '完成时间', ext: '扩展',
    todo: '待办', doing: '进行中', done: '已完成', skipped: '不适用', parent: '父任务', assignee: '负责人',
    all_day: '全天', start: '开始', end: '结束', start_date: '开始日期', end_date: '结束日期',
    confirmed: '已确认', tentative: '暂定', cancelled: '已取消',
    todo_table: '待办', calendar_table: '日程', workspace: '我的日程', board: '日程',
    place_title: '名称', address: '地址', lat: '纬度', lon: '经度', category: '类别', day: '第几天', date: '日期', note: '备注', url: '链接',
    sight: '景点', food: '餐饮', lodging: '住宿', transport: '交通', shop: '购物', other: '其他', footprint_table: '足迹', place_table: '地点',
  },
  en: {
    title: 'Title', status: 'Status', due: 'Due', order: 'Order', done_at: 'Completed', ext: 'Extension',
    todo: 'To do', doing: 'In progress', done: 'Done', skipped: 'Not applicable', parent: 'Parent', assignee: 'Assignee',
    all_day: 'All day', start: 'Start', end: 'End', start_date: 'Start date', end_date: 'End date',
    confirmed: 'Confirmed', tentative: 'Tentative', cancelled: 'Cancelled',
    todo_table: 'To-do', calendar_table: 'Calendar', workspace: 'My schedule', board: 'Schedule',
    place_title: 'Name', address: 'Address', lat: 'Latitude', lon: 'Longitude', category: 'Category', day: 'Day', date: 'Date', note: 'Note', url: 'Link',
    sight: 'Sight', food: 'Food', lodging: 'Lodging', transport: 'Transport', shop: 'Shopping', other: 'Other', footprint_table: 'Footprints', place_table: 'Places',
  },
  'zh-TW': {
    title: '標題', status: '狀態', due: '截止', order: '順序', done_at: '完成時間', ext: '擴充',
    todo: '待辦', doing: '進行中', done: '已完成', skipped: '不適用', parent: '父任務', assignee: '負責人',
    all_day: '全天', start: '開始', end: '結束', start_date: '開始日期', end_date: '結束日期',
    confirmed: '已確認', tentative: '暫定', cancelled: '已取消',
    todo_table: '待辦事項', calendar_table: '行程', workspace: '我的行程', board: '行程',
    place_title: '名稱', address: '地址', lat: '緯度', lon: '經度', category: '類別', day: '第幾天', date: '日期', note: '備註', url: '連結',
    sight: '景點', food: '餐飲', lodging: '住宿', transport: '交通', shop: '購物', other: '其他', footprint_table: '足跡', place_table: '地點',
  },
  ja: {
    title: 'タイトル', status: 'ステータス', due: '期限', order: '順序', done_at: '完了日時', ext: '拡張',
    todo: '未着手', doing: '進行中', done: '完了', skipped: '対象外', parent: '親タスク', assignee: '担当者',
    all_day: '終日', start: '開始', end: '終了', start_date: '開始日', end_date: '終了日',
    confirmed: '確定', tentative: '仮', cancelled: 'キャンセル',
    todo_table: 'ToDo', calendar_table: '予定', workspace: 'マイスケジュール', board: 'スケジュール',
    place_title: '名前', address: '住所', lat: '緯度', lon: '経度', category: 'カテゴリ', day: '日目', date: '日付', note: 'メモ', url: 'リンク',
    sight: '観光', food: '食事', lodging: '宿泊', transport: '交通', shop: '買い物', other: 'その他', footprint_table: '足跡', place_table: '場所',
  },
  ko: {
    title: '제목', status: '상태', due: '마감', order: '순서', done_at: '완료 시각', ext: '확장',
    todo: '할 일', doing: '진행 중', done: '완료', skipped: '해당 없음', parent: '상위 작업', assignee: '담당자',
    all_day: '종일', start: '시작', end: '종료', start_date: '시작일', end_date: '종료일',
    confirmed: '확정', tentative: '미정', cancelled: '취소됨',
    todo_table: '할 일', calendar_table: '일정', workspace: '내 일정', board: '일정',
    place_title: '이름', address: '주소', lat: '위도', lon: '경도', category: '분류', day: '일차', date: '날짜', note: '메모', url: '링크',
    sight: '명소', food: '음식', lodging: '숙소', transport: '교통', shop: '쇼핑', other: '기타', footprint_table: '발자취', place_table: '장소',
  },
  fr: {
    title: 'Titre', status: 'Statut', due: 'Échéance', order: 'Ordre', done_at: 'Terminé le', ext: 'Extension',
    todo: 'À faire', doing: 'En cours', done: 'Terminé', skipped: 'Sans objet', parent: 'Tâche parente', assignee: 'Responsable',
    all_day: 'Toute la journée', start: 'Début', end: 'Fin', start_date: 'Date de début', end_date: 'Date de fin',
    confirmed: 'Confirmé', tentative: 'Provisoire', cancelled: 'Annulé',
    todo_table: 'Tâches', calendar_table: 'Calendrier', workspace: 'Mon agenda', board: 'Agenda',
    place_title: 'Nom', address: 'Adresse', lat: 'Latitude', lon: 'Longitude', category: 'Catégorie', day: 'Jour', date: 'Date', note: 'Note', url: 'Lien',
    sight: 'Visite', food: 'Restauration', lodging: 'Hébergement', transport: 'Transport', shop: 'Shopping', other: 'Autre', footprint_table: 'Visites', place_table: 'Lieux',
  },
  de: {
    title: 'Titel', status: 'Status', due: 'Fällig', order: 'Reihenfolge', done_at: 'Erledigt am', ext: 'Erweiterung',
    todo: 'Offen', doing: 'In Arbeit', done: 'Erledigt', skipped: 'Entfällt', parent: 'Übergeordnete Aufgabe', assignee: 'Zuständig',
    all_day: 'Ganztägig', start: 'Beginn', end: 'Ende', start_date: 'Startdatum', end_date: 'Enddatum',
    confirmed: 'Bestätigt', tentative: 'Vorläufig', cancelled: 'Abgesagt',
    todo_table: 'Aufgaben', calendar_table: 'Kalender', workspace: 'Mein Terminplan', board: 'Terminplan',
    place_title: 'Name', address: 'Adresse', lat: 'Breitengrad', lon: 'Längengrad', category: 'Kategorie', day: 'Tag', date: 'Datum', note: 'Notiz', url: 'Link',
    sight: 'Sehenswürdigkeit', food: 'Essen', lodging: 'Unterkunft', transport: 'Verkehr', shop: 'Einkaufen', other: 'Sonstiges', footprint_table: 'Besuche', place_table: 'Orte',
  },
  es: {
    title: 'Título', status: 'Estado', due: 'Vencimiento', order: 'Orden', done_at: 'Completado el', ext: 'Extensión',
    todo: 'Pendiente', doing: 'En curso', done: 'Hecho', skipped: 'No aplica', parent: 'Tarea principal', assignee: 'Responsable',
    all_day: 'Todo el día', start: 'Inicio', end: 'Fin', start_date: 'Fecha de inicio', end_date: 'Fecha de fin',
    confirmed: 'Confirmado', tentative: 'Provisional', cancelled: 'Cancelado',
    todo_table: 'Tareas', calendar_table: 'Calendario', workspace: 'Mi agenda', board: 'Agenda',
    place_title: 'Nombre', address: 'Dirección', lat: 'Latitud', lon: 'Longitud', category: 'Categoría', day: 'Día', date: 'Fecha', note: 'Nota', url: 'Enlace',
    sight: 'Lugar de interés', food: 'Comida', lodging: 'Alojamiento', transport: 'Transporte', shop: 'Compras', other: 'Otro', footprint_table: 'Visitas', place_table: 'Lugares',
  },
  ar: {
    title: 'العنوان', status: 'الحالة', due: 'تاريخ الاستحقاق', order: 'الترتيب', done_at: 'وقت الإكمال', ext: 'بيانات إضافية',
    todo: 'قيد الانتظار', doing: 'قيد التنفيذ', done: 'مكتملة', skipped: 'لا ينطبق', parent: 'المهمة الأصلية', assignee: 'المسؤول',
    all_day: 'طوال اليوم', start: 'البداية', end: 'النهاية', start_date: 'تاريخ البدء', end_date: 'تاريخ الانتهاء',
    confirmed: 'مؤكد', tentative: 'مبدئي', cancelled: 'ملغى',
    todo_table: 'المهام', calendar_table: 'التقويم', workspace: 'جدولي', board: 'الجدول',
    place_title: 'الاسم', address: 'العنوان', lat: 'خط العرض', lon: 'خط الطول', category: 'الفئة', day: 'اليوم', date: 'التاريخ', note: 'ملاحظة', url: 'الرابط',
    sight: 'معلم سياحي', food: 'طعام', lodging: 'إقامة', transport: 'مواصلات', shop: 'تسوق', other: 'أخرى', footprint_table: 'الزيارات', place_table: 'الأماكن',
  },
  ru: {
    title: 'Название', status: 'Статус', due: 'Срок', order: 'Порядок', done_at: 'Выполнено', ext: 'Расширение',
    todo: 'К выполнению', doing: 'В работе', done: 'Готово', skipped: 'Неприменимо', parent: 'Родительская задача', assignee: 'Исполнитель',
    all_day: 'Весь день', start: 'Начало', end: 'Конец', start_date: 'Дата начала', end_date: 'Дата окончания',
    confirmed: 'Подтверждено', tentative: 'Предварительно', cancelled: 'Отменено',
    todo_table: 'Задачи', calendar_table: 'Календарь', workspace: 'Моё расписание', board: 'Расписание',
    place_title: 'Название', address: 'Адрес', lat: 'Широта', lon: 'Долгота', category: 'Категория', day: 'День', date: 'Дата', note: 'Заметка', url: 'Ссылка',
    sight: 'Достопримечательность', food: 'Еда', lodging: 'Жильё', transport: 'Транспорт', shop: 'Покупки', other: 'Другое', footprint_table: 'Посещения', place_table: 'Места',
  },
}

export function scheduleLabel(locale: ScheduleLocale, key: string): string {
  return LABELS[locale]?.[key] ?? LABELS.en[key] ?? key
}

/** The standard fields of a to-do table (`buckyos.todo@1`). */
export function todoFields(locale: ScheduleLocale = 'zh'): FieldDef[] {
  const l = (k: string) => scheduleLabel(locale, k)
  return [
    { field_id: 'title', name: l('title'), type: 'text', required: true },
    { field_id: 'status', name: l('status'), type: 'select', required: true, default: 'todo', options: ['todo', 'doing', 'done'].map((id) => ({ option_id: id, label: l(id) })) },
    { field_id: 'due', name: l('due'), type: 'date', nullable: true },
    { field_id: 'order', name: l('order'), type: 'text', nullable: true },
    { field_id: 'done_at', name: l('done_at'), type: 'datetime', nullable: true },
    { field_id: 'ext', name: l('ext'), type: 'json', nullable: true },
  ]
}

/** The optional standard field `parent` of a to-do table: a reference to a record of the table itself (subtasks). The
 * table then declares `tree: TODO_TREE`. */
export function todoParentField(tableId: string, locale: ScheduleLocale = 'zh'): FieldDef {
  return { field_id: 'parent', name: scheduleLabel(locale, 'parent'), type: 'object_ref', ref_purpose: 'record', ref_table: tableId, nullable: true }
}

/** The optional standard field `assignee` of a to-do table: the people a to-do is given to. */
export function todoAssigneeField(locale: ScheduleLocale = 'zh'): FieldDef {
  return { field_id: 'assignee', name: scheduleLabel(locale, 'assignee'), type: 'person', multiple: true, nullable: true }
}

/** The ops that give an older to-do table what a new one has: the `parent` field with the tree declaration (subtasks)
 * and / or the `assignee` field — whichever the table (`content` of its `doc.read`) lacks. They need the table's
 * `structure`. */
export function todoUpgradeOps(tableId: string, content: { fields?: { field_id: string }[]; payload?: Record<string, unknown> | null; key_revs?: Record<string, number> } | null | undefined, want: { subtasks?: boolean; assignee?: boolean }, locale: ScheduleLocale = 'zh'): Op[] {
  const has = (id: string) => (content?.fields ?? []).some((f) => f.field_id === id)
  const ops: Op[] = []
  if (want.subtasks) {
    if (!has('parent')) ops.push({ op: 'table.add_field', source_id: tableId, field: todoParentField(tableId, locale) as unknown as Json })
    if (!content?.payload?.tree) {
      ops.push({ op: 'entity.set_keys', entity_id: tableId, keys: [{ key: 'tree', value: has('order') ? { ...TODO_TREE } : { parent_field: 'parent' }, expect: { rev: content?.key_revs?.tree ?? 0 } }] })
    }
  }
  if (want.assignee && !has('assignee')) ops.push({ op: 'table.add_field', source_id: tableId, field: todoAssigneeField(locale) as unknown as Json })
  return ops
}

/** The standard fields of a calendar table (`buckyos.calendar@1`). */
export function calendarFields(locale: ScheduleLocale = 'zh'): FieldDef[] {
  const l = (k: string) => scheduleLabel(locale, k)
  return [
    { field_id: 'title', name: l('title'), type: 'text', required: true },
    { field_id: 'all_day', name: l('all_day'), type: 'boolean', nullable: true },
    { field_id: 'start', name: l('start'), type: 'datetime', nullable: true },
    { field_id: 'end', name: l('end'), type: 'datetime', nullable: true },
    { field_id: 'start_date', name: l('start_date'), type: 'date', nullable: true },
    { field_id: 'end_date', name: l('end_date'), type: 'date', nullable: true },
    { field_id: 'status', name: l('status'), type: 'select', nullable: true, options: ['confirmed', 'tentative', 'cancelled'].map((id) => ({ option_id: id, label: l(id) })) },
    { field_id: 'ext', name: l('ext'), type: 'json', nullable: true },
  ]
}

/** The standard fields of a place table (`buckyos.place@1`): a place of a trip, a visit, a round — where it is (WGS 84
 * degrees), which day and in what order. */
export function placeFields(locale: ScheduleLocale = 'zh'): FieldDef[] {
  const l = (k: string) => scheduleLabel(locale, k)
  return [
    { field_id: 'title', name: l('place_title'), type: 'text', required: true },
    { field_id: 'address', name: l('address'), type: 'text', nullable: true },
    { field_id: 'lat', name: l('lat'), type: 'number', nullable: true },
    { field_id: 'lon', name: l('lon'), type: 'number', nullable: true },
    { field_id: 'category', name: l('category'), type: 'select', nullable: true, options: PLACE_CATEGORIES.map((id) => ({ option_id: id, label: l(id) })) },
    { field_id: 'day', name: l('day'), type: 'number', nullable: true },
    { field_id: 'date', name: l('date'), type: 'date', nullable: true },
    { field_id: 'order', name: l('order'), type: 'text', nullable: true },
    { field_id: 'note', name: l('note'), type: 'text', nullable: true },
    { field_id: 'url', name: l('url'), type: 'text', nullable: true },
    { field_id: 'ext', name: l('ext'), type: 'json', nullable: true },
  ]
}

export type StandardTableKind = 'todo' | 'calendar' | 'place' | 'footprint'

const STANDARD_TABLES: Record<StandardTableKind, { schema: string; name: string; fields: (locale: ScheduleLocale) => FieldDef[] }> = {
  todo: { schema: TODO_SCHEMA_ID, name: 'todo_table', fields: todoFields },
  calendar: { schema: CALENDAR_SCHEMA_ID, name: 'calendar_table', fields: calendarFields },
  place: { schema: PLACE_SCHEMA_ID, name: 'place_table', fields: placeFields },
  footprint: { schema: FOOTPRINT_SCHEMA_ID, name: 'footprint_table', fields: footprintFields },
}

/** The standard table kind of a schema id, or null. */
export function standardTableKind(schemaId: string | null | undefined): StandardTableKind | null {
  return (Object.keys(STANDARD_TABLES) as StandardTableKind[]).find((k) => STANDARD_TABLES[k].schema === schemaId) ?? null
}

/** `entity.create` of a standard table. A new to-do table comes with subtasks (the `parent` field and the tree
 * declaration) and the `assignee` field; `base_date` gives the table a base date its dates may be relative to. */
export function standardTableOp(kind: StandardTableKind, args: { entity_id: string; parent_id: string; order_key: string; name?: string; locale?: ScheduleLocale; base_date?: Json }): Op {
  const locale = args.locale ?? 'zh'
  const table = STANDARD_TABLES[kind]
  const fields = table.fields(locale)
  const payload: Record<string, Json> = { title_field_id: 'title' }
  if (kind === 'todo') {
    fields.splice(fields.findIndex((f) => f.field_id === 'ext'), 0, todoParentField(args.entity_id, locale), todoAssigneeField(locale))
    payload.tree = { ...TODO_TREE }
  }
  payload.fields = fields as unknown as Json
  if (args.base_date !== undefined && args.base_date !== null) payload.base_date = args.base_date
  return {
    op: 'entity.create', entity_id: args.entity_id, type_id: 'buckyos.table-source', parent_id: args.parent_id, order_key: args.order_key,
    schema_id: table.schema,
    name: args.name ?? scheduleLabel(locale, table.name),
    payload,
  }
}

// ---- order keys (the core's `order_key_between`, core/src/order_key.rs: base-36, never ending in 0, ≤ 64)

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz'
const MAX_KEY_LEN = 64
const APPEND_WIDTH = 8

export function isOrderKey(k: unknown): k is string {
  return typeof k === 'string' && k.length > 0 && k.length <= MAX_KEY_LEN && /^[0-9a-z]+$/.test(k) && !k.endsWith('0')
}

function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    let n = 0
    while (n < b.length && (a[n] ?? '0') === b[n]) n++
    if (n > 0) return b.slice(0, n) + midpoint(a.length > n ? a.slice(n) : '', b.slice(n))
  }
  const da = a.length ? DIGITS.indexOf(a[0]) : 0
  const db = b !== null ? DIGITS.indexOf(b[0]) : DIGITS.length
  if (db - da > 1) return DIGITS[Math.floor((da + db + 1) / 2)]
  if (b !== null && b.length > 1) return b[0]
  return DIGITS[da] + midpoint(a.length > 1 ? a.slice(1) : '', null)
}

function after(a: string): string {
  const out = a.padEnd(Math.max(a.length, APPEND_WIDTH), '0').split('')
  let i = out.length - 1
  while (i >= 0 && out[i] === 'z') i--
  if (i >= 0) {
    out[i] = DIGITS[DIGITS.indexOf(out[i]) + 1]
    for (let j = i + 1; j < out.length; j++) out[j] = '0'
    if (out[out.length - 1] === '0') out[out.length - 1] = '1'
    return out.join('')
  }
  if (out.length >= MAX_KEY_LEN) throw new Error('order key space exhausted; rebalance')
  const longer = out.join('').padEnd(Math.min(out.length + APPEND_WIDTH, MAX_KEY_LEN), '0')
  return longer.slice(0, -1) + '1'
}

/** A key strictly between `a` and `b` (null: open end), as the core computes it. */
export function orderKeyBetween(a?: string | null, b?: string | null): string {
  const lo = a ?? null, hi = b ?? null
  if (lo !== null && hi !== null && lo >= hi) throw new Error('orderKeyBetween requires a < b')
  const key = lo !== null && hi === null ? after(lo) : midpoint(lo ?? '', hi)
  if (!isOrderKey(key)) throw new Error('order key space exhausted; rebalance')
  return key
}

/** `count` keys spread between `a` and `b`, in order. */
export function orderKeysBetween(a: string | null, b: string | null, count: number): string[] {
  const out: string[] = []
  let lo = a
  for (let i = 0; i < count; i++) {
    lo = orderKeyBetween(lo, b)
    out.push(lo)
  }
  return out
}

// ---- records

/** A record as `doc.read` (`table_record`) and the SQL `_record` column answer it. */
export interface RowLike {
  record_id: string
  created_seq?: number
  rev?: number
  revs?: Record<string, number>
  values: Record<string, Json | undefined>
  /** The record's rich-text body (notes), when it has one. */
  body_ref?: { entity_id: string }
}

let counter = 0
/** A record id: `r` + time + a counter + randomness (lower case, ≤ 64). */
export function newRecordId(prefix = 'r'): string {
  counter = (counter + 1) % 1296
  const rand = Math.floor(Math.random() * 36 ** 6).toString(36).padStart(6, '0')
  return `${prefix}${Date.now().toString(36)}${counter.toString(36).padStart(2, '0')}${rand}`
}

/** The value a record-reference field stores for `recordId` of table `tableId` (a to-do's `parent`). */
export function recordRef(tableId: string, recordId: string): Json {
  return { entity_id: tableId, version: { mode: 'live_head' }, selector: { kind: 'table_record', record_id: recordId } }
}

/** The record a record-reference value names (into `tableId` when given), or null. SQL columns and older readers give
 * the bare record id: that is taken as it is. */
export function recordRefId(value: unknown, tableId?: string): string | null {
  if (typeof value === 'string') return value || null
  if (!value || typeof value !== 'object') return null
  const v = value as { entity_id?: unknown; workspace_id?: unknown; selector?: { kind?: unknown; record_id?: unknown } }
  if (v.workspace_id !== undefined || (tableId !== undefined && v.entity_id !== tableId)) return null
  return v.selector?.kind === 'table_record' && typeof v.selector.record_id === 'string' ? v.selector.record_id : null
}

/** The people of a `person` value: one principal id, or a list of them. */
export function peopleOf(value: unknown): string[] {
  if (typeof value === 'string') return value ? [value] : []
  return Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string' && x !== '') : []
}

/** `table.set_values` / `table.unset_values` of `changes` (null or undefined unsets), each cell expected at the rev the
 * row was read with — the core requires it: concurrent writers of other cells merge, the same cell conflicts. */
export function setValuesOps(sourceId: string, row: RowLike, changes: Record<string, Json | undefined>): Op[] {
  const set: Op[] = []
  const unset: Op[] = []
  for (const [field, value] of Object.entries(changes)) {
    const cell: Op = { record_id: row.record_id, field_id: field, expect: { rev: row.revs?.[field] ?? 0 } }
    if (value === null || value === undefined) {
      if (row.values[field] !== undefined && row.values[field] !== null) unset.push(cell)
    } else {
      set.push({ ...cell, value })
    }
  }
  const out: Op[] = []
  if (set.length) out.push({ op: 'table.set_values', source_id: sourceId, values: set })
  if (unset.length) out.push({ op: 'table.unset_values', source_id: sourceId, values: unset })
  return out
}

export function insertRecordOp(sourceId: string, records: { record_id: string; values: Record<string, Json | undefined> }[]): Op {
  return {
    op: 'table.insert_records', source_id: sourceId,
    records: records.map((r) => ({ record_id: r.record_id, values: Object.fromEntries(Object.entries(r.values).filter(([, v]) => v !== undefined && v !== null)) as Json })),
  }
}

/** `table.delete_records` of rows as read (each expected at its record rev, as the core requires). */
export function deleteRecordsOp(sourceId: string, rows: RowLike[]): Op {
  return { op: 'table.delete_records', source_id: sourceId, records: rows.map((r): Json => ({ record_id: r.record_id, expect: { rev: r.rev ?? 0 } })) }
}

/** An original start as the series writes it: a date as it is, an instant as canonical UTC (`ext` keeps what was
 * written, any RFC 3339 offset). */
export function canonicalOriginal(x: string): string {
  if (isDate(x)) return x
  const t = Date.parse(x)
  return Number.isFinite(t) ? new Date(t).toISOString() : x
}
const originals = (v: Json | undefined): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map(canonicalOriginal) : [])

const extOf = (row: RowLike | undefined): Record<string, Json> => {
  const e = row?.values.ext
  return e && typeof e === 'object' && !Array.isArray(e) ? { ...(e as Record<string, Json>) } : {}
}

// ---- to-do

export interface TodoValues {
  title?: string
  status?: string
  /** A date, or `D<n>` in a table with a base date. */
  due?: string | null
  order?: string | null
  done_at?: string | null
  /** The parent to-do's record id (a table with subtasks). */
  parent?: string | null
  /** Who it is given to: principal ids. */
  assignee?: string[] | null
  ext?: Record<string, Json> | null
}

/** A to-do as the controls read it; still the record it came from (`values`, `revs`), so the operations take it. */
export interface TodoItem extends RowLike {
  title: string
  status: string
  /** As stored: a date, or `D<n>` (see `todoDueDate`). */
  due: string | null
  order: string | null
  /** Its status is `done`. */
  done: boolean
  /** It is over — `done` or `skipped` (“不适用”): no reminders, never overdue. */
  closed: boolean
  done_at: string | null
  /** The parent to-do's record id. */
  parent: string | null
  /** Who it is given to (principal ids): the `assignee` field, else `ext.assignee`. */
  assignee: string[]
  ext: Record<string, Json>
}

/** Is a to-do of this status over? `done` and `skipped`; every other status — the ones people add — is open. */
export const isClosedStatus = (status: unknown): boolean => status === TODO_DONE || status === TODO_SKIPPED

export function todoItem(row: RowLike): TodoItem {
  const v = row.values
  const status = typeof v.status === 'string' ? v.status : 'todo'
  const ext = extOf(row)
  const assignee = peopleOf(v.assignee)
  return {
    record_id: row.record_id, created_seq: row.created_seq, rev: row.rev, revs: row.revs, values: row.values, body_ref: row.body_ref,
    title: typeof v.title === 'string' ? v.title : '', status,
    due: typeof v.due === 'string' ? v.due : null, order: isOrderKey(v.order) ? v.order : null,
    done: status === TODO_DONE, closed: isClosedStatus(status), done_at: typeof v.done_at === 'string' ? v.done_at : null,
    parent: recordRefId(v.parent), assignee: assignee.length ? assignee : peopleOf(ext.assignee), ext,
  }
}

/** A to-do's due date as a reader has it: the date, or null when it has none or it is relative and the base date
 * unknown. */
export function todoDueDate(item: { due: string | null }, reader: RelReader): string | null {
  return item.due === null ? null : resolveRelDate(item.due, reader)
}

/** Is an open to-do past its due date (`today`: the viewer's date)? One whose date cannot be computed is not. */
export function todoOverdue(item: { due: string | null; closed: boolean }, today: string, reader: RelReader): boolean {
  if (item.closed) return false
  const due = todoDueDate(item, reader)
  return due !== null && due < today
}

// ---- how a status looks (待办与日历 TODO T2)

/** The built-in icons of a status (an option's `icon`), drawn where the check box is. */
export const STATUS_ICONS = ['circle', 'half', 'check', 'dash', 'star', 'flag', 'clock', 'pause', 'question', 'bed', 'plane', 'ticket', 'utensils'] as const
/** The theme colours of an option's `color` (besides `#rrggbb`): they follow light and dark. */
export const OPTION_COLORS = ['accent', 'green', 'amber', 'red', 'blue', 'purple', 'gray'] as const
/** How the title of a to-do in a status is written. */
export type TitleStyle = 'plain' | 'dim' | 'strike'

export interface StatusLook {
  /** A built-in icon name, or an image of the Workspace. */
  icon: string | { entity_id: string }
  /** `#rrggbb`, a theme colour, or null: the text colour. */
  color: string | null
  title: TitleStyle
}

const DEFAULT_LOOKS: Record<string, StatusLook> = {
  todo: { icon: 'circle', color: null, title: 'plain' },
  doing: { icon: 'half', color: 'accent', title: 'plain' },
  done: { icon: 'check', color: null, title: 'strike' },
  skipped: { icon: 'dash', color: null, title: 'dim' },
}

/** How a status looks: the option's `icon` and `color` (shared by every reader of the table) and the to-do control's
 * `config.status_style` for the title, over the defaults — an empty circle for `todo` and for statuses people add, a
 * half circle for `doing`, a check and a struck title for `done`, a dash and a dimmed title for `skipped`. */
export function statusLook(status: string, option?: { color?: unknown; icon?: unknown } | null, style?: unknown): StatusLook {
  const base = DEFAULT_LOOKS[status] ?? DEFAULT_LOOKS.todo
  const icon = option?.icon
  const entity = icon && typeof icon === 'object' ? (icon as { entity_id?: unknown }).entity_id : undefined
  const title = style && typeof style === 'object' ? (style as Record<string, unknown>)[status] : undefined
  return {
    icon: typeof icon === 'string' && icon ? icon : typeof entity === 'string' ? { entity_id: entity } : base.icon,
    color: typeof option?.color === 'string' && option.color ? option.color : base.color,
    title: title === 'plain' || title === 'dim' || title === 'strike' ? title : base.title,
  }
}

/** To-do items in list order: by `order`, items without one last (by id, stable). */
export function sortTodos<T extends { order: string | null; record_id: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => (a.order === b.order ? a.record_id.localeCompare(b.record_id) : a.order === null ? 1 : b.order === null ? -1 : a.order < b.order ? -1 : 1))
}

/** Add a to-do: `order` between its neighbours (`after` / `before` keys, default: at the end of `items` — of a subtask,
 * its siblings). */
export function todoAddOps(sourceId: string, input: TodoValues & { title: string; record_id?: string }, place: { after?: string | null; before?: string | null; items?: { order: string | null }[] } = {}): { record_id: string; ops: Op[]; order: string } {
  const record_id = input.record_id ?? newRecordId('t')
  let order = input.order ?? null
  if (!order) {
    if (place.after !== undefined || place.before !== undefined) order = orderKeyBetween(place.after ?? null, place.before ?? null)
    else {
      const last = (place.items ?? []).map((i) => i.order).filter(isOrderKey).sort().pop() ?? null
      order = orderKeyBetween(last, null)
    }
  }
  const status = input.status
  const values: Record<string, Json | undefined> = {
    title: input.title, status, order,
    due: input.due ?? undefined, ext: input.ext && Object.keys(input.ext).length ? input.ext : undefined,
    done_at: status === TODO_DONE ? (input.done_at ?? new Date().toISOString()) : undefined,
    parent: input.parent ? recordRef(sourceId, input.parent) : undefined,
    assignee: input.assignee?.length ? input.assignee : undefined,
  }
  return { record_id, order, ops: [insertRecordOp(sourceId, [{ record_id, values }])] }
}

/** Complete (or reopen) a to-do: status `done` and `done_at`, or back to `reopenStatus` (default `todo`). */
export function todoCompleteOps(sourceId: string, row: RowLike, done: boolean, opts: { now?: string; reopenStatus?: string } = {}): Op[] {
  if (done) return setValuesOps(sourceId, row, { status: TODO_DONE, done_at: opts.now ?? new Date().toISOString() })
  return setValuesOps(sourceId, row, { status: opts.reopenStatus ?? 'todo', done_at: null })
}

/** “标为不适用”: the to-do will not be done (status `skipped`; the table has that option). */
export function todoSkipOps(sourceId: string, row: RowLike): Op[] {
  return setValuesOps(sourceId, row, { status: TODO_SKIPPED, done_at: null })
}

/** Move a to-do: to another status (column) and / or a new place (`order`). Completing by moving to `done` stamps
 * `done_at`, leaving it clears it. */
export function todoMoveOps(sourceId: string, row: RowLike, to: { status?: string; order?: string | null }, opts: { now?: string } = {}): Op[] {
  const changes: Record<string, Json | undefined> = {}
  const was = typeof row.values.status === 'string' ? row.values.status : undefined
  if (to.status !== undefined && to.status !== was) {
    changes.status = to.status
    if (to.status === TODO_DONE) changes.done_at = opts.now ?? new Date().toISOString()
    else if (was === TODO_DONE) changes.done_at = null
  }
  if (to.order !== undefined && to.order !== row.values.order) changes.order = to.order
  return Object.keys(changes).length ? setValuesOps(sourceId, row, changes) : []
}

/** Change fields of a to-do (title, due, ext …). `ext` is merged into the stored one (null removes a key). */
export function todoUpdateOps(sourceId: string, row: RowLike, changes: TodoValues & { ext_merge?: Record<string, Json | null> }): Op[] {
  const out: Record<string, Json | undefined> = {}
  for (const k of ['title', 'status', 'due', 'order', 'done_at'] as const) if (changes[k] !== undefined) out[k] = changes[k] as Json
  if (changes.parent !== undefined) out.parent = changes.parent ? recordRef(sourceId, changes.parent) : null
  if (changes.assignee !== undefined) out.assignee = changes.assignee?.length ? changes.assignee : null
  if (changes.ext !== undefined) out.ext = changes.ext && Object.keys(changes.ext).length ? changes.ext : null
  if (changes.ext_merge) {
    const ext = extOf(row)
    for (const [k, v] of Object.entries(changes.ext_merge)) if (v === null) delete ext[k]; else ext[k] = v
    out.ext = Object.keys(ext).length ? ext : null
  }
  if (out.status !== undefined && out.status !== row.values.status && out.done_at === undefined) {
    if (out.status === TODO_DONE) out.done_at = new Date().toISOString()
    else if (row.values.status === TODO_DONE) out.done_at = null
  }
  return setValuesOps(sourceId, row, out)
}

/** The order key for placing an item at `index` among `items` (sorted, the moved one excluded). */
export function orderAt(items: { order: string | null }[], index: number): string {
  const keys = items.map((i) => i.order)
  const before = index > 0 ? keys[index - 1] : null
  const afterKey = index < keys.length ? keys[index] : null
  if (before !== null && !isOrderKey(before)) return orderKeyBetween(null, null)
  if (afterKey !== null && isOrderKey(afterKey) && (before === null || before < afterKey)) return orderKeyBetween(before, afterKey)
  return orderKeyBetween(before, null)
}

// ---- calendar

export interface EventValues {
  title?: string
  all_day?: boolean
  start?: string | null
  end?: string | null
  start_date?: string | null
  end_date?: string | null
  status?: string | null
  ext?: Record<string, Json> | null
}

/** One shown occurrence of an event: a single event, an occurrence of a series, or the record overriding one. */
export interface EventOccurrence {
  /** `record_id`, or `<master>@<original>` for an occurrence of a series. */
  id: string
  /** The record holding what is shown (the master, or the override). */
  row: RowLike
  /** The series' master when this is an occurrence of a series. */
  master?: RowLike
  /** The occurrence's original start (its identity in the series). */
  original?: string
  title: string
  allDay: boolean
  /** Timed: instants (ms). */
  startMs?: number
  endMs?: number
  /** All-day: dates, end inclusive. */
  startDate?: string
  endDate?: string
  status: string | null
  ext: Record<string, Json>
  /** The record repeats (a master or an occurrence of one). */
  recurring: boolean
  /** The record overrides one occurrence of a series (`ext.recurrence_id`). */
  override: boolean
  /** Shown from `ext.occurrences` an Agent wrote (a rule the subset cannot express). */
  agentWritten: boolean
  /** The event is written relative to its table's base date: its start as stored (`D0T09:15`, `D-3`). What is shown
   * is computed from it; a move keeps it relative (`eventMoveTimes`). */
  relStart?: string
  relEnd?: string
}

const DEFAULT_EVENT_MS = 3600_000

interface RowTimes { allDay: boolean; startMs?: number; endMs?: number; startDate?: string; endDate?: string; relStart?: string; relEnd?: string }

const NO_BASE: RelReader = { base: null, viewerTz: 'UTC' }
const instantOf = (value: Json | undefined, reader: RelReader): number | null => {
  if (typeof value !== 'string') return null
  const ms = isRelative(value) ? resolveRelTimeMs(value, reader) : Date.parse(value)
  return ms !== null && Number.isFinite(ms) ? ms : null
}
const rel = (value: Json | undefined): string | undefined => (isRelative(value) ? value : undefined)

/** When a record happens, as `reader` computes it (a relative value needs the table's base date); null when it has no
 * time, or it is relative and the base date unknown. */
function rowTimes(row: RowLike, reader: RelReader = NO_BASE): RowTimes | null {
  const v = row.values
  if (v.all_day === true) {
    const startDate = typeof v.start_date === 'string' ? resolveRelDate(v.start_date, reader) : null
    if (startDate === null) return null
    const end = typeof v.end_date === 'string' ? resolveRelDate(v.end_date, reader) : null
    return { allDay: true, startDate, endDate: end !== null && end >= startDate ? end : startDate, relStart: rel(v.start_date), relEnd: rel(v.end_date) }
  }
  const startMs = instantOf(v.start, reader)
  if (startMs === null) return null
  const end = instantOf(v.end, reader)
  return { allDay: false, startMs, endMs: end !== null && end >= startMs ? end : startMs + DEFAULT_EVENT_MS, relStart: rel(v.start), relEnd: rel(v.end) }
}

/** Is an event written relative to its table's base date? */
export function eventIsRelative(row: RowLike): boolean {
  return row.values.all_day === true ? isRelative(row.values.start_date) : isRelative(row.values.start)
}

function addDays(date: string, n: number): string {
  return dateOf(dayOf(date) + n)
}
const daysBetween = (a: string, b: string) => dayOf(b) - dayOf(a)

function occurrenceOf(row: RowLike, times: RowTimes, extra: Partial<EventOccurrence>): EventOccurrence {
  const ext = extOf(row)
  const occ: EventOccurrence = {
    id: row.record_id, row, title: typeof row.values.title === 'string' ? row.values.title : '', allDay: times.allDay,
    startMs: times.startMs, endMs: times.endMs, startDate: times.startDate, endDate: times.endDate,
    status: typeof row.values.status === 'string' ? row.values.status : null, ext,
    recurring: false, override: false, agentWritten: false, ...extra,
  }
  if (times.relStart !== undefined) occ.relStart = times.relStart
  if (times.relEnd !== undefined) occ.relEnd = times.relEnd
  return occ
}

/** Does an occurrence overlap the window (all-day dates are compared on the viewer's calendar)? */
function overlaps(o: { allDay: boolean; startMs?: number; endMs?: number; startDate?: string; endDate?: string }, window: { fromMs: number; toMs: number }, viewerTz: string): boolean {
  if (!o.allDay) return o.startMs! < window.toMs && Math.max(o.endMs!, o.startMs! + 1) > window.fromMs
  const from = localDate(window.fromMs, viewerTz), to = localDate(window.toMs - 1, viewerTz)
  return o.startDate! <= to && o.endDate! >= from
}

/** The date of an instant on a zone's calendar. */
export function localDate(ms: number, tz: string): string {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
  return f.format(new Date(ms))
}

export function viewerTimeZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { return 'UTC' }
}

/** Every occurrence of the calendar's records overlapping `[fromMs, toMs)`: single events, expanded series (EXDATE
 * removed, overridden occurrences replaced by their override records), and the occurrences an Agent wrote for rules
 * outside the subset. Sorted by start. A series whose rule cannot be read shows its first occurrence only.
 * `base`: the table's base date as this reader has it (`relBaseOf` of the table's read) — events written relative to it
 * are placed where they compute to; while it is unknown they are in no window (`pendingEvents` lists them). */
export function calendarOccurrences(rows: RowLike[], window: { fromMs: number; toMs: number }, opts: { viewerTz?: string; limit?: number; onTruncated?: () => void; base?: RelBase | null } = {}): EventOccurrence[] {
  const viewerTz = opts.viewerTz ?? viewerTimeZone()
  const reader: RelReader = { base: opts.base ?? null, viewerTz }
  const out: EventOccurrence[] = []
  const overrides = new Map<string, RowLike>()
  for (const row of rows) {
    const rid = extOf(row).recurrence_id
    if (rid && typeof rid === 'object' && !Array.isArray(rid) && typeof rid.master === 'string' && typeof rid.original === 'string') overrides.set(`${rid.master}@${canonicalOriginal(rid.original)}`, row)
  }
  const byId = new Map(rows.map((r) => [r.record_id, r]))
  for (const row of rows) {
    const times = rowTimes(row, reader)
    if (!times) continue
    const ext = extOf(row)
    const rid = ext.recurrence_id as Record<string, Json> | undefined
    if (rid && typeof rid === 'object') {
      // an override is shown in place of its occurrence (also when its master is gone: it is an event of its own then)
      const master = typeof rid.master === 'string' ? byId.get(rid.master) : undefined
      const original = typeof rid.original === 'string' ? canonicalOriginal(rid.original) : undefined
      const occ = occurrenceOf(row, times, { id: master && original ? occurrenceId(master.record_id, original) : row.record_id, master, original, recurring: Boolean(master), override: true })
      if (overlaps(occ, window, viewerTz)) out.push(occ)
      continue
    }
    const duration = times.allDay ? daysBetween(times.startDate!, times.endDate!) : times.endMs! - times.startMs!
    const shift = (o: Occurrence): EventOccurrence | null => {
      const key = `${row.record_id}@${o.original}`
      if (overrides.has(key)) return null
      if (times.allDay) return occurrenceOf(row, { allDay: true, startDate: o.date!, endDate: addDays(o.date!, duration) }, { id: key, master: row, original: o.original, recurring: true })
      return occurrenceOf(row, { allDay: false, startMs: o.startMs!, endMs: o.startMs! + duration }, { id: key, master: row, original: o.original, recurring: true })
    }
    let rule: RRule | null = null
    if (typeof ext.rrule === 'string') {
      try { rule = parseRRule(ext.rrule) } catch { rule = null }
    }
    if (rule) {
      const start = seriesStartOf(row.values, typeof ext.tz === 'string' ? ext.tz : undefined, viewerTz)
      if (!start) continue
      const exdate = originals(ext.exdate)
      const occs = expandSeries(rule, start, window, { exdate, viewerTz, durationMs: times.allDay ? undefined : duration, durationDays: times.allDay ? duration : undefined, limit: opts.limit, onTruncated: opts.onTruncated })
      for (const o of occs) { const s = shift(o); if (s) out.push(s) }
      continue
    }
    if (Array.isArray(ext.occurrences) && ext.occurrences.length > 0) {
      const exdate = new Set(originals(ext.exdate))
      for (const raw of ext.occurrences) {
        if (typeof raw !== 'string') continue
        const x = canonicalOriginal(raw)
        if (exdate.has(x)) continue
        const o: Occurrence = times.allDay ? { original: x, date: x } : { original: x, startMs: Date.parse(x) }
        if (!times.allDay && !Number.isFinite(o.startMs)) continue
        if (times.allDay && !isDate(x)) continue
        const s = shift(o)
        if (s && overlaps(s, window, viewerTz)) out.push({ ...s, agentWritten: true })
      }
      continue
    }
    const occ = occurrenceOf(row, times, {})
    if (overlaps(occ, window, viewerTz)) out.push(occ)
  }
  return out.sort((a, b) => sortKey(a) - sortKey(b) || a.id.localeCompare(b.id))
}

const sortKey = (o: EventOccurrence) => (o.allDay ? relDayOf(o.startDate!)! * 86_400_000 : o.startMs!)

/** An event waiting for its table's base date: written relative to it, and the base date is not set (or this reader
 * cannot read it). */
export interface PendingEvent {
  row: RowLike
  title: string
  allDay: boolean
  /** As stored: `D0T09:15`, `D-3`. */
  relStart: string
  relEnd?: string
  status: string | null
}

/** The events of a calendar table that cannot be placed while its base date is unknown, by day and clock (“出发日未
 * 定”). Empty when the reader has the base date. */
export function pendingEvents(rows: RowLike[], base: RelBase | null | undefined): PendingEvent[] {
  if (base?.date) return []
  const out: PendingEvent[] = []
  for (const row of rows) {
    if (!eventIsRelative(row)) continue
    const allDay = row.values.all_day === true
    const start = (allDay ? row.values.start_date : row.values.start) as string
    const end = allDay ? row.values.end_date : row.values.end
    out.push({ row, title: typeof row.values.title === 'string' ? row.values.title : '', allDay, relStart: start, relEnd: isRelative(end) ? end : undefined, status: typeof row.values.status === 'string' ? row.values.status : null })
  }
  // days first; within a day the all-day ones, then by the clock as it is written
  const day = (e: PendingEvent) => (e.allDay ? parseRelDate(e.relStart)!.n : parseRelTime(e.relStart)!.n)
  const clock = (e: PendingEvent) => (e.allDay ? -1 : parseRelTime(e.relStart)!.minute)
  return out.sort((a, b) => day(a) - day(b) || clock(a) - clock(b) || a.row.record_id.localeCompare(b.row.record_id))
}

/** The times of an event moved by `startMinutes` (its end by `endMinutes`: a resize moves one of the two), keeping it
 * what it is: an event written relative to the base date stays relative (D-3 a day later is D-2; a clock moves on the
 * day it is written for), a concrete one stays concrete. All-day events move by whole days. Null when the event has no
 * time, or a relative value would leave −999…999. */
export function eventMoveTimes(row: RowLike, startMinutes: number, endMinutes = startMinutes): EventTimes | null {
  const v = row.values
  if (v.all_day === true) {
    if (typeof v.start_date !== 'string') return null
    const move = (value: string, minutes: number): string | null => {
      const days = Math.round(minutes / 1440)
      if (isRelative(value)) return shiftRelative(value, days)
      return isDate(value) ? addDays(value, days) : null
    }
    const startDate = move(v.start_date, startMinutes)
    const endDate = move(typeof v.end_date === 'string' ? v.end_date : v.start_date, endMinutes)
    return startDate !== null && endDate !== null ? { allDay: true, startDate, endDate } : null
  }
  if (typeof v.start !== 'string') return null
  if (isRelative(v.start)) {
    const start = shiftRelative(v.start, 0, startMinutes)
    const end = isRelative(v.end) ? shiftRelative(v.end, 0, endMinutes) : shiftRelative(v.start, 0, endMinutes + DEFAULT_EVENT_MS / 60_000)
    return start !== null && end !== null ? { allDay: false, start, end } : null
  }
  const startMs = Date.parse(v.start)
  if (!Number.isFinite(startMs)) return null
  const endMs = typeof v.end === 'string' && Number.isFinite(Date.parse(v.end)) ? Date.parse(v.end) : startMs + DEFAULT_EVENT_MS
  return { allDay: false, start: new Date(startMs + startMinutes * 60_000).toISOString(), end: new Date(endMs + endMinutes * 60_000).toISOString() }
}

/** A new event: timed (`start` / `end` ISO) or all-day (`start_date` / `end_date`). */
export function eventAddOps(sourceId: string, input: EventValues & { title: string; record_id?: string }): { record_id: string; ops: Op[] } {
  const record_id = input.record_id ?? newRecordId('e')
  const values: Record<string, Json | undefined> = { title: input.title, status: input.status ?? undefined, ext: input.ext && Object.keys(input.ext).length ? input.ext : undefined }
  if (input.all_day) {
    values.all_day = true
    values.start_date = input.start_date ?? undefined
    values.end_date = input.end_date && input.end_date !== input.start_date ? input.end_date : undefined
  } else {
    values.start = input.start ?? undefined
    values.end = input.end ?? undefined
  }
  return { record_id, ops: [insertRecordOp(sourceId, [{ record_id, values }])] }
}

/** When an event happens: timed or all-day. In a table with a base date the values may be relative (`D0T09:15`,
 * `D-3`): both of a pair relative, or both concrete. */
export type EventTimes = { allDay: false; start: string; end: string } | { allDay: true; startDate: string; endDate: string }

function timesChanges(times: EventTimes): Record<string, Json | undefined> {
  return times.allDay
    ? { all_day: true, start_date: times.startDate, end_date: times.endDate !== times.startDate ? times.endDate : null, start: null, end: null }
    : { all_day: null, start: times.start, end: times.end, start_date: null, end_date: null }
}

/** What an edit of one occurrence changes: its times and / or other fields. */
export interface EventChange {
  times?: EventTimes
  values?: Omit<EventValues, 'all_day' | 'start' | 'end' | 'start_date' | 'end_date'>
  /** Keys merged into `ext` (null removes). */
  ext_merge?: Record<string, Json | null>
  /** A new rule (`null`: stop repeating); only for `all` / `following`. */
  rrule?: string | null
}

export type RecurrenceScope = 'one' | 'following' | 'all'

export interface CalendarContext {
  /** Every record of the calendar (or at least the series' master and its overrides). */
  rows: RowLike[]
  newRecordId?: () => string
}

function overridesOf(rows: RowLike[], masterId: string): RowLike[] {
  return rows.filter((r) => {
    const rid = extOf(r).recurrence_id as Record<string, Json> | undefined
    return rid && typeof rid === 'object' && rid.master === masterId
  })
}

const isoShift = (iso: string, deltaMs: number) => new Date(Date.parse(iso) + deltaMs).toISOString()
/** Shift an original (date or instant) by a time change. */
function shiftOriginal(original: string, allDay: boolean, deltaMs: number, deltaDays: number): string {
  return allDay ? addDays(original, deltaDays) : isoShift(original, deltaMs)
}

/** A weekly / monthly rule follows its series to another day: BYDAY weekdays and BYMONTHDAY days move with it. */
function shiftRule(rule: RRule, deltaDays: number): RRule {
  if (!deltaDays) return rule
  const next = { ...rule }
  if (rule.byDay && rule.byDay.every((d) => d.ordinal === undefined) && (rule.freq === 'WEEKLY' || rule.freq === 'DAILY')) {
    next.byDay = rule.byDay.map((d) => ({ weekday: (((d.weekday + deltaDays) % 7) + 7) % 7 }))
  } else if (rule.byDay && rule.freq === 'MONTHLY' && rule.byDay.length === 1 && rule.bySetPos === undefined && Math.abs(deltaDays) < 7) {
    next.byDay = [{ ...rule.byDay[0], weekday: (((rule.byDay[0].weekday + deltaDays) % 7) + 7) % 7 }]
  } else if (rule.byMonthDay && rule.byMonthDay.length === 1 && rule.byMonthDay[0] > 0) {
    const d = rule.byMonthDay[0] + deltaDays
    if (d >= 1 && d <= 28) next.byMonthDay = [d]
  }
  return next
}

/** The ops of a change of one occurrence of an event (or of a single event): `one` overrides just that occurrence
 * (“仅此一次”), `following` splits the series there (“此后全部”), `all` changes the series (“全部”), shifting its
 * start, its exclusions and its overrides by the same amount. */
export function eventEditOps(sourceId: string, occ: Pick<EventOccurrence, 'row' | 'master' | 'original' | 'allDay' | 'startMs' | 'startDate'>, change: EventChange, scope: RecurrenceScope, ctx: CalendarContext): { ops: Op[]; record_id: string } {
  const newId = ctx.newRecordId ?? (() => newRecordId('e'))
  const fieldChanges = (row: RowLike): Record<string, Json | undefined> => {
    const out: Record<string, Json | undefined> = { ...(change.values as Record<string, Json | undefined> | undefined) }
    if (change.ext_merge) {
      const ext = extOf(row)
      for (const [k, v] of Object.entries(change.ext_merge)) if (v === null) delete ext[k]; else ext[k] = v
      out.ext = Object.keys(ext).length ? ext : null
    }
    return out
  }
  const master = occ.master
  // a single event, or an override edited as itself
  if (!master || (occ.row !== master && scope === 'one')) {
    const row = occ.row
    const changes = { ...fieldChanges(row), ...(change.times ? timesChanges(change.times) : {}) }
    if (change.rrule !== undefined && !master) {
      const ext = (changes.ext as Record<string, Json> | null | undefined) ?? extOf(row)
      const next = { ...(ext ?? {}) }
      if (change.rrule === null) delete next.rrule; else next.rrule = formatRRule(parseRRule(change.rrule))
      if (change.rrule === null) delete next.exdate
      changes.ext = Object.keys(next).length ? next : null
    }
    return { ops: setValuesOps(sourceId, row, changes), record_id: row.record_id }
  }
  const original = occ.original!
  const masterTimes = rowTimes(master)!
  const masterExt = extOf(master)
  if (scope === 'one') {
    // a new override from the master's values for this occurrence
    const id = newId()
    const ext: Record<string, Json> = { ...masterExt, recurrence_id: { master: master.record_id, original } }
    delete ext.rrule; delete ext.exdate; delete ext.occurrences; delete ext.rule_text; delete ext.covered_until; delete ext.maintenance
    const base: Record<string, Json | undefined> = { title: master.values.title, status: master.values.status, ext }
    const times: EventTimes = change.times ?? (occ.allDay
      ? { allDay: true, startDate: occ.startDate!, endDate: addDays(occ.startDate!, daysBetween(masterTimes.startDate!, masterTimes.endDate!)) }
      : { allDay: false, start: new Date(occ.startMs!).toISOString(), end: new Date(occ.startMs! + (masterTimes.endMs! - masterTimes.startMs!)).toISOString() })
    const values = { ...base, ...fieldChanges({ record_id: id, values: { ext } }), ...timesChanges(times) }
    if (!values.ext) values.ext = ext
    return { ops: [insertRecordOp(sourceId, [{ record_id: id, values }])], record_id: id }
  }
  // the time change the edit makes to this occurrence (from where the series puts it), applied to the series
  let deltaMs = 0, deltaDays = 0
  let durationMs = masterTimes.allDay ? 0 : masterTimes.endMs! - masterTimes.startMs!
  let durationDays = masterTimes.allDay ? daysBetween(masterTimes.startDate!, masterTimes.endDate!) : 0
  if (change.times) {
    if (change.times.allDay !== masterTimes.allDay) throw new Error('changing a series between all-day and timed: edit the series itself (scope all) with new times')
    if (change.times.allDay) {
      deltaDays = daysBetween(original, change.times.startDate)
      durationDays = daysBetween(change.times.startDate, change.times.endDate)
    } else {
      deltaMs = Date.parse(change.times.start) - Date.parse(original)
      deltaDays = Math.round(deltaMs / 86_400_000)
      durationMs = Date.parse(change.times.end) - Date.parse(change.times.start)
    }
  }
  const rule = typeof masterExt.rrule === 'string' ? parseRRule(masterExt.rrule) : null
  const overrides = overridesOf(ctx.rows, master.record_id)
  const exdate = originals(masterExt.exdate)
  const isFirst = masterTimes.allDay ? original === masterTimes.startDate : original === new Date(masterTimes.startMs!).toISOString()
  const seriesTimes = (startMs: number | undefined, startDate: string | undefined): EventTimes => (masterTimes.allDay
    ? { allDay: true, startDate: addDays(startDate!, deltaDays), endDate: addDays(addDays(startDate!, deltaDays), durationDays) }
    : { allDay: false, start: new Date(startMs! + deltaMs).toISOString(), end: new Date(startMs! + deltaMs + durationMs).toISOString() })
  const nextRule = (r: RRule | null): string | null => {
    if (change.rrule !== undefined) return change.rrule === null ? null : formatRRule(parseRRule(change.rrule))
    return r ? formatRRule(shiftRule(r, deltaDays)) : null
  }
  const ops: Op[] = []
  if (scope === 'all' || isFirst) {
    const times = seriesTimes(masterTimes.startMs, masterTimes.startDate)
    const ext = { ...masterExt }
    const r = nextRule(rule)
    if (r) ext.rrule = r; else { delete ext.rrule; delete ext.exdate }
    if (r && exdate.length) ext.exdate = exdate.map((x) => shiftOriginal(x, masterTimes.allDay, deltaMs, deltaDays))
    const fc = fieldChanges({ record_id: master.record_id, values: { ext } })
    const extOut = fc.ext !== undefined ? fc.ext : ext
    ops.push(...setValuesOps(sourceId, master, { ...fc, ...timesChanges(times), ext: extOut && Object.keys(extOut as object).length ? extOut : null }))
    for (const o of overrides) {
      const oext = extOf(o)
      const rid = oext.recurrence_id as Record<string, Json>
      if (!r) { ops.push(deleteRecordsOp(sourceId, [o])); continue }
      if (deltaMs || deltaDays) ops.push(...setValuesOps(sourceId, o, { ext: { ...oext, recurrence_id: { ...rid, original: shiftOriginal(String(rid.original), masterTimes.allDay, deltaMs, deltaDays) } } }))
    }
    return { ops, record_id: master.record_id }
  }
  // following: the master ends before this occurrence, a new series starts here
  if (!rule) throw new Error('not a repeating event')
  const id = newId()
  const before = (x: string) => (masterTimes.allDay ? x < original : Date.parse(x) < Date.parse(original))
  let headRule: RRule = { ...rule }
  let tailRule: RRule = { ...rule }
  if (rule.count !== undefined) {
    const start = seriesStartOf(master.values, typeof masterExt.tz === 'string' ? masterExt.tz : undefined)!
    const fromMs = masterTimes.allDay ? Date.parse(`${masterTimes.startDate}T00:00:00Z`) - 86_400_000 * 2 : masterTimes.startMs!
    const toMs = masterTimes.allDay ? Date.parse(`${original}T00:00:00Z`) : Date.parse(original)
    const done = expandSeries(rule, start, { fromMs, toMs }, { viewerTz: 'UTC' }).filter((o) => before(o.original)).length
    headRule = { ...rule, count: Math.max(1, done) }
    tailRule = { ...rule, count: Math.max(1, rule.count - done) }
  } else {
    headRule = { ...rule, until: masterTimes.allDay ? addDays(original, -1) : new Date(Date.parse(original) - 1000).toISOString().replace(/\.\d{3}Z$/, '.000Z') }
  }
  const headExt: Record<string, Json> = { ...masterExt, rrule: formatRRule(headRule) }
  const headEx = exdate.filter(before)
  if (headEx.length) headExt.exdate = headEx; else delete headExt.exdate
  ops.push(...setValuesOps(sourceId, master, { ext: headExt }))
  const tailExt: Record<string, Json> = { ...masterExt }
  const tr = nextRule(tailRule)
  if (tr) tailExt.rrule = tr; else delete tailExt.rrule
  const tailEx = exdate.filter((x) => !before(x)).map((x) => shiftOriginal(x, masterTimes.allDay, deltaMs, deltaDays))
  if (tailEx.length && tr) tailExt.exdate = tailEx; else delete tailExt.exdate
  const times = seriesTimes(masterTimes.allDay ? undefined : Date.parse(original), masterTimes.allDay ? original : undefined)
  const fc = fieldChanges({ record_id: id, values: { ext: tailExt } })
  const values: Record<string, Json | undefined> = { title: master.values.title, status: master.values.status, ...fc, ...timesChanges(times) }
  values.ext = (fc.ext !== undefined ? fc.ext : tailExt) ?? undefined
  ops.push(insertRecordOp(sourceId, [{ record_id: id, values }]))
  for (const o of overrides) {
    const oext = extOf(o)
    const rid = oext.recurrence_id as Record<string, Json>
    if (before(String(rid.original))) continue
    if (!tr) { ops.push(deleteRecordsOp(sourceId, [o])); continue }
    ops.push(...setValuesOps(sourceId, o, { ext: { ...oext, recurrence_id: { master: id, original: shiftOriginal(String(rid.original), masterTimes.allDay, deltaMs, deltaDays) } } }))
  }
  return { ops, record_id: id }
}

/** Remove one occurrence (“今天不用了”: an exclusion, and its override goes), this and the following ones (the series
 * ends before it), or the whole series with its overrides. A single event is deleted. */
export function eventDeleteOps(sourceId: string, occ: Pick<EventOccurrence, 'row' | 'master' | 'original'>, scope: RecurrenceScope, ctx: CalendarContext): Op[] {
  const master = occ.master
  if (!master) return [deleteRecordsOp(sourceId, [occ.row])]
  const original = occ.original!
  const masterExt = extOf(master)
  const masterTimes = rowTimes(master)!
  const overrides = overridesOf(ctx.rows, master.record_id)
  const isFirst = masterTimes.allDay ? original === masterTimes.startDate : original === new Date(masterTimes.startMs!).toISOString()
  if (scope === 'all' || (scope === 'following' && isFirst)) return [deleteRecordsOp(sourceId, [master, ...overrides])]
  const ops: Op[] = []
  if (scope === 'one') {
    const exdate = originals(masterExt.exdate)
    if (!exdate.includes(original)) ops.push(...setValuesOps(sourceId, master, { ext: { ...masterExt, exdate: [...exdate, original].sort() } }))
    const own = overrides.filter((o) => canonicalOriginal(String((extOf(o).recurrence_id as Record<string, Json>).original)) === original)
    if (own.length) ops.push(deleteRecordsOp(sourceId, own))
    return ops
  }
  const rule = typeof masterExt.rrule === 'string' ? parseRRule(masterExt.rrule) : null
  if (!rule) return [deleteRecordsOp(sourceId, [occ.row])]
  const before = (x: string) => (masterTimes.allDay ? x < original : Date.parse(x) < Date.parse(original))
  const head: RRule = { ...rule, count: undefined, until: masterTimes.allDay ? addDays(original, -1) : new Date(Date.parse(original) - 1000).toISOString() }
  const ext: Record<string, Json> = { ...masterExt, rrule: formatRRule(head) }
  if (Array.isArray(masterExt.exdate)) {
    const keep = originals(masterExt.exdate).filter(before)
    if (keep.length) ext.exdate = keep; else delete ext.exdate
  }
  ops.push(...setValuesOps(sourceId, master, { ext }))
  const gone = overrides.filter((o) => !before(String((extOf(o).recurrence_id as Record<string, Json>).original)))
  if (gone.length) ops.push(deleteRecordsOp(sourceId, gone))
  return ops
}

/** Skip one occurrence (D4: the notification's “skip”). */
export const eventSkipOps = (sourceId: string, occ: Pick<EventOccurrence, 'row' | 'master' | 'original'>, ctx: CalendarContext) => eventDeleteOps(sourceId, occ, 'one', ctx)

/** Postpone one occurrence by `minutes` (D4: the notification's “snooze”): an override of that occurrence. */
export function eventPostponeOps(sourceId: string, occ: Pick<EventOccurrence, 'row' | 'master' | 'original' | 'allDay' | 'startMs' | 'endMs' | 'startDate' | 'endDate'>, minutes: number, ctx: CalendarContext): { ops: Op[]; record_id: string } {
  // an event written relative to the base date stays relative
  const moved = !occ.master && eventIsRelative(occ.row) ? eventMoveTimes(occ.row, occ.allDay ? Math.max(1, Math.round(minutes / 1440)) * 1440 : minutes) : null
  const times: EventTimes = moved ?? (occ.allDay
    ? { allDay: true, startDate: addDays(occ.startDate!, Math.max(1, Math.round(minutes / 1440))), endDate: addDays(occ.endDate!, Math.max(1, Math.round(minutes / 1440))) }
    : { allDay: false, start: new Date(occ.startMs! + minutes * 60_000).toISOString(), end: new Date(occ.endMs! + minutes * 60_000).toISOString() })
  return eventEditOps(sourceId, occ, { times }, 'one', ctx)
}

// ---- the private schedule Workspace

export interface ScheduleHandle {
  workspace_id: string
  epoch: string
  created: boolean
  todo: string
  calendar: string
}

const ROWS_PAGE = 1000

/** How the schedule talks to the service: one kRPC call whose business failure (`ok: false`) throws — an
 * `AiWorkspaceClient`, or the CLI's service call. */
export interface ScheduleTransport {
  call<T = Record<string, unknown>>(method: string, params: Record<string, unknown>): Promise<T>
}

/** The person's private schedule (Q5): one Workspace named `schedule`, its to-do table `todo` and calendar table
 * `calendar` (fixed ids), and a page showing both, created the first time. Agents and commands use it by name. */
export class ScheduleClient {
  private handle: ScheduleHandle | null = null
  private readonly locale: ScheduleLocale

  constructor(readonly aiws: ScheduleTransport, private readonly opts: {
    locale?: ScheduleLocale; idempotencyKey?: string; newRecordId?: () => string
  } = {}) {
    this.locale = opts.locale ?? 'zh'
  }

  /** The schedule Workspace with its two tables (created when missing; concurrent first uses converge). */
  async ensure(): Promise<ScheduleHandle> {
    if (this.handle) return this.handle
    const ws = await this.aiws.call<{ workspace_id: string; epoch: string; created: boolean }>('ws.ensure', { name: SCHEDULE_WORKSPACE_NAME, title: scheduleLabel(this.locale, 'workspace') })
    return this.open(ws, true)
  }

  async open(ws: { workspace_id: string; epoch: string; created?: boolean }, initialize = false): Promise<ScheduleHandle> {
    const handle: ScheduleHandle = { workspace_id: ws.workspace_id, epoch: ws.epoch, created: ws.created ?? false, todo: SCHEDULE_TODO_ID, calendar: SCHEDULE_CALENDAR_ID }
    if (!initialize) {
      this.handle = handle
      return handle
    }
    // what is there already (`doc.read` is stable; the outline is the Desktop's)
    const have = new Set<string>()
    for (const id of [SCHEDULE_TODO_ID, SCHEDULE_CALENDAR_ID, SCHEDULE_SURFACE_ID]) {
      try {
        const read = await this.aiws.call<{ deleted?: boolean; schema_id?: string }>('doc.read', { workspace_id: ws.workspace_id, entity_id: id, as: 'meta' })
        const schema = id === SCHEDULE_TODO_ID ? TODO_SCHEMA_ID : id === SCHEDULE_CALENDAR_ID ? CALENDAR_SCHEMA_ID : undefined
        if (schema && read.schema_id !== schema) throw new AiwsFailure({ code: 'RESOURCE_TYPE_MISMATCH', detail: id + ' is not the expected schedule table', retryable: false })
        if (!read.deleted) have.add(id)
      } catch (error) {
        // a transport's failure carries the service's code (an AiwsFailure, or any error with `code`)
        const code = (error as { code?: unknown } | null)?.code
        if (code !== 'NOT_FOUND' && code !== 'TARGET_DELETED') throw error
      }
    }
    const ops: Op[] = []
    if (!have.has(SCHEDULE_TODO_ID)) ops.push(standardTableOp('todo', { entity_id: SCHEDULE_TODO_ID, parent_id: 'data', order_key: 'u', locale: this.locale }))
    if (!have.has(SCHEDULE_CALENDAR_ID)) ops.push(standardTableOp('calendar', { entity_id: SCHEDULE_CALENDAR_ID, parent_id: 'data', order_key: 'v', locale: this.locale }))
    if (!have.has(SCHEDULE_SURFACE_ID)) ops.push(...scheduleBoardOps(this.locale))
    if (ops.length) {
      const initKey = `init-${this.opts.idempotencyKey ?? newRecordId('k')}`
      const result = await this.commitTo(handle, ops, 'create the schedule', 'system', initKey)
      // a concurrent first use created them: fine
      const idConflict = (result.sub_code ?? result.errors?.[0]?.sub_code ?? result.error?.sub_code) === 'ID_CONFLICT'
      if (result.status !== 'accepted') {
        if (!(result.status === 'rejected' && idConflict)) throw failureOf(result)
        for (const id of [SCHEDULE_TODO_ID, SCHEDULE_CALENDAR_ID, SCHEDULE_SURFACE_ID]) {
          const meta = await this.aiws.call<{ schema_id?: string }>('doc.read', { workspace_id: ws.workspace_id, entity_id: id, as: 'meta' })
          if (id !== SCHEDULE_SURFACE_ID && meta.schema_id !== (id === SCHEDULE_TODO_ID ? TODO_SCHEMA_ID : CALENDAR_SCHEMA_ID)) throw failureOf(result)
        }
      }
    }
    this.handle = handle
    return handle
  }

  private async commitTo(handle: ScheduleHandle, operations: Op[], message: string, origin: 'agent' | 'human' | 'system' = 'agent', key = this.opts.idempotencyKey ?? `sched-${newRecordId('k')}`): Promise<CommitResult> {
    const request = (epoch: string) => ({ protocol_version: AIWS_PROTOCOL_VERSION, workspace_id: handle.workspace_id, epoch, idempotency_key: key, origin, message, operations })
    let result = await this.aiws.call<CommitResult>('doc.commit', request(handle.epoch))
    if (result.status === 'rejected' && (result.code ?? result.error?.code) === 'EPOCH_MISMATCH') {
      if (this.opts.idempotencyKey) throw new AiwsFailure({ code: 'WRITE_OUTCOME_UNKNOWN', retryable: false, detail: 'original workspace epoch changed', data: { workspace_id: handle.workspace_id, idempotency_key: key } })
      const info = await this.aiws.call<{ epoch: string }>('ws.get_info', { workspace_id: handle.workspace_id })
      handle.epoch = info.epoch
      result = await this.aiws.call<CommitResult>('doc.commit', request(handle.epoch))
    }
    return result
  }

  /** Commit operations into the schedule; a refusal or conflict throws with the service's reason. */
  async commit(operations: Op[], message: string): Promise<CommitResult> {
    const handle = await this.ensure()
    const result = await this.commitTo(handle, operations, message)
    if (result.status !== 'accepted') throw failureOf(result)
    return result
  }

  /** Every live record of a table, as `doc.read` answers one (the SQL `_record` column), by record id. */
  async rows(sourceId: string): Promise<RowLike[]> {
    const handle = await this.ensure()
    const rows: RowLike[] = []
    for (let i = 0; ; i++) {
      const page = await this.aiws.call<{ rows: unknown[][] }>('doc.query', {
        workspace_id: handle.workspace_id, sql: 'SELECT "_record" FROM t ORDER BY "_id" LIMIT ? OFFSET ?',
        params: [ROWS_PAGE, i * ROWS_PAGE], tables: { t: sourceId }, max_rows: ROWS_PAGE,
      })
      for (const [record] of page.rows) rows.push((typeof record === 'string' ? JSON.parse(record) : record) as RowLike)
      if (page.rows.length < ROWS_PAGE) break
    }
    return rows
  }

  async row(sourceId: string, recordId: string): Promise<RowLike> {
    const handle = await this.ensure()
    const r = await this.aiws.call<{ content?: RowLike }>('doc.read', { workspace_id: handle.workspace_id, entity_id: sourceId, selector: { kind: 'table_record', record_id: recordId } })
    const row = r.content as RowLike
    if (!row?.record_id) throw new AiwsFailure({ code: 'NOT_FOUND', retryable: false, detail: `record ${recordId} not found` })
    return row
  }

  // ---- to-do

  /** The to-dos, open ones by default (`includeDone`: also the closed ones — done, or marked not applicable). */
  async todos(opts: { includeDone?: boolean } = {}): Promise<TodoItem[]> {
    const items = sortTodos((await this.rows(SCHEDULE_TODO_ID)).map(todoItem))
    return opts.includeDone ? items : items.filter((i) => !i.closed)
  }

  async addTodo(input: TodoValues & { title: string; record_id?: string }, place: { after?: string; before?: string } = {}): Promise<TodoItem> {
    const all = sortTodos((await this.rows(SCHEDULE_TODO_ID)).map(todoItem))
    if (input.parent && !all.some((i) => i.record_id === input.parent)) throw new AiwsFailure({ code: 'NOT_FOUND', retryable: false, detail: `parent to-do ${input.parent} not found` })
    // order keys are among siblings: a subtask is placed among the subtasks of its parent
    const items = all.filter((i) => i.parent === (input.parent ?? null))
    const at = (id?: string) => items.find((i) => i.record_id === id)
    if ((place.after && !at(place.after)) || (place.before && !at(place.before))) throw new AiwsFailure({ code: 'NOT_FOUND', retryable: false, detail: 'placement anchor does not exist' })
    let pos: { after?: string | null; before?: string | null; items?: TodoItem[] } = { items }
    if (place.after) { const i = items.findIndex((x) => x.record_id === place.after); pos = { after: at(place.after)?.order ?? null, before: items[i + 1]?.order ?? null } }
    else if (place.before) { const i = items.findIndex((x) => x.record_id === place.before); pos = { after: items[i - 1]?.order ?? null, before: at(place.before)?.order ?? null } }
    const { record_id, ops } = todoAddOps(SCHEDULE_TODO_ID, input, pos)
    await this.commit(ops, `add to-do: ${input.title}`)
    return todoItem(await this.row(SCHEDULE_TODO_ID, record_id))
  }

  private async commitRowChange(source: string, row: RowLike, ops: Op[], message: string, field = 'title') {
    // A keyed request must leave a provider submission even when the requested state already holds.
    // Guard the observed cell revision so a retry after another edit cannot perform a new write.
    if (!ops.length && this.opts.idempotencyKey) {
      ops = setValuesOps(source, row, { [field]: row.values[field] ?? (field === 'status' ? 'todo' : row.values.title) })
    }
    if (ops.length) await this.commit(ops, message)
  }

  async completeTodo(recordId: string, done = true): Promise<void> {
    const row = await this.row(SCHEDULE_TODO_ID, recordId)
    const ops = todoCompleteOps(SCHEDULE_TODO_ID, row, done)
    await this.commitRowChange(SCHEDULE_TODO_ID, row, ops, `${done ? 'complete' : 'reopen'} to-do ${recordId}`, 'status')
  }

  async updateTodo(recordId: string, changes: TodoValues & { ext_merge?: Record<string, Json | null> }): Promise<void> {
    const row = await this.row(SCHEDULE_TODO_ID, recordId)
    const ops = todoUpdateOps(SCHEDULE_TODO_ID, row, changes)
    await this.commitRowChange(SCHEDULE_TODO_ID, row, ops, `update to-do ${recordId}`)
  }

  /** Move a to-do before / after another one, and / or into another status. */
  async moveTodo(recordId: string, to: { status?: string; before?: string; after?: string }): Promise<void> {
    const items = sortTodos((await this.rows(SCHEDULE_TODO_ID)).map(todoItem))
    const row = items.find((i) => i.record_id === recordId)
    if (!row) throw new AiwsFailure({ code: 'NOT_FOUND', retryable: false, detail: `to-do ${recordId} not found` })
    const others = items.filter((i) => i.record_id !== recordId)
    let order: string | undefined
    if (to.before || to.after) {
      const anchor = others.findIndex((i) => i.record_id === (to.before ?? to.after))
      if (anchor < 0) throw new AiwsFailure({ code: 'NOT_FOUND', retryable: false, detail: `to-do ${to.before ?? to.after} not found` })
      order = orderAt(others, to.before ? anchor : anchor + 1)
    }
    const ops = todoMoveOps(SCHEDULE_TODO_ID, row, { status: to.status, order })
    await this.commitRowChange(SCHEDULE_TODO_ID, row, ops, `move to-do ${recordId}`, 'status')
  }

  async removeTodos(recordIds: string[]): Promise<void> {
    const rows = await Promise.all(recordIds.map((id) => this.row(SCHEDULE_TODO_ID, id)))
    await this.commit([deleteRecordsOp(SCHEDULE_TODO_ID, rows)], `delete to-do ${recordIds.join(', ')}`)
  }

  // ---- calendar

  /** The base date of a table as the caller has it (null: the table declares none). */
  async base(sourceId: string): Promise<RelBase | null> {
    const handle = await this.ensure()
    const read = await this.aiws.call<{ content?: unknown }>('doc.read', { workspace_id: handle.workspace_id, entity_id: sourceId })
    return relBaseOf(read.content)
  }

  async events(window: { fromMs: number; toMs: number }, opts: { viewerTz?: string } = {}): Promise<EventOccurrence[]> {
    const rows = await this.rows(SCHEDULE_CALENDAR_ID)
    const base = rows.some(eventIsRelative) ? await this.base(SCHEDULE_CALENDAR_ID) : null
    return calendarOccurrences(rows, window, { ...opts, base })
  }

  async addEvent(input: EventValues & { title: string; record_id?: string }): Promise<string> {
    if (input.ext?.rrule !== undefined && typeof input.ext.rrule === 'string') input = { ...input, ext: { ...input.ext, rrule: formatRRule(parseRRule(input.ext.rrule)) } }
    const { record_id, ops } = eventAddOps(SCHEDULE_CALENDAR_ID, input)
    await this.commit(ops, `add event: ${input.title}`)
    return record_id
  }

  /** The occurrence an id names (`record_id` or `<master>@<original>`), from all rows. */
  async occurrence(id: string): Promise<{ occ: EventOccurrence; rows: RowLike[] }> {
    const rows = await this.rows(SCHEDULE_CALENDAR_ID)
    const base = rows.some(eventIsRelative) ? await this.base(SCHEDULE_CALENDAR_ID) : null
    return { occ: findOccurrence(rows, id, { base }), rows }
  }

  async editEvent(id: string, change: EventChange, scope: RecurrenceScope = 'one'): Promise<string> {
    const { occ, rows } = await this.occurrence(id)
    const { ops, record_id } = eventEditOps(SCHEDULE_CALENDAR_ID, occ, change, scope, { rows, newRecordId: this.opts.newRecordId })
    await this.commitRowChange(SCHEDULE_CALENDAR_ID, occ.row, ops, `edit event ${id} (${scope})`)
    return record_id
  }

  async deleteEvent(id: string, scope: RecurrenceScope = 'one'): Promise<void> {
    const { occ, rows } = await this.occurrence(id)
    await this.commit(eventDeleteOps(SCHEDULE_CALENDAR_ID, occ, scope, { rows }), `delete event ${id} (${scope})`)
  }
}

export interface CommitResult {
  status: 'accepted' | 'conflict' | 'rejected' | 'saved_locally'
  seq?: number
  commit_id?: string
  code?: string
  sub_code?: string
  detail?: string
  errors?: { code: string; sub_code?: string; detail?: string }[]
  error?: { code: string; sub_code?: string; detail: string; retryable: boolean }
  conflicts?: { selector?: unknown; entity_id?: string; code?: string }[]
}

function failureOf(result: CommitResult): AiwsFailure {
  const first = result.errors?.[0]
  if (result.status === 'conflict') {
    const c = result.conflicts?.[0]
    return new AiwsFailure({ code: result.code ?? 'REVISION_CONFLICT', retryable: true, detail: `changed meanwhile, read it again${c ? `: ${JSON.stringify(c.selector ?? c)}` : ''}` })
  }
  return new AiwsFailure({ code: result.code ?? result.error?.code ?? 'REJECTED', sub_code: result.sub_code ?? first?.sub_code, retryable: false, detail: first?.detail ?? result.detail ?? result.error?.detail ?? 'refused' })
}

/** The occurrence an id names among a calendar's rows: a record id, or `<master>@<original>` (an occurrence of a
 * series, overridden or not). `opts.base`: the table's base date, for events written relative to it. */
export function findOccurrence(rows: RowLike[], id: string, opts: { base?: RelBase | null; viewerTz?: string } = {}): EventOccurrence {
  const reader: RelReader = { base: opts.base ?? null, viewerTz: opts.viewerTz ?? viewerTimeZone() }
  const at = id.indexOf('@')
  const recordId = at < 0 ? id : id.slice(0, at)
  const original = at < 0 ? null : canonicalOriginal(id.slice(at + 1))
  const row = rows.find((r) => r.record_id === recordId)
  if (!row) throw new AiwsFailure({ code: 'NOT_FOUND', retryable: false, detail: `event ${recordId} not found` })
  if (original === null) {
    const times = rowTimes(row, reader)
    if (!times) throw new AiwsFailure({ code: 'INVALID_OPERATION', retryable: false, detail: eventIsRelative(row) ? `event ${recordId} is relative to a base date that is not set` : `event ${recordId} has no time` })
    const ext = extOf(row)
    const rid = ext.recurrence_id as Record<string, Json> | undefined
    const master = rid && typeof rid.master === 'string' ? rows.find((r) => r.record_id === rid.master) : undefined
    return occurrenceOf(row, times, master ? { master, original: String(rid!.original), recurring: true, override: true } : { recurring: typeof ext.rrule === 'string', master: typeof ext.rrule === 'string' ? row : undefined, original: typeof ext.rrule === 'string' ? (times.allDay ? times.startDate : new Date(times.startMs!).toISOString()) : undefined })
  }
  const override = rows.find((r) => {
    const rid = extOf(r).recurrence_id as Record<string, Json> | undefined
    return rid && rid.master === recordId && typeof rid.original === 'string' && canonicalOriginal(rid.original) === canonicalOriginal(original)
  })
  const times = rowTimes(row)
  if (!times) throw new AiwsFailure({ code: 'INVALID_OPERATION', retryable: false, detail: `event ${recordId} has no time` })
  if (override) return occurrenceOf(override, rowTimes(override)!, { id, master: row, original, recurring: true, override: true })
  const fromMs = Date.parse(times.allDay ? original + 'T00:00:00Z' : original)
  const instance = Number.isFinite(fromMs) && calendarOccurrences([row], { fromMs, toMs: fromMs + 1 }, { viewerTz: 'UTC' })
    .find(o => o.original === original)
  if (!instance) throw new AiwsFailure({ code: 'NOT_FOUND', retryable: false, detail: 'occurrence is outside the series or was removed' })
  return instance
}

/** The schedule page of the private Workspace: a Surface with the calendar and the to-do list side by side. */
export function scheduleBoardOps(locale: ScheduleLocale = 'zh'): Op[] {
  const folder = `${SCHEDULE_SURFACE_ID}-content`
  const title = scheduleLabel(locale, 'board')
  return [
    { op: 'entity.create', entity_id: folder, type_id: 'buckyos.container', parent_id: 'canvas-content', order_key: 'u', name: title, payload: { kind: 'folder', title, system: 'surface_content', surface_id: SCHEDULE_SURFACE_ID } },
    { op: 'entity.create', entity_id: SCHEDULE_SURFACE_ID, type_id: 'buckyos.container', parent_id: 'surfaces', order_key: 'a', name: title, payload: { kind: 'surface', layout: { mode: 'free' }, title, content_folder_id: folder } },
    { op: 'entity.create', entity_id: `${SCHEDULE_SURFACE_ID}-calendar`, type_id: 'buckyos.container', parent_id: SCHEDULE_SURFACE_ID, order_key: 'a', placement: { x: 40, y: 40, w: 880, h: 640 },
      payload: { kind: 'calendar', layout: { mode: 'data' }, title: scheduleLabel(locale, 'calendar_table'), bindings: { events: [{ entity_id: SCHEDULE_CALENDAR_ID }], todo: [{ entity_id: SCHEDULE_TODO_ID }] }, config: { view: 'week' } } },
    { op: 'entity.create', entity_id: `${SCHEDULE_SURFACE_ID}-todo`, type_id: 'buckyos.container', parent_id: SCHEDULE_SURFACE_ID, order_key: 'b', placement: { x: 960, y: 40, w: 420, h: 640 },
      payload: { kind: 'todo', layout: { mode: 'data' }, title: scheduleLabel(locale, 'todo_table'), bindings: { items: { entity_id: SCHEDULE_TODO_ID } }, config: { mode: 'list' } } },
  ]
}

export { isDate } from './aiws_rrule'
