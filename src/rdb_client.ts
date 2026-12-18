// The loader supplies a private kRPC endpoint. Only the node resolves the
// installed spec, owns connections, authorizes SQL and binds placeholders.
import { AsyncLocalStorage } from 'node:async_hooks'
import { Buffer } from 'node:buffer'
import { kRPCClient, RPCError, RPC_HTTP_ERROR_CODE, RPC_TRANSPORT_ERROR_CODE } from './krpc_client'
import { parseSessionTokenClaims, RuntimeType, type BuckyOSConfig } from './runtime'

export type RdbBackend = 'sqlite' | 'postgres'
export type RdbPartition = 'user_data' | 'cache'
export interface RdbOpenOptions {
  partition?: RdbPartition
  /** First creation only, when the installed spec has no schema for the selected backend. */
  create?: Partial<Record<RdbBackend, string>>
}
export type RdbValue = null | string | number | bigint | Uint8Array
export type RdbRow = Record<string, RdbValue>
export interface RdbExecuteResult { rowsAffected: number }
export interface RdbTransaction {
  query(sql: string, params?: readonly RdbValue[]): Promise<RdbRow[]>
  execute(sql: string, params?: readonly RdbValue[]): Promise<RdbExecuteResult>
}
export interface RdbDatabase extends RdbTransaction {
  readonly backend: RdbBackend
  readonly version: number
  readonly partition: RdbPartition
  transaction<T>(fn: (tx: RdbTransaction) => T | Promise<T>): Promise<T>
  close(): Promise<void>
}

export class RdbError extends Error {
  constructor(readonly code: string, readonly retryable = false) {
    super(`RDB: ${code}`)
    this.name = 'RdbError'
  }
}

type Call = (method: string, params: Record<string, unknown>) => Promise<unknown>
type Session = {
  getBuckyOSConfig(): BuckyOSConfig | null
  createSessionTokenProvider(): () => Promise<string | null>
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function acknowledged(value: unknown): boolean {
  return value === null || value === true || (record(value) && (value.ok === true || !Object.keys(value).length))
}

function validNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
    && (!Number.isInteger(value) || Number.isSafeInteger(value))
}

function encode(value: RdbValue) {
  if (value === null || typeof value === 'string' || validNumber(value)) return value
  if (typeof value === 'bigint' && BigInt.asIntN(64, value) === value) {
    return { type: 'i64', value: value.toString() }
  }
  if (value instanceof Uint8Array) return { type: 'bytes', value: Buffer.from(value).toString('base64') }
  throw new RdbError('invalid_parameter')
}

function decode(cell: unknown): RdbValue {
  if (cell === null || typeof cell === 'string' || validNumber(cell)) return cell
  if (record(cell) && typeof cell.value === 'string') {
    if (cell.type === 'i64' && /^-?(0|[1-9][0-9]{0,18})$/.test(cell.value)) {
      const n = BigInt(cell.value)
      if (BigInt.asIntN(64, n) === n) return n
    }
    if (cell.type === 'bytes') {
      const bytes = Buffer.from(cell.value, 'base64')
      if (bytes.toString('base64') === cell.value) return new Uint8Array(bytes)
    }
  }
  throw new RdbError('invalid_response')
}

function openParams(name: string, options: RdbOpenOptions) {
  if (typeof name !== 'string' || !name.trim() || name === '.' || name === '..' || /[/\\\0]/.test(name)) {
    throw new RdbError('invalid_instance_name')
  }
  if (!record(options) || Object.keys(options).some(k => k !== 'partition' && k !== 'create')) {
    throw new RdbError('invalid_options')
  }
  const { partition, create } = options
  if (partition !== undefined && partition !== 'user_data' && partition !== 'cache') {
    throw new RdbError('partition_not_allowed_for_app')
  }
  if (create !== undefined && (!record(create) || Object.entries(create).some(([backend, ddl]) =>
    (backend !== 'sqlite' && backend !== 'postgres') || typeof ddl !== 'string' || !ddl.trim()))) {
    throw new RdbError('invalid_options')
  }
  return { name, partition, create: create && { ...create } }
}

