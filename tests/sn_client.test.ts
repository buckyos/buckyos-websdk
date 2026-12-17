import {
  buildSnOwnerLoginClaims,
  fetchSnRegionProbeConfig,
  generateSnDeviceToken,
  isCanonicalSnRegionId,
  isPublicSnProbeIp,
  normalizeSnRegionIdHint,
  normalizeSnRegionProbeUrl,
  normalizeSnUrl,
  parseSnRegionProbeConfig,
  SnClient,
  SnClientError,
  SN_AUTH_PATH,
  SN_BNS_PROXY_PATH,
  SN_DEVICEINFO_PATH,
  SN_DEVICE_TOKEN_AUD,
  SN_ERROR_CODES,
  SN_REGION_PROBE_CONFIG_PATH,
} from '../src/sn_client'
import { decodeJwtHeaderWithoutVerify, generateEd25519KeyPair, verifyJwtEdDSA } from '../src/namelib'

function makeResponse(body: unknown, ok: boolean = true, status: number = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response
}

function makeRegionResponse(
  body: string,
  status: number = 200,
  headers: Record<string, string> = { 'content-type': 'application/json' },
): Response {
  const normalizedHeaders = new Map(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]))
  const bytes = new TextEncoder().encode(body)
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name: string) => normalizedHeaders.get(name.toLowerCase()) ?? null,
    },
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  } as unknown as Response
}

function validRegionProbeConfig() {
  const now = Date.now()
  return {
    schema_version: 1,
    config_version: 'test-v1',
    generated_at: new Date(now - 60_000).toISOString(),
    expires_at: new Date(now + 3_600_000).toISOString(),
    policy: {
      probe_method: 'tcp_connect',
      samples_per_url: 2,
      connect_timeout_ms: 1500,
      round_timeout_ms: 3000,
      max_concurrency: 8,
      ip_family: 'ipv4',
      minimum_valid_urls: 2,
      confident_ratio: 0.75,
      cache_ttl_sec: 21600,
    },
    regions: [
      {
        region_id: 'us-west',
        priority: 100,
        probe_urls: [
          { id: 'us-west-a', url: 'https://a.us-west.probe.example/path', provider: 'provider-a' },
          { id: 'us-west-b', url: 'https://b.us-west.probe.example/' },
        ],
      },
    ],
    future_optional_field: { ignored: true },
  }
}

// Echoes the request seq back so the kRPC layer accepts the response, and
// routes the SN payload through `handler(method, params, url)`. Unlike BNS
// there is no business envelope: the handler return value IS the kRPC result.
function snFetcher(handler: (method: string, params: any, url: string) => unknown) {
  return jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse((init as RequestInit).body as string)
    return makeResponse({ result: handler(body.method, body.params, String(url)), sys: [body.sys[0]] })
  })
}

// Rejects every call with a kRPC error string (RPCResult::Failed).
function snErrorFetcher(error: string) {
  return jest.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse((init as RequestInit).body as string)
    return makeResponse({ error, sys: [body.sys[0]] })
  })
}

function requestBody(fetcher: jest.Mock, callIndex: number = 0) {
  return JSON.parse((fetcher.mock.calls[callIndex][1] as RequestInit).body as string)
}

async function captureError(promise: Promise<unknown>): Promise<SnClientError> {
  const error = await promise.then(
    () => {
      throw new Error('expected rejection')
    },
    (e) => e,
  )
  expect(error).toBeInstanceOf(SnClientError)
  return error as SnClientError
}

describe('SN URL normalization', () => {
  it('routes every known base to the requested target (mirrors the Rust test)', () => {
    const knownBases = [
      'https://sn.example',
      'https://sn.example/kapi/sn',
      'https://sn.example/kapi/sn/',
      'https://sn.example/kapi/sn/auth',
      'https://sn.example/kapi/sn/deviceinfo',
      'https://sn.example/kapi/sn/bns-proxy',
      'https://sn.example/kapi/sn/bns',
    ]

    for (const base of knownBases) {
      expect(normalizeSnUrl(base, 'auth')).toBe('https://sn.example/kapi/sn/auth')
      expect(normalizeSnUrl(base, 'deviceinfo')).toBe('https://sn.example/kapi/sn/deviceinfo')
      expect(normalizeSnUrl(base, 'bns-proxy')).toBe('https://sn.example/kapi/sn/bns-proxy')
    }
  })

  it('keeps unknown prefixes and appends the target path', () => {
    expect(normalizeSnUrl('https://sn.example/prefix', 'auth')).toBe('https://sn.example/prefix/kapi/sn/auth')
    expect(normalizeSnUrl('https://sn.example/prefix/kapi/sn/bns-proxy', 'deviceinfo')).toBe(
      'https://sn.example/prefix/kapi/sn/deviceinfo',
    )
  })
})

