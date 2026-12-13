import type { FieldDef, Json, ScheduleLocale, ScheduleTransport } from './aiws_schedule';
import { type FootprintObject } from './record_objects';
export declare const FOOTPRINT_SCHEMA_ID = "buckyos.footprint@1";
export type FootprintAttribution = 'self' | 'signed' | 'unverified';
export type FootprintLinks = {
    place?: Json;
    item?: Json;
};
export type FootprintOp = FootprintLinks & {
    source_id: string;
    object: FootprintObject;
} & ({
    op: 'table.put_footprint';
    expect: string;
} | {
    op: 'table.import_footprint';
    footprint_id: string;
    jwt?: string;
});
export declare function footprintFields(locale?: ScheduleLocale, links?: {
    place?: string;
    item?: string;
}): FieldDef[];
export declare function footprintRecordId(f: Pick<FootprintObject, 'actor' | 'visit_id' | 'kind'>): string;
export declare function footprintToRecord(object: FootprintObject, addedBy: string, attribution?: FootprintAttribution): {
    record_id: string;
    values: Record<string, Json>;
};
export declare function addFootprint(source_id: string, object: FootprintObject, options?: FootprintLinks & {
    expect?: string;
}): FootprintOp;
export declare function importFootprint(source_id: string, object: FootprintObject, footprint_id: string, links?: FootprintLinks & {
    jwt?: string;
}): FootprintOp;
export declare function redactFootprint(f: FootprintObject, keep?: {
    companions?: boolean;
    geo?: boolean;
    note?: boolean;
}): FootprintObject;
export declare function footprintTimeChoices(local: string, tz: string): number[];
type Row = {
    record_id: string;
    values: Record<string, Json>;
};
export declare function footprintDurations(rows: readonly Row[]): Map<string, number>;
export declare function personalFootprints(actor: string, authorizedRows: readonly Row[]): Row[];
export declare function readPersonalFootprints(client: ScheduleTransport, authorizedTables: readonly {
    workspace_id: string;
    source_id: string;
}[]): Promise<Row[]>;
export {};
//# sourceMappingURL=aiws_footprint_record.d.ts.map