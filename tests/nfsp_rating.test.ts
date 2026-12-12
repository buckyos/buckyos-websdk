import { NfspClient } from '../src/nfsp'

function recordingClient(answer: (method: string, body: Record<string, unknown>) => unknown) {
  const calls: { method: string; body: Record<string, unknown> }[] = []
  const fetch = (async (url: string, init: { body: string }) => {
    const method = url.split('/nfs/v1/')[1]
    const body = JSON.parse(init.body) as Record<string, unknown>
    calls.push({ method, body })
    return new Response(JSON.stringify({ ok: true, result: answer(method, body) }))
  }) as unknown as typeof globalThis.fetch
  return { client: new NfspClient({ baseUrl: 'http://zone', fetch }), calls }
}

describe('NFSP ratings', () => {
  it('sets a rating by object, by path, for a named rater, and clears it', async () => {
    const { client, calls } = recordingClient((_, body) => ({ anchor: 'mix256:aa', ratings: {}, mine: (body.args as { value: unknown }).value, rater: 'alice' }))
    const set = await client.ratingSet({ obj: 'cyfile:abc' }, 4)
    expect(set.mine).toBe(4)
    await client.ratingSet('/home/alice/a.jpg', 5, { rater: 'did:web:maya.example.com' })
    await client.ratingSet('/home/alice/a.jpg', null)
    expect(calls.map((c) => c.method)).toEqual(['rating.set', 'rating.set', 'rating.set'])
    expect(calls[0].body).toEqual({ args: { obj: 'cyfile:abc', value: 4 }, seq: 1 })
    expect(calls[1].body).toEqual({ args: { value: 5, rater: 'did:web:maya.example.com' }, at: { realm: 'dfs', path: '/home/alice/a.jpg' }, seq: 2 })
    expect(calls[2].body).toEqual({ args: { value: null }, at: { realm: 'dfs', path: '/home/alice/a.jpg' }, seq: 3 })
  })

  it('reads ratings of objects and paths in one call, without a seq', async () => {
    const items = [
      { obj: 'cyfile:abc', anchor: 'mix256:aa', ratings: { alice: 4, 'did:web:maya.example.com': 2 }, mine: 4 },
      { at: { realm: 'dfs', path: '/home/bob/x.jpg' }, error: { code: 'PERMISSION_DENIED', message: 'read permission required' } },
    ]
    const { client, calls } = recordingClient(() => ({ items }))
    const got = await client.ratingGet({ objs: ['cyfile:abc'], ats: ['/home/bob/x.jpg'] })
    expect(got.items).toEqual(items)
    expect(calls[0]).toEqual({ method: 'rating.get', body: { args: { objs: ['cyfile:abc'], ats: [{ realm: 'dfs', path: '/home/bob/x.jpg' }] } } })
  })
})