describe('SN Region probe configuration', () => {
  it('normalizes the anonymous config URL on the same HTTPS origin', () => {
    for (const base of [
      'https://sn.example',
      'https://sn.example/kapi/sn',
      'https://sn.example/kapi/sn/auth',
      'https://sn.example/kapi/sn/region-probe-config.json',
    ]) {
      expect(normalizeSnRegionProbeUrl(base)).toBe(`https://sn.example${SN_REGION_PROBE_CONFIG_PATH}`)
    }
    expect(() => normalizeSnRegionProbeUrl('http://sn.example')).toThrow('over HTTPS')
    expect(() => normalizeSnRegionProbeUrl('https://user@sn.example')).toThrow('no userinfo')
  })

  it('parses schema v1, ignores future fields, and validates IDs and public IPs', () => {
    const config = parseSnRegionProbeConfig(JSON.stringify(validRegionProbeConfig()))
    expect(config.schema_version).toBe(1)
    expect(config.regions[0].region_id).toBe('us-west')
    expect((config as unknown as Record<string, unknown>).future_optional_field).toBeUndefined()

    expect(normalizeSnRegionIdHint('  US__West / 2  ')).toBe('us-west-2')
    expect(normalizeSnRegionIdHint('日本')).toBeNull()
    expect(normalizeSnRegionIdHint('us@west')).toBeNull()
    expect(isCanonicalSnRegionId('us-west-2')).toBe(true)
    expect(isCanonicalSnRegionId('US-west')).toBe(false)
    expect(isPublicSnProbeIp('8.8.8.8')).toBe(true)
    for (const address of ['127.0.0.1', '10.0.0.1', '192.168.1.1', '203.0.113.1', '::1']) {
      expect(isPublicSnProbeIp(address)).toBe(false)
    }
  })

  it('rejects duplicate origins, unsafe literal IPs, and expired configs', () => {
    const duplicateOrigin = validRegionProbeConfig()
    duplicateOrigin.regions[0].probe_urls[1].url = 'https://a.us-west.probe.example/other-path'
    expect(() => parseSnRegionProbeConfig(JSON.stringify(duplicateOrigin))).toThrow('duplicated')

    const privateLiteral = validRegionProbeConfig()
    privateLiteral.regions[0].probe_urls[0].url = 'https://127.0.0.1/'
    expect(() => parseSnRegionProbeConfig(JSON.stringify(privateLiteral))).toThrow('non-public')

    const expired = validRegionProbeConfig()
    expired.generated_at = new Date(Date.now() - 7_200_000).toISOString()
    expired.expires_at = new Date(Date.now() - 3_600_000).toISOString()
    expect(() => parseSnRegionProbeConfig(JSON.stringify(expired))).toThrow('expired')
  })

  it('fetches a bounded JSON document and handles ETag outcomes', async () => {
    const fetcher = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>(async () =>
      makeRegionResponse(JSON.stringify(validRegionProbeConfig()), 200, {
        'content-type': 'application/json; charset=utf-8',
        etag: '"test-v1"',
        'cache-control': 'public, max-age=300',
      }),
    )
    const result = await fetchSnRegionProbeConfig('https://sn.example/kapi/sn/auth', '"old"', { fetcher })
    expect(result.kind).toBe('modified')
    if (result.kind === 'modified') {
      expect(result.document.config.config_version).toBe('test-v1')
      expect(result.document.etag).toBe('"test-v1"')
    }
    expect(fetcher.mock.calls[0][0]).toBe(`https://sn.example${SN_REGION_PROBE_CONFIG_PATH}`)
    expect((fetcher.mock.calls[0][1]?.headers as Record<string, string>)['If-None-Match']).toBe('"old"')
    expect(fetcher.mock.calls[0][1]).toMatchObject({ method: 'GET', redirect: 'manual', credentials: 'omit' })

    const notModified = await fetchSnRegionProbeConfig('https://sn.example', null, {
      fetcher: async () => makeRegionResponse('', 304, {}),
    })
    const notConfigured = await fetchSnRegionProbeConfig('https://sn.example', null, {
      fetcher: async () => makeRegionResponse('', 404, {}),
    })
    expect(notModified).toEqual({ kind: 'not_modified' })
    expect(notConfigured).toEqual({ kind: 'not_configured' })
  })
})

