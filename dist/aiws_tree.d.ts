import { type Op, type RowLike } from './aiws_schedule';
/** A table's `payload.tree`. */
export interface TreeDecl {
    parent_field: string;
    order_field?: string;
}
/** A tree has at most this many levels; the record that would be on the next one starts a tree of its own. */
export declare const TREE_MAX_LEVELS = 32;
/** One record as a tree view shows it. */
export interface TreeNode<T> {
    row: T;
    /** 0 for a root. */
    depth: number;
    /** It has children among the rows shown. */
    hasChildren: boolean;
    /** Shown only as the ancestor of a matching record (dimmed, not counted). */
    context: boolean;
    /** The parent as the read rules have it. */
    parent: T | null;
}
/** `payload.tree` of a table as `doc.read` gives it, or null. */
export declare function treeDeclOf(payload: unknown): TreeDecl | null;
/** The read rules over ids alone (the kernel's `tree::arrange`): `parents[i]` is what row `i` names (an id that is no
 * row counts as none), `matched[i]` whether the filter keeps it, `before` the order of two siblings. → the rows shown —
 * every match and the ancestors of each — in tree order. */
export declare function arrangeTree(ids: readonly string[], parents: readonly (string | null)[], matched: readonly boolean[], before: (a: number, b: number) => number): {
    index: number;
    depth: number;
    hasChildren: boolean;
    context: boolean;
    parent: number | null;
}[];
export interface TreeOptions<T> {
    /** The table's id: a parent value that names another table is no parent. */
    tableId?: string;
    /** The rows a filter keeps (default: all); their ancestors are shown as context. */
    matched?: (row: T) => boolean;
    /** The view's sorts, among siblings; ties fall to the order field, then to the order the rows were given in. */
    compare?: (a: T, b: T) => number;
    /** The view's manual order when the table declares no order field: `{ record_id: position key }`; rows without a
     * position follow in the order given. */
    rowOrder?: Record<string, string>;
}
/** The records of a tree table as a tree view shows them (H3): `rows` in the table's own order (creation order, as
 * `doc.query` gives it), `tree` the table's declaration. Siblings go by `compare`, then by the order field (records
 * without a key last), then by `rowOrder`, then as given. */
export declare function treeOf<T extends RowLike>(rows: readonly T[], tree: TreeDecl, opts?: TreeOptions<T>): TreeNode<T>[];
/** The ancestors of a record, root first, as the read rules have them. */
export declare function treePath<T extends RowLike>(nodes: readonly TreeNode<T>[], recordId: string): T[];
/** A record and everything under it, in tree order. */
export declare function subtreeOf<T extends RowLike>(nodes: readonly TreeNode<T>[], recordId: string): TreeNode<T>[];
/** Of several records, those with no ancestor among them: what a move, an indent or a delete of a selection acts on
 * (the rest follows its ancestor). In tree order. */
export declare function topmostOf<T extends RowLike>(nodes: readonly TreeNode<T>[], recordIds: Iterable<string>): TreeNode<T>[];
/** How many levels a record's subtree has (1: no children). */
export declare function subtreeLevels<T extends RowLike>(nodes: readonly TreeNode<T>[], recordId: string): number;
/** Where a record goes: under `parent` (null: a root), after the sibling `after` (null: first; undefined: last). */
export interface TreePlace {
    parent: string | null;
    after?: string | null;
}
/** May the record go under `parent`? Not under itself or its own descendants, and the tree stays within 32 levels. */
export declare function canPlaceUnder<T extends RowLike>(nodes: readonly TreeNode<T>[], recordId: string, parent: string | null): boolean;
/** Indent: the record becomes the last child of the sibling before it. Null when it has none (or the tree would get too
 * deep). */
export declare function indentPlace<T extends RowLike>(nodes: readonly TreeNode<T>[], recordId: string): TreePlace | null;
/** Outdent: the record becomes the next sibling of its parent; the siblings after it stay where they are. Null for a
 * root. */
export declare function outdentPlace<T extends RowLike>(nodes: readonly TreeNode<T>[], recordId: string): TreePlace | null;
/** The order key that puts a record at `place` among the siblings there (the moved records left out), by the table's
 * order field. Siblings without a key are behind every key, so a place among them is the end of the keyed ones. */
export declare function orderKeyAt<T extends RowLike>(nodes: readonly TreeNode<T>[], tree: TreeDecl, place: TreePlace, moving?: Iterable<string>): string | null;
/** The operations that put `rows` (each with what is under it) at `place`, in the order given: the parent field and,
 * when the table declares one, the order field of each — every cell expected at the revision it was read with. One
 * Commit, one undo. */
export declare function treeMoveOps<T extends RowLike>(sourceId: string, nodes: readonly TreeNode<T>[], tree: TreeDecl, rows: readonly T[], place: TreePlace): Op[];
/** “Delete this one only”: the operations that move a record's children up to its own parent, in its place, before it
 * is deleted. */
export declare function liftChildrenOps<T extends RowLike>(sourceId: string, nodes: readonly TreeNode<T>[], tree: TreeDecl, recordId: string): Op[];
/** A tree as an indented plain-text list (what copying rows of a tree view puts on the clipboard): two spaces a level
 * below the shallowest row given. */
export declare function outlineText<T extends RowLike>(nodes: readonly TreeNode<T>[], title: (row: T) => string): string;
//# sourceMappingURL=aiws_tree.d.ts.map