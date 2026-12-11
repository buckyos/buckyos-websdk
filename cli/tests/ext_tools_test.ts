import './setup.ts'
import { join } from 'node:path'
import { BuckyOSToolApplication } from '../core/app.ts'
import type { AuthenticatedSession, SessionController } from '../core/auth.ts'
import { ConfigStore, type ResolvedConfig } from '../core/config.ts'
import { createMockCommandContext } from '../core/context.ts'
import { ToolError } from '../core/errors.ts'
import { CommandRegistry } from '../core/registry.ts'
import type { RpcCallOptions, ServiceClientRegistry } from '../core/runtime.ts'
import {
  createExtToolsModule,
  type ExtToolsModuleDependencies,
  onlineItemStep,
  onlineProgressLine,
  onlineRecordStatus,
  readLocalOnlineRecord,
  reportedOnlineStatus,
} from '../modules/ext_tools.ts'
import { assert, assertEquals, assertRejects, testConfig } from './test_helpers.ts'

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
  assertEquals(registry().commands().map((command) => command.verb), ['disable', 'download', 'enable', 'ensure', 'import', 'list', 'skills', 'status'])
  for (const verb of ['list', 'status', 'skills']) assertEquals(registry().get('ext-tools', verb).access, { mode: 'fixed', level: 'read' })
  for (const verb of ['enable', 'disable', 'import', 'download', 'ensure']) assertEquals(registry().get('ext-tools', verb).access, { mode: 'fixed', level: 'write' })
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

// ---- ensure ----

const MB182 = 182_000_000
const START = 1_000_000

async function toolsRoot(): Promise<string> {
  return await Deno.makeTempDir({ prefix: 'ext-tools-ensure-' })
}

/** The record a node's reconciler writes (`buckyos.ext_tools.online/1`); `place` also lays the item's directory. */
async function writeRecord(root: string, fields: Record<string, unknown>, place = false): Promise<void> {
  await Deno.mkdir(join(root, 'online'), { recursive: true })
  const record = {
    schema: 'buckyos.ext_tools.online/1', id: 'chromium', version: '131.0', package: 'ext-core', platform: 'linux-x86_64', sha256: 'aa',
    state: 'downloading', size_bytes: MB182, downloaded_bytes: 0, error: null, updated_at_ms: START, request_ms: 0,
    ...fields,
  }
  await Deno.writeTextFile(join(root, 'online', 'chromium.json'), JSON.stringify(record))
  if (place) await Deno.mkdir(join(root, 'online', 'chromium'), { recursive: true })
}

/** An `ext_tools.status` answer with these nodes' `online.chromium`. */
function statusAnswer(nodes: Record<string, Record<string, unknown> | undefined>): Record<string, unknown> {
  const reports = Object.fromEntries(
    Object.entries(nodes).map(([node, chromium]) => [node, { version: '1.4.0', stage: 'active', online: chromium ? { chromium } : {}, at_ms: START }]),
  )
  return { packages: [{ id: 'ext-media', nodes: {} }, { id: 'ext-core', nodes: reports }], nodes: [] }
}

interface EnsureRun {
  result?: Record<string, unknown>
  error?: ToolError
  calls: RecordedCall[]
  stderr: string[]
  clock: number
}

