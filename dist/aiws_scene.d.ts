import type { ErrorObject } from 'ajv';
/** The dialect every scene schema document is written in. */
export declare const SCENE_SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";
/** Where the official documents are published (`<name>/v<major>.json`). */
export declare const SCENE_SCHEMA_BASE = "https://ndn.buckyos.org/schemas/";
/** The keyword a business schema names the type of its instances with. */
export declare const SCENE_OBJ_TYPE_KEY = "x-buckyos:obj-type";
/** The NamedObject type of a schema document. */
export declare const SCHEMA_OBJ_TYPE = "cyschema";
/** One finding: where (a JSON Pointer into the data; a missing or unexpected property by its own pointer), which keyword, why. */
export interface SceneProblem {
    pointer: string;
    keyword: string;
    message: string;
}
/** A schema document: an object with `$schema` 2020-12 and an https `$id`. */
export type SchemaDocument = Record<string, unknown>;
/** Documents by `$id`, or a list of them. */
export type SchemaDocuments = Record<string, SchemaDocument> | SchemaDocument[];
/** A template's data declaration (`workspace_templates[].data`). */
export interface SceneDataDeclaration {
    schema: string;
    schema_obj_id?: string;
    wizard?: {
        steps: Array<{
            title: string;
            description?: string;
            fields: Array<string | {
                field: string;
                title?: string;
                description?: string;
            }>;
        }>;
    };
    bindings?: Array<{
        from: string;
        to: 'group';
        group: string;
    } | {
        from: string;
        to: 'table';
        table: string;
        fields: Record<string, string | {
            const: string | number | boolean | null;
        }>;
    }>;
}
/** Why `doc` is not a scene schema document, or `null`. */
export declare function schemaDocumentProblem(doc: unknown): string | null;
/** A final version (`…/v<N>.json`, N ≥ 1) never changes; anything else is a draft. */
export declare function isFinalSchemaUrl(url: string): boolean;
/** Does `url` match `pattern` (or one of them)? A pattern ending in `*` matches a family (`…/team-trip/v*`), as
 * content selectors do (content.ts `matchSelector`). */
export declare function schemaMatches(pattern: string | string[], url: string | null | undefined): boolean;
/** The ObjId of a schema document: `cyschema:` + SHA-256 of its RFC 8785 text. */
export declare function schemaObjId(doc: SchemaDocument): string;
/** The ObjId of the instance a Workspace keeps of its data: `{ schema, data }` as a NamedObject of the schema's type. */
export declare function sceneInstanceObjId(objType: string, schema: string, data: unknown): string;
/** `ajv` errors as the service names them: missing / unexpected properties by their own pointer, the inner errors of a
 * failed `anyOf` / `oneOf` folded into it, sorted, one per (pointer, keyword). */
export declare function normalizeAjvErrors(errors: ErrorObject[] | null | undefined): SceneProblem[];
/** A validator over a set of schema documents; compile once, validate many times. */
export declare class SceneValidator {
    private readonly ajv;
    private readonly compiled;
    readonly documents: Map<string, SchemaDocument>;
    constructor(documents: SchemaDocuments);
    /** The type of the instances of `url` (`x-buckyos:obj-type`), if it declares one. */
    objType(url: string): string | null;
    private validator;
    /** The problems of `data` against `url` (empty: it fits). */
    problems(url: string, data: unknown): SceneProblem[];
    /** The problems of `data` within `pointers` (a wizard step's fields): those at or under one of them. */
    problemsAt(url: string, data: unknown, pointers: string[]): SceneProblem[];
}
/** The problems of `data` against `url` among `documents` — the service answers the same (pointer, keyword) pairs. */
export declare function sceneProblems(documents: SchemaDocuments, url: string, data: unknown): SceneProblem[];
/** A one-line summary of problems for people and logs: `/members (required), /dates/end_date (format)`. */
export declare function formatSceneProblems(problems: SceneProblem[]): string;
//# sourceMappingURL=aiws_scene.d.ts.map