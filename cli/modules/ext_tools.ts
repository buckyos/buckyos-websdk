import type { CommandDefinition, CommandModule, JsonSchema } from '../core/command.ts'
import type { CommandContext } from '../core/context.ts'
import { UsageError } from '../core/errors.ts'
import { installRefusal, stageLocalPikg } from './app.ts'

const OBJECT_OUTPUT: JsonSchema = { type: 'object', additionalProperties: true }
const ID = { type: 'string' as const, minLength: 1 }

async function call<T = Record<string, unknown>>(ctx: CommandContext, method: string, params: Record<string, unknown>): Promise<T> {
  try {
    return await ctx.clients.call<T>('control-panel', method, params, {
      traceId: ctx.traceId, signal: ctx.signal, timeoutMs: Math.max(1, (ctx.deadline ?? Date.now() + 60000) - Date.now()),
    })
  } catch (error) {
    throw installRefusal(error instanceof Error ? error.message : String(error)) ?? error
  }
}

function requestOf(input: Record<string, unknown>, enabled: boolean): Record<string, unknown> {
  const id = typeof input.id === 'string' ? input.id : ''
  if (!id) throw new UsageError('MISSING_ARGUMENT', 'a package id is required')
  if (input.rollback === true && typeof input.version === 'string') {
    throw new UsageError('INVALID_ARGUMENT', '--rollback goes to the previous version; it takes no --version')
  }
  return {
    id,
    enabled,
    ...(typeof input.version === 'string' ? { version: input.version } : {}),
    ...(typeof input.app_id === 'string' ? { app_id: input.app_id } : {}),
    ...(input.rollback === true ? { rollback: true } : {}),
    ...(input.replace === true ? { replace: true } : {}),
  }
}

function read(verb: string, summary: string, method: string): CommandDefinition {
  return {
    verb, summary,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    outputSchema: OBJECT_OUTPUT, resultSchemaVersion: 1, access: { mode: 'fixed', level: 'read' },
    asyncMode: 'sync', requiresSession: true,
    handler: (ctx) => call(ctx, method, {}),
  }
}

function desired(verb: string, summary: string, enabled: boolean): CommandDefinition {
  const properties: Record<string, JsonSchema> = {
    id: ID,
    ...(enabled
      ? {
        version: { type: 'string', minLength: 1 },
        app_id: { type: 'string', minLength: 1 },
        rollback: { type: 'boolean' },
        replace: { type: 'boolean' },
      }
      : {}),
    dry_run: { type: 'boolean' },
  }
  return {
    verb, summary,
    positionals: [{ name: 'id', description: 'Package id, e.g. ext-core' }],
    options: [
      ...(enabled
        ? [
          { name: 'version', description: 'A version in the Repo or the seed; the newest of the package\'s publisher without it. Lower than the enabled one only with --rollback', type: 'string' as const },
          { name: 'app-id', property: 'app_id', description: 'Whose package of that id (its AppId); needed when more than one publisher has one', type: 'string' as const },
          { name: 'rollback', description: 'Go back to the version the enabled one replaced: the only way to a lower version', type: 'boolean' as const },
          { name: 'replace', description: 'Let another publisher\'s package take the place of the enabled one of the same id', type: 'boolean' as const },
        ]
        : []),
      { name: 'dry-run', property: 'dry_run', description: 'Only show what would change', type: 'boolean' as const },
    ],
    inputSchema: { type: 'object', properties, required: ['id'], additionalProperties: false },
    outputSchema: OBJECT_OUTPUT, resultSchemaVersion: 1, access: { mode: 'fixed', level: 'write' },
    asyncMode: 'sync', requiresSession: true,
    handler: (ctx, input) => call(ctx, input.dry_run === true ? 'ext_tools.plan' : 'ext_tools.set_desired', requestOf(input, enabled)),
  }
}

/** An online item is what a package only declares: each node downloads it from its upstream once, when the package is
 * installed. A download that failed stays failed until it is asked for again, which is what this does. */