describe('SnClient path routing', () => {
  it('sends each method group to its required path', async () => {
    const urls: string[] = []
    const fetcher = snFetcher((_method, _params, url) => {
      urls.push(url)
      return { code: 0 }
    })
    const client = new SnClient('https://sn.example/kapi/sn', null, { fetcher })

    await client.checkUsername('alice')
    await client.getZoneInfo()
    await client.getDeviceOnline({ device_name: 'ood1' })
    await client.publishDnsTxt({ name: 'alice', mode: 'add', value: 'pkx=abc' })
    await client.removeBoundZone({
      name: 'alice',
      zone_did: 'did:bns:alice',
      expected_owner_hash: `sha256:${'a'.repeat(64)}`,
      request_id: 'owner-unbind:alice:1',
      owner_authorization: 'header.payload.signature',
    })

    expect(urls).toEqual([
      `https://sn.example${SN_AUTH_PATH}`,
      `https://sn.example${SN_AUTH_PATH}`,
      `https://sn.example${SN_DEVICEINFO_PATH}`,
      `https://sn.example${SN_BNS_PROXY_PATH}`,
      `https://sn.example${SN_BNS_PROXY_PATH}`,
    ])
  })

  it('serializes owner.remove_bound_zone without an account token', async () => {
    const fetcher = snFetcher((method) => {
      expect(method).toBe('owner.remove_bound_zone')
      return {
        code: 0,
        request_id: 'owner-unbind:alice:1',
        operation: method,
        name: 'alice',
        source_owner_hash: `sha256:${'a'.repeat(64)}`,
        result_owner_hash: `sha256:${'b'.repeat(64)}`,
        source_version: 7,
        target_version: 8,
        controller_id: 'controller-1',
        controller_address: '0x0000000000000000000000000000000000000001',
        status: 'submitted',
        reused: false,
      }
    })
    const client = new SnClient('https://sn.example', null, { fetcher })
    const request = {
      name: 'alice',
      zone_did: 'did:web:home.example',
      expected_owner_hash: `sha256:${'a'.repeat(64)}`,
      request_id: 'owner-unbind:alice:1',
      owner_authorization: 'header.payload.signature',
      ignored: 'must-not-cross-wire',
    }

    const response = await client.removeBoundZone(request)

    expect(requestBody(fetcher).params).toEqual({
      name: 'alice',
      zone_did: 'did:web:home.example',
      expected_owner_hash: `sha256:${'a'.repeat(64)}`,
      request_id: 'owner-unbind:alice:1',
      owner_authorization: 'header.payload.signature',
    })
    expect(requestBody(fetcher).sys[1]).toBeUndefined()
    expect(response.target_version).toBe(8)
  })

  it('sends the session token to every channel after syncSessionToken', async () => {
    const fetcher = snFetcher(() => ({ code: 0 }))
    const client = new SnClient('https://sn.example', null, { fetcher })
    client.syncSessionToken('token-1')

    await client.me()
    await client.listDevicesOnline()
    await client.publishDocument({ name: 'alice', doc_type: 'zone', document: { gateway: 'ood1' } })

    for (let call = 0; call < 3; call++) {
      const sys = requestBody(fetcher, call).sys
      expect(sys[1]).toBe('token-1')
    }
    expect(client.getSessionToken()).toBe('token-1')
  })
})

