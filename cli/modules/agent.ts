import type {
  CommandDefinition,
  CommandModule,
  JsonSchema,
  PositionalDefinition,
} from '../core/command.ts'
import type { CommandContext } from '../core/context.ts'
import { EXIT_INTERNAL, EXIT_PERMISSION, ToolError, UsageError } from '../core/errors.ts'
import { callService, expectObject, inputString, requiredInputString } from '../core/service.ts'
import { agentRuntimeCommand } from './runtime.ts'

const CONTROL_PANEL = 'control-panel'
const OBJECT_OUTPUT: JsonSchema = { type: 'object', additionalProperties: true }
const AGENT_POSITIONAL: PositionalDefinition = {
  name: 'agent_id',
  description: 'Agent ID as `agent list` prints it (raw host name, e.g. jarvis.example.zone)',
}
const AGENT_INPUT: JsonSchema = {
  type: 'object',
  properties: { agent_id: { type: 'string', minLength: 1 } },
  required: ['agent_id'],
  additionalProperties: false,
}
const PROFILE_FIELDS = ['display_name', 'bio']
const ID: JsonSchema = { type: 'string', minLength: 1 }
const TEMPLATE_OPTION = {
  name: 'template',
  property: 'template_id',
  description:
    'Another template to move the Agent to (`installed:<app_id>` or `bundled:<app_id>`, as `agent templates` lists it)',
  type: 'string' as const,
}

