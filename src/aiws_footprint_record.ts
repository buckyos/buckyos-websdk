import type { FieldDef, Json, ScheduleLocale, ScheduleTransport } from './aiws_schedule'
import { isTimeZone, zonedParts } from './aiws_rrule'
import { buildFootprint, footprintIdentityKey, footprintFromObjDataChecked, footprintObjectFromJsonChecked, type FootprintKind, type FootprintObject } from './record_objects'

export const FOOTPRINT_SCHEMA_ID = 'buckyos.footprint@1'
export type FootprintAttribution = 'self' | 'signed' | 'unverified'
export type FootprintLinks = { place?: Json; item?: Json }
export type FootprintOp = FootprintLinks & { source_id: string; object: FootprintObject } & (
  { op: 'table.put_footprint'; expect: string } | { op: 'table.import_footprint'; footprint_id: string; jwt?: string }
)

export function footprintFields(locale: ScheduleLocale = 'zh', links: { place?: string; item?: string } = {}): FieldDef[] {
  const names: Record<string, string> = {
    title: '标题', place_name: '地点', occurred_at: '发生时间', tz: '时区', actor: '本人', added_by: '提交人',
    kind: '动作', attribution: '来源', with_names: '同行人', stamp: '纪念章', note: '感受', attachments: '附件',
    footprint_id: '足迹版本', visit_id: '访问标识', place: '地点卡', item: '行程', arrive: '到达', leave: '离开',
    checkin: '来过', self: '本人', signed: '签名已核验', unverified: '来源未核验',
  }
  const label = (id: string) => locale === 'zh' ? names[id] : id.charAt(0).toUpperCase() + id.slice(1).replace(/_/g, ' ')
  const options = (ids: string[]) => ids.map(option_id => ({ option_id, label: label(option_id) }))
  const fields = ['title','place_name','occurred_at','kind','added_by','actor','attribution','tz','with_names','note','stamp','attachments','visit_id','footprint_id']
    .map((field_id): FieldDef => {
      const f: FieldDef = { field_id, name: label(field_id), type: 'text' }
      if (field_id === 'added_by') Object.assign(f, { submitter: true, once: false })
      if (field_id === 'occurred_at') f.type = 'datetime'
      if (field_id === 'attachments') f.type = 'json'
      if (field_id === 'kind' || field_id === 'attribution') {
        f.type = 'select'
        f.options = options(field_id === 'kind' ? ['arrive','leave','checkin'] : ['self','signed','unverified'])
      }
      if (!['tz','with_names','note','stamp','attachments'].includes(field_id)) f.required = true
      return f
    })
  for (const field_id of ['place', 'item'] as const) {
    const ref_table = links[field_id]
    if (ref_table) fields.push({ field_id, name: label(field_id), type: 'object_ref', ref_purpose: 'record', ref_table })
  }
  return fields
}

export function footprintRecordId(f: Pick<FootprintObject, 'actor' | 'visit_id' | 'kind'>): string {
  return footprintIdentityKey(f).slice('footprint:'.length)
}

export function footprintToRecord(object: FootprintObject, addedBy: string, attribution: FootprintAttribution = 'unverified') {
  const [f, id] = footprintObjectFromJsonChecked(object)
  const place_name = f.place.name ?? f.place.address!
  const values: Record<string, Json> = {
    footprint_id: id.toString(), added_by: addedBy, attribution, actor: f.actor, kind: f.kind, visit_id: f.visit_id,
    occurred_at: new Date(f.occurred_at_ms).toISOString(), place_name, title: f.title ?? place_name,
  }
  if (f.companions) values.with_names = f.companions.map(c => c.name).join('、')
  for (const k of ['note','tz','stamp','attachments'] as const) if (f[k] !== undefined) values[k] = f[k]!
  return { record_id: footprintRecordId(f), values }
}

function localLinks(links: FootprintLinks) {
  return { ...(links.place === undefined ? {} : { place: links.place }), ...(links.item === undefined ? {} : { item: links.item }) }
}

export function addFootprint(source_id: string, object: FootprintObject, options: FootprintLinks & { expect?: string } = {}): FootprintOp {
  const expect = options.expect ?? 'absent'
  if (expect !== 'absent' && !/^cyfoot:[a-f0-9]{64}$/.test(expect)) throw new Error('Invalid footprint version')
  return { op: 'table.put_footprint', source_id, object: footprintObjectFromJsonChecked(object)[0], expect, ...localLinks(options) }
}

export function importFootprint(source_id: string, object: FootprintObject, footprint_id: string, links: FootprintLinks & { jwt?: string } = {}): FootprintOp {
  const [checked, id] = footprintObjectFromJsonChecked(object)
  if (id.toString() !== footprint_id) throw new Error('Footprint ObjId mismatch')
  if (links.jwt !== undefined) footprintFromObjDataChecked(footprint_id, links.jwt)
  return { op: 'table.import_footprint', source_id, object: checked, footprint_id, ...localLinks(links), ...(links.jwt === undefined ? {} : {jwt: links.jwt}) }
}

