import { buckyos, parseSessionTokenClaims, VerifyHubClient } from 'buckyos/node'
import { type Environment, readEnvironment, type ResolvedConfig } from './config.ts'
import {
  type DevelopmentModeDecision,
  type DevelopmentModeReader,
  readTargetDevelopmentMode,
} from './development_mode.ts'
import { EXIT_AUTH, EXIT_TIMEOUT, sanitizeMessage, ToolError } from './errors.ts'
import {
  IDENTITY_CANDIDATE_LIMIT,
  IDENTITY_REJECTION_CODES,
  type IdentityCandidate,
  type IdentityMaterial,
  resolveIdentityMaterial,
  scanIdentityCandidates,
} from './identity.ts'
import { resolveServiceUrl, withDeadline } from './runtime.ts'
import { getHost } from '../runtime/host.ts'

export type AuthTarget =
  | { kind: 'app'; app_instance_id: string }
  | { kind: 'system'; service_id: string }

export type AuthenticationKind =
  | 'session-token'
  | 'session-token-file'
  | 'environment'
  | 'identity'
  | 'password'
  | 'mock'

export interface ResolvedPrincipal {
  id: string
  appId: string
  appInstanceId?: string
  /** `user`, `device`, `agent`…, and the sign-in the server recorded. Absent in a token that does not say. */
  principalKind?: string
  targetKind?: string
  authMethod?: string
  sudo?: boolean
  /** Where the credential came from, not what the server verified (`authMethod`). */
  authentication: AuthenticationKind
  tokenExpiresAt?: string
}

export interface AuthenticatedSession {
  token: string
  principal: ResolvedPrincipal
  claims: Record<string, unknown>
  /** The CLI can sign in again by itself or by asking. It holds no refresh token either way. */
  renewable: boolean
}

export interface AuthenticationTransport {
  loginByJwt(url: string, jwt: string, target: AuthTarget, timeoutMs: number): Promise<string>
  loginByPassword(
    url: string,
    username: string,
    password: string,
    target: AuthTarget,
    timeoutMs: number,
  ): Promise<string>
  sudoByPassword(
    url: string,
    username: string,
    password: string,
    target: AuthTarget,
    expiresInSecs: number,
  ): Promise<string>
}

export interface AuthenticationDependencies {
  transport?: AuthenticationTransport
  readPassword?: (prompt: string) => Promise<string>
  readUsername?: (prompt: string) => Promise<string>
  readDevelopmentMode?: DevelopmentModeReader
  now?: () => number
}

/** Read when a request starts: the time a person takes at a prompt is part of it. */
export interface RemainingTime {
  timeoutMs: number
  signal?: AbortSignal
}

export interface SessionController {
  readonly config: ResolvedConfig
  connect(): Promise<AuthenticatedSession>
  ensureValid(): Promise<AuthenticatedSession>
  reconnect(): Promise<AuthenticatedSession>
  current(): AuthenticatedSession
  status(): Record<string, unknown>
  /** A sudo token for one request, confirmed with the password of the signed-in user. It is returned, never kept.
   * undefined when this session is not a password sign-in: there is nothing to confirm with. */
  sudo?(remaining: () => RemainingTime): Promise<string | undefined>
}

const LOGIN_APP_ID = 'buckycli'
const KEY_LOGIN_TARGET: AuthTarget = { kind: 'system', service_id: LOGIN_APP_ID }
const PASSWORD_LOGIN_TARGET = { kind: 'system', service_id: 'control-panel' } as const
const USER_ASSERTION_TTL_SECONDS = 60
const DEVICE_ASSERTION_TTL_SECONDS = 10 * 60
const SUDO_SESSION_SECONDS = 180
const CLOCK_SKEW_SECONDS = 60
/** How a session is replaced when it expires. The server refreshes none of them for this command line. */
const RENEWALS: Partial<Record<AuthenticationKind, string>> = {
  identity: 'new-assertion',
  password: 'ask-password',
}

export class AuthenticationSession implements SessionController {
  readonly config: ResolvedConfig
  readonly #environment: Environment
  readonly #transport: AuthenticationTransport
  readonly #readPassword: (prompt: string) => Promise<string>
  readonly #readUsername: (prompt: string) => Promise<string>
  readonly #readDevelopmentMode: DevelopmentModeReader
  readonly #now: () => number
  #session?: AuthenticatedSession
  #acceptedIdentity?: IdentityMaterial
  #developmentMode?: DevelopmentModeDecision
  #identityAttempts: Array<{ identity: string; code: string; message: string }> = []

