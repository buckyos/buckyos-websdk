import type { CommandDefinition, CommandModule, JsonSchema, OptionDefinition } from '../core/command.ts'
import type { CommandContext } from '../core/context.ts'
import { EXIT_INTERNAL, EXIT_PERMISSION, EXIT_UNAVAILABLE, ToolError, UsageError } from '../core/errors.ts'
import { callService, inputString, requiredInputString } from '../core/service.ts'
import { getHost, isHostError } from '../runtime/host.ts'
import { type AppModuleDependencies, classifySource, downloadPikg, isDidSource, releaseStagingHandle, stageLocalPikg } from './app.ts'
import { inspectPikg } from './pikg_protocol.ts'
import { lintSkillPackage, readSkillDirectory, SKILL_KINDS, type SkillPackageFile } from './skill_lint.ts'

const OBJECT_OUTPUT: JsonSchema = { type: 'object', additionalProperties: true }
const SKILLS_SUB_PKG = 'agent_skills'
const SKILL_SCOPES = ['ui', 'work']
const IMPORT_SCOPES = ['work', 'ui', 'plan']
const SOURCE_KINDS = ['pikg', 'dir', 'url', 'did']
const MAX_SKILL_PAYLOAD_BYTES = 64 * 1024 * 1024
const SELF_IMPROVE_DUTIES = ['memory', 'manuals', 'tools']
const MAX_IMPORT_TEXT_BYTES = 512 * 1024
const AGENT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/** A staged skill PIKG: the FileObject of the `.pikg` in the Zone's named store, which the Agent reads itself. */
export interface StagedSkillPikg {
  content_obj_id: string
  pikg_digest: string
  /** The Control Panel's staging handle, released once the Agent has read the package (absent: nothing to release). */
  handle?: string
}

export interface SkillModuleDependencies {
  /** Downloads a skill PIKG (`skill install <url>`). */
  download?: AppModuleDependencies['download']
  /** Puts a local skill PIKG into the Zone through the Control Panel's front door (`apps.staging.finalize`). */
  stage?: (ctx: CommandContext, path: string) => Promise<StagedSkillPikg>
  /** Fetches the text `skill import <url>` hands to the Agent. */
  fetchText?: (url: URL, signal: AbortSignal) => Promise<string>
  readStdin?: () => Promise<string>
}

const AGENT_OPTION: OptionDefinition = {
  name: 'agent',
  property: 'agent_id',
  description: 'Agent ID; the Agent serves kRPC at /kapi/<agent_id>',
  type: 'string',
  required: true,
}

const KIND_OPTION: OptionDefinition = {
  name: 'kind',
  description: 'Skill kind',
  type: 'string',
  enum: [...SKILL_KINDS],
}

const RUNTIME_OPTION: OptionDefinition = {
  name: 'runtime',
  property: 'runtime_id',
  description: 'Runtime id (default: the private runtime)',
  type: 'string',
}

const AGENT_PROPERTY: JsonSchema = { type: 'string', minLength: 1 }
const NAME_PROPERTY: JsonSchema = { type: 'string', minLength: 1 }
const KIND_PROPERTY: JsonSchema = { type: 'string', enum: [...SKILL_KINDS] }

function command(
  definition: Pick<CommandDefinition, 'verb' | 'summary' | 'handler'> & Partial<CommandDefinition> & {
    level: 'read' | 'write' | 'destructive'
    properties: Record<string, JsonSchema>
    required?: string[]
  },
): CommandDefinition {
  const { level, properties, required, ...rest } = definition
  return {
    options: [AGENT_OPTION],
    inputSchema: {
      type: 'object',
      properties: { agent_id: AGENT_PROPERTY, ...properties },
      required: ['agent_id', ...(required ?? [])],
      additionalProperties: false,
    },
    outputSchema: OBJECT_OUTPUT,
    resultSchemaVersion: 1,
    access: { mode: 'fixed', level },
    asyncMode: 'sync',
    requiresSession: true,
    ...rest,
  }
}

