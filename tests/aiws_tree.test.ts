import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { recordRef, recordRefId, type Op, type RowLike } from '../src/aiws_schedule'
import {
  canPlaceUnder, indentPlace, liftChildrenOps, orderKeyAt, outdentPlace, outlineText, subtreeLevels, subtreeOf, topmostOf, treeDeclOf, treeMoveOps, treeOf, treePath,
  TREE_MAX_LEVELS, type TreeDecl,
} from '../src/aiws_tree'

const FIXTURE = join(__dirname, 'fixtures', 'aiws-tree-vectors.json')
const KERNEL = join(__dirname, '..', '..', 'buckyos', 'src', 'frame', 'aiworkspace', 'fixtures', 'vectors', 'tree.json')

interface Case {
  name: string
  order_field: boolean
  rows: { id: string; parent: string | null; order: string | null }[]
  matched: string[] | null
  expect: { id: string; depth: number; has_children: boolean; context: boolean; parent: string | null }[]
}
const vectors: { max_levels: number; cases: Case[] } = JSON.parse(readFileSync(FIXTURE, 'utf8'))

const TABLE = 'plan'
const row = (id: string, parent: string | null, order: string | null = null, title = id): RowLike => ({
  record_id: id, rev: 1, revs: { parent: 1, order: 1 },
  values: { title, ...(parent ? { parent: recordRef(TABLE, parent) } : {}), ...(order ? { order } : {}) },
})

describe('tree tables: the kernel vectors', () => {
  it('is the copy the kernel wrote', () => {
    if (existsSync(KERNEL)) expect(JSON.parse(readFileSync(KERNEL, 'utf8'))).toEqual(vectors)
    expect(vectors.max_levels).toBe(TREE_MAX_LEVELS)
  })
  for (const c of vectors.cases) {
    it(c.name, () => {
      const rows = c.rows.map((r) => row(r.id, r.parent, r.order))
      const tree: TreeDecl = c.order_field ? { parent_field: 'parent', order_field: 'order' } : { parent_field: 'parent' }
      const matched = c.matched ? new Set(c.matched) : null
      const got = treeOf(rows, tree, { tableId: TABLE, matched: matched ? (r) => matched.has(r.record_id) : undefined })
      expect(got.map((n) => ({ id: n.row.record_id, depth: n.depth, has_children: n.hasChildren, context: n.context, parent: n.parent?.record_id ?? null }))).toEqual(c.expect)
    })
  }
})

describe('tree tables: reading', () => {
  it('reads the declaration and parent values', () => {
    expect(treeDeclOf({ tree: { parent_field: 'parent', order_field: 'order' } })).toEqual({ parent_field: 'parent', order_field: 'order' })
    expect(treeDeclOf({ tree: { parent_field: 'p' } })).toEqual({ parent_field: 'p' })
    expect(treeDeclOf({})).toBeNull()
    expect(treeDeclOf(null)).toBeNull()
    expect(recordRefId(recordRef(TABLE, 'a'), TABLE)).toBe('a')
    expect(recordRefId(recordRef('other', 'a'), TABLE)).toBeNull()
    expect(recordRefId({ ...(recordRef(TABLE, 'a') as object), workspace_id: 'w2' }, TABLE)).toBeNull()
    expect(recordRefId('a')).toBe('a')
    expect(recordRefId(null)).toBeNull()
  })
  it('sorts siblings by the view, then the order field, and keeps children under their parent', () => {
    const rows = [row('a', null, 'b', 'zeta'), row('b', null, 'a', 'alpha'), row('a1', 'a', 'b'), row('a2', 'a', 'a'), row('c', null, null)]
    const tree = { parent_field: 'parent', order_field: 'order' }
    expect(treeOf(rows, tree, { tableId: TABLE }).map((n) => n.row.record_id)).toEqual(['b', 'a', 'a2', 'a1', 'c'])
    const byTitle = treeOf(rows, tree, { tableId: TABLE, compare: (x, y) => String(y.values.title).localeCompare(String(x.values.title)) })
    expect(byTitle.map((n) => n.row.record_id)).toEqual(['a', 'a2', 'a1', 'c', 'b'])
    // no order field: the view's manual order, then as given
    const manual = treeOf(rows, { parent_field: 'parent' }, { tableId: TABLE, rowOrder: { c: 'a', a: 'b' } })
    expect(manual.map((n) => n.row.record_id)).toEqual(['c', 'a', 'a1', 'a2', 'b'])
  })
  it('gives paths, subtrees and the topmost of a selection', () => {
    const rows = [row('a', null), row('a1', 'a'), row('a11', 'a1'), row('a2', 'a'), row('b', null)]
    const nodes = treeOf(rows, { parent_field: 'parent' }, { tableId: TABLE })
    expect(treePath(nodes, 'a11').map((r) => r.record_id)).toEqual(['a', 'a1'])
    expect(treePath(nodes, 'a')).toEqual([])
    expect(subtreeOf(nodes, 'a').map((n) => n.row.record_id)).toEqual(['a', 'a1', 'a11', 'a2'])
    expect(subtreeLevels(nodes, 'a')).toBe(3)
    expect(subtreeLevels(nodes, 'b')).toBe(1)
    expect(topmostOf(nodes, ['a11', 'a1', 'b', 'a2']).map((n) => n.row.record_id)).toEqual(['a1', 'a2', 'b'])
    expect(outlineText(subtreeOf(nodes, 'a1'), (r) => String(r.values.title))).toBe('- a1\n  - a11')
    expect(outlineText(nodes, (r) => String(r.values.title))).toBe('- a\n  - a1\n    - a11\n  - a2\n- b')
  })
})

