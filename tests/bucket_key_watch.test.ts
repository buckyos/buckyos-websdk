import { ReadableStream } from 'node:stream/web'
import { kRPCClient } from '../src/krpc_client'
import { BucketClient, BucketError } from '../src/bucket_client'

const SAVES = 'user/game/alice/saves'

function stream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start(c) { controller = c as unknown as ReadableStreamDefaultController<Uint8Array> } })
  const send = (...frames: unknown[]) => controller.enqueue(new TextEncoder().encode(frames.map(f => `${JSON.stringify(f)}\n`).join('')))
  return { response: { ok: true, status: 200, body }, send, end: (...frames: unknown[]) => { send(...frames); controller.close() }, fail: () => controller.error(new Error('reset')) }
}

const changed = (key: string) => ({ type: 'key_changed', bucket_id: SAVES, key, change: 'written' })

/** A client whose KEvent answers `responses` in turn, then hangs. */
function setup(responses: unknown[], keyEvents = true) {
  const rpc = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => (keyEvents
    ? { result: { strict_commit: true, strict_commit_enforced: false, key_events: true }, sys: [1] }
    : { error: 'unknown method', code: 'invalid_argument', sys: [1] }) })
  const fetcher = jest.fn((_url: string, _init: RequestInit) => {
    const next = responses.shift()
    return next ? Promise.resolve(next) : new Promise<never>(() => undefined)
  })
  let token = 0
  const client = new BucketClient(new kRPCClient('/kapi/nfs-server/', null, 1, { fetcher: rpc }), {
    dataPlaneBase: 'https://zone.example',
    sessionTokenProvider: async () => `token${++token}`,
    fetcher: fetcher as unknown as typeof fetch,
  })
  return { client, fetcher }
}

const settle = async () => { for (let i = 0; i < 50; i++) await Promise.resolve() }
const advance = async (ms: number) => { jest.advanceTimersByTime(ms); await settle() }

describe('BucketClient.watchKeys', () => {
  beforeEach(() => { jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] }) })
  afterEach(() => { jest.useRealTimers() })

  it('follows exact keys and merges reminders that arrive during a check', async () => {
    const s = stream()
    const { client, fetcher } = setup([s.response])
    const checks: string[][] = []
    let finish: () => void = () => undefined
    const watch = client.watchKeys(SAVES, ['a', 'b', 'a'], keys => { checks.push(keys); return new Promise<void>(r => { finish = r }) })
    await settle()
    const [url, init] = fetcher.mock.calls[0]
    expect(url).toBe('https://zone.example/kapi/kevent/bucket_keys')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer token1')
    expect(JSON.parse(init.body as string).keys).toEqual([{ bucket_id: SAVES, key: 'a' }, { bucket_id: SAVES, key: 'b' }])
    expect(checks).toEqual([])
    s.send({ type: 'ack' })
    await settle()
    expect(checks).toEqual([['a', 'b']])
    s.send(changed('b'), changed('b'), changed('b'))
    await settle()
    expect(checks).toHaveLength(1)
    finish()
    await settle()
    expect(checks).toEqual([['a', 'b'], ['b']])
    finish()
    watch.close()
    s.send(changed('a'))
    await advance(200_000)
    expect(checks).toHaveLength(2)
    expect((init.signal as AbortSignal).aborted).toBe(true)
  })

  it('polls, and never names a key, on a Zone without key events', async () => {
    const { client, fetcher } = setup([], false)
    const checks: string[][] = []
    const watch = client.watchKeys(SAVES, ['a'], keys => { checks.push(keys) }, { pollIntervalMs: 30_000 })
    await settle()
    expect(checks).toEqual([['a']])
    await advance(30_000)
    expect(checks).toHaveLength(2)
    expect(fetcher).not.toHaveBeenCalled()
    watch.close()
  })

  it('renews an expired session at once, waits for the next poll when refused, backs off on failures', async () => {
    const first = stream()
    const { client, fetcher } = setup([first.response, { ok: false, status: 403, body: null }, { ok: false, status: 503, body: null }, { ok: false, status: 503, body: null }])
    const watch = client.watchKeys(SAVES, ['a'], () => undefined, { pollIntervalMs: 20_000 })
    await settle()
    first.end({ type: 'ack' }, { type: 'end', reason: 'session_expired' })
    await settle()
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect((fetcher.mock.calls[1][1].headers as Record<string, string>).Authorization).toBe('Bearer token2')
    await advance(19_000)
    expect(fetcher).toHaveBeenCalledTimes(2)
    await advance(1_000)
    expect(fetcher).toHaveBeenCalledTimes(3)
    await advance(1_000)
    expect(fetcher).toHaveBeenCalledTimes(4)
    await advance(1_000)
    expect(fetcher).toHaveBeenCalledTimes(4)
    await advance(1_000)
    expect(fetcher).toHaveBeenCalledTimes(5)
    watch.close()
  })

  it('keeps polling after a check failed', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { client } = setup([])
    const onCheck = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined)
    const watch = client.watchKeys(SAVES, ['a'], onCheck, { pollIntervalMs: 1_000 })
    await advance(1_000)
    await advance(1_000)
    expect(onCheck).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenCalledTimes(1)
    watch.close()
    warn.mockRestore()
  })

  it('takes 1 to 100 keys', () => {
    const { client } = setup([])
    expect(() => client.watchKeys(SAVES, [], () => undefined)).toThrow(BucketError)
    expect(() => client.watchKeys(SAVES, Array.from({ length: 101 }, (_, i) => `k${i}`), () => undefined)).toThrow(BucketError)
  })
})
