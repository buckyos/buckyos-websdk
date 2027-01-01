/* Write helpers of AI Workspace (buckyos notepads/aiws-core-api-design.md §9, core API TODO §4 R13): pure functions
 * that build the Commit operations of the frequent writes — table records, cells, fields and options; rich text blocks
 * from Markdown; rename, move and Block properties; new folders, canvases and Blocks — doing the three things a
 * hand-written operation most often gets wrong: field names → field ids and option labels → option ids, `expect` from
 * what was read, Markdown → rich text blocks. `commitOps` sends them as one Commit: an idempotency key, parts when
 * large, and on an unknown result `doc.get_submission` then a resend with the same key. The operations are those of
 * buckyos src/frame/aiworkspace/schemas/operations.json (planner: core/src/plan_table.rs, plan_richtext.rs, plan.rs). */

import { AiwsFailure, commitOverLimit, commitWithParts, type AiwsCall } from './aiworkspace_client'
import {
  AIWS_PROTOCOL_VERSION, deleteRecordsOp, insertRecordOp, newRecordId, orderKeyBetween, recordRef, setValuesOps,
  type CommitResult, type Json, type Op, type RowLike,
} from './aiws_schedule'
import { parseRelativeInput } from './aiws_reldate'

// ---- what the helpers read

/** A field of a table as `doc.read` answers it (`content.fields[]`). */
export interface AiwsFieldRead {
  field_id: string
  name: string
  type: string
  options?: { option_id: string; label: string; color?: string; icon?: Json }[]
  currency?: string
  order_key?: string
  def_rev?: number
  /** An `object_ref` field: `record` with `ref_table` is a record reference (a cell takes a record id). */
  ref_purpose?: string
  ref_table?: string
  /** A `person` field that holds several people. */
  multiple?: boolean
}

/** A table as `doc.read` answers it (`entity_id`, `content.fields`), or `{ entity_id, fields }`. */
export interface AiwsTableRead {
  entity_id: string
  content?: { fields?: AiwsFieldRead[] } | null
  fields?: AiwsFieldRead[]
}

/** A record as `doc.read` with a `table_record` selector answers it (the record is its `content`), the record
 * itself, or the SQL `_record` column (JSON text). */
export type AiwsRecordRead = RowLike | { content: RowLike } | string

export type AiwsViewport = {
  anchor: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
  dx?: number
  dy?: number
  w: number
  h: number
  device?: 'desktop' | 'phone'
  fill?: 'primary' | 'alternate'
  phone?: Partial<Pick<AiwsViewport, 'anchor' | 'dx' | 'dy' | 'w' | 'h'>>
  role?: 'toolbar' | 'block'
}
export type AiwsPlacement =
  | { x: number | 'auto'; y: number | 'auto'; w: number | 'auto'; h: number | 'auto'; rotation?: number; slot_hint?: string; viewport?: AiwsViewport }
  | { viewport: AiwsViewport }

/** An entity as `doc.read` answers it (the envelope: `meta_rev`, `struct_rev`, `content.key_revs`), or as
 * `doc.read { as: "meta" }` does (`version`). */
export interface AiwsEntityRead {
  placement?: AiwsPlacement | null
  entity_id: string
  meta_rev?: number
  struct_rev?: number | null
  version?: { meta_rev?: number; struct_rev?: number | null }
  content?: { key_revs?: Record<string, number> } | null
}

export interface AiwsBlockState { block_id: string; hash: string; struct_rev: number }

/** A rich text as `doc.read` answers it: `content.blocks` holds each block's `hash` and `struct_rev`. */
export interface AiwsRichTextRead {
  entity_id: string
  /** `blocks`: each block's state; `content`: the document, its top-level blocks in order (as `doc.read` answers). */
  content?: { blocks?: Record<string, { hash: string; struct_rev: number }>; content?: { content?: { attrs?: Record<string, unknown> }[] } } | null
}

/** A block as `doc.read` with a `richtext_block` selector answers it (in `content`), or its state itself. */
export type AiwsBlockRead = AiwsBlockState | { content: AiwsBlockState }

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function failure(detail: string, code = 'INVALID_SCHEMA'): AiwsFailure {
  return new AiwsFailure({ code, retryable: false, detail })
}

const idOf = (x: { entity_id: string } | string): string => (typeof x === 'string' ? x : x.entity_id)

function fieldsOf(table: AiwsTableRead): AiwsFieldRead[] {
  const fields = table.content?.fields ?? table.fields
  if (!Array.isArray(fields)) throw failure(`table ${table.entity_id}: pass it as doc.read answers it (content.fields)`, 'INVALID_OPERATION')
  return fields
}

/** The field a key names: its name first, else its field id. */
export function fieldNamed(table: AiwsTableRead, key: string): AiwsFieldRead {
  const fields = fieldsOf(table)
  const f = fields.find((x) => x.name === key) ?? fields.find((x) => x.field_id === key)
  if (!f) throw failure(`table ${table.entity_id} has no field "${key}" (fields: ${fields.map((x) => x.name).join(', ')})`)
  return f
}

function optionOf(field: AiwsFieldRead, value: string): string {
  const options = field.options ?? []
  const o = options.find((x) => x.label === value) ?? options.find((x) => x.option_id === value)
  if (!o) throw failure(`field "${field.name}" has no option "${value}" (options: ${options.map((x) => x.label).join(', ')})`)
  return o.option_id
}

/** A cell value from its display form (what the body and the SQL display columns show) or its stored form: a select
 * takes its label (or option id), a multi-select an array of them (or `a; b`, or the JSON array text), a number a
 * numeric string, a boolean `true` / `false` / 1 / 0, a decimal a number, a currency `{ amount, currency }`, an amount,
 * or `USD 12.50`, an object reference `{ entity_id }` or an entity id (a path must be resolved first), a record
 * reference (`ref_table`) the record's id, a person a principal id (several: an array or `a; b`), a json field an
 * object or its JSON text. A date or a datetime of a table with a base date also takes a relative value, loosely
 * written (`-3`, `-3d`, `D+2`, `D0 9:15`: stored as `D-3`, `D2`, `D0T09:15`). `null` stays `null` (unset). */
