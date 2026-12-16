import type { FieldDef, Json, ScheduleLocale } from './aiws_schedule';
import { type OrderObject } from './record_objects';
export declare const ORDER_SCHEMA_ID = "buckyos.order@1";
export declare function orderSourceFields(ref_table: string, locale?: ScheduleLocale): FieldDef[];
export interface OrderSourceOptions {
    target: {
        entity_id: string;
        record_id: string;
    };
    history: readonly Record<string, unknown>[];
    accounting?: boolean;
}
export interface OrderSourcePreview {
    values: Record<string, Json>;
    order: OrderObject;
    objectId: string;
    changes: string[];
    duplicate: boolean;
    review: boolean;
    title: string;
    paid?: string;
    currency?: string;
}
export declare function readOrderSource(values: Record<string, unknown>): OrderObject;
export declare function orderToSourceRecord(raw: unknown, { target, history, accounting }: OrderSourceOptions): OrderSourcePreview;
//# sourceMappingURL=aiws_order_record.d.ts.map