/* Tree tables of AI Workspace (buckyos notepads/aiws-tree-table-todo.md H3, H5, H8): a table that declares `tree: {
 * parent_field, order_field? }` holds a tree in its records — the parent field of a record names its parent record.
 * `treeOf` gives what every reader shows: the read rules of the kernel (`core/src/tree.rs`, the service's SQL), checked
 * against the same vectors (`tests/fixtures/aiws-tree-vectors.json`). The rest are the edits of a tree — indent, outdent,
 * move — as targets and as operations, for the table, the to-do control and anything else that shows a tree. */

import { isOrderKey, orderKeyBetween, recordRef, recordRefId, setValuesOps, type Json, type Op, type RowLike } from './aiws_schedule'

/** A table's `payload.tree`. */
export interface TreeDecl {
  parent_field: string
  order_field?: string
}

/** A tree has at most this many levels; the record that would be on the next one starts a tree of its own. */
export const TREE_MAX_LEVELS = 32

/** One record as a tree view shows it. */
export interface TreeNode<T> {
  row: T
  /** 0 for a root. */
  depth: number
  /** It has children among the rows shown. */
  hasChildren: boolean
  /** Shown only as the ancestor of a matching record (dimmed, not counted). */
  context: boolean
  /** The parent as the read rules have it. */
  parent: T | null
}

/** `payload.tree` of a table as `doc.read` gives it, or null. */
export function treeDeclOf(payload: unknown): TreeDecl | null {
  const t = (payload as { tree?: unknown } | null | undefined)?.tree as Record<string, unknown> | undefined
  if (!t || typeof t !== 'object' || typeof t.parent_field !== 'string') return null
  return typeof t.order_field === 'string' ? { parent_field: t.parent_field, order_field: t.order_field } : { parent_field: t.parent_field }
}

/** The read rules over ids alone (the kernel's `tree::arrange`): `parents[i]` is what row `i` names (an id that is no
 * row counts as none), `matched[i]` whether the filter keeps it, `before` the order of two siblings. → the rows shown —
 * every match and the ancestors of each — in tree order. */
export function arrangeTree(ids: readonly string[], parents: readonly (string | null)[], matched: readonly boolean[], before: (a: number, b: number) => number): { index: number; depth: number; hasChildren: boolean; context: boolean; parent: number | null }[] {
  const n = ids.length
  const index = new Map<string, number>()
  ids.forEach((id, i) => index.set(id, i))
  const parent: (number | null)[] = parents.map((p) => (p !== null && index.has(p) ? index.get(p)! : null))
  // cycles: each row has one parent, so a walk up ends at a root or enters one cycle; cut it at its smallest id
  const state = new Uint8Array(n) // 0 new, 1 on the current walk, 2 settled
  for (let start = 0; start < n; start++) {
    if (state[start] !== 0) continue
    const walk: number[] = []
    let cur: number | null = start
    while (cur !== null && state[cur] === 0) {
      state[cur] = 1
      walk.push(cur)
      cur = parent[cur]
    }
    if (cur !== null && state[cur] === 1) {
      let cut = cur
      for (let i = walk.indexOf(cur); i < walk.length; i++) if (ids[walk[i]] < ids[cut]) cut = walk[i]
      parent[cut] = null
    }
    for (const w of walk) state[w] = 2
  }
  const children: number[][] = Array.from({ length: n }, () => [])
  const roots: number[] = []
  for (let i = 0; i < n; i++) {
    const p = parent[i]
    if (p === null) roots.push(i); else children[p].push(i)
  }
  // levels: the row that would be on level 33 starts a tree of its own
  const depth = new Int32Array(n)
  const queue = [...roots]
  for (let at = 0; at < queue.length; at++) {
    const i = queue[at]
    const kids = children[i]
    children[i] = []
    for (const c of kids) {
      if (depth[i] + 1 >= TREE_MAX_LEVELS) {
        parent[c] = null
        roots.push(c)
      } else {
        depth[c] = depth[i] + 1
        children[i].push(c)
      }
      queue.push(c)
    }
  }
  // what is shown: matches and their ancestors
  const shown = matched.map(Boolean)
  for (let i = 0; i < n; i++) {
    if (!matched[i]) continue
    for (let up = parent[i]; up !== null && !shown[up]; up = parent[up]) shown[up] = true
  }
  roots.sort(before)
  for (const c of children) c.sort(before)
  const out: { index: number; depth: number; hasChildren: boolean; context: boolean; parent: number | null }[] = []
  const stack = [...roots].reverse()
  while (stack.length) {
    const i = stack.pop()!
    if (!shown[i]) continue
    out.push({ index: i, depth: depth[i], hasChildren: children[i].some((c) => shown[c]), context: !matched[i], parent: parent[i] })
    for (let k = children[i].length - 1; k >= 0; k--) stack.push(children[i][k])
  }
  return out
}

