import './setup.ts'
import { join } from 'node:path'
import { createRegistry } from '../core/app.ts'
import { parseCommandArgs } from '../core/argv.ts'
import { ConfigStore } from '../core/config.ts'
import { createMockCommandContext } from '../core/context.ts'
import type { RpcCallOptions, ServiceClientRegistry } from '../core/runtime.ts'
import { assertEquals, assertRejects, testConfig } from './test_helpers.ts'

// Scene templates on the command line (buckyos notepads/aiws-scene-template-schema-todo.md S12): `template list
// --schema`, `template schema`, `template create --data` checked here before the service, `template export --scene`.

interface RecordedCall {
  method: string
  params: Record<string, unknown>
}

function clientsFor(calls: RecordedCall[], response: (method: string, params: Record<string, unknown>) => unknown): ServiceClientRegistry {
  return {
    call: <T>(_service: string, method: string, params: Record<string, unknown>, _options: RpcCallOptions) => {
      calls.push({ method, params })
      try {
        return Promise.resolve(response(method, params) as T)
      } catch (error) {
        return Promise.reject(error)
      }
    },
  } as unknown as ServiceClientRegistry
}

async function run(input: Record<string, unknown>, clients: ServiceClientRegistry): Promise<Record<string, unknown>> {
  const command = createRegistry().get('aiws', 'template')
  const context = createMockCommandContext({ command, config: testConfig(), configStore: new ConfigStore('/tmp/buckyos-tool-aiws-scene-test'), clients, traceId: 'aiws-scene-test' })
  context.deadline = Date.now() + 10_000
  return await command.handler(context, input) as Record<string, unknown>
}

const D = 'https://json-schema.org/draft/2020-12/schema'
const TRIP = 'https://example.com/schemas/trip/v0.json'
const PERSON = 'https://example.com/schemas/person/v0.json'
const person = { $schema: D, $id: PERSON, type: 'object', required: ['name'], additionalProperties: false, properties: { name: { type: 'string', minLength: 1 }, user_id: { type: 'string' } } }
const trip = {
  $schema: D, $id: TRIP, 'x-buckyos:obj-type': 'trip', title: 'Trip', type: 'object', required: ['to', 'start', 'members'],
  properties: { to: { type: 'string' }, start: { type: 'string', format: 'date' }, members: { type: 'array', minItems: 1, items: { $ref: PERSON } } },
}
const declaration = { schema: TRIP, wizard: { steps: [{ title: 'Where', fields: ['/to', '/start'] }, { title: 'Who', fields: ['/members'] }] }, bindings: [{ from: '/members', to: 'group', group: 'companions' }] }
const library = {
  ok: true,
  packages: [{
    pkg_id: 'trips', version: '1.0.0', controls: [],
    templates: [
      { id: 'trip', title: 'Trip', params: {}, requires: { controls: [] }, category: 'workspace', data: { schema: TRIP, schema_obj_id: null, title: 'Trip' } },
      { id: 'board', title: 'Board', params: {}, requires: { controls: [] }, category: 'workspace', data: null },
    ],
  }],
}
const templateSchema = (params: Record<string, unknown>) =>
  params.template_id === 'trip'
    ? { ok: true, pkg_id: 'trips', template_id: 'trip', version: '1.0.0', params: {}, data: declaration, schema: { url: TRIP, obj_id: 'cyschema:00', obj_type: 'trip', title: 'Trip', final: false, dereferenced: { ...trip }, documents: { [TRIP]: trip, [PERSON]: person } } }
    : { ok: true, pkg_id: 'trips', template_id: 'board', version: '1.0.0', params: {}, data: null }