async function ensureRun(
  input: Record<string, unknown>,
  options: {
    respond?: (call: RecordedCall, clock: number) => unknown
    /** What happens on the node while the command sleeps: the n-th look after the first. */
    tick?: (n: number, clock: number) => Promise<void> | void
    env?: Record<string, string>
    nodeName?: string
  } = {},
): Promise<EnsureRun> {
  let clock = START
  let ticks = 0
  const calls: RecordedCall[] = []
  const stderr: string[] = []
  const dependencies: ExtToolsModuleDependencies = {
    now: () => clock,
    sleep: async (milliseconds) => {
      clock += milliseconds
      ticks += 1
      if (ticks > 1_000) throw new Error('ensure never ended')
      await options.tick?.(ticks, clock)
    },
    env: (name) => options.env?.[name],
    nodeIdentityName: () => Promise.resolve(options.nodeName),
  }
  const registry = new CommandRegistry()
  registry.register(createExtToolsModule(dependencies))
  const clients: ServiceClientRegistry = {
    call: <T>(service: string, method: string, params: Record<string, unknown>): Promise<T> => {
      const call = { service, method, params }
      calls.push(call)
      return Promise.resolve((options.respond?.(call, clock) ?? { ok: true }) as T)
    },
  } as unknown as ServiceClientRegistry
  const ctx = createMockCommandContext({
    command: registry.get('ext-tools', 'ensure'),
    config: testConfig(),
    configStore: new ConfigStore('/tmp/ext-tools-test'),
    clients,
  })
  ctx.io.stderr = (value) => {
    stderr.push(value)
    return Promise.resolve()
  }
  try {
    const result = await registry.get('ext-tools', 'ensure').handler(ctx, input) as Record<string, unknown>
    return { result, calls, stderr, clock }
  } catch (error) {
    if (!(error instanceof ToolError)) throw error
    return { error, calls, stderr, clock }
  }
}

const downloads = (calls: RecordedCall[]) => calls.filter((call) => call.method === 'ext_tools.download')

