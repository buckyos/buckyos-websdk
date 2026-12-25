import { buckyos, openRdb, RdbError, RuntimeType, type RdbTransaction } from '../../src/node'
import { createSDKModule } from '../../src/sdk_core'
import { installTestAppServiceEnv, TEST_APP_ID, TEST_APP_INSTANCE_ID, TEST_APP_OWNER_USER_ID } from '../helpers/app_service_env'

// Avoid loading the ESM-only PIKG hashes in Jest's CommonJS runtime.
jest.mock('../../src/pikg', () => ({}))

const endpoint = 'http://host.docker.internal:3456/private/rdb'
const identity = { appid: TEST_APP_ID, sub: TEST_APP_OWNER_USER_ID }
const app = {
  ...identity, iss: 'verify-hub', principal_kind: 'app', target_kind: 'app', token_use: 'session',
  app_instance_id: TEST_APP_INSTANCE_ID, app_owner_user_id: TEST_APP_OWNER_USER_ID,
  exp: Math.floor(Date.now() / 1000) + 1800,
}
const jwt = (claims: object) => `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`
const config = {
  appId: TEST_APP_ID, runtimeType: RuntimeType.AppService, autoRenew: false,
  zoneHost: 'example.com', defaultProtocol: 'https://',
}
const opened = { handle: 'opaque', backend: 'sqlite', partition: 'user_data', version: 1 }
const defaults: Record<string, unknown> = {
  'rdb.open': opened, 'rdb.query': { rows: [] }, 'rdb.execute': { rowsAffected: 1 }, 'rdb.begin': { txId: 'tx' },
}
interface RequestLog {
  url: string
  method: string
  params: Record<string, unknown>
  sys: [number, string?]
  redirect?: string
}
const calls: RequestLog[] = []
const methods = () => calls.map(c => c.method)
const json = (body: unknown) => new Response(JSON.stringify(body))
const fail = (code: string, retryable = false) => json({
  error: 'sensitive-token /host/path value', code, data: { retryable, detail: 'secret' },
})
const reply = (result: unknown) => json({ result })
let respond: (call: RequestLog) => Response | Promise<Response> | undefined
const originalFetch = global.fetch
const originalEnv = { ...process.env }

beforeEach(async () => {
  calls.length = 0
  respond = () => undefined
  global.fetch = async (url, init) => {
    const call = { ...JSON.parse(String(init!.body)), url: String(url), redirect: init!.redirect }
    calls.push(call)
    return respond(call) ?? reply(defaults[call.method] ?? null)
  }
  installTestAppServiceEnv()
  process.env.BUCKYOS_RDB_ENDPOINT = endpoint
  await buckyos.initBuckyOS('', { ...config, sessionToken: jwt(app) })
  await buckyos.login()
})

afterEach(() => {
  process.env = { ...originalEnv }
  global.fetch = originalFetch
})

it('exchanges the loader assertion once and renews the same session for concurrent handles', async () => {
  const now = Date.now()
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now)
  try {
    const assertion = jwt({ ...identity, iss: 'ood1', jti: 'once', exp: app.exp })
    const refreshed = jwt({ ...app, exp: app.exp + 1800 })
    process.env.BUCKYOS_APP_TOKEN = assertion
    await buckyos.initBuckyOS('', config)
    respond = ({ method }) => {
      if (method === 'login_by_jwt') return reply({ session_token: jwt(app), refresh_token: 'refresh' })
      if (method === 'refresh_token') return reply({ session_token: refreshed, refresh_token: 'rotated' })
    }
    await Promise.all([buckyos.login(), buckyos.login()])
    const [a, b] = await Promise.all([openRdb('games'), buckyos.openRdb('games')])
    expect(methods()).toEqual(['login_by_jwt', 'rdb.open', 'rdb.open'])
    expect(calls[0].params).toEqual({ type: 'jwt', jwt: assertion, target: { kind: 'app', app_instance_id: TEST_APP_INSTANCE_ID } })
    expect(calls[0].sys).toHaveLength(1)
    expect(calls[1].sys[1]).toBe(jwt(app))

    // A second SDK becomes active. An existing handle still uses its own runtime.
    await createSDKModule('node').initBuckyOS('', { ...config, sessionToken: jwt({ ...app, principal_kind: 'user' }) })
    clock.mockReturnValue(app.exp * 1000)
    await Promise.all([a.query('SELECT 1'), b.close()])
    expect(methods().slice(3)).toEqual(['refresh_token', 'rdb.query', 'rdb.close'])
    expect(calls[3].params).toEqual({ refresh_token: 'refresh' })
    expect(calls.slice(4).map(c => c.sys[1])).toEqual([refreshed, refreshed])
    await buckyos.initBuckyOS('', { ...config, sessionToken: jwt(app) })
    await expect(a.query('SELECT 1')).rejects.toMatchObject({ code: 'session_unavailable' })
    expect(calls).toHaveLength(6)
  } finally {
    clock.mockRestore()
  }
})

