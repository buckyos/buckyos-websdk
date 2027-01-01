import './setup.ts'
import { join } from 'node:path'
import { createRegistry } from '../core/app.ts'
import { parseCommandArgs } from '../core/argv.ts'
import { ConfigStore } from '../core/config.ts'
import { createMockCommandContext } from '../core/context.ts'
import type { RpcCallOptions, ServiceClientRegistry } from '../core/runtime.ts'
import { assertEquals, assertRejects, testConfig } from './test_helpers.ts'

interface RecordedCall {
  service: string
  method: string
  params: Record<string, unknown>
}

Deno.test('aiws verbs are registered with their access levels', () => {
  const registry = createRegistry()
  for (
    const [verb, level] of [
      ['info', 'read'],
      ['ws-ensure', 'write'],
      ['new', 'write'],
      ['add', 'write'],
      ['rm', 'destructive'],
      ['notes', 'read'],
      ['read', 'read'],
      ['ls', 'read'],
      ['find', 'read'],
      ['grep', 'read'],
      ['stat', 'read'],
      ['cat', 'read'],
      ['resolve', 'read'],
      ['sql', 'read'],
      ['acl', 'read'],
      ['acl-edit', 'write'],
      ['table', 'write'],
      ['text', 'write'],
      ['mv', 'write'],
      ['rename', 'write'],
      ['set-prop', 'write'],
      ['controls', 'read'],
      ['import', 'write'],
      ['export', 'read'],
      ['run-get', 'read'],
      ['run-files', 'read'],
      ['run-claim', 'write'],
      ['run-heartbeat', 'write'],
      ['run-tool', 'write'],
      ['run-exec', 'write'],
      ['run-program', 'write'],
      ['run-report', 'write'],
      ['run-rollback', 'write'],
      ['run-start', 'write'],
      ['macro', 'write'],
    ]
  ) {
    const described = registry.describe('aiws', verb)
    assertEquals(described.access, { mode: 'fixed', level })
    assertEquals(described.requires_session, true)
  }
})

Deno.test('retired table-query and personal schedule verbs are absent', () => {
  for (const verb of ['query', 'cal', 'todo']) {
    let code: string | undefined
    try { createRegistry().get('aiws', verb) } catch (error) { code = (error as { code?: string }).code }
    assertEquals(typeof code, 'string')
  }
})

Deno.test('finding and reading map onto doc.list / doc.find / doc.query / doc.read / doc.resolve, paths or ids', async () => {
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'doc.read' && params.as === 'body') {
      const page = params.cursor === 'c2' ? { text: 'b\n', complete: true } : { text: 'a\n', complete: false, next_cursor: 'c2' }
      return { ok: true, entity_id: 'notes', path: '/docs/notes', format: 'text/markdown', etag: 'e', state: 'full', ...page }
    }
    return { ok: true, method }
  })
  const registry = createRegistry()
  assertEquals(parseCommandArgs(registry.get('aiws', 'ls'), ['/data', '--workspace', 'ws_a', '--type', 'table,richtext'], undefined).input, { path: '/data', workspace_id: 'ws_a', type: 'table,richtext' })
  await run('ls', { workspace_id: 'ws_a' }, clients)
  assertEquals(calls.at(-1)?.params, { workspace_id: 'ws_a' })
  await run('ls', { workspace_id: 'ws_a', path: '/data', type: 'table', limit: 5 }, clients)
  assertEquals(calls.at(-1)?.params, { workspace_id: 'ws_a', at: '/data', type: 'table', limit: 5 })
  await run('find', { workspace_id: 'ws_a', text: '销售', at: '~data', depth: 2 }, clients)
  assertEquals([calls.at(-1)?.method, calls.at(-1)?.params], ['doc.find', { workspace_id: 'ws_a', name: '销售', at: '~data', depth: 2 }])
  await run('grep', { workspace_id: 'ws_a', text: 'Q4', case: true, not_type: 'record' }, clients)
  assertEquals([calls.at(-1)?.method, calls.at(-1)?.params], ['doc.query', { workspace_id: 'ws_a', text: 'Q4', case: true, not_type: 'record' }])
  await run('stat', { workspace_id: 'ws_a', path: 'sales' }, clients)
  assertEquals(calls.at(-1)?.params, { workspace_id: 'ws_a', entity_id: 'sales', as: 'meta' })
  await run('resolve', { workspace_id: 'ws_a', path: '/data/销售' }, clients)
  assertEquals(calls.at(-1)?.params, { workspace_id: 'ws_a', path: '/data/销售' })
  await run('read', { workspace_id: 'ws_a', entity_id: '/data/销售' }, clients)
  assertEquals(calls.at(-1)?.params, { workspace_id: 'ws_a', path: '/data/销售' })
  await run('read', { workspace_id: 'ws_a', entity_id: 'sessions', view: 'sessions-view', param: 'day=2,team=甲' }, clients)
  assertEquals(calls.at(-1)?.params, { workspace_id: 'ws_a', entity_id: 'sessions', selector: { kind: 'table_view', cell_id: 'sessions-view', params: { day: 2, team: '甲' } } })
  await run('sql', { workspace_id: 'ws_a', sql: 'SELECT * FROM v WHERE n=?', view: 'sessions-view', param: 'day=null', params: '[1]' }, clients)
  assertEquals(calls.at(-1)?.params, { workspace_id: 'ws_a', sql: 'SELECT * FROM v WHERE n=?', tables: { v: { cell_id: 'sessions-view', params: { day: null } } }, params: [1] })
  // cat follows the pages unless one page is asked for
  const whole = await run('cat', { workspace_id: 'ws_a', path: '/docs/notes' }, clients)
  assertEquals([whole.text, whole.complete, calls.at(-1)?.params], ['a\nb\n', true, { workspace_id: 'ws_a', path: '/docs/notes', as: 'body', cursor: 'c2' }])
  const one = await run('cat', { workspace_id: 'ws_a', path: '/docs/notes', max_bytes: 4096 }, clients)
  assertEquals([one.text, one.next_cursor, calls.at(-1)?.params], ['a\n', 'c2', { workspace_id: 'ws_a', path: '/docs/notes', as: 'body', max_bytes: 4096 }])
})

Deno.test('acl and acl-edit map onto acl.* by path (permission model: entries, groups, anonymous access, entries, publications)', async () => {
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method) => (method === 'doc.resolve' ? { ok: true, reference: { entity_id: 'grades', workspace_id: 'ws_a' }, path: '/data/成绩' } : { ok: true, method }))
  const registry = createRegistry()
  assertEquals(parseCommandArgs(registry.get('aiws', 'acl-edit'), ['set', '@teachers', '/data/成绩', '--allow', 'read,update', '--deny', 'delete', '--workspace', 'ws_a'], undefined).input,
    { action: 'set', target: '@teachers', arg: '/data/成绩', allow: 'read,update', deny: 'delete', workspace_id: 'ws_a' })
  await run('acl', { workspace_id: 'ws_a', action: 'show', target: '/data/成绩', expand: true }, clients)
  assertEquals([calls.at(-1)?.method, calls.at(-1)?.params], ['acl.query', { workspace_id: 'ws_a', by: 'entity', resource: '/data/成绩', expand: true }])
  await run('acl', { workspace_id: 'ws_a', action: 'explain', target: '/data/成绩', principal: 'bob' }, clients)
  assertEquals(calls.at(-1)?.params, { workspace_id: 'ws_a', by: 'explain', resource: '/data/成绩', principal: 'bob' })
  await run('acl', { workspace_id: 'ws_a', action: 'who' }, clients)
  assertEquals(calls.at(-1)?.params, { workspace_id: 'ws_a', by: 'subject' })
  await run('acl', { workspace_id: 'ws_a', action: 'ls' }, clients)
  assertEquals(calls.at(-1)?.params, { workspace_id: 'ws_a', by: 'all' })
  await run('acl-edit', { workspace_id: 'ws_a', action: 'set', target: '@teachers', arg: '/data/成绩', allow: 'read,update', deny: 'delete' }, clients)
  assertEquals([calls.at(-1)?.method, calls.at(-1)?.params], ['acl.set', { workspace_id: 'ws_a', changes: [{ subject: '@teachers', resource: '/data/成绩', allow: ['read', 'update'], deny: ['delete'] }] }])
  await run('acl-edit', { workspace_id: 'ws_a', action: 'rm', target: 'bob' }, clients)
  assertEquals(calls.at(-1)?.params, { workspace_id: 'ws_a', changes: [{ subject: 'bob', resource: '/' }] })
  await run('acl-edit', { workspace_id: 'ws_a', action: 'member-add', target: 'teachers', arg: 'group:staff,bob' }, clients)
  assertEquals([calls.at(-1)?.method, calls.at(-1)?.params], ['acl.members', { workspace_id: 'ws_a', group_id: 'teachers', add: ['group:staff', 'bob'] }])
  await run('acl-edit', { workspace_id: 'ws_a', action: 'anonymous', target: 'on' }, clients)
  assertEquals(calls.at(-1)?.params, { workspace_id: 'ws_a', enabled: true })
  await run('acl-edit', { workspace_id: 'ws_a', action: 'bind', target: '/data/报名', arg: 'writers', mode: 'intersection' }, clients)
  assertEquals([calls.at(-1)?.method, calls.at(-1)?.params], ['acl.bind_macro', { workspace_id: 'ws_a', wish: '/data/报名', group_id: 'writers', mode: 'intersection' }])
  await run('acl-edit', { workspace_id: 'ws_a', action: 'entry-add', target: 'visitors', methods: 'guest,password', max_joins: 20 }, clients)
  assertEquals([calls.at(-1)?.method, calls.at(-1)?.params], ['ws.create_entry', { workspace_id: 'ws_a', group_id: 'visitors', methods: { guest: true, password: true }, max_joins: 20 }])
  await run('acl-edit', { workspace_id: 'ws_a', action: 'publish', target: '/data/成绩', name: 'grades' }, clients)
  assertEquals([calls.at(-1)?.method, calls.at(-1)?.params], ['ws.publish', { workspace_id: 'ws_a', entity_id: 'grades', name: 'grades' }])
})

Deno.test('acl-edit set and rm on a canvas or a canvas folder take its canvases\' content folders along, in one acl.set', async () => {
  const entities = [
    { entity_id: 'surfaces', parent_id: 'root', kind: 'surfaces' },
    { entity_id: 'topic-a', parent_id: 'surfaces', kind: 'folder' },
    { entity_id: 'month', parent_id: 'topic-a', kind: 'folder' },
    { entity_id: 'c1', parent_id: 'month', kind: 'surface', content_folder_id: 'c1-content' },
    { entity_id: 'b1', parent_id: 'c1', type_id: 'buckyos.cell' },
    { entity_id: 'c2', parent_id: 'topic-a', kind: 'surface', content_folder_id: 'c2-content' },
    { entity_id: 'topic-b', parent_id: 'surfaces', kind: 'folder' },
    { entity_id: 'c3', parent_id: 'topic-b', kind: 'surface', content_folder_id: 'c3-content' },
    { entity_id: 'c1-content', parent_id: 'canvas-content', kind: 'folder' },
    { entity_id: 'c2-content', parent_id: 'canvas-content', kind: 'folder' },
    { entity_id: 'c3-content', parent_id: 'canvas-content', kind: 'folder' },
    { entity_id: 'notes', parent_id: 'data', kind: 'folder' },
  ]
  const paths: Record<string, string> = { '/surfaces': 'surfaces', '/surfaces/topic-a': 'topic-a', '/data/notes': 'notes' }
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'doc.resolve') {
      const id = paths[String(params.path)]
      return id ? { ok: true, reference: { entity_id: id } } : { ok: false, error: { code: 'NOT_FOUND', detail: 'no such path' } }
    }
    if (method === 'doc.outline') return { ok: true, epoch: 'ep', entities }
    if (method === 'acl.set') {
      const changes = params.changes as { subject: string; resource: string; allow?: string[] }[]
      return { ok: true, acl_rev: 3, changes: changes.map((c) => ({ ...c, resource: { entity_id: c.resource, path: `/p/${c.resource}` } })) }
    }
    throw new Error(method)
  })
  const sets = () => calls.filter((c) => c.method === 'acl.set')
  // a canvas folder: the folder, and the content folder of each canvas under it at any depth
  const shared = await run('acl-edit', { workspace_id: 'ws_a', action: 'set', target: '@friends', arg: '/surfaces/topic-a', allow: 'read,comment,update' }, clients)
  const allow = ['read', 'comment', 'update']
  assertEquals(sets().at(-1)?.params, { workspace_id: 'ws_a', changes: [
    { subject: '@friends', resource: '/surfaces/topic-a', allow, deny: [] },
    { subject: '@friends', resource: 'c1-content', allow, deny: [] },
    { subject: '@friends', resource: 'c2-content', allow, deny: [] },
  ] })
  assertEquals(shared.linked, [{ canvas_id: 'c1', entity_id: 'c1-content', path: '/p/c1-content' }, { canvas_id: 'c2', entity_id: 'c2-content', path: '/p/c2-content' }])
  assertEquals(sets().length, 1)
  // a canvas by id: its own content folder; rm removes both
  await run('acl-edit', { workspace_id: 'ws_a', action: 'set', target: 'bob', arg: 'c3', deny: 'read' }, clients)
  assertEquals(sets().at(-1)?.params.changes, [{ subject: 'bob', resource: 'c3', allow: [], deny: ['read'] }, { subject: 'bob', resource: 'c3-content', allow: [], deny: ['read'] }])
  await run('acl-edit', { workspace_id: 'ws_a', action: 'rm', target: 'bob', arg: 'c3' }, clients)
  assertEquals(sets().at(-1)?.params.changes, [{ subject: 'bob', resource: 'c3' }, { subject: 'bob', resource: 'c3-content' }])
  // /surfaces: every canvas
  await run('acl-edit', { workspace_id: 'ws_a', action: 'set', target: '@all', arg: '/surfaces', allow: 'read' }, clients)
  assertEquals((sets().at(-1)?.params.changes as { resource: string }[]).map((c) => c.resource), ['/surfaces', 'c1-content', 'c2-content', 'c3-content'])
  // anything else, the workspace, or what resolves to nothing (an entry left on something deleted): the entry alone
  for (const arg of ['/data/notes', undefined, '/gone', 'c-deleted']) {
    calls.length = 0
    const answer = await run('acl-edit', { workspace_id: 'ws_a', action: 'rm', target: 'bob', ...(arg ? { arg } : {}) }, clients)
    assertEquals([sets().length, sets()[0].params.changes, answer.linked], [1, [{ subject: 'bob', resource: arg ?? '/' }], []])
  }
  const help = createRegistry().describe('aiws', 'acl-edit') as { description?: string }
  assertEquals(help.description?.includes('run the same set again'), true)
})

