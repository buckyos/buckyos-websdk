/** A package that cannot be read or does not pass a check. `code` is `INVALID_PACKAGE` for the package itself and a
 * usage code (`SCHEMA_VALIDATION_FAILED`, `INVALID_DID` …) for a development-time value; `stage` names the check. */
export class PikgError extends Error {
  readonly code: string
  readonly stage: string
  readonly entry?: string

  constructor(code: string, message: string, stage = 'usage', entry?: string) {
    super(message)
    this.name = 'PikgError'
    this.code = code
    this.stage = stage
    if (entry !== undefined) this.entry = entry
  }
}

export function isPikgError(error: unknown): error is PikgError {
  return error instanceof Error && error.name === 'PikgError' && typeof (error as PikgError).code === 'string'
}

export function invalid(stage: string, message: string, entry?: string): PikgError {
  return new PikgError('INVALID_PACKAGE', message, stage, entry)
}

export function usage(code: string, message: string): PikgError {
  return new PikgError(code, message, 'usage')
}
