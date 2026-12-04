import { NdnError, ObjId } from '../ndn_types';
export type Shape = {
    t: 'str';
} | {
    t: 'u64';
} | {
    t: 'f64';
} | {
    t: 'bool';
} | {
    t: 'json';
} | {
    t: 'strmap';
} | {
    t: 'arr';
    item: Shape;
} | {
    t: 'obj';
    fields: FieldSpec[];
    flatten?: boolean;
};
export interface FieldSpec {
    key: string;
    shape: Shape;
    /** Required: absent is "missing field". */
    req?: boolean;
    /** `empty`: an empty array / object is not written; `false`: `false` is not written. */
    omit?: 'empty' | 'false';
    /** An `Option` in Rust although `omit` is set: `null` means absent. Otherwise `null` on a required or `omit` field is a type error, as in serde. */
    nullable?: boolean;
}
export declare const str: Shape;
export declare const u64: Shape;
export declare const f64: Shape;
export declare const bool: Shape;
export declare const json: Shape;
export declare const strmap: Shape;
export declare const arr: (item: Shape) => Shape;
export declare const obj: (fields: FieldSpec[], flatten?: boolean) => Shape;
/** Rust's `char::is_whitespace`. JS `trim()` differs: it also strips U+FEFF and keeps U+0085. */
export declare const RUST_WHITESPACE = "\\u0009-\\u000d\\u0020\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
export declare const RUST_SURROUNDING_WHITESPACE: RegExp;
export declare const RUST_ANY_WHITESPACE: RegExp;
export declare const MAX_SAFE: number;
export declare function invalid(message: string): NdnError;
/** The first float (a non-integer number) outside the allowed subtrees. JSON.parse cannot tell `1.0` from `1`. */
export declare function hasFloat(value: unknown, path?: string, allowed?: readonly string[]): boolean;
/** The checked parse every standard record shares; see the module comment. */
export declare function fromJsonChecked<T>(objType: string, value: unknown, shape: Shape, validate: (obj: T) => void, opts?: {
    floatPaths?: readonly string[];
    before?: (raw: Record<string, unknown>) => void;
    label?: string;
}): [T, ObjId];
export declare const charCount: (text: string) => number;
export declare const utf8Length: (text: string) => number;
export declare function isHttpUrl(value: string): boolean;
/** An ObjId string (`type:hex` or base32) with a 32-byte hash. */
export declare function parseObjIdLoose(value: string): ObjId | null;
//# sourceMappingURL=json_shape.d.ts.map