Deno.test('sql sends one SELECT with its aliases and parameters', async () => {
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, () => ({ ok: true, columns: ['n'], rows: [[3]], truncated: false, read: [], head_seq: 1 }))
  const answer = await run('sql', { workspace_id: 'ws_a', sql: 'SELECT count(*) AS n FROM t WHERE "状态" = ?', table: 't=/data/销售, 1-2,u=orders', params: '["已完成"]', max_rows: 10 }, clients)
  assertEquals(answer.rows, [[3]])
  assertEquals(calls[0].params, { workspace_id: 'ws_a', sql: 'SELECT count(*) AS n FROM t WHERE "状态" = ?', tables: { t: '/data/销售, 1-2', u: 'orders' }, params: ['已完成'], max_rows: 10 })
  await assertRejects(() => run('sql', { workspace_id: 'ws_a', sql: 'SELECT 1', params: '{"a":1}' }, clients), 'AIWS_USAGE')
  await assertRejects(() => run('sql', { workspace_id: 'ws_a', sql: 'SELECT 1', table: 'nope' }, clients), 'AIWS_USAGE')
})

Deno.test('table verbs read the table and the records, then commit by field id, option id and expect', async () => {
  const calls: RecordedCall[] = []
  const table = {
    ok: true, entity_id: 'sales', meta_rev: 2,
    content: { fields: [{ field_id: 'f_c', name: '客户', type: 'text', order_key: 'a', def_rev: 1 }, { field_id: 'f_s', name: '状态', type: 'select', order_key: 'b', def_rev: 4, options: [{ option_id: 'won', label: '已完成' }] }] },
  }
  const record = { ok: true, entity_id: 'sales', content: { record_id: 'r1', rev: 6, revs: { f_s: 5 }, values: { f_s: 'won' } } }
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'doc.read') return params.selector ? record : table
    if (method === 'ws.get_info') return { ok: true, epoch: 'ep_a' }
    if (method === 'doc.commit') return { status: 'accepted', commit_id: 'cm', seq: 9 }
    throw new Error(method)
  })
  const added = await run('table', { workspace_id: 'ws_a', action: 'add', table: '/data/销售', values: '{"_id":"r9","客户":"ACME","状态":"已完成"}' }, clients)
  assertEquals([added.status, added.record_ids, calls[0].params], ['accepted', ['r9'], { workspace_id: 'ws_a', path: '/data/销售' }])
  const commit = calls.find((c) => c.method === 'doc.commit')!.params
  assertEquals([commit.epoch, commit.protocol_version, commit.operations], ['ep_a', '1.3', [{ op: 'table.insert_records', source_id: 'sales', records: [{ record_id: 'r9', values: { f_c: 'ACME', f_s: 'won' } }] }]])
  calls.length = 0
  await run('table', { workspace_id: 'ws_a', action: 'set', table: 'sales', target: 'r1', values: '{"客户":"Beta"}' }, clients)
  assertEquals(calls.at(-1)?.params.operations, [{ op: 'table.set_values', source_id: 'sales', values: [{ record_id: 'r1', field_id: 'f_c', expect: { rev: 0 }, value: 'Beta' }] }])
  await run('table', { workspace_id: 'ws_a', action: 'rm', table: 'sales', target: 'r1' }, clients)
  assertEquals(calls.at(-1)?.params.operations, [{ op: 'table.delete_records', source_id: 'sales', records: [{ record_id: 'r1', expect: { rev: 6 } }] }])
  await run('table', { workspace_id: 'ws_a', action: 'option-add', table: 'sales', target: '状态', label: '已取消' }, clients)
  const option = (calls.at(-1)?.params.operations as Record<string, unknown>[])[0]
  assertEquals([option.op, option.field_id, (option.option as { label: string }).label, option.expect], ['table.add_option', 'f_s', '已取消', { rev: 4 }])
  const field = await run('table', { workspace_id: 'ws_a', action: 'field-add', table: 'sales', name: 'Stage', type: 'select', options: 'Lead,Won' }, clients)
  assertEquals(((field.options as { label: string }[]) ?? []).map((o) => o.label), ['Lead', 'Won'])
  // --default is a display value: the select's label becomes its option id
  await run('table', { workspace_id: 'ws_a', action: 'field-add', table: 'sales', name: 'Phase', type: 'select', options: 'Lead,Won', default: 'Won' }, clients)
  const phase = (calls.at(-1)?.params.operations as { field: { default: string; options: { option_id: string; label: string }[] } }[])[0].field
  assertEquals(phase.default, phase.options.find((o) => o.label === 'Won')?.option_id)
  // a parent field is a record reference to the table itself; the tree and the base date are keys of the table
  await run('table', { workspace_id: 'ws_a', action: 'field-add', table: 'sales', name: '上级', type: 'object_ref', record_of: '.' }, clients)
  const parent = (calls.at(-1)?.params.operations as { field: Record<string, unknown> }[])[0].field
  assertEquals([parent.type, parent.ref_purpose, parent.ref_table, parent.nullable], ['object_ref', 'record', 'sales', true])
  const tree = await run('table', { workspace_id: 'ws_a', action: 'tree', table: 'sales', parent: '客户', order: 'f_s' }, clients)
  assertEquals([tree.tree, calls.at(-1)?.params.operations], [{ parent_field: 'f_c', order_field: 'f_s' }, [{ op: 'entity.set_keys', entity_id: 'sales', keys: [{ key: 'tree', value: { parent_field: 'f_c', order_field: 'f_s' }, expect: { rev: 0 } }] }]])
  await run('table', { workspace_id: 'ws_a', action: 'tree', table: 'sales', off: true }, clients)
  assertEquals(calls.at(-1)?.params.operations, [{ op: 'entity.unset_keys', entity_id: 'sales', keys: [{ key: 'tree', expect: { rev: 0 } }] }])
  const based = await run('table', { workspace_id: 'ws_a', action: 'base-date', table: 'sales', date: '2027-03-24', name: '出发日', tz: 'Asia/Tokyo' }, clients)
  assertEquals(based.base_date, { date: '2027-03-24', name: '出发日', tz: 'Asia/Tokyo' })
  assertEquals((await run('table', { workspace_id: 'ws_a', action: 'base-date', table: 'sales', date: 'none' }, clients)).base_date, { date: null })
  assertEquals((await run('table', { workspace_id: 'ws_a', action: 'base-date', table: 'sales', ref_table: 'sales', ref_record: 'r1', ref_field: '客户' }, clients)).base_date,
    { ref: { entity_id: 'sales', selector: { kind: 'table_cell', record_id: 'r1', field_id: 'f_c' } } })
  await assertRejects(() => run('table', { workspace_id: 'ws_a', action: 'base-date', table: 'sales' }, clients), 'AIWS_USAGE')
  await assertRejects(() => run('table', { workspace_id: 'ws_a', action: 'base-date', table: 'sales', date: 'tomorrow' }, clients), 'AIWS_USAGE')
  // the view part and what the table says about itself are keys of the table too: printed without a definition, set with one
  assertEquals(await run('table', { workspace_id: 'ws_a', action: 'view', table: 'sales' }, clients), { table: 'sales', data_mode: 'embedded', view: null, computed_fields: [], diagnostics: [] })
  const view = { tables: { c: { entity_id: 'customers' } }, columns: { f_c: '(SELECT c.name FROM c WHERE c._id = self.f_s)' } }
  await run('table', { workspace_id: 'ws_a', action: 'view', table: 'sales', json: JSON.stringify(view) }, clients)
  assertEquals(calls.at(-1)?.params.operations, [{ op: 'entity.set_keys', entity_id: 'sales', keys: [{ key: 'view', value: view, expect: { rev: 0 } }] }])
  await run('table', { workspace_id: 'ws_a', action: 'config', table: 'sales', json: '{"layout":"cards","card":{"mode":"summary","title":"f_c"}}' }, clients)
  assertEquals(calls.at(-1)?.params.operations, [{ op: 'entity.set_keys', entity_id: 'sales', keys: [{ key: 'config', value: { layout: 'cards', card: { mode: 'summary', title: 'f_c' } }, expect: { rev: 0 } }] }])
  await run('table', { workspace_id: 'ws_a', action: 'config', table: 'sales', off: true }, clients)
  assertEquals(calls.at(-1)?.params.operations, [{ op: 'entity.unset_keys', entity_id: 'sales', keys: [{ key: 'config', expect: { rev: 0 } }] }])
  await assertRejects(() => run('table', { workspace_id: 'ws_a', action: 'view', table: 'sales', json: '[]' }, clients), 'AIWS_USAGE')
  // a refusal of a helper (an unknown field) is the CLI's error, with its code
  await assertRejects(() => run('table', { workspace_id: 'ws_a', action: 'add', table: 'sales', values: '{"Nope":1}' }, clients), 'INVALID_SCHEMA')
  // a conflict carries the conflicting cells
  const conflicting = clientsFor([], (method, params) => {
    if (method === 'doc.read') return params.selector ? record : table
    if (method === 'ws.get_info') return { ok: true, epoch: 'ep_a' }
    return { status: 'conflict', code: 'REVISION_CONFLICT', conflicts: [{ entity_id: 'sales', selector: { kind: 'table_cell', record_id: 'r1', field_id: 'f_s' } }] }
  })
  let details: Record<string, unknown> | undefined
  await assertRejects(() => run('table', { workspace_id: 'ws_a', action: 'set', table: 'sales', target: 'r1', values: '{"状态":null}' }, conflicting).catch((error: unknown) => { details = (error as { details?: Record<string, unknown> }).details; throw error }), 'REVISION_CONFLICT')
  assertEquals((details?.data as { conflicts: unknown[] }).conflicts.length, 1)
})

Deno.test('place and mv keep the complete viewport placement and reject an older service', async () => {
  const calls: RecordedCall[] = []
  const viewport = { anchor: 'top-right', w: 320, h: 400 }
  let protocol_version = '1.2'
  let placement: Record<string, unknown> = {}
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'ws.get_info') return { ok: true, epoch: 'ep_a', protocol_version }
    if (method === 'doc.outline') return { entities: [{ entity_id: 'board', kind: 'surface', type_id: 'buckyos.container' }] }
    if (method === 'control.describe') return { control: { contract: {} } }
    if (method === 'doc.read') return { entity_id: params.as === 'meta' ? 'other' : 'bar', struct_rev: 7, placement }
    if (method === 'doc.list') return { items: [] }
    if (method === 'doc.commit') return { status: 'accepted', seq: 8 }
    throw new Error(method)
  })
  const args = { workspace_id: 'ws_a', surface: 'board', control: 'todo', viewport: JSON.stringify(viewport) }
  await assertRejects(() => run('place', args, clients), 'UNSUPPORTED_VERSION')
  for (protocol_version of ['1.3', '1.4']) await run('place', args, clients)
  const lastOp = () => (calls.at(-1)?.params.operations as Record<string, unknown>[])[0]
  placement = lastOp().placement as Record<string, unknown>
  assertEquals(placement.viewport, viewport)
  await run('mv', { workspace_id: 'ws_a', path: '/bar', parent: '/other' }, clients)
  assertEquals([lastOp().placement, lastOp().expect], [placement, { rev: 7 }])
})

