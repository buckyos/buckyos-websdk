/** A package that cannot be read or does not pass a check. `code` is `INVALID_PACKAGE` for the package itself and a
 * usage code (`SCHEMA_VALIDATION_FAILED`, `INVALID_DID` …) for a development-time value; `stage` names the check. */
export declare class PikgError extends Error {
    readonly code: string;
    readonly stage: string;
    readonly entry?: string;
    constructor(code: string, message: string, stage?: string, entry?: string);
}
export declare function isPikgError(error: unknown): error is PikgError;
export declare function invalid(stage: string, message: string, entry?: string): PikgError;
export declare function usage(code: string, message: string): PikgError;
//# sourceMappingURL=errors.d.ts.map