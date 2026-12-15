import fs from 'fs'
import path from 'path'
import * as ndn from '../src/ndn'

const vectors = JSON.parse(fs.readFileSync(path.join(__dirname, 'footprint_object_vectors.json'), 'utf8'))
test('Rust footprint vectors, reordered keys, raw JSON and JWT claims', () => {
    for (const v of vectors.valid) {
        const [f, id] = ndn.footprintObjectFromJsonChecked(Object.fromEntries(Object.entries(v.object).reverse()))
        expect(id.toString()).toBe(v.object_id)
        expect(ndn.buildNamedObjectByJson('cyfoot', f)[1]).toBe(v.canonical)
        expect(ndn.footprintIdentityKey(f)).toBe(v.identity_key)
        expect(ndn.footprintChildObjs(f)).toEqual(v.children)
        expect(ndn.footprintFromObjDataChecked(v.object_id, v.canonical)).toEqual(f)
        expect(ndn.footprintFromObjDataChecked(v.object_id, 'e30.' + Buffer.from(v.canonical).toString('base64url') + '.AA')).toEqual(f)
        expect(() => ndn.footprintFromObjDataChecked(v.object_id, v.canonical.replace('{', '{"v":1,'))).toThrow()
    }
    for (const v of vectors.invalid) expect(() => ndn.footprintObjectFromJsonChecked(v.object)).toThrow()
    const v = vectors.valid[0]
    expect(() => ndn.footprintObjectFromJsonChecked({ ...v.object, x_n: 'x'.repeat(65536) })).toThrow()
    expect(ndn.footprintObjectFromJsonChecked({ ...v.object, attachments: [...v.object.attachments].reverse() })[1].toString()).not.toEqual(v.object_id)
    const f = ndn.buildFootprint({ ...v.object, title: '  雨停了 ', workspace_id: 'omit' })
    expect(f).toEqual(v.object)
})

import { footprintToRecord, footprintDurations, footprintTimeChoices, redactFootprint, addFootprint, importFootprint } from '../src/aiws_footprint_record'

test('origin stays with the original footprint across edits and imports, but not redacted copies', () => {
    const original = vectors.valid[3].object
    const { origin, ...input } = original
    const edited = ndn.buildFootprint({ ...input, title: 'Updated' }, original)
    const [f, id] = ndn.recordObjectFromJsonChecked('cyfoot', edited)
    expect(edited.origin).toEqual(origin)
    expect(ndn.recordKey('cyfoot', f)).toBe(vectors.valid[3].identity_key)
    expect(ndn.recordChildObjs('cyfoot', f)).toEqual([])
    expect(importFootprint('other', edited, id.toString()).object.origin).toEqual(origin)
    expect(redactFootprint(edited).origin).toBeUndefined()
    expect(ndn.buildFootprint({ ...input, origin: { app_id: 'maps' } }).origin).toEqual({ app_id: 'maps' })
    const url = 'https://travel.example/visits/@me?day=7#note'
    const web = ndn.buildFootprint({ ...input, origin: { url } })
    expect(web.origin).toEqual({ url })
    expect(ndn.buildFootprint({ ...input, title: 'Updated' }, web).origin).toEqual({ url })
    expect(redactFootprint(web).origin).toBeUndefined()
    expect(() => ndn.buildFootprint({ ...input, origin: {} })).toThrow()
})

test('record projection, pairing, hidden endpoints, DST and sharing', () => {
    const [a,b,c] = vectors.valid.map((v: { object: ndn.FootprintObject }) => footprintToRecord(v.object, 'alice', 'self'))
    expect(a.values.with_names).toBe('小禾、阿婆')
    expect(footprintDurations([b,c,a]).get(b.record_id)).toBe(105 * 60000)
    expect(footprintDurations([b,c]).size).toBe(0)
    const v = vectors.valid[0]
    expect(addFootprint('t', v.object).op).toBe('table.put_footprint')
    expect(() => importFootprint('t', v.object, 'wrong')).toThrow()
    expect(footprintDurations([b,footprintToRecord(v.object, 'bob')]).size).toBe(0)
    expect(footprintTimeChoices('2026-11-01T01:30','America/New_York')).toHaveLength(2)
    expect(footprintTimeChoices('2026-03-08T02:30','America/New_York')).toHaveLength(0)
    expect(ndn.footprintChildObjs(redactFootprint(v.object))).toEqual([])
})