function download(): CommandDefinition {
  return {
    verb: 'download',
    summary: 'Ask the nodes to download an online item of a package again: after a failure, or to replace what is there',
    positionals: [
      { name: 'id', description: 'Package id, e.g. ext-core' },
      { name: 'item', description: 'Online item id, e.g. chromium (see `online` in ext-tools status)' },
    ],
    options: [{ name: 'node', description: 'Only this node; without it every node that has the item', type: 'string' as const }],
    inputSchema: {
      type: 'object',
      properties: { id: ID, item: ID, node: { type: 'string', minLength: 1 } },
      required: ['id', 'item'],
      additionalProperties: false,
    },
    outputSchema: OBJECT_OUTPUT, resultSchemaVersion: 1, access: { mode: 'fixed', level: 'write' },
    asyncMode: 'sync', requiresSession: true,
    handler: (ctx, input) => {
      for (const name of ['id', 'item']) {
        if (typeof input[name] !== 'string' || !input[name]) throw new UsageError('MISSING_ARGUMENT', `a package id and an online item id are required`)
      }
      return call(ctx, 'ext_tools.download', { id: input.id, item: input.item, ...(typeof input.node === 'string' ? { node: input.node } : {}) })
    },
  }
}

/** The Zone's extension packages. The administrator says what the Zone should have; each node's reconciler gets there. */
export function createExtToolsModule(): CommandModule {
  return {
    name: 'ext-tools',
    summary: 'Manage the extension tool packages every Agent of the Zone shares',
    commands: [
      read('list', 'The packages that can be enabled, by publisher (AppId): the Repo\'s versions and the one this BuckyOS came with (seed), and what each provides', 'ext_tools.catalog'),
      read('status', 'Package by node: what is asked for, where each node got to, the online items it downloaded or still waits for, and the upgrade there is (from the Repo or the seed)', 'ext_tools.status'),
      read('skills', 'Command by command, the skills of your Agents that rely on it (each Agent\'s own skill list)', 'ext_tools.skills'),
      desired('enable', 'Enable or upgrade a package, with the packages it requires (installed first); --rollback goes back one version', true),
      desired('disable', 'Disable a package; refused while an enabled package requires it', false),
      download(),
      {
        verb: 'import',
        summary: 'Put an already built .pikg (an official release asset, or an integrator\'s package) into the Repo unchanged; enabling it is `enable`',
        description:
          'Administrators only. The same version of the same package (AppId) with other content is refused; the same version with the same content is already there. ' +
          'A package whose id another publisher\'s package has needs --confirm-conflict. --dry-run shows the security and risk level, what is in the Repo, ' +
          'the conflicts and what enabling it would do, without importing.',
        positionals: [{ name: 'pikg', description: 'Local .pikg file' }],
        options: [
          { name: 'dry-run', property: 'dry_run', description: 'Only show what importing (and enabling) it would do', type: 'boolean' as const },
          { name: 'confirm-conflict', property: 'confirm_conflict', description: 'Import although another publisher\'s package has the same id', type: 'boolean' as const },
        ],
        inputSchema: {
          type: 'object',
          properties: { pikg: { type: 'string', minLength: 1 }, dry_run: { type: 'boolean' }, confirm_conflict: { type: 'boolean' } },
          required: ['pikg'],
          additionalProperties: false,
        },
        outputSchema: OBJECT_OUTPUT, resultSchemaVersion: 1, access: { mode: 'fixed', level: 'write' },
        asyncMode: 'sync', requiresSession: true,
        handler: async (ctx, input) => {
          const staging = await stageLocalPikg(ctx, String(input.pikg))
          return await call(ctx, 'ext_tools.import', {
            staging_handle: staging.handle,
            source: { kind: 'cli' },
            ...(input.dry_run === true ? { dry_run: true } : {}),
            ...(input.confirm_conflict === true ? { confirm_conflict: true } : {}),
          })
        },
      },
    ],
  }
}