// Control Panel answers for Agents the caller owns; admins (and the device identity) see all.
export function createAgentModule(): CommandModule {
  return {
    name: 'agent',
    summary: 'List Agents, read or change their profiles, and manage the runtimes each one uses',
    commands: [
      {
        verb: 'list',
        summary: 'List the Agents visible to the caller',
        description: 'Owners see their own Agents; admins see every Agent in the Zone.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        outputSchema: {
          type: 'object',
          properties: { agents: { type: 'array', items: OBJECT_OUTPUT } },
          required: ['agents'],
          additionalProperties: false,
        },
        resultSchemaVersion: 1,
        access: { mode: 'fixed', level: 'read' },
        asyncMode: 'sync',
        requiresSession: true,
        examples: ['buckyos agent list'],
        handler: async (ctx) => {
          const response = await callAgent(ctx, 'agent.list', {})
          if (!Array.isArray(response.agents)) {
            throw new ToolError(
              'INVALID_SERVICE_RESPONSE',
              'agent.list agents must be an array',
              EXIT_INTERNAL,
            )
          }
          return { agents: response.agents }
        },
      },
      {
        verb: 'get',
        summary: 'Get one Agent: profile, settings, install state, template, and runtime',
        positionals: [AGENT_POSITIONAL],
        inputSchema: AGENT_INPUT,
        outputSchema: OBJECT_OUTPUT,
        resultSchemaVersion: 1,
        access: { mode: 'fixed', level: 'read' },
        asyncMode: 'sync',
        requiresSession: true,
        examples: ['buckyos agent get jarvis.example.zone'],
        handler: async (ctx, input) =>
          await callAgent(ctx, 'agent.get', { agent_id: requiredInputString(input, 'agent_id') }),
      },
      {
        verb: 'profile-get',
        summary: 'Get the public profile (display name, bio, avatar) of an Agent',
        positionals: [AGENT_POSITIONAL],
        inputSchema: AGENT_INPUT,
        outputSchema: OBJECT_OUTPUT,
        resultSchemaVersion: 1,
        access: { mode: 'fixed', level: 'read' },
        asyncMode: 'sync',
        requiresSession: true,
        examples: ['buckyos agent profile-get jarvis.example.zone'],
        handler: async (ctx, input) => {
          const agentId = requiredInputString(input, 'agent_id')
          return {
            agent_id: agentId,
            ...await callAgent(ctx, 'agent.profile.get', { agent_id: agentId }),
          }
        },
      },
      {
        verb: 'profile-set',
        summary: 'Change the display name or bio of an Agent',
        description:
          'Only the given fields change; an empty value clears the field. Returns the profile before and after the change, and Message Center reloads the new name.',
        positionals: [AGENT_POSITIONAL],
        options: [
          {
            name: 'display-name',
            description: 'New display name; empty clears it',
            type: 'string',
          },
          { name: 'bio', description: 'New bio; empty clears it', type: 'string' },
        ],
        inputSchema: {
          type: 'object',
          properties: {
            agent_id: { type: 'string', minLength: 1 },
            display_name: { type: 'string' },
            bio: { type: 'string' },
          },
          required: ['agent_id'],
          additionalProperties: false,
        },
        outputSchema: {
          type: 'object',
          properties: {
            agent_id: { type: 'string' },
            before: OBJECT_OUTPUT,
            profile: OBJECT_OUTPUT,
          },
          required: ['agent_id', 'before', 'profile'],
          additionalProperties: false,
        },
        resultSchemaVersion: 1,
        access: { mode: 'fixed', level: 'write' },
        asyncMode: 'sync',
        requiresSession: true,
        examples: [
          "buckyos agent profile-set jarvis.example.zone --display-name 'Jarvis'",
          "buckyos agent profile-set jarvis.example.zone --bio ''",
        ],
        handler: async (ctx, input) => {
          const agentId = requiredInputString(input, 'agent_id')
          const changes = Object.fromEntries(
            PROFILE_FIELDS.filter((field) => typeof input[field] === 'string')
              .map((field) => [field, input[field]]),
          )
          if (Object.keys(changes).length === 0) {
            throw new UsageError('INVALID_ARGUMENT', 'give --display-name or --bio')
          }
          const before = await callAgent(ctx, 'agent.profile.get', { agent_id: agentId })
          const after = await callAgent(ctx, 'agent.profile.set', { agent_id: agentId, ...changes })
          return {
            agent_id: agentId,
            before: expectObject(before.profile, 'agent.profile.get profile'),
            profile: expectObject(after.profile, 'agent.profile.set profile'),
          }
        },
      },
      {
        verb: 'set',
        summary:
          'Change how an Agent is set up: permission mode, template updates, role supplement',
        description:
          "Only the given fields change. --permission-mode rebuilds the Agent's App (it is part of the App); a pinned Agent whose template has a newer version is refused (TEMPLATE_UPDATE_REQUIRED): run `agent template-update` first. --template-updates follow rebuilds the Agent from the current template version at once when it is behind. --role replaces the owner's supplement to the role (empty clears it); new sessions take it.",
        positionals: [AGENT_POSITIONAL],
        options: [
          {
            name: 'permission-mode',
            property: 'permission_mode',
            description: 'read_write or read_only',
            type: 'string',
            enum: ['read_write', 'read_only'],
          },
          {
            name: 'template-updates',
            property: 'template_updates',
            description:
              'follow: the Agent follows its template; pin: it stays on its version until updated by hand',
            type: 'string',
            enum: ['follow', 'pin'],
          },
          {
            name: 'role',
            property: 'role_supplement',
            description: 'Supplement to the role; empty clears it',
            type: 'string',
          },
        ],
        inputSchema: {
          type: 'object',
          properties: {
            agent_id: ID,
            permission_mode: { type: 'string', enum: ['read_write', 'read_only'] },
            template_updates: { type: 'string', enum: ['follow', 'pin'] },
            role_supplement: { type: 'string' },
          },
          required: ['agent_id'],
          additionalProperties: false,
        },
        outputSchema: OBJECT_OUTPUT,
        resultSchemaVersion: 1,
        access: { mode: 'fixed', level: 'write' },
        asyncMode: 'sync',
        requiresSession: true,
        examples: [
          'buckyos agent set jarvis.example.zone --permission-mode read_only',
          'buckyos agent set jarvis.example.zone --template-updates pin',
          "buckyos agent set jarvis.example.zone --role 'Answer in Japanese by default.'",
        ],
        handler: async (ctx, input) => {
          const agentId = requiredInputString(input, 'agent_id')
          const params: Record<string, unknown> = { agent_id: agentId }
          if (typeof input.permission_mode === 'string') {
            params.permission_mode = input.permission_mode
          }
          if (typeof input.template_updates === 'string') {
            params.template_auto_update = input.template_updates === 'follow'
          }
          if (typeof input.role_supplement === 'string') {
            params.role_supplement = input.role_supplement
          }
          if (Object.keys(params).length === 1) {
            throw new UsageError(
              'INVALID_ARGUMENT',
              'give --permission-mode, --template-updates or --role',
            )
          }
          return await callAgent(ctx, 'agent.update', params)
        },
      },
      {
        verb: 'templates',
        summary: 'List the Agent templates: built-in ones and the ones installed into your library',
        description:
          'Each template with its source, version and the Agents built from it (`used_by`: their version, whether they follow the template, whether an update is waiting). Templates are installed from a PIKG (`buckyos app install <pikg>`, or the installer dialog).',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        outputSchema: {
          type: 'object',
          properties: { templates: { type: 'array', items: OBJECT_OUTPUT } },
          required: ['templates'],
          additionalProperties: false,
        },
        resultSchemaVersion: 1,
        access: { mode: 'fixed', level: 'read' },
        asyncMode: 'sync',
        requiresSession: true,
        examples: ['buckyos agent templates'],
        handler: async (ctx) => {
          const response = await callAgent(ctx, 'agent.list_templates', {})
          if (!Array.isArray(response.templates)) {
            throw new ToolError(
              'INVALID_SERVICE_RESPONSE',
              'agent.list_templates templates must be an array',
              EXIT_INTERNAL,
            )
          }
          return { templates: response.templates }
        },
      },
      templateDeleteCommand(),
      templateUpdateCommand(),
      agentRuntimeCommand(),
    ],
  }
}

