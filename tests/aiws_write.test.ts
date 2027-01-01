import { AiwsFailure, AiWorkspaceClient, type AiwsAddPage } from '../src/aiworkspace_client'
import {
  blockCreate, canvasCreate, cellValue, commitOps, fieldAdd, tableBaseDate, tableConfig, tableTree, tableView, folderCreate, markdownToBlocks, move, placeViewport, optionAdd, rename, setProps, tableDelete, textReplaceAll,
  tableInsert, tableSet, textAppend, textDeleteBlocks, textReplaceBlock, type AiwsTableRead,
} from '../src/aiws_write'
import { AIWS_PROTOCOL_VERSION } from '../src/aiws_schedule'

// a table as doc.read answers it (envelope + content.fields)
const sales: AiwsTableRead = {
  entity_id: 'sales',
  content: {
    fields: [
      { field_id: 'f_customer', name: '客户', type: 'text', order_key: 'a', def_rev: 3 },
      { field_id: 'f_amount', name: '金额', type: 'decimal', order_key: 'b', def_rev: 3 },
      { field_id: 'f_qty', name: 'Qty', type: 'number', order_key: 'c', def_rev: 3 },
      { field_id: 'f_state', name: '状态', type: 'select', order_key: 'd', def_rev: 7, options: [{ option_id: 'open', label: '进行中' }, { option_id: 'won', label: '已完成' }] },
      { field_id: 'f_tags', name: 'Tags', type: 'multi_select', order_key: 'e', def_rev: 3, options: [{ option_id: 't1', label: 'A' }, { option_id: 't2', label: 'B' }] },
      { field_id: 'f_paid', name: 'Paid', type: 'boolean', order_key: 'f', def_rev: 3 },
      { field_id: 'f_price', name: 'Price', type: 'currency', order_key: 'g', def_rev: 3, currency: 'CNY' },
      { field_id: 'f_owner', name: 'Owner', type: 'object_ref', order_key: 'h', def_rev: 3 },
    ],
  },
}

const codeOf = (run: () => unknown): string | undefined => {
  try { run() } catch (error) { return (error as AiwsFailure).code }
  return undefined
}