Deno.test('text, mv, rename and set-prop build their operations from what they read', async () => {
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'ws.get_info') return { ok: true, epoch: 'ep_a' }
    if (method === 'doc.commit') return { status: 'accepted', commit_id: 'cm', seq: 3 }
    if (method === 'doc.list') return { ok: true, items: [{ entity_id: 'x1' }, { entity_id: 'x2' }] }
    if (method === 'doc.read' && params.as === 'meta') return { ok: true, entity_id: params.path === '/archive' ? 'archive' : 'notes' }
    if (method === 'doc.read' && (params.selector as { kind?: string } | undefined)?.kind === 'doc_key') {
      return { ok: true, entity_id: params.entity_id ?? 'draft', meta_rev: 7, struct_rev: 2, order_key: params.entity_id === 'x2' ? 'm' : 'c' }
    }
    if (method === 'doc.read') return { ok: true, entity_id: params.path === '/docs/notes' ? 'notes' : 'blk', content: { blocks: { b1: { hash: 'h1', struct_rev: 4 } }, key_revs: { 'p:config.label': 5 } } }
    throw new Error(method)
  })
  const appended = await run('text', { workspace_id: 'ws_a', action: 'append', doc: '/docs/notes', text: '# Done\n\n- a\n- b' }, clients)
  const insert = (calls.at(-1)?.params.operations as Record<string, unknown>[])[0]
  assertEquals([insert.op, insert.entity_id, insert.position, (insert.blocks as { type: string }[]).map((b) => b.type), (appended.blocks as string[]).length], ['richtext.insert_blocks', 'notes', { end: true }, ['heading', 'bullet_list'], 2])
  await run('text', { workspace_id: 'ws_a', action: 'replace', doc: '/docs/notes', block: 'b1', text: 'new' }, clients)
  const replace = (calls.at(-1)?.params.operations as Record<string, unknown>[])[0]
  assertEquals([replace.op, replace.block_id, replace.expect, (replace.node as { attrs: { block_id: string } }).attrs.block_id], ['richtext.replace_block', 'b1', { hash: 'h1' }, 'b1'])
  await run('text', { workspace_id: 'ws_a', action: 'rm', doc: '/docs/notes', block: 'b1' }, clients)
  assertEquals(calls.at(-1)?.params.operations, [{ op: 'richtext.delete_blocks', entity_id: 'notes', blocks: [{ block_id: 'b1', expect: { hash: 'h1', struct_rev: 4 } }] }])
  await assertRejects(() => run('text', { workspace_id: 'ws_a', action: 'rm', doc: '/docs/notes', block: 'b9' }, clients), 'NOT_FOUND')
  await assertRejects(() => run('text', { workspace_id: 'ws_a', action: 'append', doc: '/docs/notes' }, clients), 'AIWS_USAGE')
  await run('mv', { workspace_id: 'ws_a', path: '/data/draft', parent: '/archive' }, clients)
  const moved = (calls.at(-1)?.params.operations as Record<string, unknown>[])[0]
  assertEquals([moved.op, moved.entity_id, moved.new_parent_id, moved.expect, (moved.order_key as string) > 'm'], ['tree.move', 'draft', 'archive', { rev: 2 }, true])
  await run('rename', { workspace_id: 'ws_a', path: '/data/draft', name: 'final' }, clients)
  assertEquals(calls.at(-1)?.params.operations, [{ op: 'entity.rename', entity_id: 'draft', name: 'final', expect: { rev: 7 } }])
  await run('rename', { workspace_id: 'ws_a', path: '/data/draft', auto: true }, clients)
  assertEquals((calls.at(-1)?.params.operations as Record<string, unknown>[])[0].name, null)
  await assertRejects(() => run('rename', { workspace_id: 'ws_a', path: '/data/draft' }, clients), 'AIWS_USAGE')
  await run('set-prop', { workspace_id: 'ws_a', path: '/surfaces/board/kpi', key: 'config', props: '{"label":"Sales","color":null}' }, clients)
  assertEquals(calls.at(-1)?.params.operations, [{ op: 'entity.set_props', entity_id: 'blk', key: 'config', props: { label: 'Sales', color: null }, expect: { label: 5, color: 0 } }])
})

Deno.test('text takes a Block showing the rich text, and replace --all makes the whole text the Markdown, the same again on a rerun', async () => {
  const calls: RecordedCall[] = []
  const story = { ok: true, entity_id: 's1-i1-d', type_id: 'buckyos.richtext', content: {
    blocks: { 's1-i1': { hash: 'h1', struct_rev: 4 }, x2: { hash: 'h2', struct_rev: 5 }, li: { hash: 'h3', struct_rev: 5 } },
    content: { type: 'doc', content: [{ type: 'paragraph', attrs: { block_id: 's1-i1' } }, { type: 'bullet_list', attrs: { block_id: 'x2' }, content: [{ type: 'list_item', attrs: { block_id: 'li' } }] }] },
  } }
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'ws.get_info') return { ok: true, epoch: 'ep_a' }
    if (method === 'doc.commit') return { status: 'accepted', commit_id: 'cm', seq: 3 }
    if (method === 'doc.read' && params.entity_id === 's1-i1') return params.as === 'meta' ? { ok: true, entity_id: 's1-i1', type_id: 'buckyos.cell' } : { ok: true, entity_id: 's1-i1', type_id: 'buckyos.cell', content: { payload: { view: { type: 'richtext' }, source_ref: { entity_id: 's1-i1-d' } } } }
    if (method === 'doc.read' && params.entity_id === 'shape') return { ok: true, entity_id: 'shape', type_id: 'buckyos.cell', content: { payload: { view: { type: 'shape' } } } }
    if (method === 'doc.read' && params.entity_id === 's1-i1-d') return params.as === 'meta' ? { ok: true, entity_id: 's1-i1-d', type_id: 'buckyos.richtext' } : story
    throw new Error(`${method} ${JSON.stringify(params)}`)
  })
  const ops = () => calls.findLast((c) => c.method === 'doc.commit')!.params.operations as Record<string, unknown>[]
  // the Block's id reaches the rich text it shows
  await run('text', { workspace_id: 'ws_a', action: 'append', doc: 's1-i1', text: 'more' }, clients)
  assertEquals([ops()[0].op, ops()[0].entity_id], ['richtext.insert_blocks', 's1-i1-d'])
  await run('text', { workspace_id: 'ws_a', action: 'replace', doc: 's1-i1', block: 's1-i1', text: '**Headline**' }, clients)
  assertEquals([ops()[0].op, ops()[0].entity_id, ops()[0].block_id], ['richtext.replace_block', 's1-i1-d', 's1-i1'])
  // --all: the first top-level block takes the first Markdown block, the other top-level blocks go, the rest follows it
  const answer = await run('text', { workspace_id: 'ws_a', action: 'replace', doc: 's1-i1', all: true, text: '**Headline**\n\nTwo sentences.\n\n[Original ↗](https://example.com) · example.com' }, clients)
  const [replace, remove, insert] = ops()
  assertEquals([replace.op, replace.block_id, replace.expect, (replace.node as { attrs: { block_id: string } }).attrs.block_id], ['richtext.replace_block', 's1-i1', { hash: 'h1' }, 's1-i1'])
  assertEquals(remove, { op: 'richtext.delete_blocks', entity_id: 's1-i1-d', blocks: [{ block_id: 'x2', expect: { hash: 'h2', struct_rev: 5 } }] })
  assertEquals([insert.op, insert.position, (insert.blocks as unknown[]).length, ops().length], ['richtext.insert_blocks', { after: 's1-i1' }, 2, 3])
  assertEquals([(answer.blocks as string[]).length, (answer.blocks as string[])[0], answer.doc], [3, 's1-i1', 's1-i1-d'])
  await assertRejects(() => run('text', { workspace_id: 'ws_a', action: 'replace', doc: 's1-i1', block: 's1-i1', all: true, text: 'x' }, clients), 'AIWS_USAGE')
  await assertRejects(() => run('text', { workspace_id: 'ws_a', action: 'replace', doc: 's1-i1', text: 'x' }, clients), 'INVALID_ARGUMENT')
  await assertRejects(() => run('text', { workspace_id: 'ws_a', action: 'replace', doc: 'shape', all: true, text: 'x' }, clients), 'AIWS_USAGE')
})

// a paper workspace: /surfaces/AI 芯片/2026-11/早报 (a flow page) and /surfaces/看板 (a free canvas)
const OUTLINE = {
  ok: true, epoch: 'ep_a', head_seq: 40,
  entities: [
    { entity_id: 'surfaces', type_id: 'buckyos.container', parent_id: 'root', order_key: 'b', kind: 'surfaces' },
    { entity_id: 'canvas-content', type_id: 'buckyos.container', parent_id: 'root', order_key: 'c', kind: 'folder' },
    { entity_id: 'topic', type_id: 'buckyos.container', parent_id: 'surfaces', order_key: 'a', kind: 'folder', title: 'AI 芯片', life_rev: 1 },
    { entity_id: 'month', type_id: 'buckyos.container', parent_id: 'topic', order_key: 'a', kind: 'folder', title: '2026-11', life_rev: 2 },
    { entity_id: 'issue', type_id: 'buckyos.container', parent_id: 'month', order_key: 'a', kind: 'surface', layout: { mode: 'flow' }, content_folder_id: 'issue-content', title: '早报', life_rev: 3 },
    { entity_id: 'hd', type_id: 'buckyos.cell', parent_id: 'issue', order_key: 'a', source_id: 'hd-d' },
    { entity_id: 'lead', type_id: 'buckyos.cell', parent_id: 'issue', order_key: 'b', source_id: 'lead-d', life_rev: 6 },
    { entity_id: 'sticky', type_id: 'buckyos.cell', parent_id: 'issue', order_key: 'c', source_id: 'n2' },
    { entity_id: 'gone', type_id: 'buckyos.cell', parent_id: 'issue', order_key: 'd', deleted: true },
    { entity_id: 'board', type_id: 'buckyos.container', parent_id: 'surfaces', order_key: 'b', kind: 'surface', layout: { mode: 'free' }, content_folder_id: 'board-content', title: '看板' },
    { entity_id: 'k1', type_id: 'buckyos.cell', parent_id: 'board', order_key: 'a', placement: { x: 40, y: 40, w: 300, h: 200 } },
    { entity_id: 'issue-content', type_id: 'buckyos.container', parent_id: 'canvas-content', order_key: 'a', kind: 'folder', life_rev: 3 },
    { entity_id: 'hd-d', type_id: 'buckyos.richtext', parent_id: 'issue-content', order_key: 'a' },
    { entity_id: 'lead-d', type_id: 'buckyos.richtext', parent_id: 'issue-content', order_key: 'b', name: '导语', life_rev: 6 },
    { entity_id: 'n2', type_id: 'buckyos.annotation', parent_id: 'issue-content', order_key: 'c' },
    { entity_id: 'board-content', type_id: 'buckyos.container', parent_id: 'canvas-content', order_key: 'b', kind: 'folder' },
  ],
}

const committed = (calls: RecordedCall[]) => (calls.findLast((c) => c.method === 'doc.commit')?.params.operations ?? []) as Record<string, unknown>[]

Deno.test('ws-ensure maps onto ws.ensure', async () => {
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (_method, params) => ({ ok: true, workspace_id: 'ws_p', name: params.name, title: params.title ?? params.name, epoch: 'e', head_seq: 1, created: true }))
  assertEquals(parseCommandArgs(createRegistry().get('aiws', 'ws-ensure'), ['paper-reading', '--title', '阅读画报'], undefined).input, { name: 'paper-reading', title: '阅读画报' })
  const made = await run('ws-ensure', { name: 'paper-reading', title: '阅读画报' }, clients)
  assertEquals([calls[0].method, calls[0].params, made.workspace_id, made.created], ['ws.ensure', { name: 'paper-reading', title: '阅读画报' }, 'ws_p', true])
  await run('ws-ensure', { name: 'paper-work' }, clients)
  assertEquals(calls[1].params, { name: 'paper-work' })
  await assertRejects(() => run('ws-ensure', {}, clients), 'INVALID_ARGUMENT')
})