function templateDeleteCommand(): CommandDefinition {
  return {
    verb: 'template-delete',
    summary: 'Delete an installed Agent template from a library',
    description:
      "Refused while an Agent is built from it (TEMPLATE_IN_USE names them); built-in templates cannot be deleted. Administrators only (a Control Panel sudo session, or this command line signed in with their private key); --owner names another user's library. Asks first; --yes skips the question.",
    positionals: [{
      name: 'template_id',
      description: 'Template id as `agent templates` lists it (installed:<app_id>)',
    }],
    options: [{
      name: 'owner',
      property: 'owner_user_id',
      description: 'Whose library (default: yours)',
      type: 'string',
    }],
    inputSchema: {
      type: 'object',
      properties: { template_id: ID, owner_user_id: ID },
      required: ['template_id'],
      additionalProperties: false,
    },
    outputSchema: OBJECT_OUTPUT,
    resultSchemaVersion: 1,
    access: { mode: 'fixed', level: 'destructive' },
    asyncMode: 'sync',
    requiresSession: true,
    examples: ['buckyos --yes agent template-delete installed:helper.alice.bns.did'],
    handler: async (ctx, input) => {
      const templateId = requiredInputString(input, 'template_id')
      const owner = inputString(input, 'owner_user_id')
      await confirm(ctx, 'agent template-delete', `Delete the Agent template ${templateId}?`)
      return await callAgent(ctx, 'agent.template.delete', {
        template_id: templateId,
        ...(owner ? { owner_user_id: owner } : {}),
      })
    },
  }
}

function templateUpdateCommand(): CommandDefinition {
  return {
    verb: 'template-update',
    summary: "Move an Agent to its template's current version, or to another template",
    description:
      "Shows the change summary of the Agent's files first: added, updated, kept because the Agent changed them, removed (agent.toml is merged by key: the Agent's own values stay). Pinned Agents are updated this way; Agents following their template get updates by themselves. Asks before the update; --yes skips the question. The Agent restarts with the new template.",
    positionals: [AGENT_POSITIONAL],
    options: [TEMPLATE_OPTION, {
      name: 'plan-only',
      property: 'plan_only',
      description: 'Only show the summary',
      type: 'boolean',
    }],
    inputSchema: {
      type: 'object',
      properties: { agent_id: ID, template_id: ID, plan_only: { type: 'boolean' } },
      required: ['agent_id'],
      additionalProperties: false,
    },
    outputSchema: OBJECT_OUTPUT,
    resultSchemaVersion: 1,
    access: { mode: 'fixed', level: 'write' },
    asyncMode: 'sync',
    requiresSession: true,
    examples: [
      'buckyos agent template-update jarvis.example.zone --plan-only',
      'buckyos --yes agent template-update jarvis.example.zone',
      'buckyos agent template-update jarvis.example.zone --template installed:helper.alice.bns.did',
    ],
    handler: async (ctx, input) => {
      const agentId = requiredInputString(input, 'agent_id')
      const templateId = inputString(input, 'template_id')
      const params: Record<string, unknown> = {
        agent_id: agentId,
        ...(templateId ? { template_id: templateId } : {}),
      }
      const plan = await callAgent(ctx, 'agent.template.update_plan', params)
      if (input.plan_only === true || plan.satisfied === true) return { plan }
      await ctx.io.stderr(`${JSON.stringify(planSummary(plan), null, 2)}\n`)
      await confirm(ctx, 'agent template-update', `Update ${agentId} to ${describe(plan.to)}?`)
      const result = await callAgent(ctx, 'agent.template.update', {
        ...params,
        plan_digest: plan.plan_digest,
      })
      return { plan, result }
    },
  }
}