describe('table helpers', () => {
  it('turn field names into ids and labels into option ids, normalizing by type', () => {
    const [op] = tableInsert(sales, [
      { _id: 'r1', 客户: 'ACME', 金额: 12.5, Qty: '3', 状态: '已完成', Tags: 'A; B', Paid: 'true', Price: 'USD 12.50', Owner: '~alice' },
      { 客户: 'Beta', 状态: 'open', Tags: '["B"]', Paid: 0, 金额: null },
    ], { newRecordId: () => 'gen' })
    expect(op).toEqual({ op: 'table.insert_records', source_id: 'sales', records: [
      { record_id: 'r1', values: { f_customer: 'ACME', f_amount: '12.5', f_qty: 3, f_state: 'won', f_tags: ['t1', 't2'], f_paid: true, f_price: { amount: '12.50', currency: 'USD' }, f_owner: { entity_id: 'alice' } } },
      { record_id: 'gen', values: { f_customer: 'Beta', f_state: 'open', f_tags: ['t2'], f_paid: false } },
    ] })
    // a field id names a field too
    expect((tableInsert(sales, [{ f_customer: 'X' }], { newRecordId: () => 'g' })[0].records as unknown[])[0]).toEqual({ record_id: 'g', values: { f_customer: 'X' } })
    expect(codeOf(() => tableInsert(sales, [{ Nope: 1 }]))).toBe('INVALID_SCHEMA')
    expect(codeOf(() => tableInsert(sales, [{ 状态: 'missing' }]))).toBe('INVALID_SCHEMA')
    expect(codeOf(() => tableInsert(sales, [{ Qty: 'many' }]))).toBe('INVALID_SCHEMA')
    expect(codeOf(() => cellValue({ field_id: 'o', name: 'o', type: 'object_ref' }, '/data/x'))).toBe('INVALID_SCHEMA')
    expect(cellValue({ field_id: 'p', name: 'p', type: 'currency' }, '9.90 EUR')).toEqual({ amount: '9.90', currency: 'EUR' })
    expect(cellValue({ field_id: 'j', name: 'j', type: 'json' }, '{"a":1}')).toEqual({ a: 1 })
    // relative dates are taken loosely and stored canonically; a concrete value passes as it is
    const due = { field_id: 'due', name: 'due', type: 'date' }, at = { field_id: 'at', name: 'at', type: 'datetime' }
    expect([cellValue(due, '-3'), cellValue(due, -3), cellValue(due, '-3 day'), cellValue(due, 'D+2'), cellValue(due, ' 2027-03-21 ')]).toEqual(['D-3', 'D-3', 'D-3', 'D2', '2027-03-21'])
    expect([cellValue(at, 'D0 9:15'), cellValue(at, '2027-03-24T09:15:00Z')]).toEqual(['D0T09:15', '2027-03-24T09:15:00Z'])
    // a record reference takes the record's id, a person one principal or several
    expect(cellValue({ field_id: 'parent', name: 'parent', type: 'object_ref', ref_purpose: 'record', ref_table: 't1' }, 'r7'))
      .toEqual({ entity_id: 't1', version: { mode: 'live_head' }, selector: { kind: 'table_record', record_id: 'r7' } })
    expect(cellValue({ field_id: 'who', name: 'who', type: 'person', multiple: true }, 'did:bns:maya; did:bns:tom')).toEqual(['did:bns:maya', 'did:bns:tom'])
    expect(cellValue({ field_id: 'who', name: 'who', type: 'person' }, 'did:bns:maya')).toBe('did:bns:maya')
    expect(codeOf(() => cellValue({ field_id: 'who', name: 'who', type: 'person' }, ['a', 'b']))).toBe('INVALID_SCHEMA')
    // a cell takes no formula: a computed value is a column of the table's view part
    expect(codeOf(() => cellValue({ field_id: 'n', name: 'n', type: 'number' }, { $formula: 'x' }))).toBe('INVALID_SCHEMA')
  })

  it('fill every cell expect from the record as read, and unset what null clears', () => {
    const read = { entity_id: 'sales', content: { record_id: 'r1', rev: 9, revs: { f_state: 4, f_customer: 2 }, values: { f_state: 'open', f_customer: 'ACME' } } }
    expect(tableSet(sales, 'r1', { 状态: '已完成', Qty: 2, 客户: null }, read)).toEqual([
      { op: 'table.set_values', source_id: 'sales', values: [
        { record_id: 'r1', field_id: 'f_state', expect: { rev: 4 }, value: 'won' },
        { record_id: 'r1', field_id: 'f_qty', expect: { rev: 0 }, value: 2 },
      ] },
      { op: 'table.unset_values', source_id: 'sales', values: [{ record_id: 'r1', field_id: 'f_customer', expect: { rev: 2 } }] },
    ])
    // the SQL `_record` column works as the read
    expect(tableSet(sales, 'r1', { Qty: 1 }, JSON.stringify(read.content))[0].values).toEqual([{ record_id: 'r1', field_id: 'f_qty', expect: { rev: 0 }, value: 1 }])
    expect(codeOf(() => tableSet(sales, 'r2', { Qty: 1 }, read))).toBe('INVALID_OPERATION')
    expect(tableDelete('sales', ['r1'], [read])).toEqual([{ op: 'table.delete_records', source_id: 'sales', records: [{ record_id: 'r1', expect: { rev: 9 } }] }])
    expect(codeOf(() => tableDelete(sales, ['r1', 'r2'], [read]))).toBe('NOT_FOUND')
  })

  it('add a field after the last one with generated ids, and an option at the field def_rev', () => {
    const op = fieldAdd(sales, { name: 'Stage', type: 'select', options: ['Lead', '成交'] }, { backfill: 'Lead' })
    const field = op.field as { field_id: string; name: string; type: string; options: { option_id: string; label: string }[] }
    expect([op.op, op.source_id, field.name, field.type, field.options.map((o) => o.label)]).toEqual(['table.add_field', 'sales', 'Stage', 'select', ['Lead', '成交']])
    expect(field.field_id).toMatch(/^stage_[0-9a-z]{6}$/)
    expect(field.options[0].option_id).toMatch(/^lead_[0-9a-z]{6}$/)
    expect(field.options[1].option_id).toMatch(/^o[0-9a-z]{6}$/)
    expect((op.order_key as string) > 'h').toBe(true)
    expect(op.backfill).toBe(field.options[0].option_id)
    // a default in display form, like a cell: the select's label becomes its option id
    const withDefault = fieldAdd(sales, { name: 'Stage', type: 'select', options: ['Lead', '成交'], default: '成交' })
    const f2 = withDefault.field as { default: string; options: { option_id: string }[] }
    expect(f2.default).toBe(f2.options[1].option_id)
    expect((fieldAdd(sales, { name: 'Amount', type: 'decimal', scale: 2, default: 12.5 }).field as { default: string }).default).toBe('12.5')
    expect(codeOf(() => fieldAdd(sales, { name: 'Stage', type: 'select', options: ['Lead'], default: 'Won' }))).toBe('INVALID_SCHEMA')
    const opt = optionAdd(sales, '状态', '已取消', { option_id: 'lost' })
    expect(opt).toEqual({ op: 'table.add_option', source_id: 'sales', field_id: 'f_state', option: { option_id: 'lost', label: '已取消' }, expect: { rev: 7 } })
    expect(codeOf(() => optionAdd(sales, '状态', '进行中'))).toBe('INVALID_OPERATION')
    expect(codeOf(() => optionAdd(sales, 'Qty', 'x'))).toBe('INVALID_OPERATION')
    // how a status looks goes with the option
    expect(optionAdd(sales, '状态', '已比价', { option_id: 'compared', color: 'blue', icon: 'star' }).option).toEqual({ option_id: 'compared', label: '已比价', color: 'blue', icon: 'star' })
    // a record reference to the table itself (a tree's parent field), people
    expect((fieldAdd(sales, { name: 'Parent', type: 'object_ref', ref_purpose: 'record', ref_table: 'sales', nullable: true }).field as Record<string, unknown>)).toMatchObject({ type: 'object_ref', ref_purpose: 'record', ref_table: 'sales' })
    expect((fieldAdd(sales, { name: 'Who', type: 'person', multiple: true }).field as Record<string, unknown>)).toMatchObject({ type: 'person', multiple: true })
  })
  it('declare a tree and a base date at the key revs read', () => {
    const table = { entity_id: 'todo', content: { key_revs: { tree: 4 } } }
    expect(tableTree(table, { parent_field: 'parent', order_field: 'order' })).toEqual({ op: 'entity.set_keys', entity_id: 'todo', keys: [{ key: 'tree', value: { parent_field: 'parent', order_field: 'order' }, expect: { rev: 4 } }] })
    expect(tableTree(table, null)).toEqual({ op: 'entity.unset_keys', entity_id: 'todo', keys: [{ key: 'tree', expect: { rev: 4 } }] })
    const view = { tables: { places: { entity_id: 'places' } }, columns: { place_address: '(SELECT l.address FROM places AS l WHERE l._id = self.place)' } }
    expect(tableView(table, view)).toEqual({ op: 'entity.set_keys', entity_id: 'todo', keys: [{ key: 'view', value: view, expect: { rev: 0 } }] })
    expect(tableView(table, null)).toEqual({ op: 'entity.unset_keys', entity_id: 'todo', keys: [{ key: 'view', expect: { rev: 0 } }] })
    expect(tableConfig(table, { layout: 'cards' })).toEqual({ op: 'entity.set_keys', entity_id: 'todo', keys: [{ key: 'config', value: { layout: 'cards' }, expect: { rev: 0 } }] })
    expect(tableBaseDate(table, { date: '2027-03-24', name: '出发日', tz: 'Asia/Tokyo' })).toEqual({ op: 'entity.set_keys', entity_id: 'todo', keys: [{ key: 'base_date', value: { date: '2027-03-24', name: '出发日', tz: 'Asia/Tokyo' }, expect: { rev: 0 } }] })
    expect((tableBaseDate(table, { date: null }).keys as { value: unknown }[])[0].value).toEqual({ date: null })
    const ref = { entity_id: 'trip', selector: { kind: 'table_cell', record_id: 'r1', field_id: 'start' } }
    expect((tableBaseDate(table, { ref }).keys as { value: unknown }[])[0].value).toEqual({ ref })
    expect(codeOf(() => tableBaseDate(table, {}))).toBe('INVALID_OPERATION')
    expect(codeOf(() => tableBaseDate(table, { date: '2027-03-24', ref }))).toBe('INVALID_OPERATION')
    expect(tableBaseDate(table, null).op).toBe('entity.unset_keys')
  })
})