  constructor(
    config: ResolvedConfig,
    environment: Environment = readEnvironment(),
    dependencies: AuthenticationDependencies = {},
  ) {
    this.config = config
    this.#environment = environment
    this.#transport = dependencies.transport ?? new SdkAuthenticationTransport()
    this.#readPassword = dependencies.readPassword ?? readSecret
    this.#readUsername = dependencies.readUsername ?? readVisible
    this.#readDevelopmentMode = dependencies.readDevelopmentMode ?? readTargetDevelopmentMode
    this.#now = dependencies.now ?? Date.now
  }

  async connect(): Promise<AuthenticatedSession> {
    if (this.#session) return this.#session
    this.#session = await this.#authenticate(false)
    return this.#session
  }

  async ensureValid(): Promise<AuthenticatedSession> {
    const session = await this.connect()
    const exp = numberClaim(session.claims.exp)
    const nowSeconds = Math.floor(this.#now() / 1_000)
    if (exp === undefined || exp > nowSeconds + 15) return session
    if (!session.renewable) {
      throw new ToolError(
        'SESSION_EXPIRED',
        'the externally supplied session token has expired',
        EXIT_AUTH,
      )
    }
    this.#session = await this.#authenticate(true)
    return this.#session
  }

  async reconnect(): Promise<AuthenticatedSession> {
    this.#session = await this.#authenticate(true)
    return this.#session
  }

  current(): AuthenticatedSession {
    if (!this.#session) {
      throw new ToolError('AUTH_REQUIRED', 'session is not initialized', EXIT_AUTH)
    }
    return this.#session
  }

  status(): Record<string, unknown> {
    const session = this.current()
    const exp = numberClaim(session.claims.exp)
    const remainingSeconds = exp === undefined
      ? null
      : Math.max(0, exp - Math.floor(this.#now() / 1_000))
    return {
      authenticated: true,
      ...principalView(session.principal),
      renewable: session.renewable,
      renewal: RENEWALS[session.principal.authentication] ?? null,
      remaining_seconds: remainingSeconds,
      developer_mode: this.#developmentMode?.state ?? null,
      // an empty list would be all a table shows
      identity_attempts: this.#identityAttempts.length > 0 ? this.#identityAttempts : null,
    }
  }

  async sudo(remaining: () => RemainingTime): Promise<string | undefined> {
    const { principal } = this.current()
    if (principal.authentication !== 'password' || !isPasswordSession(principal)) return undefined
    const password = await this.#readPassword(
      `Password for ${principal.id}, to confirm this operation: `,
    )
    const { timeoutMs, signal } = remaining()
    if (signal?.aborted) throw new ToolError('CANCELED', 'operation canceled', EXIT_TIMEOUT)
    const token = await withDeadline(
      this.#transport.sudoByPassword(
        resolveServiceUrl(this.config, 'verify-hub'),
        principal.id,
        password,
        PASSWORD_LOGIN_TARGET,
        SUDO_SESSION_SECONDS,
      ),
      timeoutMs,
      signal,
    )
    const confirmed = authenticatedSession(token, 'password', false, this.#now())
    const exp = numberClaim(confirmed.claims.exp)
    const latest = Math.floor(this.#now() / 1_000) + SUDO_SESSION_SECONDS + CLOCK_SKEW_SECONDS
    if (
      confirmed.principal.id !== principal.id || !confirmed.principal.sudo ||
      !isPasswordSession(confirmed.principal) || exp === undefined || exp > latest
    ) {
      throw new ToolError(
        'INVALID_SUDO_SESSION',
        'verify-hub answered the confirmation with a session that is not a short sudo session of this user',
        EXIT_AUTH,
      )
    }
    return token
  }

  async #authenticate(reconnect: boolean): Promise<AuthenticatedSession> {
    if (this.config.sessionToken) {
      const source = this.config.sources.session_token === 'environment'
        ? 'environment'
        : 'session-token'
      return externalSession(this.config.sessionToken, source, this.#now())
    }

    if (this.config.sessionTokenFile) {
      let token: string
      try {
        token = (await getHost().readTextFile(this.config.sessionTokenFile)).trim()
      } catch (error) {
        throw new ToolError(
          'SESSION_TOKEN_FILE_ERROR',
          `failed to read session token file: ${
            error instanceof Error ? error.message : String(error)
          }`,
          EXIT_AUTH,
        )
      }
      if (!token) {
        throw new ToolError('INVALID_SESSION_TOKEN', 'session token file is empty', EXIT_AUTH)
      }
      return externalSession(token, 'session-token-file', this.#now())
    }

    const injected = this.#environment.BUCKYOS_APPCLIENT_SESSION_TOKEN?.trim()
    if (injected) return externalSession(injected, 'environment', this.#now())

    if (this.#acceptedIdentity) {
      if (this.#acceptedIdentity.source === 'buckycli-home') {
        await this.#requireDeveloperIdentityAccess()
      }
      return await this.#loginWithIdentity(this.#acceptedIdentity)
    }

    if (this.config.identity) {
      const material = await this.#resolveExplicitIdentity(this.config.identity)
      const session = await this.#loginWithIdentity(material)
      this.#acceptedIdentity = material
      return session
    }

    this.#identityAttempts = []
    const operations = await scanIdentityCandidates(this.config, this.#environment)
    const operationsSession = await this.#tryIdentityCandidates(operations.candidates)
    if (operationsSession) return operationsSession

    const developmentMode = await this.#checkDevelopmentMode()
    if (
      developmentMode.state === 'enabled' &&
      operations.candidates.length < IDENTITY_CANDIDATE_LIMIT
    ) {
      const operationsDids = new Set(
        operations.candidates.map((candidate) => candidate.material.did),
      )
      const developer = await scanIdentityCandidates(this.config, this.#environment, {
        includeOperations: false,
        includeDeveloper: true,
      })
      const remaining = IDENTITY_CANDIDATE_LIMIT - operations.candidates.length
      const candidates = developer.candidates.filter((candidate) =>
        !operationsDids.has(candidate.material.did)
      ).slice(0, remaining)
      const developerSession = await this.#tryIdentityCandidates(candidates)
      if (developerSession) return developerSession
    }
    if (this.#identityAttempts.length > 0) {
      throw new ToolError(
        'IDENTITY_CANDIDATES_REJECTED',
        `all ${this.#identityAttempts.length} identity candidates were rejected`,
        EXIT_AUTH,
        false,
        { attempts: this.#identityAttempts },
      )
    }

    if (this.config.nonInteractive) {
      throw new ToolError(
        'AUTH_REQUIRED',
        'no session token or usable identity is available in non-interactive mode',
        EXIT_AUTH,
      )
    }
    const username = this.config.identity?.startsWith('did:')
      ? await this.#readUsername('Username: ')
      : this.config.identity ?? await this.#readUsername('Username: ')
    if (!username.trim()) throw new ToolError('AUTH_REQUIRED', 'username is required', EXIT_AUTH)
    const password = await this.#readPassword(reconnect ? 'Password (reconnect): ' : 'Password: ')
    const token = await this.#transport.loginByPassword(
      resolveServiceUrl(this.config, 'verify-hub'),
      username.trim(),
      password,
      PASSWORD_LOGIN_TARGET,
      this.config.timeoutMs,
    )
    return authenticatedSession(token, 'password', true, this.#now())
  }

  async #resolveExplicitIdentity(selectedIdentity: string): Promise<IdentityMaterial> {
    if (this.config.implicitDeviceIdentity) {
      return await resolveIdentityMaterial(selectedIdentity, this.config, this.#environment)
    }

    try {
      return await resolveIdentityMaterial(selectedIdentity, this.config, this.#environment)
    } catch (error) {
      if (!(error instanceof ToolError) || error.code !== 'IDENTITY_NOT_FOUND') throw error
    }

    await this.#requireDeveloperIdentityAccess()
    return await resolveIdentityMaterial(selectedIdentity, this.config, this.#environment, {
      includeOperations: false,
      includeDeveloper: true,
    })
  }

  async #tryIdentityCandidates(
    candidates: readonly IdentityCandidate[],
  ): Promise<AuthenticatedSession | undefined> {
    for (const candidate of candidates) {
      try {
        const session = await this.#loginWithIdentity(candidate.material)
        this.#acceptedIdentity = candidate.material
        return session
      } catch (error) {
        if (!isIdentityRejection(error)) throw error
        this.#identityAttempts.push({
          identity: candidate.material.did,
          code: error.code,
          message: sanitizeMessage(error.message),
        })
      }
    }
    return undefined
  }

  async #loginWithIdentity(material: IdentityMaterial): Promise<AuthenticatedSession> {
    const loginJwt = await createLoginJwt(
      material.subject,
      material.issuer,
      material.privateKeyPem,
      this.#now(),
      material.principalKind === 'device'
        ? DEVICE_ASSERTION_TTL_SECONDS
        : USER_ASSERTION_TTL_SECONDS,
    )
    const token = await this.#transport.loginByJwt(
      resolveServiceUrl(this.config, 'verify-hub'),
      loginJwt,
      KEY_LOGIN_TARGET,
      this.config.timeoutMs,
    )
    return authenticatedSession(token, 'identity', true, this.#now())
  }

  async #checkDevelopmentMode(): Promise<DevelopmentModeDecision> {
    this.#developmentMode = await this.#readDevelopmentMode(this.config)
    return this.#developmentMode
  }

  async #requireDeveloperIdentityAccess(): Promise<void> {
    const decision = await this.#checkDevelopmentMode()
    if (decision.state === 'enabled') return
    this.#acceptedIdentity = undefined
    if (decision.state === 'disabled') {
      throw new ToolError(
        'DEVELOPER_IDENTITY_DISABLED',
        'the target Zone has developer mode disabled; local developer identities are unavailable',
        EXIT_AUTH,
      )
    }
    throw new ToolError(
      'DEVELOPER_MODE_UNAVAILABLE',
      'the target Zone developer-mode configuration could not be verified',
      EXIT_AUTH,
      true,
      { reason: sanitizeMessage(decision.reason) },
    )
  }
}

function isIdentityRejection(error: unknown): error is ToolError {
  return error instanceof ToolError && IDENTITY_REJECTION_CODES.includes(error.code)
}

export class SdkAuthenticationTransport implements AuthenticationTransport {
  async loginByJwt(
    url: string,
    jwt: string,
    target: AuthTarget,
    timeoutMs: number,
  ): Promise<string> {
    const client = new buckyos.kRPCClient(url)
    const response = await withLocalTimeout(
      new VerifyHubClient(client).loginByJwt({ jwt, target }),
      timeoutMs,
    )
    if (!response.session_token) throw new Error('verify-hub returned no session token')
    return response.session_token
  }