Deno.test('ext-tools ensure: a ready item ends at once, asking nothing and printing nothing', async () => {
  const root = await toolsRoot()
  try {
    await writeRecord(root, { state: 'ready', downloaded_bytes: MB182, request_ms: 7 }, true)
    const run = await ensureRun({ package: 'ext-core', item: 'chromium', root }, { nodeName: 'ood1' })
    assertEquals([run.result?.state, run.result?.requested, run.result?.source, run.result?.node], ['ready', false, 'record', 'ood1'])
    assertEquals([run.calls, run.stderr, run.clock], [[], [], START])
    assertEquals((run.result?.record as Record<string, unknown>).request_ms, 7)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('ext-tools ensure: no record asks the node once, waits, and prints progress about every 10 s', async () => {
  const root = await toolsRoot()
  try {
    const run = await ensureRun({ package: 'ext-core', item: 'chromium', root }, {
      nodeName: 'ood1',
      respond: (call) =>
        call.method === 'ext_tools.download'
          ? { ok: true, id: 'ext-core', item: 'chromium', request_ms: 5_000, nodes: ['ood1'] }
          : statusAnswer({ ood1: { state: 'missing', version: '131.0', size_bytes: MB182, downloaded_bytes: 0, updated_at_ms: 0 } }),
      tick: async (n) => {
        if (n === 1) await writeRecord(root, { request_ms: 5_000, downloaded_bytes: 18_200_000 })
        if (n === 5) await writeRecord(root, { request_ms: 5_000, downloaded_bytes: 67_340_000 })
        if (n === 6) await writeRecord(root, { request_ms: 5_000, state: 'ready', downloaded_bytes: MB182 }, true)
      },
    })
    assertEquals(run.error, undefined)
    assertEquals(downloads(run.calls).map((call) => call.params), [{ id: 'ext-core', item: 'chromium', node: 'ood1' }])
    assertEquals(run.stderr, [
      'ext-tools: downloading chromium (ext-core online item) on this node, 0% of 182 MB\n',
      'ext-tools: downloading chromium (ext-core online item) on this node, 37% of 182 MB\n',
      'ext-tools: chromium (ext-core online item) is ready on this node\n',
    ])
    assertEquals([run.result?.requested, run.result?.request_ms, run.result?.waited_ms, run.result?.nodes], [true, 5_000, 12_000, ['ood1']])
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('ext-tools ensure: a failed item is asked for once, and the answer to that request is the outcome', async () => {
  const root = await toolsRoot()
  try {
    await writeRecord(root, { state: 'failed', error: 'old failure', request_ms: 100 })
    const early = 'connection refused (failed 2 times in a row; the node tries again after 10:32 UTC)'
    const run = await ensureRun({ package: 'ext-core', item: 'chromium', root }, {
      nodeName: 'ood1',
      respond: (call) => call.method === 'ext_tools.download' ? { ok: true, request_ms: 5_000, nodes: ['ood1'] } : statusAnswer({}),
      // The first look after asking still sees the old failure: not the answer.
      tick: async (n) => {
        if (n === 2) await writeRecord(root, { state: 'failed', error: early, request_ms: 5_000 })
      },
    })
    assertEquals(run.error?.code, 'EXT_TOOLS_ONLINE_FAILED')
    assertEquals(run.error?.exitCode, 1)
    assertEquals(run.error?.message, `downloading chromium failed: ${early}`)
    assertEquals(downloads(run.calls).length, 1)
    assertEquals(run.clock, START + 4_000)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('ext-tools ensure: a request nothing answers fails after 300 s, and is never sent twice', async () => {
  const root = await toolsRoot()
  try {
    const run = await ensureRun({ package: 'ext-core', item: 'chromium', root }, {
      nodeName: 'ood1',
      respond: (call) => call.method === 'ext_tools.download' ? { ok: true, request_ms: 5_000, nodes: ['ood1'] } : statusAnswer({}),
    })
    assertEquals(run.error?.message, 'the node did not answer the download request of chromium in 300s')
    assertEquals(run.error?.exitCode, 1)
    assertEquals(downloads(run.calls).length, 1)
    assert(run.clock > START + 300_000 && run.clock <= START + 302_000, String(run.clock - START))
    assertEquals(run.stderr.length, 31, 'a line about every 10 s')
    assertEquals(run.stderr[0], 'ext-tools: downloading chromium (ext-core online item) on this node\n', 'no size known anywhere')
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('ext-tools ensure: a download under way is waited for; when it fails the use asks, once', async () => {
  const root = await toolsRoot()
  try {
    await writeRecord(root, { state: 'downloading', downloaded_bytes: 1_000_000, request_ms: 0 })
    const run = await ensureRun({ package: 'ext-core', item: 'chromium', root }, {
      nodeName: 'ood1',
      respond: (call) => call.method === 'ext_tools.download' ? { ok: true, request_ms: 5_000, nodes: ['ood1'] } : statusAnswer({}),
      tick: async (n) => {
        if (n === 1) await writeRecord(root, { state: 'failed', error: 'stalled', request_ms: 0 })
        if (n === 2) await writeRecord(root, { state: 'downloading', request_ms: 5_000 })
        if (n === 3) await writeRecord(root, { state: 'ready', request_ms: 5_000 }, true)
      },
    })
    assertEquals(run.result?.state, 'ready')
    assertEquals(downloads(run.calls).length, 1)
    assertEquals(run.stderr[0], 'ext-tools: downloading chromium (ext-core online item) on this node, 0% of 182 MB\n')
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('ext-tools ensure: a record with no progress (a Docker volume in a VM) takes it from the nodes\' report', async () => {
  const root = await toolsRoot()
  try {
    await writeRecord(root, { state: 'downloading', downloaded_bytes: 0, request_ms: 0 })
    const run = await ensureRun({ package: 'ext-core', item: 'chromium', root }, {
      nodeName: 'ood1',
      respond: () => statusAnswer({ ood1: { state: 'downloading', version: '131.0', size_bytes: MB182, downloaded_bytes: 67_340_000, updated_at_ms: START } }),
      tick: async (n) => {
        if (n === 1) await writeRecord(root, { state: 'ready', downloaded_bytes: MB182 }, true)
      },
    })
    assertEquals(run.result?.requested, false)
    assertEquals(run.calls.map((call) => call.method), ['ext_tools.status'])
    assertEquals(run.stderr[0], 'ext-tools: downloading chromium (ext-core online item) on this node, 37% of 182 MB\n')
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('ext-tools ensure: without a readable tools directory the nodes\' report says, a failure after the request answering it', async () => {
  const base = await toolsRoot()
  try {
    const root = join(base, 'not-here')
    // Ready by the report.
    let report: Record<string, unknown> = { state: 'missing', version: '131.0', size_bytes: MB182, downloaded_bytes: 0, updated_at_ms: 0 }
    const ok = await ensureRun({ package: 'ext-core', item: 'chromium', root }, {
      nodeName: 'ood1',
      respond: (call) => call.method === 'ext_tools.download' ? { ok: true, request_ms: 5_000, nodes: ['ood1'] } : statusAnswer({ ood1: report, ood2: undefined }),
      tick: (n) => {
        if (n === 1) report = { ...report, state: 'downloading', downloaded_bytes: 91_000_000, updated_at_ms: 6_000 }
        if (n === 2) report = { ...report, state: 'ready', downloaded_bytes: MB182, updated_at_ms: 8_000 }
      },
    })
    assertEquals([ok.result?.state, ok.result?.source, ok.result?.record], ['ready', 'node report', null])
    assertEquals(downloads(ok.calls).length, 1)

    // The node's clock is ahead: the failure it reported before the request is not the answer, the next one is.
    report = { state: 'failed', version: '131.0', size_bytes: MB182, downloaded_bytes: 0, error: 'old', updated_at_ms: 9_000 }
    const failed = await ensureRun({ package: 'ext-core', item: 'chromium', root }, {
      nodeName: 'ood1',
      respond: (call) => call.method === 'ext_tools.download' ? { ok: true, request_ms: 5_000, nodes: ['ood1'] } : statusAnswer({ ood1: report }),
      tick: (n) => {
        if (n === 2) report = { ...report, error: 'sha256 mismatch', updated_at_ms: 9_500 }
      },
    })
    assertEquals(failed.error?.message, 'downloading chromium failed: sha256 mismatch')
    assertEquals(failed.clock, START + 4_000)
    assertEquals(downloads(failed.calls).length, 1)
  } finally {
    await Deno.remove(base, { recursive: true })
  }
})

Deno.test('ext-tools ensure: --node of another node goes by its report; this node comes from BUCKYOS_THIS_DEVICE too', async () => {
  const root = await toolsRoot()
  try {
    await writeRecord(root, { state: 'ready' }, true)
    let report: Record<string, unknown> = { state: 'failed', version: '131.0', size_bytes: MB182, downloaded_bytes: 0, error: 'x', updated_at_ms: 1 }
    const other = await ensureRun({ package: 'ext-core', item: 'chromium', root: undefined, node: 'ood2' }, {
      nodeName: 'ood1',
      env: { BUCKYOS_EXTTOOL_DIR: root },
      respond: (call) => call.method === 'ext_tools.download' ? { ok: true, request_ms: 5_000, nodes: ['ood2'] } : statusAnswer({ ood1: undefined, ood2: report }),
      tick: () => {
        report = { ...report, state: 'ready', error: undefined, updated_at_ms: 6_000 }
      },
    })
    assertEquals(downloads(other.calls).map((call) => call.params), [{ id: 'ext-core', item: 'chromium', node: 'ood2' }], 'the ready record here is not ood2\'s')
    assert(other.stderr[0].includes('on node ood2'), other.stderr[0])
    assertEquals(other.result?.source, 'node report')

    await Deno.remove(join(root, 'online'), { recursive: true })
    const device = await ensureRun({ package: 'ext-core', item: 'chromium' }, {
      env: { BUCKYOS_EXTTOOL_DIR: root, BUCKYOS_THIS_DEVICE: JSON.stringify({ id: 'did:web:ood3.test.zone', name: 'ood3' }) },
      respond: () => ({ ok: true, request_ms: 5_000, nodes: ['ood3'] }),
      tick: async () => await writeRecord(root, { state: 'ready', request_ms: 5_000 }, true),
    })
    assertEquals(downloads(device.calls).map((call) => call.params), [{ id: 'ext-core', item: 'chromium', node: 'ood3' }])
    assertEquals([device.result?.root, device.result?.node], [root, 'ood3'])

    // No node known anywhere: every node that has the item is asked.
    await Deno.remove(join(root, 'online'), { recursive: true })
    const all = await ensureRun({ package: 'ext-core', item: 'chromium', root }, {
      respond: () => ({ ok: true, request_ms: 5_000, nodes: ['ood1', 'ood2'] }),
      tick: async () => await writeRecord(root, { state: 'ready', request_ms: 5_000 }, true),
    })
    assertEquals(downloads(all.calls).map((call) => call.params), [{ id: 'ext-core', item: 'chromium' }])
    assert(all.stderr[0].includes('on the nodes that have it'), all.stderr[0])
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('ext-tools ensure: what a record says (next, a directory that is gone)', async () => {
  const record = { state: 'ready', version: '131.0', sha256: 'AA', size_bytes: 10, downloaded_bytes: 10, updated_at_ms: 1, error: null }
  const attempt = { version: '131.0', sha256: 'aa', state: 'downloading', size_bytes: 10, downloaded_bytes: 4, updated_at_ms: 2, error: null }
  assertEquals(onlineRecordStatus({ ...record, next: attempt })?.state, 'downloading', 'fetching again is waited for')
  assertEquals(onlineRecordStatus({ ...record, next: attempt })?.downloaded_bytes, 4)
  assertEquals(onlineRecordStatus({ ...record, next: { ...attempt, state: 'failed', error: 'stalled' } }), { state: 'ready', size_bytes: 10, downloaded_bytes: 10, updated_at_ms: 1, error: 'stalled' })
  assertEquals(onlineRecordStatus({ ...record, next: { ...attempt, version: '132.0', state: 'failed', error: 'gone' } })?.state, 'failed')
  assertEquals(onlineRecordStatus({ ...record, state: 'bogus' }), undefined)

  const root = await toolsRoot()
  try {
    assertEquals(await readLocalOnlineRecord(root, 'chromium'), { kind: 'none' })
    assertEquals((await readLocalOnlineRecord(join(root, 'nope'), 'chromium')).kind, 'unreadable')
    assertEquals((await readLocalOnlineRecord(undefined, 'chromium')).kind, 'unreadable')
    await writeRecord(root, { state: 'ready', request_ms: 3 })
    const gone = await readLocalOnlineRecord(root, 'chromium')
    assertEquals(gone.kind === 'record' ? [gone.status.state, gone.request_ms] : gone, ['missing', 3], 'a ready record without its directory says nothing')
    await Deno.writeTextFile(join(root, 'online', 'chromium.json'), '{')
    assertEquals((await readLocalOnlineRecord(root, 'chromium')).kind, 'unreadable')
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('ext-tools ensure: the step rules, the report of several nodes, the progress line', () => {
  const at = (state: string, extra: Record<string, unknown> = {}) =>
    ({ state, size_bytes: 0, downloaded_bytes: 0, updated_at_ms: 0, ...extra }) as Parameters<typeof onlineItemStep>[1]
  const never = () => false
  const asked = { request_ms: 5_000, at: START }
  assertEquals(onlineItemStep('chromium', at('ready'), never, undefined, START), { step: 'ready' })
  assertEquals(onlineItemStep('chromium', at('downloading'), never, undefined, START), { step: 'wait' })
  assertEquals(onlineItemStep('chromium', at('failed'), never, undefined, START), { step: 'ask' })
  assertEquals(onlineItemStep('chromium', at('failed'), never, asked, START + 300_000), { step: 'wait' })
  assertEquals(onlineItemStep('chromium', at('missing'), () => true, asked, START), {
    step: 'failed',
    error: 'chromium is still missing after its download request was answered',
  })
  assertEquals(onlineItemStep('chromium', at('failed'), () => true, asked, START), { step: 'failed', error: 'downloading chromium failed' })

  const answer = statusAnswer({
    ood1: { state: 'ready', size_bytes: 100, downloaded_bytes: 100, updated_at_ms: 5 },
    ood2: { state: 'downloading', size_bytes: 100, downloaded_bytes: 30, updated_at_ms: 6 },
    ood3: undefined,
  })
  assertEquals(reportedOnlineStatus(answer, 'ext-core', 'chromium'), { state: 'downloading', size_bytes: 200, downloaded_bytes: 130, updated_at_ms: 6 })
  assertEquals(reportedOnlineStatus(answer, 'ext-core', 'chromium', ['ood1'])?.state, 'ready')
  assertEquals(reportedOnlineStatus(answer, 'ext-core', 'chromium', ['ood3']), undefined)
  assertEquals(reportedOnlineStatus(answer, 'ext-media', 'chromium'), undefined)

  assertEquals(onlineProgressLine('ext-core', 'chromium', 'this node', 67_340_000, MB182), 'ext-tools: downloading chromium (ext-core online item) on this node, 37% of 182 MB')
  assertEquals(onlineProgressLine('ext-fonts', 'noto', 'node ood2', 4_200_000, 0), 'ext-tools: downloading noto (ext-fonts online item) on node ood2, 4.2 MB so far')
})

Deno.test('ext-tools ensure: stdout stays empty unless --json; an error is one line on stderr', async () => {
  const root = await toolsRoot()
  try {
    await writeRecord(root, { state: 'ready' }, true)
    const run = async (args: string[], respond: () => unknown = () => ({ ok: true, request_ms: 5_000 })) => {
      const io = { stdoutText: '', stderrText: '' }
      const app = new BuckyOSToolApplication({
        environment: { HOME: join(root, 'home') },
        homeDir: join(root, 'home'),
        stdio: {
          stdout: (value: string) => Promise.resolve(void (io.stdoutText += value)),
          stderr: (value: string) => Promise.resolve(void (io.stderrText += value)),
          readStdin: () => Promise.resolve(''),
        },
        createAuthentication: (config) => new FakeAuthentication(config),
        runtime: { initialize: (config) => Promise.resolve({ zone: config.zone!, endpoint: config.endpoint!, defaultProtocol: config.defaultProtocol }) },
        createClients: () => ({ call: <T>() => Promise.resolve(respond() as T) }),
        extTools: { now: () => START, sleep: () => Promise.resolve(), env: () => undefined, nodeIdentityName: () => Promise.resolve('ood1') },
      })
      const code = await app.run(['--zone', 'test.example.com', '--endpoint', 'https://test.example.com', 'ext-tools', 'ensure', 'ext-core', 'chromium', '--root', root, ...args])
      return { code, ...io }
    }
    assertEquals(await run([]), { code: 0, stdoutText: '', stderrText: '' })
    const json = await run(['--json'])
    assertEquals(json.code, 0)
    const envelope = JSON.parse(json.stdoutText)
    assertEquals([envelope.ok, envelope.data.state, envelope.data.requested], [true, 'ready', false])

    await writeRecord(root, { state: 'failed', error: 'no space left on device', request_ms: 5_000 })
    const failed = await run([], () => ({ ok: true, request_ms: 5_000 }))
    assertEquals(failed, { code: 1, stdoutText: '', stderrText: 'ext-tools: downloading chromium failed: no space left on device\n' })
    const failedJson = await run(['--json'])
    assertEquals([failedJson.code, JSON.parse(failedJson.stdoutText).error.code], [1, 'EXT_TOOLS_ONLINE_FAILED'])
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('ext-tools ensure: usage', () => {
  const definition = registry().get('ext-tools', 'ensure')
  assertEquals(registry().syntax(definition), 'buckyos ext-tools ensure <package> <item> [--node <node>] [--root <root>] [--json]')
  assertEquals(definition.inputSchema.required, ['package', 'item'])
})

class FakeAuthentication implements SessionController {
  readonly config: ResolvedConfig
  readonly session: AuthenticatedSession
  constructor(config: ResolvedConfig) {
    this.config = config
    this.session = {
      token: 'fake-token',
      claims: { sub: 'jarvis', appid: 'jarvis', exp: 4_000_000_000 },
      renewable: false,
      principal: { id: 'jarvis', appId: 'jarvis', authentication: 'mock', tokenExpiresAt: '2096-10-02T07:06:40.000Z' },
    }
  }
  connect(): Promise<AuthenticatedSession> {
    return Promise.resolve(this.session)
  }
  ensureValid(): Promise<AuthenticatedSession> {
    return Promise.resolve(this.session)
  }
  reconnect(): Promise<AuthenticatedSession> {
    return Promise.resolve(this.session)
  }
  current(): AuthenticatedSession {
    return this.session
  }
  status(): Record<string, unknown> {
    return { authenticated: true }
  }
}
