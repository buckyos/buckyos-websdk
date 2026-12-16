import { orderToSourceRecord, orderSourceFields, readOrderSource, ORDER_SCHEMA_ID } from '../src/aiws_order_record'
import vectors from './record_object_vectors.json'

const target = { entity_id: 'orders', record_id: 'stable' }
const options = { target, history: [], accounting: true }
const order = {
    site: 'example.com', order_id: 'J-1234', placed_on: '2026-01-01', status: 'placed',
    items: [{ name: 'Sample', quantity: 1 }],
}

describe(ORDER_SCHEMA_ID, () => {
    it('matches the Rust object identity and preserves all 64 KiB-capable source fields', () => {
        expect(orderSourceFields(target.entity_id).find(f => f.field_id === 'target')).toMatchObject({
            type: 'object_ref', ref_purpose: 'record', ref_table: 'orders',
        })
        const draft = orderToSourceRecord(order, options)
        expect(draft.objectId).toBe('cyorder:03206c35f5eadfa313106741bb5c2344a97e55ddb2538a29b3bb3f8fcaf1959b')
        expect(draft.values.identity).toBe('order:example.com/J-1234')
        const large = orderToSourceRecord({ ...order, items: Array(100).fill({name: 'a'.repeat(300), quantity: 1}) }, options)
        expect(String(large.values.object).length).toBeGreaterThan(16384)
        expect(readOrderSource(large.values).items).toHaveLength(100)
        expect(() => readOrderSource({ ...draft.values, object: large.values.object })).toThrow()
    })
    for (const v of vectors.valid.filter(v => v.obj_type === 'cyorder')) {
        it('maps ' + v.name, () => {
            const p = orderToSourceRecord(v.object, options)
            expect(p.objectId).toBe(v.object_id)
            expect(p.values.identity).toBe(v.identity_key)
            expect(readOrderSource(p.values)).toEqual(v.object)
            expect(p.values).not.toHaveProperty('assignee')
            expect(p.values).not.toHaveProperty('paid')
        })
    }
    for (const v of vectors.invalid.filter(v => v.obj_type === 'cyorder')) {
        it('rejects ' + v.name, () => expect(() => orderToSourceRecord(v.object, options)).toThrow())
    }
    it('distinguishes missing, zero and exact minor units, and keeps payment details out of projections', () => {
        expect(orderToSourceRecord(order, options)).not.toHaveProperty('paid')
        for (const [currency, amount, paid] of [
            ['CNY', 848000, '8480.00'], ['JPY', 60000, '60000'], ['KWD', 1, '0.001'], ['USD', 0, '0.00'],
            ['CLF', Number.MAX_SAFE_INTEGER, '900719925474.0991'],
        ]) {
            const raw = { ...order, total: { currency, amount }, payments: [{ method:'card', amount: { currency, amount } }] }
            expect(orderToSourceRecord(raw, options)).toMatchObject({ paid, currency })
            const off = orderToSourceRecord(raw, { ...options, accounting: false })
            expect(off).not.toHaveProperty('paid')
            expect(off).not.toHaveProperty('currency')
        }
    })
    it('keeps one target per identity, rejects old versions and handles unordered history', () => {
        const a = orderToSourceRecord(order, options)
        const b = orderToSourceRecord({ ...order, status: 'processing' }, { target, history:[a.values] })
        expect(b.changes).toEqual(['status'])
        expect(b.values.previous).toBe(a.objectId)
        const history = [b.values, a.values]
        expect(orderToSourceRecord(b.order,{target, history})).toMatchObject({duplicate:true, changes:[], values:b.values})
        expect(() => orderToSourceRecord(a.order, {target, history})).toThrow('superseded')
        expect(() => orderToSourceRecord(b.order, {target:{...target,record_id:'other'}, history})).toThrow('linked')
        expect(() => orderToSourceRecord({...order,order_id:'different'}, {target, history})).toThrow('linked')
        expect(() => orderToSourceRecord(b.order, {target, history:[b.values]})).toThrow('Incomplete')
        expect(orderToSourceRecord({...order,status:'cancelled'}, {target,history})).toMatchObject({
            duplicate:false, review:true, changes:['status'], values:{previous:b.objectId},
        })
    })
})