Deno.test('template list --schema keeps the scene templates of that schema (…/v* a family)', async () => {
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method) => {
    if (method === 'ext.list_library') return library
    throw new Error(method)
  })
  const refs = async (schema?: string) => ((await run({ action: 'list', ...(schema ? { schema } : {}) }, clients)).templates as { ref: string }[]).map((t) => t.ref)
  assertEquals(await refs(), ['trips#trip', 'trips#board'])
  assertEquals(await refs(TRIP), ['trips#trip'])
  assertEquals(await refs('https://example.com/schemas/trip/v*'), ['trips#trip'])
  assertEquals(await refs('https://example.com/schemas/place/v*'), [])
  assertEquals(calls.map((c) => c.params), [{}, {}, {}, {}], 'the filter is the client\'s')
})

Deno.test('template schema prints the expanded schema, the wizard and the bindings', async () => {
  const command = createRegistry().get('aiws', 'template')
  assertEquals(parseCommandArgs(command, ['schema', 'trips#trip'], undefined).input, { action: 'schema', target: 'trips#trip' })
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'ext.template_schema') return templateSchema(params)
    throw new Error(method)
  })
  const r = await run({ action: 'schema', target: 'trips#trip' }, clients)
  assertEquals(calls[0], { method: 'ext.template_schema', params: { pkg_id: 'trips', template_id: 'trip' } })
  const schema = r.schema as Record<string, unknown>
  assertEquals([schema.url, schema.obj_type, schema.title, 'documents' in schema], [TRIP, 'trip', 'Trip', false])
  assertEquals(r.wizard, declaration.wizard)
  assertEquals(r.bindings, declaration.bindings)
  assertEquals((await run({ action: 'schema', target: 'trips#board' }, clients)).data, null)
})

Deno.test('template create --data: checked here first, every problem by its pointer, nothing sent when it does not fit', async () => {
  const dir = await Deno.makeTempDir()
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'ext.template_schema') return templateSchema(params)
    if (method === 'ext.create_from_template') return { ok: true, workspace_id: 'ws_new', template_data: { schema: TRIP, obj_id: 'trip:00' } }
    throw new Error(method)
  })
  const command = createRegistry().get('aiws', 'template')
  assertEquals(parseCommandArgs(command, ['create', 'trips#trip', '--data', 'trip.json'], undefined).input, { action: 'create', target: 'trips#trip', data: 'trip.json' })

  const good = join(dir, 'good.json')
  const data = { to: 'Kyoto', start: '2027-04-03', members: [{ name: 'Maya', user_id: 'maya' }] }
  await Deno.writeTextFile(good, JSON.stringify(data))
  const made = await run({ action: 'create', target: 'trips#trip', title: 'Kyoto', data: good }, clients)
  assertEquals(made.workspace_id, 'ws_new')
  assertEquals(calls.at(-1), { method: 'ext.create_from_template', params: { pkg_id: 'trips', template_id: 'trip', title: 'Kyoto', data } })

  calls.length = 0
  const bad = join(dir, 'bad.json')
  await Deno.writeTextFile(bad, JSON.stringify({ to: 'Kyoto', start: '04/03/2027', members: [{ nick: 'M' }] }))
  let error: { code?: string; details?: { problems: { pointer: string; keyword: string }[] } } = {}
  try {
    await run({ action: 'create', target: 'trips#trip', data: bad }, clients)
  } catch (e) {
    error = e as typeof error
  }
  assertEquals(error.code, 'TEMPLATE_DATA_INVALID')
  if (!error.details) throw new Error('the problems travel in the details')
  assertEquals(error.details.problems.map((p) => [p.pointer, p.keyword]), [['/members/0/name', 'required'], ['/members/0/nick', 'additionalProperties'], ['/start', 'format']])
  assertEquals(calls.map((c) => c.method), ['ext.template_schema'], 'nothing was created')

  const notJson = join(dir, 'x.json')
  await Deno.writeTextFile(notJson, '{ to: ')
  await assertRejects(() => run({ action: 'create', target: 'trips#trip', data: notJson }, clients))
  await assertRejects(() => run({ action: 'create', target: 'trips#board', data: good }, clients), 'AIWS_USAGE')
  await assertRejects(() => run({ action: 'create', target: 'trips#trip', data: good, workspace_id: 'ws_a', parent: '/surfaces' }, clients))
  await Deno.remove(dir, { recursive: true })
})