export function cellValue(field: AiwsFieldRead, value: unknown): Json {
  if (value === null || value === undefined) return null
  const bad = (what: string) => failure(`field "${field.name}" (${field.type}) takes ${what}, not ${JSON.stringify(value)}`)
  switch (field.type) {
    case 'text':
      if (typeof value === 'string') return value
      if (typeof value === 'number' || typeof value === 'boolean') return String(value)
      throw bad('a text')
    case 'number': {
      const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
      if (Number.isFinite(n)) return n
      throw bad('a number')
    }
    case 'decimal':
      if (typeof value === 'string' && value.trim()) return value.trim()
      if (typeof value === 'number' && Number.isFinite(value)) return String(value)
      throw bad('a decimal string')
    case 'boolean':
      if (typeof value === 'boolean') return value
      if (value === 1 || value === 0) return value === 1
      if (typeof value === 'string' && /^(true|false|1|0)$/i.test(value.trim())) return /^(true|1)$/i.test(value.trim())
      throw bad('true or false')
    case 'date':
    case 'datetime':
      if (typeof value === 'string') return parseRelativeInput(field.type, value) ?? value.trim()
      if (typeof value === 'number' && Number.isInteger(value)) { const rel = parseRelativeInput(field.type, String(value)); if (rel) return rel }
      throw bad(field.type === 'date' ? 'YYYY-MM-DD or a day relative to the base date (D-3)' : 'an RFC 3339 datetime or a time relative to the base date (D0T09:15)')
    case 'select':
      if (typeof value === 'string') return optionOf(field, value)
      throw bad('an option label')
    case 'multi_select': {
      let items: unknown = value
      if (typeof value === 'string') items = value.trim().startsWith('[') ? JSON.parse(value) : value.split(';').map((s) => s.trim()).filter(Boolean)
      if (!Array.isArray(items)) throw bad('option labels')
      return [...new Set(items.map((x) => {
        if (typeof x !== 'string') throw bad('option labels')
        return optionOf(field, x)
      }))]
    }
    case 'person': {
      let items: unknown = value
      if (typeof value === 'string') items = value.trim().startsWith('[') ? JSON.parse(value) : value.split(/[;；]/).map((s) => s.trim()).filter(Boolean)
      if (!Array.isArray(items) || items.some((x) => typeof x !== 'string' || !x.trim())) throw bad(field.multiple ? 'principal ids' : 'a principal id')
      const people = [...new Set((items as string[]).map((x) => x.trim()))]
      if (field.multiple) return people
      if (people.length !== 1) throw bad('one principal id')
      return people[0]
    }
    case 'object_ref': {
      if (isRecord(value)) return value as Json
      if (field.ref_purpose === 'record' && field.ref_table) {
        if (typeof value === 'string' && value.trim() && !value.includes('/')) return recordRef(field.ref_table, value.trim()) as Json
        throw bad('a record id of the table it refers to')
      }
      const id = typeof value === 'string' && value.startsWith('~') ? value.slice(1) : value
      if (typeof id === 'string' && id && !id.includes('/')) return { entity_id: id }
      throw bad('a reference { entity_id } or an entity id (resolve a path with doc.resolve first)')
    }
    case 'currency': {
      if (isRecord(value)) return value as Json
      if (typeof value === 'number') return value
      if (typeof value !== 'string' || !value.trim()) throw bad('{ amount, currency }, an amount or "USD 12.50"')
      const before = /^\s*([A-Z]{3})\s+(\S+)\s*$/.exec(value)
      if (before) return { amount: before[2], currency: before[1] }
      const after = /^\s*(\S+)\s+([A-Z]{3})\s*$/.exec(value)
      if (after) return { amount: after[1], currency: after[2] }
      return value.trim()
    }
    case 'json': {
      let v: unknown = value
      if (typeof value === 'string') { try { v = JSON.parse(value) } catch { throw bad('a JSON object') } }
      if (isRecord(v)) return v as Json
      throw bad('a JSON object')
    }
    default:
      return value as Json
  }
}

function recordOf(read: AiwsRecordRead): RowLike {
  const r = typeof read === 'string' ? JSON.parse(read) as unknown : read
  const row = isRecord(r) && isRecord(r.content) && typeof r.content.record_id === 'string' ? r.content : r
  if (!isRecord(row) || typeof row.record_id !== 'string') throw failure('a record as doc.read (table_record) or the SQL _record column answers it', 'INVALID_OPERATION')
  return row as unknown as RowLike
}

function valuesById(table: AiwsTableRead, values: Record<string, unknown>): Record<string, Json> {
  const out: Record<string, Json> = {}
  for (const [key, v] of Object.entries(values)) {
    const f = fieldNamed(table, key)
    out[f.field_id] = cellValue(f, v)
  }
  return out
}

// ---- tables

/** `table.insert_records` of rows keyed by field name (or field id), values in display form (`cellValue`). A row's
 * `_id` (when no field is named so) is its record id; one is generated otherwise. */
export function tableInsert(table: AiwsTableRead, rows: Record<string, unknown>[], opts: { newRecordId?: () => string } = {}): Op[] {
  if (rows.length === 0) return []
  const fields = fieldsOf(table)
  const idKey = fields.some((f) => f.name === '_id') ? null : '_id'
  const records = rows.map((row) => {
    const values = { ...row }
    let record_id: string | undefined
    if (idKey && values._id !== undefined) {
      record_id = String(values._id)
      delete values._id
    }
    return { record_id: record_id || (opts.newRecordId ?? (() => newRecordId()))(), values: valuesById(table, values) }
  })
  return [insertRecordOp(table.entity_id, records)]
}

/** `table.set_values` / `table.unset_values` (null unsets) of one record, keyed by field name, each cell expected at
 * the rev of `read` — the record as read (`doc.read` with `{ kind: "table_record", record_id }`, or SQL `_record`). */
export function tableSet(table: AiwsTableRead, recordId: string, values: Record<string, unknown>, read: AiwsRecordRead): Op[] {
  const row = recordOf(read)
  if (row.record_id !== recordId) throw failure(`the read is of record ${row.record_id}, not ${recordId}`, 'INVALID_OPERATION')
  return setValuesOps(table.entity_id, row, valuesById(table, values))
}

/** `table.delete_records`, each record expected at the rev it was read with (`reads`: the records as read). */
export function tableDelete(table: AiwsTableRead | string, recordIds: string[], reads: AiwsRecordRead[]): Op[] {
  if (recordIds.length === 0) return []
  const byId = new Map(reads.map(recordOf).map((r) => [r.record_id, r]))
  return [deleteRecordsOp(idOf(table), recordIds.map((id) => {
    const row = byId.get(id)
    if (!row) throw failure(`record ${id} was not read`, 'NOT_FOUND')
    return row
  }))]
}

/** A field to add: `options` are labels (or `{ label, option_id? }`) of a select / multi-select. */
export interface AiwsFieldInput {
  name: string
  type: string
  field_id?: string
  options?: (string | { label: string; option_id?: string; color?: string; icon?: Json })[]
  required?: boolean
  nullable?: boolean
  unique?: boolean
  description?: string
  scale?: number
  currency?: string
  max_items?: number
  ref_purpose?: "image" | "canvas" | "record"
  /** With `ref_purpose: "record"`: the table whose records the field refers to (itself for a tree's parent field). */
  ref_table?: string
  /** A `person` field that holds several people. */
  multiple?: boolean
  target_types?: string[]
  /** What a new record holds when its insert does not give this field (display form, like a cell: a select takes its
   * label); not on submitter, unique or object_ref fields. */
  default?: unknown
}

/** A new id: the ASCII words of `label` and a random tail, or `prefix` and the tail. */
function newId(label: string, prefix: string): string {
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24)
  const tail = Math.floor(Math.random() * 36 ** 6).toString(36).padStart(6, '0')
  return /^[a-z0-9]/.test(slug) ? `${slug}_${tail}` : `${prefix}${tail}`
}

/** `table.add_field`: a generated field id (and option ids), placed after the last field; a required field of a table
 * with records needs `backfill` (display form); `default` (display form) is what new records get when they do not
 * give the field. */
export function fieldAdd(table: AiwsTableRead, def: AiwsFieldInput, opts: { backfill?: unknown } = {}): Op {
  const fields = fieldsOf(table)
  const { options, field_id, default: fallback, ...rest } = def
  const field: Record<string, Json> = { field_id: field_id ?? newId(def.name, 'f'), ...(rest as Record<string, Json>) }
  if (options) {
    const used = new Set<string>()
    field.options = options.map((o) => {
      const label = typeof o === 'string' ? o : o.label
      let option_id = typeof o === 'string' ? undefined : o.option_id
      while (!option_id || used.has(option_id)) option_id = newId(label, 'o')
      used.add(option_id)
      return { option_id, label, ...(typeof o === 'string' ? {} : { ...(o.color ? { color: o.color } : {}), ...(o.icon !== undefined ? { icon: o.icon } : {}) }) }
    })
  }
  const last = fields.map((f) => f.order_key).filter((k): k is string => typeof k === 'string' && k.length > 0).sort().pop()
  const op: Op = { op: 'table.add_field', source_id: table.entity_id, field, ...(last ? { order_key: orderKeyBetween(last, null) } : {}) }
  if (fallback !== undefined && fallback !== null) field.default = cellValue(field as unknown as AiwsFieldRead, fallback)
  if (opts.backfill !== undefined) op.backfill = cellValue(field as unknown as AiwsFieldRead, opts.backfill)
  return op
}

