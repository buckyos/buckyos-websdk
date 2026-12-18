import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { buckyos, RuntimeType } from '../../src/node'
import {
  installTestAppServiceEnv, TEST_APP_ID, TEST_APP_INSTANCE_ID, TEST_APP_OWNER_USER_ID,
} from '../helpers/app_service_env'

// PIKG imports ESM-only hashes that Jest 29 cannot load in CommonJS mode.
jest.mock('../../src/pikg', () => ({}))

const endpoint = 'http://127.0.0.1:3150/kapi/rdb'
const claims = {
  iss: 'verify-hub', principal_kind: 'app', target_kind: 'app', token_use: 'session',
  exp: Math.floor(Date.now() / 1000) + 3600,
  appid: TEST_APP_ID, app_instance_id: TEST_APP_INSTANCE_ID, app_owner_user_id: TEST_APP_OWNER_USER_ID,
}
const session = `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`
const create = {
  sqlite: `CREATE TABLE claims (
    game_id TEXT NOT NULL, revision BIGINT NOT NULL, request_id TEXT UNIQUE NOT NULL,
    PRIMARY KEY(game_id, revision))`,
}

type WireValue = string | number | null | { type: 'i64' | 'bytes', value: string }

function bind(value: WireValue) {
  if (value === null || typeof value !== 'object') return value
  return value.type === 'i64' ? BigInt(value.value) : Buffer.from(value.value, 'base64')
}

function encode(_key: string, value: unknown) {
  if (typeof value === 'bigint') return { type: 'i64', value: String(value) }
  if (ArrayBuffer.isView(value)) return { type: 'bytes', value: Buffer.from(value as Uint8Array).toString('base64') }
  return value
}

// Test-only kRPC peer. Each handle owns a real SQLite connection. Only fetch
// is mocked, so the SDK still has to serialize each request and parse each reply.
function sqlitePeer(file: string) {
  const handles = new Map<string, { db: DatabaseSync, txId?: string }>()
  let seq = 0
  let dropCommit = false

  const fetch: typeof global.fetch = async (url, init) => {
    const { method, params, sys } = JSON.parse(init!.body as string)
    expect(String(url)).toBe(endpoint)
    expect(sys[1]).toBe(session)
    const reply = (result: unknown) => new Response(JSON.stringify({ sys: [sys[0]], result }, encode))

    if (method === 'rdb.open') {
      expect(params.name).toBe('games')
      const db = new DatabaseSync(file)
      const handle = `db-${++seq}`
      handles.set(handle, { db })
      db.exec('BEGIN IMMEDIATE')
      if (!db.prepare('SELECT 1 FROM pragma_user_version WHERE user_version = 1').get()) {
        db.exec(params.create.sqlite)
        db.exec('PRAGMA user_version = 1')
      }
      db.exec('COMMIT')
      return reply({ handle, backend: 'sqlite', version: 1, partition: 'user_data' })
    }

    const connection = handles.get(params.handle)!
    const { db } = connection
    expect(params.txId).toBe(connection.txId)
    switch (method) {
      case 'rdb.begin':
        // Yield on SQLITE_BUSY to let the other connection finish on this event loop.
        for (let i = 0; ; i++) {
          try {
            db.exec('BEGIN IMMEDIATE')
            break
          } catch (e) {
            if ((e as { errcode: number }).errcode !== 5 || i >= 20) throw e
            await new Promise(resolve => setImmediate(resolve))
          }
        }
        connection.txId = `tx-${++seq}`
        return reply({ txId: connection.txId })
      case 'rdb.commit':
      case 'rdb.rollback':
        db.exec(method === 'rdb.commit' ? 'COMMIT' : 'ROLLBACK')
        connection.txId = undefined
        if (method === 'rdb.commit' && dropCommit) throw new Error('response lost')
        return reply(null)
      case 'rdb.execute':
      case 'rdb.query': {
        const stmt = db.prepare(params.sql)
        const bindings = Object.fromEntries(params.params.map((value: WireValue, i: number) => [
          `$${i + 1}`, bind(value),
        ]))
        stmt.setReadBigInts(true)
        if (method === 'rdb.query') return reply({ rows: stmt.all(bindings) })
        try {
          return reply({ rowsAffected: Number(stmt.run(bindings).changes) })
        } catch {
          return new Response(JSON.stringify({ sys: [sys[0]], error: 'write rejected', code: 'statement_failed' }))
        }
      }
      case 'rdb.close':
        db.close()
        handles.delete(params.handle)
        return reply(null)
      default:
        throw new Error(`unexpected method ${method}`)
    }
  }
  return { fetch, handles, loseCommitResponse() { dropCommit = true } }
}

