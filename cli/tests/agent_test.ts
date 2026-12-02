import './setup.ts'
import { parseCommandArgs } from '../core/argv.ts'
import { ConfigStore } from '../core/config.ts'
import { createMockCommandContext } from '../core/context.ts'
import { CommandRegistry } from '../core/registry.ts'
import type { RpcCallOptions, ServiceClientRegistry } from '../core/runtime.ts'
import { createAgentModule, planSummary } from '../modules/agent.ts'
import { assertEquals, testConfig } from './test_helpers.ts'

interface RecordedCall {
  service: string
  method: string
  params: Record<string, unknown>
}

const JARVIS = 'jarvis.test.zone'

async function run(
  argv: string[],
  calls: RecordedCall[],
  respond: (call: RecordedCall) => unknown,
  confirmed = true,
): Promise<Record<string, unknown>> {
  const registry = new CommandRegistry()
  registry.register(createAgentModule())
  const command = registry.get('agent', argv[0])
  const { input } = parseCommandArgs(command, argv.slice(1), undefined)
  const clients = {
    call: <T>(
      service: string,
      method: string,
      params: Record<string, unknown>,
      _options?: RpcCallOptions,
    ): Promise<T> => {
      const call = { service, method, params }
      calls.push(call)
      try {
        return Promise.resolve(respond(call) as T)
      } catch (error) {
        return Promise.reject(error)
      }
    },
  } as unknown as ServiceClientRegistry
  const context = createMockCommandContext({
    command,
    config: testConfig({ nonInteractive: true, output: 'json' }),
    configStore: new ConfigStore('/tmp/buckyos-tool-agent-test'),
    clients,
  })
  context.confirmed = confirmed
  context.io.stderr = () => Promise.resolve()
  return await command.handler(context, input) as Record<string, unknown>
}

async function failure(run: () => Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await run()
  } catch (error) {
    return error as { code: string; message: string }
  }
  throw new Error('expected operation to reject')
}

const PLAN = {
  agent_id: JARVIS,
  from: { template_id: 'bundled:jarvis.buckyos.bns.did', version: '0.7.0' },
  to: { template_id: 'bundled:jarvis.buckyos.bns.did', version: '0.7.1' },
  satisfied: false,
  changes: {
    available: true,
    added: [{ path: 'cmd_skills/new/SKILL.md' }],
    updated: [{ path: 'agent.toml', kept_keys: ['runtime.language'] }],
    kept: [{ path: 'role.md', reason: 'modified' }],
    removed: [{ path: 'cmd_skills/old/SKILL.md' }],
    unchanged: 40,
  },
  plan_digest: 'agenttplupdate:abc',
}

Deno.test('agent set: only the given fields reach agent.update', async () => {
  const calls: RecordedCall[] = []
  await run(
    ['set', JARVIS, '--permission-mode', 'read_only', '--template-updates', 'pin', '--role', ''],
    calls,
    () => ({}),
  )
  assertEquals(calls, [{
    service: 'control-panel',
    method: 'agent.update',
    params: {
      agent_id: JARVIS,
      permission_mode: 'read_only',
      template_auto_update: false,
      role_supplement: '',
    },
  }])
  const error = await failure(() => run(['set', JARVIS], [], () => ({})))
  assertEquals(error.code, 'INVALID_ARGUMENT')
  const refused = await failure(() =>
    run(['set', JARVIS, '--permission-mode', 'read_write'], [], () => {
      throw new Error('template_update_required: changing the permission mode rebuilds the Agent')
    })
  )
  assertEquals(refused.code, 'TEMPLATE_UPDATE_REQUIRED')
})

Deno.test('agent template-update: plans, asks, then updates bound to the plan', async () => {
  const calls: RecordedCall[] = []
  const out = await run(
    ['template-update', JARVIS],
    calls,
    (call) =>
      call.method === 'agent.template.update_plan' ? PLAN : { action: 'template_update_started' },
  )
  assertEquals(calls.map((c) => c.method), ['agent.template.update_plan', 'agent.template.update'])
  assertEquals(calls[1].params, { agent_id: JARVIS, plan_digest: 'agenttplupdate:abc' })
  assertEquals((out.result as Record<string, unknown>).action, 'template_update_started')

  const planOnly: RecordedCall[] = []
  await run(
    ['template-update', JARVIS, '--plan-only', '--template', 'installed:helper.alice'],
    planOnly,
    () => PLAN,
  )
  assertEquals(planOnly, [{
    service: 'control-panel',
    method: 'agent.template.update_plan',
    params: { agent_id: JARVIS, template_id: 'installed:helper.alice' },
  }])

  const unconfirmed = await failure(() => run(['template-update', JARVIS], [], () => PLAN, false))
  assertEquals(unconfirmed.code, 'CONFIRMATION_REQUIRED')
  assertEquals(planSummary(PLAN), {
    from: 'bundled:jarvis.buckyos.bns.did 0.7.0',
    to: 'bundled:jarvis.buckyos.bns.did 0.7.1',
    added: ['cmd_skills/new/SKILL.md'],
    updated: ['agent.toml (kept: runtime.language)'],
    kept: ['role.md'],
    removed: ['cmd_skills/old/SKILL.md'],
  })
})

Deno.test('agent template-delete: asks, and names the Agents that still use it', async () => {
  const calls: RecordedCall[] = []
  await run(
    ['template-delete', 'installed:helper.alice', '--owner', 'bob'],
    calls,
    () => ({ ok: true }),
  )
  assertEquals(calls, [{
    service: 'control-panel',
    method: 'agent.template.delete',
    params: { template_id: 'installed:helper.alice', owner_user_id: 'bob' },
  }])
  const inUse = await failure(() =>
    run(['template-delete', 'installed:helper.alice'], [], () => {
      throw new Error(
        'RPC error: template_in_use: installed:helper.alice is used by jarvis.test.zone',
      )
    })
  )
  assertEquals(inUse.code, 'TEMPLATE_IN_USE')
  assertEquals(inUse.message, 'template_in_use: installed:helper.alice is used by jarvis.test.zone')
  const notAdmin = await failure(() =>
    run(['template-delete', 'installed:helper.alice'], [], () => {
      throw new Error(
        '[install:admin_required] only a Zone administrator installs, upgrades, removes or publishes packages',
      )
    })
  )
  assertEquals(notAdmin.code, 'PERMISSION_DENIED')
  const unconfirmed = await failure(() =>
    run(['template-delete', 'installed:helper.alice'], [], () => ({}), false)
  )
  assertEquals(unconfirmed.code, 'CONFIRMATION_REQUIRED')
})