/** `table.add_option`: a new option `label` of a select / multi-select field (by name), expected at the field's
 * `def_rev` as read. */
export function optionAdd(table: AiwsTableRead, field: string, label: string, opts: { option_id?: string; index?: number; color?: string; icon?: Json } = {}): Op {
  const f = fieldNamed(table, field)
  if (f.type !== 'select' && f.type !== 'multi_select') throw failure(`field "${f.name}" is ${f.type}, not a select`, 'INVALID_OPERATION')
  if (f.options?.some((o) => o.label === label)) throw failure(`field "${f.name}" already has the option "${label}"`, 'INVALID_OPERATION')
  if (typeof f.def_rev !== 'number') throw failure(`field "${f.name}": pass the table as doc.read answers it (fields carry def_rev)`, 'INVALID_OPERATION')
  const used = new Set((f.options ?? []).map((o) => o.option_id))
  let option_id = opts.option_id
  while (!option_id || used.has(option_id)) option_id = newId(label, 'o')
  return { op: 'table.add_option', source_id: table.entity_id, field_id: f.field_id, option: { option_id, label, ...(opts.color ? { color: opts.color } : {}), ...(opts.icon !== undefined ? { icon: opts.icon } : {}) }, ...(opts.index !== undefined ? { index: opts.index } : {}), expect: { rev: f.def_rev } }
}

/** Declares a table as a tree (树形表格): its `tree` key `{ parent_field, order_field? }` — `parent_field` a record
 * reference to the table itself, `order_field` a text field of order keys — or removes the declaration (`null`). Needs
 * the table's `structure`; expected at the key's rev as read. */
export function tableTree(table: AiwsEntityRead, decl: { parent_field: string; order_field?: string } | null): Op {
  return tableKey(table, 'tree', decl ? { parent_field: decl.parent_field, ...(decl.order_field ? { order_field: decl.order_field } : {}) } : null)
}

/** A table's base date (`base_date`): `{ date }` written on the table (`date: null`: not decided yet), or `{ ref }` to
 * a date kept elsewhere (a `table_cell` of another table's record, an `entity_prop` of a Block's `config`); `name`
 * says what the day is called ("departure"), `tz` (IANA) is the zone of relative times without an offset. With one,
 * the table's dates and datetimes take relative values (`D-3`, `D0T09:15`). `null` removes it (refused while the table
 * holds relative values). Needs the table's `structure`. */
export function tableBaseDate(table: AiwsEntityRead, base: { date?: string | null; ref?: Json; name?: string; tz?: string } | null): Op {
  if (base && base.ref === undefined && base.date === undefined) throw failure('a base date is { date } (null: not decided yet) or { ref }', 'INVALID_OPERATION')
  if (base && base.ref !== undefined && base.date !== undefined) throw failure('a base date is { date } or { ref }, not both', 'INVALID_OPERATION')
  return tableKey(table, 'base_date', base ? { ...(base.ref !== undefined ? { ref: base.ref } : { date: base.date ?? null }), ...(base.name ? { name: base.name } : {}), ...(base.tz ? { tz: base.tz } : {}) } : null)
}

/** A table's view part (`view`): `{ tables: { <alias>: { entity_id } }, columns: { <field_id>: "<expression>" } }` on
 * a table with records — each named field (declared with `table.add_field` first) is computed per record, `self` is
 * the record's own row, columns are read by field id — or `{ tables, sql, row_key }` on a table created with
 * `data_mode: "view"`, whose rows are the SELECT's result. The service checks the SQL when it is saved and refuses
 * what it cannot read; `null` removes the part. Needs the table's `structure`. */
export function tableView(table: AiwsEntityRead, view: Json | null): Op {
  return tableKey(table, 'view', view)
}

/** What a table says about how it is shown and filled in (`config`): `{ layout?, card?, form?, forms?, displays? }` —
 * the display mode and card its Blocks start from, its form definitions and the named ways to show it. `null` removes
 * it. Needs the table's `structure`. */
export function tableConfig(table: AiwsEntityRead, config: Json | null): Op {
  return tableKey(table, 'config', config)
}

function tableKey(table: AiwsEntityRead, key: string, value: Json | null): Op {
  const expect = { rev: table.content?.key_revs?.[key] ?? 0 }
  return value === null
    ? { op: 'entity.unset_keys', entity_id: table.entity_id, keys: [{ key, expect }] }
    : { op: 'entity.set_keys', entity_id: table.entity_id, keys: [{ key, value, expect }] }
}

// ---- rich text

function blockState(doc: AiwsRichTextRead | string, blockId: string, reads?: AiwsBlockRead | AiwsBlockRead[]): AiwsBlockState {
  for (const r of reads === undefined ? [] : Array.isArray(reads) ? reads : [reads]) {
    const b = 'content' in r ? r.content : r
    if (b.block_id === blockId) return b
  }
  const known = typeof doc === 'string' ? undefined : doc.content?.blocks?.[blockId]
  if (!known) throw failure(`block ${blockId} is not in the rich text as read`, 'NOT_FOUND')
  return { block_id: blockId, ...known }
}

/** `richtext.insert_blocks` of `markdown` (`markdownToBlocks`) at the end of the document. */
export function textAppend(doc: AiwsRichTextRead | string, markdown: string, opts: { prefix?: string } = {}): Op[] {
  return [{ op: 'richtext.insert_blocks', entity_id: idOf(doc), position: { end: true }, blocks: markdownToBlocks(markdown, opts.prefix) as unknown as Json }]
}

/** `richtext.replace_block` of one block by the first block of `markdown` (it keeps the block id), expected at the
 * hash it was read with (`read`, else the document's `content.blocks`); further blocks of `markdown` are inserted
 * after it. */
export function textReplaceBlock(doc: AiwsRichTextRead, blockId: string, markdown: string, read?: AiwsBlockRead, opts: { prefix?: string } = {}): Op[] {
  const { hash } = blockState(doc, blockId, read)
  const [first, ...rest] = markdownToBlocks(markdown, opts.prefix)
  const node = { ...first, attrs: { ...(first.attrs ?? {}), block_id: blockId } }
  const ops: Op[] = [{ op: 'richtext.replace_block', entity_id: doc.entity_id, block_id: blockId, expect: { hash }, node: node as unknown as Json }]
  if (rest.length > 0) ops.push({ op: 'richtext.insert_blocks', entity_id: doc.entity_id, position: { after: blockId }, blocks: rest as unknown as Json })
  return ops
}

/** The whole rich text from `markdown` (as read in `doc`, with its document): its first block takes the first block of
 * `markdown` and keeps its id — what is anchored there stays —, its other blocks go, and the rest of `markdown` follows
 * the first; each block expected as read. The same Markdown again gives the same text: nothing is added twice. */
export function textReplaceAll(doc: AiwsRichTextRead, markdown: string, opts: { prefix?: string } = {}): Op[] {
  const top = (doc.content?.content?.content ?? []).map((node) => node.attrs?.block_id).filter((id): id is string => typeof id === 'string')
  if (top.length === 0) return textAppend(doc, markdown, opts)
  const [replace, ...insert] = textReplaceBlock(doc, top[0], markdown, undefined, opts)
  return [replace, ...textDeleteBlocks(doc, top.slice(1)), ...insert]
}

/** `richtext.delete_blocks`, each block expected at the hash and position it was read with. */
export function textDeleteBlocks(doc: AiwsRichTextRead, blockIds: string[], reads?: AiwsBlockRead[]): Op[] {
  if (blockIds.length === 0) return []
  return [{
    op: 'richtext.delete_blocks', entity_id: doc.entity_id,
    blocks: blockIds.map((b) => { const s = blockState(doc, b, reads); return { block_id: b, expect: { hash: s.hash, struct_rev: s.struct_rev } } }),
  }]
}

