import { type Json, type Op, type RowLike } from './aiws_schedule';
/** A field of a table as `doc.read` answers it (`content.fields[]`). */
export interface AiwsFieldRead {
    field_id: string;
    name: string;
    type: string;
    options?: {
        option_id: string;
        label: string;
        color?: string;
        icon?: Json;
    }[];
    currency?: string;
    order_key?: string;
    def_rev?: number;
    /** An `object_ref` field: `record` with `ref_table` is a record reference (a cell takes a record id). */
    ref_purpose?: string;
    ref_table?: string;
    /** A `person` field that holds several people. */
    multiple?: boolean;
}
/** A table as `doc.read` answers it (`entity_id`, `content.fields`), or `{ entity_id, fields }`. */
export interface AiwsTableRead {
    entity_id: string;
    content?: {
        fields?: AiwsFieldRead[];
    } | null;
    fields?: AiwsFieldRead[];
}
/** A record as `doc.read` with a `table_record` selector answers it (the record is its `content`), the record
 * itself, or the SQL `_record` column (JSON text). */
export type AiwsRecordRead = RowLike | {
    content: RowLike;
} | string;
export type AiwsViewport = {
    anchor: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
    dx?: number;
    dy?: number;
    w: number;
    h: number;
    device?: 'desktop' | 'phone';
    fill?: 'primary' | 'alternate';
    phone?: Partial<Pick<AiwsViewport, 'anchor' | 'dx' | 'dy' | 'w' | 'h'>>;
    role?: 'toolbar' | 'block';
};
export type AiwsPlacement = {
    x: number | 'auto';
    y: number | 'auto';
    w: number | 'auto';
    h: number | 'auto';
    rotation?: number;
    slot_hint?: string;
    viewport?: AiwsViewport;
} | {
    viewport: AiwsViewport;
};
/** An entity as `doc.read` answers it (the envelope: `meta_rev`, `struct_rev`, `content.key_revs`), or as
 * `doc.read { as: "meta" }` does (`version`). */
export interface AiwsEntityRead {
    placement?: AiwsPlacement | null;
    entity_id: string;
    meta_rev?: number;
    struct_rev?: number | null;
    version?: {
        meta_rev?: number;
        struct_rev?: number | null;
    };
    content?: {
        key_revs?: Record<string, number>;
    } | null;
}
export interface AiwsBlockState {
    block_id: string;
    hash: string;
    struct_rev: number;
}
/** A rich text as `doc.read` answers it: `content.blocks` holds each block's `hash` and `struct_rev`. */
export interface AiwsRichTextRead {
    entity_id: string;
    /** `blocks`: each block's state; `content`: the document, its top-level blocks in order (as `doc.read` answers). */
    content?: {
        blocks?: Record<string, {
            hash: string;
            struct_rev: number;
        }>;
        content?: {
            content?: {
                attrs?: Record<string, unknown>;
            }[];
        };
    } | null;
}
/** A block as `doc.read` with a `richtext_block` selector answers it (in `content`), or its state itself. */
export type AiwsBlockRead = AiwsBlockState | {
    content: AiwsBlockState;
};
/** The field a key names: its name first, else its field id. */
export declare function fieldNamed(table: AiwsTableRead, key: string): AiwsFieldRead;
/** A cell value from its display form (what the body and the SQL display columns show) or its stored form: a select
 * takes its label (or option id), a multi-select an array of them (or `a; b`, or the JSON array text), a number a
 * numeric string, a boolean `true` / `false` / 1 / 0, a decimal a number, a currency `{ amount, currency }`, an amount,
 * or `USD 12.50`, an object reference `{ entity_id }` or an entity id (a path must be resolved first), a record
 * reference (`ref_table`) the record's id, a person a principal id (several: an array or `a; b`), a json field an
 * object or its JSON text. A date or a datetime of a table with a base date also takes a relative value, loosely
 * written (`-3`, `-3d`, `D+2`, `D0 9:15`: stored as `D-3`, `D2`, `D0T09:15`). `null` stays `null` (unset). */
export declare function cellValue(field: AiwsFieldRead, value: unknown): Json;
/** `table.insert_records` of rows keyed by field name (or field id), values in display form (`cellValue`). A row's
 * `_id` (when no field is named so) is its record id; one is generated otherwise. */
export declare function tableInsert(table: AiwsTableRead, rows: Record<string, unknown>[], opts?: {
    newRecordId?: () => string;
}): Op[];
/** `table.set_values` / `table.unset_values` (null unsets) of one record, keyed by field name, each cell expected at
 * the rev of `read` — the record as read (`doc.read` with `{ kind: "table_record", record_id }`, or SQL `_record`). */
