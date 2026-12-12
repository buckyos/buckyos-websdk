import type { CommandDefinition, CommandModule, JsonSchema } from '../core/command.ts'
import type { CommandContext } from '../core/context.ts'
import { EXIT_INTERNAL, ToolError } from '../core/errors.ts'
import { callService, expectObject, requiredInputString } from '../core/service.ts'

// Groups of Message Center (msg-center `group.*`): the groups the caller is in, and who is in one.
const MSG_CENTER = 'msg-center'
const OBJECT_OUTPUT: JsonSchema = { type: 'object', additionalProperties: true }
const ITEMS_OUTPUT: JsonSchema = {
  type: 'object',
  properties: { items: { type: 'array', items: OBJECT_OUTPUT } },
  required: ['items'],
  additionalProperties: true,
}

export function createGroupModule(): CommandModule {
  return {
    name: 'group',
    summary: 'List the groups you are in and who is in a group',
    commands: [listCommand(), membersCommand()],
  }
}

async function call(ctx: CommandContext, method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const result = expectObject(await callService(ctx, MSG_CENTER, method, params), method)
  if (!Array.isArray(result.items)) {
    throw new ToolError('INVALID_SERVICE_RESPONSE', `${method} items must be an array`, EXIT_INTERNAL)
  }
  return result
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined
}

function listCommand(): CommandDefinition {
  return {
    verb: 'list',
    summary: 'List the groups the caller is a member of',
    description: 'One line per group: its DID, its name and the caller\'s role there. An Agent sees the groups it was invited into.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    outputSchema: ITEMS_OUTPUT,
    resultSchemaVersion: 1,
    access: { mode: 'fixed', level: 'read' },
    asyncMode: 'sync',
    requiresSession: true,
    examples: ['buckyos group list'],
    handler: async (ctx) => {
      const result = await call(ctx, 'group.list_by_member', {})
      const items = (result.items as Record<string, unknown>[]).map((group) => {
        const doc = (group.doc ?? {}) as Record<string, unknown>
        const profile = (doc.profile ?? {}) as Record<string, unknown>
        const member = (group.member ?? {}) as Record<string, unknown>
        return {
          group_did: doc.id ?? group.group_did ?? null,
          name: text(profile.name) ?? null,
          role: member.role ?? null,
          state: member.state ?? null,
        }
      })
      return { items, joined: Array.isArray(result.joined) ? result.joined : [] }
    },
  }
}

function membersCommand(): CommandDefinition {
  return {
    verb: 'members',
    summary: 'List the members of a group',
    description:
      'Every member record the caller may see: DID, role (owner, admin, member) and state (joined, invited, …). Members of other Zones are listed by their DID too; a group that hides its member list from ordinary members refuses it (member-list-hidden).',
    positionals: [{ name: 'group_did', description: 'The group\'s DID, as `group list` shows it', required: true }],
    inputSchema: {
      type: 'object',
      properties: { group_did: { type: 'string', minLength: 5 } },
      required: ['group_did'],
      additionalProperties: false,
    },
    outputSchema: ITEMS_OUTPUT,
    resultSchemaVersion: 1,
    access: { mode: 'fixed', level: 'read' },
    asyncMode: 'sync',
    requiresSession: true,
    examples: ['buckyos group members did:bns:kyoto-trip.alice'],
    handler: async (ctx, input) => {
      const groupDid = requiredInputString(input, 'group_did')
      const result = await call(ctx, 'group.list_members', { group_did: groupDid })
      const items = (result.items as Record<string, unknown>[]).map((member) => ({
        did: member.member_did,
        role: member.role ?? null,
        state: member.state ?? null,
        kind: member.entity_kind ?? null,
      }))
      return { group_did: groupDid, items }
    },
  }
}
