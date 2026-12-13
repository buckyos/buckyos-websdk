import {
  calendarOccurrences, eventAddOps, eventDeleteOps, eventEditOps, eventIsRelative, eventMoveTimes, eventPostponeOps, findOccurrence, isClosedStatus, orderAt, orderKeyBetween, orderKeysBetween, isOrderKey,
  pendingEvents, peopleOf, recordRef, recordRefId, ScheduleClient, sortTodos, standardTableKind, standardTableOp, statusLook, todoAddOps, todoCompleteOps, todoDueDate, todoItem, todoMoveOps, todoOverdue,
  todoSkipOps, todoUpdateOps, todoUpgradeOps, type Op, type RowLike,
} from '../src/aiws_schedule'

const win = (from: string, to: string) => ({ fromMs: Date.parse(from), toMs: Date.parse(to) })

/** Apply the record operations to an in-memory table (enough to chain edits in tests). */
function apply(rows: RowLike[], ops: Op[]): RowLike[] {
  const out = rows.map((r) => ({ ...r, values: { ...r.values } }))
  for (const op of ops) {
    if (op.op === 'table.insert_records') for (const r of op.records as { record_id: string; values: RowLike['values'] }[]) out.push({ record_id: r.record_id, rev: 1, revs: {}, values: { ...r.values } })
    if (op.op === 'table.set_values') for (const v of op.values as { record_id: string; field_id: string; value: never }[]) out.find((r) => r.record_id === v.record_id)!.values[v.field_id] = v.value
    if (op.op === 'table.unset_values') for (const v of op.values as { record_id: string; field_id: string }[]) delete out.find((r) => r.record_id === v.record_id)!.values[v.field_id]
    if (op.op === 'table.delete_records') for (const d of op.records as { record_id: string }[]) out.splice(out.findIndex((r) => r.record_id === d.record_id), 1)
  }
  return out
}

describe('order keys', () => {
  it('agree with the core on the first keys and stay ordered', () => {
    expect(orderKeyBetween(null, null)).toBe('i')
    expect(orderKeyBetween('i', null)).toBe('i0000001')
    let lo = 'a', hi = 'b'
    for (let i = 0; i < 100; i++) {
      const m = orderKeyBetween(lo, hi)
      expect(lo < m && m < hi).toBe(true)
      expect(isOrderKey(m)).toBe(true)
      if (i % 2) lo = m; else hi = m
    }
    const keys = orderKeysBetween(null, null, 20)
    expect([...keys].sort()).toEqual(keys)
  })
  it('place an item at an index', () => {
    const items = [{ order: 'b' }, { order: 'd' }, { order: 'f' }]
    expect(orderAt(items, 0) < 'b').toBe(true)
    const mid = orderAt(items, 1)
    expect('b' < mid && mid < 'd').toBe(true)
    expect(orderAt(items, 3) > 'f').toBe(true)
  })
})