export declare function tableSet(table: AiwsTableRead, recordId: string, values: Record<string, unknown>, read: AiwsRecordRead): Op[];
/** `table.delete_records`, each record expected at the rev it was read with (`reads`: the records as read). */
export declare function tableDelete(table: AiwsTableRead | string, recordIds: string[], reads: AiwsRecordRead[]): Op[];
/** A field to add: `options` are labels (or `{ label, option_id? }`) of a select / multi-select. */
export interface AiwsFieldInput {
    name: string;
    type: string;
    field_id?: string;
    options?: (string | {
        label: string;
        option_id?: string;
        color?: string;
        icon?: Json;
    })[];
    required?: boolean;
    nullable?: boolean;
    unique?: boolean;
    description?: string;
    scale?: number;
    currency?: string;
    max_items?: number;
    ref_purpose?: "image" | "canvas" | "record";
    /** With `ref_purpose: "record"`: the table whose records the field refers to (itself for a tree's parent field). */
    ref_table?: string;
    /** A `person` field that holds several people. */
    multiple?: boolean;
    target_types?: string[];
    /** What a new record holds when its insert does not give this field (display form, like a cell: a select takes its
     * label); not on submitter, unique or object_ref fields. */
    default?: unknown;
}
/** `table.add_field`: a generated field id (and option ids), placed after the last field; a required field of a table
 * with records needs `backfill` (display form); `default` (display form) is what new records get when they do not
 * give the field. */
export declare function fieldAdd(table: AiwsTableRead, def: AiwsFieldInput, opts?: {
    backfill?: unknown;
}): Op;
/** `table.add_option`: a new option `label` of a select / multi-select field (by name), expected at the field's
 * `def_rev` as read. */
export declare function optionAdd(table: AiwsTableRead, field: string, label: string, opts?: {
    option_id?: string;
    index?: number;
    color?: string;
    icon?: Json;
}): Op;
/** Declares a table as a tree (树形表格): its `tree` key `{ parent_field, order_field? }` — `parent_field` a record
 * reference to the table itself, `order_field` a text field of order keys — or removes the declaration (`null`). Needs
 * the table's `structure`; expected at the key's rev as read. */
export declare function tableTree(table: AiwsEntityRead, decl: {
    parent_field: string;
    order_field?: string;
} | null): Op;
/** A table's base date (`base_date`): `{ date }` written on the table (`date: null`: not decided yet), or `{ ref }` to
 * a date kept elsewhere (a `table_cell` of another table's record, an `entity_prop` of a Block's `config`); `name`
 * says what the day is called ("departure"), `tz` (IANA) is the zone of relative times without an offset. With one,
 * the table's dates and datetimes take relative values (`D-3`, `D0T09:15`). `null` removes it (refused while the table
 * holds relative values). Needs the table's `structure`. */
export declare function tableBaseDate(table: AiwsEntityRead, base: {
    date?: string | null;
    ref?: Json;
    name?: string;
    tz?: string;
} | null): Op;
/** A table's view part (`view`): `{ tables: { <alias>: { entity_id } }, columns: { <field_id>: "<expression>" } }` on
 * a table with records — each named field (declared with `table.add_field` first) is computed per record, `self` is
 * the record's own row, columns are read by field id — or `{ tables, sql, row_key }` on a table created with
 * `data_mode: "view"`, whose rows are the SELECT's result. The service checks the SQL when it is saved and refuses
 * what it cannot read; `null` removes the part. Needs the table's `structure`. */
export declare function tableView(table: AiwsEntityRead, view: Json | null): Op;
/** What a table says about how it is shown and filled in (`config`): `{ layout?, card?, form?, forms?, displays? }` —
 * the display mode and card its Blocks start from, its form definitions and the named ways to show it. `null` removes
 * it. Needs the table's `structure`. */
export declare function tableConfig(table: AiwsEntityRead, config: Json | null): Op;
/** `richtext.insert_blocks` of `markdown` (`markdownToBlocks`) at the end of the document. */
export declare function textAppend(doc: AiwsRichTextRead | string, markdown: string, opts?: {
    prefix?: string;
}): Op[];
/** `richtext.replace_block` of one block by the first block of `markdown` (it keeps the block id), expected at the
 * hash it was read with (`read`, else the document's `content.blocks`); further blocks of `markdown` are inserted
 * after it. */
export declare function textReplaceBlock(doc: AiwsRichTextRead, blockId: string, markdown: string, read?: AiwsBlockRead, opts?: {
    prefix?: string;
}): Op[];
/** The whole rich text from `markdown` (as read in `doc`, with its document): its first block takes the first block of
 * `markdown` and keeps its id — what is anchored there stays —, its other blocks go, and the rest of `markdown` follows
 * the first; each block expected as read. The same Markdown again gives the same text: nothing is added twice. */
export declare function textReplaceAll(doc: AiwsRichTextRead, markdown: string, opts?: {
    prefix?: string;
}): Op[];
/** `richtext.delete_blocks`, each block expected at the hash and position it was read with. */
export declare function textDeleteBlocks(doc: AiwsRichTextRead, blockIds: string[], reads?: AiwsBlockRead[]): Op[];
/** `entity.rename` (null gives the name back to the title rule), expected at the `meta_rev` the entity was read with. */
export declare function rename(entity: AiwsEntityRead, name: string | null): Op;
/** `tree.move` under `parentId`, between the order keys `after` and `before` of its new siblings (`after`: the last
 * child's key appends; neither: the parent has no children); expected at the `struct_rev` it was read with, if read. */