describe('SnClient auth serialization', () => {
  it('register serializes initial documents like the Rust client', async () => {
    const fetcher = snFetcher((method) => {
      expect(method).toBe('auth.register')
      return { code: 0, access_token: 'a', refresh_token: 'r', need_bind_owner_key: false }
    })
    const client = new SnClient('https://sn.example', null, { fetcher })

    await client.register({
      name: 'alice',
      email: 'alice@example.com',
      pwd_hash: 'hash',
      active_code: 'code',
      region: 'us-west',
      request_id: 'sn:register:alice',
      asset_owner: '0x0000000000000000000000000000000000000001',
      owner_config: { display_name: 'Alice' },
      initial_documents: {
        zone: { gateway: 'ood1' },
        dns_txt: [{ ttl: 600, value: 'pkx=alice' }],
      },
    })

    // Same wire fixture as the Rust register_request_serializes_initial_documents test.
    expect(requestBody(fetcher).params).toEqual({
      name: 'alice',
      email: 'alice@example.com',
      pwd_hash: 'hash',
      active_code: 'code',
      region: 'us-west',
      request_id: 'sn:register:alice',
      asset_owner: '0x0000000000000000000000000000000000000001',
      owner_config: { display_name: 'Alice' },
      initial_documents: {
        zone: { gateway: 'ood1' },
        dns_txt: [{ ttl: 600, value: 'pkx=alice' }],
      },
    })
  })

  it('register drops unknown initial_documents keys (server is deny_unknown_fields)', async () => {
    const fetcher = snFetcher(() => ({ code: 0, access_token: 'a', refresh_token: 'r', need_bind_owner_key: true }))
    const client = new SnClient('https://sn.example', null, { fetcher })

    await client.register({
      name: 'alice',
      email: 'alice@example.com',
      pwd_hash: 'hash',
      active_code: 'code',
      initial_documents: {
        boot: { sn: 'sn.example' },
        extra: { nope: true },
      } as never,
    })

    expect(requestBody(fetcher).params).toEqual({
      name: 'alice',
      email: 'alice@example.com',
      pwd_hash: 'hash',
      active_code: 'code',
      initial_documents: { boot: { sn: 'sn.example' } },
    })
  })

  it('login/refresh/logout use the documented params', async () => {
    const fetcher = snFetcher(() => ({ code: 0, access_token: 'a', refresh_token: 'r', need_bind_owner_key: false }))
    const client = new SnClient('https://sn.example', null, { fetcher })

    await client.login({ name: 'Alice', pwd_hash: 'pwd-hash', active_code: 'optional-code' })
    await client.refresh('refresh-1')
    await client.logout()

    expect(requestBody(fetcher, 0)).toMatchObject({
      method: 'auth.login',
      params: { name: 'Alice', pwd_hash: 'pwd-hash', active_code: 'optional-code' },
    })
    expect(requestBody(fetcher, 1)).toMatchObject({
      method: 'auth.refresh',
      params: { refresh_token: 'refresh-1' },
    })
    expect(requestBody(fetcher, 2)).toMatchObject({
      method: 'auth.logout',
      params: { refresh_token: null },
    })
  })
})

describe('SnClient owner login', () => {
  it('serializes auth.owner_login and keeps pwd_hash optional', async () => {
    const fetcher = snFetcher(() => ({ code: 0, access_token: 'a', refresh_token: 'r', need_bind_owner_key: false }))
    const client = new SnClient('https://sn.example', null, { fetcher })

    await client.ownerLogin({ name: 'alice', owner_authorization: 'h.p.s', pwd_hash: 'pwd-hash' })
    await client.ownerLogin({ name: 'alice', owner_authorization: 'h.p.s' })

    expect(requestBody(fetcher, 0)).toMatchObject({
      method: 'auth.owner_login',
      params: { name: 'alice', owner_authorization: 'h.p.s', pwd_hash: 'pwd-hash' },
    })
    expect(requestBody(fetcher, 1).params).toEqual({ name: 'alice', owner_authorization: 'h.p.s' })
    expect(requestBody(fetcher, 1).sys[1]).toBeUndefined()
  })

  it('builds one-shot owner login claims bound to the new password digest', async () => {
    const claims = await buildSnOwnerLoginClaims({
      name: ' Alice ',
      pwdHash: 'abc',
      nowSeconds: 1000,
      jti: 'jti-1',
    })
    expect(claims).toEqual({
      sub: 'did:bns:alice',
      aud: 'sn',
      operation: 'auth.owner_login',
      name: 'alice',
      jti: 'jti-1',
      iat: 1000,
      exp: 1300,
      pwd_hash_sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    })

    const loginOnly = await buildSnOwnerLoginClaims({ name: 'alice' })
    expect(loginOnly.pwd_hash_sha256).toBeUndefined()
    expect(loginOnly.jti).toMatch(/^[0-9a-f]{32}$/)
    expect(loginOnly.exp - loginOnly.iat).toBe(300)
    expect((await buildSnOwnerLoginClaims({ name: 'alice' })).jti).not.toBe(loginOnly.jti)
  })

  it('builds owner login claims on a plain-http page, which has no crypto.subtle', async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'crypto')!
    const { webcrypto } = await import('node:crypto')
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: { getRandomValues: (bytes: Uint8Array) => webcrypto.getRandomValues(bytes) },
    })
    try {
      const claims = await buildSnOwnerLoginClaims({ name: 'alice', pwdHash: 'abc' })
      expect(claims.pwd_hash_sha256).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
      expect(claims.jti).toMatch(/^[0-9a-f]{32}$/)
    } finally {
      Object.defineProperty(globalThis, 'crypto', original)
    }
  })
})