Deno.test('new makes a folder or a canvas after the last child; a chosen id made before is answered, not written again', async () => {
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'doc.outline') return OUTLINE
    if (method === 'doc.resolve') return { ok: true, reference: { entity_id: 'topic' }, path: params.path }
    if (method === 'ws.get_info') return { ok: true, epoch: 'ep_a' }
    if (method === 'doc.commit') return { status: 'accepted', commit_id: 'cm', seq: 41 }
    if (method === 'doc.read') return { ok: true, entity_id: params.entity_id, path: `/surfaces/AI 芯片/${params.entity_id}` }
    throw new Error(method)
  })
  assertEquals(parseCommandArgs(createRegistry().get('aiws', 'new'), ['/surfaces/AI 芯片', '--folder', '--title', '2026-12', '--id', 'ai-2612', '--workspace', 'ws_a'], undefined).input,
    { parent: '/surfaces/AI 芯片', folder: true, title: '2026-12', id: 'ai-2612', workspace_id: 'ws_a' })
  const folder = await run('new', { workspace_id: 'ws_a', parent: '/surfaces/AI 芯片', folder: true, title: '2026-12', id: 'ai-2612' }, clients)
  assertEquals(committed(calls), [{ op: 'entity.create', entity_id: 'ai-2612', type_id: 'buckyos.container', parent_id: 'topic', order_key: 'a0000001', payload: { kind: 'folder', title: '2026-12' } }])
  assertEquals([folder.created, folder.entity_id, folder.kind, folder.path, folder.seq], [true, 'ai-2612', 'folder', '/surfaces/AI 芯片/ai-2612', 41])
  const canvas = await run('new', { workspace_id: 'ws_a', parent: 'topic', canvas: true, title: '赛季进展', id: 'season' }, clients)
  const [content, surface] = committed(calls)
  assertEquals([content.entity_id, content.parent_id, content.order_key, (content.payload as { surface_id: string }).surface_id], ['season-content', 'canvas-content', 'b0000001', 'season'])
  assertEquals([surface.entity_id, surface.parent_id, surface.payload], ['season', 'topic', { kind: 'surface', layout: { mode: 'flow' }, title: '赛季进展', content_folder_id: 'season-content' }])
  assertEquals([canvas.kind, canvas.content_folder_id], ['surface', 'season-content'])
  await run('new', { workspace_id: 'ws_a', parent: 'topic', canvas: true, title: '看板', layout: 'free' }, clients)
  assertEquals((committed(calls)[1].payload as { layout: unknown }).layout, { mode: 'free' })
  // the month folder an earlier run made: answered, nothing written; the same id as something else is a conflict
  calls.length = 0
  const again = await run('new', { workspace_id: 'ws_a', parent: 'topic', folder: true, title: '2026-11', id: 'month' }, clients)
  assertEquals([again.created, again.entity_id, again.path, calls.some((c) => c.method === 'doc.commit')], [false, 'month', '/surfaces/AI 芯片/month', false])
  await assertRejects(() => run('new', { workspace_id: 'ws_a', parent: 'topic', canvas: true, title: 'x', id: 'month' }, clients), 'INVALID_OPERATION')
  // usage errors come before anything is read
  calls.length = 0
  for (const bad of [{ folder: true, canvas: true }, {}, { folder: true, layout: 'free' }, { folder: true, id: 'Bad Id' }, { canvas: true, id: 'x'.repeat(60) }]) {
    await assertRejects(() => run('new', { workspace_id: 'ws_a', parent: 'topic', title: 't', ...bad }, clients), 'AIWS_USAGE')
  }
  assertEquals(calls.length, 0)
})

Deno.test('add puts a Block with data of its own on a canvas: Markdown or a referenced asset, after a Block, placed on a free canvas', async () => {
  const dir = await Deno.makeTempDir()
  await Deno.writeTextFile(`${dir}/lead.md`, '## 导语\n\n今天的要点')
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'doc.outline') return OUTLINE
    if (method === 'doc.resolve') return { ok: true, reference: { entity_id: params.path === '/surfaces/看板' ? 'board' : 'issue' } }
    if (method === 'ws.get_info') return { ok: true, epoch: 'ep_a' }
    if (method === 'asset.import_object') return { ok: true, object_id: params.obj_id, media_type: 'image/webp', size: 9, image: { width: 1200, height: 800 } }
    if (method === 'doc.commit') return { status: 'accepted', commit_id: 'cm', seq: 42 }
    throw new Error(method)
  })
  assertEquals(parseCommandArgs(createRegistry().get('aiws', 'add'), ['/surfaces/看板', '--richtext', 'lead.md', '--after', 'k1', '--id', 's1', '--workspace', 'ws_a'], undefined).input,
    { canvas: '/surfaces/看板', file: 'lead.md', after: 'k1', id: 's1', workspace_id: 'ws_a' })
  // rich text from a file right after `hd` on a flow page: no placement, between hd and lead; its data after the last in the content folder
  const text = await run('add', { workspace_id: 'ws_a', canvas: '/surfaces/AI 芯片/2026-11/早报', file: `${dir}/lead.md`, id: 's1', after: 'hd' }, clients)
  const [data, cell] = committed(calls)
  assertEquals([data.entity_id, data.type_id, data.parent_id, data.order_key], ['s1-d', 'buckyos.richtext', 'issue-content', 'c0000001'])
  assertEquals((data.payload as { content: { content: { type: string }[] } }).content.content.map((b) => b.type), ['heading', 'paragraph'])
  assertEquals(cell, { op: 'entity.create', entity_id: 's1', type_id: 'buckyos.cell', parent_id: 'issue', order_key: 'ai', payload: { view: { type: 'richtext' }, source_ref: { entity_id: 's1-d' } } })
  assertEquals([text.created, text.entity_id, text.data_id, text.seq], [true, 's1', 's1-d', 42])
  assertEquals(data.name, undefined)
  // --title names the data too, moved aside from a name the content folder holds
  await run('add', { workspace_id: 'ws_a', canvas: 'issue', text: '要点', title: '导语' }, clients)
  assertEquals(committed(calls).map((op) => [op.type_id, op.name, (op.payload as { title?: string }).title]), [['buckyos.richtext', '导语-2', undefined], ['buckyos.cell', undefined, '导语']])
  // a picture by its object id on a free canvas: staged, not uploaded; below what is there, at its proportions within 480
  const picture = await run('add', { workspace_id: 'ws_a', canvas: '/surfaces/看板', asset: 'cyfile:abc', title: '配图' }, clients)
  assertEquals(calls.find((c) => c.method === 'asset.import_object')?.params, { workspace_id: 'ws_a', obj_id: 'cyfile:abc' })
  const [asset, assetCell] = committed(calls)
  assertEquals([asset.type_id, asset.parent_id, asset.name, asset.payload], ['buckyos.asset-ref', 'board-content', '配图', { object_id: 'cyfile:abc', image: { width: 1200, height: 800 } }])
  assertEquals([assetCell.parent_id, assetCell.placement, assetCell.payload], ['board', { x: 40, y: 280, w: 480, h: 320 }, { view: { type: 'asset' }, source_ref: { entity_id: asset.entity_id }, title: '配图' }])
  assertEquals([picture.object_id, picture.media_type], ['cyfile:abc', 'image/webp'])
  // --at, inline Markdown; below a Block with --after
  await run('add', { workspace_id: 'ws_a', canvas: 'board', text: '**本周**', at: '100,600' }, clients)
  assertEquals(committed(calls)[1].placement, { x: 100, y: 600, w: 420, h: 220 })
  await run('add', { workspace_id: 'ws_a', canvas: 'board', text: 'x', after: 'k1' }, clients)
  assertEquals(committed(calls)[1].placement, { x: 40, y: 264, w: 420, h: 220 })
  // a Block an earlier run made is answered, nothing written
  calls.length = 0
  const again = await run('add', { workspace_id: 'ws_a', canvas: 'issue', text: 'x', id: 'lead' }, clients)
  assertEquals([again.created, again.entity_id, again.data_id, calls.some((c) => c.method === 'doc.commit')], [false, 'lead', 'lead-d', false])
  for (const bad of [{ text: 'x', asset: 'cyfile:a' }, {}, { text: 'x', after: 'hd', at: '1,2' }, { text: 'x', at: '1' }, { text: 'x', id: 'Nope' }]) {
    await assertRejects(() => run('add', { workspace_id: 'ws_a', canvas: 'issue', ...bad }, clients), 'AIWS_USAGE')
  }
  // a flow page takes no coordinates, --after names a Block of it, and a folder is no canvas
  await assertRejects(() => run('add', { workspace_id: 'ws_a', canvas: 'issue', text: 'x', at: '1,2' }, clients), 'AIWS_USAGE')
  await assertRejects(() => run('add', { workspace_id: 'ws_a', canvas: 'issue', text: 'x', after: 'k1' }, clients), 'AIWS_USAGE')
  await assertRejects(() => run('add', { workspace_id: 'ws_a', canvas: 'month', text: 'x' }, clients), 'AIWS_USAGE')
  assertEquals(calls.some((c) => c.method === 'doc.commit'), false)
})

Deno.test('rm deletes an entity with what is under it: a Block, a canvas with its content folder, a canvas folder deepest first; nothing to delete writes nothing', async () => {
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'doc.outline') return OUTLINE
    if (method === 'doc.resolve') {
      if (params.path === '/surfaces/AI 芯片/2026-11/早报') return { ok: true, reference: { entity_id: 'issue' } }
      return { ok: false, error: { code: 'NOT_FOUND', retryable: false, detail: 'path segment "x" not found' } }
    }
    if (method === 'ws.get_info') return { ok: true, epoch: 'ep_a' }
    if (method === 'doc.commit') {
      const [op] = params.operations as { entity_id: string }[]
      if (op.entity_id === 'lead-d') return { status: 'rejected', errors: [{ code: 'REFERENCE_BROKEN', detail: 'entity is still referenced', data: { referrers: [{ entity_id: 'lead', kind: 'bind', target: 'lead-d' }] } }] }
      return { status: 'accepted', commit_id: 'cm', seq: 43 }
    }
    throw new Error(method)
  })
  assertEquals(parseCommandArgs(createRegistry().get('aiws', 'rm'), ['/surfaces/AI 芯片/2026-11/早报', '--workspace', 'ws_a'], undefined).input, { path: '/surfaces/AI 芯片/2026-11/早报', workspace_id: 'ws_a' })
  // a Block: its own data goes with it on the service side
  const block = await run('rm', { workspace_id: 'ws_a', path: 'lead' }, clients)
  assertEquals([committed(calls), block], [[{ op: 'entity.delete', entity_id: 'lead', expect: { rev: 6 } }], { ok: true, status: 'accepted', commit_id: 'cm', seq: 43, deleted: true, entity_id: 'lead' }])
  // a canvas: its Blocks, then its content folder with what is in it (the sticky note's annotation too)
  await run('rm', { workspace_id: 'ws_a', path: '/surfaces/AI 芯片/2026-11/早报' }, clients)
  assertEquals(committed(calls), [
    { op: 'entity.delete', entity_id: 'issue', subtree: { delete: ['hd', 'lead', 'sticky'] }, expect: { rev: 3 } },
    { op: 'entity.delete', entity_id: 'issue-content', subtree: { delete: ['hd-d', 'lead-d', 'n2'] }, expect: { rev: 3 } },
  ])
  // a canvas folder goes only empty: the canvases in it first, then the folders, deepest first
  await run('rm', { workspace_id: 'ws_a', path: 'topic' }, clients)
  assertEquals(committed(calls).map((op) => [op.entity_id, 'subtree' in op]), [['issue', true], ['issue-content', true], ['month', false], ['topic', false]])
  // nothing to delete: a path that resolves nothing, an entity already gone
  calls.length = 0
  assertEquals(await run('rm', { workspace_id: 'ws_a', path: '/surfaces/x' }, clients), { ok: true, deleted: false, path: '/surfaces/x' })
  assertEquals(await run('rm', { workspace_id: 'ws_a', path: 'gone' }, clients), { ok: true, deleted: false, entity_id: 'gone' })
  assertEquals(calls.some((c) => c.method === 'doc.commit'), false)
  // data a Block still shows: the service's refusal with its referrers
  let details: Record<string, unknown> | undefined
  await assertRejects(() => run('rm', { workspace_id: 'ws_a', path: 'lead-d' }, clients).catch((error: unknown) => { details = (error as { details?: Record<string, unknown> }).details; throw error }), 'REFERENCE_BROKEN')
  assertEquals(((details?.data as { errors: { data: { referrers: unknown[] } }[] }).errors[0].data.referrers).length, 1)
})