function describe(side: unknown): string {
  const value = (side ?? {}) as Record<string, unknown>
  return `${value.template_id ?? '?'} ${value.version ?? ''}`.trim()
}

/** The four groups of an update summary, by path. */
export function planSummary(plan: Record<string, unknown>): Record<string, unknown> {
  const changes = (plan.changes ?? {}) as Record<string, unknown>
  const paths = (group: string) =>
    Array.isArray(changes[group])
      ? (changes[group] as Array<Record<string, unknown>>).map((item) => {
        const keys = Array.isArray(item.kept_keys) && item.kept_keys.length > 0
          ? ` (kept: ${item.kept_keys.join(', ')})`
          : ''
        return `${item.path}${keys}`
      })
      : []
  return {
    from: describe(plan.from),
    to: describe(plan.to),
    ...(changes.available === false ? { changes: `not available here (${changes.reason})` } : {
      added: paths('added'),
      updated: paths('updated'),
      kept: paths('kept'),
      removed: paths('removed'),
    }),
  }
}

async function confirm(ctx: CommandContext, verb: string, question: string): Promise<void> {
  if (ctx.confirmed) return
  if (ctx.config.nonInteractive || !ctx.io.inputIsTerminal) {
    throw new ToolError(
      'CONFIRMATION_REQUIRED',
      `${verb} requires --yes in non-interactive execution`,
      EXIT_PERMISSION,
    )
  }
  const answer = (await ctx.io.prompt(`${question} [y/N] `))?.trim().toLowerCase()
  if (answer !== 'y' && answer !== 'yes') {
    throw new ToolError('CONFIRMATION_DECLINED', `${verb} was declined`, EXIT_PERMISSION)
  }
}

const AGENT_ERRORS: Array<[string, string]> = [
  ['template_not_found', 'RESOURCE_NOT_FOUND'],
  ['template_in_use', 'TEMPLATE_IN_USE'],
  ['template_bundled', 'TEMPLATE_BUNDLED'],
  ['template_update_required', 'TEMPLATE_UPDATE_REQUIRED'],
  ['plan_changed', 'PLAN_CHANGED'],
  ['agent_busy', 'AGENT_BUSY'],
  ['[install:admin_required]', 'PERMISSION_DENIED'],
  ['[install:session_not_allowed]', 'PERMISSION_DENIED'],
  ['[install:sudo_required]', 'SUDO_REQUIRED'],
  ['[install:password_required]', 'PASSWORD_REQUIRED'],
]

async function callAgent(
  ctx: CommandContext,
  method: string,
  params: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  try {
    return expectObject(await callService(ctx, CONTROL_PANEL, method, params), method)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (message.includes('agent_not_found')) {
      throw new ToolError('RESOURCE_NOT_FOUND', `Agent not found or not yours: ${params.agent_id}`)
    }
    for (const [reason, code] of AGENT_ERRORS) {
      const at = message.indexOf(reason.startsWith('[') ? reason : `${reason}:`)
      if (at >= 0) {
        throw new ToolError(
          code,
          message.slice(at),
          code === 'PERMISSION_DENIED' || code === 'SUDO_REQUIRED' || code === 'PASSWORD_REQUIRED'
            ? EXIT_PERMISSION
            : undefined,
        )
      }
    }
    throw error
  }
}