  async loginByPassword(
    url: string,
    username: string,
    password: string,
    target: AuthTarget,
    timeoutMs: number,
  ): Promise<string> {
    const { verifyHub, ...proof } = passwordProof(url, username, password)
    const response = await withLocalTimeout(
      verifyHub.loginByPassword({ ...proof, target }),
      timeoutMs,
    )
    if (!response.session_token) throw new Error('verify-hub returned no session token')
    return response.session_token
  }

  async sudoByPassword(
    url: string,
    username: string,
    password: string,
    target: AuthTarget,
    expiresInSecs: number,
  ): Promise<string> {
    const { verifyHub, ...proof } = passwordProof(url, username, password)
    const response = await verifyHub.sudoByPassword({
      ...proof,
      target,
      expires_in_secs: expiresInSecs,
    })
    if (!response.session_token) throw new Error('verify-hub returned no sudo session token')
    return response.session_token
  }
}

function passwordProof(url: string, username: string, password: string) {
  const verifyHub = new VerifyHubClient(new buckyos.kRPCClient(url))
  const nonce = Date.now()
  verifyHub.setSeq(nonce)
  const hash = buckyos.hashPassword as unknown as (
    username: string,
    password: string,
    nonce?: number | null,
  ) => string
  return { verifyHub, username, password: hash(username, password, nonce), login_nonce: nonce }
}

function isPasswordSession(principal: ResolvedPrincipal): boolean {
  return principal.principalKind === 'user' && principal.targetKind === 'system' &&
    principal.appId === PASSWORD_LOGIN_TARGET.service_id
}

/** Who the session acts as, for `auth whoami` and `auth session-status`. No credential is in it. */
export function principalView(principal: ResolvedPrincipal): Record<string, unknown> {
  return {
    principal: principal.id,
    principal_kind: principal.principalKind ?? null,
    appid: principal.appId,
    target_kind: principal.targetKind ?? null,
    app_instance_id: principal.appInstanceId ?? null,
    auth_method: principal.authMethod ?? null,
    sudo: principal.sudo === true,
    authentication: principal.authentication,
    expires_at: principal.tokenExpiresAt ?? null,
  }
}

export function authenticatedSession(
  token: string,
  authentication: AuthenticationKind,
  renewable: boolean,
  nowMs = Date.now(),
): AuthenticatedSession {
  const claims = parseClaims(token)
  const exp = numberClaim(claims.exp)
  const nowSeconds = Math.floor(nowMs / 1_000)
  if (exp !== undefined && exp <= nowSeconds) {
    throw new ToolError('SESSION_EXPIRED', 'the session token has expired', EXIT_AUTH)
  }
  const id = stringClaim(claims.sub) ?? stringClaim(claims.userid)
  const appId = stringClaim(claims.appid) ?? stringClaim(claims.aud)
  if (!id || !appId) {
    throw new ToolError(
      'INVALID_SESSION_TOKEN',
      'session token is missing principal or appid claims',
      EXIT_AUTH,
    )
  }
  const appInstanceId = stringClaim(claims.app_instance_id) ??
    stringClaim((claims.extra as Record<string, unknown> | undefined)?.app_instance_id)
  return {
    token,
    claims,
    renewable,
    principal: {
      id,
      appId,
      appInstanceId,
      principalKind: stringClaim(claims.principal_kind),
      targetKind: stringClaim(claims.target_kind),
      authMethod: stringClaim(claims.auth_method),
      sudo: claims.sudo === true,
      authentication,
      tokenExpiresAt: exp === undefined ? undefined : new Date(exp * 1_000).toISOString(),
    },
  }
}

function externalSession(
  token: string,
  authentication: Extract<
    AuthenticationKind,
    'session-token' | 'session-token-file' | 'environment'
  >,
  nowMs: number,
): AuthenticatedSession {
  return authenticatedSession(token, authentication, false, nowMs)
}

function parseClaims(token: string): Record<string, unknown> {
  const claims = parseSessionTokenClaims(token)
  if (!claims) {
    throw new ToolError('INVALID_SESSION_TOKEN', 'session token is not a valid JWT', EXIT_AUTH)
  }
  return claims as Record<string, unknown>
}

async function createLoginJwt(
  subject: string,
  issuer: string,
  privateKeyPem: string,
  nowMs: number,
  ttlSeconds: number,
): Promise<string> {
  const now = Math.floor(nowMs / 1_000)
  const header = { alg: 'EdDSA', kid: issuer, typ: 'JWT' }
  const payload = {
    token_type: 'Normal',
    appid: LOGIN_APP_ID,
    jti: crypto.randomUUID(),
    session: now,
    sub: subject,
    userid: subject,
    iss: issuer,
    exp: now + ttlSeconds,
    sudo: false,
    extra: {},
  }
  const signingInput = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(payload))}`
  const keyBytes = pemBytes(privateKeyPem)
  let key: CryptoKey
  try {
    key = await crypto.subtle.importKey(
      'pkcs8',
      keyBytes.slice().buffer as ArrayBuffer,
      { name: 'Ed25519' },
      false,
      ['sign'],
    )
  } catch {
    throw new ToolError(
      'INVALID_PRIVATE_KEY',
      'identity authentication key is not a valid Ed25519 PKCS8 key',
      EXIT_AUTH,
    )
  }
  const signature = await crypto.subtle.sign('Ed25519', key, new TextEncoder().encode(signingInput))
  return `${signingInput}.${base64Url(new Uint8Array(signature))}`
}

function pemBytes(pem: string): Uint8Array {
  const encoded = pem.replace(/-----[^-]+-----/g, '').replaceAll(/\s/g, '')
  const binary = atob(encoded)
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

function base64Url(value: string | Uint8Array): string {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

function stringClaim(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function numberClaim(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

async function withLocalTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new ToolError('TIMEOUT', 'authentication timed out', 8, true)),
      timeoutMs,
    )
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

async function readVisible(prompt: string): Promise<string> {
  return (await getHost().readLine(prompt))?.trim() ?? ''
}

async function readSecret(prompt: string): Promise<string> {
  if (!getHost().inputIsTerminal()) {
    throw new ToolError(
      'INTERACTIVE_AUTH_UNAVAILABLE',
      'password input requires a terminal',
      EXIT_AUTH,
    )
  }
  try {
    return await getHost().readSecret(prompt)
  } catch (error) {
    throw new ToolError(
      'INTERACTIVE_AUTH_UNAVAILABLE',
      error instanceof Error ? error.message : String(error),
      EXIT_AUTH,
    )
  }
}