it('refuses another owner before exchanging the assertion', async () => {
  process.env.BUCKYOS_APP_TOKEN = jwt({ ...identity, iss: 'ood1', sub: 'bob', jti: 'once', exp: app.exp })
  await expect(buckyos.initBuckyOS('', config)).rejects.toThrow('does not match')
  expect(calls).toEqual([])
})

it('requires an AppService session, a matching principal and a local loader endpoint', async () => {
  delete process.env.BUCKYOS_RDB_ENDPOINT
  await expect(openRdb('games')).rejects.toMatchObject({ code: 'rdb_unavailable' })
  for (const url of ['file:///tmp/games', 'http://user:pass@localhost/', 'https://zone.example/kapi/rdb']) {
    process.env.BUCKYOS_RDB_ENDPOINT = url
    await expect(openRdb('games')).rejects.toMatchObject({ code: 'rdb_unavailable' })
  }
  process.env.BUCKYOS_RDB_ENDPOINT = endpoint
  for (const overrides of [{ principal_kind: 'user' }, { token_use: 'refresh' }, { target_kind: 'system' }]) {
    await buckyos.initBuckyOS('', { ...config, sessionToken: jwt({ ...app, ...overrides }) })
    await expect(openRdb('games')).rejects.toMatchObject({ code: 'session_unavailable' })
  }
  await buckyos.initBuckyOS('', { ...config, runtimeType: RuntimeType.AppClient, sessionToken: jwt(app) })
  await expect(openRdb('games')).rejects.toMatchObject({ code: 'app_service_required' })
  expect(calls).toEqual([])
})

it('sends only named instance options, hides node state and fails closed on logout', async () => {
  const create = { sqlite: 'CREATE TABLE t(n INT)', postgres: 'CREATE TABLE t(n BIGINT)' }
  for (const name of ['', '..', 'a/b', 'a\\b', 'a\0b']) await expect(openRdb(name)).rejects.toBeInstanceOf(RdbError)
  // @ts-expect-error the node owns the backend
  await expect(openRdb('games', { backend: 'sqlite' })).rejects.toMatchObject({ code: 'invalid_options' })
  // @ts-expect-error service partitions are unavailable to Apps
  await expect(openRdb('games', { partition: 'storage' })).rejects.toMatchObject({ code: 'partition_not_allowed_for_app' })
  respond = () => reply({ ...opened, connection: '/private', secret: 'password' })
  const db = await openRdb('games', { create, partition: 'user_data' })
  expect(calls).toHaveLength(1)
  expect(calls[0]).toMatchObject({ url: endpoint, redirect: 'error', params: { name: 'games', create, partition: 'user_data' } })
  expect(JSON.parse(JSON.stringify(db))).toEqual({ backend: 'sqlite', version: 1, partition: 'user_data' })
  buckyos.logout(false)
  await expect(db.query('SELECT 1')).rejects.toMatchObject({ code: 'session_unavailable' })
  expect(calls).toHaveLength(1)
})

