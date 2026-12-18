import {
  ConversationEmbed, ConversationEmbedHost, CONVERSATION_EMBED_PATH,
  type ConversationEmbedHostInit, type ConversationEmbedReceipt, type ConversationEmbedSend, type ConversationEmbedTarget,
} from '../src/app-frame'

/** A fake window: what is posted to it is delivered to its listeners with its peer as the sender. */
class FakeWindow {
  peer!: FakeWindow
  parent: FakeWindow = this
  readonly location: { origin: string; hash: string }
  readonly posted: Array<{ type: string; payload: Record<string, unknown> }> = []
  private listeners = new Set<(event: unknown) => void>()
  constructor(readonly origin: string, hash = '') { this.location = { origin, hash } }
  addEventListener(_: string, fn: (event: unknown) => void) { this.listeners.add(fn) }
  removeEventListener(_: string, fn: (event: unknown) => void) { this.listeners.delete(fn) }
  deliver(data: unknown, source: unknown, from: string) { this.listeners.forEach(fn => fn({ data, source, origin: from })) }
  postMessage(data: { type: string; payload: Record<string, unknown> }, targetOrigin: string) {
    if (targetOrigin !== this.origin) return
    this.posted.push(data)
    queueMicrotask(() => this.deliver(data, this.peer, this.peer.origin))
  }
}
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }
const envelope = (type: string, payload: unknown) => ({ protocol: 'buckyos.conversation-embed', version: 1, type, payload })

