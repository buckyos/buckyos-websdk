import type { FieldDef, Json, ScheduleLocale } from './aiws_schedule'
import { OBJ_TYPE_ORDER } from './feed_object'
import { toCanonicalJsonString } from './ndn_types'
import { currencyMinorUnits, orderObjectFromJsonChecked, recordKey, type Money, type OrderObject } from './record_objects'

export const ORDER_SCHEMA_ID = 'buckyos.order@1'

export function orderSourceFields(ref_table: string, locale: ScheduleLocale = 'zh'): FieldDef[] {
    const labels: Record<string, string> = {
        title: '商品', identity: '商家订单', object_id: '订单版本', object: '原单', previous: '上版', target: '关联记录',
    }
    return Object.entries(labels).map(([field_id, label]) => ({
        field_id, name: locale === 'zh' ? label : field_id, type: field_id === 'target' ? 'object_ref' : 'text',
        ...(field_id === 'target' ? { ref_purpose: 'record', ref_table } : {}),
        ...(field_id === 'previous' ? { nullable: true } : { required: true }),
    }))
}

export interface OrderSourceOptions {
    target: { entity_id: string; record_id: string }
    history: readonly Record<string, unknown>[]
    accounting?: boolean
}

export interface OrderSourcePreview {
    values: Record<string, Json>
    order: OrderObject
    objectId: string
    changes: string[]
    duplicate: boolean
    review: boolean
    title: string
    paid?: string
    currency?: string
}

function decimal({ amount, currency }: Money): string {
    const scale = currencyMinorUnits(currency)
    const digits = String(amount).padStart(scale + 1, '0')
    return scale ? digits.slice(0, -scale) + '.' + digits.slice(-scale) : digits
}

export function readOrderSource(values: Record<string, unknown>): OrderObject {
    if (typeof values.object !== 'string') throw new Error('Missing order object')
    const [order, id] = orderObjectFromJsonChecked(JSON.parse(values.object))
    if (values.object_id !== id.toString() || values.identity !== recordKey(OBJ_TYPE_ORDER, order)) {
        throw new Error('Order identity or version mismatch')
    }
    return order
}

export function orderToSourceRecord(raw: unknown, { target, history, accounting }: OrderSourceOptions): OrderSourcePreview {
    const [order, id] = orderObjectFromJsonChecked(raw)
    const identity = recordKey(OBJ_TYPE_ORDER, order)
    const objectId = id.toString()
    const title = order.items[0].name
    const { entity_id, record_id } = target
    if (!entity_id || !record_id) throw new Error('Missing target record')
    const versions = new Map<string, Record<string, unknown>>()
    const next = new Map<string, string>()
    for (const row of history) {
        const link = row.target as { entity_id?: string; selector?: { record_id?: string } } | undefined
        const same = link?.entity_id === entity_id && link.selector?.record_id === record_id
        if (same !== (row.identity === identity)) throw new Error('Order or record already linked')
        if (!same) continue
        const previous = String(row.previous ?? '')
        if (typeof row.object_id !== 'string' || versions.has(row.object_id) || next.has(previous)) throw new Error('Conflicting order history')
        versions.set(row.object_id, row)
        next.set(previous, row.object_id)
    }
    let head = ''
    for (let i = 0; i < versions.size; i++) {
        const version = next.get(head)
        if (!version) throw new Error('Incomplete order history')
        head = version
    }
    if (versions.has(objectId) && head !== objectId) throw new Error('Order version superseded')
    const prior = versions.get(head)
    const before = prior && readOrderSource(prior)
    const changes = before ? Array.from(new Set([...Object.keys(before), ...Object.keys(order)])).filter(key =>
        toCanonicalJsonString([before[key] ?? null]) !== toCanonicalJsonString([order[key] ?? null])) : []
    const values: Record<string, Json> = {
        title, identity, object_id: objectId, object: toCanonicalJsonString(order),
        target: { entity_id, version: { mode: 'live_head' }, selector: { kind: 'table_record', record_id } },
    }
    const previous = head === objectId ? prior?.previous : head
    if (previous) values.previous = String(previous)
    const review = ['cancelled', 'returned', 'refunded'].includes(order.status) || !!order.refunds?.length
        || order.items.some(item => item.status && ['cancelled', 'returned', 'refunded'].includes(item.status))
    return {
        values, order, objectId, title, duplicate: head === objectId, review, changes,
        ...(accounting && order.total ? { paid: decimal(order.total), currency: order.total.currency } : {}),
    }
}