it('preserves machine codes and retryability without exposing node diagnostics', async () => {
  for (const code of ['partition_ambiguous', 'schema_mismatch', 'schema_required', 'unsupported_backend', 'busy']) {
    respond = () => fail(code, code === 'busy')
    const error = await openRdb('games').catch(e => e)
    expect(error).toBeInstanceOf(RdbError)
    expect(error).toMatchObject({ code, retryable: code === 'busy' })
    expect(String(error) + JSON.stringify(error)).not.toMatch(/sensitive|host|secret|value/)
  }
  respond = () => fail('method_not_found')
  await expect(openRdb('games')).rejects.toMatchObject({ code: 'rdb_unavailable' })
  respond = ({ method }) => method === 'rdb.open' ? reply({ ...opened, backend: 'postgres' }) : undefined
  await expect(openRdb('games')).rejects.toMatchObject({ code: 'unsupported_backend' })
  expect(methods().slice(-2)).toEqual(['rdb.open', 'rdb.close'])
})

it('rejects invalid values, malformed wire types and unsafe counts without coercion', async () => {
  const db = await openRdb('games')
  for (const value of [NaN, Infinity, 2 ** 53, -(2 ** 53), 2n ** 63n, -(2n ** 63n) - 1n, true, undefined, {}]) {
    await expect(db.query('SELECT $1', [value as number])).rejects.toMatchObject({ code: 'invalid_parameter' })
  }
  expect(methods()).toEqual(['rdb.open'])
  for (const value of [2 ** 53, { type: 'i64', value: '9223372036854775808' }, { type: 'bytes', value: '~' }, false]) {
    respond = () => reply([{ n: value }])
    await expect(db.query('SELECT 1')).rejects.toMatchObject({ code: 'invalid_response' })
  }
  respond = () => reply({ rowsAffected: -1 })
  await expect(db.execute('DELETE FROM t')).rejects.toMatchObject({ code: 'outcome_unknown', retryable: false })
})

it('serializes transactions and statements, drains pending work and closes exactly once', async () => {
  const db = await openRdb('games')
  let expired!: RdbTransaction
  let inFlight = 0
  let peak = 0
  respond = async ({ method }) => {
    peak = Math.max(peak, ++inFlight)
    await new Promise(resolve => setImmediate(resolve))
    inFlight--
    return reply(defaults[method] ?? null)
  }
  const first = db.transaction(tx => {
    expired = tx
    const bytes = new Uint8Array([1])
    void tx.execute('INSERT INTO t VALUES ($1)', [bytes])
    bytes[0] = 2
    void tx.query('SELECT 1')
    return 42
  })
  const second = db.transaction(tx => tx.query('SELECT 2'))
  const closing = db.close()
  await expect(db.query('SELECT 3')).rejects.toMatchObject({ code: 'handle_closed' })
  expect(await Promise.all([first, second, closing, db.close()])).toEqual([42, [], undefined, undefined])
  await expect(expired.query('SELECT 4')).rejects.toMatchObject({ code: 'transaction_closed' })
  expect(peak).toBe(1)
  expect(calls[2].params).toEqual({ sql: 'INSERT INTO t VALUES ($1)', params: [{ type: 'bytes', value: 'AQ==' }], txId: 'tx', handle: 'opaque' })
  expect(methods()).toEqual([
    'rdb.open', 'rdb.begin', 'rdb.execute', 'rdb.query', 'rdb.commit',
    'rdb.begin', 'rdb.query', 'rdb.commit', 'rdb.close',
  ])
})

