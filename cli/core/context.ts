import type { OutputFormat } from './argv.ts'
import type { ConfigStore, ResolvedConfig } from './config.ts'
import type { AiwsTrigger, RegisteredCommand } from './command.ts'
import type { ResolvedPrincipal, SessionController } from './auth.ts'
import type { ServiceClientRegistry } from './runtime.ts'
import { getHost } from '../runtime/host.ts'

export interface ResolvedConnection {
  zone: string
  endpoint: string
  defaultProtocol: 'http://' | 'https://'
}

export interface CommandIO {
  stdout(value: string): Promise<void>
  stderr(value: string): Promise<void>
  prompt(message: string): Promise<string | null>
  inputIsTerminal: boolean
}

/** What a local command gets when it opens a session for one step (`pikg sign --as-agent`). */
export interface LocalConnection {
  clients: ServiceClientRegistry
  principal: ResolvedPrincipal
  connection: ResolvedConnection
}

export interface CommandContext {
  aiws?: {
    workspace_id: string
    run_id: string
    operation_id: string
    identity: string
    trigger: AiwsTrigger
    binding: Record<string, unknown>
  }
  command: { module: string; verb: string }
  definition: RegisteredCommand
  connection: ResolvedConnection
  principal: ResolvedPrincipal
  clients: ServiceClientRegistry
  output: { format: OutputFormat }
  traceId: string
  idempotencyKey?: string
  deadline?: number
  signal: AbortSignal
  cwd: string
  io: CommandIO
  interactive: boolean
  confirmed: boolean
  config: ResolvedConfig
  configStore: ConfigStore
  session?: SessionController
  /** A local command opens a session here when one step needs the Zone: from the session token and endpoint of the
   * environment (an Agent's runtime sets both), as a session command would. Absent when the command already has one. */
  connect?: () => Promise<LocalConnection>
}

export interface MockContextOptions {
  command: RegisteredCommand
  config: ResolvedConfig
  configStore: ConfigStore
  clients: ServiceClientRegistry
  principal?: ResolvedPrincipal
  traceId?: string
}

export function createMockCommandContext(options: MockContextOptions): CommandContext {
  return {
    command: { module: options.command.module, verb: options.command.verb },
    definition: options.command,
    connection: {
      zone: options.config.zone ?? 'mock.invalid',
      endpoint: options.config.endpoint ?? 'https://mock.invalid',
      defaultProtocol: options.config.defaultProtocol,
    },
    principal: options.principal ?? {
      id: 'mock-user',
      appId: 'buckycli',
      authentication: 'mock',
    },
    clients: options.clients,
    output: { format: options.config.output },
    traceId: options.traceId ?? crypto.randomUUID(),
    signal: new AbortController().signal,
    cwd: getHost().cwd(),
    io: {
      stdout: () => Promise.resolve(),
      stderr: () => Promise.resolve(),
      prompt: () => Promise.resolve(null),
      inputIsTerminal: false,
    },
    interactive: false,
    confirmed: false,
    config: options.config,
    configStore: options.configStore,
  }
}