export declare function move(entity: AiwsEntityRead | string, parentId: string, after?: string | null, before?: string | null): Op;
export declare function placeViewport(entity: AiwsEntityRead, viewport: AiwsViewport | null): Op;
/** `entity.set_props` of a Block or a container: properties of `config`, `bindings` or `on` (null removes one), each
 * expected at the rev of its cell in `read` (or in `entity`, when it is a read): `content.key_revs["p:<key>.<name>"]`.
 * Without a read the properties merge (no `expect`). */
export declare function setProps(entity: AiwsEntityRead | string, key: 'config' | 'bindings' | 'on', props: Record<string, unknown>, read?: AiwsEntityRead): Op;
/** Where a new entity goes among its siblings: between the order keys `after` (the last child's key appends; neither:
 * the parent has no children) and `before`. */
export interface AiwsOrder {
    after?: string | null;
    before?: string | null;
}
/** `entity.create` of a folder under `parentId`: a data folder, or a canvas folder under `surfaces`. */
export declare function folderCreate(parentId: string, title: string, opts?: AiwsOrder & {
    id?: string;
}): Op;
/** An empty canvas (Surface) under `parentId` (`surfaces` or a canvas folder) and its content folder `<id>-content`
 * under `canvas-content`, after `contentAfter` (the last order key there). */
export declare function canvasCreate(parentId: string, title: string, opts?: AiwsOrder & {
    id?: string;
    layout?: 'flow' | 'free';
    contentAfter?: string | null;
}): Op[];
/** What a new Block shows: rich text from Markdown (`markdownToBlocks`), or an asset staged by `asset.import_object`. */
export type AiwsBlockData = {
    markdown: string;
} | {
    asset: {
        object_id: string;
        image?: {
            width: number;
            height: number;
        };
        file_name?: string;
    };
};
export interface AiwsBlockOptions extends AiwsOrder {
    /** The Cell's id (default: a new one); its data is `<id>-d`. */
    id?: string;
    /** The Cell's title, and its data's name (as the Desktop names the data of a new Block): what a comment on it, its
     * context window and a comment left after it was deleted call it. */
    title?: string;
    /** Names already used in the content folder: the data's name moves aside from them (`-2`, …). */
    takenNames?: ReadonlySet<string>;
    /** Its box on a free canvas; a flow page orders its Blocks and needs none. */
    placement?: {
        x: number;
        y: number;
        w: number;
        h: number;
    };
    /** The last order key in the content folder. */
    dataAfter?: string | null;
}
/** A Block under `parentId` (a canvas, or a group on one) showing new data created with it in the canvas's content
 * folder, so the Block owns it: a `buckyos.richtext` and a `richtext` Cell, or a `buckyos.asset-ref` and an `asset`
 * Cell. A title names the data too. */
export declare function blockCreate(parentId: string, contentFolderId: string, data: AiwsBlockData, opts?: AiwsBlockOptions): Op[];
/** One kRPC call whose business failure (`ok: false`) throws an `AiwsFailure`: an `AiWorkspaceClient`, or a CLI's call. */
export interface AiwsWriteTransport {
    call<T = Record<string, unknown>>(method: string, params: Record<string, unknown>): Promise<T>;
}
export interface AiwsCommitOpsOptions {
    message?: string;
    /** The Workspace epoch (default: `ws.get_info`). */
    epoch?: string;
    idempotencyKey?: string;
    /** Sends of the same request while its result stays unknown (default 3). */
    attempts?: number;
    retryDelayMs?: number;
    partBytes?: number;
    /** Whether a failed send left the result unknown (default: any error but an `AiwsFailure`, the service's answer). */
    isUnknown?: (error: unknown) => boolean;
}
export interface AiwsCommitAccepted {
    status: 'accepted';
    commit_id: string;
    seq: number;
    [key: string]: unknown;
}
/** Commit `ops` as one Commit: the accepted result, or an `AiwsFailure` — a conflict carries the conflicting cells
 * (`data.conflicts`, as the service answers them), a refusal its errors. A send whose result is unknown (a transport
 * failure or timeout) is looked up with `doc.get_submission` and, if not accepted, sent again with the same
 * idempotency key; a Commit too large for one request goes in parts (`commitWithParts`). */
export declare function commitOps(client: AiwsWriteTransport, workspace_id: string, ops: Op[], opts?: AiwsCommitOpsOptions): Promise<AiwsCommitAccepted>;
export interface RichTextMark {
    type: string;
    attrs?: Record<string, Json>;
}
export interface RichTextNode {
    type: string;
    attrs?: Record<string, Json>;
    content?: RichTextNode[];
    text?: string;
    marks?: RichTextMark[];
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
export declare function markdownToBlocks(markdown: string, prefix?: string): RichTextNode[];
//# sourceMappingURL=aiws_write.d.ts.map