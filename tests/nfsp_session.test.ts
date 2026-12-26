import { NfspClient } from '../src/nfsp'

type Body = { session?: string; seq?: number; args?: Record<string, unknown> }

/** A server that forgets its sessions on `restart()`; `lose(n)` makes it carry out the next n requests and lose the answers. */
function restartingServer() {
  let live = ''
  let count = 0
  let losing = 0
  let identity = { user_id: 'alice', role: 'user' }
  let watches = true
  const log: string[] = []
  const executed: { method: string; seq?: number; session?: string }[] = []
  const deny = (reason?: string) => new Response(JSON.stringify({
    ok: false, error: { code: 'PERMISSION_DENIED', message: 'refused', ...(reason ? { reason } : {}) },
  }), { status: 403 })
  const fetch = (async (input: string, init?: { body?: string }) => {
    const url = new URL(input)
    const method = url.pathname.split('/').at(-1)!
    const body = (init?.body ? JSON.parse(init.body) : { session: url.searchParams.get('session') }) as Body
    await Promise.resolve()
    if (method === 'hello') {
      live = `s${++count}`
      log.push('hello')
      return new Response(JSON.stringify({ ok: true, result: { session: live, identity, features: [...(body.args?.features as string[] | undefined ?? []), ...(watches ? ['watch.sse'] : [])] } }))
    }
    if (body.session !== live) {
      log.push(`${method} expired`)
      return deny('session_expired')
    }
    if (method === 'denied') return deny()
    if (method === 'watch' && !watches) {
      log.push('watch refused')
      return new Response(JSON.stringify({ ok: false, error: { code: 'UNSUPPORTED', message: 'no watch' } }), { status: 400 })
    }
    if (method === 'watch') return new Response(`event: resync\ndata: {"session":"${live}"}\n\n`)
    log.push(method)
    executed.push({ method, seq: body.seq, session: body.session })
    if (losing > 0) {
      losing--
      throw new TypeError('network')
    }
    return new Response(JSON.stringify({ ok: true, result: { session: live } }))
  }) as unknown as typeof globalThis.fetch
  return {
    client: new NfspClient({ baseUrl: 'http://zone', fetch }),
    log,
    executed,
    restart: () => { live = '' },
    lose: (n: number) => { losing = n },
    stopWatching: () => { watches = false },
    signIn: (user_id: string) => { identity = { user_id, role: 'user' } },
  }
}

describe('NFSP session after the server restarted', () => {
  it('opens one new session for all the requests that found the old one gone', async () => {
    const server = restartingServer()
    await server.client.hello(['repr'])
    server.restart()
    await Promise.all([server.client.getRepr('w'), server.client.search('x'), server.client.mkdir('/home/alice', 'a'), server.client.mkdir('/home/alice', 'b')])
    expect(server.log.filter((l) => l === 'hello')).toHaveLength(2)
    expect(server.client.features).toEqual(['repr', 'watch.sse'])
    // The new session counts its writes from 1.
    expect(server.executed.filter((c) => c.method === 'mkdir').map((c) => c.seq).sort()).toEqual([1, 2])
    expect(server.executed.every((c) => c.session === 's2')).toBe(true)
  })

  it('reopens the watch stream', async () => {
    const server = restartingServer()
    await server.client.hello()
    server.restart()
    for await (const event of server.client.watch()) {
      expect(event).toMatchObject({ event: 'resync', data: { session: 's2' } })
      break
    }
  })

  it('does not ask for a watch stream the server does not offer', async () => {
    const server = restartingServer()
    server.stopWatching()
    await server.client.hello()
    expect(server.client.canWatch).toBe(false)
    await expect(server.client.watch().next()).rejects.toMatchObject({ code: 'UNSUPPORTED' })
    await expect(server.client.watch({ tokens: ['w_1'] }).next()).rejects.toMatchObject({ code: 'UNSUPPORTED' })
    expect(server.log).toEqual(['hello'])
  })

  it('never opens an unfiltered stream for a folder without a watch token', async () => {
    const server = restartingServer()
    await server.client.hello()
    await expect(server.client.watch({ tokens: [] }).next()).rejects.toMatchObject({ code: 'UNSUPPORTED' })
    expect(server.log).toEqual(['hello'])
  })

  it('stops when the server gave up watching across a restart', async () => {
    const server = restartingServer()
    await server.client.hello()
    expect(server.client.canWatch).toBe(true)
    server.stopWatching()
    // The old session still says it can: the server answers for itself.
    await expect(server.client.watch({ tokens: ['w_1'] }).next()).rejects.toMatchObject({ code: 'UNSUPPORTED' })
    server.restart()
    await expect(server.client.watch({ tokens: ['w_1'] }).next()).rejects.toMatchObject({ code: 'UNSUPPORTED' })
    expect(server.client.canWatch).toBe(false)
    expect(server.log).toEqual(['hello', 'watch refused', 'watch expired', 'hello'])
  })

  it('does not repeat a write whose first attempt may have been carried out', async () => {
    const server = restartingServer()
    await server.client.hello()
    server.lose(1)
    const write = server.client.mkdir('/home/alice', 'a')
    while (server.executed.length === 0) await Promise.resolve()
    server.restart()
    await expect(write).rejects.toMatchObject({ code: 'PERMISSION_DENIED', details: { reason: 'session_expired' } })
    expect(server.executed).toHaveLength(1)
    // Reading the state back works.
    await server.client.stat('/home/alice/a')
    expect(server.log.slice(-2)).toEqual(['hello', 'stat'])
  })

  it('leaves a refusal for missing permission alone', async () => {
    const server = restartingServer()
    await server.client.hello()
    await expect(server.client.call('denied', {})).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
    expect(server.log).toEqual(['hello'])
  })

  it('does not carry on as somebody else', async () => {
    const server = restartingServer()
    await server.client.hello()
    server.restart()
    server.signIn('bob')
    for (let i = 0; i < 2; i++) {
      await expect(server.client.stat('/home/alice/a')).rejects.toMatchObject({ details: { reason: 'session_principal_changed' } })
    }
    expect(server.executed).toEqual([])
    await server.client.hello()
    await server.client.stat('/home/bob')
    expect(server.executed).toHaveLength(1)
  })

  it('ends a session the server already forgot', async () => {
    const server = restartingServer()
    await server.client.hello()
    server.restart()
    await server.client.bye()
    expect(server.client.sessionId).toBeNull()
    expect(server.log).toEqual(['hello', 'bye expired'])
  })
})