export function createSkillModule(dependencies: SkillModuleDependencies = {}): CommandModule {
  return {
    name: 'skill',
    summary: 'List, install, enable, and remove the work/plan/goal skills of an Agent',
    commands: [
      command({
        verb: 'list',
        summary: 'List the skills of an Agent',
        description:
          'Skills that no new session takes (disabled by the owner) are left out unless --all, which also lists the drafts waiting for the owner. --scope selects work skills by scope. --stats adds how often each manual was frozen, and the count of work created without any manual.',
        options: [
          AGENT_OPTION,
          KIND_OPTION,
          { name: 'scope', description: 'Work skills whose scope includes this', type: 'string', enum: SKILL_SCOPES },
          { name: 'all', description: 'Include skills that are not enabled, and drafts', type: 'boolean' },
          { name: 'stats', description: 'Include usage', type: 'boolean' },
        ],
        level: 'read',
        properties: {
          kind: KIND_PROPERTY,
          scope: { type: 'string', enum: SKILL_SCOPES },
          all: { type: 'boolean' },
          stats: { type: 'boolean' },
        },
        examples: [
          'buckyos skill list --agent jarvis.example.zone',
          'buckyos skill list --agent jarvis.example.zone --kind work --scope ui',
          'buckyos skill list --agent jarvis.example.zone --all --stats',
        ],
        handler: async (ctx, input) => await listCommand(ctx, input),
      }),
      command({
        verb: 'status',
        summary:
          'The work skills of an Agent as the owner sees them: scope, whether each is off, the platforms it declares, and the extension package each of its commands comes from',
        description:
          'Nothing is checked on any machine: whether a command is there is found out when it runs, and an online item of an extension package (such as the browser of ext-core) is downloaded the first time it is used. ' +
          'Platforms are shown only when the manual declares them. Each command of a manual is shown with the extension package it comes from ("not installed": the Zone does not have that package) or as one no extension package provides; the commands of the standard layer are not listed. ' +
          '--json gives the whole skills.status answer.',
        options: [AGENT_OPTION, { name: 'json', description: 'The whole skills.status answer instead of one row per skill', type: 'boolean' }],
        level: 'read',
        properties: { json: { type: 'boolean' } },
        examples: [
          'buckyos --output table skill status --agent jarvis.example.zone',
          'buckyos skill status --agent jarvis.example.zone --json',
        ],
        handler: async (ctx, input) => {
          const agentId = agentIdFrom(input)
          const answer = expectObject(await callService<unknown>(ctx, agentId, 'skills.status', {}), 'skills.status')
          if (input.json === true) return answer
          const skills = Array.isArray(answer.skills) ? answer.skills.filter((item) => item && typeof item === 'object') as Record<string, unknown>[] : []
          return { agent_id: agentId, skills: skillStatusRows(skills) }
        },
      }),
      command({
        verb: 'install',
        summary: 'Install skills into an Agent: plan, confirm, install',
        description:
          'The source is a skill PIKG (local file or HTTP(S) URL, app_type agent_skills, at most 64 MiB), a directory laid out like its agent_skills sub package (cmd_skills/, plan_skills/, goal_skills/; the package is named after the directory), or --draft <slug> for a draft in the AgentRoot. A PIKG is checked here, put into the Zone through the Control Panel (apps.staging.finalize) and read by the Agent itself, which checks it again and assesses its security and risk level (a URL is a link source); its identity is its AppId, the same version with other content and a lower version are refused, and a newer version removes the skills it no longer has. A PIKG goes onto an Agent whose owner is a Zone administrator: the owner installs it, or a read-write Agent of the owner does, on itself or on another Agent of the same owner, when the risk level of the package is not high. A high one, a directory and a draft are for the owner: run by an Agent, the command stops with PASSWORD_REQUIRED and the command for the owner to run; a read-only Agent installs nothing (PERMISSION_DENIED). A skill is text only: a package with tools/ (commands, install scripts) or a file that is not UTF-8 text is refused; commands come from the standard layer or from extension packages (buckyos ext-tools) and a manual only names them in `commands`. The Agent plans the installation first (nothing is written): the plan, its levels and risk findings are shown and must be confirmed; --yes accepts every risk level. Installing is checking and copying: nothing runs. Sessions created before keep their frozen manuals.',
        positionals: [{ name: 'source', description: 'Skill .pikg file, skill directory, or HTTP(S) URL', required: false }],
        options: [
          AGENT_OPTION,
          { name: 'from', description: 'Force source type', type: 'string', enum: SOURCE_KINDS },
          { name: 'draft', description: 'Install this draft of the AgentRoot (skills_drafts/<slug>) instead of a source', type: 'string' },
          { name: 'replace', description: 'Replace skills of the same names from another package (another AppId)', type: 'boolean' },
        ],
        level: 'write',
        properties: {
          source: { type: 'string', minLength: 1 },
          from: { type: 'string', enum: SOURCE_KINDS },
          draft: { type: 'string', minLength: 1 },
          replace: { type: 'boolean' },
        },
        examples: [
          'buckyos skill install ./dapp_dist/hello-skills-0.1.0.pikg --agent jarvis.example.zone',
          'buckyos --yes skill install ./skills --agent jarvis.example.zone --replace',
          'buckyos skill install https://example.com/hello-skills-0.1.0.pikg --agent jarvis.example.zone',
          'buckyos skill install --draft notes-to-slides --agent jarvis.example.zone',
        ],
        handler: async (ctx, input) => await installCommand(ctx, input, dependencies),
      }),
      command({
        verb: 'remove',
        summary: 'Remove an installed skill from an Agent',
        description:
          'Only installed and imported skills can be removed. Without --kind the kind is looked up by name. An Agent removes only skills a skill PIKG installed whose recorded risk level is not high; anything else stops with PASSWORD_REQUIRED and the command for the owner to run.',
        positionals: [{ name: 'name', description: 'Skill name' }],
        options: [AGENT_OPTION, KIND_OPTION],
        level: 'destructive',
        properties: { name: NAME_PROPERTY, kind: KIND_PROPERTY },
        required: ['name'],
        examples: ['buckyos --yes skill remove hello --agent jarvis.example.zone --kind work'],
        handler: async (ctx, input) => {
          const agentId = agentIdFrom(input)
          const name = requiredInputString(input, 'name')
          const kind = await kindOf(ctx, agentId, name, input)
          await confirm(ctx, 'skill remove', `Remove ${kind} skill ${name} from ${agentId}?`)
          const ownerCommand = `buckyos skill remove ${name} --kind ${kind} --agent ${agentId}`
          const removed = await callPackageMethod(ctx, agentId, 'skills.remove', { kind, name }, ownerCommand)
          return { agent_id: agentId, removed: expectObject(removed, 'skills.remove') }
        },
      }),
      command({
        verb: 'uninstall',
        summary: 'Remove every skill a package installed into an Agent',
        description:
          'The package is named by its AppId (install.pikg.app_id in skill list --json); a directory or draft install by its package name. A skill of the Agent package one of them had replaced comes back. An Agent uninstalls a skill PIKG whose recorded risk level is not high; anything else stops with PASSWORD_REQUIRED and the command for the owner to run.',
        positionals: [{ name: 'app_id', description: 'AppId of the skill package' }],
        level: 'destructive',
        properties: { app_id: NAME_PROPERTY },
        required: ['app_id'],
        examples: ['buckyos --yes skill uninstall hello-skills.devtest.bns.did --agent jarvis.example.zone'],
        handler: async (ctx, input) => {
          const agentId = agentIdFrom(input)
          const appId = requiredInputString(input, 'app_id')
          await confirm(ctx, 'skill uninstall', `Remove every skill of ${appId} from ${agentId}?`)
          const ownerCommand = `buckyos skill uninstall ${appId} --agent ${agentId}`
          const removed = expectObject(await callPackageMethod(ctx, agentId, 'skills.remove', { app_id: appId }, ownerCommand), 'skills.remove')
          return { agent_id: agentId, ...removed }
        },
      }),
      command({
        verb: 'disable',
        summary: 'Disable a skill of an Agent: no new session takes it',
        description:
          'Any skill can be disabled, package ones included. Running sessions keep what they froze. Without --kind the kind is looked up by name.',
        positionals: [{ name: 'name', description: 'Skill name' }],
        options: [AGENT_OPTION, KIND_OPTION, { name: 'reason', description: 'Why, for the record', type: 'string' }],
        level: 'write',
        properties: { name: NAME_PROPERTY, kind: KIND_PROPERTY, reason: { type: 'string' } },
        required: ['name'],
        examples: ['buckyos skill disable aigc_video --agent jarvis.example.zone --reason "no provider"'],
        handler: async (ctx, input) => await setEnabled(ctx, input, false),
      }),
      command({
        verb: 'enable',
        summary: 'Enable a disabled skill of an Agent',
        positionals: [{ name: 'name', description: 'Skill name' }],
        options: [AGENT_OPTION, KIND_OPTION],
        level: 'write',
        properties: { name: NAME_PROPERTY, kind: KIND_PROPERTY },
        required: ['name'],
        examples: ['buckyos skill enable aigc_video --agent jarvis.example.zone'],
        handler: async (ctx, input) => await setEnabled(ctx, input, true),
      }),
      command({
        verb: 'ui-list',
        summary: 'The work skills every new conversation (UI session) of the Agent takes',
        level: 'read',
        properties: {},
        examples: ['buckyos skill ui-list --agent jarvis.example.zone'],
        handler: async (ctx, input) => {
          const agentId = agentIdFrom(input)
          return { agent_id: agentId, ...await uiGet(ctx, agentId) }
        },
      }),
      command({
        verb: 'ui-add',
        summary: 'Add a skill whose scope includes ui to the conversations of the Agent',
        description:
          'Takes effect in conversations created afterwards. The result gives total_bytes: every conversation carries that much manual text.',
        positionals: [{ name: 'name', description: 'Skill name' }],
        level: 'write',
        properties: { name: NAME_PROPERTY },
        required: ['name'],
        examples: ['buckyos skill ui-add share --agent jarvis.example.zone'],
        handler: async (ctx, input) => await uiChange(ctx, input, true),
      }),
      command({
        verb: 'ui-remove',
        summary: 'Take a skill out of the conversations of the Agent',
        positionals: [{ name: 'name', description: 'Skill name' }],
        level: 'write',
        properties: { name: NAME_PROPERTY },
        required: ['name'],
        examples: ['buckyos skill ui-remove share --agent jarvis.example.zone'],
        handler: async (ctx, input) => await uiChange(ctx, input, false),
      }),
      command({
        verb: 'ui-reset',
        summary: 'Put the conversations of the Agent back on the skills its template names',
        description: 'Takes effect in conversations created afterwards; the template is agent.toml [session.ui] default_cmd_skills.',
        level: 'write',
        properties: {},
        examples: ['buckyos skill ui-reset --agent jarvis.example.zone'],
        handler: async (ctx, input) => {
          const agentId = agentIdFrom(input)
          const ui = expectObject(await callService<unknown>(ctx, agentId, 'skills.ui_set', { names: null }), 'skills.ui_set')
          return { agent_id: agentId, ...ui }
        },
      }),
      command({
        verb: 'self-improve',
        summary: 'Show or switch the duties of the Agent\'s self improvement Goal',
        description:
          `Without arguments, shows each duty (${SELF_IMPROVE_DUTIES.join(', ')}) and whether it is on. With <duty> on|off, switches it: memory consolidates Memory, manuals revises the Agent's own manuals and drafts new ones, tools lets it make tools.`,
        positionals: [
          { name: 'duty', description: `One of ${SELF_IMPROVE_DUTIES.join(', ')}`, required: false },
          { name: 'switch', description: 'on or off', required: false },
        ],
        level: 'write',
        properties: { duty: { type: 'string', enum: SELF_IMPROVE_DUTIES }, switch: { type: 'string', enum: ['on', 'off'] } },
        examples: ['buckyos skill self-improve --agent jarvis.example.zone', 'buckyos skill self-improve tools off --agent jarvis.example.zone'],
        handler: async (ctx, input) => await selfImprove(ctx, input),
      }),
      command({
        verb: 'import',
        summary: 'Hand a text to the Agent to turn into a skill draft',
        description:
          'Reads the text from a file, an HTTP(S) URL, or stdin (-). The Agent starts a work session that writes a draft under skills_drafts/; nothing is installed. The owner reads the draft (skill drafts, skill draft-show) and installs it with skill install --draft <slug>.',
        positionals: [{ name: 'source', description: 'Text file, HTTP(S) URL, or - for stdin' }],
        options: [
          AGENT_OPTION,
          { name: 'name', description: 'Slug of the draft', type: 'string' },
          { name: 'scope', description: 'What to make of it', type: 'string', enum: IMPORT_SCOPES },
          { ...RUNTIME_OPTION, description: 'Runtime the commands the text names are checked on (default: the private runtime)' },
        ],
        level: 'write',
        properties: {
          source: { type: 'string', minLength: 1 },
          name: { type: 'string', minLength: 1 },
          scope: { type: 'string', enum: IMPORT_SCOPES },
          runtime_id: { type: 'string', minLength: 1 },
        },
        required: ['source'],
        examples: [
          'buckyos skill import ./notes/release-checklist.md --agent jarvis.example.zone --name release_checklist',
          'cat howto.md | buckyos skill import - --agent jarvis.example.zone --scope plan',
        ],
        handler: async (ctx, input) => await importCommand(ctx, input, dependencies),
      }),
      command({
        verb: 'drafts',
        summary: 'List the skill drafts of an Agent that wait for the owner',
        level: 'read',
        properties: {},
        examples: ['buckyos skill drafts --agent jarvis.example.zone'],
        handler: async (ctx, input) => {
          const agentId = agentIdFrom(input)
          const drafts = await listDrafts(ctx, agentId)
          return { agent_id: agentId, total: drafts.length, drafts }
        },
      }),
      command({
        verb: 'draft-show',
        summary: 'Show a skill draft, or one of its files',
        positionals: [{ name: 'slug', description: 'Draft slug' }],
        options: [AGENT_OPTION, { name: 'file', description: 'Draft-relative path of a file to print', type: 'string' }],
        level: 'read',
        properties: { slug: NAME_PROPERTY, file: { type: 'string', minLength: 1 } },
        required: ['slug'],
        examples: [
          'buckyos skill draft-show release_checklist --agent jarvis.example.zone',
          'buckyos skill draft-show release_checklist --file cmd_skills/release_checklist/SKILL.md --agent jarvis.example.zone',
        ],
        handler: async (ctx, input) => {
          const agentId = agentIdFrom(input)
          const slug = requiredInputString(input, 'slug')
          const file = inputString(input, 'file')
          if (file) {
            const shown = expectObject(await callService<unknown>(ctx, agentId, 'skills.draft_file', { slug, file }), 'skills.draft_file')
            return { agent_id: agentId, slug, file, text: shown.text }
          }
          const draft = (await listDrafts(ctx, agentId)).find((item) => item.slug === slug)
          if (!draft) throw new ToolError('RESOURCE_NOT_FOUND', `Agent ${agentId} has no skill draft ${slug}`)
          return { agent_id: agentId, ...draft, install_command: `buckyos skill install --draft ${slug} --agent ${agentId}` }
        },
      }),
      command({
        verb: 'draft-discard',
        summary: 'Delete a skill draft',
        positionals: [{ name: 'slug', description: 'Draft slug' }],
        level: 'destructive',
        properties: { slug: NAME_PROPERTY },
        required: ['slug'],
        examples: ['buckyos --yes skill draft-discard release_checklist --agent jarvis.example.zone'],
        handler: async (ctx, input) => {
          const agentId = agentIdFrom(input)
          const slug = requiredInputString(input, 'slug')
          await confirm(ctx, 'skill draft-discard', `Discard skill draft ${slug} of ${agentId}?`)
          await callService<unknown>(ctx, agentId, 'skills.draft_discard', { slug })
          return { agent_id: agentId, discarded: slug }
        },
      }),
    ],
  }
}