// ---- common properties

/** `entity.rename` (null gives the name back to the title rule), expected at the `meta_rev` the entity was read with. */
export function rename(entity: AiwsEntityRead, name: string | null): Op {
  const rev = entity.meta_rev ?? entity.version?.meta_rev
  if (typeof rev !== 'number') throw failure(`entity ${entity.entity_id}: pass it as doc.read answers it (meta_rev)`, 'INVALID_OPERATION')
  return { op: 'entity.rename', entity_id: entity.entity_id, name, expect: { rev } }
}

/** `tree.move` under `parentId`, between the order keys `after` and `before` of its new siblings (`after`: the last
 * child's key appends; neither: the parent has no children); expected at the `struct_rev` it was read with, if read. */
export function move(entity: AiwsEntityRead | string, parentId: string, after?: string | null, before?: string | null): Op {
  const rev = typeof entity === 'string' ? undefined : entity.struct_rev ?? entity.version?.struct_rev
  const placement = typeof entity === 'string' ? undefined : entity.placement
  return { op: 'tree.move', entity_id: idOf(entity), ...(placement?.viewport ? { placement } : {}), new_parent_id: parentId, order_key: orderKeyBetween(after ?? null, before ?? null), ...(typeof rev === 'number' ? { expect: { rev } } : {}) }
}

export function placeViewport(entity: AiwsEntityRead, viewport: AiwsViewport | null): Op {
  const rev = entity.struct_rev ?? entity.version?.struct_rev
  if (typeof rev !== 'number') throw failure('read the Block with its struct_rev and placement first', 'INVALID_OPERATION')
  const placement: Record<string, Json> = { ...entity.placement }
  if (viewport) placement.viewport = viewport
  else delete placement.viewport
  return { op: 'tree.place', entity_id: entity.entity_id, expect: { rev }, placement: Object.keys(placement).length ? placement : null }
}

/** `entity.set_props` of a Block or a container: properties of `config`, `bindings` or `on` (null removes one), each
 * expected at the rev of its cell in `read` (or in `entity`, when it is a read): `content.key_revs["p:<key>.<name>"]`.
 * Without a read the properties merge (no `expect`). */
export function setProps(entity: AiwsEntityRead | string, key: 'config' | 'bindings' | 'on', props: Record<string, unknown>, read?: AiwsEntityRead): Op {
  const revs = (read ?? (typeof entity === 'string' ? undefined : entity))?.content?.key_revs
  return {
    op: 'entity.set_props', entity_id: idOf(entity), key, props: props as Json,
    ...(revs ? { expect: Object.fromEntries(Object.keys(props).map((n) => [n, revs[`p:${key}.${n}`] ?? 0])) } : {}),
  }
}

// ---- new folders, canvases and Blocks (what the Desktop's “new” and insertion commit; core plan.rs `entity_create`)

/** Where a new entity goes among its siblings: between the order keys `after` (the last child's key appends; neither:
 * the parent has no children) and `before`. */
export interface AiwsOrder { after?: string | null; before?: string | null }

/** `entity.create` of a folder under `parentId`: a data folder, or a canvas folder under `surfaces`. */
export function folderCreate(parentId: string, title: string, opts: AiwsOrder & { id?: string } = {}): Op {
  return { op: 'entity.create', entity_id: opts.id ?? newRecordId('f'), type_id: 'buckyos.container', parent_id: parentId, order_key: orderKeyBetween(opts.after ?? null, opts.before ?? null), payload: { kind: 'folder', title } }
}

/** An empty canvas (Surface) under `parentId` (`surfaces` or a canvas folder) and its content folder `<id>-content`
 * under `canvas-content`, after `contentAfter` (the last order key there). */
export function canvasCreate(parentId: string, title: string, opts: AiwsOrder & { id?: string; layout?: 'flow' | 'free'; contentAfter?: string | null } = {}): Op[] {
  const id = opts.id ?? newRecordId('sf')
  const folderId = `${id}-content`
  return [
    { op: 'entity.create', entity_id: folderId, type_id: 'buckyos.container', parent_id: 'canvas-content', order_key: orderKeyBetween(opts.contentAfter ?? null, null), payload: { kind: 'folder', title, system: 'surface_content', surface_id: id } },
    { op: 'entity.create', entity_id: id, type_id: 'buckyos.container', parent_id: parentId, order_key: orderKeyBetween(opts.after ?? null, opts.before ?? null), payload: { kind: 'surface', layout: { mode: opts.layout ?? 'flow' }, title, content_folder_id: folderId } },
  ]
}

/** What a new Block shows: rich text from Markdown (`markdownToBlocks`), or an asset staged by `asset.import_object`. */
export type AiwsBlockData =
  | { markdown: string }
  | { asset: { object_id: string; image?: { width: number; height: number }; file_name?: string } }

export interface AiwsBlockOptions extends AiwsOrder {
  /** The Cell's id (default: a new one); its data is `<id>-d`. */
  id?: string
  /** The Cell's title, and its data's name (as the Desktop names the data of a new Block): what a comment on it, its
   * context window and a comment left after it was deleted call it. */
  title?: string
  /** Names already used in the content folder: the data's name moves aside from them (`-2`, …). */
  takenNames?: ReadonlySet<string>
  /** Its box on a free canvas; a flow page orders its Blocks and needs none. */
  placement?: { x: number; y: number; w: number; h: number }
  /** The last order key in the content folder. */
  dataAfter?: string | null
}

/** A name made from a title as the service makes one (core `naming.rs` `slug`: no control characters, `/` → `-`, no
 * leading `~`, at most 64 characters), moved aside (`-2`, …) from `taken`; `undefined` when nothing is left. */