describe('rich text and common property helpers', () => {
  const doc = { entity_id: 'notes', content: { blocks: { b1: { hash: 'h1', struct_rev: 5 }, b2: { hash: 'h2', struct_rev: 6 } } } }

  it('append, replace and delete blocks with the expect of what was read', () => {
    const [append] = textAppend(doc, '# Plan\n\nfirst', { prefix: 'n1' })
    expect(append).toEqual({ op: 'richtext.insert_blocks', entity_id: 'notes', position: { end: true }, blocks: [
      { type: 'heading', attrs: { block_id: 'n1-1' }, content: [{ type: 'text', text: 'Plan' }] },
      { type: 'paragraph', attrs: { block_id: 'n1-2' }, content: [{ type: 'text', text: 'first' }] },
    ] })
    const replaced = textReplaceBlock(doc, 'b1', 'new **text**\n\nand more', undefined, { prefix: 'r' })
    expect(replaced).toEqual([
      { op: 'richtext.replace_block', entity_id: 'notes', block_id: 'b1', expect: { hash: 'h1' }, node: { type: 'paragraph', attrs: { block_id: 'b1' }, content: [{ type: 'text', text: 'new ' }, { type: 'text', text: 'text', marks: [{ type: 'strong' }] }] } },
      { op: 'richtext.insert_blocks', entity_id: 'notes', position: { after: 'b1' }, blocks: [{ type: 'paragraph', attrs: { block_id: 'r-2' }, content: [{ type: 'text', text: 'and more' }] }] },
    ])
    // a block read wins over the document's index
    expect(textReplaceBlock(doc, 'b1', 'x', { content: { block_id: 'b1', hash: 'h9', struct_rev: 8 } })[0].expect).toEqual({ hash: 'h9' })
    expect(textDeleteBlocks(doc, ['b1', 'b2'])).toEqual([{ op: 'richtext.delete_blocks', entity_id: 'notes', blocks: [
      { block_id: 'b1', expect: { hash: 'h1', struct_rev: 5 } }, { block_id: 'b2', expect: { hash: 'h2', struct_rev: 6 } },
    ] }])
    expect(codeOf(() => textDeleteBlocks(doc, ['b3']))).toBe('NOT_FOUND')
  })

  it('rename, move and set properties expected at the revs read', () => {
    expect(rename({ entity_id: 'sales', meta_rev: 12 }, '销售 2026')).toEqual({ op: 'entity.rename', entity_id: 'sales', name: '销售 2026', expect: { rev: 12 } })
    expect(rename({ entity_id: 'sales', version: { meta_rev: 3 } }, null)).toEqual({ op: 'entity.rename', entity_id: 'sales', name: null, expect: { rev: 3 } })
    expect(codeOf(() => rename({ entity_id: 'sales' }, 'x'))).toBe('INVALID_OPERATION')
    const moved = move({ entity_id: 'sales', struct_rev: 4 }, 'archive', 'k')
    expect([moved.new_parent_id, moved.expect, (moved.order_key as string) > 'k']).toEqual(['archive', { rev: 4 }, true])
    expect(move('sales', 'archive')).toEqual({ op: 'tree.move', entity_id: 'sales', new_parent_id: 'archive', order_key: 'i' })
    const cell = { entity_id: 'blk', content: { key_revs: { config: 9, 'p:config.title': 7 } } }
    expect(setProps(cell, 'config', { title: 'Q4', color: null })).toEqual({ op: 'entity.set_props', entity_id: 'blk', key: 'config', props: { title: 'Q4', color: null }, expect: { title: 7, color: 0 } })
    expect(setProps('blk', 'on', { clicked: [] })).toEqual({ op: 'entity.set_props', entity_id: 'blk', key: 'on', props: { clicked: [] } })
  })
})

