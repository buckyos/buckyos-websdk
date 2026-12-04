// Decoding a received standard object the way serde in ndn-lib does, so the
// checked parse re-serializes exactly what Rust would: a missing `Option` and
// `null` mean absent, defaults are dropped, unknown keys of nested structs are dropped and
// unknown top-level keys are kept (the flattened `meta`). Then the rules, then
// the canonical check: the ObjId of the received JSON must equal the ObjId of
// the re-serialization.

import { NdnError, ObjId, buildNamedObjectByJson } from '../ndn_types'

export type Shape =
    | { t: 'str' }
    | { t: 'u64' }
    | { t: 'f64' }
    | { t: 'bool' }
    | { t: 'json' }
    | { t: 'strmap' }
    | { t: 'arr'; item: Shape }
    | { t: 'obj'; fields: FieldSpec[]; flatten?: boolean }

export interface FieldSpec {
    key: string
    shape: Shape
    /** Required: absent is "missing field". */
    req?: boolean
    /** `empty`: an empty array / object is not written; `false`: `false` is not written. */
    omit?: 'empty' | 'false'
    /** An `Option` in Rust although `omit` is set: `null` means absent. Otherwise `null` on a required or `omit` field is a type error, as in serde. */
    nullable?: boolean
}

export const str: Shape = { t: 'str' }
export const u64: Shape = { t: 'u64' }
export const f64: Shape = { t: 'f64' }
export const bool: Shape = { t: 'bool' }
export const json: Shape = { t: 'json' }
export const strmap: Shape = { t: 'strmap' }
export const arr = (item: Shape): Shape => ({ t: 'arr', item })
export const obj = (fields: FieldSpec[], flatten = false): Shape => ({ t: 'obj', fields, flatten })

/** Rust's `char::is_whitespace`. JS `trim()` differs: it also strips U+FEFF and keeps U+0085. */
export const RUST_WHITESPACE = '\\u0009-\\u000d\\u0020\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000'
export const RUST_SURROUNDING_WHITESPACE = new RegExp(`^[${RUST_WHITESPACE}]|[${RUST_WHITESPACE}]$`)
export const RUST_ANY_WHITESPACE = new RegExp(`[${RUST_WHITESPACE}]`)
export const MAX_SAFE = Number.MAX_SAFE_INTEGER

export function invalid(message: string): NdnError {
    return new NdnError('InvalidData', message)
}

function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
}

function shapeError(typeName: string, path: string, expected: string): NdnError {
    return new NdnError('DecodeError', `invalid ${typeName}: ${path} must be ${expected}`)
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)

function decodeValue(value: unknown, shape: Shape, path: string, typeName: string): unknown {
    switch (shape.t) {
        case 'str':
            if (typeof value !== 'string') throw shapeError(typeName, path, 'a string')
            return value
        case 'u64':
            if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
                throw shapeError(typeName, path, 'a non-negative integer')
            }
            return value
        case 'f64':
            if (typeof value !== 'number' || !Number.isFinite(value)) throw shapeError(typeName, path, 'a number')
            return value
        case 'bool':
            if (typeof value !== 'boolean') throw shapeError(typeName, path, 'a boolean')
            return value
        case 'json':
            return value
        case 'strmap': {
            if (!isRecord(value)) throw shapeError(typeName, path, 'an object')
            const out: Record<string, unknown> = {}
            for (const [key, item] of Object.entries(value)) {
                if (typeof item !== 'string') throw shapeError(typeName, `${path}.${key}`, 'a string')
                setOwn(out, key, item)
            }
            return out
        }
        case 'arr':
            if (!Array.isArray(value)) throw shapeError(typeName, path, 'an array')
            return value.map((item, i) => decodeValue(item, shape.item, `${path}[${i}]`, typeName))
        case 'obj': {
            if (!isRecord(value)) throw shapeError(typeName, path || typeName, 'an object')
            const out: Record<string, unknown> = {}
            for (const field of shape.fields) {
                const raw = value[field.key]
                const fieldPath = path ? `${path}.${field.key}` : field.key
                if (raw === undefined) {
                    if (field.req) throw new NdnError('DecodeError', `invalid ${typeName}: missing field \`${field.key}\``)
                    continue
                }
                if (raw === null) {
                    if (field.req || (field.omit && !field.nullable)) decodeValue(raw, field.shape, fieldPath, typeName)
                    continue
                }
                const decoded = decodeValue(raw, field.shape, fieldPath, typeName)
                if (field.omit === 'false' && decoded === false) continue
                if (field.omit === 'empty' && (Array.isArray(decoded) ? decoded.length === 0 : isRecord(decoded) && Object.keys(decoded).length === 0)) continue
                setOwn(out, field.key, decoded)
            }
            if (shape.flatten) {
                const declared = new Set(shape.fields.map(f => f.key))
                for (const [key, item] of Object.entries(value)) {
                    if (!declared.has(key)) setOwn(out, key, item)
                }
            }
            return out
        }
    }
}

/** The first float (a non-integer number) outside the allowed subtrees. JSON.parse cannot tell `1.0` from `1`. */
export function hasFloat(value: unknown, path = '', allowed: readonly string[] = []): boolean {
    if (allowed.includes(path)) return false
    if (typeof value === 'number') return !Number.isInteger(value)
    if (Array.isArray(value)) return value.some(item => hasFloat(item, path, allowed))
    if (isRecord(value)) {
        return Object.entries(value).some(([key, item]) => hasFloat(item, path ? `${path}.${key}` : key, allowed))
    }
    return false
}

/** The checked parse every standard record shares; see the module comment. */
export function fromJsonChecked<T>(
    objType: string,
    value: unknown,
    shape: Shape,
    validate: (obj: T) => void,
    opts: { floatPaths?: readonly string[]; before?: (raw: Record<string, unknown>) => void; label?: string } = {},
): [T, ObjId] {
    const label = opts.label ?? objType
    if (!isRecord(value)) throw invalid(`a ${label} is a JSON object`)
    if (hasFloat(value, '', opts.floatPaths)) throw invalid('floating point numbers are not allowed')
    opts.before?.(value)
    const [objId] = buildNamedObjectByJson(objType, value)
    const decoded = decodeValue(value, shape, '', label) as T
    validate(decoded)
    const [normalizedId] = buildNamedObjectByJson(objType, decoded)
    if (!normalizedId.equals(objId)) throw invalid(`${label} JSON is not in canonical form`)
    return [decoded, objId]
}

export const charCount = (text: string): number => Array.from(text).length
export const utf8Length = (text: string): number => new TextEncoder().encode(text).length

export function isHttpUrl(value: string): boolean {
    try {
        const url = new URL(value)
        return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== ''
    } catch {
        return false
    }
}

/** An ObjId string (`type:hex` or base32) with a 32-byte hash. */
export function parseObjIdLoose(value: string): ObjId | null {
    try {
        const id = ObjId.fromString(value)
        return id.objType !== '' && id.objHash.length === 32 ? id : null
    } catch {
        return null
    }
}