function endpoint(): string {
  try {
    const url = new URL(process.env.BUCKYOS_RDB_ENDPOINT ?? '')
    const host = url.hostname
    const local = host === 'localhost' || host === '[::1]' || host === 'host.docker.internal'
      || host === process.env.BUCKYOS_HOST_GATEWAY || /^127\.\d+\.\d+\.\d+$/.test(host)
    if (local && (url.protocol === 'http:' || url.protocol === 'https:')
      && !url.username && !url.password && !url.search && !url.hash) return url.href
  } catch {
    // Missing loader capability, denied environment access or malformed URL.
  }
  throw new RdbError('rdb_unavailable')
}

function createCall(sdk: Session): Call {
  const config = sdk.getBuckyOSConfig()
  if (config?.runtimeType !== RuntimeType.AppService || !config.appInstanceId) {
    throw new RdbError('app_service_required')
  }
  const tokenForRuntime = sdk.createSessionTokenProvider()
  const rpc = new kRPCClient(endpoint(), null, null, {
    fetcher: (url, init) => fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(30_000) }),
    sessionTokenProvider: async () => {
      // Keep authentication failures distinct from losing a response after dispatch.
      let token: string | null
      try {
        token = await tokenForRuntime()
      } catch {
        throw new RdbError('session_unavailable')
      }
      const claims = parseSessionTokenClaims(token)
      if (!token || claims?.iss !== 'verify-hub' || claims.principal_kind !== 'app'
        || claims.target_kind !== 'app' || claims.token_use !== 'session'
        || claims.app_instance_id !== config.appInstanceId || claims.app_owner_user_id !== config.ownerUserId
        || claims.appid !== config.appId || typeof claims.exp !== 'number' || claims.exp <= Date.now() / 1000) {
        throw new RdbError('session_unavailable')
      }
      return token
    },
  })
  return async (method, params) => {
    try {
      return await rpc.call('rdb.' + method, params)
    } catch (error) {
      if (error instanceof RdbError) throw error
      // Never forward driver diagnostics, URLs, bound values or credentials.
      if (error instanceof RPCError && error.code && /^[a-z][a-z0-9_]{0,63}$/.test(error.code)
        && error.code !== RPC_TRANSPORT_ERROR_CODE && error.code !== RPC_HTTP_ERROR_CODE) {
        if (error.code === 'method_not_found' || error.code === 'unknown_method') throw new RdbError('rdb_unavailable')
        const retryable = error.code !== 'outcome_unknown' && record(error.data) && error.data.retryable === true
        throw new RdbError(error.code, retryable)
      }
      if (method === 'commit' || (method === 'execute' && !params.txId)) throw new RdbError('outcome_unknown')
      throw new RdbError('rdb_unavailable', true)
    }
  }
}

type Schedule = <T>(work: () => Promise<T>) => Promise<T>

function statements(call: Call, schedule: Schedule, handle: string, txId?: string): RdbTransaction {
  function run<T>(method: string, sql: string, params: readonly RdbValue[], read: (result: unknown) => T) {
    // Snapshot mutable buffers before queuing. A validation error participates
    // in the same transaction failure tracking as an error from the driver.
    let args: unknown[]
    try {
      if (typeof sql !== 'string' || !sql.trim() || sql.includes('\0')) throw new RdbError('invalid_sql')
      if (!Array.isArray(params)) throw new RdbError('invalid_parameter')
      args = Array.from(params, encode)
    } catch (error) {
      return schedule<T>(async () => { throw error })
    }
    return schedule(async () => read(await call(method, { handle, txId, sql, params: args })))
  }
  return {
    query: (sql, params = []) => run('query', sql, params, result => {
      const rows = record(result) ? result.rows : result
      if (!Array.isArray(rows)) throw new RdbError('invalid_response')
      return rows.map(row => {
        if (!record(row)) throw new RdbError('invalid_response')
        return Object.fromEntries(Object.entries(row).map(([key, cell]) => [key, decode(cell)]))
      })
    }),
    execute: (sql, params = []) => run('execute', sql, params, result => {
      const n = record(result) ? result.rowsAffected : null
      if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) {
        throw new RdbError(txId ? 'invalid_response' : 'outcome_unknown')
      }
      return { rowsAffected: n }
    }),
  }
}