async function listCommand(ctx: CommandContext, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const agentId = agentIdFrom(input)
  const scope = inputString(input, 'scope')
  let kind = inputString(input, 'kind')
  if (scope) {
    if (kind && kind !== 'work') throw new UsageError('ARGUMENT_CONFLICT', `--scope selects work skills; a ${kind} skill has no scope`)
    kind = 'work'
  }
  const listed = (await listSkills(ctx, agentId, kind)).filter((skill) => {
    if (!scope) return true
    const own = typeof skill.scope === 'string' ? skill.scope.split(',').map((word) => word.trim()) : ['work']
    return own.includes(scope)
  })
  const shown = input.all === true ? listed : listed.filter((skill) => skill.enabled !== false)
  const stats = input.stats === true
  const skills = stats ? shown : shown.map(({ usage: _usage, ...skill }) => skill)
  const result: Record<string, unknown> = {
    agent_id: agentId,
    ...(kind ? { kind } : {}),
    ...(scope ? { scope } : {}),
    total: skills.length,
    not_enabled: listed.length - listed.filter((skill) => skill.enabled !== false).length,
    skills,
  }
  if (stats) {
    const state = expectObject(await callService<unknown>(ctx, agentId, 'skills.state', {}), 'skills.state')
    const usage = state.usage && typeof state.usage === 'object' ? state.usage as Record<string, unknown> : {}
    result.usage_none = usage.none ?? { frozen: 0, last_ms: 0 }
  }
  if (input.all === true) result.drafts = await listDrafts(ctx, agentId)
  return result
}