import { generateKeyPairSync, sign } from 'node:crypto'
import { personalFootprints, readPersonalFootprints, FOOTPRINT_SCHEMA_ID } from '../src/aiws_footprint_record'

test('personal queries retry smaller pages, keep the cursor and reject a changed account', async () => {
    const f = vectors.valid[3].object
    const records = ['1','2','3'].map(digit => footprintToRecord({ ...f, visit_id: digit.repeat(32) }, 'a', 'self'))
        .sort((a,b) => a.record_id.localeCompare(b.record_id))
    const client = {
        async call<T>(method: string, params: Record<string, unknown>) {
            if (method === 'ws.get_info') return { did: params.workspace_id === 'a' ? f.actor : 'did:bns:other' } as T
            if (method === 'doc.read') return { schema_id: FOOTPRINT_SCHEMA_ID } as T
            const [actor, after, size] = params.params as [string, string, number]
            expect(actor).toEqual(f.actor)
            if (size > 2) throw Object.assign(new Error('page too large'), { code: 'LIMIT_EXCEEDED' })
            return { rows: records.filter(r => r.record_id > after).slice(0,size).map(r => [r.record_id, JSON.stringify(r.values)]) } as T
        }
    }
    const scope = { workspace_id: 'a', source_id: 'visits' }
    expect(await readPersonalFootprints(client,[scope,scope])).toEqual(records)
    await expect(readPersonalFootprints(client,[scope,{ ...scope, workspace_id: 'b' }])).rejects.toThrow('DID')
})

test('only a matching verified signer establishes attribution', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const x = publicKey.export({ format: 'jwk' }).x!
    const key = { kty: 'OKP', crv: 'Ed25519', x }
    const actor = 'did:dev:' + x
    const [object, id] = ndn.footprintObjectFromJsonChecked({ ...vectors.valid[3].object, actor })
    const encoded = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const text = encoded({ alg: 'EdDSA', kid: actor + '#key' }) + '.' + encoded(object)
    const jwt = text + '.' + sign(null, Buffer.from(text), privateKey).toString('base64url')
    expect(await ndn.verifyFootprintJwt(id.toString(), jwt, actor, key)).toEqual(object)
    await expect(ndn.verifyFootprintJwt(id.toString(), text + '.' + 'A'.repeat(86), actor, key)).rejects.toThrow()
    await expect(ndn.verifyFootprintJwt(id.toString(), jwt, 'did:bns:other', key)).rejects.toThrow()
    expect(importFootprint('t', object, id.toString(), { jwt })).toMatchObject({ jwt })
})

test('midnight visits and corrections count once across authorized workspaces', () => {
    const f = vectors.valid[3].object
    const a = footprintToRecord({ ...f, kind: 'arrive', occurred_at_ms: Date.parse('2026-12-31T23:55Z') }, 'a', 'self')
    const b = footprintToRecord({ ...f, occurred_at_ms: Date.parse('2027-01-01T00:10Z') }, 'a', 'self')
    const c = footprintToRecord({ ...f, title: 'updated' }, 'a', 'signed')
    expect(footprintDurations([b,a]).get(b.record_id)).toBe(15 * 60000)
    expect(personalFootprints(f.actor,[a,b,b,c,footprintToRecord(f, 'other')])).toEqual([a,c])
    expect(personalFootprints('did:bns:other',[a,b])).toEqual([])
})
