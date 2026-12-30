import { objectSchema } from '../core/aiws_policy.ts'
import { validateSchema } from '../core/argv.ts'
import type { AiwsAdmission, CommandModule, JsonSchema } from '../core/command.ts'
import { UsageError } from '../core/errors.ts'

type Fields = Record<string, unknown>
type Parameter = { param: string; type: 'id' | 'enum' | 'json'; values?: string[] }
const obj = (properties: Record<string, JsonSchema>, optional: string[] = []) =>
  objectSchema(properties, Object.keys(properties).filter((key) => !optional.includes(key)))
const str: JsonSchema = { type: 'string' }
const text: JsonSchema = { ...str, minLength: 1, maxLength: 256 }
const path: JsonSchema = { ...text, maxLength: 4096 }
const bool: JsonSchema = { type: 'boolean' }
const count: JsonSchema = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER }
const timeout = { ...count, minimum: 1, maximum: 3_600_000 }
const outputLimit = { ...count, minimum: 1, maximum: 128 * 1024 }
const fileSize = { ...count, maximum: 256 * 1024 * 1024 }
const device = {
  runtime_id: text,
  profile_id: text,
  executor_id: text,
  node_did: text,
  account: text,
  uid: { ...count, maximum: 0xffffffff },
  os: { enum: ['windows', 'linux', 'macos'] },
  name: text,
  root: { ...path, description: 'Absolute root of the approved executor profile' },
}
const optional = ['executor_id', 'node_did', 'uid', 'os', 'name']
const parameter = obj({
  param: text,
  type: { enum: ['id', 'enum', 'json'] },
  values: { type: 'array', items: text, maxItems: 128 },
}, ['values'])
const executable = {
  program: path,
  cwd: { ...path, description: 'Directory relative to root, or .' },
  argv: {
    type: 'array' as const,
    maxItems: 256,
    description:
      'Literal strings or {"param":"name","type":"id"|"enum"|"json"}. An enum needs values.',
  },
  env: { type: 'object' as const, description: 'Fixed string overrides, never credentials' },
  timeout_ms: timeout,
  max_output_bytes: { ...outputLimit, description: 'Retained bytes per stream' },
}
const receipt = {
  state: {
    enum: ['exited', 'start_failed', 'timed_out', 'cancelled', 'refused', 'not_dispatched'],
  },
  stdout: str,
  stderr: str,
  exit_code: {},
  signal: {},
  truncated: bool,
  stdout_truncated: bool,
  stderr_truncated: bool,
  duration_ms: count,
  store_id: { ...str, maxLength: 256 },
  op_id: text,
  error: obj({ code: text, detail: { ...str, maxLength: 4096 } }),
}
const file = { sha256: { ...text, minLength: 64, maxLength: 64 }, size: fileSize }
const copied = obj({
  state: { enum: ['completed'] },
  ...file,
  bytes_copied: fileSize,
  store_id: text,
  op_id: text,
})

function deny(reason: string): never {
  throw new UsageError('COMMAND_DENIED', reason)
}

