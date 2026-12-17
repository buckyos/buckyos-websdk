import './setup.ts'
import { namelib, parseSessionTokenClaims } from 'buckyos'
import {
  authenticatedSession,
  AuthenticationSession,
  type AuthenticationTransport,
} from '../core/auth.ts'
import { ToolError } from '../core/errors.ts'
import { resolveIdentityMaterial, scanIdentityCandidates } from '../core/identity.ts'
import { pem, writeIdentity } from './identity_fixture.ts'
import { assert, assertEquals, assertRejects, jwt, testConfig } from './test_helpers.ts'

const noPassword = {
  loginByPassword: () => Promise.reject(new Error('unexpected password login')),
  sudoByPassword: () => Promise.reject(new Error('unexpected password confirmation')),
}

Deno.test('external session keeps token appid and principal', () => {
  const token = jwt({
    sub: 'alice',
    appid: 'jarvis',
    app_instance_id: 'jarvis@alice',
    exp: Math.floor(Date.now() / 1_000) + 600,
  })
  const session = authenticatedSession(token, 'session-token', false)
  assertEquals(session.principal.id, 'alice')
  assertEquals(session.principal.appId, 'jarvis')
  assertEquals(session.principal.appInstanceId, 'jarvis@alice')
  assertEquals(session.renewable, false)
})

Deno.test('expired external session returns stable SESSION_EXPIRED', async () => {
  const token = jwt({
    sub: 'alice',
    appid: 'jarvis',
    exp: Math.floor(Date.now() / 1_000) - 1,
  })
  await assertRejects(
    () => authenticatedSession(token, 'session-token', false),
    'SESSION_EXPIRED',
  )
})