describe('new folders, canvases and Blocks', () => {
  it('a folder and a canvas with its content folder, after the last child', () => {
    expect(folderCreate('topic', '2026-11', { id: 'ai-2611', after: 'k' })).toEqual({ op: 'entity.create', entity_id: 'ai-2611', type_id: 'buckyos.container', parent_id: 'topic', order_key: 'k0000001', payload: { kind: 'folder', title: '2026-11' } })
    expect(folderCreate('data', 'x').entity_id).toMatch(/^f[a-z0-9]+$/)
    const [content, surface] = canvasCreate('topic', '赛季', { id: 'season', contentAfter: 'b' })
    expect(content).toEqual({ op: 'entity.create', entity_id: 'season-content', type_id: 'buckyos.container', parent_id: 'canvas-content', order_key: 'b0000001', payload: { kind: 'folder', title: '赛季', system: 'surface_content', surface_id: 'season' } })
    expect(surface).toEqual({ op: 'entity.create', entity_id: 'season', type_id: 'buckyos.container', parent_id: 'topic', order_key: 'i', payload: { kind: 'surface', layout: { mode: 'flow' }, title: '赛季', content_folder_id: 'season-content' } })
    expect((canvasCreate('surfaces', 'board', { layout: 'free' })[1].payload as { layout: unknown }).layout).toEqual({ mode: 'free' })
  })

  it('a Block owning new data in the content folder: rich text from Markdown, or a staged asset', () => {
    const [data, cell] = blockCreate('issue', 'issue-content', { markdown: '## 导语\n\n要点' }, { id: 's1', after: 'a', before: 'b', dataAfter: 'c' })
    expect([data.entity_id, data.type_id, data.parent_id, data.order_key]).toEqual(['s1-d', 'buckyos.richtext', 'issue-content', 'c0000001'])
    expect(((data.payload as { content: { type: string; content: { type: string }[] } }).content)).toMatchObject({ type: 'doc', content: [{ type: 'heading' }, { type: 'paragraph' }] })
    expect(cell).toEqual({ op: 'entity.create', entity_id: 's1', type_id: 'buckyos.cell', parent_id: 'issue', order_key: 'ai', payload: { view: { type: 'richtext' }, source_ref: { entity_id: 's1-d' } } })
    const picture = blockCreate('board', 'board-content', { asset: { object_id: 'cyfile:ab', image: { width: 4, height: 3 } } }, { title: '配图', placement: { x: 40, y: 280, w: 480, h: 360 } })
    expect(picture[0]).toMatchObject({ type_id: 'buckyos.asset-ref', parent_id: 'board-content', name: '配图', payload: { object_id: 'cyfile:ab', image: { width: 4, height: 3 } } })
    expect(data.name).toBeUndefined()
    expect(picture[1]).toMatchObject({ entity_id: String(picture[0].entity_id).replace(/-d$/, ''), placement: { x: 40, y: 280, w: 480, h: 360 }, payload: { view: { type: 'asset' }, source_ref: { entity_id: picture[0].entity_id }, title: '配图' } })
  })
})

describe('the whole rich text from Markdown', () => {
  it('the first top-level block takes the first Markdown block and keeps its id; the others go; the rest follows it', () => {
    const doc = { entity_id: 'd', content: {
      blocks: { b1: { hash: 'h1', struct_rev: 1 }, b2: { hash: 'h2', struct_rev: 2 }, b3: { hash: 'h3', struct_rev: 2 } },
      content: { content: [{ attrs: { block_id: 'b1' } }, { attrs: { block_id: 'b2' } }, { attrs: { block_id: 'b3' } }] },
    } }
    const ops = textReplaceAll(doc, '## 导语\n\n要点一\n\n要点二', { prefix: 'p' })
    expect(ops.map((op) => op.op)).toEqual(['richtext.replace_block', 'richtext.delete_blocks', 'richtext.insert_blocks'])
    expect(ops[0]).toMatchObject({ block_id: 'b1', expect: { hash: 'h1' }, node: { type: 'heading', attrs: { block_id: 'b1' } } })
    expect(ops[1]).toEqual({ op: 'richtext.delete_blocks', entity_id: 'd', blocks: [{ block_id: 'b2', expect: { hash: 'h2', struct_rev: 2 } }, { block_id: 'b3', expect: { hash: 'h3', struct_rev: 2 } }] })
    expect(ops[2]).toMatchObject({ position: { after: 'b1' }, blocks: [{ type: 'paragraph' }, { type: 'paragraph' }] })
    // one block on one block: a replace alone
    const single = { entity_id: 'd', content: { blocks: { b1: { hash: 'h1', struct_rev: 1 } }, content: { content: [{ attrs: { block_id: 'b1' } }] } } }
    expect(textReplaceAll(single, '**标题**').map((op) => op.op)).toEqual(['richtext.replace_block'])
  })
})

