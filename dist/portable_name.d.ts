/**
 * Portable file names (buckyos doc/path_usage.md "文件名规则"). A name BuckyOS writes into a
 * Zone data area must be storable unchanged on Linux, macOS and Windows, so a backup made on
 * one host restores on another without renaming anything.
 *
 * `check` applies the rules that look at one name (R1-R6); `conflict` applies R7 against the
 * names already in the same directory. `fix` turns any string into a name that passes R1-R6,
 * and `unique` additionally avoids R7 collisions. This is a line-by-line port of buckyos
 * `buckyos_api::portable_name`; both run `tests/portable_name_vectors.json`.
 */
/** UTF-8 bytes. Linux and macOS cap a path component at 255 bytes; Windows counts 255 UTF-16
 * units, which every name within this limit also satisfies. */
export declare const MAX_NAME_BYTES = 255;
export type Rule = 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6' | 'R7';
export declare function describe(rule: Rule): string;
/** Rules R1-R6 the name breaks, in order. Empty when the name is portable on its own. */
export declare function check(name: string): Rule[];
export declare function isPortable(name: string): boolean;
/** The key two names collide on in a case-insensitive, normalization-insensitive directory
 * (the default on macOS and Windows). */
export declare function fold(name: string): string;
/** R7: the first sibling that collides with `name`. A sibling equal to `name` is the same
 * entry and is skipped. */
export declare function conflict(name: string, siblings: Iterable<string>): string | null;
/** A name that passes R1-R6. Portable names are returned unchanged. */
export declare function fix(name: string): string;
/** `fix(name)`, then numbered `name (2).ext`, `name (3).ext`, ... until it does not collide
 * with a sibling under R7 or equal one exactly. */
export declare function unique(name: string, siblings: Iterable<string>): string;
//# sourceMappingURL=portable_name.d.ts.map