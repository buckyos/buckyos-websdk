import { ShareError, type ShareMessage, type ShareRequest } from '../src/content'
import { AppFrameClient, AppFrameHost, type AppFrameHostCallbacks, type AppFrameTransport, type FrameInit, type ShareResult } from '../src/app-frame'

const globals = globalThis as { window?: unknown; fetch?: unknown }
const original = { window: globals.window, fetch: globals.fetch }
afterEach(() => { globals.window = original.window; globals.fetch = original.fetch })
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const FILE = `/.buckyos/share/${'k'.repeat(32)}/0`
const share = (id = 'share-0001', items: ShareMessage['items'] = [{ kind: 'text', text: 'hello' }]): ShareMessage => ({ requestId: id, handlerId: 'share-message', items, origin: { app: 'Maps' } })

/** A page in the client: messages cross as JSON, over the bridge on one side and a transport on the other. */
function connect(options: { host?: AppFrameHostCallbacks; init?: Partial<FrameInit>; client?: Partial<ConstructorParameters<typeof AppFrameClient>[0]> } = {}) {
  const toApp = new Set<(payload: unknown) => void>(), toHost = new Set<(payload: unknown) => void>()
  const copy = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown
  const sent: Array<{ type: string; payload: Record<string, unknown> }> = []
  const transport: AppFrameTransport = {
    post: message => { const value = copy(message) as typeof sent[number]; sent.push(value); queueMicrotask(() => toApp.forEach(cb => cb(value))) },
    onMessage: cb => { toHost.add(cb); return () => { toHost.delete(cb) } },
  }
  const win: Record<string, unknown> = {
    location: { origin: 'https://zone.example', hash: '', protocol: 'https:' }, addEventListener: () => {}, removeEventListener: () => {},
    BuckyApi: {
      env: { container: 'mobile-app', formFactor: 'mobile', platform: 'android', clientVersion: '1', capabilities: [] },
      call: async (name: string, payload: unknown) => { if (name === 'frame.post') toHost.forEach(cb => cb(copy(payload))) },
      on: (event: string, cb: (payload: unknown) => void) => { if (event === 'frame.message') toApp.add(cb); return () => { toApp.delete(cb) } },
    },
  }
  win.parent = win
  globals.window = win
  const init: Omit<FrameInit, 'nonce'> = { windowId: 'w1', formFactor: 'mobile', theme: { mode: 'light' }, locale: 'en', shellCapabilities: ['share'], presentation: 'window', container: 'mobile-app', ...options.init }
  const host = new AppFrameHost({ transport, init, ...options.host })
  const client = new AppFrameClient({ shellOrigin: 'https://zone.example', ...options.client })
  return { host, client, sent, hello: () => toHost.forEach(cb => cb({ protocol: 'buckyos.app-frame', version: 1, type: 'frame.hello', payload: { nonce: 'again', appCapabilities: ['share'] } })) }
}

describe('a share to an App', () => {
  it('comes with the handshake to an App that opens for it, once', async () => {
    const got: ShareRequest[] = [], results: ShareResult[] = []
    const { host, client, hello } = connect({ init: { share: share() }, host: { onShareResult: result => results.push(result) }, client: { onShare: value => { got.push(value) } } })
    await flush()
    expect(host.capabilities).toContain('share')
    expect(got).toEqual([{ requestId: 'share-0001', handlerId: 'share-message', items: [{ kind: 'text', text: 'hello' }], origin: { app: 'Maps' } }])
    client.shareResult('share-0001', 'done')
    await flush()
    expect(results).toEqual([{ requestId: 'share-0001', status: 'done' }])
    hello()
    await flush()
    expect(got).toHaveLength(1)
    host.dispose(); client.dispose()
  })

  it('comes to an App that is open, and the App may refuse it', async () => {
    const got: string[] = []
    const { host, client } = connect({ client: { onShare: value => { got.push(value.requestId); return value.requestId !== 'share-0002' } } })
    await flush()
    expect(await host.share(share('share-0001'))).toBe(true)
    expect(await host.share(share('share-0001'))).toBe(true)
    expect(await host.share(share('share-0002'))).toBe(false)
    expect(await host.share({ ...share('share-0003'), items: [] })).toBe(false)
    expect(got).toEqual(['share-0001', 'share-0002'])
    host.dispose(); client.dispose()
  })

  it('does not reach an App without `share`, and the host learns it', async () => {
    const unsupported: string[] = []
    const { host, client, sent } = connect({ init: { share: share() }, host: { onShareUnsupported: id => unsupported.push(id) }, client: { onOpen: () => ({ accepted: true }) } })
    await flush()
    expect(client.init?.windowId).toBe('w1')
    expect(sent.find(message => message.type === 'frame.init')?.payload).not.toHaveProperty('share')
    expect(unsupported).toEqual(['share-0001'])
    await expect(host.share(share())).rejects.toMatchObject({ name: 'ShareError', code: 'unsupported' })
    host.dispose(); client.dispose()
  })

  it('gives up a share of the handshake that the App refuses', async () => {
    const results: ShareResult[] = []
    const { host, client } = connect({ init: { share: share() }, host: { onShareResult: result => results.push(result) }, client: { onShare: () => { throw new Error('no') } } })
    await flush()
    expect(results).toEqual([{ requestId: 'share-0001', status: 'canceled' }])
    host.dispose(); client.dispose()
  })

  it('reads a file from the client under the page\'s own origin', async () => {
    const asked: string[] = []
    const answers: Record<string, () => Response> = { [FILE]: () => new Response('0123456789') }
    globals.fetch = async (url: string) => { asked.push(url); return (answers[new URL(url).pathname] ?? (() => new Response('', { status: 404 })))() }
    const got: ShareRequest[] = []
    const file = { kind: 'file' as const, name: 'a b.txt', mime: 'text/plain', size: 10, url: FILE }
    const { host, client } = connect({ init: { share: share('share-0001', [file, { ...file, size: 11 }, { ...file, url: FILE.replace(/0$/, '1') }]) }, client: { onShare: value => { got.push(value) } } })
    await flush()
    const [good, short, gone] = got[0].items as Array<Extract<ShareRequest['items'][number], { kind: 'file' }>>
    expect(good).not.toHaveProperty('url')
    const content = await good.read()
    expect([content.name, content.type, content.size, await content.text()]).toEqual(['a b.txt', 'text/plain', 10, '0123456789'])
    expect(asked).toEqual([`https://zone.example${FILE}`])
    await expect(short.read()).rejects.toMatchObject({ code: 'failed' })
    await expect(gone.read()).rejects.toMatchObject({ code: 'expired' })
    globals.fetch = async () => { throw new TypeError('network') }
    await expect(good.read()).rejects.toBeInstanceOf(ShareError)
    host.dispose(); client.dispose()
  })
})