it('rejects reentrancy without deadlocking and rolls back even when a failure is caught or unawaited', async () => {
  const db = await openRdb('games')
  for (const action of [() => db.transaction(() => 1), () => db.close(), () => db.query('SELECT 1')]) {
    await expect(db.transaction(async () => {
      await expect(action()).rejects.toMatchObject({ code: 'transaction_active' })
    })).rejects.toMatchObject({ code: 'transaction_active' })
  }
  await expect(db.transaction(tx => { void tx.execute('UPDATE t SET n = $1', [NaN]) }))
    .rejects.toMatchObject({ code: 'invalid_parameter' })
  await expect(db.transaction(() => { throw new RdbError('outcome_unknown') })).rejects.toBeInstanceOf(RdbError)
  expect(methods().filter(method => method === 'rdb.rollback')).toHaveLength(5)
  expect(methods()).not.toContain('rdb.commit')
})

it('never replays an uncertain commit or reuses the handle', async () => {
  const db = await openRdb('games')
  respond = ({ method }) => method === 'rdb.commit' ? json({ sys: [-1], result: null }) : undefined
  const callback = jest.fn((tx: RdbTransaction) => tx.execute('UPDATE t SET n = 1'))
  await expect(db.transaction(callback)).rejects.toMatchObject({ code: 'outcome_unknown', retryable: false })
  await expect(db.query('SELECT 1')).rejects.toMatchObject({ code: 'handle_closed' })
  await db.close()
  expect(callback).toHaveBeenCalledTimes(1)
  expect(methods()).toEqual(['rdb.open', 'rdb.begin', 'rdb.execute', 'rdb.commit', 'rdb.close'])
})

it('expires a synchronous transaction before a detached microtask can use it', async () => {
  const db = await openRdb('games')
  let detached!: Promise<unknown>
  await db.transaction(tx => {
    detached = Promise.resolve().then(() => tx.query('SELECT 1')).catch(error => error)
  })
  await expect(detached).resolves.toMatchObject({ code: 'transaction_closed' })
  expect(methods()).toEqual(['rdb.open', 'rdb.begin', 'rdb.commit'])
})

it('preserves the first error and retires the handle if rollback fails', async () => {
  const db = await openRdb('games')
  respond = ({ method }) => method === 'rdb.rollback' ? fail('invalid_handle') : undefined
  await expect(db.transaction(() => { throw new Error('cancelled') })).rejects.toThrow('cancelled')
  await expect(db.query('SELECT 1')).rejects.toMatchObject({ code: 'handle_closed' })
  await db.close()
  expect(methods()).toEqual(['rdb.open', 'rdb.begin', 'rdb.rollback', 'rdb.close'])
})

function migration() {
  const ref = (copyId: string, version: number) => ({ name: 'library', partition: 'user_data', version, copyId })
  return {
    taskId: 'prepare-v3', mode: 'progressive', phase: 'preparing', reason: 'resume',
    targets: [ref('target', 3)], sources: [ref('older', 1), ref('old', 2)], reused: [] as string[],
  }
}

it('opens only copies in the context, reconciles lost replies and releases sources individually', async () => {
  const status = migration()
  respond = ({ method, params }) => {
    if (method === 'upgrade.status') return reply(status)
    if (method === 'rdb.open') {
      const copy = [...status.sources, ...status.targets].find(c => c.copyId === params.copyId)!
      return reply({ ...opened, ...copy, handle: params.copyId })
    }
    if (method === 'upgrade.ready') {
      status.phase = 'serving'
      return Promise.reject(new Error('lost'))
    }
    if (method === 'upgrade.release') {
      status.sources = status.sources.slice(1)
      return Promise.reject(new Error('lost'))
    }
    if (method === 'upgrade.progress') return reply({ ...status, progress: params.progress })
  }
  const ctx = await buckyos.prepareRdbUpgrade(async ctx => {
    await expect(ctx.openSources('missing')).rejects.toMatchObject({ code: 'instance_not_declared' })
    const sources = await ctx.openSources('library')
    const target = await ctx.openTarget('library')
    expect(sources.map(s => [s.version, s.readOnly])).toEqual([[1, true], [2, true]])
    expect([target.version, target.readOnly]).toEqual([3, false])
    expect(calls.filter(c => c.method === 'rdb.open').map(c => c.params)).toEqual(
      ['older', 'old', 'target'].map(copyId => ({ copyId, taskId: status.taskId, name: 'library', partition: 'user_data' })),
    )
    await ctx.reportReady()
    await Promise.all([...sources, target].map(db => db.close()))
  })
  expect(ctx.status.phase).toBe('serving')
  expect(methods().filter(m => m === 'upgrade.ready')).toHaveLength(1)
  await ctx.reportProgress({ cursor: 23 })
  expect(ctx.status.progress).toEqual({ cursor: 23 })
  await ctx.releaseSources(['older'])
  expect(ctx.status.sources.map(s => s.copyId)).toEqual(['old'])
  expect(calls.find(c => c.method === 'upgrade.release')?.params).toEqual({ taskId: status.taskId, copyIds: ['older'] })
})

