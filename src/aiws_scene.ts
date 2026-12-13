/**
 * Scene template data (buckyos notepads/aiws-scene-template-schema-todo.md S11): a template may declare the data a
 * Workspace is made from as a JSON Schema 2020-12 document named by its URL. This module validates data against a set
 * of such documents — the ones `ext.template_schema` answers, or a template's own — and names every problem by its
 * JSON Pointer, exactly as the aiworkspace service does (store/src/scene.rs): the Desktop's wizard and the CLI check
 * before they send, the service checks again. Nothing is fetched: a `$ref` to a document not in the set is an error.
 */
import Ajv2020 from 'ajv/dist/2020'
import addFormats from 'ajv-formats'
import type { ErrorObject, ValidateFunction } from 'ajv'
import { buildNamedObjectByJson } from './ndn_types'

/** The dialect every scene schema document is written in. */
export const SCENE_SCHEMA_DIALECT = 'https://json-schema.org/draft/2020-12/schema'
/** Where the official documents are published (`<name>/v<major>.json`). */
export const SCENE_SCHEMA_BASE = 'https://ndn.buckyos.org/schemas/'
/** The keyword a business schema names the type of its instances with. */
export const SCENE_OBJ_TYPE_KEY = 'x-buckyos:obj-type'
/** The NamedObject type of a schema document. */
export const SCHEMA_OBJ_TYPE = 'cyschema'

/** One finding: where (a JSON Pointer into the data; a missing or unexpected property by its own pointer), which keyword, why. */
export interface SceneProblem {
  pointer: string
  keyword: string
  message: string
}

/** A schema document: an object with `$schema` 2020-12 and an https `$id`. */
export type SchemaDocument = Record<string, unknown>
/** Documents by `$id`, or a list of them. */
export type SchemaDocuments = Record<string, SchemaDocument> | SchemaDocument[]

/** A template's data declaration (`workspace_templates[].data`). */
export interface SceneDataDeclaration {
  schema: string
  schema_obj_id?: string
  wizard?: { steps: Array<{ title: string; description?: string; fields: Array<string | { field: string; title?: string; description?: string }> }> }
  bindings?: Array<
    | { from: string; to: 'group'; group: string }
    | { from: string; to: 'table'; table: string; fields: Record<string, string | { const: string | number | boolean | null }> }
  >
}

const escapeToken = (t: string) => t.replace(/~/g, '~0').replace(/\//g, '~1')

/** Compare as the service sorts (UTF-8 byte order, i.e. by code point). */
function compareCodePoints(a: string, b: string): number {
  const x = Array.from(a)
  const y = Array.from(b)
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = (x[i].codePointAt(0) ?? 0) - (y[i].codePointAt(0) ?? 0)
    if (d !== 0) return d
  }
  return x.length - y.length
}

function documentList(documents: SchemaDocuments): SchemaDocument[] {
  return Array.isArray(documents) ? documents : Object.values(documents)
}