function database(call: Call, handle: string, metadata: Pick<RdbDatabase, 'backend' | 'version' | 'partition'>): RdbDatabase {
  let tail = Promise.resolve()
  let closing: Promise<void> | undefined
  let unusable = false
  // Independently issued requests wait their turn. Waiting on the outer
  // handle from inside its own callback would deadlock the queue.
  const context = new AsyncLocalStorage<{ active: boolean, failure?: unknown }>()

  function rejectReentry(tx: { failure?: unknown }) {
    const error = new RdbError('transaction_active')
    tx.failure ??= error
    return Promise.reject(error)
  }

  function schedule<T>(work: () => Promise<T>): Promise<T> {
    const tx = context.getStore()
    if (tx?.active) return rejectReentry(tx)
    if (closing) return Promise.reject(new RdbError('handle_closed'))
    const result = tail.then(() => {
      if (unusable) throw new RdbError('handle_closed')
      return work()
    })
    tail = result.then(() => {}, () => {})
    return result
  }

  async function transaction<T>(fn: (tx: RdbTransaction) => T | Promise<T>): Promise<T> {
    const begin = await call('begin', { handle }).catch(error => {
      // BEGIN may have succeeded even if its txId never reached us.
      if (error instanceof RdbError && error.code === 'rdb_unavailable') unusable = true
      throw error
    })
    const txId = record(begin) ? begin.txId : begin
    if (typeof txId !== 'string' || !txId) {
      unusable = true
      throw new RdbError('invalid_response')
    }
    const state: { active: boolean, failure?: unknown } = { active: true }
    let pending = Promise.resolve()
    const enqueue: Schedule = work => {
      if (!state.active) return Promise.reject(new RdbError('transaction_closed'))
      const result = pending.then(() => {
        if (state.failure) throw state.failure
        return work()
      })
      pending = result.then(() => {}, error => { state.failure ??= error })
      return result
    }

    let committing = false
    try {
      const tx = statements(call, enqueue, handle, txId)
      let value: T
      try {
        const result = context.run(state, () => fn(tx))
        // A synchronous callback must expire its tx before the next microtask.
        value = typeof (result as Promise<T> | null)?.then === 'function' ? await result : result as T
      } finally {
        state.active = false
        await pending
      }
      if (state.failure) throw state.failure
      committing = true
      const ack = await call('commit', { handle, txId })
      if (!acknowledged(ack)) throw new RdbError('outcome_unknown')
      return value
    } catch (error) {
      if (committing && error instanceof RdbError && error.code === 'outcome_unknown') {
        unusable = true
      } else {
        try {
          if (!acknowledged(await call('rollback', { handle, txId }))) unusable = true
        } catch {
          // Do not reuse a connection that may still be in a transaction.
          unusable = true
        }
      }
      throw error
    }
  }

  return {
    ...metadata,
    ...statements(call, schedule, handle),
    transaction: fn => schedule(() => transaction(fn)),
    close() {
      const tx = context.getStore()
      if (tx?.active) return rejectReentry(tx)
      return closing ??= tail.then(async () => {
        context.disable()
        if (!acknowledged(await call('close', { handle }))) throw new RdbError('invalid_response')
      })
    },
  }
}

export function createOpenRdb(sdk: Session) {
  return async function openRdb(name: string, options: RdbOpenOptions = {}): Promise<RdbDatabase> {
    const params = openParams(name, options)
    const call = createCall(sdk)
    const result = await call('open', params)
    if (!record(result) || typeof result.handle !== 'string' || !result.handle) throw new RdbError('invalid_response')
    const { handle, backend, version, partition } = result
    if (backend !== 'sqlite' || typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1
      || (partition !== 'user_data' && partition !== 'cache') || (params.partition && params.partition !== partition)) {
      await call('close', { handle }).catch(() => {})
      throw new RdbError(backend === 'sqlite' ? 'invalid_response' : 'unsupported_backend')
    }
    return database(call, handle, { backend, version, partition })
  }
}