Deno.test('notes lists the comments and sticky notes of the canvases under a path, with their Block and times, since a time', async () => {
  const at = (seq: number) => `2026-11-30T0${seq % 10}:00:00.000Z`
  const annotations = [
    { entity_id: 'n1', life_rev: 30, content_rev: 35, created_by: 'alice', content: { payload: { target: { entity_id: 'lead-d', selector: { kind: 'richtext_block', block_id: 'b1' } }, kind: 'note', body: '多写点', author: 'alice', context: { quote: { exact: '要点' } } }, anchor: { state: 'resolved', level: 'range' } } },
    { entity_id: 'n2', life_rev: 38, content_rev: 38, content: { payload: { kind: 'note', body: '下期看英伟达', author: 'bob', author_name: 'Bob' }, anchor: { state: 'resolved', level: 'none' } } },
    { entity_id: 'n3', life_rev: 5, content_rev: 5, content: { payload: { target: { entity_id: 'gone' }, kind: 'note', body: '旧的', author: 'alice' }, anchor: { state: 'target_deleted', level: 'entity' } } },
  ]
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'doc.outline') return OUTLINE
    if (method === 'doc.resolve') return { ok: true, reference: { entity_id: params.path === '/surfaces' ? 'surfaces' : 'issue' } }
    if (method === 'doc.list_annotations') return { ok: true, head_seq: 40, annotations: params.parent_id === 'issue-content' ? annotations : [] }
    if (method === 'doc.get_changes') {
      if (Number(params.after_seq) < 9) return { ok: false, error: { code: 'BASE_TOO_OLD', detail: 'history below seq 9 is no longer available' } }
      return { ok: true, epoch: 'ep_a', changes: [29, 30, 35, 38].filter((s) => s > Number(params.after_seq)).map((seq) => ({ seq, accepted_at: at(seq), touched: [] })), more: false }
    }
    throw new Error(method)
  })
  const all = await run('notes', { workspace_id: 'ws_a', path: '/surfaces' }, clients)
  const listed = calls.filter((c) => c.method === 'doc.list_annotations').map((c) => c.params)
  assertEquals(listed.map((p) => p.parent_id), ['issue-content', 'board-content'])
  assertEquals((listed[0].target_ids as string[]).sort(), ['hd', 'hd-d', 'issue', 'lead', 'lead-d', 'n2', 'sticky'])
  assertEquals(calls.filter((c) => c.method === 'doc.get_changes').map((c) => [c.params.epoch, c.params.after_seq, c.params.filter]), [['ep_a', 4, { detail: 'touched' }], ['ep_a', 29, { detail: 'touched' }]])
  assertEquals(all.notes, [
    { entity_id: 'n1', reply_to: null, replies: 0, kind: 'comment', canvas: 'issue', block: 'lead', body: '多写点', author: 'alice', target: { entity_id: 'lead-d', selector: { kind: 'richtext_block', block_id: 'b1' } }, quote: '要点', anchor: 'resolved', created_at: Date.parse(at(30)), updated_at: Date.parse(at(35)) },
    { entity_id: 'n2', reply_to: null, replies: 0, kind: 'sticky_note', canvas: 'issue', block: 'sticky', body: '下期看英伟达', author: 'bob', author_name: 'Bob', created_at: Date.parse(at(38)), updated_at: Date.parse(at(38)) },
    { entity_id: 'n3', reply_to: null, replies: 0, kind: 'comment', canvas: 'issue', block: null, body: '旧的', author: 'alice', target: { entity_id: 'gone' }, anchor: 'target_deleted', created_at: null, updated_at: null },
  ])
  // one canvas; --since keeps what was made or changed after it
  calls.length = 0
  const recent = await run('notes', parseCommandArgs(createRegistry().get('aiws', 'notes'), ['/surfaces/AI 芯片/2026-11/早报', '--since', String(Date.parse(at(35))), '--workspace', 'ws_a'], undefined).input, clients)
  assertEquals([(recent.notes as { entity_id: string }[]).map((n) => n.entity_id), calls.filter((c) => c.method === 'doc.list_annotations').length], [['n2'], 1])
})

Deno.test('controls takes its kind only for describe', () => {
  const command = createRegistry().get('aiws', 'controls')
  assertEquals(parseCommandArgs(command, ['list'], undefined).input, { action: 'list' })
  assertEquals(parseCommandArgs(command, ['describe', 'mindmap'], undefined).input, { action: 'describe', kind: 'mindmap' })
})

Deno.test('the executor protocol maps onto proc.* with the attempt and the service answers as they are', async () => {
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'proc.claim') return { ok: true, run_id: params.run_id, attempt: 1, run_token: 'rt_x', lease_ms: 90000, stage: { kind: 'model', tools: [] } }
    if (method === 'proc.heartbeat') return { ok: true, lease_until: 'later' }
    if (method === 'proc.tool') return { ok: true, status: 'ok', text: 'profile' }
    if (method === 'proc.report') return { ok: true, state: 'validating' }
    if (method === 'proc.rollback') return params.confirm ? { ok: true, status: 'accepted', commit: { commit_id: 'c_9', seq: 9 }, record: { id: 'rb_1', action: 'rollback' } } : { ok: true, status: 'needs_confirm', lost: [{ entity_id: 'sum', what: 'edited' }], hidden_lost: 0 }
    throw new Error(`unexpected method ${method}`)
  })
  const claimed = await run('run-claim', { workspace_id: 'ws_a', run_id: 'run_1', claim_token: 'ct_1' }, clients)
  assertEquals(claimed.attempt, 1)
  assertEquals(calls[0].service, 'aiworkspace')
  assertEquals((calls[0].params.executor as { kind: string }).kind, 'agent')
  await run('run-heartbeat', { workspace_id: 'ws_a', run_id: 'run_1', attempt: 1, phase: 'reading' }, clients)
  assertEquals(calls[1].params, { workspace_id: 'ws_a', run_id: 'run_1', attempt: 1, progress: { phase: 'reading' } })
  const answer = await run('run-tool', { workspace_id: 'ws_a', run_id: 'run_1', attempt: 1, name: 'ws_profile', args: '{"target":"@B1"}' }, clients)
  assertEquals(answer.status, 'ok')
  assertEquals(calls[2].params, { workspace_id: 'ws_a', run_id: 'run_1', attempt: 1, name: 'ws_profile', args: { target: '@B1' } })
  await run('run-report', { workspace_id: 'ws_a', run_id: 'run_1', attempt: 1, finished: true }, clients)
  assertEquals(calls[3].params, { workspace_id: 'ws_a', run_id: 'run_1', attempt: 1, finished: true })
  await run('run-report', { workspace_id: 'ws_a', run_id: 'run_1', attempt: 1, error: 'no data' }, clients)
  assertEquals(calls[4].params.error, { code: 'EXECUTOR_FAILED', detail: 'no data' })
  // what the Agent's own model loop used goes into the run's record as it is, with the outcome or the failure
  const report = createRegistry().get('aiws', 'run-report')
  const usage = parseCommandArgs(report, ['--workspace', 'ws_a', '--run', 'run_1', '--attempt', '1', '--finished', '--model', 'gpt-6-astra', '--input-tokens', '12340', '--output-tokens', '1205', '--calls', '7'], undefined).input
  await run('run-report', usage, clients)
  assertEquals(calls[5].params, { workspace_id: 'ws_a', run_id: 'run_1', attempt: 1, finished: true, usage: { model: 'gpt-6-astra', input_tokens: 12340, output_tokens: 1205, calls: 7 } })
  await run('run-report', { workspace_id: 'ws_a', run_id: 'run_1', attempt: 1, error: 'no data', calls: 2 }, clients)
  assertEquals([calls[6].params.error, calls[6].params.usage], [{ code: 'EXECUTOR_FAILED', detail: 'no data' }, { calls: 2 }])
  // a rollback first says what later changes it would lose; --confirm goes ahead
  const asked = await run('run-rollback', { workspace_id: 'ws_a', run_id: 'run_1' }, clients)
  assertEquals([calls[7].method, calls[7].params, asked.status], ['proc.rollback', { workspace_id: 'ws_a', run_id: 'run_1' }, 'needs_confirm'])
  const done = await run('run-rollback', parseCommandArgs(createRegistry().get('aiws', 'run-rollback'), ['--workspace', 'ws_a', '--run', 'run_1', '--confirm'], undefined).input, clients)
  assertEquals([calls[8].params, done.status], [{ workspace_id: 'ws_a', run_id: 'run_1', confirm: true }, 'accepted'])
})

Deno.test('a service failure becomes a tool error carrying its code', async () => {
  const clients = clientsFor([], () => ({ ok: false, error: { code: 'RUN_REVOKED', detail: 'the run was cancelled' } }))
  let code: string | undefined
  await assertRejects(() => run('run-heartbeat', { workspace_id: 'ws_a', run_id: 'run_1', attempt: 1 }, clients).catch((error: unknown) => { code = (error as { code?: string }).code; throw error }))
  assertEquals(code, 'RUN_REVOKED')
})

Deno.test('allowing commands pins the revision and only the reviewed preview token starts a run', async () => {
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method) => {
    if (method === 'macro.commands') {
      return {
        ok: true, revision: 'rev_1', commands: [{ name: 'gh', line: 'gh' }, { name: 'tool', line: 'python3 tool.py' }],
        macros: [
          { wish_id: 'new', draft_digest: 'd1', release: null, draft: { missing: ['gh'] } },
          { wish_id: 'more', draft_digest: 'd2', release: {}, draft: { missing: ['tool'] } },
          { wish_id: 'done', draft_digest: 'd3', release: {}, outdated: true, draft: { missing: [] } },
        ],
      }
    }
    if (method === 'macro.get') return { ok: true, versions: [{ release_id: 'mr_2', version: 2 }] }
    if (method === 'macro.prepare') return { ok: true, ready: true, confirm_token: 'cf_1', problems: [] }
    if (method === 'proc.start') return { ok: true, run_id: 'run_1', state: 'queued' }
    if (method === 'proc.get') return { ok: true, run_id: 'run_1', state: 'succeeded' }
    return { ok: true, method }
  })
  const parse = (...args: string[]) => parseCommandArgs(createRegistry().get('aiws', 'macro'), [...args, '--workspace', 'ws_a'], undefined).input
  const last = () => [calls.at(-1)?.method, calls.at(-1)?.params]
  const invoke = (...args: string[]) => run('macro', parse(...args), clients)
  await invoke('commands')
  assertEquals(last(), ['macro.commands', { workspace_id: 'ws_a' }])
  await invoke('set-commands', '--revision', 'rev_1', '--commands', '[{"name":"gh","line":""}]')
  assertEquals(last(), ['macro.set_commands', { workspace_id: 'ws_a', revision: 'rev_1', commands: [{ name: 'gh', line: '' }] }])
  await invoke('allow', '--revision', 'rev_1', '--names', 'gh, tool, bucket.ls', '--agent', 'jarvis')
  assertEquals(last(), ['macro.grant', {
    workspace_id: 'ws_a', revision: 'rev_1', agent: 'jarvis',
    commands: [{ name: 'gh', line: 'gh' }, { name: 'tool', line: 'python3 tool.py' }, { name: 'bucket.ls', line: 'bucket.ls' }],
    macros: [{ wish_id: 'new', draft_digest: 'd1' }, { wish_id: 'more', draft_digest: 'd2' }],
  }])
  await invoke('allow', '--revision', 'rev_1', '--names', 'none')
  assertEquals(last(), ['macro.grant', { workspace_id: 'ws_a', revision: 'rev_1', commands: [] }])
  await invoke('publish', 'w', '--draft-digest', 'src', '--open-to', 'bob, @dev')
  assertEquals(last(), ['macro.publish', { workspace_id: 'ws_a', wish_id: 'w', draft_digest: 'src', open: true, subjects: ['bob', '@dev'] }])
  await invoke('publish', 'w', '--open-to', 'nobody')
  assertEquals((last()[1] as Record<string, unknown>).subjects, [])
  await invoke('open', 'w', '--open-to', 'bob')
  assertEquals(last(), ['macro.open', { workspace_id: 'ws_a', release_id: 'mr_2', subjects: ['bob'] }])
  await invoke('schedule', 'w', '--every', 'off')
  assertEquals(last(), ['macro.schedule', { workspace_id: 'ws_a', wish_id: 'w' }])
  await invoke('schedule', 'w', '--every', '900', '--runtime', 'rt_1')
  assertEquals([calls.at(-1)?.method, calls.at(-1)?.params.every_secs, calls.at(-1)?.params.runtime], ['macro.schedule', 900, 'rt_1'])
  await invoke('trial', 'w', '--draft-digest', 'src')
  assertEquals(calls.at(-1)?.params.trial, { draft_digest: 'src' })
  const preview = await invoke('run', 'w', '--params', '{"todo":"t1"}', '--runtime', 'rt_1')
  assertEquals([calls.at(-1)?.method, calls.at(-1)?.params.params, calls.at(-1)?.params.runtime], ['macro.prepare', { todo: 't1' }, 'rt_1'])
  const before = calls.length
  for (const args of [
    ['grant', '--grants', '[]'], ['allow', '--revision', 'rev_1'], ['set-commands', '--commands', '[]'], ['publish', 'w', '--bindings', '{}'], ['devices'], ['targets', 'w'],
    ['run', 'w', '--on', 'dev=rt_1'], ['run', 'w', '--yes'], ['run', 'w', '--confirm-token', 'cf_1'],
    ['run', 'w', '--confirm-token', 'cf_1', '--yes', '--params', '{}'], ['run', 'w', '--confirm-token', 'cf_1', '--yes', '--runtime', 'rt_1'],
  ]) await assertRejects(() => invoke(...args))
  assertEquals(calls.length, before)
  const started = await invoke('run', 'w', '--confirm-token', String(preview.confirm_token), '--yes')
  assertEquals(started.state, 'succeeded')
  assertEquals(calls.slice(before).map(c => c.method), ['proc.start', 'proc.get'])
  assertEquals((calls[before].params.params as Record<string, unknown>).execution, { mode: 'delegated', confirm_token: 'cf_1' })
  await invoke('retry-write', '--run', 'run_1', '--overwrite')
  assertEquals(last(), ['proc.retry_write', { workspace_id: 'ws_a', run_id: 'run_1', overwrite: true }])
})

