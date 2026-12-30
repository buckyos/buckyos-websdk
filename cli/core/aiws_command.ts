import { buckyos } from 'buckyos/node'
import {
  type AiwsCommand,
  aiwsContract,
  aiwsPolicy,
  checkAiwsRpc,
  objectSchema,
} from './aiws_policy.ts'
import { authenticatedSession } from './auth.ts'
import { validateSchema } from './argv.ts'
import type { AiwsTrigger, JsonSchema } from './command.ts'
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
const text: JsonSchema = { type: 'string', minLength: 1 }
const obj: JsonSchema = { type: 'object' }
const selection = { op: text, id: text, version: { type: 'integer' } as const, binding: obj }
const validation = {
  ...selection,
  args: obj,
  trigger: { type: 'string' as const, enum: ['manual', 'schedule'] },
}
const invocation = {
  ...validation,
  workspace_id: text,
  run_id: text,
  operation_id: text,
  identity: text,
}
const connection = { agent_id: text, zone: text, endpoint: text }
const requests = new Map<string, JsonSchema>([
  ['catalog', objectSchema({ op: text }, ['op'])],
  [
    'preview',
    objectSchema({
      op: text,
      id: text,
      version: selection.version,
      args: obj,
      max_calls: { type: 'integer', minimum: 1 },
    }, ['op', 'id', 'version', 'args', 'max_calls']),
  ],
  ['bind', objectSchema(selection, Object.keys(selection))],
  ['validate', objectSchema(validation, Object.keys(validation))],
  ['plan', objectSchema({ ...invocation, ...connection }, Object.keys(invocation))],
  [
    'check',
    objectSchema({ ...invocation, ...connection, result: obj }, [
      ...Object.keys(validation),
      'result',
    ]),
  ],
  [
    'execute',
    objectSchema({ ...invocation, ...connection, token: text }, [
      ...Object.keys(invocation),
      ...Object.keys(connection),
      'token',
    ]),
  ],
])

function normalize(value: unknown, schema: JsonSchema, output = false): unknown {
  if (schema.type === 'array' && Array.isArray(value) && schema.items) {
    return value.map((item) => normalize(item, schema.items!, output))
  }
  if (schema.type !== 'object' || !value || Array.isArray(value) || typeof value !== 'object') {
    return value
  }
  const fields = value as Fields
  const result: Fields = output ? {} : { ...fields }
  for (const [key, property] of Object.entries(schema.properties ?? {})) {
    if (Object.hasOwn(fields, key)) result[key] = normalize(fields[key], property, output)
    else if (!output && property.default !== undefined) {
      result[key] = structuredClone(property.default)
    }
  }
  return result
}

function input(value: unknown, schema: JsonSchema, name: string): Fields {
  const result = normalize(value, schema)
  validateSchema(result, schema, name)
  return expectObject(result, name)
}

function restricted(): never {
  throw new ToolError('COMMAND_DENIED', 'unavailable in the AIWS command host')
}

function resultFor(command: AiwsCommand, result: unknown, binding: Fields, args: Fields): Fields {
  const raw = expectObject(result, 'result')
  validateSchema(raw, command.outputSchema, 'result')
  const projected = command.aiws.project?.(raw, binding, args) ?? raw
  const schema = command.aiws.output_schema ?? command.outputSchema
  const out = normalize(projected, schema, true)
  validateSchema(out, schema, 'result')
  return expectObject(out, 'result')
}

function byteLength(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength
}

function context(
  command: AiwsCommand,
  req: Fields,
  binding: Fields,
  testClient?: ServiceClientRegistry,
): CommandContext {
  const { identity, workspace_id, run_id, operation_id, agent_id, zone = '', endpoint = '' } =
    req as Record<string, string>
  const trigger = req.trigger as AiwsTrigger
  const timeoutMs = command.aiws.timeout_ms
  const signal = AbortSignal.timeout(timeoutMs)
  const config = {
    zone,
    endpoint,
    identity,
    timeoutMs,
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
  if (!command.aiws.device) {
    const url = new URL(endpoint)
    if (
      !['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.search || url.hash || url.pathname !== '/'
    ) restricted()
    const { claims, principal } = authenticatedSession(req.token as string, 'session-token', false)
    if (
      claims.appid !== agent_id || principal.sudo || claims.token_use !== 'session' ||
      principal.targetKind !== 'app' ||
      (principal.principalKind !== 'app' &&
        !(principal.principalKind === 'agent' && principal.id === identity))
    ) {
      throw new ToolError('INVALID_SESSION', 'expected the delegated Agent session')
    }
  }

  const clients: ServiceClientRegistry = {
    async call<T>(
      service: string,
      method: string,
      params: Fields,
      options: { traceId: string; timeoutMs: number },
    ) {
      checkAiwsRpc(command, service, method)
      if (testClient) return await testClient.call<T>(service, method, params, options)
      const url = resolveServiceUrl(config, service)
      const Client = buckyos.kRPCClient as unknown as RpcClientConstructor
      const client = new Client(url, req.token as string, null, {
        fetcher: async (_url: RequestInfo | URL, init?: RequestInit) => {
          const response = await fetch(url, { ...init, signal, redirect: 'error' })
          if (!response.ok || !response.body) return response
          let remaining = 2 * 1024 * 1024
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
    command: { module: command.module, verb: command.verb },
    definition: command,
    aiws: { workspace_id, run_id, operation_id, identity, trigger, binding },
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
    deadline: Date.now() + timeoutMs,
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
  if (req.op === 'catalog') return registry.aiwsCatalog()
  const command = registry.aiwsCommand(req.id as string, req.version as number)
  const contract = aiwsContract(command)
  if (req.op === 'preview') {
    if ((req.max_calls as number) > contract.max_calls) restricted()
    const args = input(req.args, contract.input_schema, 'args')
    command.aiws.preview?.(args)
    return { simulated: true }
  }
  const binding = command.aiws.bind(input(req.binding, contract.resource_schema, 'binding'))
  validateSchema(binding, contract.resource_schema, 'binding')
  if (req.op === 'bind') return binding
  const { kind } = aiwsPolicy(command)
  if ((req.op === 'execute' && kind !== 'krpc') || (req.op === 'plan' && kind !== 'job')) {
    restricted()
  }
  if (!contract.triggers.includes(req.trigger as AiwsTrigger)) {
    throw new UsageError('TRIGGER_DENIED', 'this trigger is unavailable for the command')
  }
  const args = input(req.args, contract.input_schema, 'args')
  const resolved = command.aiws.resolve?.(binding, args, req.trigger as AiwsTrigger) ?? args
  validateSchema(resolved, command.inputSchema, 'input')
  if (req.op === 'validate') {
    return kind === 'external' ? { contract, process: resolved } : { contract }
  }
  let data = req.result
  if (req.op !== 'check') {
    const ctx = context(command, req, binding, testClient)
    data = await withDeadline(command.handler(ctx, resolved), contract.timeout_ms, ctx.signal)
  }
  const result = req.op === 'plan'
    ? expectObject(data, 'job')
    : resultFor(command, data, binding, resolved)
  if (byteLength(result) > contract.max_result_bytes) {
    throw new ToolError('RESULT_TOO_LARGE', 'command result exceeds the contract limit')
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
      message: error instanceof ToolError && code !== 'SCHEMA_VALIDATION_FAILED'
        ? message
        : `AIWS command failed (${code})`,
    },
  }
}