async function setEnabled(ctx: CommandContext, input: Record<string, unknown>, enabled: boolean): Promise<Record<string, unknown>> {
  const agentId = agentIdFrom(input)
  const name = requiredInputString(input, 'name')
  const kind = await kindOf(ctx, agentId, name, input)
  const reason = inputString(input, 'reason')
  const skill = await callService<unknown>(ctx, agentId, 'skills.set_enabled', {
    kind,
    name,
    enabled,
    ...(reason ? { reason } : {}),
  })
  return { agent_id: agentId, skill: expectObject(skill, 'skills.set_enabled') }
}

async function uiGet(ctx: CommandContext, agentId: string): Promise<Record<string, unknown> & { names: string[] }> {
  const ui = expectObject(await callService<unknown>(ctx, agentId, 'skills.ui_get', {}), 'skills.ui_get')
  if (!Array.isArray(ui.names)) invalidResponse('skills.ui_get')
  return { ...ui, names: (ui.names as unknown[]).map(String) }
}

async function uiChange(ctx: CommandContext, input: Record<string, unknown>, add: boolean): Promise<Record<string, unknown>> {
  const agentId = agentIdFrom(input)
  const name = requiredInputString(input, 'name')
  const current = await uiGet(ctx, agentId)
  const has = current.names.includes(name)
  if (!add && !has) {
    throw new ToolError('RESOURCE_NOT_FOUND', `${name} is not among the UI skills of ${agentId} (${current.names.join(', ') || 'none'})`)
  }
  if (add && has) return { agent_id: agentId, changed: false, ...current }
  const names = add ? [...current.names, name] : current.names.filter((item) => item !== name)
  const ui = expectObject(await callService<unknown>(ctx, agentId, 'skills.ui_set', { names }), 'skills.ui_set')
  return { agent_id: agentId, changed: true, ...ui }
}

interface SkillSource {
  summary: Record<string, unknown>
  params: Record<string, unknown>
  extra: Record<string, unknown>
  /** A staged PIKG to release when the command ends. */
  stagingHandle?: string
}

/** Refusals of rule A (`[install:<reason>]`) and their error codes. */
const INSTALL_REFUSALS: Record<string, string> = {
  password_required: 'PASSWORD_REQUIRED',
  session_not_allowed: 'PERMISSION_DENIED',
  admin_required: 'PERMISSION_DENIED',
}

