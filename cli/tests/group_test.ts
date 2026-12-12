import './setup.ts'
import { parseCommandArgs } from '../core/argv.ts'
import { ConfigStore } from '../core/config.ts'
import { createMockCommandContext } from '../core/context.ts'
import { CommandRegistry } from '../core/registry.ts'
import type { ServiceClientRegistry } from '../core/runtime.ts'
import { createGroupModule } from '../modules/group.ts'
import { assertEquals, testConfig } from './test_helpers.ts'

async function run(argv: string[], respond: (method: string, params: Record<string, unknown>) => unknown) {
  const registry = new CommandRegistry()
  registry.register(createGroupModule())
  const command = registry.get('group', argv[0])
  const { input } = parseCommandArgs(command, argv.slice(1), undefined)
  const calls: Array<[string, string, Record<string, unknown>]> = []
  const clients = {
    call: <T>(service: string, method: string, params: Record<string, unknown>): Promise<T> => {
      calls.push([service, method, params])
      return Promise.resolve(respond(method, params) as T)
    },
  } as unknown as ServiceClientRegistry
  const context = createMockCommandContext({
    command,
    config: testConfig({ nonInteractive: true, output: 'json' }),
    configStore: new ConfigStore('/tmp/buckyos-tool-group-test'),
    clients,
  })
  return { result: await command.handler(context, input) as Record<string, unknown>, calls }
}

Deno.test('group members lists the DIDs, roles and states of a group', async () => {
  const { result, calls } = await run(['members', 'did:bns:trip.alice'], () => ({
    items: [
      { member_did: 'did:bns:alice', role: 'owner', state: 'joined', entity_kind: 'user', epoch: 1 },
      { member_did: 'did:bns:maya', role: 'member', state: 'joined', entity_kind: 'user', epoch: 1 },
    ],
  }))
  assertEquals(calls, [['msg-center', 'group.list_members', { group_did: 'did:bns:trip.alice' }]])
  assertEquals(result, {
    group_did: 'did:bns:trip.alice',
    items: [
      { did: 'did:bns:alice', role: 'owner', state: 'joined', kind: 'user' },
      { did: 'did:bns:maya', role: 'member', state: 'joined', kind: 'user' },
    ],
  })
})

Deno.test('group list names each group the caller is in', async () => {
  const { result } = await run(['list'], () => ({
    items: [{ obj_id: 'group:1', doc: { id: 'did:bns:trip.alice', profile: { name: '四月京都' } }, member: { role: 'member', state: 'joined' } }],
    invitations: [],
    joined: [],
  }))
  assertEquals(result, { items: [{ group_did: 'did:bns:trip.alice', name: '四月京都', role: 'member', state: 'joined' }], joined: [] })
})