Deno.test('Block-controls: the catalogue, import from an outline file and export dispatch to control.*', async () => {
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'control.list') return { ok: true, controls: [{ kind: 'mindmap', summary: 'A tree of ideas' }] }
    if (method === 'control.describe') return { ok: true, control: { kind: params.kind, agent: '# mindmap' } }
    if (method === 'control.import') return { ok: true, container_id: 'm1', nodes: 3 }
    if (method === 'control.export') return { ok: true, kind: 'mindmap', format: params.format, text: '- Root\n  - A\n' }
    throw new Error(method)
  })
  assertEquals((await run('controls', { action: 'list' }, clients)).controls, [{ kind: 'mindmap', summary: 'A tree of ideas' }])
  assertEquals(((await run('controls', { action: 'describe', kind: 'mindmap' }, clients)).control as Record<string, unknown>).agent, '# mindmap')
  const dir = await Deno.makeTempDir()
  await Deno.writeTextFile(`${dir}/plan.opml`, '<opml version="2.0"><body><outline text="Root"/></body></opml>')
  await run('import', { workspace_id: 'ws', parent_id: 'sf', file: `${dir}/plan.opml`, at: '10,20' }, clients)
  assertEquals(calls.at(-1)?.params, { workspace_id: 'ws', parent_id: 'sf', kind: 'mindmap', format: 'opml', text: '<opml version="2.0"><body><outline text="Root"/></body></opml>', at: { x: 10, y: 20 } })
  const written = await run('export', { workspace_id: 'ws', entity_id: 'm1', out: `${dir}/plan.md` }, clients)
  assertEquals(written, { ok: true, format: 'markdown', kind: 'mindmap', path: `${dir}/plan.md` })
  assertEquals(await Deno.readTextFile(`${dir}/plan.md`), '- Root\n  - A\n')
  await assertRejects(() => run('controls', { action: 'show' }, clients))
})

function clientsFor(
  calls: RecordedCall[],
  response: (method: string, params: Record<string, unknown>) => unknown,
): ServiceClientRegistry {
  return {
    call: <T>(service: string, method: string, params: Record<string, unknown>, _options: RpcCallOptions) => {
      calls.push({ service, method, params })
      try {
        return Promise.resolve(response(method, params) as T)
      } catch (error) {
        return Promise.reject(error)
      }
    },
  } as unknown as ServiceClientRegistry
}

async function run(verb: string, input: Record<string, unknown>, clients: ServiceClientRegistry): Promise<Record<string, unknown>> {
  const command = createRegistry().get('aiws', verb)
  const context = createMockCommandContext({
    command,
    config: testConfig(),
    configStore: new ConfigStore('/tmp/buckyos-tool-aiws-test'),
    clients,
    traceId: 'aiws-test',
  })
  context.deadline = Date.now() + 10_000
  return await command.handler(context, input) as Record<string, unknown>
}

Deno.test('extension control verbs: registered, and library / ext-import map onto ext.*', async () => {
  const registry = createRegistry()
  for (const [verb, level] of [['build', 'write'], ['pull', 'write'], ['ext-export', 'write'], ['library', 'write'], ['ext-import', 'write']]) {
    assertEquals(registry.describe('aiws', verb).access, { mode: 'fixed', level })
  }
  assertEquals(parseCommandArgs(registry.get('aiws', 'build'), ['/home/alice/AI Workspace/Demo/controls/kpi', '--workspace', 'ws_a', '--dry-run'], undefined).input, {
    dir: '/home/alice/AI Workspace/Demo/controls/kpi', workspace_id: 'ws_a', dry_run: true,
  })
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method) => {
    if (method === 'ext.list_library') return { ok: true, packages: [] }
    if (method === 'ext.import') return { ok: true, status: 'accepted', controls: [{ action: 'created' }] }
    if (method === 'ext.uninstall') return { ok: false, error: { code: 'NOT_FOUND', detail: 'not in your library' } }
    throw new Error(method)
  })
  assertEquals((await run('library', { action: 'list' }, clients)).packages, [])
  await run('ext-import', { workspace_id: 'ws_a', items: 'kpi.alice.bns.did#did:bns:alice#kpi, other#did:bns:bob#gauge' }, clients)
  assertEquals(calls.at(-1)?.params, { workspace_id: 'ws_a', items: [{ pkg_id: 'kpi.alice.bns.did', ident: 'did:bns:alice#kpi' }, { pkg_id: 'other', ident: 'did:bns:bob#gauge' }] })
  await assertRejects(() => run('ext-import', { workspace_id: 'ws_a', items: 'no-ident' }, clients))
  let code: string | undefined
  await assertRejects(() => run('library', { action: 'remove', target: 'x' }, clients).catch((error: unknown) => { code = (error as { code?: string }).code; throw error }))
  assertEquals(code, 'NOT_FOUND')
})

Deno.test('library install / remove: an Agent of an administrator below high risk; a high-risk package goes to the owner', async () => {
  const dir = await Deno.makeTempDir()
  await Deno.writeFile(`${dir}/clock.pikg`, new Uint8Array([0x50, 0x4b, 0x03, 0x04]))
  const puts: string[] = []
  const original = globalThis.fetch
  globalThis.fetch = ((input: RequestInfo | URL) => {
    puts.push(String(input))
    return Promise.resolve(new Response('{}', { status: 200 }))
  }) as typeof fetch
  const high = { code: 'PERMISSION_DENIED', detail: '[install:password_required] clock-pack.alice.bns.did 1.0.0 is high risk (security level unsigned, from message): an Agent does not install or remove it for alice; ask alice to confirm with their password', data: { install: 'password_required', owner: 'alice', risk_level: 'high' } }
  const calls: RecordedCall[] = []
  let installs = 0
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'ext.list_library') return { ok: true, owner: 'alice', packages: [] }
    if (method === 'ext.install') return installs++ === 0 ? { ok: false, error: high } : { ok: true, action: 'installed', pkg_id: 'clock-pack.alice.bns.did', record: { approved_by: 'alice', acting_agent: 'did:agent:paper' } }
    if (method === 'ext.uninstall') return params.pkg_id === 'reader' ? { ok: false, error: { code: 'PERMISSION_DENIED', detail: 'a read-only agent cannot change its owner\'s library' } } : { ok: false, error: { ...high, detail: '[install:password_required] x was installed as high risk: an Agent does not install or remove it for alice; ask alice to confirm with their password' } }
    throw new Error(method)
  })
  const command = createRegistry().get('aiws', 'library')
  const context = Object.assign(createMockCommandContext({ command, config: testConfig(), configStore: new ConfigStore('/tmp/buckyos-tool-aiws-test'), clients, traceId: 'aiws-test' }),
    { session: { ensureValid: () => Promise.resolve({ token: 'tok' }) } }) as ReturnType<typeof createMockCommandContext>
  context.deadline = Date.now() + 10_000
  const fail = async (input: Record<string, unknown>) => {
    let error: { code?: string; message?: string; exitCode?: number; details?: Record<string, unknown> } | undefined
    await assertRejects(() => (command.handler(context, input) as Promise<unknown>).catch((e: unknown) => { error = e as typeof error; throw e }))
    return error!
  }
  try {
    const refused = await fail({ action: 'install', target: `${dir}/clock.pikg`, source: 'message', referrer: 'did:bns:carol' })
    assertEquals([refused.code, refused.exitCode, (refused.details?.data as Record<string, unknown>).risk_level], ['PASSWORD_REQUIRED', 4, 'high'])
    assertEquals(refused.message?.startsWith('[install:password_required] '), true)
    assertEquals(refused.message?.includes('Hand the package to alice') && refused.message.includes('clock.pikg'), true)
    const sent = calls.at(-1)?.params as Record<string, unknown>
    assertEquals([sent.mode, sent.source], ['dev', { kind: 'message', referrer: 'did:bns:carol' }])
    assertEquals((sent.pikg as Record<string, unknown>).bucket_id, 'user/aiworkspace/alice/exports')
    assertEquals(puts.length, 1)
    const installed = await command.handler(context, { action: 'install', target: `${dir}/clock.pikg` }) as Record<string, unknown>
    assertEquals((installed.record as Record<string, unknown>).acting_agent, 'did:agent:paper')
    assertEquals((calls.at(-1)?.params as Record<string, unknown>).source, undefined)
    const removal = await fail({ action: 'remove', target: 'x' })
    assertEquals([removal.code, removal.message?.includes('Ask alice to remove x')], ['PASSWORD_REQUIRED', true])
    assertEquals((await fail({ action: 'remove', target: 'reader' })).code, 'PERMISSION_DENIED')
    assertEquals((await fail({ action: 'install', target: `${dir}/clock.pikg`, referrer: 'did:bns:carol' })).code, 'AIWS_USAGE')
  } finally {
    globalThis.fetch = original
  }
})

Deno.test('a build failure carries the service diagnostics in the error details', async () => {
  const diagnostics = [{ file: 'component.json', line: 3, col: 2, severity: 'error', message: 'expected value' }]
  const clients = clientsFor([], () => ({ ok: false, error: { code: 'BUILD_FAILED', detail: 'the control does not build', data: { diagnostics } } }))
  const command = createRegistry().get('aiws', 'ext-import')
  const context = createMockCommandContext({ command, config: testConfig(), configStore: new ConfigStore('/tmp/buckyos-tool-aiws-test'), clients, traceId: 'aiws-test' })
  context.deadline = Date.now() + 10_000
  let details: Record<string, unknown> | undefined
  await assertRejects(() => (command.handler(context, { workspace_id: 'ws', items: 'p#did:bns:a#k' }) as Promise<unknown>).catch((error: unknown) => { details = (error as { details?: Record<string, unknown> }).details; throw error }))
  assertEquals((details?.data as { diagnostics: unknown[] }).diagnostics, diagnostics)
})

