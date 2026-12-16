import type { ShareLink, ShareText } from './content';
export declare const PLACE_SCHEMA = "https://ndn.buckyos.org/schemas/place/v0.json";
/** `title`: what the other App gave as the subject. */
export interface SharedText {
    title?: string;
    text?: string;
}
export declare function isGoogleMapsUrl(value: string): boolean;
/** The point a Google Maps address names (`!3d<lat>!4d<lon>`). `@lat,lon` is only the middle of what was on screen. */
export declare function googleMapsPoint(value: string): {
    lat: number;
    lon: number;
} | undefined;
/** Undefined when there is nothing in it. A title that is too long is cut; the text is kept as it is. */
export declare function recognizeShare(shared: SharedText): ShareText | ShareLink | undefined;
//# sourceMappingURL=share_recognize.d.ts.map