/** Apply `table.set_values` / `table.unset_values` to rows. */
function apply(rows: RowLike[], ops: Op[]): RowLike[] {
  const out = rows.map((r) => ({ ...r, values: { ...r.values } }))
  for (const op of ops) {
    if (op.op === 'table.set_values') for (const v of op.values as { record_id: string; field_id: string; value: never }[]) out.find((r) => r.record_id === v.record_id)!.values[v.field_id] = v.value
    if (op.op === 'table.unset_values') for (const v of op.values as { record_id: string; field_id: string }[]) delete out.find((r) => r.record_id === v.record_id)!.values[v.field_id]
  }
  return out
}

describe('tree tables: editing', () => {
  const tree: TreeDecl = { parent_field: 'parent', order_field: 'order' }
  const start = () => [row('a', null, 'b'), row('a1', 'a', 'b'), row('a2', 'a', 'd'), row('a3', 'a', 'f'), row('b', null, 'd'), row('c', null, 'f')]
  const shape = (rows: RowLike[]) => treeOf(rows, tree, { tableId: TABLE }).map((n) => `${'.'.repeat(n.depth)}${n.row.record_id}`)

  it('indents under the sibling before and outdents to after the parent', () => {
    const rows = start()
    const nodes = treeOf(rows, tree, { tableId: TABLE })
    expect(indentPlace(nodes, 'a')).toBeNull()
    expect(indentPlace(nodes, 'a1')).toBeNull()
    expect(indentPlace(nodes, 'b')).toEqual({ parent: 'a' })
    expect(outdentPlace(nodes, 'a')).toBeNull()
    expect(outdentPlace(nodes, 'a2')).toEqual({ parent: null, after: 'a' })

    const indented = apply(rows, treeMoveOps(TABLE, nodes, tree, [rows[4]], indentPlace(nodes, 'b')!))
    expect(shape(indented)).toEqual(['a', '.a1', '.a2', '.a3', '.b', 'c'])
    // outdent: right after the parent; the siblings behind it stay
    const outdented = apply(rows, treeMoveOps(TABLE, nodes, tree, [rows[2]], outdentPlace(nodes, 'a2')!))
    expect(shape(outdented)).toEqual(['a', '.a1', '.a3', 'a2', 'b', 'c'])
    expect(recordRefId(outdented[2].values.parent, TABLE)).toBeNull()
  })
  it('moves several records in order, each cell at the revision read', () => {
    const rows = start()
    const nodes = treeOf(rows, tree, { tableId: TABLE })
    const ops = treeMoveOps(TABLE, nodes, tree, [rows[4], rows[5]], { parent: 'a', after: 'a1' })
    expect(shape(apply(rows, ops))).toEqual(['a', '.a1', '.b', '.c', '.a2', '.a3'])
    for (const op of ops) for (const v of op.values as { expect: { rev: number } }[]) expect(v.expect).toEqual({ rev: 1 })
    // first, and last
    expect(shape(apply(rows, treeMoveOps(TABLE, nodes, tree, [rows[5]], { parent: 'a', after: null })))).toEqual(['a', '.c', '.a1', '.a2', '.a3', 'b'])
    expect(shape(apply(rows, treeMoveOps(TABLE, nodes, tree, [rows[1]], { parent: null })))).toEqual(['a', '.a2', '.a3', 'b', 'c', 'a1'])
    // a move within the same parent writes the order only
    const same = treeMoveOps(TABLE, nodes, tree, [rows[3]], { parent: 'a', after: null })
    expect(same).toHaveLength(1)
    expect((same[0].values as { field_id: string }[]).map((v) => v.field_id)).toEqual(['order'])
  })
  it('refuses a place under the record itself, its descendants, or past 32 levels', () => {
    const rows = [row('a', null), row('a1', 'a'), row('a11', 'a1'), row('b', null)]
    const nodes = treeOf(rows, { parent_field: 'parent' }, { tableId: TABLE })
    expect(canPlaceUnder(nodes, 'a', 'a')).toBe(false)
    expect(canPlaceUnder(nodes, 'a', 'a11')).toBe(false)
    expect(canPlaceUnder(nodes, 'a', 'b')).toBe(true)
    expect(canPlaceUnder(nodes, 'a', null)).toBe(true)
    expect(canPlaceUnder(nodes, 'a', 'gone')).toBe(false)
    const chain = Array.from({ length: TREE_MAX_LEVELS }, (_, i) => row(`n${String(i).padStart(2, '0')}`, i ? `n${String(i - 1).padStart(2, '0')}` : null))
    const deep = treeOf([...chain, row('x', null), row('x1', 'x')], { parent_field: 'parent' }, { tableId: TABLE })
    expect(canPlaceUnder(deep, 'x1', 'n30')).toBe(true)
    expect(canPlaceUnder(deep, 'x1', 'n31')).toBe(false)
    expect(canPlaceUnder(deep, 'x', 'n30')).toBe(false)
  })
  it('without an order field a move writes the parent only', () => {
    const rows = [row('a', null), row('b', null)]
    const decl = { parent_field: 'parent' }
    const nodes = treeOf(rows, decl, { tableId: TABLE })
    expect(orderKeyAt(nodes, decl, { parent: 'a' })).toBeNull()
    const ops = treeMoveOps(TABLE, nodes, decl, [rows[1]], { parent: 'a' })
    expect(ops).toEqual([{ op: 'table.set_values', source_id: TABLE, values: [{ record_id: 'b', field_id: 'parent', expect: { rev: 1 }, value: recordRef(TABLE, 'a') }] }])
  })
  it('lifts the children of a record deleted alone into its place', () => {
    const rows = start()
    const nodes = treeOf(rows, tree, { tableId: TABLE })
    const lifted = apply(rows, liftChildrenOps(TABLE, nodes, tree, 'a')).filter((r) => r.record_id !== 'a')
    expect(shape(lifted)).toEqual(['a1', 'a2', 'a3', 'b', 'c'])
    expect(liftChildrenOps(TABLE, nodes, tree, 'b')).toEqual([])
  })
  it('places among siblings that have no key yet', () => {
    const rows = [row('a', null, 'b'), row('b', null, null), row('c', null, null), row('d', null, 'd')]
    const nodes = treeOf(rows, tree, { tableId: TABLE })
    // shown: a, d, b, c — after b there is no keyed sibling behind
    const key = orderKeyAt(nodes, tree, { parent: null, after: 'b' })!
    expect(key > 'd').toBe(true)
    expect(orderKeyAt(nodes, tree, { parent: null, after: 'a' })! > 'b' && orderKeyAt(nodes, tree, { parent: null, after: 'a' })! < 'd').toBe(true)
  })
})
