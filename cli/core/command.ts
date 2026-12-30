import type { CommandContext } from './context.ts'

import type { AccessLevel, JsonSchema, OptionDefinition, PositionalDefinition } from '../../src/internal/command_args.ts'

export type { AccessLevel, JsonSchema, OptionDefinition, PositionalDefinition }
export { optionProperty } from '../../src/internal/command_args.ts'

export type AccessPolicy =
  | { mode: 'fixed'; level: AccessLevel }
  | { mode: 'operation'; operationIdField: string; possibleLevels: AccessLevel[] }

export type AiwsTrigger = 'manual' | 'schedule'
type Fields = Record<string, unknown>

export interface AiwsAdmission {
  version: number
  device?: boolean
  effect: 'read' | 'write' | 'execute'
  triggers: AiwsTrigger[]
  resource_kind: string
  resource_schema: JsonSchema
  input_schema?: JsonSchema
  output_schema?: JsonSchema
  max_calls: number
  timeout_ms: number
  max_result_bytes: number
  recovery: 'retry' | 'query' | 'verify'
  bind(binding: Fields): Fields
  preview?(args: Fields): void
  resolve?(binding: Fields, args: Fields, trigger: AiwsTrigger): Fields
  project?(result: Fields, binding: Fields, input: Fields): Fields
}

export interface CommandDefinition {
  aiws?: AiwsAdmission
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
