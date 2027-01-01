import { buckyos } from 'buckyos/node'
import { AIWS_ZONE_COMMANDS, FILE_COPY, objectSchema } from './aiws_policy.ts'
import { authenticatedSession } from './auth.ts'
import { validateSchema } from './argv.ts'
import type { JsonSchema } from './command.ts'
import type { CommandContext } from './context.ts'
import { normalizeError, sanitizeMessage, ToolError, UsageError } from './errors.ts'
import type { CommandRegistry } from './registry.ts'
import {
  resolveServiceUrl,
  type RpcClientConstructor,
  type ServiceClientRegistry,
  withDeadline,
} from './runtime.ts'
import { expectObject } from './service.ts'

type Fields = Record<string, unknown>
const TIMEOUT_MS = 15_000
const MAX_RESULT_BYTES = 1024 * 1024
const text: JsonSchema = { type: 'string', minLength: 1 }
const call = { op: text, name: text, args: { type: 'object' } as JsonSchema }
const session = {
  operation_id: text,
  identity: text,
  agent_id: text,
  zone: text,
  endpoint: text,
  token: text,
}
const requests = new Map<string, JsonSchema>([
  ['catalog', objectSchema({ op: text }, ['op'])],
  ['preview', objectSchema(call, Object.keys(call))],
  ['execute', objectSchema({ ...call, ...session }, Object.keys({ ...call, ...session }))],
])

function restricted(): never {
  throw new ToolError('COMMAND_DENIED', 'unavailable in the AIWS command host')
}

function commandOf(registry: CommandRegistry, name: string) {
  if (!AIWS_ZONE_COMMANDS.includes(name)) {
    throw new UsageError('COMMAND_DENIED', `${name} is not a BuckyOS command for background macros`)
  }
  const [module, verb] = name.split('.')
  return registry.get(module, verb)
}

function context(
  registry: CommandRegistry,
  req: Fields,
  testClient?: ServiceClientRegistry,
): CommandContext {
  const { name, identity, operation_id, agent_id, zone, endpoint, token } = req as Record<
    string,
    string
  >
  const definition = commandOf(registry, name)
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  const url = new URL(endpoint)
  if (
    !['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
    url.search || url.hash || url.pathname !== '/'
  ) restricted()
  const { claims, principal } = authenticatedSession(token, 'session-token', false)
  if (
    claims.appid !== agent_id || principal.sudo || claims.token_use !== 'session' ||
    principal.targetKind !== 'app' ||
    (principal.principalKind !== 'app' &&
      !(principal.principalKind === 'agent' && principal.id === identity))
  ) {
    throw new ToolError('INVALID_SESSION', 'expected the delegated Agent session')
  }
  const config = {
    zone,
    endpoint,
    identity,
    timeoutMs: TIMEOUT_MS,
    configDir: '',
    output: 'json' as const,
    defaultProtocol: endpoint.startsWith('http://') ? 'http://' as const : 'https://' as const,
    wait: false,
    nonInteractive: true,
    yes: false,
    noColor: true,
    verbose: false,
    sources: {},
  }
  const clients: ServiceClientRegistry = {
    async call<T>(
      service: string,
      method: string,
      params: Fields,
      options: { traceId: string; timeoutMs: number },
    ) {
      if (testClient) return await testClient.call<T>(service, method, params, options)
      const url = resolveServiceUrl(config, service)
      const Client = buckyos.kRPCClient as unknown as RpcClientConstructor
      const client = new Client(url, token, null, {
        fetcher: async (_url: RequestInfo | URL, init?: RequestInit) => {
          const response = await fetch(url, { ...init, signal, redirect: 'error' })
          if (!response.ok || !response.body) return response
          let remaining = 2 * MAX_RESULT_BYTES
          return new Response(
            response.body.pipeThrough(
              new TransformStream<Uint8Array, Uint8Array>({
                transform(chunk, controller) {
                  remaining -= chunk.byteLength
                  if (remaining < 0) throw new Error('oversized service response')
                  controller.enqueue(chunk)
                },
              }),
            ),
          )
        },
      })
      return await client.call(method, params, { traceId: operation_id }) as T
    },
  }
  return {
    command: { module: definition.module, verb: definition.verb },
    definition,
    aiws: true,
    connection: { zone, endpoint, defaultProtocol: config.defaultProtocol },
    principal: {
      id: identity,
      appId: agent_id,
      principalKind: 'agent',
      authentication: 'session-token',
    },
    clients,
    config,
    output: { format: 'json' },
    traceId: operation_id,
    idempotencyKey: operation_id,
    signal,
    deadline: Date.now() + TIMEOUT_MS,
    cwd: '',
    interactive: false,
    confirmed: false,
    io: { stdout: restricted, stderr: restricted, prompt: restricted, inputIsTerminal: false },
    get configStore(): never {
      return restricted()
    },
  }
}

export async function dispatchAiws(
  registry: CommandRegistry,
  request: unknown,
  testClient?: ServiceClientRegistry,
): Promise<unknown> {
  const req = expectObject(request, 'request')
  const schema = requests.get(req.op as string)
  if (!schema) restricted()
  validateSchema(req, schema, 'request')
  if (req.op === 'catalog') {
    return [
      ...AIWS_ZONE_COMMANDS.map((name) => {
        const { summary, inputSchema } = commandOf(registry, name)
        return { name, summary, input_schema: inputSchema }
      }),
      FILE_COPY,
    ]
  }
  const name = req.name as string
  const args = expectObject(req.args, 'args')
  if (req.op === 'preview') {
    const contract = name === FILE_COPY.name
      ? FILE_COPY.input_schema
      : commandOf(registry, name).inputSchema
    validateSchema(args, contract, 'args')
    return { simulated: true }
  }
  const command = commandOf(registry, name)
  validateSchema(args, command.inputSchema, 'args')
  const ctx = context(registry, req, testClient)
  const result = expectObject(
    await withDeadline(command.handler(ctx, args), TIMEOUT_MS, ctx.signal),
    'result',
  )
  if (new TextEncoder().encode(JSON.stringify(result)).byteLength > MAX_RESULT_BYTES) {
    throw new ToolError('RESULT_TOO_LARGE', 'the command result exceeds 1 MiB')
  }
  return result
}

export function aiwsError(error: unknown) {
  const { code, message } = normalizeError(error)
  if (error instanceof Error && error.name === 'RPCError') {
    const wire = (error as { code?: unknown }).code
    return {
      ok: false,
      error: {
        code: typeof wire === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(wire) ? wire : code,
        message: sanitizeMessage(error.message.replace(/^RPC call error: /, '')).slice(0, 1000),
      },
    }
  }
  return {
    ok: false,
    error: {
      code,
      message: error instanceof ToolError ? message : `AIWS command failed (${code})`,
    },
  }
}
