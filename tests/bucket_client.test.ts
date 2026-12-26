import { kRPCClient } from '../src/krpc_client'
import { BucketClient, BucketError, bucketDataPlaneBase, bucketObjectPath, bucketObjUrl, parseBucketObjUrl, parseBucketPath, userBucketId, zoneBucketId } from '../src/bucket_client'

function rpcResponse(body: unknown, seq: number = 1) {
  return { ok: true, status: 200, json: async () => ({ result: body, sys: [seq] }) }
}

function bodyOf(fetcher: jest.Mock, callIdx = 0) {
  return JSON.parse((fetcher.mock.calls[callIdx][1] as RequestInit).body as string)
}

describe('BucketClient', () => {
  it('builds and parses bucket ids and obj://bucket urls', () => {
    expect(userBucketId('photos', 'alice', 'library')).toBe('user/photos/alice/library')
    expect(zoneBucketId('msg-center', 'attachments')).toBe('zone/msg-center/_/attachments')
    expect(() => userBucketId('photos', '_', 'library')).toThrow(BucketError)
    expect(() => userBucketId('a/b', 'alice', 'library')).toThrow(BucketError)
    expect(parseBucketPath('zone/msg-center/_/attachments/s/1/0')).toEqual({ bucketId: 'zone/msg-center/_/attachments', parts: { scope: 'zone', appid: 'msg-center', owner: '_', name: 'attachments' }, key: 's/1/0' })
    expect(parseBucketPath('zone/msg-center/alice/attachments')).toBeNull()
    expect(parseBucketPath('user/x/a')).toBeNull()
    const url = bucketObjUrl('user/photos/alice/library', '2026/a.jpg')
    expect(url).toBe('obj://bucket/user/photos/alice/library/2026/a.jpg')
    expect(parseBucketObjUrl(url)).toEqual({ bucketId: 'user/photos/alice/library', key: '2026/a.jpg' })
    expect(parseBucketObjUrl('obj://bucket/user/photos/alice/library')).toBeNull()
    expect(parseBucketObjUrl('cyfile:abc')).toBeNull()
  })

  it('derives the data plane from the service URL', () => {
    expect(bucketDataPlaneBase('/kapi/nfs-server/')).toBe('')
    expect(bucketDataPlaneBase('https://zone.example/kapi/nfs-server')).toBe('https://zone.example')
    expect(bucketDataPlaneBase('http://127.0.0.1:3180/kapi/nfs-server')).toBe('http://127.0.0.1:3180')
    expect(bucketObjectPath('user/photos/alice/library', '2026/a b.jpg')).toBe('/bucket/v1/user/photos/alice/library/2026/a%20b.jpg')
  })

  it('sends bucket.* with the bucket id and request fields', async () => {
    const fetcher = jest.fn().mockResolvedValue(rpcResponse({ version: 3, etag: 'cyfile:aa', created: true }))
    const client = new BucketClient(new kRPCClient('/kapi/nfs-server/', null, 1, { fetcher }))
    const r = await client.put('user/photos/alice/library', { key: 'a.jpg', obj_id: 'cyfile:aa', if_none_match: '*' })
    expect(r.version).toBe(3)
    expect(bodyOf(fetcher)).toEqual({
      method: 'bucket.put',
      params: { bucket_id: 'user/photos/alice/library', key: 'a.jpg', obj_id: 'cyfile:aa', if_none_match: '*' },
      sys: [1],
    })
  })

  it('commits with checkpoints, and never degrades on an older Zone', async () => {
    const state = { state: 'deleted', epoch: 'ep_1', checkpoint: 'ck1_a' }
    const committed = { epoch: 'ep_1', results: [{ op: 'put', key: 's', version: 3, etag: 'cyfile:aa', created: true, checkpoint: 'ck1_b' }] }
    const fetcher = jest.fn()
      .mockResolvedValueOnce(rpcResponse({ strict_commit: true, strict_commit_enforced: false, key_events: true }))
      .mockResolvedValueOnce(rpcResponse(state, 2))
      .mockResolvedValueOnce(rpcResponse(committed, 3))
    const client = new BucketClient(new kRPCClient('/kapi/nfs-server/', null, 1, { fetcher }))
    expect(await client.keyState('user/game/alice/saves', 's')).toEqual(state)
    expect(await client.commit('user/game/alice/saves', [{ intent: 'restore', key: 's', checkpoint: 'ck1_a', obj_id: 'cyfile:aa' }])).toEqual(committed)
    expect(bodyOf(fetcher, 2)).toEqual({
      method: 'bucket.commit',
      params: { bucket_id: 'user/game/alice/saves', ops: [{ intent: 'restore', key: 's', checkpoint: 'ck1_a', obj_id: 'cyfile:aa' }] },
      sys: [3],
    })

    const old = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ error: 'unknown method', code: 'invalid_argument', sys: [1] }) })
    const oldClient = new BucketClient(new kRPCClient('/kapi/nfs-server/', null, 1, { fetcher: old }))
    await expect(oldClient.commit('user/game/alice/saves', [{ intent: 'delete', key: 's', checkpoint: 'x' }])).rejects.toMatchObject({ name: 'BucketError', code: 'unsupported' })
    expect(old).toHaveBeenCalledTimes(1)

    const flaky = jest.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(rpcResponse({ strict_commit: true, strict_commit_enforced: false, key_events: true }, 2))
      .mockResolvedValueOnce(rpcResponse(state, 3))
    const flakyClient = new BucketClient(new kRPCClient('/kapi/nfs-server/', null, 1, { fetcher: flaky }))
    await expect(flakyClient.keyState('user/game/alice/saves', 's')).rejects.toMatchObject({ code: 'transport' })
    expect(await flakyClient.keyState('user/game/alice/saves', 's')).toEqual(state)
  })

  it('releases an app and deletes a bucket with an explicit session token', async () => {
    const release = { appid: 'photos', owner: 'alice', buckets: [{ bucket_id: 'user/photos/alice/library', data_policy: 'documents', unique_bytes: 5, action: 'orphaned' }] }
    const fetcher = jest.fn()
      .mockResolvedValueOnce(rpcResponse(release))
      .mockResolvedValueOnce(rpcResponse({ deleted: true }, 2))
      .mockResolvedValueOnce(rpcResponse({ deleted: true }, 3))
    const client = new BucketClient(new kRPCClient('/kapi/nfs-server/', 'session', 1, { fetcher }))
    expect(await client.releaseApp('photos', 'alice')).toEqual(release)
    expect(bodyOf(fetcher)).toEqual({ method: 'bucket.release_app', params: { appid: 'photos', owner: 'alice', keep_app_data: false }, sys: [1, 'session'] })
    expect(await client.deleteBucket('user/photos/alice/library', { sessionToken: 'sudo' })).toEqual({ deleted: true })
    expect(bodyOf(fetcher, 1)).toEqual({ method: 'bucket.delete_bucket', params: { bucket_id: 'user/photos/alice/library' }, sys: [2, 'sudo'] })
    await client.deleteBucket('user/photos/alice/index', { sessionToken: null })
    expect(bodyOf(fetcher, 2).sys).toEqual([3, 'session'])
  })

  it('PUTs bytes with metadata, conditions and the session token', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 201,
      text: async () => JSON.stringify({ obj_id: 'cyfile:bb', version: 1, etag: 'cyfile:bb', created: true }),
    })
    const client = new BucketClient(new kRPCClient('/kapi/nfs-server/', null, 1, { fetcher: jest.fn() }), {
      dataPlaneBase: 'https://zone.example',
      sessionTokenProvider: async () => 'tok',
      fetcher: fetcher as unknown as typeof fetch,
    })
    const r = await client.putBytes('user/photos/alice/library', 'x/a.txt', 'hello', {
      contentType: 'text/plain',
      metadata: { album: 'trip' },
      if_none_match: '*',
      expiresAt: 123,
    })
    expect(r.obj_id).toBe('cyfile:bb')
    const [url, init] = fetcher.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://zone.example/bucket/v1/user/photos/alice/library/x/a.txt')
    expect(init.method).toBe('PUT')
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer tok',
      'Content-Type': 'text/plain',
      'x-bucky-meta-album': 'trip',
      'If-None-Match': '*',
      'x-bucky-expires-at': '123',
    })
  })

  it('maps data-plane errors to BucketError with their code', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: false,
      status: 507,
      statusText: 'Insufficient Storage',
      text: async () => JSON.stringify({ error: 'quota_exceeded', message: 'quota exceeded', data: { level: 'bucket' } }),
    })
    const client = new BucketClient(new kRPCClient('/kapi/nfs-server/', null, 1, { fetcher: jest.fn() }), {
      dataPlaneBase: '',
      fetcher: fetcher as unknown as typeof fetch,
    })
    await expect(client.putBytes('user/a/b/c', 'k', 'x')).rejects.toMatchObject({ code: 'quota_exceeded', status: 507, data: { level: 'bucket' } })
    await expect(client.putBytes('user/a/b/c', 'k', 'x')).rejects.toBeInstanceOf(BucketError)
    expect(client.objectUrl('user/a/b/c', 'k', { token: 'bkt_1', version: 2 })).toBe('/bucket/v1/user/a/b/c/k?version=2&token=bkt_1')
  })

  describe('putNamedObject', () => {
    const page = { obj_id: 'jobj:aa', obj_data: '{"format":"binder","kind":"page"}' }

    function clientWith(dataFetcher: jest.Mock, rpcFetcher: jest.Mock) {
      return new BucketClient(new kRPCClient('/kapi/nfs-server/', 'tok', 1, { fetcher: rpcFetcher }), {
        dataPlaneBase: 'https://zone.example',
        sessionTokenProvider: async () => 'tok',
        fetcher: dataFetcher as unknown as typeof fetch,
      })
    }

    it('registers the object, then binds it with the conditions', async () => {
      const dataFetcher = jest.fn().mockResolvedValue({ ok: true, status: 204, text: async () => '' })
      const rpcFetcher = jest.fn().mockResolvedValue(rpcResponse({ version: 4, etag: 'jobj:aa', created: false }))
      const r = await clientWith(dataFetcher, rpcFetcher).putNamedObject('user/binder/alice/pages', 'notes/p1', page, {
        if_match: 'jobj:old',
        content_type: 'application/json',
      })
      expect(r).toEqual({ version: 4, etag: 'jobj:aa', created: false, obj_id: 'jobj:aa' })
      const [url, init] = dataFetcher.mock.calls[0] as [string, RequestInit]
      expect(url).toBe('https://zone.example/ndm/v1/store/put_object')
      expect(init.method).toBe('POST')
      expect(init.headers).toMatchObject({ Authorization: 'Bearer tok', 'Content-Type': 'application/json' })
      expect(JSON.parse(init.body as string)).toEqual(page)
      expect(bodyOf(rpcFetcher)).toEqual({
        method: 'bucket.put',
        params: { bucket_id: 'user/binder/alice/pages', key: 'notes/p1', obj_id: 'jobj:aa', if_match: 'jobj:old', content_type: 'application/json' },
        sys: [1, 'tok'],
      })
    })

    it('reports a registration failure as stage register and binds nothing', async () => {
      const dataFetcher = jest.fn()
        .mockResolvedValueOnce({ ok: false, status: 400, statusText: 'Bad Request', text: async () => JSON.stringify({ error: 'invalid_data', message: 'body does not hash to jobj:aa' }) })
        .mockResolvedValueOnce({ ok: false, status: 502, statusText: 'Bad Gateway', text: async () => '<html>bad gateway</html>' })
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      const rpcFetcher = jest.fn()
      const client = clientWith(dataFetcher, rpcFetcher)
      await expect(client.putNamedObject('user/binder/alice/pages', 'p1', page)).rejects.toMatchObject({ code: 'invalid_data', status: 400, stage: 'register' })
      await expect(client.putNamedObject('user/binder/alice/pages', 'p1', page)).rejects.toMatchObject({ code: '502', status: 502, stage: 'register' })
      await expect(client.putNamedObject('user/binder/alice/pages', 'p1', page)).rejects.toMatchObject({ code: 'transport', stage: 'register' })
      expect(rpcFetcher).not.toHaveBeenCalled()
    })

    it('reports a binding failure as stage bind with the service code', async () => {
      const dataFetcher = jest.fn().mockResolvedValue({ ok: true, status: 204, text: async () => '' })
      const rpcFetcher = jest.fn()
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ error: 'precondition_failed: the current etag differs', code: 'precondition_failed', sys: [1] }) })
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      const client = clientWith(dataFetcher, rpcFetcher)
      const conflict = client.putNamedObject('user/binder/alice/pages', 'p1', page, { if_version: 3 })
      await expect(conflict).rejects.toBeInstanceOf(BucketError)
      await expect(conflict).rejects.toMatchObject({ code: 'precondition_failed', stage: 'bind' })
      await expect(client.putNamedObject('user/binder/alice/pages', 'p1', page)).rejects.toMatchObject({ code: 'transport', stage: 'bind' })
    })
  })
})