describe('to-do operations', () => {
  it('localizes standard table labels while preserving their identifiers', () => {
    const op = standardTableOp('todo', { entity_id: 'todo', parent_id: 'data', order_key: 'u', locale: 'ar' })
    expect(op.name).toBe('المهام')
    expect(op.payload).toMatchObject({
      fields: expect.arrayContaining([expect.objectContaining({ field_id: 'title', name: 'العنوان' })]),
    })
  })

  it('creates a standard table', () => {
    const op = standardTableOp('todo', { entity_id: 'todo', parent_id: 'data', order_key: 'u', locale: 'en' })
    expect(op.schema_id).toBe('buckyos.todo@1')
    expect(op.payload).toMatchObject({ fields: expect.arrayContaining([expect.objectContaining({ field_id: 'status', default: 'todo' })]) })
    const fields = (op.payload as { fields: { field_id: string; type: string }[] }).fields
    expect(fields.map((f) => `${f.field_id}:${f.type}`)).toEqual(['title:text', 'status:select', 'due:date', 'order:text', 'done_at:datetime', 'parent:object_ref', 'assignee:person', 'ext:json'])
    // a new to-do table has subtasks: `parent` points into the table itself and the table declares the tree
    expect(fields.find((f) => f.field_id === 'parent')).toMatchObject({ ref_purpose: 'record', ref_table: 'todo', nullable: true })
    expect(fields.find((f) => f.field_id === 'assignee')).toMatchObject({ multiple: true, nullable: true })
    expect(op.payload).toMatchObject({ tree: { parent_field: 'parent', order_field: 'order' } })
    expect((op.payload as Record<string, unknown>).base_date).toBeUndefined()
    const trip = standardTableOp('todo', { entity_id: 'prep', parent_id: 'data', order_key: 'u', base_date: { ref: { entity_id: 'trip', selector: { kind: 'table_cell', record_id: 'r1', field_id: 'start' } }, name: '出发日' } })
    expect(trip.payload).toMatchObject({ base_date: { name: '出发日' }, fields: expect.arrayContaining([expect.objectContaining({ field_id: 'parent', ref_table: 'prep' })]) })
    expect((standardTableOp('calendar', { entity_id: 'cal', parent_id: 'data', order_key: 'u', base_date: { date: '2027-03-24' } }).payload as Record<string, unknown>).tree).toBeUndefined()
  })
  it('gives an older to-do table subtasks and assignees', () => {
    const old = { fields: [{ field_id: 'title' }, { field_id: 'status' }, { field_id: 'order' }], payload: { title_field_id: 'title' }, key_revs: { title_field_id: 4 } }
    expect(todoUpgradeOps('t', old, { subtasks: true, assignee: true }, 'en')).toEqual([
      { op: 'table.add_field', source_id: 't', field: { field_id: 'parent', name: 'Parent', type: 'object_ref', ref_purpose: 'record', ref_table: 't', nullable: true } },
      { op: 'entity.set_keys', entity_id: 't', keys: [{ key: 'tree', value: { parent_field: 'parent', order_field: 'order' }, expect: { rev: 0 } }] },
      { op: 'table.add_field', source_id: 't', field: { field_id: 'assignee', name: 'Assignee', type: 'person', multiple: true, nullable: true } },
    ])
    // the field is there, the declaration is not; and nothing to do for a table that has both
    const half = { fields: [{ field_id: 'parent' }, { field_id: 'assignee' }], payload: {}, key_revs: { tree: 7 } }
    expect(todoUpgradeOps('t', half, { subtasks: true, assignee: true })).toEqual([{ op: 'entity.set_keys', entity_id: 't', keys: [{ key: 'tree', value: { parent_field: 'parent' }, expect: { rev: 7 } }] }])
    expect(todoUpgradeOps('t', { fields: [{ field_id: 'parent' }, { field_id: 'assignee' }], payload: { tree: { parent_field: 'parent' } } }, { subtasks: true, assignee: true })).toEqual([])
  })
  it('reads and writes subtasks and assignees', () => {
    const { record_id, ops } = todoAddOps('todo', { title: 'Book the ryokan', parent: 'p1', assignee: ['did:bns:maya', 'did:bns:tom'], due: 'D-30' }, { items: [] })
    expect(ops[0].records).toEqual([{ record_id, values: { title: 'Book the ryokan', order: 'i', due: 'D-30', parent: recordRef('todo', 'p1'), assignee: ['did:bns:maya', 'did:bns:tom'] } }])
    const row: RowLike = { record_id, rev: 2, revs: { parent: 2, assignee: 2 }, values: { title: 'Book the ryokan', status: 'todo', due: 'D-30', parent: recordRef('todo', 'p1'), assignee: ['did:bns:maya', 'did:bns:tom'] } }
    const item = todoItem(row)
    expect([item.parent, item.assignee, item.due, item.closed, item.done]).toEqual(['p1', ['did:bns:maya', 'did:bns:tom'], 'D-30', false, false])
    // a bare record id (the SQL column) and one person (a single-person field) read the same
    expect(todoItem({ record_id: 'x', values: { parent: 'p1', assignee: 'did:bns:sam' } })).toMatchObject({ parent: 'p1', assignee: ['did:bns:sam'] })
    // before the field existed the assignee was in ext
    expect(todoItem({ record_id: 'x', values: { ext: { assignee: 'did:bns:sam' } } }).assignee).toEqual(['did:bns:sam'])
    expect(recordRefId(recordRef('other', 'p1'), 'todo')).toBeNull()
    expect(peopleOf(null)).toEqual([])
    // hand over, and move to the top level
    const ops2 = todoUpdateOps('todo', row, { assignee: ['did:bns:sam'], parent: null })
    expect(ops2).toEqual([
      { op: 'table.set_values', source_id: 'todo', values: [{ record_id, field_id: 'assignee', expect: { rev: 2 }, value: ['did:bns:sam'] }] },
      { op: 'table.unset_values', source_id: 'todo', values: [{ record_id, field_id: 'parent', expect: { rev: 2 } }] },
    ])
    expect(todoUpdateOps('todo', row, { parent: 'p2', assignee: [] })).toEqual([
      { op: 'table.set_values', source_id: 'todo', values: [{ record_id, field_id: 'parent', expect: { rev: 2 }, value: recordRef('todo', 'p2') }] },
      { op: 'table.unset_values', source_id: 'todo', values: [{ record_id, field_id: 'assignee', expect: { rev: 2 } }] },
    ])
  })
  it('closes a to-do by done or by not applicable, and only those', () => {
    expect(['todo', 'doing', 'done', 'skipped', 'booked', undefined].map(isClosedStatus)).toEqual([false, false, true, true, false, false])
    const skipped = todoItem({ record_id: 's', values: { title: 'Visa', status: 'skipped' } })
    expect([skipped.done, skipped.closed]).toEqual([false, true])
    const done: RowLike = { record_id: 'd', rev: 1, revs: { status: 1, done_at: 1 }, values: { title: 'x', status: 'done', done_at: '2026-11-11T10:00:00.000Z' } }
    expect(todoSkipOps('todo', done)).toEqual([
      { op: 'table.set_values', source_id: 'todo', values: [{ record_id: 'd', field_id: 'status', expect: { rev: 1 }, value: 'skipped' }] },
      { op: 'table.unset_values', source_id: 'todo', values: [{ record_id: 'd', field_id: 'done_at', expect: { rev: 1 } }] },
    ])
  })
  it('computes a relative due date and what is overdue', () => {
    const known = { base: { date: '2027-03-24' }, viewerTz: 'UTC' }
    const unknown = { base: { date: null }, viewerTz: 'UTC' }
    const item = todoItem({ record_id: 't', values: { title: 'Passport', status: 'todo', due: 'D-3' } })
    expect(todoDueDate(item, known)).toBe('2027-03-21')
    expect(todoDueDate(item, unknown)).toBeNull()
    expect(todoDueDate({ due: '2027-01-02' }, unknown)).toBe('2027-01-02')
    expect(todoDueDate({ due: null }, known)).toBeNull()
    expect(todoOverdue(item, '2027-03-22', known)).toBe(true)
    expect(todoOverdue(item, '2027-03-21', known)).toBe(false)
    // no date, no overdue; and a closed one never is
    expect(todoOverdue(item, '2027-03-22', unknown)).toBe(false)
    expect(todoOverdue({ ...item, closed: true }, '2027-03-22', known)).toBe(false)
  })
  it('gives every status a look', () => {
    expect(statusLook('todo')).toEqual({ icon: 'circle', color: null, title: 'plain' })
    expect(statusLook('doing')).toEqual({ icon: 'half', color: 'accent', title: 'plain' })
    expect(statusLook('done')).toEqual({ icon: 'check', color: null, title: 'strike' })
    expect(statusLook('skipped')).toEqual({ icon: 'dash', color: null, title: 'dim' })
    expect(statusLook('claimed')).toEqual({ icon: 'circle', color: null, title: 'plain' })
    // a template: “已预订” is a green check without the strike
    expect(statusLook('done', { color: 'green', icon: 'check' }, { done: 'plain' })).toEqual({ icon: 'check', color: 'green', title: 'plain' })
    expect(statusLook('claimed', { color: '#3366ff', icon: { entity_id: 'img-1' } }, { claimed: 'dim', done: 'nope' })).toEqual({ icon: { entity_id: 'img-1' }, color: '#3366ff', title: 'dim' })
    expect(statusLook('done', {}, { done: 'nope' }).title).toBe('strike')
  })
  it('creates a standard place table (the map control)', () => {
    const op = standardTableOp('place', { entity_id: 'places', parent_id: 'data', order_key: 'u', locale: 'ja' })
    expect(op).toMatchObject({ schema_id: 'buckyos.place@1', name: '場所', payload: { title_field_id: 'title' } })
    const fields = (op.payload as { fields: { field_id: string; type: string; options?: { option_id: string }[] }[] }).fields
    expect(fields.map((f) => `${f.field_id}:${f.type}`)).toEqual(['title:text', 'address:text', 'lat:number', 'lon:number', 'category:select', 'day:number', 'date:date', 'order:text', 'note:text', 'url:text', 'ext:json'])
    expect(fields[4].options!.map((o) => o.option_id)).toEqual(['sight', 'food', 'lodging', 'transport', 'shop', 'other'])
    expect(standardTableKind('buckyos.place@1')).toBe('place')
    expect(standardTableKind('example.place@1')).toBeNull()
  })
  it('adds at the end, completes, reopens and moves with cell expectations', () => {
    const { record_id, ops, order } = todoAddOps('todo', { title: 'Buy milk' }, { items: [{ order: 'b' }, { order: 'c' }] })
    expect(order > 'c').toBe(true)
    expect(ops[0].records).toEqual([{ record_id, values: { title: 'Buy milk', order } }])
    expect(todoAddOps('todo', { title: 'In progress', status: 'doing' }).ops[0]).toMatchObject({ records: [{ values: { status: 'doing' } }] })
    const row: RowLike = { record_id, rev: 3, revs: { status: 3, order: 2 }, values: { title: 'Buy milk', status: 'todo', order } }
    const done = todoCompleteOps('todo', row, true, { now: '2026-11-11T10:00:00.000Z' })
    expect(done).toEqual([{ op: 'table.set_values', source_id: 'todo', values: [
      { record_id, field_id: 'status', expect: { rev: 3 }, value: 'done' }, { record_id, field_id: 'done_at', expect: { rev: 0 }, value: '2026-11-11T10:00:00.000Z' }] }])
    const doneRow: RowLike = { ...row, values: { ...row.values, status: 'done', done_at: '2026-11-11T10:00:00.000Z' } }
    expect(todoCompleteOps('todo', doneRow, false)).toEqual([
      { op: 'table.set_values', source_id: 'todo', values: [{ record_id, field_id: 'status', expect: { rev: 3 }, value: 'todo' }] },
      { op: 'table.unset_values', source_id: 'todo', values: [{ record_id, field_id: 'done_at', expect: { rev: 0 } }] },
    ])
    const moved = todoMoveOps('todo', row, { status: 'doing', order: 'a5' })
    expect(moved[0].values).toEqual([{ record_id, field_id: 'status', expect: { rev: 3 }, value: 'doing' }, { record_id, field_id: 'order', expect: { rev: 2 }, value: 'a5' }])
    expect(todoMoveOps('todo', row, { status: 'todo', order })).toEqual([])
  })
  it('merges ext and stamps completion on a status change', () => {
    const row: RowLike = { record_id: 't1', values: { title: 'x', status: 'todo', ext: { priority: 'low', tags: ['a'] } } }
    const ops = todoUpdateOps('todo', row, { status: 'done', ext_merge: { priority: 'high', tags: null } })
    const values = ops[0].values as { field_id: string; value: unknown }[]
    expect(values.find((v) => v.field_id === 'ext')?.value).toEqual({ priority: 'high' })
    expect(values.find((v) => v.field_id === 'done_at')).toBeTruthy()
  })
  it('sorts by order with unordered items last', () => {
    const items = [{ record_id: 'x', order: null }, { record_id: 'y', order: 'c' }, { record_id: 'z', order: 'a' }]
    expect(sortTodos(items).map((i) => i.record_id)).toEqual(['z', 'y', 'x'])
    expect(todoItem({ record_id: 'q', values: { title: 'Q', status: 'done' } }).done).toBe(true)
  })
})