export function redactFootprint(f: FootprintObject, keep: { companions?: boolean; geo?: boolean; note?: boolean } = {}): FootprintObject {
  return buildFootprint({ ...f, origin: undefined, place: { ...f.place, geo: keep.geo ? f.place.geo : undefined },
    companions: keep.companions ? f.companions : undefined, note: keep.note ? f.note : undefined, stamp: undefined, attachments: undefined })
}

export function footprintTimeChoices(local: string, tz: string): number[] {
  if (!isTimeZone(tz) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?$/.test(local)) return []
  const ms = Date.parse(local + 'Z')
  if (!Number.isFinite(ms) || !new Date(ms).toISOString().startsWith(local)) return []
  const wall = (t: number) => {
    const p = zonedParts(t, tz)
    return Date.UTC(p.y,p.m-1,p.d,p.h,p.mi,p.s) + ((t % 1000) + 1000) % 1000
  }
  const choices = [ms - 86400000, ms + 86400000].map(t => ms - (wall(t) - t)).filter(t => wall(t) === ms)
  return [...new Set(choices)].sort((a,b) => a - b)
}

type Row = { record_id: string; values: Record<string, Json> }
export function footprintDurations(rows: readonly Row[]): Map<string, number> {
  const known = new Map(rows.filter(r => r.values.attribution === 'self' || r.values.attribution === 'signed').map(r => [r.record_id, r.values]))
  const result = new Map<string, number>()
  for (const [id, v] of known) {
    const { actor, visit_id } = v
    if (v.kind !== 'leave' || typeof actor !== 'string' || typeof visit_id !== 'string') continue
    const key = (kind: FootprintKind) => footprintRecordId({actor,visit_id,kind})
    const a = known.get(key('arrive'))
    if (!a || id !== key('leave') || known.has(key('checkin')) || a.actor !== actor || a.visit_id !== visit_id || a.kind !== 'arrive' || a.place_name !== v.place_name) continue
    const delta = Date.parse(String(v.occurred_at)) - Date.parse(String(a.occurred_at))
    if (delta >= 0) result.set(id, delta)
  }
  return result
}

export function personalFootprints(actor: string, authorizedRows: readonly Row[]): Row[] {
  const current = new Map<string, Row>()
  for (const row of authorizedRows) {
    const v = row.values
    if (v.actor !== actor || (v.attribution !== 'self' && v.attribution !== 'signed') || typeof v.visit_id !== 'string') continue
    if (row.record_id === footprintRecordId({ actor, visit_id: v.visit_id, kind: v.kind as FootprintKind })) current.set(row.record_id, row)
  }
  return [...current.values()]
}

export async function readPersonalFootprints(client: ScheduleTransport, authorizedTables: readonly { workspace_id: string; source_id: string }[]): Promise<Row[]> {
  const rows: Row[] = []
  let actor: string | undefined
  for (const { workspace_id, source_id } of authorizedTables) {
    const info = await client.call<{ did?: string }>('ws.get_info', { workspace_id })
    if (!info.did || (actor && actor !== info.did)) throw new Error('A single authenticated DID is required')
    actor = info.did
    const source = await client.call<{ schema_id?: string }>('doc.read', { workspace_id, entity_id: source_id })
    if (source.schema_id !== FOOTPRINT_SCHEMA_ID) throw new Error('Expected a footprint table')
    let after = ''
    let limit = 500
    for (;;) {
      let page: { rows: [string, string | Row['values']][]; error?: { code: string; detail?: string } }
      try {
        page = await client.call<typeof page>('doc.query', {
          workspace_id, tables: { t: source_id }, max_rows: limit, params: [actor, after, limit],
          sql: `SELECT "_id", json_extract("_record", '$.values') FROM t
            WHERE json_extract("_record", '$.values.actor') = ? AND "_id" > ?
            AND json_extract("_record", '$.values.attribution') IN ('self', 'signed') ORDER BY "_id" LIMIT ?`,
        })
        if (page.error) throw Object.assign(new Error(page.error.detail ?? page.error.code), page.error)
      } catch (error) {
        if (limit <= 1 || (error as {code?: string})?.code !== 'LIMIT_EXCEEDED') throw error
        limit = Math.floor(limit / 2)
        continue
      }
      for (const [record_id, values] of page.rows) {
        if (record_id <= after) throw new Error('Invalid footprint cursor')
        after = record_id
        rows.push({ record_id, values: typeof values === 'string' ? JSON.parse(values) : values })
      }
      if (page.rows.length < limit) break
    }
  }
  return actor ? personalFootprints(actor, rows) : []
}