describe('the name of a new Block\'s data', () => {
  it('follows its title as the service names one, moved aside from the names taken in the content folder', () => {
    const name = (title: string, taken: string[] = []) => blockCreate('issue', 'issue-content', { markdown: 'x' }, { title, takenNames: new Set(taken) })[0].name
    expect(name('  英伟达发布 B300 / GB300  ')).toBe('英伟达发布 B300 - GB300')
    expect(name('~~隐藏\u0007标题')).toBe('隐藏标题')
    expect(name('长'.repeat(80))).toBe('长'.repeat(64))
    expect(name('导语', ['导语', '导语-2'])).toBe('导语-3')
    expect(name(' ~ ')).toBeUndefined()
  })
})

describe('Markdown to rich text blocks', () => {
  it('keeps the structure of the core converter’s sample', () => {
    // i18n-exempt: the sample of aiworkspace core/src/markdown.rs
    const md = '# 季度解读\n\n本季度销售额 **1,234.5**，环比 *+12%*，见 [月度汇总](result:monthly)。\n\n- 华东 `52%`\n- 华南\n  1. 深圳\n  2. 广州\n\n> 注意：已排除未结算订单\n\n```js\nconst a = 1\nconst b = 2\n```\n\n| 月份 | 销售额 |\n| --- | ---: |\n| 7 | 100 |\n\n---\n\n- [x] 已核对\n\n~~旧口径~~ [官网](https://example.com) [坏链接](javascript:alert(1))\n'
    const blocks = markdownToBlocks(md, 'c1')
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'bullet_list', 'blockquote', 'code_block', 'table', 'horizontal_rule', 'bullet_list', 'paragraph'])
    expect(blocks[1].content).toContainEqual({ type: 'text', text: '1,234.5', marks: [{ type: 'strong' }] })
    expect(blocks[4]).toEqual({ type: 'code_block', attrs: { block_id: 'c1-15', language: 'js' }, content: [{ type: 'text', text: 'const a = 1\nconst b = 2' }] })
    expect(blocks[5].content![0].content![0].attrs).toEqual({ header: 1 })
    const item = blocks[2].content![1]
    expect(item.content!.map((n) => n.type)).toEqual(['paragraph', 'ordered_list'])
    const last = JSON.stringify(blocks[8])
    expect(last.includes('https://example.com') && !last.includes('javascript:') && last.includes('坏链接')).toBe(true)
    expect(JSON.stringify(blocks[7])).toContain('☑ 已核对')
    // every block id is unique
    const ids = JSON.stringify(blocks).match(/"block_id":"[^"]+"/g)!
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('underline, highlight and text colour are inline HTML; any other HTML stays text', () => {
    const marks = (md: string) => (markdownToBlocks(md, 'p')[0].content ?? []).map((n) => [n.text, (n.marks ?? []).map((m) => `${m.type}${m.attrs?.color ? `=${String(m.attrs.color)}` : ''}`).join('+')])
    expect(marks('a <u>b</u> <mark>c</mark> <mark style="background:teal">d</mark> <span style="color:red">e</span>')).toEqual([
      ['a ', ''], ['b', 'underline'], [' ', ''], ['c', 'highlight=yellow'], [' ', ''], ['d', 'highlight=teal'], [' ', ''], ['e', 'text_color=red'],
    ])
    // a colour that is not of the palette is read as the closest one; the case of a tag and the quotes are free
    expect(marks(`<SPAN STYLE='font-weight:bold; Color: #FF0000'>a</SPAN><span style="color:rgb(0, 0, 255)">b</span><span style="color:#ffa500">c</span><span style="color:yellow">d</span><span style="color:#333">e</span><span style="color:#9a6700">f</span>`)).toEqual([
      ['a', 'text_color=red'], ['b', 'text_color=blue'], ['c', 'text_color=orange'], ['d', 'text_color=ochre'], ['e', 'text_color=gray'], ['f', 'text_color=ochre'],
    ])
    expect(marks('<mark style="background-color:#ffff00">a</mark><mark style="background:lightgoldenrod">b</mark><mark style="background:#00ffff">c</mark><mark style="background:pink">d</mark><mark style="background:#eee">e</mark>')).toEqual([
      ['ab', 'highlight=yellow'], ['c', 'highlight=teal'], ['d', 'highlight=red'], ['e', 'highlight=gray'],
    ])
    // with Markdown's own marks; the inner of two colours counts; a tag left open holds to the end
    expect(marks('<u>a **b** c</u> d')).toEqual([['a ', 'underline'], ['b', 'underline+strong'], [' c', 'underline'], [' d', '']])
    expect(marks('<span style="color:red">a<span style="color:blue">b</span>c</span>d')).toEqual([['a', 'text_color=red'], ['b', 'text_color=blue'], ['c', 'text_color=red'], ['d', '']])
    expect(marks('a <u>b')).toEqual([['a ', ''], ['b', 'underline']])
    expect(marks('<b>a</b> <span>b</span> <span style="color:no">c</span> </u> <u/>')).toEqual([['<b>a</b> <span>b</span> <span style="color:no">c</span> </u> <u/>', '']])
    expect(marks('`<u>a</u>` \\<u>b\\</u>')).toEqual([['<u>a</u>', 'code'], [' <u>b</u>', '']])
    // what the service writes back is read as the same marks
    expect(marks('<span style="color:red">红**粗**</span><span style="color:red"><u>线</u></span> 平 <mark>黄</mark><mark style="background:teal">[青](https://example.com)</mark>')).toEqual([
      ['红', 'text_color=red'], ['粗', 'text_color=red+strong'], ['线', 'text_color=red+underline'], [' 平 ', ''], ['黄', 'highlight=yellow'], ['青', 'highlight=teal+link'],
    ])
  })

  it('inline marks, breaks, object links and degenerate inputs', () => {
    const [p] = markdownToBlocks('***x*** a_b_c _em_ line  \nnext [Sales](entity:sales)', 'p')
    expect(p.content).toEqual([
      { type: 'text', text: 'x', marks: [{ type: 'strong' }, { type: 'em' }] },
      { type: 'text', text: ' a_b_c ' },
      { type: 'text', text: 'em', marks: [{ type: 'em' }] },
      { type: 'text', text: ' line' },
      { type: 'hard_break' },
      { type: 'text', text: 'next ' },
      { type: 'object_link', attrs: { ref: { entity_id: 'sales' }, label: 'Sales' } },
    ])
    expect(markdownToBlocks('Title\n---', 'h')).toEqual([{ type: 'heading', attrs: { block_id: 'h-1', level: 2 }, content: [{ type: 'text', text: 'Title' }] }])
    for (const md of ['', '   \n', '- ', '> ', '1. a\n\n   ```\n   code\n   ```\n', '####### h7', '| a |\n|---|\n']) {
      const blocks = markdownToBlocks(md, 'x')
      expect(blocks.length).toBeGreaterThan(0)
      expect(blocks.every((b) => typeof b.attrs?.block_id === 'string')).toBe(true)
    }
    expect(markdownToBlocks('- ', 'x')[0].content![0].content![0]).toEqual({ type: 'paragraph', attrs: { block_id: 'x-3' } })
  })

  it('pictures and embedded Blocks stand between the paragraphs, as in the core converter', () => {
    const types = (md: string) => markdownToBlocks(md, 'p').map((b) => [b.type, (b.content ?? []).map((n) => n.text ?? n.type).join('')])
    expect(markdownToBlocks('![桥](image:pic-1 "清晨的 \\"桥\\""){width=60%}', 'p')).toEqual([
      { type: 'image', attrs: { block_id: 'p-1', ref: { entity_id: 'pic-1' }, width: 60, alt: '桥', caption: '清晨的 "桥"' } },
    ])
    expect(types('one\n![](image:pic){width=40%}\n![](image:pic)\ntwo')).toEqual([['paragraph', 'one'], ['image', ''], ['image', ''], ['paragraph', 'two']])
    expect(types('before ![](embed:cell-1) after')).toEqual([['paragraph', 'before'], ['object_embed', ''], ['paragraph', 'after']])
    expect(markdownToBlocks('![](image:pic){width=400%}', 'p')).toEqual([
      { type: 'image', attrs: { block_id: 'p-1', ref: { entity_id: 'pic' }, alt: '', caption: '' } },
      { type: 'paragraph', attrs: { block_id: 'p-2' }, content: [{ type: 'text', text: '{width=400%}' }] },
    ])
    const link = { type: 'object_link', attrs: { ref: { entity_id: 'pic' }, label: 'Exit' } }
    expect(markdownToBlocks('- ![Exit](image:pic)', 'p')[0].content![0].content![0].content).toEqual([link])
    expect(markdownToBlocks('> ![Exit](image:pic)', 'p')[0].content![0].content).toEqual([link])
    expect(types('![Exit](https://example.com/a.png)')).toEqual([['paragraph', 'Exit']])
    const ids = JSON.stringify(markdownToBlocks('a ![](image:x) b ![](embed:y) c', 'p')).match(/"block_id":"[^"]+"/g)!
    expect(new Set(ids).size).toBe(5)
  })

  it('bare web addresses become links, as in the core converter', () => {
    const link = (href: string) => ({ type: 'link', attrs: { href } })
    // i18n-exempt: CJK punctuation right after an address is input
    const [p, q, code] = markdownToBlocks('见 https://example.com/a_b?utm_source=x&y=1，详情。\n\n(https://en.wikipedia.org/wiki/Rust_(language)). **https://b.org/x** `https://c.org` [https://d.org](https://e.org) xhttps://f.org http:// <https://g.org>\n\n```\nhttps://h.org\n```', 'u')
    expect(p.content).toEqual([
      { type: 'text', text: '见 ' },
      { type: 'text', text: 'https://example.com/a_b?utm_source=x&y=1', marks: [link('https://example.com/a_b?utm_source=x&y=1')] },
      { type: 'text', text: '，详情。' },
    ])
    expect(q.content).toEqual([
      { type: 'text', text: '(' },
      { type: 'text', text: 'https://en.wikipedia.org/wiki/Rust_(language)', marks: [link('https://en.wikipedia.org/wiki/Rust_(language)')] },
      { type: 'text', text: '). ' },
      { type: 'text', text: 'https://b.org/x', marks: [{ type: 'strong' }, link('https://b.org/x')] },
      { type: 'text', text: ' ' },
      { type: 'text', text: 'https://c.org', marks: [{ type: 'code' }] },
      { type: 'text', text: ' ' },
      { type: 'text', text: 'https://d.org', marks: [link('https://e.org')] },
      { type: 'text', text: ' xhttps://f.org http:// ' },
      { type: 'text', text: 'https://g.org', marks: [link('https://g.org')] },
    ])
    expect(code.content).toEqual([{ type: 'text', text: 'https://h.org' }])
  })
})

