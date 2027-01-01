import type { CommandContext } from './context.ts'

import type { AccessLevel, JsonSchema, OptionDefinition, PositionalDefinition } from '../../src/internal/command_args.ts'

export type { AccessLevel, JsonSchema, OptionDefinition, PositionalDefinition }
export { optionProperty } from '../../src/internal/command_args.ts'

export type AccessPolicy =
  | { mode: 'fixed'; level: AccessLevel }
  | { mode: 'operation'; operationIdField: string; possibleLevels: AccessLevel[] }

export interface CommandDefinition {
  verb: string
  summary: string
  description?: string
  positionals?: PositionalDefinition[]
  options?: OptionDefinition[]
  inputSchema: JsonSchema
  outputSchema: JsonSchema
  resultSchemaVersion: number
  access: AccessPolicy
  asyncMode: 'sync' | 'task' | 'either' | 'stream'
  requiresSession: boolean
  execution?: 'local' | 'service'
  networkAccess?: boolean
  examples?: string[]
  supportsRawOutput?: boolean
  /**
   * For a command another program runs in its own stead (a launcher waiting for what it needs): the result envelope
   * goes to stdout only when this says so for the input (its `--json`). Otherwise success prints nothing and an error
   * is one line on stderr; the exit code is the same either way.
   */
  printsResult?: (input: Record<string, unknown>) => boolean
  handler(ctx: CommandContext, input: Record<string, unknown>): Promise<unknown>
}

export interface CommandModule {
  name: string
  summary: string
  commands: CommandDefinition[]
}

export interface RegisteredCommand extends CommandDefinition {
  module: string
  moduleSummary: string
}