Deno.test('build and pull work on a local folder: files inline, the base kept in .aiws-build.json', async () => {
  const dir = await Deno.makeTempDir()
  await Deno.writeTextFile(`${dir}/component.json`, '{"manifest_version":1}')
  await Deno.writeTextFile(`${dir}/declarative.json`, '{"items":[]}')
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'ext.build') return { ok: true, status: 'accepted', def_entity_id: 'def1', def_rev: 7, dir_rev: 7, ident: 'did:bns:a#k', controls: [] }
    if (method === 'ext.export') return { ok: true, controls: [{ entity_id: params.entity_ids && 'def1', ident: 'did:bns:a#k', def_rev: 7, dir_rev: 7, files: [{ name: 'component.json', text: '{}' }] }] }
    throw new Error(method)
  })
  await run('build', { workspace_id: 'ws_a', dir, id_seed: 'conference' }, clients)
  assertEquals(calls[0].params.id_seed, 'conference')
  const files = calls[0].params.files as { name: string; base64: string }[]
  assertEquals(files.map((f) => f.name), ['component.json', 'declarative.json'])
  assertEquals(atob(files[0].base64), '{"manifest_version":1}')
  assertEquals(calls[0].params.expect, undefined)
  const state = JSON.parse(await Deno.readTextFile(`${dir}/.aiws-build.json`))
  assertEquals([state.def_rev, state.dir_rev], [7, 7])
  // the next build sends the base; the state file itself is not a source file
  await run('build', { workspace_id: 'ws_a', dir }, clients)
  assertEquals(calls[1].params.expect, { def_rev: 7, dir_rev: 7 })
  assertEquals((calls[1].params.files as unknown[]).length, 2)
  // a build that narrows its own contract carries the migration
  await Deno.writeTextFile(`${dir}/.m.json`, JSON.stringify({ 'did:bns:a#k': { bindings: { drop: ['old'] } } }))
  await run('build', { workspace_id: 'ws_a', dir, migration: `${dir}/.m.json` }, clients)
  assertEquals(calls[2].params.migration, { 'did:bns:a#k': { bindings: { drop: ['old'] } } })
  assertEquals((calls[2].params.files as unknown[]).length, 2)
  const out = await Deno.makeTempDir()
  await run('pull', { workspace_id: 'ws_a', def: 'def1', out, local: true }, clients)
  assertEquals(await Deno.readTextFile(`${out}/component.json`), '{}')
  assertEquals(JSON.parse(await Deno.readTextFile(`${out}/.aiws-build.json`)).def_entity_id, 'def1')
})

Deno.test('ext-upgrade maps onto ext.upgrade: items, the package, a migration file keyed by identity, dry run and force', async () => {
  const registry = createRegistry()
  for (const verb of ['ext-upgrade', 'template']) assertEquals(registry.describe('aiws', verb).access, { mode: 'fixed', level: 'write' })
  assertEquals(parseCommandArgs(registry.get('aiws', 'ext-upgrade'), ['def_a,def_b', '--workspace', 'ws_a', '--pkg', 'kpi.alice.bns.did', '--migration', 'm.json', '--dry-run', '--force'], undefined).input, {
    defs: 'def_a,def_b', workspace_id: 'ws_a', pkg_id: 'kpi.alice.bns.did', migration: 'm.json', dry_run: true, force: true,
  })
  const dir = await Deno.makeTempDir()
  const migration = { 'did:bns:alice#kpi': { config: { rename: { label: 'title' } }, slots: { move: { old: 'cards' } } } }
  await Deno.writeTextFile(`${dir}/m.json`, JSON.stringify(migration))
  await Deno.writeTextFile(`${dir}/bad.json`, JSON.stringify({ kpi: { config: {} } }))
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method) => {
    if (method === 'ext.upgrade') return { ok: true, status: 'accepted', controls: [{ ident: 'did:bns:alice#kpi', action: 'upgraded', from: '0.1.0', to: '0.2.0', migrated: ['c1'] }] }
    throw new Error(method)
  })
  const answer = await run('ext-upgrade', { workspace_id: 'ws_a', defs: 'def_a, def_b', pkg_id: 'kpi.alice.bns.did', migration: `${dir}/m.json`, dry_run: true }, clients)
  assertEquals((answer.controls as { action: string }[])[0].action, 'upgraded')
  assertEquals(calls[0].params, { workspace_id: 'ws_a', items: [{ def_entity_id: 'def_a', pkg_id: 'kpi.alice.bns.did' }, { def_entity_id: 'def_b', pkg_id: 'kpi.alice.bns.did' }], migration, dry_run: true })
  await run('ext-upgrade', { workspace_id: 'ws_a', defs: 'def_a', force: true }, clients)
  assertEquals(calls[1].params, { workspace_id: 'ws_a', items: [{ def_entity_id: 'def_a' }], force: true })
  await assertRejects(() => run('ext-upgrade', { workspace_id: 'ws_a', defs: 'def_a', migration: `${dir}/bad.json` }, clients))
  await assertRejects(() => run('ext-upgrade', { workspace_id: 'ws_a', defs: 'def_a', migration: `${dir}/missing.json` }, clients))
  assertEquals(calls.length, 2)
})

Deno.test('ext-import --bundle builds a library bundle of another Zone: dependencies first, provenance, --upgrade with a migration', async () => {
  const dir = await Deno.makeTempDir()
  const files = (text: string) => [{ name: 'component.json', base64: btoa(text) }]
  const card = { ident: 'did:bns:alice#card', deps: [], provenance: { pkg_id: 'p', version: '0.2.0', digest: 'sha256:c' }, files: files('{"card":1}') }
  const board = { ident: 'did:bns:alice#board', deps: ['did:bns:alice#card'], provenance: { pkg_id: 'p', version: '0.2.0', digest: 'sha256:b' }, files: files('{"board":1}') }
  await Deno.writeTextFile(`${dir}/bundle.json`, JSON.stringify({ pkg_id: 'p', controls: [board, card] }))
  await Deno.writeTextFile(`${dir}/m.json`, JSON.stringify({ 'did:bns:alice#board': { slots: { rename: { items: 'cards' } } } }))
  const calls: RecordedCall[] = []
  let cardExists = true
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'ext.library_bundle') return { ok: true, pkg_id: params.pkg_id, controls: [card, board] }
    if (method !== 'ext.build') throw new Error(method)
    const ident = (params.provenance as { digest: string }).digest === 'sha256:c' ? card.ident : board.ident
    if (ident === card.ident && cardExists && params.upgrade !== true) return { ok: false, error: { code: 'INVALID_OPERATION', sub_code: 'EXT_IDENT_EXISTS', detail: 'from another source', data: { def_entity_id: 'def_card' } } }
    return { ok: true, status: 'accepted', def_entity_id: `def_${ident.split('#')[1]}`, action: params.upgrade ? 'rebuilt' : 'created', version: 2 }
  })
  // the library side writes the file the other Zone builds from
  const written = await run('library', { action: 'bundle', target: 'p', out: `${dir}/again.json`, idents: 'did:bns:alice#board' }, clients)
  assertEquals(calls[0].params, { pkg_id: 'p', idents: ['did:bns:alice#board'] })
  assertEquals((written.controls as { ident: string }[]).map((c) => c.ident), [card.ident, board.ident])
  assertEquals(JSON.parse(await Deno.readTextFile(`${dir}/again.json`)).controls.length, 2)
  // a dependency the Workspace holds from another source meets it; the board builds on that one
  calls.length = 0
  const imported = await run('ext-import', { workspace_id: 'ws_b', bundle: `${dir}/bundle.json`, folder_id: 'fld' }, clients)
  assertEquals(imported.controls, [{ ident: card.ident, def_entity_id: 'def_card', action: 'satisfied' }, { ident: board.ident, def_entity_id: 'def_board', action: 'created', version: 2 }])
  assertEquals(calls.map((c) => (c.params.provenance as { digest: string }).digest), ['sha256:c', 'sha256:b'])
  assertEquals(calls[1].params, { workspace_id: 'ws_b', files: [{ name: 'component.json', base64: btoa('{"board":1}') }], provenance: board.provenance, folder_id: 'fld' })
  // --upgrade rebuilds both, each with its own migration
  calls.length = 0
  await run('ext-import', { workspace_id: 'ws_b', bundle: `${dir}/bundle.json`, upgrade: true, migration: `${dir}/m.json` }, clients)
  assertEquals(calls.map((c) => [c.params.upgrade, c.params.migration]), [[true, undefined], [true, { 'did:bns:alice#board': { slots: { rename: { items: 'cards' } } } }]])
  // the chosen control itself is never silently kept
  cardExists = true
  await Deno.writeTextFile(`${dir}/card.json`, JSON.stringify({ controls: [card] }))
  await assertRejects(() => run('ext-import', { workspace_id: 'ws_b', bundle: `${dir}/card.json` }, clients))
  calls.length = 0
  await assertRejects(() => run('ext-import', { workspace_id: 'ws_b', items: 'p#did:bns:alice#card', upgrade: true }, clients))
  await assertRejects(() => run('ext-import', { workspace_id: 'ws_b', bundle: `${dir}/bundle.json`, migration: `${dir}/m.json` }, clients))
  await assertRejects(() => run('ext-import', { workspace_id: 'ws_b', bundle: `${dir}/bundle.json`, items: 'p#did:bns:alice#card' }, clients))
  await assertRejects(() => run('ext-import', { workspace_id: 'ws_b', bundle: `${dir}/m.json` }, clients))
  assertEquals(calls.length, 0)
})

Deno.test('template list / create: the library templates, typed params, the new Workspace', async () => {
  const command = createRegistry().get('aiws', 'template')
  assertEquals(parseCommandArgs(command, ['create', 'team.alice.bns.did#team-board', '--title', 'Ops', '--param', 'team_name=Ops,size=3'], undefined).input, {
    action: 'create', target: 'team.alice.bns.did#team-board', title: 'Ops', param: 'team_name=Ops,size=3',
  })
  const calls: RecordedCall[] = []
  const library = { ok: true, packages: [{ pkg_id: 'team.alice.bns.did', version: '0.1.0', controls: [], templates: [{ id: 'team-board', title: 'Team board', params: { team_name: { type: 'string' }, size: { type: 'number' }, archived: { type: 'boolean' } }, requires: { controls: [] } }] }, { pkg_id: 'other', version: '1.0.0', controls: [] }] }
  const clients = clientsFor(calls, (method) => {
    if (method === 'ext.list_library') return library
    if (method === 'ext.create_from_template') return { ok: true, workspace_id: 'ws_new' }
    throw new Error(method)
  })
  const listed = await run('template', { action: 'list' }, clients)
  assertEquals((listed.templates as { ref: string; version: string }[]).map((t) => [t.ref, t.version]), [['team.alice.bns.did#team-board', '0.1.0']])
  const created = await run('template', { action: 'create', target: 'team.alice.bns.did#team-board', title: 'Ops', param: 'team_name=Ops, size=3,archived=false' }, clients)
  assertEquals(created.workspace_id, 'ws_new')
  assertEquals(calls.at(-1)?.params, { pkg_id: 'team.alice.bns.did', template_id: 'team-board', title: 'Ops', params: { team_name: 'Ops', size: 3, archived: false } })
  calls.length = 0
  await run('template', { action: 'create', target: 'team.alice.bns.did#team-board' }, clients)
  assertEquals(calls.map((c) => c.method), ['ext.create_from_template'])
  assertEquals(calls[0].params, { pkg_id: 'team.alice.bns.did', template_id: 'team-board' })
  for (const bad of [{ target: 'no-template' }, { target: 'p#' }, { target: 'team.alice.bns.did#team-board', param: 'owner=bob' }, { target: 'team.alice.bns.did#team-board', param: 'size=many' }, { target: 'team.alice.bns.did#team-board', param: 'archived=yes' }, { target: 'other#x', param: 'a=b' }]) {
    await assertRejects(() => run('template', { action: 'create', ...bad }, clients))
  }
  await assertRejects(() => run('template', { action: 'apply' }, clients))
})

Deno.test('template migrate previews and requires the complete revision and digest to apply', async () => {
  const cmd = createRegistry().get('aiws', 'template')
  const args = ['migrate', 'event.alice.bns.did#talks', '--workspace', 'ws_a']
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method) => {
    assertEquals(method, 'ext.add_from_template')
    return { ok: true, changes: [], warnings: [], digest: 'hash', epoch: 'ep', head_seq: 6 }
  })
  const runMigration = (...flags: string[]) => run('template', parseCommandArgs(cmd, [...args, ...flags], undefined).input, clients)
  const request = { workspace_id: 'ws_a', pkg_id: 'event.alice.bns.did', template_id: 'talks', parent_id: 'data', migration: true }
  await runMigration()
  assertEquals(calls[0].params, { ...request, dry_run: true })
  await assertRejects(() => runMigration('--expect-digest', 'hash'), 'AIWS_USAGE')
  await runMigration('--expect-digest', 'hash', '--expect-epoch', 'ep', '--expect-head-seq', '6')
  assertEquals(calls[1].params, { ...request, dry_run: false, expect_digest: 'hash', expect_epoch: 'ep', expect_head_seq: 6 })
})