export interface TreeOptions<T> {
  /** The table's id: a parent value that names another table is no parent. */
  tableId?: string
  /** The rows a filter keeps (default: all); their ancestors are shown as context. */
  matched?: (row: T) => boolean
  /** The view's sorts, among siblings; ties fall to the order field, then to the order the rows were given in. */
  compare?: (a: T, b: T) => number
  /** The view's manual order when the table declares no order field: `{ record_id: position key }`; rows without a
   * position follow in the order given. */
  rowOrder?: Record<string, string>
}

/** The records of a tree table as a tree view shows them (H3): `rows` in the table's own order (creation order, as
 * `doc.query` gives it), `tree` the table's declaration. Siblings go by `compare`, then by the order field (records
 * without a key last), then by `rowOrder`, then as given. */
export function treeOf<T extends RowLike>(rows: readonly T[], tree: TreeDecl, opts: TreeOptions<T> = {}): TreeNode<T>[] {
  const ids = rows.map((r) => r.record_id)
  const parents = rows.map((r) => recordRefId(r.values[tree.parent_field], opts.tableId))
  const matched = rows.map((r) => (opts.matched ? opts.matched(r) : true))
  const key = (i: number): string | null => {
    const v = tree.order_field ? rows[i].values[tree.order_field] : opts.rowOrder?.[ids[i]]
    return typeof v === 'string' && v !== '' ? v : null
  }
  const before = (a: number, b: number): number => {
    const c = opts.compare ? opts.compare(rows[a], rows[b]) : 0
    if (c) return c
    const ka = key(a), kb = key(b)
    if (ka !== kb) return ka === null ? 1 : kb === null ? -1 : ka < kb ? -1 : 1
    return a - b
  }
  return arrangeTree(ids, parents, matched, before).map((p) => ({ row: rows[p.index], depth: p.depth, hasChildren: p.hasChildren, context: p.context, parent: p.parent === null ? null : rows[p.parent] }))
}

/** The ancestors of a record, root first, as the read rules have them. */
export function treePath<T extends RowLike>(nodes: readonly TreeNode<T>[], recordId: string): T[] {
  const by = new Map(nodes.map((n) => [n.row.record_id, n]))
  const out: T[] = []
  for (let p = by.get(recordId)?.parent ?? null; p; p = by.get(p.record_id)?.parent ?? null) out.unshift(p)
  return out
}

/** A record and everything under it, in tree order. */
export function subtreeOf<T extends RowLike>(nodes: readonly TreeNode<T>[], recordId: string): TreeNode<T>[] {
  const at = nodes.findIndex((n) => n.row.record_id === recordId)
  if (at < 0) return []
  let end = at + 1
  while (end < nodes.length && nodes[end].depth > nodes[at].depth) end++
  return nodes.slice(at, end)
}

/** Of several records, those with no ancestor among them: what a move, an indent or a delete of a selection acts on
 * (the rest follows its ancestor). In tree order. */
export function topmostOf<T extends RowLike>(nodes: readonly TreeNode<T>[], recordIds: Iterable<string>): TreeNode<T>[] {
  const picked = new Set(recordIds)
  const by = new Map(nodes.map((n) => [n.row.record_id, n]))
  return nodes.filter((n) => {
    if (!picked.has(n.row.record_id)) return false
    for (let p = n.parent; p; p = by.get(p.record_id)?.parent ?? null) if (picked.has(p.record_id)) return false
    return true
  })
}

/** How many levels a record's subtree has (1: no children). */
export function subtreeLevels<T extends RowLike>(nodes: readonly TreeNode<T>[], recordId: string): number {
  const sub = subtreeOf(nodes, recordId)
  return sub.length ? Math.max(...sub.map((n) => n.depth)) - sub[0].depth + 1 : 0
}

/** Where a record goes: under `parent` (null: a root), after the sibling `after` (null: first; undefined: last). */
export interface TreePlace {
  parent: string | null
  after?: string | null
}

function siblingsOf<T extends RowLike>(nodes: readonly TreeNode<T>[], parent: string | null): TreeNode<T>[] {
  return nodes.filter((n) => (n.parent?.record_id ?? null) === parent)
}

/** May the record go under `parent`? Not under itself or its own descendants, and the tree stays within 32 levels. */
export function canPlaceUnder<T extends RowLike>(nodes: readonly TreeNode<T>[], recordId: string, parent: string | null): boolean {
  if (parent === null) return true
  if (parent === recordId || subtreeOf(nodes, recordId).some((n) => n.row.record_id === parent)) return false
  const target = nodes.find((n) => n.row.record_id === parent)
  return !!target && target.depth + 1 + subtreeLevels(nodes, recordId) <= TREE_MAX_LEVELS
}

/** Indent: the record becomes the last child of the sibling before it. Null when it has none (or the tree would get too
 * deep). */
export function indentPlace<T extends RowLike>(nodes: readonly TreeNode<T>[], recordId: string): TreePlace | null {
  const node = nodes.find((n) => n.row.record_id === recordId)
  if (!node) return null
  const siblings = siblingsOf(nodes, node.parent?.record_id ?? null)
  const at = siblings.findIndex((n) => n.row.record_id === recordId)
  if (at <= 0) return null
  const parent = siblings[at - 1].row.record_id
  return canPlaceUnder(nodes, recordId, parent) ? { parent } : null
}

