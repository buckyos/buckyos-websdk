import * as fs from 'fs'
import * as path from 'path'
import { check, conflict, describe as describeRule, fix, fold, isPortable, MAX_NAME_BYTES, unique, type Rule } from '../src/portable_name'

interface Vectors {
  check: { name: string; rules: Rule[] }[]
  fix: { name: string; fixed: string }[]
  conflict: { name: string; siblings: string[]; conflict: string | null }[]
  unique: { name: string; siblings: string[]; unique: string }[]
}

// The same file as buckyos src/kernel/buckyos-api/tests/portable_name_vectors.json, which the
// Rust reference implementation (buckyos_api::portable_name) runs.
const VECTORS = JSON.parse(fs.readFileSync(path.join(__dirname, 'portable_name_vectors.json'), 'utf8')) as Vectors

const bytes = (s: string) => new TextEncoder().encode(s)

describe('portable_name shared vectors', () => {
  it('has every group', () => {
    for (const group of [VECTORS.check, VECTORS.fix, VECTORS.conflict, VECTORS.unique]) expect(group.length).toBeGreaterThan(0)
  })

  it.each(VECTORS.check.map((c) => [JSON.stringify(c.name), c] as const))('check %s', (_, c) => {
    expect(check(c.name)).toEqual(c.rules)
  })

  it.each(VECTORS.fix.map((c) => [JSON.stringify(c.name), c] as const))('fix %s', (_, c) => {
    const fixed = fix(c.name)
    // Byte for byte, so a cut inside a code point would show.
    expect(bytes(fixed)).toEqual(bytes(c.fixed))
    expect(isPortable(fixed)).toBe(true)
    expect(fix(fixed)).toBe(fixed)
  })

  it.each(VECTORS.conflict.map((c) => [JSON.stringify(c.name), c] as const))('conflict %s', (_, c) => {
    expect(conflict(c.name, c.siblings)).toBe(c.conflict)
  })

  it.each(VECTORS.unique.map((c) => [JSON.stringify(c.name), c] as const))('unique %s', (_, c) => {
    expect(unique(c.name, c.siblings)).toBe(c.unique)
  })

  it('fixes every check vector into a portable name and leaves portable ones alone', () => {
    for (const c of VECTORS.check) {
      const fixed = fix(c.name)
      expect([c.name, isPortable(fixed)]).toEqual([c.name, true])
      if (c.rules.length === 0) expect(fixed).toBe(c.name)
    }
  })
})

describe('portable_name', () => {
  it('folds case and normalization the way Rust does', () => {
    expect(fold('École')).toBe('école')
    expect(fold('ÉCOLE')).toBe('école')
  })

  it('cuts long names at a code point boundary, keeping the extension', () => {
    const name = `${'\u{1F600}'.repeat(70)}.txt`
    const fixed = fix(name)
    expect(bytes(fixed).length).toBeLessThanOrEqual(MAX_NAME_BYTES)
    expect(fixed.endsWith('.txt')).toBe(true)
    expect(fixed.slice(0, -4)).toBe('\u{1F600}'.repeat(62))
  })

  it('describes every rule', () => {
    for (const rule of ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7'] as Rule[]) expect(describeRule(rule)).toMatch(/name/)
  })
})