Deno.test('session token file is reread on reconnect', async () => {
  const root = await Deno.makeTempDir()
  try {
    const path = `${root}/token.jwt`
    const first = jwt({ sub: 'alice', appid: 'jarvis', exp: Math.floor(Date.now() / 1_000) + 600 })
    const second = jwt({ sub: 'bob', appid: 'jarvis', exp: Math.floor(Date.now() / 1_000) + 600 })
    await Deno.writeTextFile(path, first)
    const authentication = new AuthenticationSession(
      testConfig({ configDir: root, sessionTokenFile: path }),
      {},
    )
    assertEquals((await authentication.connect()).principal.id, 'alice')
    await Deno.writeTextFile(path, second)
    assertEquals((await authentication.reconnect()).principal.id, 'bob')
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('operations identity login does not depend on developer mode', async () => {
  const root = await Deno.makeTempDir()
  try {
    const publicRoot = `${root}/.buckyos/local/identity`
    const securityRoot = `${root}/.buckyos/security`
    const did = 'did:bns:alice'
    const directory = namelib.DID.fromStr(did).toFilename()
    await Deno.mkdir(`${publicRoot}/${directory}`, { recursive: true })
    await Deno.mkdir(`${securityRoot}/${directory}`, { recursive: true })
    await Deno.writeTextFile(
      `${publicRoot}/${directory}/did.json`,
      JSON.stringify({ id: did, name: 'alice' }),
    )
    const keyPair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey))
    await Deno.writeTextFile(
      `${securityRoot}/${directory}/authentication.private.pem`,
      pem(pkcs8),
    )

    let exchangedJwt = ''
    let exchangedTarget: unknown
    const finalToken = jwt({
      sub: 'alice',
      appid: 'buckycli',
      iss: 'verify-hub',
      exp: Math.floor(Date.now() / 1_000) + 600,
    })
    const transport: AuthenticationTransport = {
      loginByJwt: (_url, loginJwt, target) => {
        exchangedJwt = loginJwt
        exchangedTarget = target
        return Promise.resolve(finalToken)
      },
      ...noPassword,
    }
    const authentication = new AuthenticationSession(
      testConfig({
        configDir: root,
        identity: did,
        nonInteractive: true,
      }),
      { HOME: root },
      {
        transport,
        readDevelopmentMode: () => {
          throw new Error('operations identity must not read developer mode')
        },
      },
    )
    const session = await authentication.connect()
    assertEquals(session.principal.authentication, 'identity')
    assertEquals(session.principal.appId, 'buckycli')
    assert(exchangedJwt.length > 0)
    const claims = parseSessionTokenClaims(exchangedJwt)
    assertEquals(claims?.sub, 'alice')
    assertEquals(claims?.iss, 'alice')
    assertEquals(claims?.appid, 'buckycli')
    assertEquals(Number(claims?.exp) - Number(claims?.session), 60)
    assertEquals(exchangedTarget, { kind: 'system', service_id: 'buckycli' })
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('device identity login uses the buckycli system auth target', async () => {
  const root = await Deno.makeTempDir()
  try {
    const publicRoot = `${root}/identity`
    const securityRoot = `${root}/security`
    const did = 'did:web:ood1.test.example.com'
    const directory = namelib.DID.fromStr(did).toFilename()
    await Deno.mkdir(`${publicRoot}/${directory}`, { recursive: true })
    await Deno.mkdir(`${securityRoot}/${directory}`, { recursive: true })
    await Deno.writeTextFile(
      `${publicRoot}/${directory}/did.json`,
      JSON.stringify({
        id: did,
        name: 'ood1',
        device_type: 'ood',
        zone_did: 'did:web:test.example.com',
      }),
    )
    const keyPair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey))
    await Deno.writeTextFile(
      `${securityRoot}/${directory}/authentication.private.pem`,
      pem(pkcs8),
    )

    let exchangedTarget: unknown
    let assertion: ReturnType<typeof parseSessionTokenClaims> = null
    const finalToken = jwt({
      sub: 'ood1',
      appid: 'buckycli',
      iss: 'verify-hub',
      exp: Math.floor(Date.now() / 1_000) + 600,
    })
    const transport: AuthenticationTransport = {
      loginByJwt: (_url, loginJwt, target) => {
        exchangedTarget = target
        assertion = parseSessionTokenClaims(loginJwt)
        return Promise.resolve(finalToken)
      },
      ...noPassword,
    }
    const authentication = new AuthenticationSession(
      testConfig({
        configDir: root,
        identity: did,
        identityRoot: publicRoot,
        securityRoot,
        nonInteractive: true,
        implicitDeviceIdentity: {
          did,
          name: 'ood1',
          zoneDid: 'did:web:test.example.com',
          buckyosRoot: root,
          nodeIdentityPath: `${root}/etc/node_identity.json`,
          publicRoot,
          securityRoot,
        },
      }),
      {},
      { transport },
    )

    await authentication.connect()
    assertEquals(exchangedTarget, {
      kind: 'system',
      service_id: 'buckycli',
    })
    assertEquals(Number(assertion!.exp) - Number(assertion!.session), 600)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('implicit identities use a stable order and rotate only on an authentication rejection', async () => {
  const root = await Deno.makeTempDir()
  try {
    await writeIdentity(root, 'did:bns:bob', 'bob')
    await writeIdentity(root, 'did:bns:alice', 'alice')
    const attempts: string[] = []
    const finalToken = jwt({
      sub: 'bob',
      appid: 'buckycli',
      exp: Math.floor(Date.now() / 1_000) + 600,
    })
    const transport: AuthenticationTransport = {
      loginByJwt: (_url, loginJwt) => {
        const identity = String(parseSessionTokenClaims(loginJwt)?.sub)
        attempts.push(identity)
        if (identity === 'alice') {
          return Promise.reject(
            new ToolError('IDENTITY_KIND_NOT_ACCEPTED', 'developer identity is disabled', 3),
          )
        }
        return Promise.resolve(finalToken)
      },
      ...noPassword,
    }
    const authentication = new AuthenticationSession(
      testConfig({ configDir: root, identity: undefined, nonInteractive: true }),
      { HOME: root },
      {
        transport,
        readDevelopmentMode: () => {
          throw new Error('successful operations identity scan must not read developer mode')
        },
      },
    )
    assertEquals((await authentication.connect()).principal.id, 'bob')
    assertEquals(attempts, ['alice', 'bob'])
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('automatic discovery reaches .buckycli only after developer mode is enabled', async () => {
  const root = await Deno.makeTempDir()
  try {
    await writeIdentity(root, 'did:bns:alice', 'alice')
    await writeIdentity(root, 'did:bns:bob', 'bob', '.buckycli')
    const attempts: string[] = []
    let developmentModeReads = 0
    const finalToken = jwt({
      sub: 'bob',
      appid: 'buckycli',
      exp: Math.floor(Date.now() / 1_000) + 600,
    })
    const transport: AuthenticationTransport = {
      loginByJwt: (_url, loginJwt) => {
        const identity = String(parseSessionTokenClaims(loginJwt)?.sub)
        attempts.push(identity)
        if (identity === 'alice') {
          return Promise.reject(
            new ToolError('AUTHENTICATION_REJECTED', 'operations identity was rejected', 3),
          )
        }
        return Promise.resolve(finalToken)
      },
      ...noPassword,
    }
    const authentication = new AuthenticationSession(
      testConfig({ identity: undefined, nonInteractive: true }),
      { HOME: root },
      {
        transport,
        readDevelopmentMode: () => {
          developmentModeReads += 1
          return developerMode(true)()
        },
      },
    )

    assertEquals((await authentication.connect()).principal.id, 'bob')
    assertEquals(attempts, ['alice', 'bob'])
    assertEquals(developmentModeReads, 1)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('an explicit identity never falls back to another candidate', async () => {
  const root = await Deno.makeTempDir()
  try {
    await writeIdentity(root, 'did:bns:alice', 'alice')
    await writeIdentity(root, 'did:bns:bob', 'bob')
    const attempts: string[] = []
    const transport: AuthenticationTransport = {
      loginByJwt: (_url, loginJwt) => {
        attempts.push(String(parseSessionTokenClaims(loginJwt)?.sub))
        return Promise.reject(
          new ToolError('AUTHENTICATION_REJECTED', 'identity was rejected', 3),
        )
      },
      ...noPassword,
    }
    const authentication = new AuthenticationSession(
      testConfig({ configDir: root, identity: 'did:bns:alice', nonInteractive: true }),
      { HOME: root },
      { transport, readDevelopmentMode: developerMode(true) },
    )
    await assertRejects(() => authentication.connect(), 'AUTHENTICATION_REJECTED')
    assertEquals(attempts, ['alice'])
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('explicit developer identity is rejected before login when developer mode is disabled', async () => {
  const root = await Deno.makeTempDir()
  try {
    await writeIdentity(root, 'did:bns:alice', 'alice', '.buckycli')
    let loginAttempted = false
    const transport: AuthenticationTransport = {
      loginByJwt: () => {
        loginAttempted = true
        return Promise.reject(new Error('unexpected JWT login'))
      },
      ...noPassword,
    }
    const authentication = new AuthenticationSession(
      testConfig({ identity: 'did:bns:alice', nonInteractive: true }),
      { HOME: root },
      { transport, readDevelopmentMode: developerMode(false) },
    )

    await assertRejects(() => authentication.connect(), 'DEVELOPER_IDENTITY_DISABLED')
    assertEquals(loginAttempted, false)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('unverifiable developer mode fails closed for an explicit identity', async () => {
  const root = await Deno.makeTempDir()
  try {
    const authentication = new AuthenticationSession(
      testConfig({ identity: 'did:bns:alice', nonInteractive: true }),
      { HOME: root },
      {
        readDevelopmentMode: () =>
          Promise.resolve({ state: 'unavailable', reason: 'invalid response' }),
      },
    )

    await assertRejects(() => authentication.connect(), 'DEVELOPER_MODE_UNAVAILABLE')
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('implicit developer identities are not scanned when developer mode is disabled', async () => {
  const root = await Deno.makeTempDir()
  try {
    await writeIdentity(root, 'did:bns:alice', 'alice', '.buckycli')
    let loginAttempted = false
    const transport: AuthenticationTransport = {
      loginByJwt: () => {
        loginAttempted = true
        return Promise.reject(new Error('unexpected JWT login'))
      },
      ...noPassword,
    }
    const authentication = new AuthenticationSession(
      testConfig({ identity: undefined, nonInteractive: true }),
      { HOME: root },
      { transport, readDevelopmentMode: developerMode(false) },
    )

    await assertRejects(() => authentication.connect(), 'AUTH_REQUIRED')
    assertEquals(loginAttempted, false)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('developer identity renewal rechecks developer mode and fails closed', async () => {
  const root = await Deno.makeTempDir()
  try {
    await writeIdentity(root, 'did:bns:alice', 'alice', '.buckycli')
    const now = 1_800_000_000_000
    const finalToken = jwt({
      sub: 'alice',
      appid: 'buckycli',
      exp: Math.floor(now / 1_000) + 10,
    })
    let developmentModeReads = 0
    const authentication = new AuthenticationSession(
      testConfig({ identity: 'did:bns:alice', nonInteractive: true }),
      { HOME: root },
      {
        now: () => now,
        transport: {
          loginByJwt: () => Promise.resolve(finalToken),
          ...noPassword,
        },
        readDevelopmentMode: () => {
          developmentModeReads += 1
          return developerMode(developmentModeReads === 1)()
        },
      },
    )

    await authentication.connect()
    await assertRejects(() => authentication.ensureValid(), 'DEVELOPER_IDENTITY_DISABLED')
    assertEquals(developmentModeReads, 2)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('operations identity renewal does not recheck developer mode', async () => {
  const root = await Deno.makeTempDir()
  try {
    await writeIdentity(root, 'did:bns:alice', 'alice')
    const now = 1_800_000_000_000
    const finalToken = jwt({
      sub: 'alice',
      appid: 'buckycli',
      exp: Math.floor(now / 1_000) + 10,
    })
    let developmentModeReads = 0
    const authentication = new AuthenticationSession(
      testConfig({ identity: 'did:bns:alice', nonInteractive: true }),
      { HOME: root },
      {
        now: () => now,
        transport: {
          loginByJwt: () => Promise.resolve(finalToken),
          ...noPassword,
        },
        readDevelopmentMode: () => {
          developmentModeReads += 1
          return Promise.resolve({ state: 'unavailable', reason: 'control panel unavailable' })
        },
      },
    )

    await authentication.connect()
    await authentication.ensureValid()
    assertEquals(developmentModeReads, 0)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('implicit identity rotation stops on non-authentication errors', async () => {
  const root = await Deno.makeTempDir()
  try {
    await writeIdentity(root, 'did:bns:alice', 'alice')
    await writeIdentity(root, 'did:bns:bob', 'bob')
    const attempts: string[] = []
    const transport: AuthenticationTransport = {
      loginByJwt: (_url, loginJwt) => {
        attempts.push(String(parseSessionTokenClaims(loginJwt)?.sub))
        return Promise.reject(new ToolError('SERVICE_UNAVAILABLE', 'network unavailable', 5, true))
      },
      ...noPassword,
    }
    const authentication = new AuthenticationSession(
      testConfig({ configDir: root, identity: undefined, nonInteractive: true }),
      { HOME: root },
      { transport, readDevelopmentMode: developerMode(true) },
    )
    await assertRejects(() => authentication.connect(), 'SERVICE_UNAVAILABLE')
    assertEquals(attempts, ['alice'])
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('a private key session is replaced by a new assertion, never refreshed', async () => {
  const root = await Deno.makeTempDir()
  const fetcher = globalThis.fetch
  try {
    await writeIdentity(root, 'did:bns:alice', 'alice')
    let now = 1_800_000_000_000
    const requests: Array<{ method: string; params: Record<string, unknown> }> = []
    globalThis.fetch = (_url, init) => {
      const request = JSON.parse(String(init?.body))
      requests.push(request)
      const session_token = jwt({
        sub: 'alice',
        appid: 'buckycli',
        principal_kind: 'user',
        target_kind: 'system',
        auth_method: 'assertion',
        jti: String(requests.length),
        exp: Math.floor(now / 1_000) + 180,
      })
      return Promise.resolve(
        Response.json({ result: { session_token, refresh_token: '' }, sys: request.sys }),
      )
    }
    const authentication = new AuthenticationSession(
      testConfig({ identity: 'alice' }),
      { HOME: root },
      { now: () => now },
    )
    const first = await authentication.connect()
    const status = authentication.status()
    assertEquals(
      [status.principal_kind, status.target_kind, status.auth_method, status.sudo, status.renewal],
      ['user', 'system', 'assertion', false, 'new-assertion'],
    )
    assert(!JSON.stringify(status).includes(first.token), 'no credential is shown')
    now += 164_000
    assertEquals((await authentication.ensureValid()).token, first.token)
    now += 1_000
    assert((await authentication.ensureValid()).token !== first.token)
    assertEquals(requests.map((request) => request.method), ['login_by_jwt', 'login_by_jwt'])
    const jtis = requests.map((request) => parseSessionTokenClaims(String(request.params.jwt))?.jti)
    assert(jtis[0] && jtis[1] && jtis[0] !== jtis[1], 'each login signs its own assertion')
    assertEquals(await authentication.sudo(() => ({ timeoutMs: 1_000 })), undefined)
    assertEquals(requests.length, 2)
  } finally {
    globalThis.fetch = fetcher
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('a failed renewal ends there: no other account or way to sign in is tried', async () => {
  const root = await Deno.makeTempDir()
  try {
    await writeIdentity(root, 'did:bns:alice', 'alice')
    await writeIdentity(root, 'did:bns:bob', 'bob')
    const now = 1_800_000_000_000
    const subjects: string[] = []
    const authentication = new AuthenticationSession(
      testConfig({ identity: undefined, nonInteractive: false }),
      { HOME: root },
      {
        now: () => now,
        transport: {
          loginByJwt: (_url, loginJwt) => {
            subjects.push(String(parseSessionTokenClaims(loginJwt)?.sub))
            return subjects.length === 1
              ? Promise.resolve(
                jwt({ sub: 'alice', appid: 'buckycli', exp: Math.floor(now / 1_000) + 10 }),
              )
              : Promise.reject(new ToolError('AUTHENTICATION_REJECTED', 'account disabled', 3))
          },
          ...noPassword,
        },
        readDevelopmentMode: developerMode(true),
      },
    )
    await authentication.connect()
    await assertRejects(() => authentication.ensureValid(), 'AUTHENTICATION_REJECTED')
    assertEquals(subjects, ['alice', 'alice'])
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('an outside session that expires is reported, not replaced', async () => {
  let now = 1_800_000_000_000
  const token = jwt({ sub: 'alice', appid: 'control-panel', exp: now / 1_000 + 60 })
  const authentication = new AuthenticationSession(
    testConfig({ sessionToken: token, nonInteractive: false }),
    {},
    {
      now: () => now,
      transport: { loginByJwt: () => Promise.reject(new Error('unexpected login')), ...noPassword },
    },
  )
  await authentication.connect()
  assertEquals(await authentication.sudo(() => ({ timeoutMs: 1_000 })), undefined)
  now += 60_000
  await assertRejects(() => authentication.ensureValid(), 'SESSION_EXPIRED')
})

Deno.test('a user identity without an account name says so and is passed over by a scan', async () => {
  const root = await Deno.makeTempDir()
  try {
    const did = 'did:bns:alice'
    await writeIdentity(root, did, '')
    const config = testConfig({ identity: did })
    await assertRejects(
      () => resolveIdentityMaterial(did, config, { HOME: root }),
      'IDENTITY_NAME_MISSING',
    )
    const scan = await scanIdentityCandidates(testConfig(), { HOME: root })
    assertEquals(scan.candidates, [])
    assertEquals(scan.skipped.map((entry) => [entry.identity, entry.reason]), [
      [did, 'name-missing'],
    ])
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('password login is a Control Panel session, confirmed once per request', async () => {
  const fetcher = globalThis.fetch
  const now = 1_800_000_000_000
  const requests: Array<{ method: string; params: Record<string, unknown> }> = []
  const passwords = ['secret', 'secret', 'wrong', 'secret', 'secret', 'secret', 'secret']
  const prompts: string[] = []
  let sudoClaims: Record<string, unknown> = {}
  try {
    globalThis.fetch = (_url, init) => {
      const request = JSON.parse(String(init?.body))
      requests.push(request)
      const sudo = request.method === 'sudo_by_password'
      if (sudo && sudoClaims.refused) {
        return Promise.resolve(Response.json({ error: 'Invalid password', sys: request.sys }))
      }
      const session_token = jwt({
        sub: 'alice',
        appid: 'control-panel',
        principal_kind: 'user',
        target_kind: 'system',
        auth_method: 'password',
        exp: now / 1_000 + (sudo ? 180 : 900),
        ...(sudo ? { sudo: true, ...sudoClaims } : {}),
      })
      return Promise.resolve(
        Response.json({
          result: sudo ? { session_token } : { session_token, refresh_token: 'refresh' },
          sys: request.sys,
        }),
      )
    }
    const authentication = new AuthenticationSession(
      testConfig({ nonInteractive: false }),
      {},
      {
        now: () => now,
        readDevelopmentMode: developerMode(false),
        readUsername: () => Promise.resolve('alice'),
        readPassword: (prompt) => {
          prompts.push(prompt)
          return Promise.resolve(passwords.shift()!)
        },
      },
    )
    const session = await authentication.connect()
    assertEquals(requests[0].method, 'login_by_password')
    const target = { kind: 'system', service_id: 'control-panel' }
    assertEquals(requests[0].params.target, target)
    assertEquals(authentication.status().renewal, 'ask-password')

    const remaining = () => ({ timeoutMs: 1_000 })
    const sudo = await authentication.sudo(remaining)
    assert(sudo && sudo !== session.token)
    const confirmation = requests[1]
    assertEquals(confirmation.method, 'sudo_by_password')
    assertEquals(confirmation.params.username, 'alice')
    assertEquals(confirmation.params.target, target)
    assertEquals(confirmation.params.expires_in_secs, 180)
    assert(prompts[1].includes('alice'), prompts[1])
    assert(!JSON.stringify(requests).includes('secret'), 'only the digest is sent')
    assertEquals(authentication.current().token, session.token)
    assertEquals(authentication.status().sudo, false)

    sudoClaims = { refused: true }
    await assertRejects(() => authentication.sudo(remaining))
    for (
      const claims of [
        { sub: 'bob' },
        { appid: 'buckycli' },
        { sudo: undefined },
        { exp: now / 1_000 + 3_600 },
      ]
    ) {
      sudoClaims = claims
      await assertRejects(() => authentication.sudo(remaining), 'INVALID_SUDO_SESSION')
    }
    assertEquals(requests.length, 7)
    assertEquals(authentication.current().token, session.token)
  } finally {
    globalThis.fetch = fetcher
  }
})

Deno.test('a confirmation canceled at the prompt asks the server nothing', async () => {
  const now = 1_800_000_000_000
  const canceled = new AbortController()
  const authentication = new AuthenticationSession(
    testConfig({ nonInteractive: false }),
    {},
    {
      now: () => now,
      transport: {
        ...noPassword,
        loginByJwt: () => Promise.reject(new Error('unexpected JWT login')),
        loginByPassword: () =>
          Promise.resolve(
            jwt({
              sub: 'alice',
              appid: 'control-panel',
              principal_kind: 'user',
              target_kind: 'system',
              exp: now / 1_000 + 900,
            }),
          ),
      },
      readDevelopmentMode: developerMode(false),
      readUsername: () => Promise.resolve('alice'),
      readPassword: (prompt) => {
        if (prompt.includes('confirm')) canceled.abort()
        return Promise.resolve('secret')
      },
    },
  )
  await authentication.connect()
  await assertRejects(
    () => authentication.sudo(() => ({ timeoutMs: 1_000, signal: canceled.signal })),
    'CANCELED',
  )
})

function developerMode(enabled: boolean) {
  return () =>
    Promise.resolve({
      state: enabled ? 'enabled' as const : 'disabled' as const,
      config: {
        schema_version: 1 as const,
        enabled,
        enabled_at: enabled ? 1 : null,
        enabled_by: enabled ? 'tester' : null,
      },
    })
}
