import type { AiwsAdmission, JsonSchema, RegisteredCommand } from './command.ts'
import { ToolError } from './errors.ts'

export type AiwsCommand = RegisteredCommand & { aiws: AiwsAdmission }

const policy = new Map<string, string>([
  ['system.info@1', 'control-panel/system.buckyos_info.get'],
  ['bucket.ls@1', 'nfs-server/bucket.list_objects'],
  ['task.get@1', 'task-manager/get_task'],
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
  ].map((id): [string, string] => [`${id}@1`, 'device']),
])

export function admitted(command: RegisteredCommand): command is AiwsCommand {
  const a = command.aiws
  if (
    !a || command.module === 'executor' || command.access.mode !== 'fixed' ||
    !command.requiresSession || command.execution === 'local' || command.asyncMode === 'stream'
  ) return false
  const rule = policy.get(`${command.module}.${command.verb}@${a.version}`)
  return !!rule && (rule === 'device') === !!a.device && Number.isSafeInteger(a.version) &&
    [a.max_calls, a.timeout_ms, a.max_result_bytes].every((n) =>
      Number.isSafeInteger(n) && n > 0
    ) &&
    (a.effect === 'read' || !a.triggers.includes('schedule'))
}

export function checkAiwsRpc(command: AiwsCommand, service: string, method: string): void {
  const rule = policy.get(`${command.module}.${command.verb}@${command.aiws.version}`)
  if (!rule || rule === 'device' || rule !== `${service}/${method}`) {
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
