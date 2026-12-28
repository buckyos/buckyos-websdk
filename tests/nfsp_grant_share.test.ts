import { NfspClient } from '../src/nfsp'

function recordingClient(answer: (method: string) => unknown, options: { grant?: string } = {}) {
  const calls: { method: string; body: Record<string, unknown> }[] = []
  const fetch = (async (url: string, init: { body: string }) => {
    const method = url.split('/nfs/v1/')[1]
    calls.push({ method, body: JSON.parse(init.body) as Record<string, unknown> })
    return new Response(JSON.stringify({ ok: true, result: answer(method) }))
  }) as unknown as typeof globalThis.fetch
  return { client: new NfspClient({ baseUrl: 'http://zone', fetch, ...options }), calls }
}
const operation = { operation_id: 'op-1', state: 'completed', intent: 'create_link', progress: {} }

describe('NFSP folder grants', () => {
  it('opens a folder to an App, lists what is open and takes it back', async () => {
    const { client, calls } = recordingClient(method => method === 'list_grants' ? { grants: [{ cap_id: 'cap-1' }] } : {})
    await client.grant('/home/alice/photos', 'album.example.bns.did@alice', { ops: ['list'], ttl: 3600 })
    await expect(client.listGrants()).resolves.toEqual([{ cap_id: 'cap-1' }])
    await client.revoke('cap-1')
    expect(calls).toEqual([
      { method: 'grant', body: { args: { subtree: { realm: 'dfs', path: '/home/alice/photos' }, app_instance: 'album.example.bns.did@alice', ops: ['list'], ttl: 3600 }, seq: 1 } },
      { method: 'list_grants', body: { args: {} } },
      { method: 'revoke', body: { args: { cap_id: 'cap-1' }, seq: 2 } },
    ])
  })
  it('names the grant in every request and read address of the App', async () => {
    const { client, calls } = recordingClient(() => ({ entries: [] }), { grant: 'cap 1' })
    await client.shareCapabilities()
    expect(calls[0].body.grant).toBe('cap 1')
    expect(client.readUrl('n-1', { download: true })).toBe('http://zone/nfs/v1/read/n-1?download=1&grant=cap+1')
    expect(recordingClient(() => ({})).client.readUrl('n-1')).toBe('http://zone/nfs/v1/read/n-1')
  })
})

describe('NFSP shares of objects', () => {
  it('sends a path as a locator and an object as it is, with the App it is shared for', async () => {
    const { client, calls } = recordingClient(() => operation)
    const page = { bucket_id: 'b-1', key: 'pages/2.html', version: 3 }
    await client.sharePlan('/home/alice/a.jpg')
    await client.sharePlan(page, { sourceApp: 'notes.example.bns.did@alice' })
    await client.shareCreate({ obj_id: 'cydir:abc' }, { access: 'holder' }, { idempotencyKey: 'k-1' })
    await client.shareCreate({ obj_ids: ['cyfile:b', 'cyfile:a'] }, { access: 'holder' }, { idempotencyKey: 'k-3' })
    await client.shareAppHandoff(page, 'homestation', { caption: 'Look', idempotencyKey: 'k-2', sourceApp: 'notes.example.bns.did@alice' })
    expect(calls.map(call => call.body.args)).toEqual([
      { source: { realm: 'dfs', path: '/home/alice/a.jpg' } },
      { source: page, source_app: 'notes.example.bns.did@alice' },
      { source: { obj_id: 'cydir:abc' }, policy: { access: 'holder' }, idempotency_key: 'k-1' },
      { source: { obj_ids: ['cyfile:b', 'cyfile:a'] }, policy: { access: 'holder' }, idempotency_key: 'k-3' },
      { source: page, source_app: 'notes.example.bns.did@alice', target_app: 'homestation', caption: 'Look', idempotency_key: 'k-2' },
    ])
  })
  it('asks for a handoff by its share id', async () => {
    const handoff = { share_id: 's-1', open: false, delivery_state: 'canceled' }
    const { client, calls } = recordingClient(() => ({ ...operation, handoff }))
    await expect(client.shareHandoff('s-1')).resolves.toEqual(handoff)
    expect(calls).toEqual([{ method: 'share.operation', body: { args: { share_id: 's-1' } } }])
  })
})