Deno.test('template create --workspace puts the canvases into a Workspace you have: parent by path, seed, typed params, path and page url', async () => {
  const command = createRegistry().get('aiws', 'template')
  assertEquals(parseCommandArgs(command, ['create', 'paper.alice.bns.did#morning', '--workspace', 'ws_a', '--parent', '/surfaces/AI 芯片/2026-11', '--seed', 'ai-20261130-am', '--param', 'topic=AI'], undefined).input, {
    action: 'create', target: 'paper.alice.bns.did#morning', workspace_id: 'ws_a', parent: '/surfaces/AI 芯片/2026-11', seed: 'ai-20261130-am', param: 'topic=AI',
  })
  const library = { ok: true, packages: [{ pkg_id: 'paper.alice.bns.did', version: '0.1.0', controls: [], templates: [{ id: 'morning', title: '早报', params: { topic: { type: 'string' }, issue: { type: 'number' } }, requires: { controls: [] } }] }] }
  let publicBase: string | null = 'https://aiws-2611a0b3.alice.example'
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'ext.list_library') return library
    if (method === 'doc.resolve') return { ok: true, reference: { entity_id: 'month' } }
    if (method === 'ext.add_from_template') return { ok: true, workspace_id: 'ws_a', root_id: 'c9f', roots: ['c9f'], ids: { sf_morning: 'c9f', lead: 'c1a' }, created: true, head_seq: 50 }
    if (method === 'doc.read') return { ok: true, entity_id: params.entity_id, path: '/surfaces/AI 芯片/2026-11/11 月 30 日早报', title: '11 月 30 日早报 Morning' }
    if (method === 'ws.get_info') return { ok: true, workspace_id: 'ws_a', title: 'Reading Paper', public_base: publicBase }
    throw new Error(method)
  })
  const made = await run('template', { action: 'create', target: 'paper.alice.bns.did#morning', workspace_id: 'ws_a', parent: '/surfaces/AI 芯片/2026-11', seed: 'ai-20261130-am', title: '11 月 30 日早报', param: 'topic=AI, chips and you,issue=12' }, clients)
  assertEquals(calls.find((c) => c.method === 'ext.add_from_template')?.params, {
    workspace_id: 'ws_a', pkg_id: 'paper.alice.bns.did', template_id: 'morning', parent_id: 'month', id_seed: 'ai-20261130-am', title: '11 月 30 日早报', params: { topic: 'AI, chips and you', issue: 12 },
  })
  assertEquals([made.root_id, made.created, (made.ids as Record<string, string>).lead, made.path, made.url], ['c9f', true, 'c1a', '/surfaces/AI 芯片/2026-11/11 月 30 日早报', 'https://aiws-2611a0b3.alice.example/reading-paper/11-30-morning?id=c9f'])
  // no public origin: no url; no seed: a new one
  publicBase = null
  calls.length = 0
  const bare = await run('template', { action: 'create', target: 'paper.alice.bns.did#morning', workspace_id: 'ws_a', parent: 'month' }, clients)
  const sent = calls.find((c) => c.method === 'ext.add_from_template')!.params
  assertEquals([sent.parent_id, typeof sent.id_seed, String(sent.id_seed).length > 0, 'url' in bare, calls.some((c) => c.method === 'doc.resolve')], ['month', 'string', true, false, false])
  // --parent and --seed go with --workspace, which needs --parent
  calls.length = 0
  for (const bad of [{ parent: 'month' }, { seed: 's' }, { workspace_id: 'ws_a' }]) {
    await assertRejects(() => run('template', { action: 'create', target: 'paper.alice.bns.did#morning', ...bad }, clients), 'AIWS_USAGE')
  }
  assertEquals(calls.length, 0)
})

Deno.test('template export writes one bundle: the template files, the controls it needs, the current manifest version', async () => {
  const { AIWS_MANIFEST_VERSION, aiwsContentDigest, aiwsTemplateDigest, verifyBundle, controlSkeleton } = await import('buckyos/node')
  const encoder = new TextEncoder()
  const skeleton: Record<string, string> = Object.fromEntries(Object.entries(controlSkeleton({ authorDid: 'did:bns:alice', name: 'kpi', title: 'KPI' })).map(([n, t]) => [n, String(t)]))
  const controlDigest = await aiwsContentDigest(Object.entries(skeleton).map(([n, t]) => [n, encoder.encode(t)] as [string, Uint8Array]))
  const snapshot = JSON.stringify({ format: 'aiws-template/1', content_root: 'r', entities: [] })
  const templateFiles: [string, Uint8Array][] = [['templates/team/snapshot.json', encoder.encode(snapshot)], ['templates/team/objects/o1', encoder.encode('{}')]]
  const item = { id: 'team', title: 'Team board', snapshot: 'templates/team/snapshot.json', digest: await aiwsTemplateDigest(templateFiles, 'team'), requires: { host_api: { declarative: 1 }, controls: ['did:bns:alice#kpi'] }, params: { team_name: { type: 'string', default: 'Team' } }, reset: { tables: ['tasks'] }, category: 'workspace' }
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method) => {
    if (method === 'ext.export_template') {
      return { ok: true, template: item, controls: [{ entity_id: 'def_kpi', ident: 'did:bns:alice#kpi' }], files: [{ path: 'templates/team/snapshot.json', base64: btoa(snapshot) }, { path: 'objects/o1', base64: btoa('{}') }] }
    }
    if (method === 'ext.export') {
      return {
        ok: true, manifest: { manifest_version: 1, purpose: 'aiws', host_api: { declarative: 1 }, controls: [{ ident: 'did:bns:alice#kpi', name: 'kpi', kind: 'declarative', version: 2, digest: controlDigest, dir: 'controls/kpi/' }], workspace_templates: [] },
        controls: [{ entity_id: 'def_kpi' }], files: Object.entries(skeleton).map(([n, t]) => ({ path: `controls/kpi/${n}`, size: t.length, text: t })),
      }
    }
    throw new Error(method)
  })
  const out = await Deno.makeTempDir()
  const result = await run('template', { action: 'export', workspace_id: 'ws_a', surfaces: 'sf_board, sf_kpi', id: 'team', title: 'Team board', description: 'A board', data: 'tasks', param: 'team_name:string:Team,size:number:3,urgent:boolean', reset: 'tasks', out }, clients)
  assertEquals(calls[0].params, {
    workspace_id: 'ws_a', surfaces: ['sf_board', 'sf_kpi'], data: ['tasks'],
    template: { id: 'team', title: 'Team board', description: 'A board', params: { team_name: { type: 'string', default: 'Team' }, size: { type: 'number', default: 3 }, urgent: { type: 'boolean' } }, reset: { tables: ['tasks'] }, category: 'workspace' },
  })
  assertEquals(calls[1].params, { workspace_id: 'ws_a', entity_ids: ['def_kpi'], purpose: 'package' })
  assertEquals((result.template as { id: string }).id, 'team')
  const root = join(out, 'aiws')
  assertEquals(result.bundle, root)
  const manifest = JSON.parse(await Deno.readTextFile(`${root}/aiws-manifest.json`))
  assertEquals([manifest.manifest_version, manifest.workspace_templates, manifest.controls.length], [AIWS_MANIFEST_VERSION, [item], 1])
  const bundle = new Map<string, Uint8Array>()
  for (const path of ['aiws-manifest.json', ...Object.keys(skeleton).map((n) => `controls/kpi/${n}`), 'templates/team/snapshot.json', 'templates/team/objects/o1']) bundle.set(path, await Deno.readFile(`${root}/${path}`))
  assertEquals((await verifyBundle(bundle)).diagnostics.filter((d: { severity: string }) => d.severity === 'error'), [])
  for (const bad of [{ id: 'Team' }, { param: 'size:int' }, { param: 'size:number:many' }, { category: 'board' }, { meta: '[1]' }]) {
    await assertRejects(() => run('template', { action: 'export', workspace_id: 'ws_a', surfaces: 's', id: 'team', title: 'T', out, ...bad }, clients))
  }
})


Deno.test('aiws dir query resolves paths and link uses the current member revision', async () => {
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method) => {
    if (method === 'doc.resolve') return { ok: true, reference: { entity_id: 'photos' } }
    if (method === 'dir.query') return { ok: true, items: [{ entity_id: 'photos', name: 'a.mov', duration_ms: 1234 }], truncated: true }
    if (method === 'dir.list') return { ok: true, members: { 'a.jpg': { rev: 7 } } }
    if (method === 'ws.get_info') return { ok: true, epoch: 'ep_a' }
    if (method === 'doc.commit') return { status: 'accepted', commit_id: 'cm', seq: 9 }
    throw new Error(method)
  })
  const command = createRegistry().get('aiws', 'dir')
  const args = parseCommandArgs(command, ['query', '/data/photos,other', '--workspace', 'ws_a', '--group-by', 'place', '--top-per-group', '8'], undefined)
  const query = await run('dir', args.input, clients)
  assertEquals(query.items, [{ entity_id: 'photos', name: 'a.mov', duration_ms: 1234 }])
  assertEquals(query.truncated, true)
  assertEquals(calls.at(-1)?.params, { workspace_id: 'ws_a', entity_ids: ['photos', 'other'], group_by: 'place', top_per_group: 8 })
  await run('dir', { workspace_id: 'ws_a', action: 'link', directories: 'photos', member: 'a.jpg', link: '{"shift_s":60}' }, clients)
  assertEquals(committed(calls), [{ op: 'dir.link', entity_id: 'photos', name: 'a.jpg', link: { shift_s: 60 }, expect: { rev: 7 } }])
})

Deno.test('notes follows a shared Block and counts only the latest vote of each participant', async () => {
  const clients = clientsFor([], (method) => {
    if (method === 'doc.outline') return OUTLINE
    if (method === 'doc.resolve') return { ok: true, reference: { entity_id: 'issue' } }
    if (method === 'doc.list_annotations') return { annotations: [4, 3].map((seq) => ({
      entity_id: 'vote' + seq, created_seq: seq, content_rev: seq, content: { payload: { author: 'alice', target: { entity_id: 'n2' }, vote: [seq === 3 ? 'x' : 'y'] } },
    })) }
    if (method === 'doc.read') return { results: [{ entity_id: 'n2', type_id: 'buckyos.annotation', created_seq: 2, content_rev: 5, resolution_by: 'bob', resolution_at: 500,
      content: { payload: { author: 'bob', body: 'When?', poll: { options: [{ id: 'x', text: 'Mon' }, { id: 'y', text: 'Tue' }] }, resolution: { text: 'Tue' } } } }] }
    if (method === 'doc.get_changes') return { changes: [], more: false }
    throw new Error(method)
  })
  const { notes } = await run('notes', { workspace_id: 'ws_a', path: 'issue' }, clients)
  const rows = notes as Record<string, unknown>[]
  const root = rows.find((r) => r.entity_id === 'n2')!
  assertEquals([root.block, root.replies, root.resolution], ['sticky', 0, { text: 'Tue', by: 'bob', at: 500 }])
  assertEquals(root.poll, { options: [{ id: 'x', text: 'Mon', count: 0 }, { id: 'y', text: 'Tue', count: 1 }], votes: { alice: ['y'] } })
  assertEquals(rows.filter((r) => r.reply_to === 'n2').length, 2)
})

Deno.test('notes resolves photo and checklist reactions without counting them as text replies', async () => {
  const reactions = [
    { author: 'alice', like: true },
    { author: 'alice', like: false },
    { author: 'bob', like: true },
    { author: 'alice', check: { id: 's', checked: true } },
    { author: 'bob', check: { id: 's', checked: false } },
    { author: 'alice', check: { id: 't', checked: true } },
    { author: 'alice', body: 'done' },
  ]
  const clients = clientsFor([], (method) => {
    if (method === 'doc.outline') return OUTLINE
    if (method === 'doc.resolve') return { ok: true, reference: { entity_id: 'issue' } }
    if (method === 'doc.list_annotations') return { annotations: reactions.map((p, i) => ({
      entity_id: 'r' + (10 - i), created_seq: 1, content_rev: 1, content: { payload: { ...p, reaction_order: i + 1, target: { entity_id: 'n2' } } },
    })).reverse() }
    if (method === 'doc.read') return { results: [{ entity_id: 'n2', type_id: 'buckyos.annotation', created_seq: 1, content_rev: 2,
      content: { payload: { author: 'alice', image_ref: { entity_id: 'photo' }, checklist: [{ id: 's', text: 'one' }, { id: 't', text: 'two' }] } } }] }
    if (method === 'doc.get_changes') return { changes: [], more: false }
    throw new Error(method)
  })
  const { notes } = await run('notes', { workspace_id: 'ws_a', path: 'issue' }, clients)
  const root = (notes as Record<string, unknown>[]).find(n => n.entity_id === 'n2')!
  assertEquals([root.body, root.image_ref, root.replies, root.likes], ['', { entity_id: 'photo' }, 1, 1])
  assertEquals(root.checklist, [{ id: 's', text: 'one', checked: false }, { id: 't', text: 'two', checked: true }])
})