it('denies malformed or stale grants and never acknowledges a failed preparation', async () => {
  await expect(buckyos.rdbUpgradeStatus()).resolves.toBeNull()
  await expect(buckyos.prepareRdbUpgrade(async () => {})).rejects.toMatchObject({ code: 'upgrade_not_declared' })
  const status = migration()
  respond = () => reply({ ...status, sources: status.targets })
  await expect(buckyos.rdbUpgradeStatus()).rejects.toMatchObject({ code: 'invalid_response' })
  respond = ({ method }) => reply(method === 'upgrade.ready' ? { ...status, taskId: 'other' } : status)
  await expect(buckyos.prepareRdbUpgrade(async () => {})).rejects.toMatchObject({ code: 'stale_upgrade_task' })
  calls.length = 0
  await expect(buckyos.prepareRdbUpgrade(async () => { throw Error('secret') })).rejects.toThrow('secret')
  expect(methods()).toEqual(['upgrade.status', 'upgrade.fail'])
  expect(calls[1].params).toEqual({ taskId: status.taskId, error: 'prepare_failed' })
  await expect(buckyos.prepareRdbUpgrade(async ctx => { await ctx.fail('invalid_album') })).rejects.toMatchObject({ code: 'not_ready' })
  expect(methods()).not.toContain('upgrade.ready')
})

it('does not repeat activation on restart, drains once and stops polling', async () => {
  jest.useFakeTimers()
  try {
    const status = { ...migration(), phase: 'serving' }
    respond = () => reply(status)
    const drain = jest.fn(async () => {})
    const ctx = await buckyos.prepareRdbUpgrade(async () => {}, drain)
    status.phase = 'draining'
    await jest.advanceTimersByTimeAsync(3000)
    expect(drain).toHaveBeenCalledTimes(1)
    expect(methods()).toEqual(['upgrade.status', 'upgrade.status', 'upgrade.drained'])
    ctx.stopWatching()
  } finally {
    jest.useRealTimers()
  }
})

it.each(['sources_still_required', 'required_copy_missing', 'schema_mismatch', 'transaction_active'])(
  'reports a definitive activation refusal %s against the preparing task',
  async code => {
    const status = migration()
    respond = ({ method }) => method === 'upgrade.ready' ? fail(code) : reply(status)
    await expect(buckyos.prepareRdbUpgrade(async () => {})).rejects.toMatchObject({ code })
    expect(methods()).toEqual(['upgrade.status', 'upgrade.ready', 'upgrade.fail'])
    expect(calls[2].params).toEqual({ taskId: status.taskId, error: code })
  },
)

it.each([true, false])('does not revoke an unconfirmed activation (explicit=%s)', async explicit => {
  respond = ({ method }) => method === 'upgrade.ready' ? Promise.reject(new Error('timeout')) : reply(migration())
  await expect(buckyos.prepareRdbUpgrade(async ctx => {
    if (explicit) await ctx.reportReady()
  })).rejects.toMatchObject({ code: 'rdb_unavailable' })
  expect(methods()).toEqual(['upgrade.status', 'upgrade.ready', 'upgrade.status'])
})