/** Why `doc` is not a scene schema document, or `null`. */
export function schemaDocumentProblem(doc: unknown): string | null {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return 'a schema document is a JSON object'
  const d = doc as SchemaDocument
  if (d.$schema !== SCENE_SCHEMA_DIALECT) return `a schema document declares "$schema": "${SCENE_SCHEMA_DIALECT}"`
  const id = d.$id
  if (typeof id !== 'string' || !/^https:\/\/[^/\s#]+\/[^\s#]*$/.test(id)) return "a schema document's $id is an https URL without a fragment"
  return null
}

/** A final version (`…/v<N>.json`, N ≥ 1) never changes; anything else is a draft. */
export function isFinalSchemaUrl(url: string): boolean {
  return /\/v[1-9][0-9]*\.json$/.test(url)
}

/** Does `url` match `pattern` (or one of them)? A pattern ending in `*` matches a family (`…/team-trip/v*`), as
 * content selectors do (content.ts `matchSelector`). */
export function schemaMatches(pattern: string | string[], url: string | null | undefined): boolean {
  if (!url) return false
  return (Array.isArray(pattern) ? pattern : [pattern]).some(p => (p.endsWith('*') ? url.startsWith(p.slice(0, -1)) : url === p))
}

/** The ObjId of a schema document: `cyschema:` + SHA-256 of its RFC 8785 text. */
export function schemaObjId(doc: SchemaDocument): string {
  return buildNamedObjectByJson(SCHEMA_OBJ_TYPE, doc)[0].toString()
}

/** The ObjId of the instance a Workspace keeps of its data: `{ schema, data }` as a NamedObject of the schema's type. */
export function sceneInstanceObjId(objType: string, schema: string, data: unknown): string {
  return buildNamedObjectByJson(objType, { schema, data })[0].toString()
}

/** `ajv` errors as the service names them: missing / unexpected properties by their own pointer, the inner errors of a
 * failed `anyOf` / `oneOf` folded into it, sorted, one per (pointer, keyword). */
export function normalizeAjvErrors(errors: ErrorObject[] | null | undefined): SceneProblem[] {
  const list = errors ?? []
  const folded = list.filter(e => e.keyword === 'anyOf' || e.keyword === 'oneOf').map(e => `${e.schemaPath}/`)
  const found = new Map<string, SceneProblem>()
  for (const e of list) {
    if (folded.some(prefix => e.schemaPath.startsWith(prefix))) continue
    const params = e.params as Record<string, unknown>
    let pointer = e.instancePath
    let keyword = e.keyword === 'false schema' ? 'falseSchema' : e.keyword
    if (e.keyword === 'required' && typeof params.missingProperty === 'string') pointer = `${pointer}/${escapeToken(params.missingProperty)}`
    else if (e.keyword === 'additionalProperties' && typeof params.additionalProperty === 'string') pointer = `${pointer}/${escapeToken(params.additionalProperty)}`
    else if (e.keyword === 'dependentRequired' && typeof params.missingProperty === 'string') { pointer = `${pointer}/${escapeToken(params.missingProperty)}`; keyword = 'required' }
    const key = `${pointer}\u0000${keyword}`
    if (!found.has(key)) found.set(key, { pointer, keyword, message: e.message ?? keyword })
  }
  return [...found.values()].sort((a, b) => compareCodePoints(a.pointer, b.pointer) || compareCodePoints(a.keyword, b.keyword))
}

/** A validator over a set of schema documents; compile once, validate many times. */
export class SceneValidator {
  private readonly ajv: Ajv2020
  private readonly compiled = new Map<string, ValidateFunction>()
  readonly documents: Map<string, SchemaDocument>

  constructor(documents: SchemaDocuments) {
    this.documents = new Map()
    for (const doc of documentList(documents)) {
      const problem = schemaDocumentProblem(doc)
      if (problem) throw new Error(problem)
      this.documents.set(doc.$id as string, doc)
    }
    // strict off: a document may carry keywords this side does not know, which the service ignores too
    this.ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: true })
    addFormats(this.ajv)
    this.ajv.addKeyword({ keyword: SCENE_OBJ_TYPE_KEY, schemaType: 'string' })
    for (const doc of this.documents.values()) this.ajv.addSchema(doc)
  }

  /** The type of the instances of `url` (`x-buckyos:obj-type`), if it declares one. */
  objType(url: string): string | null {
    const t = this.documents.get(url)?.[SCENE_OBJ_TYPE_KEY]
    return typeof t === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(t) ? t : null
  }

  private validator(url: string): ValidateFunction {
    let v = this.compiled.get(url)
    if (!v) {
      if (!this.documents.has(url)) throw new Error(`the schema document ${url} is not among the documents`)
      v = this.ajv.getSchema(url)
      if (!v) throw new Error(`${url} does not compile`)
      this.compiled.set(url, v)
    }
    return v
  }

  /** The problems of `data` against `url` (empty: it fits). */
  problems(url: string, data: unknown): SceneProblem[] {
    const v = this.validator(url)
    const problems = v(data) ? [] : normalizeAjvErrors(v.errors)
    const fields = this.documents.get(url)?.properties as Record<string, SchemaDocument> | undefined
    for (const [key, field] of Object.entries(fields ?? {})) {
      if (field.$ref !== `${SCENE_SCHEMA_BASE}date-range/v0.json`) continue
      const range = (data as Record<string, Record<string, unknown>> | null)?.[key]
      const prefix = `/${escapeToken(key)}/`
      if (typeof range?.start_date === 'string' && typeof range.end_date === 'string'
        && range.end_date < range.start_date && !problems.some(p => p.pointer.startsWith(prefix))) {
        problems.push({ pointer: `${prefix}end_date`, keyword: 'dateOrder', message: 'End date cannot precede start date' })
      }
    }
    return problems.sort((a, b) => compareCodePoints(a.pointer, b.pointer) || compareCodePoints(a.keyword, b.keyword))
  }

  /** The problems of `data` within `pointers` (a wizard step's fields): those at or under one of them. */
  problemsAt(url: string, data: unknown, pointers: string[]): SceneProblem[] {
    return this.problems(url, data).filter(p => pointers.some(f => p.pointer === f || p.pointer.startsWith(`${f}/`)))
  }
}

/** The problems of `data` against `url` among `documents` — the service answers the same (pointer, keyword) pairs. */
export function sceneProblems(documents: SchemaDocuments, url: string, data: unknown): SceneProblem[] {
  return new SceneValidator(documents).problems(url, data)
}

/** A one-line summary of problems for people and logs: `/members (required), /dates/end_date (format)`. */
export function formatSceneProblems(problems: SceneProblem[]): string {
  return problems.map(p => `${p.pointer || '/'} (${p.keyword})`).join(', ')
}