describe('AppService RDB with SQLite behind kRPC', () => {
  const originalEnv = { ...process.env }
  const originalFetch = global.fetch
  let root: string
  let peer: ReturnType<typeof sqlitePeer>

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'websdk-rdb-'))
    peer = sqlitePeer(join(root, 'games.db'))
    global.fetch = peer.fetch
    installTestAppServiceEnv()
    process.env.BUCKYOS_APP_TOKEN = session
    process.env.BUCKYOS_RDB_ENDPOINT = endpoint
    await buckyos.initBuckyOS(TEST_APP_ID, {
      appId: TEST_APP_ID, runtimeType: RuntimeType.AppService, zoneHost: 'example.com',
      defaultProtocol: 'https://', autoRenew: false,
    })
    await buckyos.login()
  })

  afterEach(() => {
    global.fetch = originalFetch
    process.env = { ...originalEnv }
    for (const { db } of peer.handles.values()) db.close()
    rmSync(root, { recursive: true })
  })

  it('claims a revision once across two handles and reads the same id after reopening', async () => {
    const open = () => buckyos.openRdb('games', { partition: 'user_data', create })
    const [first, second] = await Promise.all([open(), open()])
    const revision = 9223372036854775807n
    const claim = (db: typeof first, id: string) => db.transaction(async tx => {
      const { rowsAffected } = await tx.execute(
        'INSERT INTO claims VALUES ($1,$2,$3) ON CONFLICT (game_id,revision) DO NOTHING',
        ['game', revision, id],
      )
      const [row] = await tx.query('SELECT request_id FROM claims WHERE revision=$2 AND game_id=$1', ['game', revision])
      return { acquired: rowsAffected === 1, id: row.request_id }
    })
    const results = await Promise.all([claim(first, 'a'), claim(second, 'b')])
    expect(results.filter(r => r.acquired)).toHaveLength(1)
    const winner = results[0].acquired ? 'a' : 'b'
    expect(results.map(r => r.id)).toEqual([winner, winner])
    await Promise.all([first.close(), first.close(), second.close()])
    expect(peer.handles.size).toBe(0)

    const reopened = await buckyos.openRdb('games')
    expect(await reopened.query('SELECT revision, request_id FROM claims')).toEqual([
      { revision, request_id: winner },
    ])
    await reopened.close()
  })

  it('rolls back prior writes even if the callback catches a unique constraint failure', async () => {
    const db = await buckyos.openRdb('games', { create })
    const sql = 'INSERT INTO claims VALUES ($1,$2,$3)'
    await expect(db.transaction(async tx => {
      await tx.execute(sql, ['game', 1n, 'shared'])
      await expect(tx.execute(sql, ['game', 2n, 'shared'])).rejects.toMatchObject({ code: 'statement_failed' })
    })).rejects.toMatchObject({ code: 'statement_failed' })
    expect(await db.query('SELECT * FROM claims')).toEqual([])
    await db.close()
  })

  it('binds repeated and reordered parameters without modifying literals or comments', async () => {
    const db = await buckyos.openRdb('games', { create })
    const bytes = new Uint8Array([0, 1, 255])
    const text = "a'; -- $2"
    const rows = await db.query(
      "SELECT $2 AS b, $1 AS a, $2 AS c, '$6;' AS d, $3 AS e, $4 AS f, $5 AS g /* $7 */",
      [text, bytes, null, -9223372036854775808n, 0.25],
    )
    expect(rows).toEqual([{ a: text, b: bytes, c: bytes, d: '$6;', e: null, f: -9223372036854775808n, g: 0.25 }])
    await db.close()
  })

  it('rolls back a callback failure and lets the caller reconcile a lost commit reply', async () => {
    const db = await buckyos.openRdb('games', { create })
    const sql = 'INSERT INTO claims VALUES ($1,$2,$3)'
    await expect(db.transaction(async tx => {
      await tx.execute(sql, ['game', 1n, 'aborted'])
      throw new Error('abort')
    })).rejects.toThrow('abort')
    expect(await db.query('SELECT * FROM claims')).toEqual([])

    peer.loseCommitResponse()
    await expect(db.transaction(tx => tx.execute(sql, ['game', 1n, 'committed'])))
      .rejects.toMatchObject({ code: 'outcome_unknown', retryable: false })
    const check = await buckyos.openRdb('games')
    expect(await check.query('SELECT request_id FROM claims WHERE game_id=$1 AND revision=$2', ['game', 1n]))
      .toEqual([{ request_id: 'committed' }])
    await check.close()
    await db.close()
  })
})