/**
 * What an Agent may not do with a skill package itself goes to its owner: the refusal says why, `ownerCommand` is
 * what the owner runs signed in as themselves (or does in Files / the Skills page).
 */
function installRefusal(reason: string, message: string, ownerCommand: string, details: Record<string, unknown> = {}): ToolError {
  const handOver = `Hand it to your owner: tell them what it is and why it needs them, and ask them to confirm it with their password (in Files or on the Agent's Skills page, or by running \`${ownerCommand}\` signed in as themselves).`
  const text = reason !== 'password_required'
    ? message
    : message.includes('buckyos pikg sign')
    ? `${message}\nIf you wrote this package, sign it with your own key (\`buckyos pikg sign <pikg> --as-agent\`) and install the signed file. If you did not, do not sign it: ${handOver}`
    : `${message}\n${handOver} Do not look for another way to do it.`
  return new ToolError(INSTALL_REFUSALS[reason] ?? 'PERMISSION_DENIED', text, EXIT_PERMISSION, false, { reason, owner_command: ownerCommand, ...details })
}

async function callPackageMethod<T = unknown>(
  ctx: CommandContext,
  agentId: string,
  method: string,
  params: Record<string, unknown>,
  ownerCommand: string,
): Promise<T> {
  try {
    return await callService<T>(ctx, agentId, method, params)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    // The Agent's refusal travels inside its error's JSON (`"message":"forbidden: [install:…] …"`): keep the text.
    const refused = /\[install:([a-z_]+)\][^"]*/.exec(message)
    if (refused && refused[1] in INSTALL_REFUSALS) throw installRefusal(refused[1], refused[0], ownerCommand)
    throw error
  }
}

async function selfImprove(ctx: CommandContext, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const agentId = agentIdFrom(input)
  const duty = inputString(input, 'duty')
  const turn = inputString(input, 'switch')
  if (duty && !turn) throw new UsageError('MISSING_ARGUMENT', `say on or off: buckyos skill self-improve ${duty} on|off`)
  if (turn && !duty) throw new UsageError('MISSING_ARGUMENT', 'name the duty to switch')
  if (duty && turn) {
    const state = expectObject(
      await callService<unknown>(ctx, agentId, 'skills.self_improve_set', { duty, enabled: turn === 'on' }),
      'skills.self_improve_set',
    )
    return { agent_id: agentId, changed: duty, duties: dutiesOf(state) }
  }
  const state = expectObject(await callService<unknown>(ctx, agentId, 'skills.state', {}), 'skills.state')
  return { agent_id: agentId, duties: dutiesOf(state) }
}

function dutiesOf(state: Record<string, unknown>): Record<string, boolean> {
  const set = state.self_improve && typeof state.self_improve === 'object' ? state.self_improve as Record<string, unknown> : {}
  return Object.fromEntries(SELF_IMPROVE_DUTIES.map((duty) => [duty, set[duty] !== false]))
}

async function installCommand(
  ctx: CommandContext,
  input: Record<string, unknown>,
  dependencies: SkillModuleDependencies,
): Promise<Record<string, unknown>> {
  const agentId = agentIdFrom(input)
  const source = await skillSource(ctx, input, dependencies)
  try {
    return await installFrom(ctx, input, agentId, source)
  } finally {
    // The Agent reads the package during install_plan and install: past them nothing needs the staged copy.
    if (source.stagingHandle) await releaseStagingHandle(ctx, source.stagingHandle)
  }
}

async function installFrom(
  ctx: CommandContext,
  input: Record<string, unknown>,
  agentId: string,
  source: SkillSource,
): Promise<Record<string, unknown>> {
  const draft = inputString(input, 'draft')
  const shown = source.summary.url ?? source.summary.path ?? inputString(input, 'source')
  const ownerCommand = draft
    ? `buckyos skill install --draft ${draft} --agent ${agentId}`
    : `buckyos skill install ${shown} --agent ${agentId}`
  const plan = expectObject(
    await callPackageMethod<unknown>(ctx, agentId, 'skills.install_plan', source.params, ownerCommand),
    'skills.install_plan',
  )
  const planDigest = plan.plan_digest
  if (typeof planDigest !== 'string' || !planDigest) invalidResponse('skills.install_plan')
  const blockers = Array.isArray(plan.blockers) ? plan.blockers as Record<string, unknown>[] : []
  const refusal = blockers.find((blocker) => String(blocker.code) in INSTALL_REFUSALS)
  if (refusal) throw installRefusal(String(refusal.code), `[install:${refusal.code}] ${refusal.note}`, ownerCommand, { plan })
  if (blockers.length) {
    throw new ToolError('SKILL_PACKAGE_REFUSED', blockers.map((blocker) => String(blocker.note)).join('; '), 2, false, { plan })
  }
  if (!ctx.confirmed) {
    if (ctx.config.nonInteractive || !ctx.io.inputIsTerminal) {
      throw new ToolError(
        'CONFIRMATION_REQUIRED',
        `skill install requires --yes in non-interactive execution (risk: ${riskLevel(plan)})`,
        EXIT_PERMISSION,
        false,
        { plan },
      )
    }
    await ctx.io.stderr(planText(plan))
    await confirm(ctx, 'skill install', `Install into ${agentId} (risk: ${riskLevel(plan)})?`)
  }
  const report = expectObject(
    await callPackageMethod<unknown>(ctx, agentId, 'skills.install', {
      ...source.params,
      plan_digest: planDigest,
      replace: input.replace === true,
    }, ownerCommand),
    'skills.install',
  )
  return { agent_id: agentId, source: source.summary, ...source.extra, plan, ...report }
}

/** The level a reader goes by: the package's risk level (security level, content, source) for a PIKG, else the highest
 * finding in the manuals. */
function riskLevel(plan: Record<string, unknown>): string {
  const trust = plan.pikg && typeof plan.pikg === 'object' ? (plan.pikg as Record<string, unknown>).trust as Record<string, unknown> | undefined : undefined
  if (typeof trust?.risk_level === 'string') return trust.risk_level
  const risk = plan.risk && typeof plan.risk === 'object' ? plan.risk as Record<string, unknown> : {}
  return typeof risk.level === 'string' ? risk.level : 'unknown'
}

/** Why a signature is trusted (`trust.trusted_by`): the Zone's publisher trust table, or the controller's published
 * identity. */
export function trustedByText(trustedBy: Record<string, unknown>): string {
  if (trustedBy.via === 'publisher_table') {
    const origin = trustedBy.origin === 'system' ? 'added by an administrator' : 'built in'
    return `publisher trust table of this Zone: ${trustedBy.publisher} (${origin}), key ${trustedBy.kid}, trust ${trustedBy.trust} for ${trustedBy.domain}`
  }
  return `${trustedBy.publisher} resolves with authoritative evidence to the signing key`
}

function planText(plan: Record<string, unknown>): string {
  const lines = [`Install plan: ${plan.package}${plan.version ? ` ${plan.version}` : ''} (${plan.digest})`]
  const pikg = plan.pikg && typeof plan.pikg === 'object' ? plan.pikg as Record<string, unknown> : undefined
  if (pikg) {
    const trust = pikg.trust && typeof pikg.trust === 'object' ? pikg.trust as Record<string, unknown> : {}
    const signer = trust.signer && typeof trust.signer === 'object' ? (trust.signer as Record<string, unknown>).signer_did : undefined
    lines.push(`  AppId ${pikg.app_id}; security: ${trust.security_level}${signer ? ` (signed by ${signer})` : ''}; risk: ${trust.risk_level}`)
    const trustedBy = trust.trusted_by && typeof trust.trusted_by === 'object' ? trust.trusted_by as Record<string, unknown> : undefined
    if (trustedBy) lines.push(`  Trusted because: ${trustedByText(trustedBy)}`)
    if (trust.counted_as_outside === true) {
      lines.push('  Risk counted as from outside: an Agent installs it and nobody this Zone knows signed it (an Agent signs what it built: buckyos pikg sign <pikg> --as-agent)')
    }
    const landing = plan.landing && typeof plan.landing === 'object' ? plan.landing as Record<string, unknown> : {}
    const installed = landing.installed && typeof landing.installed === 'object' ? landing.installed as Record<string, unknown> : undefined
    if (installed) lines.push(`  Installed: ${installed.version} -> ${plan.version} (${landing.version_decision})`)
  }
  for (const item of Array.isArray(plan.skills) ? plan.skills : []) {
    const skill = item as Record<string, unknown>
    const scope = typeof skill.scope === 'string' ? ` [${skill.scope}]` : ''
    const replaces = skill.replaces ? `; replaces the ${skill.replaces} skill` : ''
    const commands = Array.isArray(skill.commands) && skill.commands.length ? `; commands: ${skill.commands.join(', ')}` : ''
    lines.push(`  ${skill.kind} ${skill.name}${scope}: ${skill.description ?? ''}${commands}${replaces}`)
  }
  for (const removed of Array.isArray(plan.removes) ? plan.removes : []) {
    lines.push(`  removes ${removed}: the new version no longer has it`)
  }
  const lacking = (Array.isArray(plan.command_sources) ? plan.command_sources : []).flatMap((item) => {
    const entry = item as Record<string, unknown>
    const commands = (Array.isArray(entry.commands) ? entry.commands : []) as Record<string, unknown>[]
    const short = commands.filter((command) => !(typeof command.package === 'string' && command.package && command.installed === true))
    if (!short.length) return []
    const packages = [...new Set(short.map((command) => command.package).filter((pkg) => typeof pkg === 'string' && pkg))]
    return [
      `  ${entry.name}: ${short.map(commandSourceText).join(', ')}` +
      (packages.length ? `; extension packages that bring them: ${packages.join(', ')} (buckyos ext-tools enable)` : ''),
    ]
  })
  if (lacking.length) lines.push('Commands no installed extension package brings:', ...lacking)
  const risk = plan.risk && typeof plan.risk === 'object' ? plan.risk as Record<string, unknown> : {}
  lines.push(`Risk: ${riskLevel(plan)}`)
  for (const item of Array.isArray(risk.findings) ? risk.findings : []) {
    const finding = item as Record<string, unknown>
    lines.push(`  [${finding.level}] ${finding.code} ${finding.where}: ${finding.note}`)
  }
  return `${lines.join('\n')}\n`
}

async function skillSource(
  ctx: CommandContext,
  input: Record<string, unknown>,
  dependencies: SkillModuleDependencies,
): Promise<SkillSource> {
  const host = getHost()
  const draft = inputString(input, 'draft')
  const raw = inputString(input, 'source')
  const forced = inputString(input, 'from')
  if (draft) {
    if (raw || forced) throw new UsageError('ARGUMENT_CONFLICT', '--draft takes no <source> and no --from: the Agent reads the draft itself')
    return { summary: { kind: 'draft', draft }, params: { draft }, extra: {} }
  }
  if (!raw) throw new UsageError('MISSING_ARGUMENT', 'a <source> or --draft <slug> is required')
  const local = host.path.isAbsolute(raw) ? host.path.resolve(raw) : host.path.resolve(ctx.cwd, raw)
  let directory = forced === 'dir'
  if (!forced && !/^https?:\/\//i.test(raw) && !isDidSource(raw)) {
    try {
      directory = (await host.stat(local)).isDirectory
    } catch (error) {
      if (!isHostError(error, 'NotFound')) throw error
    }
  }
  if (directory) return await directorySource(local)

  const classified = await classifySource(ctx, { source: raw, ...(forced ? { from: forced === 'did' ? 'catalog' : forced } : {}) })
  if (classified.kind === 'catalog') {
    throw new ToolError(
      'SKILL_SOURCE_UNSUPPORTED',
      `${classified.display} names a Catalog App, and the Catalog cannot hand a skill PIKG to this tool yet: install from the .pikg file or its URL`,
      EXIT_UNAVAILABLE,
    )
  }
  if (classified.kind === 'pikg') return await pikgSource(ctx, classified.path, { kind: 'pikg', path: classified.path }, dependencies, { kind: 'cli' })
  await host.mkdir(ctx.configStore.root, { recursive: true, mode: 0o700 })
  const temporary = await host.makeTempDir({ dir: ctx.configStore.root, prefix: '.skill-pikg-' })
  try {
    const snapshot = await downloadPikg(classified.url, host.path.join(temporary, 'source.pikg'), dependencies.download, ctx.signal)
    return await pikgSource(ctx, snapshot.path, { kind: 'url', url: snapshot.display }, dependencies, { kind: 'link', note: snapshot.display })
  } finally {
    await host.remove(temporary, { recursive: true }).catch(() => {})
  }
}

/**
 * Checked here (so that a wrong file goes no further), then staged: the Agent reads the package from the Zone. `origin`
 * is the source of pikg types §3.13 (`cli`; a URL is a `link`), part of its risk level.
 */
async function pikgSource(
  ctx: CommandContext,
  path: string,
  summary: Record<string, unknown>,
  dependencies: SkillModuleDependencies,
  origin: Record<string, unknown>,
): Promise<SkillSource> {
  const inspection = await inspectPikg(path)
  if (inspection.app.app_type !== SKILLS_SUB_PKG) {
    throw new UsageError(
      'NOT_A_SKILL_PACKAGE',
      `PIKG app_type is ${inspection.app.app_type}; a skill package has app_type ${SKILLS_SUB_PKG} (buckyos pikg init --kind agent-skills)`,
    )
  }
  if ((await getHost().stat(path)).size > MAX_SKILL_PAYLOAD_BYTES) {
    throw new UsageError('SKILL_PACKAGE_TOO_LARGE', `a skill package is at most ${MAX_SKILL_PAYLOAD_BYTES} bytes`)
  }
  const staged = await (dependencies.stage ?? stageSkillPikg)(ctx, path)
  if (staged.pikg_digest.replace(/^sha256:/, '') !== inspection.pikg_digest.replace(/^sha256:/, '')) {
    if (staged.handle) await releaseStagingHandle(ctx, staged.handle)
    throw new ToolError('PIKG_DIGEST_MISMATCH', 'the staged PIKG is not the file that was checked')
  }
  const pikg = { content_obj_id: staged.content_obj_id, pikg_digest: staged.pikg_digest }
  return {
    summary,
    params: { pikg, source: origin },
    extra: { pikg_digest: inspection.pikg_digest, content_obj_id: staged.content_obj_id },
    stagingHandle: staged.handle,
  }
}

async function stageSkillPikg(ctx: CommandContext, path: string): Promise<StagedSkillPikg> {
  const staging = await stageLocalPikg(ctx, path)
  if (!staging.content_obj_id) {
    await releaseStagingHandle(ctx, staging.handle)
    throw new ToolError(
      'INVALID_SERVICE_RESPONSE',
      'apps.staging.finalize returned no content_obj_id: the Control Panel cannot hand the package to the Agent',
      EXIT_INTERNAL,
    )
  }
  return { content_obj_id: staging.content_obj_id, pikg_digest: staging.pikg_digest, handle: staging.handle }
}

async function directorySource(path: string): Promise<SkillSource> {
  const host = getHost()
  let root: string
  let read: Awaited<ReturnType<typeof readSkillDirectory>>
  try {
    root = await host.realPath(path)
    if (!(await host.stat(root)).isDirectory) throw new Error('not a directory')
    read = await readSkillDirectory(root, MAX_SKILL_PAYLOAD_BYTES)
  } catch (error) {
    throw new UsageError('INVALID_SKILL_SOURCE', `${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const name = host.path.basename(root)
  const invalid = lintSkillPackage(name, read.files).findings.find((finding) => finding.level === 'error')
  if (invalid) throw new UsageError('INVALID_SKILL_PACKAGE', invalid.note)
  return {
    summary: { kind: 'dir', path: root },
    params: { package: { package: name, version: '', files: packageFiles(read.files) } },
    extra: read.ignored.length ? { ignored_files: read.ignored } : {},
  }
}

function packageFiles(files: Map<string, SkillPackageFile>): Record<string, { content: string }> {
  const out: Record<string, { content: string }> = {}
  for (const path of [...files.keys()].sort()) out[path] = { content: base64(files.get(path)!.bytes) }
  return out
}

async function importCommand(
  ctx: CommandContext,
  input: Record<string, unknown>,
  dependencies: SkillModuleDependencies,
): Promise<Record<string, unknown>> {
  const host = getHost()
  const agentId = agentIdFrom(input)
  const raw = requiredInputString(input, 'source')
  let text: string
  let source: string
  if (raw === '-') {
    text = await (dependencies.readStdin ?? (() => host.readStdin()))()
    source = 'stdin'
  } else if (/^https?:\/\//i.test(raw)) {
    let url: URL
    try {
      url = new URL(raw)
    } catch {
      throw new UsageError('INVALID_ARGUMENT', `invalid URL: ${raw}`)
    }
    if (url.username || url.password) throw new UsageError('INVALID_ARGUMENT', 'the URL must not contain credentials')
    try {
      text = await (dependencies.fetchText ?? fetchText)(url, ctx.signal)
    } catch (error) {
      if (error instanceof ToolError) throw error
      ctx.signal.throwIfAborted()
      throw new ToolError('SKILL_IMPORT_FETCH_FAILED', `failed to fetch ${url.origin}${url.pathname}: ${error instanceof Error ? error.message : String(error)}`, EXIT_UNAVAILABLE, true)
    }
    source = `${url.origin}${url.pathname}`
  } else {
    const path = host.path.isAbsolute(raw) ? host.path.resolve(raw) : host.path.resolve(ctx.cwd, raw)
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(await host.readFile(path))
    } catch (error) {
      throw new UsageError('FILE_ACCESS_FAILED', `failed to read ${raw} as UTF-8 text: ${error instanceof Error ? error.message : String(error)}`)
    }
    source = host.path.basename(path)
  }
  if (!text.trim()) throw new UsageError('INVALID_ARGUMENT', 'the text to import is empty')
  if (new TextEncoder().encode(text).length > MAX_IMPORT_TEXT_BYTES) {
    throw new UsageError('INVALID_ARGUMENT', `the text to import is larger than ${MAX_IMPORT_TEXT_BYTES} bytes`)
  }
  const name = inputString(input, 'name')
  const scope = inputString(input, 'scope')
  const runtimeId = inputString(input, 'runtime_id')
  const started = expectObject(
    await callService<unknown>(ctx, agentId, 'skills.import', {
      text,
      ...(name ? { name } : {}),
      ...(scope ? { scope } : {}),
      source,
      ...(runtimeId ? { runtime_id: runtimeId } : {}),
    }),
    'skills.import',
  )
  return {
    agent_id: agentId,
    source,
    ...started,
    installed: false,
    note:
      'The Agent writes a draft in that work session; nothing is installed. When it reports, the draft is listed by the drafts command; read it, then install it.',
    drafts_command: `buckyos skill drafts --agent ${agentId}`,
    install_command: `buckyos skill install --draft ${name ?? '<slug>'} --agent ${agentId}`,
  }
}

async function fetchText(url: URL, signal: AbortSignal): Promise<string> {
  const response = await fetch(url, { method: 'GET', redirect: 'follow', signal })
  if (!response.ok) {
    await response.body?.cancel()
    throw new ToolError('SKILL_IMPORT_FETCH_FAILED', `the URL returned HTTP ${response.status}`, EXIT_UNAVAILABLE, response.status >= 500)
  }
  return await response.text()
}

async function confirm(ctx: CommandContext, verb: string, question: string): Promise<void> {
  if (ctx.confirmed) return
  if (ctx.config.nonInteractive || !ctx.io.inputIsTerminal) {
    throw new ToolError('CONFIRMATION_REQUIRED', `${verb} requires --yes in non-interactive execution`, EXIT_PERMISSION)
  }
  const answer = (await ctx.io.prompt(`${question} [y/N] `))?.trim().toLowerCase()
  if (answer !== 'y' && answer !== 'yes') {
    throw new ToolError('CONFIRMATION_DECLINED', `${verb} was declined`, EXIT_PERMISSION)
  }
}

async function kindOf(ctx: CommandContext, agentId: string, name: string, input: Record<string, unknown>): Promise<string> {
  const given = inputString(input, 'kind')
  if (given) return given
  const kinds = (await listSkills(ctx, agentId)).filter((skill) => skill.name === name).map((skill) => String(skill.kind))
  if (kinds.length === 0) throw new ToolError('RESOURCE_NOT_FOUND', `Agent ${agentId} has no skill named ${name}`)
  if (kinds.length > 1) throw new UsageError('AMBIGUOUS_SKILL', `${name} is a ${kinds.join(' and a ')} skill; use --kind`)
  return kinds[0]
}

async function listSkills(ctx: CommandContext, agentId: string, kind?: string): Promise<Record<string, unknown>[]> {
  const skills = await callService<unknown>(ctx, agentId, 'skills.list', kind ? { kind } : {})
  if (!Array.isArray(skills)) invalidResponse('skills.list')
  return (skills as unknown[]).map((skill) => expectObject(skill, 'skills.list'))
}

async function listDrafts(ctx: CommandContext, agentId: string): Promise<Record<string, unknown>[]> {
  const drafts = await callService<unknown>(ctx, agentId, 'skills.drafts', {})
  if (!Array.isArray(drafts)) invalidResponse('skills.drafts')
  return (drafts as unknown[]).map((draft) => expectObject(draft, 'skills.drafts'))
}

/** One command of a manual as `skills.status` and `skills.install_plan` give it (`{command, package?, installed}`). */
export function commandSourceText(item: unknown): string {
  const entry = item && typeof item === 'object' ? item as Record<string, unknown> : {}
  const command = String(entry.command ?? '')
  const pkg = typeof entry.package === 'string' && entry.package ? entry.package : undefined
  if (!pkg) return `${command} (no extension package provides it)`
  return entry.installed === true ? `${command} (${pkg})` : `${command} (${pkg}, not installed)`
}

/** `skill status` as rows: platforms and the reason a skill is off only when some skill has them. */
export function skillStatusRows(skills: Record<string, unknown>[]): Record<string, string>[] {
  const rows = skills.map((skill) => {
    const platforms = Array.isArray(skill.platforms) ? skill.platforms.map(String).filter(Boolean) : []
    const off = typeof skill.off === 'string' && skill.off ? skill.off : skill.enabled === false ? 'disabled by owner' : ''
    return {
      name: String(skill.name ?? ''),
      scope: typeof skill.scope === 'string' && skill.scope ? skill.scope : 'work',
      platforms: platforms.join(', '),
      off,
      commands: (Array.isArray(skill.commands) ? skill.commands : []).map(commandSourceText).join(', '),
    }
  })
  const shown = (column: 'platforms' | 'off') => rows.some((row) => row[column] !== '')
  return rows.map(({ platforms, off, ...row }) => ({
    name: row.name,
    scope: row.scope,
    ...(shown('platforms') ? { platforms } : {}),
    ...(shown('off') ? { off } : {}),
    commands: row.commands,
  }))
}

export function agentIdFrom(input: Record<string, unknown>): string {
  const agentId = requiredInputString(input, 'agent_id')
  if (!AGENT_ID.test(agentId)) {
    throw new UsageError('INVALID_AGENT_ID', `invalid Agent ID: ${agentId}`)
  }
  return agentId
}

function expectObject(value: unknown, method: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalidResponse(method)
  return value as Record<string, unknown>
}

function invalidResponse(method: string): never {
  throw new ToolError(
    'INVALID_SERVICE_RESPONSE',
    `Agent returned an invalid response for ${method}`,
    EXIT_INTERNAL,
  )
}

function base64(bytes: Uint8Array): string {
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  }
  return btoa(binary)
}