describe('commitOps', () => {
  type Call = { method: string; params: Record<string, unknown> }
  function transport(answer: (call: Call, n: number) => unknown) {
    const calls: Call[] = []
    return {
      calls,
      client: {
        call: async <T>(method: string, params: Record<string, unknown>): Promise<T> => {
          calls.push({ method, params })
          const out = answer({ method, params }, calls.length)
          if (out instanceof Error) throw out
          return out as T
        },
      },
    }
  }
  const ops = [{ op: 'entity.rename', entity_id: 'a', name: 'b', expect: { rev: 1 } }]
  const info = { ok: true, epoch: 'ep_x' }

  it('takes the epoch, sends one request with an idempotency key and answers the accepted result', async () => {
    const { calls, client } = transport((c) => (c.method === 'ws.get_info' ? info : { status: 'accepted', commit_id: 'cm1', seq: 7 }))
    const result = await commitOps(client, 'ws_1', ops, { message: 'rename a' })
    expect(result).toEqual({ status: 'accepted', commit_id: 'cm1', seq: 7 })
    expect(calls.map((c) => c.method)).toEqual(['ws.get_info', 'doc.commit'])
    expect(calls[1].params).toMatchObject({ protocol_version: AIWS_PROTOCOL_VERSION, workspace_id: 'ws_1', epoch: 'ep_x', message: 'rename a', operations: ops })
    expect(AIWS_PROTOCOL_VERSION).toBe('1.3')
    expect(calls[1].params.idempotency_key).toMatch(/^aiws-k/)
  })

  it('throws a conflict with the conflicting cells, and a refusal with its code, without resending', async () => {
    const conflicts = [{ entity_id: 'sales', selector: { kind: 'table_cell', record_id: 'r1', field_id: 'f' }, expected: { rev: 1 }, current: 3 }]
    const c1 = transport(() => ({ status: 'conflict', code: 'REVISION_CONFLICT', conflicts }))
    const conflict = await commitOps(c1.client, 'ws_1', ops, { epoch: 'ep_x' }).catch((e: AiwsFailure) => e)
    expect([conflict.code, conflict.data]).toEqual(['REVISION_CONFLICT', { conflicts }])
    expect(c1.calls).toHaveLength(1)
    const c2 = transport(() => ({ status: 'rejected', code: 'INVALID_OPERATION', sub_code: 'NAME_CONFLICT', errors: [{ code: 'INVALID_OPERATION', detail: 'name "b" already used' }] }))
    const refused = await commitOps(c2.client, 'ws_1', ops, { epoch: 'ep_x' }).catch((e: AiwsFailure) => e)
    expect([refused.code, refused.subCode, refused.message]).toEqual(['INVALID_OPERATION', 'NAME_CONFLICT', 'INVALID_OPERATION/NAME_CONFLICT: name "b" already used'])
    expect(c2.calls).toHaveLength(1)
    await expect(commitOps(c2.client, 'ws_1', [], { epoch: 'ep_x' })).rejects.toBeInstanceOf(AiwsFailure)
  })

  it('looks an unknown result up and finds it accepted', async () => {
    const { calls, client } = transport((c) => {
      if (c.method === 'doc.commit') return new Error('timeout')
      return { ok: true, status: 'accepted', result: { status: 'accepted', commit_id: 'cm2', seq: 9 } }
    })
    const result = await commitOps(client, 'ws_1', ops, { epoch: 'ep_x', idempotencyKey: 'key-1', retryDelayMs: 0 })
    expect(result.commit_id).toBe('cm2')
    expect(calls.map((c) => c.method)).toEqual(['doc.commit', 'doc.get_submission'])
    expect(calls[1].params).toEqual({ workspace_id: 'ws_1', epoch: 'ep_x', idempotency_key: 'key-1' })
  })

  it('resends with the same key when the service has not seen it, and gives up after the attempts', async () => {
    const { calls, client } = transport((c, n) => {
      if (c.method === 'doc.get_submission') return { ok: true, status: 'not_found' }
      return n === 1 ? new Error('network down') : { status: 'accepted', commit_id: 'cm3', seq: 10 }
    })
    expect((await commitOps(client, 'ws_1', ops, { epoch: 'ep_x', retryDelayMs: 0 })).commit_id).toBe('cm3')
    expect(calls.map((c) => c.method)).toEqual(['doc.commit', 'doc.get_submission', 'doc.commit'])
    expect(calls[2].params.idempotency_key).toBe(calls[0].params.idempotency_key)

    const down = transport((c) => (c.method === 'doc.get_submission' ? new Error('still down') : new Error('network down')))
    await expect(commitOps(down.client, 'ws_1', ops, { epoch: 'ep_x', retryDelayMs: 0, attempts: 2 })).rejects.toThrow('network down')
    expect(down.calls.map((c) => c.method)).toEqual(['doc.commit', 'doc.get_submission', 'doc.commit'])
  })

  it('adds a template to a Workspace and lists annotations over an AiWorkspaceClient', async () => {
    const rpc = { call: jest.fn().mockResolvedValue({ ok: true }) }
    const aiws = new AiWorkspaceClient(rpc as never)
    await aiws.extAddFromTemplate({ workspace_id: 'ws_1', pkg_id: 'paper', template_id: 'morning', parent_id: 'month', id_seed: 'ai-1130', params: { topic: 'AI' } })
    expect(rpc.call).toHaveBeenLastCalledWith('ext.add_from_template', { workspace_id: 'ws_1', pkg_id: 'paper', template_id: 'morning', parent_id: 'month', id_seed: 'ai-1130', params: { topic: 'AI' } })
    await aiws.listAnnotations('ws_1', { target_ids: ['lead'], parent_id: 'issue-content' })
    expect(rpc.call).toHaveBeenLastCalledWith('doc.list_annotations', { workspace_id: 'ws_1', target_ids: ['lead'], parent_id: 'issue-content' })
  })

  it('reuses a session page from the same extension instance and seed', async () => {
    const result = { ok: true, workspace_id: 'ws_1', root_id: 'show-late', roots: ['show-late'], ids: { '#block/agenda': 'show-late-agenda' }, head_seq: 7 }
    const rpc = { call: jest.fn().mockResolvedValueOnce({ ...result, created: true, commit_id: 'cm7' }).mockResolvedValueOnce({ ...result, created: false }) }
    const aiws = new AiWorkspaceClient(rpc as never)
    const request: AiwsAddPage = {
      workspace_id: 'ws_1', instance_id: 'seats', parent_id: 'surfaces', id_seed: 'show-late',
      page: {
        seed: 'show-late', title: '夜场', layout: 'flow',
        blocks: [{ id: 'agenda', payload: { view: { type: 'table' }, source_ref: { entity_id: 'talks' },
          filter: { op: 'cmp', field_id: 'slot', operator: 'eq', value: 'late' } } }],
      },
    }
    const first = await aiws.extAddFromTemplate(request)
    const again = await aiws.extAddFromTemplate(request)
    expect(rpc.call.mock.calls).toEqual([['ext.add_from_template', request], ['ext.add_from_template', request]])
    expect(first.ids['#block/agenda']).toBe('show-late-agenda')
    expect([first.created, again.created, again.root_id, again.head_seq]).toEqual([true, false, first.root_id, first.head_seq])
  })

  it('works over an AiWorkspaceClient (a business failure is not an unknown result)', async () => {
    const { calls, client } = transport((c) => (c.method === 'ws.get_info' ? { ok: false, error: { code: 'NOT_FOUND', retryable: false, detail: 'no such workspace' } } : { status: 'accepted' }))
    const aiws = new AiWorkspaceClient(client as never)
    await expect(commitOps(aiws, 'ws_1', ops)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(calls).toHaveLength(1)
  })
})

test('readMeta exposes the builtin contacts provider, cadence and deployment binding', async () => {
  const data = { mode: 'synced', write: 'refresh', binding: 'bound', owner_did: 'did:bns:alice',
    source: { kind: 'builtin', provider: 'contacts', refresh: { interval_s: 900 } } }
  const rpc = { call: jest.fn().mockResolvedValue({ entity_id: 'friends', data }) }
  const result = await new AiWorkspaceClient(rpc as never).readMeta('ws_1', 'friends')
  expect(rpc.call).toHaveBeenCalledWith('doc.read', { workspace_id: 'ws_1', entity_id: 'friends', as: 'meta' })
  expect(result.data?.binding).toBe('bound')
  if (result.data?.source?.kind !== 'builtin') throw new Error('missing builtin source')
  const provider: 'contacts' = result.data.source.provider
  expect(provider).toBe('contacts')
  expect(result.data.source.refresh?.interval_s).toBe(900)
})

test('pin, move, and unpin preserve the world geometry and use the read revision', () => {
  const viewport = { anchor: 'bottom-left' as const, w: 336, h: 56, role: 'toolbar' as const }
  const world = { x: 8, y: 9, w: 40, h: 60, rotation: 12 }
  const entity = { entity_id: 'days', struct_rev: 17, placement: { ...world, viewport } }
  expect(placeViewport({ ...entity, placement: world }, viewport)).toMatchObject({ expect: { rev: 17 }, placement: entity.placement })
  expect(move(entity, 'elsewhere')).toMatchObject({ placement: entity.placement, expect: { rev: 17 } })
  const phone = { ...viewport, role:'block' as const, device:'phone' as const, fill:'primary' as const, phone:{ w:280 } }
  expect(placeViewport(entity, phone)).toMatchObject({ expect: { rev: 17 }, placement: { ...world, viewport: phone } })
  expect(placeViewport(entity, null).placement).toEqual(world)
  expect(placeViewport({ ...entity, placement: { viewport } }, null).placement).toBeNull()
})