describe('calendar occurrences and edits', () => {
  const standup: RowLike = { record_id: 'su', rev: 1, revs: {}, values: { title: 'Stand-up', start: '2026-11-09T01:00:00.000Z', end: '2026-11-09T01:15:00.000Z', ext: { rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', tz: 'Asia/Shanghai' } } }
  const trip: RowLike = { record_id: 'tr', values: { title: 'Trip', all_day: true, start_date: '2026-11-12', end_date: '2026-11-14' } }
  const week = win('2026-11-09T00:00:00Z', '2026-11-16T00:00:00Z')

  it('expands series, keeps single events, shows all-day spans', () => {
    const occ = calendarOccurrences([standup, trip], week, { viewerTz: 'Asia/Shanghai' })
    expect(occ.filter((o) => o.row.record_id === 'su')).toHaveLength(5)
    const t = occ.find((o) => o.id === 'tr')!
    expect([t.allDay, t.startDate, t.endDate]).toEqual([true, '2026-11-12', '2026-11-14'])
    expect(occ[0].id).toBe('su@2026-11-09T01:00:00.000Z')
    expect(occ[0].endMs! - occ[0].startMs!).toBe(15 * 60_000)
  })
  it('“only this one”: an override replaces the occurrence', () => {
    const occ = findOccurrence([standup], 'su@2026-11-11T01:00:00.000Z')
    const { ops, record_id } = eventEditOps('cal', occ, { times: { allDay: false, start: '2026-11-11T03:00:00.000Z', end: '2026-11-11T03:30:00.000Z' } }, 'one', { rows: [standup], newRecordId: () => 'ov1' })
    expect(record_id).toBe('ov1')
    const rows = apply([standup], ops)
    const shown = calendarOccurrences(rows, week, { viewerTz: 'UTC' })
    const wed = shown.filter((o) => o.id === 'su@2026-11-11T01:00:00.000Z')
    expect(wed).toHaveLength(1)
    expect([wed[0].override, new Date(wed[0].startMs!).toISOString()]).toEqual([true, '2026-11-11T03:00:00.000Z'])
    expect(shown.filter((o) => o.row.record_id === 'su' || o.override)).toHaveLength(5)
    // the override's own ext names the series and is not itself a series
    expect((rows.find((r) => r.record_id === 'ov1')!.values.ext as Record<string, unknown>).rrule).toBeUndefined()
  })
  it('“today not needed”: an exclusion removes one occurrence', () => {
    const occ = findOccurrence([standup], 'su@2026-11-10T01:00:00.000Z')
    const rows = apply([standup], eventDeleteOps('cal', occ, 'one', { rows: [standup] }))
    const shown = calendarOccurrences(rows, week, { viewerTz: 'UTC' })
    expect(shown.map((o) => o.original)).not.toContain('2026-11-10T01:00:00.000Z')
    expect(shown).toHaveLength(4)
  })
  it('“this and following”: the series is split where it changes', () => {
    const occ = findOccurrence([standup], 'su@2026-11-12T01:00:00.000Z')
    const { ops, record_id } = eventEditOps('cal', occ, { times: { allDay: false, start: '2026-11-12T02:00:00.000Z', end: '2026-11-12T02:15:00.000Z' } }, 'following', { rows: [standup], newRecordId: () => 'su2' })
    expect(record_id).toBe('su2')
    const rows = apply([standup], ops)
    const shown = calendarOccurrences(rows, win('2026-11-09T00:00:00Z', '2026-11-21T00:00:00Z'), { viewerTz: 'UTC' })
    const times = shown.map((o) => new Date(o.startMs!).toISOString())
    expect(times.slice(0, 5)).toEqual(['2026-11-09T01:00:00.000Z', '2026-11-10T01:00:00.000Z', '2026-11-11T01:00:00.000Z', '2026-11-12T02:00:00.000Z', '2026-11-13T02:00:00.000Z'])
    expect(times).toHaveLength(10)
  })
  it('“all”: the series moves, a weekly rule follows to the new weekday', () => {
    const weekly: RowLike = { record_id: 'wk', revs: {}, values: { title: 'Review', start: '2026-11-09T08:00:00.000Z', end: '2026-11-09T09:00:00.000Z', ext: { rrule: 'FREQ=WEEKLY;BYDAY=MO', tz: 'UTC', exdate: ['2026-11-16T08:00:00.000Z'] } } }
    const occ = findOccurrence([weekly], 'wk@2026-11-23T08:00:00.000Z')
    const { ops } = eventEditOps('cal', occ, { times: { allDay: false, start: '2026-11-24T10:00:00.000Z', end: '2026-11-24T11:00:00.000Z' } }, 'all', { rows: [weekly] })
    const rows = apply([weekly], ops)
    const ext = rows[0].values.ext as Record<string, unknown>
    expect(ext.rrule).toBe('FREQ=WEEKLY;BYDAY=TU')
    expect(ext.exdate).toEqual(['2026-11-17T10:00:00.000Z'])
    expect(rows[0].values.start).toBe('2026-11-10T10:00:00.000Z')
    const shown = calendarOccurrences(rows, win('2026-11-09T00:00:00Z', '2026-12-01T00:00:00Z'), { viewerTz: 'UTC' })
    expect(shown.map((o) => o.original)).toEqual(['2026-11-10T10:00:00.000Z', '2026-11-24T10:00:00.000Z'])
  })
  it('deleting this and following ends the series; deleting all removes overrides too', () => {
    const occ = findOccurrence([standup], 'su@2026-11-12T01:00:00.000Z')
    const rows = apply([standup], eventDeleteOps('cal', occ, 'following', { rows: [standup] }))
    expect(calendarOccurrences(rows, win('2026-11-09T00:00:00Z', '2026-12-01T00:00:00Z'), { viewerTz: 'UTC' })).toHaveLength(3)
    const withOverride = apply([standup], eventEditOps('cal', findOccurrence([standup], 'su@2026-11-11T01:00:00.000Z'), { values: { title: 'Moved' } }, 'one', { rows: [standup], newRecordId: () => 'ov' }).ops)
    const gone = apply(withOverride, eventDeleteOps('cal', findOccurrence(withOverride, 'su@2026-11-10T01:00:00.000Z'), 'all', { rows: withOverride }))
    expect(gone).toHaveLength(0)
  })
  it('a new event, timed or all-day', () => {
    expect(eventAddOps('cal', { record_id: 'n', title: 'Lunch', start: '2026-11-11T04:00:00.000Z', end: '2026-11-11T05:00:00.000Z' }).ops[0]).toEqual({ op: 'table.insert_records', source_id: 'cal', records: [{ record_id: 'n', values: { title: 'Lunch', start: '2026-11-11T04:00:00.000Z', end: '2026-11-11T05:00:00.000Z' } }] })
    expect(eventAddOps('cal', { record_id: 'h', title: 'Holiday', all_day: true, start_date: '2026-12-25', end_date: '2026-12-25' }).ops[0]).toEqual({ op: 'table.insert_records', source_id: 'cal', records: [{ record_id: 'h', values: { title: 'Holiday', all_day: true, start_date: '2026-12-25' } }] })
  })
  it('occurrences an Agent wrote for a rule outside the subset', () => {
    const agent: RowLike = { record_id: 'ag', values: { title: 'Payroll', all_day: true, start_date: '2026-11-30', ext: { rule_text: '每月最后一个法定工作日', occurrences: ['2026-11-30', '2026-12-31'], covered_until: '2026-12-31' } } }
    const shown = calendarOccurrences([agent], win('2026-11-01T00:00:00Z', '2027-01-01T00:00:00Z'), { viewerTz: 'UTC' })
    expect(shown.map((o) => [o.startDate, o.agentWritten])).toEqual([['2026-11-30', true], ['2026-12-31', true]])
  })
})

describe('events relative to a base date', () => {
  const base = { date: '2027-03-24', tz: 'Asia/Tokyo', name: '出发日' }
  const flight: RowLike = { record_id: 'fl', rev: 1, revs: { start: 1, end: 1 }, values: { title: 'Flight', start: 'D0T22:30+09:00', end: 'D1T06:10+08:00' } }
  const checkin: RowLike = { record_id: 'ci', rev: 1, revs: {}, values: { title: 'Check in', start: 'D0T15:00' } }
  const stay: RowLike = { record_id: 'st', rev: 1, revs: { start_date: 1, end_date: 1 }, values: { title: 'Kyoto', all_day: true, start_date: 'D0', end_date: 'D3' } }
  const visa: RowLike = { record_id: 'vi', rev: 1, revs: {}, values: { title: 'Visa', all_day: true, start_date: 'D-30' } }
  const fixed: RowLike = { record_id: 'fx', rev: 1, revs: {}, values: { title: 'Dentist', start: '2027-03-24T01:00:00.000Z', end: '2027-03-24T02:00:00.000Z' } }
  const rows = [flight, checkin, stay, visa, fixed]
  const march = win('2027-03-01T00:00:00Z', '2027-04-01T00:00:00Z')

  it('places them where they compute to', () => {
    const occ = calendarOccurrences(rows, march, { viewerTz: 'America/Los_Angeles', base })
    const by = Object.fromEntries(occ.map((o) => [o.id, o]))
    // each end of the flight carries its own offset: 13:30Z → 22:10Z, whoever looks
    expect([new Date(by.fl.startMs!).toISOString(), new Date(by.fl.endMs!).toISOString()]).toEqual(['2027-03-24T13:30:00.000Z', '2027-03-24T22:10:00.000Z'])
    expect([by.fl.relStart, by.fl.relEnd]).toEqual(['D0T22:30+09:00', 'D1T06:10+08:00'])
    // no offset: the base date's zone (15:00 in Tokyo), an hour by default
    expect([new Date(by.ci.startMs!).toISOString(), by.ci.endMs! - by.ci.startMs!]).toEqual(['2027-03-24T06:00:00.000Z', 3600_000])
    expect([by.st.startDate, by.st.endDate, by.st.relStart, by.st.relEnd]).toEqual(['2027-03-24', '2027-03-27', 'D0', 'D3'])
    expect(by.vi).toBeUndefined() // D-30 is in February
    expect(by.fx.relStart).toBeUndefined()
    expect(calendarOccurrences(rows, win('2027-02-01T00:00:00Z', '2027-03-01T00:00:00Z'), { viewerTz: 'UTC', base }).map((o) => [o.id, o.startDate])).toEqual([['vi', '2027-02-22']])
    expect(pendingEvents(rows, base)).toEqual([])
  })
  it('keeps them out of every window while the base date is unknown, and lists them by day and clock', () => {
    for (const unknown of [null, undefined, { date: null, tz: 'Asia/Tokyo' }]) {
      expect(calendarOccurrences(rows, march, { viewerTz: 'UTC', base: unknown }).map((o) => o.id)).toEqual(['fx'])
      expect(pendingEvents(rows, unknown).map((e) => [e.row.record_id, e.relStart, e.relEnd, e.allDay])).toEqual([
        ['vi', 'D-30', undefined, true], ['st', 'D0', 'D3', true], ['ci', 'D0T15:00', undefined, false], ['fl', 'D0T22:30+09:00', 'D1T06:10+08:00', false],
      ])
    }
    expect(eventIsRelative(flight)).toBe(true)
    expect(eventIsRelative(stay)).toBe(true)
    expect(eventIsRelative(fixed)).toBe(false)
  })
  it('a move keeps a relative event relative', () => {
    expect(eventMoveTimes(flight, 24 * 60)).toEqual({ allDay: false, start: 'D1T22:30+09:00', end: 'D2T06:10+08:00' })
    expect(eventMoveTimes(checkin, 90)).toEqual({ allDay: false, start: 'D0T16:30', end: 'D0T17:30' })
    // a resize moves the end only
    expect(eventMoveTimes(flight, 0, 30)).toEqual({ allDay: false, start: 'D0T22:30+09:00', end: 'D1T06:40+08:00' })
    expect(eventMoveTimes(stay, -2 * 1440)).toEqual({ allDay: true, startDate: 'D-2', endDate: 'D1' })
    expect(eventMoveTimes(visa, 1440)).toEqual({ allDay: true, startDate: 'D-29', endDate: 'D-29' })
    expect(eventMoveTimes(fixed, 60)).toEqual({ allDay: false, start: '2027-03-24T02:00:00.000Z', end: '2027-03-24T03:00:00.000Z' })
    expect(eventMoveTimes({ record_id: 'x', values: { all_day: true, start_date: 'D999' } }, 1440)).toBeNull()
    expect(eventMoveTimes({ record_id: 'x', values: { title: 'no time' } }, 60)).toBeNull()

    const occ = findOccurrence(rows, 'fl', { base, viewerTz: 'UTC' })
    const { ops } = eventEditOps('cal', occ, { times: eventMoveTimes(flight, 24 * 60)! }, 'one', { rows })
    expect(ops).toEqual([{ op: 'table.set_values', source_id: 'cal', values: [
      { record_id: 'fl', field_id: 'start', expect: { rev: 1 }, value: 'D1T22:30+09:00' }, { record_id: 'fl', field_id: 'end', expect: { rev: 1 }, value: 'D2T06:10+08:00' }] }])
    // postponing (the notification's snooze) does too
    const later = eventPostponeOps('cal', occ, 30, { rows }).ops
    expect((later[0].values as { value: string }[]).map((v) => v.value)).toEqual(['D0T23:00+09:00', 'D1T06:40+08:00'])
    const stayOcc = findOccurrence(rows, 'st', { base })
    expect((eventPostponeOps('cal', stayOcc, 24 * 60, { rows }).ops[0].values as { field_id: string; value: string }[]).filter((v) => v.field_id !== 'all_day').map((v) => v.value)).toEqual(['D1', 'D4'])
  })
  it('says why an event cannot be found while its base date is unknown', () => {
    expect(() => findOccurrence(rows, 'fl')).toThrow(/base date/)
    expect(() => findOccurrence([{ record_id: 'n', values: { title: 'n' } }], 'n')).toThrow(/no time/)
  })
})

describe('the schedule client', () => {
  it('reads every record of a table through SQL, a page at a time', async () => {
    const calls: { method: string; params: Record<string, unknown> }[] = []
    const record = (i: number) => ({ record_id: `t${String(i).padStart(4, '0')}`, rev: 1, revs: { title: 1 }, values: { title: `item ${i}`, status: 'todo' }, meta: {} })
    const client = new ScheduleClient({
      call: async <T,>(method: string, params: Record<string, unknown>): Promise<T> => {
        calls.push({ method, params })
        if (method === 'ws.ensure') return { workspace_id: 'ws_s', epoch: 'ep', created: false } as T
        if (method === 'doc.read') return { entity_id: params.entity_id, schema_id: `buckyos.${params.entity_id}@1` } as T
        const [limit, offset] = params.params as number[]
        const total = 1001
        return { columns: ['_record'], rows: Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, k) => [JSON.stringify(record(offset + k))]), truncated: false, read: [], head_seq: 3 } as T
      },
    })
    const todos = await client.todos()
    expect(todos).toHaveLength(1001)
    expect(todos[1000]).toMatchObject({ record_id: 't1000', title: 'item 1000', status: 'todo', done: false })
    const queries = calls.filter((c) => c.method === 'doc.query')
    expect(queries.map((c) => c.params)).toEqual([0, 1000].map((offset) => ({
      workspace_id: 'ws_s', sql: 'SELECT "_record" FROM t ORDER BY "_id" LIMIT ? OFFSET ?', params: [1000, offset], tables: { t: 'todo' }, max_rows: 1000,
    })))
  })
})