function checkPath(raw: string, absolute = false) {
  const value = raw.replaceAll('\\', '/')
  const prefix = /^(?:[a-zA-Z]:)?\//.exec(value)?.[0] ?? ''
  if (Boolean(prefix) !== absolute) {
    deny(absolute ? 'expected an absolute profile root' : 'expected a relative path')
  }
  const relative = value.slice(prefix.length)
  if (!relative && absolute) return
  for (const part of relative.split('/')) {
    if (
      !part || /[. ]$|[:*?"<>|]|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part) ||
      /\p{Cc}/u.test(part)
    ) deny('invalid path component')
  }
}

function checkDevice(binding: Fields) {
  if (!!binding.executor_id === !!binding.node_did) deny('bind one executor_id or node_did')
  if (/^aiws-ws-/i.test(String(binding.profile_id))) {
    deny('bind a new profile with the required permissions')
  }
  for (const key of ['runtime_id', 'profile_id', 'executor_id', 'node_did', 'account', 'name']) {
    const value = binding[key]
    if (typeof value === 'string' && (value.trim() !== value || /\p{Cc}/u.test(value))) {
      deny('invalid device binding')
    }
  }
  checkPath(binding.root as string, true)
}

const reserved =
  /^(?:token|session|identity|agent|target|profile|endpoint|zone|binding|account|uid|runtime|resource|program|cmd|argv|cwd|env|timeout_ms|max_output_bytes|constructor|prototype|root|node_did|(?:agent|executor|runtime|profile|workspace|run|operation|store|op)_id)$|_token$/i
function checkName(name: string) {
  if (!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(name) || reserved.test(name)) {
    deny('expected a business parameter name')
  }
}
function checkId(value: unknown) {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(value) &&
    !value.includes('..') && !value.endsWith('.')
}
function isObject(value: unknown) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function checkProgram(program: string, argv: (string | Parameter)[]) {
  const name = program.split(/[\\/]/).pop()!.toLowerCase().replace(/\.(exe|com)$/, '')
  if (
    !name || program.trim() !== program || /\p{Cc}/u.test(program) ||
    /^(?:(?:ba|da|a|k|z|c|tc|fi|mk|p)?sh|cmd|powershell(?:_ise)?|pwsh|env|busybox|wscript|cscript|xargs|eval)$|\.(?:bat|cmd)$/i
      .test(name)
  ) {
    deny('approve a program or executable script, not a shell')
  }
  const first = argv.findIndex((a) => typeof a !== 'string')
  if (first < 0) return
  if (/^(?:python[\d.]*|py|node|deno|ruby|perl|php|bun)$/.test(name)) {
    const fixed = argv.slice(0, first) as string[]
    if (
      (name === 'deno' && fixed[0] !== 'run') ||
      !fixed.some((arg) => !arg.startsWith('-') && arg !== 'run') ||
      fixed.some((arg) => /^(?:-c|-e|-p|-r|--eval|--print|eval)(?:=|$)/.test(arg))
    ) {
      deny('a script path must be fixed before dynamic arguments')
    }
  }
}

function bindProcess(binding: Fields) {
  checkDevice(binding)
  if (binding.cwd !== '.') checkPath(binding.cwd as string)
  const env = Object.entries(binding.env as Fields)
  if (env.length > 64) deny('too many environment overrides')
  for (const [name, value] of env) {
    if (
      !/^[a-zA-Z_][a-zA-Z0-9_]{0,127}$/.test(name) ||
      /^(?:buckyos|opendan|xllm)_/i.test(name) ||
      /(?:token|secret|password|passwd|private_?key|api_?key|credentials)$/i.test(name) ||
      typeof value !== 'string' || value.includes('\0') || value.length > 16384
    ) deny('invalid environment override')
  }
  const argv = binding.argv as (string | Parameter)[]
  for (const arg of argv) {
    if (typeof arg === 'string') {
      if (arg.includes('\0') || arg.length > 32768) deny('invalid fixed argument')
      continue
    }
    validateSchema(arg, parameter, 'argv parameter')
    checkName(arg.param)
    if (
      arg.type === 'enum'
        ? !arg.values?.length || arg.values.some((v) => v.startsWith('-') || /\p{Cc}/u.test(v))
        : arg.values !== undefined
    ) {
      deny('only enum parameters have allowed values')
    }
  }
  checkProgram(binding.program as string, argv)
  return binding
}

function resolveProcess(binding: Fields, args: Fields) {
  const pending = new Set(Object.keys(args))
  let remaining = 1024 * 1024
  const argv = (binding.argv as (string | Parameter)[]).map((arg) => {
    if (typeof arg === 'string') return arg
    if (!Object.hasOwn(args, arg.param)) deny('missing command parameter')
    pending.delete(arg.param)
    const value = args[arg.param]
    if (arg.type === 'json') {
      if (!isObject(value)) deny('expected a JSON object parameter')
      const text = JSON.stringify(value)
      remaining -= new TextEncoder().encode(text).byteLength
      if (remaining < 0) deny('expanded parameters exceed the command request limit')
      return text
    }
    if (
      typeof value !== 'string' ||
      (arg.type === 'id' ? !checkId(value) : !arg.values!.includes(value))
    ) {
      deny('command parameter is outside the approved range')
    }
    return value
  })
  if (pending.size) deny('undeclared command parameter')
  const { program, cwd, env, timeout_ms, max_output_bytes } = binding
  return { program, argv, cwd, env, timeout_ms, max_output_bytes }
}

function checkReceipt(result: Fields, binding: Fields) {
  const { state, exit_code, signal, store_id, truncated, stdout_truncated, stderr_truncated } =
    result
  if (
    (!store_id && state !== 'refused' && state !== 'not_dispatched') ||
    (exit_code !== null && !Number.isSafeInteger(exit_code)) ||
    (signal != null && (!Number.isInteger(signal) || Number(signal) <= 0)) ||
    (state === 'exited' && exit_code === null && signal == null) ||
    (['start_failed', 'refused', 'not_dispatched'].includes(String(state)) &&
      (exit_code !== null || signal != null)) ||
    truncated !== (stdout_truncated || stderr_truncated)
  ) deny('invalid process receipt')
  for (const text of [result.stdout, result.stderr] as string[]) {
    if (
      new TextEncoder().encode(text.replaceAll('\uFFFD', '?')).byteLength >
        Number(binding.max_output_bytes)
    ) {
      deny('output exceeds the approved byte limit')
    }
  }
  return result
}

function checkFile(args: Fields) {
  if (!/^[a-f0-9]{64}$/.test(String(args.sha256))) deny('expected a SHA-256 digest')
}

const common = {
  version: 1,
  device: true,
  triggers: ['manual'],
  max_calls: 500,
  timeout_ms: timeout.maximum,
  max_result_bytes: 2 * 1024 * 1024,
  recovery: 'query',
} satisfies Partial<AiwsAdmission>

const external: AiwsAdmission = {
  ...common,
  effect: 'execute',
  resource_kind: 'external',
  resource_schema: obj({ ...device, ...executable }, optional),
  input_schema: {
    type: 'object',
    description: 'Only parameters declared in the bound argv template',
  },
  preview(args) {
    for (const [name, value] of Object.entries(args)) {
      checkName(name)
      if (
        !isObject(value) &&
        (typeof value !== 'string' || value.length > 256 || value.startsWith('-') ||
          /\p{Cc}/u.test(value))
      ) deny('invalid command parameter')
    }
  },
  bind: bindProcess,
  resolve: resolveProcess,
  project: checkReceipt,
}

const transfer: AiwsAdmission = {
  ...common,
  effect: 'write',
  resource_kind: 'transfer',
  resource_schema: obj({
    ...device,
    source: {
      ...obj(device, optional),
      description: 'Source device identity, account, UID and absolute profile root',
    },
    from: path,
    to: path,
    max_bytes: { ...fileSize, minimum: 1 },
  }, optional),
  preview: checkFile,
  bind(binding) {
    checkDevice(binding)
    checkDevice(binding.source as Fields)
    for (const path of [binding.from, binding.to] as string[]) {
      checkPath(path)
      if (/[{}]/.test(path.replace(/(?:^|[\\/])\{sha256\}$/, ''))) {
        deny('only a final {sha256} path component may vary')
      }
    }
    return binding
  },
  resolve(binding, args) {
    checkFile(args)
    if (args.size !== undefined && Number(args.size) > Number(binding.max_bytes)) {
      deny('file exceeds the approved byte limit')
    }
    return args
  },
  project(result, binding, args) {
    if (
      result.sha256 !== args.sha256 || (args.size !== undefined && result.size !== args.size) ||
      Number(result.size) > Number(binding.max_bytes) ||
      Number(result.bytes_copied) > Number(result.size)
    ) deny('copy receipt does not match the requested file')
    return result
  },
}

export function aiwsExternalModules(): CommandModule[] {
  return ([[
    'external',
    'run',
    'Run one approved program on a prepared device',
    external,
    obj({ ...executable, argv: { ...executable.argv, items: str } }),
    obj(receipt, ['signal', 'error']),
  ], [
    'file',
    'copy',
    'Copy one approved file between device roots',
    transfer,
    obj(file, ['size']),
    copied,
  ]] as const).map(([name, verb, summary, aiws, inputSchema, outputSchema]) => ({
    name,
    summary,
    commands: [{
      verb,
      summary,
      aiws,
      inputSchema,
      outputSchema,
      resultSchemaVersion: 1,
      access: { mode: 'fixed', level: 'write' },
      asyncMode: 'sync',
      requiresSession: true,
      handler: () => deny('only the authorized Agent can perform this operation'),
    }],
  }))
}
