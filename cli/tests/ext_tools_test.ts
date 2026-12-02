import './setup.ts'
import { ConfigStore } from '../core/config.ts'
import { createMockCommandContext } from '../core/context.ts'
import { CommandRegistry } from '../core/registry.ts'
import type { RpcCallOptions, ServiceClientRegistry } from '../core/runtime.ts'
import { createExtToolsModule } from '../modules/ext_tools.ts'
import { assertEquals, assertRejects, testConfig } from './test_helpers.ts'

interface RecordedCall { service: string; method: string; params: Record<string, unknown> }

function registry(): CommandRegistry {
  const registry = new CommandRegistry()
  registry.register(createExtToolsModule())
  return registry
}

function context(calls: RecordedCall[], verb: string) {
  const clients: ServiceClientRegistry = {
    call: <T>(service: string, method: string, params: Record<string, unknown>, _options?: RpcCallOptions): Promise<T> => {
      calls.push({ service, method, params })
      return Promise.resolve({ ok: true } as T)
    },
  } as unknown as ServiceClientRegistry
  return createMockCommandContext({
    command: registry().get('ext-tools', verb),
    config: testConfig(),
    configStore: new ConfigStore('/tmp/ext-tools-test'),
    clients,
  })
}

Deno.test('ext-tools: the verbs are registered with the access they need', () => {
  assertEquals(registry().commands().map((command) => command.verb), ['disable', 'download', 'enable', 'import', 'list', 'skills', 'status'])
  for (const verb of ['list', 'status', 'skills']) assertEquals(registry().get('ext-tools', verb).access, { mode: 'fixed', level: 'read' })
  for (const verb of ['enable', 'disable', 'import', 'download']) assertEquals(registry().get('ext-tools', verb).access, { mode: 'fixed', level: 'write' })
})

Deno.test('ext-tools: download asks control-panel to have the nodes fetch an online item again', async () => {
  const calls: RecordedCall[] = []
  const run = (input: Record<string, unknown>) => registry().get('ext-tools', 'download').handler(context(calls, 'download'), input)
  await run({ id: 'ext-core', item: 'chromium' })
  await run({ id: 'ext-core', item: 'chromium', node: 'ood1' })
  assertEquals(calls, [
    { service: 'control-panel', method: 'ext_tools.download', params: { id: 'ext-core', item: 'chromium' } },
    { service: 'control-panel', method: 'ext_tools.download', params: { id: 'ext-core', item: 'chromium', node: 'ood1' } },
  ])
  await assertRejects(() => Promise.resolve().then(() => run({ id: 'ext-core' })))
  const definition = registry().get('ext-tools', 'download')
  assertEquals(definition.positionals?.map((positional) => positional.name), ['id', 'item'])
  assertEquals(definition.inputSchema.required, ['id', 'item'])
})

Deno.test('ext-tools: enable and disable ask control-panel for the desired state, dry-run for the plan', async () => {
  const calls: RecordedCall[] = []
  const run = (verb: string, input: Record<string, unknown>) => registry().get('ext-tools', verb).handler(context(calls, verb), input)
  await run('enable', { id: 'ext-core', version: '1.2.0' })
  await run('disable', { id: 'ext-core' })
  await run('enable', { id: 'ext-core', dry_run: true })
  await run('status', {})
  assertEquals(calls, [
    { service: 'control-panel', method: 'ext_tools.set_desired', params: { id: 'ext-core', enabled: true, version: '1.2.0' } },
    { service: 'control-panel', method: 'ext_tools.set_desired', params: { id: 'ext-core', enabled: false } },
    { service: 'control-panel', method: 'ext_tools.plan', params: { id: 'ext-core', enabled: true } },
    { service: 'control-panel', method: 'ext_tools.status', params: {} },
  ])
  await assertRejects(() => Promise.resolve(run('enable', {})))
})

Deno.test('ext-tools: enable names the publisher, goes back only with --rollback, and replaces only with --replace', async () => {
  const calls: RecordedCall[] = []
  const run = (input: Record<string, unknown>) => registry().get('ext-tools', 'enable').handler(context(calls, 'enable'), input)
  await run({ id: 'ext-core', app_id: 'ext-core.vendor.bns.did', replace: true })
  await run({ id: 'ext-core', rollback: true, dry_run: true })
  await run({ id: 'ext-core', rollback: false, replace: false })
  assertEquals(calls, [
    { service: 'control-panel', method: 'ext_tools.set_desired', params: { id: 'ext-core', enabled: true, app_id: 'ext-core.vendor.bns.did', replace: true } },
    { service: 'control-panel', method: 'ext_tools.plan', params: { id: 'ext-core', enabled: true, rollback: true } },
    { service: 'control-panel', method: 'ext_tools.set_desired', params: { id: 'ext-core', enabled: true } },
  ])
  await assertRejects(() => Promise.resolve().then(() => run({ id: 'ext-core', rollback: true, version: '1.0.0' })))
  const options = registry().get('ext-tools', 'enable').options?.map((option) => option.name)
  assertEquals(options, ['version', 'app-id', 'rollback', 'replace', 'dry-run'])
  assertEquals(registry().get('ext-tools', 'disable').options?.map((option) => option.name), ['dry-run'])
})

Deno.test('ext-tools: skills asks control-panel, which asks each Agent', async () => {
  const calls: RecordedCall[] = []
  await registry().get('ext-tools', 'skills').handler(context(calls, 'skills'), {})
  assertEquals(calls, [{ service: 'control-panel', method: 'ext_tools.skills', params: {} }])
})

Deno.test('ext-tools: import takes a dry run and a confirmation of a conflict', () => {
  const definition = registry().get('ext-tools', 'import')
  assertEquals(definition.options?.map((option) => option.name), ['dry-run', 'confirm-conflict'])
  assertEquals(Object.keys(definition.inputSchema.properties ?? {}), ['pikg', 'dry_run', 'confirm_conflict'])
})