/** Outdent: the record becomes the next sibling of its parent; the siblings after it stay where they are. Null for a
 * root. */
export function outdentPlace<T extends RowLike>(nodes: readonly TreeNode<T>[], recordId: string): TreePlace | null {
  const node = nodes.find((n) => n.row.record_id === recordId)
  if (!node?.parent) return null
  const parent = nodes.find((n) => n.row.record_id === node.parent!.record_id)
  return { parent: parent?.parent?.record_id ?? null, after: node.parent.record_id }
}

/** The order key that puts a record at `place` among the siblings there (the moved records left out), by the table's
 * order field. Siblings without a key are behind every key, so a place among them is the end of the keyed ones. */
export function orderKeyAt<T extends RowLike>(nodes: readonly TreeNode<T>[], tree: TreeDecl, place: TreePlace, moving: Iterable<string> = []): string | null {
  if (!tree.order_field) return null
  const skip = new Set(moving)
  const keyOf = (n: TreeNode<T>) => {
    const k = n.row.values[tree.order_field!]
    return isOrderKey(k) ? k : null
  }
  const siblings = siblingsOf(nodes, place.parent).filter((n) => !skip.has(n.row.record_id))
  const keys = siblings.map(keyOf)
  let at = siblings.length
  if (place.after === null) at = 0
  else if (place.after !== undefined) {
    const i = siblings.findIndex((n) => n.row.record_id === place.after)
    at = i < 0 ? siblings.length : i + 1
  }
  let lo: string | null = null
  for (let i = at - 1; i >= 0 && lo === null; i--) lo = keys[i]
  let hi: string | null = null
  for (let i = at; i < keys.length && hi === null; i++) hi = keys[i]
  // keys are not always in step with the order shown (a sort, records without a key): keep the pair usable
  if (lo !== null && hi !== null && lo >= hi) hi = null
  return orderKeyBetween(lo, hi)
}

/** The operations that put `rows` (each with what is under it) at `place`, in the order given: the parent field and,
 * when the table declares one, the order field of each — every cell expected at the revision it was read with. One
 * Commit, one undo. */
export function treeMoveOps<T extends RowLike>(sourceId: string, nodes: readonly TreeNode<T>[], tree: TreeDecl, rows: readonly T[], place: TreePlace): Op[] {
  const moving = rows.map((r) => r.record_id)
  const ops: Op[] = []
  let after = place.after
  let lo: string | null | undefined
  for (const row of rows) {
    const changes: Record<string, Json | undefined> = {}
    const was = recordRefId(row.values[tree.parent_field], sourceId)
    if (was !== place.parent) changes[tree.parent_field] = place.parent === null ? null : recordRef(sourceId, place.parent)
    if (tree.order_field) {
      // the first goes to the place, the rest right after it
      const key = lo === undefined ? orderKeyAt(nodes, tree, { parent: place.parent, after }, moving) : nextKey(nodes, tree, place, moving, lo)
      if (key !== null && key !== row.values[tree.order_field]) changes[tree.order_field] = key
      lo = key
    }
    ops.push(...setValuesOps(sourceId, row, changes))
    after = row.record_id
  }
  return ops
}

function nextKey<T extends RowLike>(nodes: readonly TreeNode<T>[], tree: TreeDecl, place: TreePlace, moving: string[], lo: string | null): string | null {
  // the key after `lo` and before the first keyed sibling behind the place
  const skip = new Set(moving)
  const siblings = siblingsOf(nodes, place.parent).filter((n) => !skip.has(n.row.record_id))
  let at = siblings.length
  if (place.after === null) at = 0
  else if (place.after !== undefined) {
    const i = siblings.findIndex((n) => n.row.record_id === place.after)
    at = i < 0 ? siblings.length : i + 1
  }
  let hi: string | null = null
  for (let i = at; i < siblings.length && hi === null; i++) {
    const k = siblings[i].row.values[tree.order_field!]
    hi = isOrderKey(k) ? k : null
  }
  if (lo !== null && hi !== null && lo >= hi) hi = null
  return orderKeyBetween(lo, hi)
}

/** “Delete this one only”: the operations that move a record's children up to its own parent, in its place, before it
 * is deleted. */
export function liftChildrenOps<T extends RowLike>(sourceId: string, nodes: readonly TreeNode<T>[], tree: TreeDecl, recordId: string): Op[] {
  const node = nodes.find((n) => n.row.record_id === recordId)
  if (!node) return []
  const children = siblingsOf(nodes, recordId).map((n) => n.row)
  return treeMoveOps(sourceId, nodes, tree, children, { parent: node.parent?.record_id ?? null, after: recordId })
}

/** A tree as an indented plain-text list (what copying rows of a tree view puts on the clipboard): two spaces a level
 * below the shallowest row given. */
export function outlineText<T extends RowLike>(nodes: readonly TreeNode<T>[], title: (row: T) => string): string {
  if (!nodes.length) return ''
  const base = Math.min(...nodes.map((n) => n.depth))
  return nodes.map((n) => `${'  '.repeat(n.depth - base)}- ${title(n.row).replace(/\s*\n\s*/g, ' ')}`).join('\n')
}
