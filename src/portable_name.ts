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
export const MAX_NAME_BYTES = 255

export type Rule = 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6' | 'R7'

const RESERVED_CHARS = '<>:"/\\|?*'
const WINDOWS_CHARS = '<>:"|?*'
const DEVICE_NAMES = ['CON', 'PRN', 'AUX', 'NUL']
const DEVICE_DIGITS = '123456789¹²³'

const DESCRIPTIONS: Record<Rule, string> = {
    R1: "name is empty, '.' or '..', or contains '/', '\\' or NUL",
    R2: 'name contains < > : " ? * | or a control character',
    R3: "name ends with a space or '.'",
    R4: 'name is a reserved Windows device name',
    R5: 'name is longer than 255 UTF-8 bytes',
    R6: 'name is not in Unicode NFC form',
    R7: 'another name in the same folder differs only by case or Unicode form',
}

export function describe(rule: Rule): string {
    return DESCRIPTIONS[rule]
}

const encoder = new TextEncoder()

function utf8Length(s: string): number {
    return encoder.encode(s).length
}

function codePointBytes(c: string): number {
    const code = c.codePointAt(0)!
    return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
}

function control(c: string): boolean {
    const code = c.codePointAt(0)!
    return code < 0x20 || code === 0x7f
}

function trimEnd(s: string, chars: string): string {
    let end = s.length
    while (end > 0 && chars.includes(s[end - 1])) end--
    return s.slice(0, end)
}

/** Rust `to_ascii_uppercase`: only a-z change. */
function asciiUpper(s: string): string {
    return s.replace(/[a-z]+/g, (letters) => letters.toUpperCase())
}

function deviceStem(name: string): boolean {
    const upper = asciiUpper(trimEnd(name.split('.')[0], ' '))
    if (DEVICE_NAMES.includes(upper)) return true
    const chars = [...upper]
    const prefix = chars.slice(0, 3).join('')
    if (prefix !== 'COM' && prefix !== 'LPT') return false
    const rest = chars.slice(3)
    return rest.length === 1 && DEVICE_DIGITS.includes(rest[0])
}

/** Rules R1-R6 the name breaks, in order. Empty when the name is portable on its own. */
export function check(name: string): Rule[] {
    const broken: Rule[] = []
    if (name === '' || name === '.' || name === '..' || /[/\\\0]/.test(name)) broken.push('R1')
    if ([...name].some((c) => (c !== '\0' && control(c)) || WINDOWS_CHARS.includes(c))) broken.push('R2')
    if (name !== '.' && name !== '..' && (name.endsWith(' ') || name.endsWith('.'))) broken.push('R3')
    if (deviceStem(name)) broken.push('R4')
    if (utf8Length(name) > MAX_NAME_BYTES) broken.push('R5')
    if (name.normalize('NFC') !== name) broken.push('R6')
    return broken
}

export function isPortable(name: string): boolean {
    return check(name).length === 0
}

/** The key two names collide on in a case-insensitive, normalization-insensitive directory
 * (the default on macOS and Windows). */
export function fold(name: string): string {
    return name.normalize('NFC').toLowerCase()
}

/** R7: the first sibling that collides with `name`. A sibling equal to `name` is the same
 * entry and is skipped. */
export function conflict(name: string, siblings: Iterable<string>): string | null {
    const key = fold(name)
    for (const other of siblings) {
        if (other !== name && fold(other) === key) return other
    }
    return null
}

/** `[stem, extension]`; the extension keeps its dot and is at most 16 UTF-8 bytes. */
function splitExtension(name: string): [string, string] {
    const i = name.lastIndexOf('.')
    if (i > 0 && utf8Length(name.slice(i)) <= 16) return [name.slice(0, i), name.slice(i)]
    return [name, '']
}

/** At most `max` UTF-8 bytes, cut at a code point boundary. */
function truncate(s: string, max: number): string {
    let bytes = 0
    let end = 0
    for (const c of s) {
        bytes += codePointBytes(c)
        if (bytes > max) break
        end += c.length
    }
    return s.slice(0, end)
}

function trimTail(s: string): string {
    return trimEnd(s, ' .')
}

/** A name that passes R1-R6. Portable names are returned unchanged. */
export function fix(name: string): string {
    if (isPortable(name)) return name
    let out = [...name.normalize('NFC')].map((c) => (control(c) || RESERVED_CHARS.includes(c) ? '_' : c)).join('')
    out = trimTail(out)
    if (out === '') out = '_'
    if (deviceStem(out)) {
        const dot = out.indexOf('.')
        const at = dot === -1 ? out.length : dot
        out = `${trimEnd(out.slice(0, at), ' ')}_${out.slice(at)}`
    }
    if (utf8Length(out) > MAX_NAME_BYTES) {
        const [stem, ext] = splitExtension(out)
        const cut = trimTail(truncate(stem, MAX_NAME_BYTES - utf8Length(ext)))
        out = cut === '' ? trimTail(truncate(out, MAX_NAME_BYTES)) : cut + ext
    }
    return out
}

/** `fix(name)`, then numbered `name (2).ext`, `name (3).ext`, ... until it does not collide
 * with a sibling under R7 or equal one exactly. */
export function unique(name: string, siblings: Iterable<string>): string {
    const taken = new Set<string>()
    for (const sibling of siblings) taken.add(fold(sibling))
    const base = fix(name)
    if (!taken.has(fold(base))) return base
    const [stem, ext] = splitExtension(base)
    for (let n = 2; ; n++) {
        const suffix = ` (${n})`
        const candidate = trimTail(truncate(stem, MAX_NAME_BYTES - utf8Length(ext) - suffix.length)) + suffix + ext
        if (!taken.has(fold(candidate))) return candidate
    }
}
