import type { AiwsAdmission, JsonSchema, RegisteredCommand } from './command.ts'
import { ToolError } from './errors.ts'

export type AiwsCommand = RegisteredCommand & { aiws: AiwsAdmission }

type Policy =
  | { kind: 'krpc'; resource: string; rpc: string }
  | { kind: 'job' | 'external' | 'transfer'; resource: string }

const policy = new Map<string, Policy>([
  ['system.info@1', {
    kind: 'krpc',
    resource: 'zone',
    rpc: 'control-panel/system.buckyos_info.get',
  }],
  ['bucket.ls@1', { kind: 'krpc', resource: 'bucket', rpc: 'nfs-server/bucket.list_objects' }],
  ['task.get@1', { kind: 'krpc', resource: 'task', rpc: 'task-manager/get_task' }],
  ['external.run@1', { kind: 'external', resource: 'external' }],
  ['file.copy@1', { kind: 'transfer', resource: 'transfer' }],
  ...[
    'github.status',
    'github.issues',
    'github.pulls',
    'github.pull',
    'github.snapshot',
    'github.prepare',
    'github.bundle',
    'github.accept',
    'github.push',
    'github.issue',
    'github.propose',
    'github.review',
    'github.candidate',
    'coding.analyze',
    'coding.project',
    'coding.worktree',
    'coding.develop',
    'coding.verify',
    'coding.test',
  ].map((id): [string, Policy] => [`${id}@1`, { kind: 'job', resource: id.split('.')[0] }]),
])

export function admitted(command: RegisteredCommand): command is AiwsCommand {
  const a = command.aiws
  if (
    !a || command.module === 'executor' || command.access.mode !== 'fixed' ||
    !command.requiresSession || command.execution === 'local' || command.asyncMode === 'stream'
  ) return false
  const rule = policy.get(`${command.module}.${command.verb}@${a.version}`)
  if (!rule || (rule.kind !== 'krpc') !== !!a.device || a.resource_kind !== rule.resource) {
    return false
  }
  if (rule.kind !== 'job') {
    const expected = rule.kind === 'krpc' ? 'read' : rule.kind === 'external' ? 'execute' : 'write'
    if (a.effect !== expected) return false
  }
  return Number.isSafeInteger(a.version) &&
    [a.max_calls, a.timeout_ms, a.max_result_bytes].every((n) =>
      Number.isSafeInteger(n) && n > 0
    ) &&
    (a.effect === 'read' || !a.triggers.includes('schedule'))
}

export function aiwsPolicy(command: AiwsCommand): Policy {
  const rule = policy.get(`${command.module}.${command.verb}@${command.aiws.version}`)
  if (!rule) throw new ToolError('COMMAND_DENIED', 'unknown command policy')
  return rule
}

export function checkAiwsRpc(command: AiwsCommand, service: string, method: string): void {
  const rule = aiwsPolicy(command)
  if (rule.kind !== 'krpc' || rule.rpc !== `${service}/${method}`) {
    throw new ToolError('COMMAND_DENIED', 'service operation is unavailable to this command')
  }
}

export function aiwsContract(command: AiwsCommand) {
  const a = command.aiws
  return {
    id: `${command.module}.${command.verb}`,
    version: a.version,
    summary: command.summary,
    resource_kind: a.resource_kind,
    resource_schema: a.resource_schema,
    input_schema: a.input_schema ?? command.inputSchema,
    output_schema: a.output_schema ?? command.outputSchema,
    effect: a.effect,
    triggers: a.triggers,
    async_mode: command.asyncMode,
    recovery: a.recovery,
    device: !!a.device,
    max_calls: a.max_calls,
    timeout_ms: a.timeout_ms,
    max_result_bytes: a.max_result_bytes,
  }
}

export function objectSchema(
  properties: Record<string, JsonSchema>,
  required: string[] = [],
): JsonSchema {
  return { type: 'object', properties, required, additionalProperties: false }
}

export function zoneRead(
  resourceKind: string,
  schema: JsonSchema,
  bind: AiwsAdmission['bind'],
): AiwsAdmission {
  return {
    version: 1,
    resource_kind: resourceKind,
    resource_schema: schema,
    effect: 'read',
    triggers: ['manual', 'schedule'],
    max_calls: 32,
    timeout_ms: 15_000,
    max_result_bytes: 128 * 1024,
    recovery: 'retry',
    bind,
  }
}