function nameFromTitle(title: string, taken: ReadonlySet<string> = new Set()): string | undefined {
  // eslint-disable-next-line no-control-regex -- control characters are what a name may not hold
  const cut = [...title.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').replace(/\//g, '-').replace(/^[\s~]+/, '').trim()].slice(0, 64).join('').trim()
  if (cut === '' || cut === '.' || cut === '..') return undefined
  let name = cut
  for (let n = 2; taken.has(name); n += 1) name = `${cut}-${n}`
  return name
}

/** A Block under `parentId` (a canvas, or a group on one) showing new data created with it in the canvas's content
 * folder, so the Block owns it: a `buckyos.richtext` and a `richtext` Cell, or a `buckyos.asset-ref` and an `asset`
 * Cell. A title names the data too. */
export function blockCreate(parentId: string, contentFolderId: string, data: AiwsBlockData, opts: AiwsBlockOptions = {}): Op[] {
  const id = opts.id ?? newRecordId('c')
  const dataId = `${id}-d`
  const [typeId, view, payload]: [string, string, Record<string, Json>] = 'markdown' in data
    ? ['buckyos.richtext', 'richtext', { content: { type: 'doc', content: markdownToBlocks(data.markdown) as unknown as Json } }]
    : ['buckyos.asset-ref', 'asset', { ...data.asset } as Record<string, Json>]
  const name = opts.title ? nameFromTitle(opts.title, opts.takenNames) : undefined
  return [
    { op: 'entity.create', entity_id: dataId, type_id: typeId, parent_id: contentFolderId, order_key: orderKeyBetween(opts.dataAfter ?? null, null), ...(name ? { name } : {}), payload },
    {
      op: 'entity.create', entity_id: id, type_id: 'buckyos.cell', parent_id: parentId, order_key: orderKeyBetween(opts.after ?? null, opts.before ?? null),
      ...(opts.placement ? { placement: opts.placement } : {}), payload: { view: { type: view }, source_ref: { entity_id: dataId }, ...(opts.title ? { title: opts.title } : {}) },
    },
  ]
}

// ---- commit

/** One kRPC call whose business failure (`ok: false`) throws an `AiwsFailure`: an `AiWorkspaceClient`, or a CLI's call. */
export interface AiwsWriteTransport {
  call<T = Record<string, unknown>>(method: string, params: Record<string, unknown>): Promise<T>
}

export interface AiwsCommitOpsOptions {
  message?: string
  /** The Workspace epoch (default: `ws.get_info`). */
  epoch?: string
  idempotencyKey?: string
  /** Sends of the same request while its result stays unknown (default 3). */
  attempts?: number
  retryDelayMs?: number
  partBytes?: number
  /** Whether a failed send left the result unknown (default: any error but an `AiwsFailure`, the service's answer). */
  isUnknown?: (error: unknown) => boolean
}

export interface AiwsCommitAccepted { status: 'accepted'; commit_id: string; seq: number; [key: string]: unknown }

function settle(result: CommitResult & { retryable?: boolean }): AiwsCommitAccepted {
  if (result?.status === 'accepted') return result as unknown as AiwsCommitAccepted
  if (result?.status === 'conflict') {
    throw new AiwsFailure({ code: result.code ?? 'REVISION_CONFLICT', retryable: true, detail: 'changed meanwhile: read it again', data: { conflicts: result.conflicts ?? [] } })
  }
  const first = result?.errors?.[0] ?? result?.error
  throw new AiwsFailure({
    code: result?.code ?? first?.code ?? 'REJECTED', sub_code: result?.sub_code ?? first?.sub_code, retryable: result?.retryable === true,
    detail: first?.detail ?? result?.detail ?? `commit ${result?.status ?? 'failed'}`, data: { errors: result?.errors ?? [] },
  })
}

/** Commit `ops` as one Commit: the accepted result, or an `AiwsFailure` — a conflict carries the conflicting cells
 * (`data.conflicts`, as the service answers them), a refusal its errors. A send whose result is unknown (a transport
 * failure or timeout) is looked up with `doc.get_submission` and, if not accepted, sent again with the same
 * idempotency key; a Commit too large for one request goes in parts (`commitWithParts`). */
export async function commitOps(client: AiwsWriteTransport, workspace_id: string, ops: Op[], opts: AiwsCommitOpsOptions = {}): Promise<AiwsCommitAccepted> {
  if (ops.length === 0) throw failure('nothing to commit', 'INVALID_OPERATION')
  const over = commitOverLimit(ops)
  if (over) throw failure(`a Commit holds at most ${over.max} ${over.limit} (this one: ${over.value})`, 'LIMIT_EXCEEDED')
  const epoch = opts.epoch ?? (await client.call<{ epoch: string }>('ws.get_info', { workspace_id })).epoch
  const idempotency_key = opts.idempotencyKey ?? `aiws-${newRecordId('k')}`
  const request = { protocol_version: AIWS_PROTOCOL_VERSION, workspace_id, epoch, idempotency_key, ...(opts.message ? { message: opts.message } : {}), operations: ops }
  const call: AiwsCall = (method, params) => client.call(method, params)
  const unknown = opts.isUnknown ?? ((error: unknown) => !(error instanceof AiwsFailure))
  const attempts = Math.max(1, opts.attempts ?? 3)
  for (let attempt = 1; ; attempt++) {
    try {
      return settle(await commitWithParts(call, request, opts.partBytes ? { partBytes: opts.partBytes } : {}))
    } catch (error) {
      if (!unknown(error) || attempt >= attempts) throw error
    }
    await new Promise((resolve) => setTimeout(resolve, (opts.retryDelayMs ?? 500) * attempt))
    const found = await client.call<{ status?: string; result?: CommitResult }>('doc.get_submission', { workspace_id, epoch, idempotency_key }).catch(() => null)
    if (found?.status === 'accepted') return settle(found.result ?? { status: 'accepted' })
  }
}

// ---- Markdown → rich text blocks

export interface RichTextMark { type: string; attrs?: Record<string, Json> }
export interface RichTextNode {
  type: string
  attrs?: Record<string, Json>
  content?: RichTextNode[]
  text?: string
  marks?: RichTextMark[]
}

const FENCE_OPEN = /^( {0,3})(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const QUOTE = /^ {0,3}> ?(.*)$/
const BULLET = /^( {0,3})([-*+])([ \t]+|$)(.*)$/
const ORDERED = /^( {0,3})(\d{1,9})([.)])([ \t]+|$)(.*)$/
const TABLE_DELIM = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/
const ESCAPABLE = /[!-/:-@[-`{-~]/
const ALLOWED_HREF = /^(https?:|mailto:|#)/
const ENTITY_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/

interface ListMarker { ordered: boolean; start: number; indent: number; text: string }

function listMarker(line: string): ListMarker | null {
  if (HR.test(line)) return null
  const b = BULLET.exec(line)
  if (b) return { ordered: false, start: 1, indent: b[1].length + 1 + (b[4] ? Math.min(Math.max(b[3].length, 1), 4) : 1), text: b[4] }
  const o = ORDERED.exec(line)
  if (o) return { ordered: true, start: Number(o[2]), indent: o[1].length + o[2].length + 1 + (o[5] ? Math.min(Math.max(o[4].length, 1), 4) : 1), text: o[5] }
  return null
}

/** Whether `line` starts a block that ends a paragraph (a list only when it starts with content, an ordered one at 1). */
function interrupts(line: string): boolean {
  if (FENCE_OPEN.test(line) || ATX.test(line) || HR.test(line) || QUOTE.test(line)) return true
  const m = listMarker(line)
  return !!m && m.text.trim() !== '' && (!m.ordered || m.start === 1)
}

const indentOf = (line: string) => /^ */.exec(line)![0].length

function tableCells(line: string): string[] {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
  const cells: string[] = []
  let cur = ''
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') { cur += '|'; i++ } else if (s[i] === '|') { cells.push(cur.trim()); cur = '' } else cur += s[i]
  }
  cells.push(cur.trim())
  return cells
}

function textNode(text: string, marks: RichTextMark[]): RichTextNode {
  return marks.length ? { type: 'text', text, marks } : { type: 'text', text }
}

function webAddresses(text: string): { start: number; end: number }[] {
  const found: { start: number; end: number }[] = []
  const count = (s: string, c: string) => s.split(c).length - 1
  for (const match of text.matchAll(/https?:\/\/[^\s\p{Cc}<>"`\u2000-\u206f\u3000-\u303f\uff00-\uffff]*/gu)) {
    const start = match.index ?? 0
    if (/[A-Za-z0-9]$/.test(text.slice(0, start))) continue
    let url = match[0]
    for (;;) {
      const last = url[url.length - 1]
      if (".,;:!?'*_~".includes(last) || (last === ')' && count(url, '(') < count(url, ')')) || (last === ']' && count(url, '[') < count(url, ']'))) url = url.slice(0, -1)
      else break
    }
    if (url.length > (url.startsWith('https') ? 8 : 7)) found.push({ start, end: start + url.length })
  }
  return found
}

/** The index of the next run of exactly `run` backticks at or after `from`, -1 when none. */
function closingRun(src: string, from: number, run: string): number {
  for (let j = src.indexOf(run, from); j >= 0; j = src.indexOf(run, j + 1)) {
    if (src[j - 1] !== '`' && src[j + run.length] !== '`') return j
    while (src[j + 1] === '`') j++
  }
  return -1
}