describe('SnClient AuthDB DNS RRsets', () => {
  it('uses the shared mutation request and exposes revision-aware responses', async () => {
    const fetcher = snFetcher((method) => {
      if (method === 'user.add_dns_record') {
        return { code: 0, device_name: 'ood1', revision: 41, changed: true }
      }
      if (method === 'user.remove_dns_record') {
        return { code: 0, revision: 42, changed: false }
      }
      return {
        code: 0,
        items: [{ name: '_acme-challenge.alice.web3.sn.example', record_type: 'TXT', ttl: 600, values: ['a'], revision: 41 }],
      }
    })
    const client = new SnClient('https://sn.example', 'token', { fetcher })

    const added = await client.addDnsRecord({
      device_did: 'did:dev:abc',
      domain: '_acme-challenge.alice.web3.sn.example',
      record_type: 'TXT',
      record: 'challenge-a',
      ttl: 600,
    })
    const removed = await client.removeDnsRecord({
      device_did: 'did:dev:abc',
      domain: '_acme-challenge.alice.web3.sn.example',
      record_type: 'TXT',
    })
    const listed = await client.listDnsRecords()

    expect(added).toMatchObject({ revision: 41, changed: true })
    expect(removed).toMatchObject({ revision: 42, changed: false })
    expect(listed.items[0]).toMatchObject({ name: '_acme-challenge.alice.web3.sn.example', values: ['a'] })
    expect(requestBody(fetcher, 0).params).toEqual({
      device_did: 'did:dev:abc',
      domain: '_acme-challenge.alice.web3.sn.example',
      record_type: 'TXT',
      record: 'challenge-a',
      ttl: 600,
    })
    expect(requestBody(fetcher, 1).params).toEqual({
      device_did: 'did:dev:abc',
      domain: '_acme-challenge.alice.web3.sn.example',
      record_type: 'TXT',
    })
  })
})

describe('SnClient device serialization', () => {
  it('device.list serializes documented values like the Rust client', async () => {
    const fetcher = snFetcher((method) => {
      expect(method).toBe('device.list')
      return { code: 0, items: [] }
    })
    const client = new SnClient('https://sn.example', null, { fetcher })

    await client.listDevicesOnline({ state: 'stale', offset: 10, limit: 20 })
    expect(requestBody(fetcher).params).toEqual({ state: 'stale', offset: 10, limit: 20 })

    await client.listDevicesOnline()
    expect(requestBody(fetcher, 1).params).toEqual({})
  })

  it('device online reports omit absent optional fields', async () => {
    const fetcher = snFetcher(() => ({ code: 0 }))
    const client = new SnClient('https://sn.example', null, { fetcher })

    await client.updateDeviceOnline({
      device_name: 'ood1',
      device_ip: '203.0.113.10',
      device_info: { hostname: 'ood1' },
    })
    expect(requestBody(fetcher).params).toEqual({
      device_name: 'ood1',
      device_ip: '203.0.113.10',
      device_info: { hostname: 'ood1' },
    })

    await client.registerDeviceOnline({
      device_name: 'ood1',
      device_did: 'did:dev:abc',
      device_ip: '203.0.113.10',
      device_info: { hostname: 'ood1' },
      endpoints: [
        {
          endpoint_id: 'rtcp-public-1',
          protocol: 'rtcp',
          host: '203.0.113.10',
          port: 8080,
          scope: 'public',
          priority: 100,
          source: 'device_report',
          expires_at: null,
        },
      ],
      ttl: 300,
    })
    expect(requestBody(fetcher, 1)).toMatchObject({
      method: 'device.register',
      params: {
        device_did: 'did:dev:abc',
        endpoints: [{ endpoint_id: 'rtcp-public-1', protocol: 'rtcp', port: 8080, expires_at: null }],
        ttl: 300,
      },
    })
  })

  it('resolve_ood queries are anonymous single-field requests', async () => {
    const fetcher = snFetcher((method) => {
      expect(method.startsWith('deviceinfo.resolve_ood_by_')).toBe(true)
      return {
        did_hostname: 'ood1.alice',
        canonical_device_id: 'did:dev:canonical',
        owner_id: 'alice',
        self_cert: false,
        state: 'active',
      }
    })
    const client = new SnClient('https://sn.example', null, { fetcher })

    const byDid = await client.resolveOodByDid('did:dev:abc')
    expect(byDid.state).toBe('active')
    expect(byDid.canonical_device_id).toBe('did:dev:canonical')
    expect(requestBody(fetcher, 0).params).toEqual({ source_device_id: 'did:dev:abc' })

    await client.resolveOodByHostname('ood1.alice.web3.sn.example')
    expect(requestBody(fetcher, 1).params).toEqual({ dest_host: 'ood1.alice.web3.sn.example' })
  })
})