describe('conversation embed', () => {
  const original = (globalThis as { window?: unknown }).window
  const setWindow = (win: unknown) => { (globalThis as { window?: unknown }).window = win }
  afterEach(() => { setWindow(original); jest.useRealTimers() })

  /** The App frames the system page; `accept` is the system page's check of the embedder. */
  function connect({
    accept = origin => origin === 'https://app.zone.example', target = { kind: 'agent' }, receiptTimeoutMs, onRequest, onQuery,
  }: Partial<Pick<ConstructorParameters<typeof ConversationEmbedHost>[0], 'accept' | 'onRequest' | 'onQuery'>> & {
    target?: ConversationEmbedTarget; receiptTimeoutMs?: number
  } = {}) {
    const app = new FakeWindow('https://app.zone.example')
    setWindow(app)
    const states: unknown[] = [], turns: unknown[] = [], errors: unknown[] = []
    const receipts: ConversationEmbedReceipt[] = []
    let system: FakeWindow | null = null
    const embed = new ConversationEmbed({
      systemOrigin: 'https://zone.example/ignored',
      frame: () => (system ? { contentWindow: system } : null) as unknown as HTMLIFrameElement,
      init: { target, theme: 'light', locale: 'en', placeholder: 'Ask about this document' },
      onState: state => states.push(state),
      onTurn: mode => turns.push(mode),
      onError: code => errors.push(code),
      onReceipt: receipt => receipts.push(receipt),
      receiptTimeoutMs,
    })
    const url = new URL(embed.url)
    system = new FakeWindow(url.origin, url.hash)
    system.peer = app; app.peer = system; system.parent = app
    setWindow(system)
    const inits: ConversationEmbedHostInit[] = [], sends: ConversationEmbedSend[] = [], updates: unknown[] = []
    const host = new ConversationEmbedHost({ accept, onInit: init => inits.push(init), onUpdate: patch => updates.push(patch), onSend: message => sends.push(message), onRequest, onQuery })
    return { app, system, embed, host, url, states, turns, errors, inits, sends, updates, receipts }
  }

  it('frames the system page with a nonce and the embedder origin, and hands over the target after the handshake', async () => {
    const { embed, host, url, system, inits } = connect()
    expect(url.origin + url.pathname).toBe(`https://zone.example${CONVERSATION_EMBED_PATH}`)
    const params = new URLSearchParams(url.hash.slice(1))
    expect(params.get('po')).toBe('https://app.zone.example')
    expect(host.parentOrigin).toBe('https://app.zone.example')
    await flush()
    expect(inits).toEqual([{ nonce: params.get('bce'), target: { kind: 'agent' }, theme: 'light', locale: 'en', placeholder: 'Ask about this document' }])
    expect(system.posted.filter(message => message.type === 'embed.init')).toHaveLength(1)
    embed.dispose(); host.dispose()
  })

  it('queues sends until the handshake and passes theme changes on', async () => {
    const { embed, host, sends, updates } = connect()
    embed.send({ text: 'What does section 2 mean?', attachments: [{ kind: 'cyfs-path', path: 'cyfs:///home/notes.md' }] })
    expect(sends).toEqual([])
    await flush()
    expect(sends).toEqual([{ text: 'What does section 2 mean?', attachments: [{ kind: 'cyfs-path', path: 'cyfs:///home/notes.md' }] }])
    embed.send({ text: 'And section 3?' })
    embed.update({ theme: 'dark' })
    await flush()
    expect(sends[1]).toEqual({ text: 'And section 3?' })
    expect(updates).toEqual([{ theme: 'dark' }])
    embed.dispose(); host.dispose()
  })

  it('reports state, Turn and errors to the App, and nothing that is not in the protocol', async () => {
    const { embed, host, states, turns, errors, app, system } = connect()
    await flush()
    host.state({ status: 'ready', sessionId: 's-1' })
    host.turn('running')
    host.error('denied')
    app.deliver(envelope('embed.turn', { mode: 'leaked' }), system, system.origin)
    app.deliver(envelope('embed.state', { status: 'ready', sessionId: 'forged' }), {}, system.origin)
    await flush()
    expect(states).toEqual([{ status: 'ready', sessionId: 's-1', error: undefined }])
    expect(turns).toEqual(['running'])
    expect(errors).toEqual(['denied'])
    embed.dispose(); host.dispose()
  })

  it('rejects malformed sends and ignores messages before the handshake or from other windows', async () => {
    const { embed, host, sends, system, app } = connect()
    system.deliver(envelope('embed.send', { text: 'early' }), app, app.origin)
    await flush()
    expect(sends).toEqual([])
    system.deliver(envelope('embed.send', { text: 'x', attachments: [{ kind: 'url', href: 'https://evil.example' }] }), app, app.origin)
    system.deliver(envelope('embed.send', { text: 'from elsewhere' }), {}, app.origin)
    await flush()
    expect(sends).toEqual([])
    expect(app.posted.filter(message => message.type === 'embed.error').map(message => message.payload)).toEqual([{ code: 'invalid_params' }])
    embed.dispose(); host.dispose()
  })

  it('does not answer an embedder the system page does not accept', async () => {
    const { embed, host, inits, app } = connect({ accept: () => false })
    expect(host.parentOrigin).toBeNull()
    await flush()
    expect(inits).toEqual([])
    expect(app.posted).toEqual([])
    embed.dispose(); host.dispose()
  })

  it('passes a business key or new-session request and reports creation and restoration', async () => {
    for (const target of [
      { kind: 'agent', conversationKey: 'game:12', memoryMode: 'no_read_write', title: '第 12 局' },
      { kind: 'agent', newSession: true, title: 'New game' },
    ] as const) {
      const { embed, host, inits, states } = connect({ target })
      await flush()
      expect(inits[0].target).toEqual(target)
      host.state({ status: 'ready', sessionId: 's', created: true })
      host.state({ status: 'ready', sessionId: 's', created: false })
      await flush()
      expect(states).toEqual([{ status: 'ready', sessionId: 's', created: true }, { status: 'ready', sessionId: 's', created: false }])
      embed.dispose(); host.dispose()
    }
  })

  it('keeps pre-handshake order, snapshots input and only returns request metadata', async () => {
    const requestId = '棋'.repeat(127) + '🪨'
    const result = { requestId, status: 'accepted' as const, sessionId: 's', messageId: 'm' }
    const onRequest = jest.fn(async () => ({ ...result, token: 'secret', text: 'private' }))
    const { embed, host, app, system, receipts, sends } = connect({ onRequest, onQuery: async id => ({ requestId: id, status: 'not_found' }) })
    const attachment = { kind: 'object-id' as const, objectId: 'file:abcdef', version: '1', secret: true }
    const ack = embed.sendWithReceipt({ requestId: ' ' + requestId + ' ', text: 'play', attachments: [attachment] })
    attachment.objectId = 'file:changed'
    embed.send({ text: 'legacy' })
    const query = embed.getRequestStatus(' other ')
    expect(onRequest).not.toHaveBeenCalled()
    expect(await ack).toEqual(result)
    expect(await query).toEqual({ status: 'not_found', requestId: 'other' })
    expect(system.posted.map(m => m.type)).toEqual(['embed.init', 'embed.request', 'embed.send', 'embed.query'])
    expect(onRequest).toHaveBeenCalledTimes(1)
    expect(onRequest).toHaveBeenCalledWith({ requestId, text: 'play', attachments: [{ kind: 'object-id', objectId: 'file:abcdef', version: '1' }] })
    expect(sends).toEqual([{ text: 'legacy' }])
    expect(receipts).toEqual([{ requestId, status: 'queued' }, result, { requestId: 'other', status: 'not_found' }])
    expect(app.posted.find(m => m.type === 'embed.receipt')?.payload).toEqual({ ...result, callId: expect.any(String) })
    embed.dispose(); host.dispose()
  })

  it('matches concurrent calls with the same request ID even when replies arrive in reverse order', async () => {
    let resolveFirst!: (receipt: ConversationEmbedReceipt) => void
    const { embed, host, system, app, receipts } = connect({
      onRequest: async ({ requestId, text }) => text === 'first' ? new Promise(resolve => { resolveFirst = resolve }) :
        { requestId, status: 'failed', error: 'conflict', retryable: false },
      onQuery: async requestId => ({ requestId, status: 'running', sessionId: 's', messageId: 'm' }),
    })
    const first = embed.sendWithReceipt({ requestId: 'r', text: 'first' })
    const second = embed.sendWithReceipt({ requestId: 'r', text: 'different' })
    const query = embed.getRequestStatus('r')
    expect(await query).toMatchObject({ status: 'running' })
    expect(await second).toMatchObject({ status: 'failed', error: 'conflict', retryable: false })
    const calls = system.posted.filter(m => m.type === 'embed.request' || m.type === 'embed.query').map(m => m.payload.callId)
    expect(new Set(calls).size).toBe(3)
    const fake = { requestId: 'r', callId: calls[0], status: 'completed' }
    app.deliver(envelope('embed.receipt', fake), {}, system.origin)
    app.deliver(envelope('embed.receipt', fake), system, 'https://other.zone.example')
    for (const bad of [{ requestId: 'other' }, { status: 'queued' }, { status: 'accepted' }, { error: 'sensitive text' }, { retryable: 1 }]) {
      app.deliver(envelope('embed.receipt', { ...fake, ...bad }), system, system.origin)
    }
    resolveFirst({ requestId: 'r', status: 'accepted', sessionId: 's', messageId: 'm' })
    expect(await first).toMatchObject({ status: 'accepted', messageId: 'm' })
    app.deliver(envelope('embed.receipt', fake), system, system.origin)
    await flush()
    expect(receipts).toHaveLength(5)
    embed.dispose(); host.dispose()
  })

  it('rejects malformed inputs on both sides and never falls back to the old send path', async () => {
    const { embed, host, app, system, sends } = connect()
    for (const requestId of ['  ', 'a\u0000b', 'x'.repeat(129)]) {
      expect(await embed.sendWithReceipt({ requestId, text: 'x' })).toMatchObject({ error: 'invalid_params' })
      expect(await embed.getRequestStatus(requestId)).toMatchObject({ error: 'invalid_params' })
    }
    expect(await embed.sendWithReceipt({ requestId: 'r', text: ' ' })).toMatchObject({ error: 'invalid_params' })
    expect(system.posted.map(m => m.type)).toEqual(['embed.init'])
    system.deliver(envelope('embed.request', { callId: 'c', requestId: 'r', text: 'x'.repeat(65537) }), app, app.origin)
    expect(app.posted.find(m => m.type === 'embed.receipt')?.payload).toMatchObject({ callId: 'c', requestId: 'r', status: 'failed', error: 'invalid_params' })
    expect(await embed.sendWithReceipt({ requestId: 'r', text: 'play' })).toMatchObject({ error: 'unsupported' })
    expect(await embed.getRequestStatus('r')).toMatchObject({ error: 'unsupported' })
    expect(sends).toEqual([])
    embed.dispose(); host.dispose()
  })

  it('keeps exceptions and mismatched responses inside the system page', async () => {
    const { embed, host, app } = connect({
      onRequest: async () => { throw new Error('private details') },
      onQuery: async () => ({ requestId: 'other', status: 'completed', messageId: 'private' }),
    })
    const unknown = { requestId: 'r', status: 'unknown', error: 'unavailable', retryable: true }
    expect(await embed.sendWithReceipt({ requestId: 'r', text: 'play' })).toEqual(unknown)
    expect(await embed.getRequestStatus('r')).toEqual(unknown)
    expect(JSON.stringify(app.posted)).not.toContain('private')
    embed.dispose(); host.dispose()
  })

  it('drops timed-out requests before a late handshake', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] })
    const { embed, host, app, system, url } = connect({ accept: () => false, receiptTimeoutMs: 100 })
    const request = embed.sendWithReceipt({ requestId: 'r', text: 'play' })
    jest.advanceTimersByTime(100)
    expect(await request).toMatchObject({ status: 'unknown', error: 'handshake_timeout' })
    app.deliver(envelope('embed.hello', { nonce: new URLSearchParams(url.hash.slice(1)).get('bce') }), system, system.origin)
    expect(system.posted.map(m => m.type)).toEqual(['embed.init'])
    embed.dispose(); host.dispose()
  })

  it('verifies a login notice before the handshake and leaves only legacy sends queued', async () => {
    const { embed, app, system, url, states, host } = connect({ accept: () => false })
    const nonce = new URLSearchParams(url.hash.slice(1)).get('bce')
    const notice = envelope('embed.login_required', { nonce })
    const accept = (origin: string) => origin === app.origin
    const pending = embed.sendWithReceipt({ requestId: 'r', text: 'play' })
    const pendingQuery = embed.getRequestStatus('q')
    embed.send({ text: 'legacy' })
    app.deliver(notice, {}, system.origin)
    app.deliver(notice, system, 'https://other.zone.example')
    app.deliver(envelope('embed.login_required', { nonce: 'wrong' }), system, system.origin)
    ConversationEmbedHost.loginRequired(() => false)
    expect(states).toEqual([])
    expect(app.posted).toEqual([])
    ConversationEmbedHost.loginRequired(accept)
    expect(app.posted).toEqual([notice])
    const denied = { status: 'failed', error: 'login_required', retryable: true }
    expect(await pending).toEqual({ requestId: 'r', ...denied })
    expect(await pendingQuery).toEqual({ requestId: 'q', ...denied })
    expect(await embed.getRequestStatus('q')).toEqual({ requestId: 'q', ...denied })
    expect(states).toEqual([{ status: 'error', error: 'login_required' }])
    expect(system.posted).toEqual([])

    const loggedIn = new ConversationEmbedHost({
      accept, onInit: () => undefined,
      onRequest: async ({ requestId }) => ({ requestId, status: 'accepted', sessionId: 's', messageId: 'm' }),
    })
    await flush()
    expect(system.posted.map(m => m.type)).toEqual(['embed.init', 'embed.send'])
    expect(system.posted[1].payload).toEqual({ text: 'legacy' })
    expect(await embed.sendWithReceipt({ requestId: 'r', text: 'play' })).toMatchObject({ status: 'accepted' })
    embed.dispose(); host.dispose(); loggedIn.dispose()
  })

  it('does not signal login outside a frame or with a missing nonce or invalid parent origin', () => {
    const { embed, app, system, host } = connect({ accept: () => false })
    system.parent = system
    ConversationEmbedHost.loginRequired(() => true)
    system.parent = app
    system.location.hash = '#po=' + encodeURIComponent(app.origin)
    ConversationEmbedHost.loginRequired(() => true)
    system.location.hash = '#po=invalid&bce=nonce'
    ConversationEmbedHost.loginRequired(() => true)
    expect(system.posted).toEqual([])
    expect(app.posted).toEqual([])
    embed.dispose(); host.dispose()
  })

  it('settles a lost acknowledgement and a pending query on disposal without resending', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] })
    const { embed, host, system } = connect({ receiptTimeoutMs: 100 })
    await flush()
    host.dispose() // The system window no longer answers.
    const request = embed.sendWithReceipt({ requestId: 'r', text: 'play' })
    ConversationEmbedHost.loginRequired(() => true)
    await flush()
    jest.advanceTimersByTime(100)
    expect(await request).toMatchObject({ status: 'unknown', error: 'timeout' })
    const loggedIn = new ConversationEmbedHost({ accept: () => true, onInit: () => undefined })
    await flush()
    const pending = embed.getRequestStatus('r')
    embed.dispose()
    loggedIn.dispose()
    expect(await pending).toMatchObject({ status: 'unknown', error: 'disposed' })
    expect(await embed.sendWithReceipt({ requestId: 'r', text: 'play' })).toMatchObject({ status: 'unknown', error: 'disposed' })
    expect(system.posted.map(m => m.type)).toEqual(['embed.init', 'embed.request', 'embed.init', 'embed.query'])
    expect(jest.getTimerCount()).toBe(0)
  })
})