/** `[label](dest "title")` at `i` (`src[i] === "["`): the label, the destination, the title and where it ends. */
function linkAt(src: string, i: number): { label: string; href: string; title: string; end: number } | null {
  let depth = 0
  let j = i
  for (; j < src.length; j++) {
    if (src[j] === '\\') { j++; continue }
    if (src[j] === '[') depth++
    else if (src[j] === ']' && --depth === 0) break
  }
  if (j >= src.length || src[j + 1] !== '(') return null
  const m = /^\(\s*(?:<([^<>\n]*)>|((?:[^\s()]|\([^\s()]*\))*))(?:\s+(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'))?\s*\)/.exec(src.slice(j + 1))
  if (!m) return null
  return { label: src.slice(i + 1, j), href: m[1] ?? m[2] ?? '', title: (m[3] ?? m[4] ?? '').replace(/\\([!-/:-@[-`{-~])/g, '$1'), end: j + 1 + m[0].length }
}

const plainText = (label: string): string => {
  const nodes: RichTextNode[] = []
  inline(label, [], nodes)
  return nodes.map((n) => n.text ?? '').join('')
}

/** `![alt](image:<asset id> "caption"){width=60%}` and `![name](embed:<cell id>)` at `i`: a picture of the Workspace, an
 * embedded Block. They stand between paragraphs; `MarkdownBlocks` takes them out of the text. */
function blockAt(src: string, i: number): { node: RichTextNode; end: number } | null {
  const link = linkAt(src, i + 1)
  const address = link && /^(image|embed):(.+)$/.exec(link.href)
  if (!link || !address || !ENTITY_ID.test(address[2])) return null
  const ref = { entity_id: address[2] }
  if (address[1] === 'embed') return { node: { type: 'object_embed', attrs: { ref, label: plainText(link.label) } }, end: link.end }
  const attrs: Record<string, Json> = { ref, alt: plainText(link.label), caption: link.title }
  const width = /^\{width=(\d+)%\}/.exec(src.slice(link.end))
  if (!width || Number(width[1]) < 5 || Number(width[1]) > 100) return { node: { type: 'image', attrs }, end: link.end }
  return { node: { type: 'image', attrs: { ...attrs, width: Number(width[1]) } }, end: link.end + width[0].length }
}

const isBlockNode = (node: RichTextNode) => node.type === 'image' || node.type === 'object_embed'

/** The colours of a mark, as in the core's converter (aiworkspace core/src/markdown.rs): their names with the value each
 * is shown in on a light page, and which of them a hue (degrees, below the bound) is read as; past the last bound it is
 * red again. Below `gray` saturation it is gray. */
interface Palette { colors: [string, number][]; hues: [number, string][]; gray: number }
const INK: Palette = {
  colors: [['red', 0xd1242f], ['orange', 0xd4600f], ['ochre', 0x9a6700], ['green', 0x1a7f37], ['blue', 0x0969da], ['purple', 0x8250df], ['gray', 0x6e7781]],
  hues: [[15, 'red'], [45, 'orange'], [70, 'ochre'], [170, 'green'], [250, 'blue'], [345, 'purple']],
  gray: 0.15,
}
const FILL: Palette = {
  colors: [['yellow', 0xfff2cc], ['orange', 0xffe2c6], ['red', 0xffd9d9], ['purple', 0xf3dcff], ['blue', 0xdbe8ff], ['teal', 0xd5f2ee], ['green', 0xdcf3d6], ['gray', 0xececec]],
  hues: [[15, 'red'], [40, 'orange'], [70, 'yellow'], [150, 'green'], [190, 'teal'], [250, 'blue'], [345, 'purple']],
  gray: 0.08,
}
const CSS_COLORS: [string, number][] = [
  ['black', 0x000000], ['white', 0xffffff], ['gray', 0x808080], ['grey', 0x808080], ['silver', 0xc0c0c0], ['red', 0xff0000], ['maroon', 0x800000],
  ['orange', 0xffa500], ['brown', 0xa52a2a], ['gold', 0xffd700], ['yellow', 0xffff00], ['ochre', 0x9a6700], ['olive', 0x808000], ['lime', 0x00ff00],
  ['green', 0x008000], ['teal', 0x008080], ['cyan', 0x00ffff], ['aqua', 0x00ffff], ['blue', 0x0000ff], ['navy', 0x000080], ['indigo', 0x4b0082],
  ['purple', 0x800080], ['violet', 0xee82ee], ['magenta', 0xff00ff], ['fuchsia', 0xff00ff], ['pink', 0xffc0cb],
]

/** A CSS colour (`#rgb`, `#rrggbb`, `rgb(r, g, b)`, a name) as 0xRRGGBB. */
function cssColor(value: string): number | null {
  if (value.startsWith('#')) {
    const hex = value.slice(1)
    if (!/^[0-9a-f]+$/.test(hex)) return null
    if (hex.length === 3 || hex.length === 4) return parseInt([...hex.slice(0, 3)].map((d) => d + d).join(''), 16)
    return hex.length === 6 || hex.length === 8 ? parseInt(hex.slice(0, 6), 16) : null
  }
  const rgb = /^rgba?\((.*)\)$/.exec(value)
  if (rgb) {
    const parts = rgb[1].split(/[\s,/]+/).filter(Boolean).slice(0, 3)
    if (parts.length !== 3 || !parts.every((part) => /^\d+(\.\d+)?$/.test(part))) return null
    return parts.reduce((all, part) => all * 256 + Math.round(Math.min(255, Number(part))), 0)
  }
  return CSS_COLORS.find(([name]) => name === value)?.[1] ?? null
}

/** The colour of `palette` a CSS colour stands for: its own name or value, otherwise the closest by hue. */
function paletteColor(palette: Palette, raw: string): string | null {
  const value = raw.trim().toLowerCase()
  if (palette.colors.some(([name]) => name === value)) return value
  const rgb = cssColor(value)
  if (rgb === null) return null
  const own = palette.colors.find(([, shown]) => shown === rgb)
  if (own) return own[0]
  const [r, g, b] = [rgb >> 16, (rgb >> 8) & 0xff, rgb & 0xff].map((n) => n / 255)
  const max = Math.max(r, g, b)
  const d = max - Math.min(r, g, b)
  if (max < 0.15 || d / max < palette.gray) return 'gray'
  const hue = 60 * (max === r ? ((((g - b) / d) % 6) + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4)
  return palette.hues.find(([below]) => hue < below)?.[1] ?? 'red'
}

/** The value of one of `properties` in a tag's `style="…"`. */
function styleValue(attrs: string, properties: string[]): string | null {
  const style = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs)
  for (const declaration of (style?.[1] ?? style?.[2] ?? '').split(';')) {
    const at = declaration.indexOf(':')
    if (at > 0 && properties.includes(declaration.slice(0, at).trim().toLowerCase())) return declaration.slice(at + 1)
  }
  return null
}

/** `<u>`, `<mark>` or `<span style="color:…">` at `at`: the mark it gives, what it holds and where its closing tag ends
 * (the end of the text when it has none). A `<span>` that gives no colour is not one. */
function htmlAt(src: string, at: number): { mark: RichTextMark; inner: string; end: number } | null {
  const open = /^<(u|mark|span)(\s[^<>]*)?>/i.exec(src.slice(at))
  const attrs = open?.[2] ?? ''
  if (!open || attrs.trimEnd().endsWith('/')) return null
  const name = open[1].toLowerCase()
  const color = name === 'u' ? null : name === 'mark' ? paletteColor(FILL, styleValue(attrs, ['background', 'background-color']) ?? '') ?? 'yellow' : paletteColor(INK, styleValue(attrs, ['color']) ?? '')
  if (name === 'span' && !color) return null
  const mark: RichTextMark = color ? { type: name === 'mark' ? 'highlight' : 'text_color', attrs: { color } } : { type: 'underline' }
  const start = at + open[0].length
  const tags = new RegExp(`<(/?)${name}(\\s[^<>]*)?>`, 'gi')
  tags.lastIndex = start
  let depth = 1
  for (let tag = tags.exec(src); tag; tag = tags.exec(src)) {
    if (src[tag.index - 1] === '\\' || (tag[2] ?? '').trimEnd().endsWith('/')) continue
    if (!tag[1]) depth++
    else if (--depth === 0) return { mark, inner: src.slice(start, tag.index), end: tag.index + tag[0].length }
  }
  return { mark, inner: src.slice(start), end: src.length }
}

/** Inline Markdown into text nodes (and hard breaks, object links): code spans, `**` / `__` strong, `*` / `_`
 * emphasis, `~~` strike, links (http, https, mailto, `#`; `entity:<id>` an object link; other destinations keep their
 * text only), autolinks and bare `http(s)://` addresses, backslash escapes; a `\n` is a hard break. Of HTML only
 * `<u>`, `<mark>` and `<span style="color:…">` (underline, highlight, text colour). */
function inline(src: string, marks: RichTextMark[], out: RichTextNode[]): void {
  let buf = ''
  const flush = () => {
    if (!buf) return
    let at = 0
    if (!marks.some((m) => m.type === 'link')) {
      for (const { start, end } of webAddresses(buf)) {
        if (start > at) out.push(textNode(buf.slice(at, start), marks))
        out.push(textNode(buf.slice(start, end), [...marks, { type: 'link', attrs: { href: buf.slice(start, end) } }]))
        at = end
      }
    }
    if (at < buf.length) out.push(textNode(buf.slice(at), marks))
    buf = ''
  }
  const alnum = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c)
  for (let i = 0; i < src.length;) {
    const c = src[i]
    if (c === '\\' && i + 1 < src.length && ESCAPABLE.test(src[i + 1])) { buf += src[i + 1]; i += 2; continue }
    if (c === '\n') { flush(); out.push({ type: 'hard_break' }); i++; continue }
    if (c === '`') {
      const run = /^`+/.exec(src.slice(i))![0]
      const close = closingRun(src, i + run.length, run)
      if (close < 0) { buf += run; i += run.length; continue }
      let code = src.slice(i + run.length, close).replace(/\n/g, ' ')
      if (code.length > 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim()) code = code.slice(1, -1)
      flush()
      if (code) out.push(textNode(code, [{ type: 'code' }]))
      i = close + run.length
      continue
    }
    if (c === '!' && src[i + 1] === '[') {
      const block = blockAt(src, i)
      if (block) { flush(); out.push(block.node); i = block.end; continue }
    }
    if (c === '[' || (c === '!' && src[i + 1] === '[')) {
      const link = linkAt(src, c === '!' ? i + 1 : i)
      if (link) {
        flush()
        const entity = /^entity:(.+)$/.exec(link.href)
        if (entity && ENTITY_ID.test(entity[1])) {
          out.push({ type: 'object_link', attrs: { ref: { entity_id: entity[1] }, label: plainText(link.label) } })
        } else {
          const href = ALLOWED_HREF.test(link.href) && !/[\u0000-\u001f\u007f]/.test(link.href) ? link.href : null
          inline(link.label, href ? [...marks.filter((m) => m.type !== 'link'), { type: 'link', attrs: { href } }] : marks, out)
        }
        i = link.end
        continue
      }
    }
    if (c === '<') {
      const auto = /^<((?:https?|mailto):[^\s<>]+)>/.exec(src.slice(i))
      if (auto) { flush(); out.push(textNode(auto[1], [...marks.filter((m) => m.type !== 'link'), { type: 'link', attrs: { href: auto[1] } }])); i += auto[0].length; continue }
      const html = htmlAt(src, i)
      if (html) { flush(); inline(html.inner, [...marks.filter((m) => m.type !== html.mark.type), html.mark], out); i = html.end; continue }
    }
    if (c === '*' || c === '_' || c === '~') {
      const double = src[i + 1] === c
      const delim = double ? c + c : c
      const opens = (c !== '~' || double) && src[i + delim.length] !== undefined && !/\s/.test(src[i + delim.length]) && !(c === '_' && alnum(src[i - 1]))
      if (opens) {
        let close = -1
        for (let j = i + delim.length + 1; j < src.length; j++) {
          if (src[j] === '\\') { j++; continue }
          if (src[j] !== c) continue
          let run = 1
          while (src[j + run] === c) run++
          // a run closes after a non-space (`_` not inside a word); `***` closes a strong on its last two, an
          // emphasis on its last one; a run of two inside an emphasis is a nested strong
          if (!/\s/.test(src[j - 1]) && !(c === '_' && alnum(src[j + run]))) {
            if (double && run >= 2) { close = j + run - 2; break }
            if (!double && run !== 2) { close = j + run - 1; break }
          }
          j += run - 1
        }
        if (close > 0) {
          flush()
          const type = c === '~' ? 'strike' : double ? 'strong' : 'em'
          inline(src.slice(i + delim.length, close), marks.some((m) => m.type === type) ? marks : [...marks, { type }], out)
          i = close + delim.length
          continue
        }
      }
      buf += delim
      i += delim.length
      continue
    }
    buf += c
    i++
  }
  flush()
}

function inlineNodes(text: string): RichTextNode[] {
  const out: RichTextNode[] = []
  inline(text, [], out)
  // adjacent text with the same marks is one node
  const merged: RichTextNode[] = []
  for (const n of out) {
    const last = merged[merged.length - 1]
    if (last && n.type === 'text' && last.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(n.marks ?? [])) last.text += n.text ?? ''
    else merged.push(n)
  }
  return merged
}

/** Paragraph lines as inline text: a line ending in two spaces or `\` breaks hard, others softly (a space). */
function paragraphText(lines: string[]): string {
  return lines.map((l, k) => {
    const t = l.replace(/^[ \t]+/, '')
    if (k === lines.length - 1) return t.trimEnd()
    if (/( {2,}|\\)$/.test(t)) return `${t.replace(/( {2,}|\\)$/, '')}\n`
    return `${t.trimEnd()} `
  }).join('')
}

/** Where a block cannot stand (a heading, a list, a quote, a table cell), a picture or an embedded Block is a link to it. */
const inText = (content: RichTextNode[]): RichTextNode[] => content.map((n) =>
  (isBlockNode(n) ? { type: 'object_link', attrs: { ref: n.attrs!.ref, label: n.attrs!.alt || n.attrs!.caption || n.attrs!.label || '' } } : n))

class MarkdownBlocks {
  private n = 0
  constructor(private readonly prefix: string) {}

  private id(): string {
    return `${this.prefix}-${++this.n}`
  }

  private textblock(type: string, text: string, attrs: Record<string, Json> = {}): RichTextNode {
    const node: RichTextNode = { type, attrs: { block_id: this.id(), ...attrs } }
    const content = inText(inlineNodes(text))
    if (content.length) node.content = content
    return node
  }

  /** A paragraph; pictures and embedded Blocks in it part it and stand between the parts. */
  private paragraph(text: string): RichTextNode[] {
    const content = inlineNodes(text)
    if (!content.some(isBlockNode)) return [this.textblock('paragraph', text)]
    const out: RichTextNode[] = []
    let part: RichTextNode[] = []
    const blank = (n: RichTextNode | undefined) => n !== undefined && (n.type === 'hard_break' || (n.type === 'text' && !n.text!.trim()))
    const close = () => {
      while (blank(part[0])) part.shift()
      while (blank(part[part.length - 1])) part.pop()
      if (part[0]?.type === 'text') part[0] = { ...part[0], text: part[0].text!.trimStart() }
      const last = part[part.length - 1]
      if (last?.type === 'text') part[part.length - 1] = { ...last, text: last.text!.trimEnd() }
      if (part.length) out.push({ type: 'paragraph', attrs: { block_id: this.id() }, content: part })
      part = []
    }
    for (const n of content) {
      if (!isBlockNode(n)) { part.push(n); continue }
      close()
      const { label: _label, ...attrs } = n.attrs!
      out.push({ type: n.type, attrs: { block_id: this.id(), ...attrs } })
    }
    close()
    return out
  }

  empty(): RichTextNode {
    return { type: 'paragraph', attrs: { block_id: this.id() } }
  }

  /** `nested`: inside a list item or a quote. */
  blocks(lines: string[], nested = false): RichTextNode[] {
    const out: RichTextNode[] = []
    let i = 0
    while (i < lines.length) {
      const line = lines[i]
      if (!line.trim()) { i++; continue }
      let m: RegExpExecArray | null
      if ((m = FENCE_OPEN.exec(line))) {
        const [, indent, fence, lang] = m
        const body: string[] = []
        i++
        while (i < lines.length) {
          const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines[i])
          if (close && close[1][0] === fence[0] && close[1].length >= fence.length) { i++; break }
          body.push(lines[i].slice(Math.min(indent.length, indentOf(lines[i]))))
          i++
        }
        const node: RichTextNode = { type: 'code_block', attrs: { block_id: this.id(), ...(lang ? { language: lang.slice(0, 32) } : {}) } }
        const text = body.join('\n')
        if (text) node.content = [{ type: 'text', text }]
        out.push(node)
      } else if ((m = ATX.exec(line))) {
        const level = Math.min(m[1].length, 3)
        out.push(this.textblock('heading', m[2] ?? '', level === 1 ? {} : { level }))
        i++
      } else if (HR.test(line)) {
        out.push({ type: 'horizontal_rule', attrs: { block_id: this.id() } })
        i++
      } else if (QUOTE.test(line)) {
        const id = this.id()
        const inner: string[] = []
        while (i < lines.length) {
          const q = QUOTE.exec(lines[i])
          if (q) inner.push(q[1])
          else if (lines[i].trim() && inner.length && inner[inner.length - 1].trim() && !interrupts(lines[i])) inner.push(lines[i])
          else break
          i++
        }
        const content = this.blocks(inner, true).flatMap((b) => (b.type === 'blockquote' ? b.content ?? [] : [b]))
          .filter((b) => ['paragraph', 'heading', 'bullet_list', 'ordered_list', 'code_block'].includes(b.type))
        out.push({ type: 'blockquote', attrs: { block_id: id }, content: content.length ? content : [this.empty()] })
      } else if (listMarker(line)) {
        i = this.list(lines, i, out)
      } else if (line.includes('|') && i + 1 < lines.length && lines[i + 1].includes('-') && TABLE_DELIM.test(lines[i + 1]) && tableCells(line).length === tableCells(lines[i + 1]).length) {
        const header = tableCells(line)
        const id = this.id()
        const row = (cells: string[], head: boolean): RichTextNode => ({
          type: 'table_row',
          content: header.map((_, k) => {
            const cell: RichTextNode = { type: 'table_cell', ...(head ? { attrs: { header: 1 } } : {}) }
            const content = inText(inlineNodes(cells[k] ?? ''))
            if (content.length) cell.content = content
            return cell
          }),
        })
        const rows = [row(header, true)]
        i += 2
        while (i < lines.length && lines[i].trim() && !interrupts(lines[i])) rows.push(row(tableCells(lines[i++]), false))
        out.push({ type: 'table', attrs: { block_id: id }, content: rows })
      } else {
        const para = [line]
        i++
        let level = 0
        while (i < lines.length && lines[i].trim()) {
          const setext = SETEXT.exec(lines[i])
          if (setext) { level = setext[1][0] === '=' ? 1 : 2; i++; break }
          if (interrupts(lines[i])) break
          para.push(lines[i++])
        }
        if (level) out.push(this.textblock('heading', paragraphText(para).replace(/\n/g, ' '), level === 1 ? {} : { level }))
        else if (nested) out.push(this.textblock('paragraph', paragraphText(para)))
        else out.push(...this.paragraph(paragraphText(para)))
      }
    }
    return out
  }

  /** A list from `lines[i]`: its items while the marker kind stays; returns the index after it. */
  private list(lines: string[], i: number, out: RichTextNode[]): number {
    const first = listMarker(lines[i])!
    const list: RichTextNode = { type: first.ordered ? 'ordered_list' : 'bullet_list', attrs: { block_id: this.id(), ...(first.ordered && first.start !== 1 ? { start: Math.max(1, first.start) } : {}) }, content: [] }
    while (i < lines.length) {
      const mk = listMarker(lines[i])
      if (!mk || mk.ordered !== first.ordered) break
      const item = [mk.text]
      i++
      while (i < lines.length) {
        const l = lines[i]
        if (!l.trim()) item.push('')
        else if (indentOf(l) >= mk.indent) item.push(l.slice(mk.indent))
        else if (item[item.length - 1].trim() && !interrupts(l) && !listMarker(l)) item.push(l.trim())
        else break
        i++
      }
      while (item.length && !item[item.length - 1].trim()) item.pop()
      list.content!.push(this.item(item))
    }
    out.push(list)
    return i
  }

  /** A list item holds one paragraph, then paragraphs and lists only (as the core's converter makes it). */
  private item(lines: string[]): RichTextNode {
    const id = this.id()
    const task = /^\[([ xX])\][ \t]+/.exec(lines[0] ?? '')
    if (task) lines = [`${task[1] === ' ' ? '☐' : '☑'} ${lines[0].slice(task[0].length)}`, ...lines.slice(1)]
    const content: RichTextNode[] = []
    for (const b of this.blocks(lines, true)) {
      if (b.type === 'paragraph' || b.type === 'bullet_list' || b.type === 'ordered_list') content.push(b)
      else if (b.type === 'heading' || b.type === 'code_block') content.push({ type: 'paragraph', attrs: { block_id: b.attrs!.block_id }, ...(b.content ? { content: b.content } : {}) })
      else if (b.type === 'blockquote') content.push(...(b.content ?? []).filter((c) => c.type === 'paragraph'))
    }
    if (content[0]?.type !== 'paragraph') content.unshift(this.empty())
    return { type: 'list_item', attrs: { block_id: id }, content }
  }
}

/**
 * Markdown → top-level blocks of `buckyos.richtext.basic.v1` (block ids `<prefix>-<n>`; the default prefix is random,
 * so the ids are new in any document). A subset of the core's converter (aiworkspace core/src/markdown.rs, CommonMark +
 * GFM): ATX and setext headings (levels past 3 are 3), paragraphs with soft and hard breaks, bullet and ordered lists
 * (nested by indentation, task markers as ☐ / ☑), fenced code blocks with their language, block quotes, horizontal
 * rules, GFM pipe tables, and inline code, strong, emphasis, strike, links (http, https, mailto, `#`; `[label](entity:
 * <id>)` an object link; other destinations keep their text) and autolinks. A picture of the Workspace is
 * `![alt](image:<asset id> "caption"){width=60%}` (caption and width, a share of the text column, are optional), an
 * embedded Block `![name](embed:<cell id>)`: blocks of their own between the text before and after them; inside a list,
 * a quote, a heading or a table they become an object link. What Markdown has no syntax for is inline HTML, these tags
 * and no others: `<u>…</u>` (underline), `<mark>…</mark>` (highlight; another colour than yellow `<mark style=
 * "background:teal">`: yellow, orange, red, purple, blue, teal, green, gray) and `<span style="color:red">…</span>`
 * (text colour: red, orange, ochre, green, blue, purple, gray); a CSS colour that is not one of the names is read as the
 * closest of them. Not covered: indented code blocks (their text becomes a paragraph), reference-style links, other
 * HTML (kept as text), footnotes, pictures on the web (their text stays, linked), and CommonMark's finer delimiter and
 * laziness rules. The service validates the result as for any other block.
 */
export function markdownToBlocks(markdown: string, prefix?: string): RichTextNode[] {
  const b = new MarkdownBlocks(prefix ?? `m${Math.floor(Math.random() * 36 ** 8).toString(36).padStart(8, '0')}`)
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/^[ \t]+/, (ws) => ws.replace(/\t/g, '    ')))
  const blocks = b.blocks(lines)
  return blocks.length ? blocks : [b.empty()]
}