describe('SnClient bns-proxy requests', () => {
  it('publish_dns_txt sends only the fields relevant to the mode', async () => {
    const fetcher = snFetcher((method) => {
      expect(method).toBe('bns.publish_dns_txt')
      return { code: 0, request_id: 'x', operation: 'publish_dns_txt', name: 'alice', status: 'submitted', reused: false }
    })
    const client = new SnClient('https://sn.example', null, { fetcher })

    await client.publishDnsTxt({ name: 'alice', mode: 'add', value: 'pkx=abc', ttl: 300 })
    expect(requestBody(fetcher, 0).params).toEqual({ name: 'alice', mode: 'add', value: 'pkx=abc', ttl: 300 })

    // ttl/records are irrelevant to mode=remove and must stay unsent.
    await client.publishDnsTxt({ name: 'alice', mode: 'remove', value: 'pkx=abc', ttl: 300, records: [] })
    expect(requestBody(fetcher, 1).params).toEqual({ name: 'alice', mode: 'remove', value: 'pkx=abc' })

    // Same wire fixture as the Rust bns_and_device_requests_serialize_documented_values test.
    await client.publishDnsTxt({ name: 'alice', mode: 'replace', records: [{ ttl: 300, value: 'hello' }] })
    expect(requestBody(fetcher, 2).params).toEqual({
      name: 'alice',
      mode: 'replace',
      records: [{ ttl: 300, value: 'hello' }],
    })

    await client.publishDnsTxt({ name: 'alice', mode: 'replace', records: [{ value: 'no-ttl' }], request_id: 'req-1' })
    expect(requestBody(fetcher, 3).params).toEqual({
      name: 'alice',
      mode: 'replace',
      request_id: 'req-1',
      records: [{ value: 'no-ttl' }],
    })
  })

  it('rejects invalid publish_dns_txt combinations locally', async () => {
    const fetcher = snFetcher(() => ({ code: 0 }))
    const client = new SnClient('https://sn.example', null, { fetcher })

    await expect(client.publishDnsTxt({ name: 'alice', mode: 'add' })).rejects.toMatchObject({
      name: 'SnClientError',
      kind: 'validation',
    })
    await expect(client.publishDnsTxt({ name: 'alice', mode: 'remove' })).rejects.toMatchObject({
      kind: 'validation',
    })
    await expect(client.publishDnsTxt({ name: 'alice', mode: 'replace' })).rejects.toMatchObject({
      kind: 'validation',
    })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('sends object or compact JWT publish_document content without re-encoding', async () => {
    const fetcher = snFetcher(() => ({ code: 0 }))
    const client = new SnClient('https://sn.example', null, { fetcher })

    await expect(
      client.publishDocument({ name: 'alice', doc_type: 'zone', document: [1, 2] as never }),
    ).rejects.toMatchObject({ kind: 'validation' })
    expect(fetcher).not.toHaveBeenCalled()

    await client.publishDocument({ name: 'alice', doc_type: 'zone', document: { gateway: 'ood1' } })
    expect(requestBody(fetcher).params).toEqual({
      name: 'alice',
      doc_type: 'zone',
      document: { gateway: 'ood1' },
    })

    const zoneJwt = 'eyJhbGciOiJFZERTQSJ9.eyJpZCI6ImRpZDpibnM6YWxpY2UifQ.signature'
    await client.publishDocument({
      name: 'alice',
      doc_type: 'zone',
      document: zoneJwt,
      request_id: 'zone-jwt-1',
    })
    expect(requestBody(fetcher, 1).params).toEqual({
      name: 'alice',
      doc_type: 'zone',
      document: zoneJwt,
      request_id: 'zone-jwt-1',
    })
    expect(typeof requestBody(fetcher, 1).params.document).toBe('string')

    await expect(
      client.publishDocument({ name: 'alice', doc_type: 'owner', document: zoneJwt }),
    ).rejects.toMatchObject({ kind: 'validation' })
  })
})

describe('SN error mapping', () => {
  it('exposes the registration email error codes', () => {
    expect(SN_ERROR_CODES.invalid_email).toBe(1028)
    expect(SN_ERROR_CODES.email_already_bound).toBe(1029)
  })

  it('parses [SN:code:name] tagged business errors', async () => {
    const fetcher = snErrorFetcher('Parse Request Error: [SN:1002:username_already_exists] username alice already exists')
    const client = new SnClient('https://sn.example', null, { fetcher })

    const error = await captureError(client.checkUsername('alice'))
    expect(error.kind).toBe('sn')
    expect(error.code).toBe(SN_ERROR_CODES.username_already_exists)
    expect(error.codeName).toBe('username_already_exists')
    expect(error.isSnError('username_already_exists')).toBe(true)
    expect(error.detail).toBe('username alice already exists')
    expect(error.message).toContain('auth.check_username failed:')
  })

  it('exposes the domain_proof_failed JSON detail', async () => {
    const proof = {
      domain: 'home.alice.example.com',
      pkx_record_name: '_pkx.home.alice.example.com',
      pkx: 'PKX(abc)',
      retryable: true,
      reason: 'expected PKX TXT record not found',
    }
    const fetcher = snErrorFetcher(`Parse Request Error: [SN:1016:domain_proof_failed] ${JSON.stringify(proof)}`)
    const client = new SnClient('https://sn.example', null, { fetcher })

    const error = await captureError(client.bindDomain('home.alice.example.com'))
    expect(error.code).toBe(1016)
    expect(error.domainProofInfo()).toEqual(proof)
    expect(error.bnsWriteInfo()).toBeNull()
  })

  it('exposes the bns write failure JSON detail', async () => {
    const info = { bns_code: 'NAME_ALREADY_EXISTS', expected: null, actual: null, message: 'name `alice` already exists' }
    const fetcher = snErrorFetcher(`Failed due to reason: [SN:1024:bns_name_already_exists] ${JSON.stringify(info)}`)
    const client = new SnClient('https://sn.example', null, { fetcher })

    const error = await captureError(
      client.publishDocument({ name: 'alice', doc_type: 'zone', document: {} }),
    )
    expect(error.isSnError('bns_name_already_exists')).toBe(true)
    expect(error.bnsWriteInfo()).toEqual(info)
    expect(error.domainProofInfo()).toBeNull()
  })

  it('maps untagged kRPC failures to transport errors', async () => {
    const fetcher = snErrorFetcher('Unknown method: auth.check_username')
    const client = new SnClient('https://sn.example', null, { fetcher })

    const error = await captureError(client.checkUsername('alice'))
    expect(error.kind).toBe('transport')
    expect(error.code).toBeNull()
    expect(error.codeName).toBeNull()
  })
})

describe('generateSnDeviceToken', () => {
  it('signs sub/iss/aud/exp claims with the device key', async () => {
    const { privateKeyPem, publicKeyJwk } = await generateEd25519KeyPair()
    const before = Math.floor(Date.now() / 1000)
    const token = await generateSnDeviceToken('did:dev:device-x', 'did:bns:ood1.alice', privateKeyPem)

    expect(decodeJwtHeaderWithoutVerify(token)).toEqual({ alg: 'EdDSA' })
    const claims = await verifyJwtEdDSA(token, publicKeyJwk)
    expect(claims.sub).toBe('did:dev:device-x')
    expect(claims.iss).toBe('did:bns:ood1.alice')
    expect(claims.aud).toBe(SN_DEVICE_TOKEN_AUD)
    expect(claims.exp).toBeGreaterThanOrEqual(before + 600)
    expect(claims.exp).toBeLessThanOrEqual(before + 602)

    const shortLived = await generateSnDeviceToken('did:dev:device-x', 'did:bns:ood1.alice', privateKeyPem, 60)
    const shortClaims = await verifyJwtEdDSA(shortLived, publicKeyJwk)
    expect(shortClaims.exp).toBeLessThanOrEqual(before + 62)
  })
})
