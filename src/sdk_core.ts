import type { AiWorkspaceClient } from './aiworkspace_client'
import type { BucketClient } from './bucket_client'
import { kRPCClient } from './krpc_client'
import { AuthClient } from './auth_client'
import { ANONYMOUS_IDENTITY } from './hybrid_sso'
import type { CurrentIdentity } from './hybrid_sso'
import {
  hashPassword,
  AccountInfo,
  cleanLocalAccountInfo,
  getBrowserUserInfo,
  saveBrowserUserInfo,
  clearBrowserIdentity,
  saveLocalAccountInfo,
} from './account'
import {
  BuckyOSRuntime,
  BuckyOSConfig,
  DEFAULT_CONFIG,
  RuntimeType,
  parseSessionTokenClaims,
} from './runtime'
import { AuthTarget, getAuthTargetAppId, VerifyHubClient } from './verify-hub-client'
import { TaskManagerClient } from './task_mgr_client'
import { WorkflowClient } from './workflow_client'
import { SystemConfigClient } from './system_config_client'
import { AiccClient } from './aicc_client'
import { MsgQueueClient } from './msg_queue_client'
import { MsgCenterClient } from './msg_center_client'
import { RepoClient } from './repo_client'
import { getRuntimeEnvironment } from './runtime_env'
import { readUserPreferences, UserPreferencesStore, type UserPreferences } from './user_preferences'
import {
  KEventClient,
  KEvent,
  KEventPatternInput,
  KEventReader,
  KEventReaderOptions,
  KEventSubscribeOptions,
  KEventSubscription,
  KEventTransportMode,
} from './kevent_client'
import type { DidDocType } from './types'
import type { EncodedDocument } from './namelib'

export const WEB3_BRIDGE_HOST = 'web3.buckyos.ai'

export const BS_SERVICE_VERIFY_HUB = 'verify-hub'
export const BS_SERVICE_TASK_MANAGER = 'task-manager'

export type SDKTarget = 'universal' | 'browser' | 'node'

interface ActiveRuntimeContext {
  runtime: BuckyOSRuntime | null
}

const activeRuntimeContext: ActiveRuntimeContext = {
  runtime: null,
}

export interface WalletSignWithActiveDidResult {
  signatures: (string | null)[]
  pwd_hash: string | null
}

interface BuckyApiBridge {
  getCurrentUser?: () => Promise<unknown> | unknown
  resolve_did?: (did: string, docType?: DidDocType | null) => Promise<unknown> | unknown
  signJsonWithActiveDid?: (payloads: Record<string, unknown>[]) => Promise<unknown> | unknown
}

function getBuckyApiBridge(): BuckyApiBridge | null {
  if (typeof window === 'undefined') {
    return null
  }
  const bridge = (window as unknown as { BuckyApi?: unknown }).BuckyApi
  return bridge && typeof bridge === 'object' ? bridge as BuckyApiBridge : null
}

// Shared by BuckyOSSDK.getCurrentWalletUser() and runtime-aware helpers such
// as BnsTxExecutor, so wallet availability is detected in exactly one place.
export async function getCurrentWalletUserFromHost(): Promise<any | null> {
  const bridge = getBuckyApiBridge()
  const getCurrentUser = bridge?.getCurrentUser
  if (typeof getCurrentUser !== 'function') {
    return null
  }

  const result: any = await getCurrentUser.call(bridge)
  if (result?.code === 0) {
    return result.data ?? null
  }

  console.error('BuckyApi.getCurrentUser failed: ', result?.message)
  return null
}

function isEncodedDocument(value: unknown): value is EncodedDocument {
  if (!value || typeof value !== 'object') {
    return false
  }
  const document = value as Record<string, unknown>
  return (document.type === 'json' && Object.prototype.hasOwnProperty.call(document, 'value'))
    || (document.type === 'jwt' && typeof document.jwt === 'string')
}

export async function resolveDidFromHost(
  did: string,
  docType: DidDocType | null = null,
): Promise<EncodedDocument | null> {
  const bridge = getBuckyApiBridge()
  const resolveDid = bridge?.resolve_did
  if (typeof resolveDid !== 'function') {
    return null
  }

  const result: any = await resolveDid.call(bridge, did, docType)
  if (result?.code === 0 && isEncodedDocument(result.data)) {
    return result.data
  }

  console.error('BuckyApi.resolve_did failed: ', result?.message)
  return null
}

function isBrowserRuntime(): boolean {
  return typeof window !== 'undefined'
}

function getNodeEnv(): Record<string, string | undefined> {
  const runtimeProcess = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
  return runtimeProcess?.env ?? {}
}

function trimToNull(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function isBrowserStorageAvailable(): boolean {
  return typeof localStorage !== 'undefined'
}

function getSettingsPathSegments(settingName: string | null | undefined): string[] {
  if (!settingName) {
    return []
  }

  return settingName
    .split(/[./]/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0)
}

function getSettingValue(settings: unknown, settingName: string | null | undefined): unknown {
  const segments = getSettingsPathSegments(settingName)
  if (segments.length === 0) {
    return settings
  }

  let current: unknown = settings
  for (const segment of segments) {
    if (!current || typeof current !== 'object' || Array.isArray(current) || !(segment in current)) {
      return undefined
    }
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

function setSettingValue(settings: Record<string, unknown>, settingName: string | null | undefined, value: unknown): Record<string, unknown> {
  const segments = getSettingsPathSegments(settingName)
  if (segments.length === 0) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('settingValue must be a JSON object when settingName is null')
    }
    return value as Record<string, unknown>
  }

  const nextSettings = Array.isArray(settings) ? {} : { ...settings }
  let current: Record<string, unknown> = nextSettings
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index]
    const previous = current[segment]
    const next = previous && typeof previous === 'object' && !Array.isArray(previous)
      ? { ...(previous as Record<string, unknown>) }
      : {}
    current[segment] = next
    current = next
  }

  current[segments[segments.length - 1]] = value
  return nextSettings
}

function parseSettingValue(settingValue: string): unknown {
  try {
    return JSON.parse(settingValue) as unknown
  } catch {
    return settingValue
  }
}

function inferNodeRuntimeType(): RuntimeType {
  const env = getNodeEnv()
  if (trimToNull(env.BUCKYOS_APP_INSTANCE_ID)) {
    return RuntimeType.AppService
  }
  return RuntimeType.AppClient
}

function detectHostRuntimeType(): RuntimeType {
  if (typeof window !== 'undefined') {
    if ((window as unknown as { BuckyApi?: unknown }).BuckyApi) {
      return RuntimeType.AppRuntime
    }
    return RuntimeType.Browser
  }

  const runtimeProcess = (globalThis as { process?: { versions?: { node?: string } } }).process
  if (runtimeProcess?.versions?.node) {
    return RuntimeType.NodeJS
  }

  return RuntimeType.Unknown
}

function toAbsoluteOrigin(url: string): string | null {
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost'
    return new URL(url, base).origin
  } catch {
    return null
  }
}

function setActiveRuntime(runtime: BuckyOSRuntime | null) {
  activeRuntimeContext.runtime = runtime
}

export function getActiveRuntimeType(): RuntimeType {
  return activeRuntimeContext.runtime?.getConfig().runtimeType ?? detectHostRuntimeType()
}

export function getActiveZoneGatewayOrigin(): string | null {
  const runtime = activeRuntimeContext.runtime
  if (runtime) {
    return toAbsoluteOrigin(runtime.getSystemConfigServiceURL())
  }

  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin
  }

  return null
}

export async function getActiveSessionToken(): Promise<string | null> {
  const runtime = activeRuntimeContext.runtime
  if (!runtime) {
    return null
  }
  return runtime.ensureSessionTokenReady()
}

export class BuckyOSSDK {
  private currentRuntime: BuckyOSRuntime | null = null
  private currentAccountInfo: AccountInfo | null = null
  private currentKEventClient: KEventClient | null = null
  private userPreferences: UserPreferencesStore | null = null
  private readonly target: SDKTarget

  constructor(target: SDKTarget) {
    this.target = target
  }

  async initBuckyOS(appid: string = '', config: BuckyOSConfig | null = null): Promise<void> {
    const finalConfig = this.buildRuntimeConfig(appid, config)

    if (this.target !== 'node' && isBrowserRuntime() && !config) {
      let zoneHostName = localStorage.getItem('zone_host_name_v2')
      if (zoneHostName) {
        finalConfig.zoneHost = zoneHostName
      } else {
        zoneHostName = await this.tryGetZoneHostName(appid, window.location.host, finalConfig.defaultProtocol)
        localStorage.setItem('zone_host_name_v2', zoneHostName)
        finalConfig.zoneHost = zoneHostName
      }
    }

    this.currentRuntime?.stopAutoRenew()
    this.currentKEventClient = null
    this.currentAccountInfo = null
    this.currentRuntime = new BuckyOSRuntime(finalConfig)
    await this.currentRuntime.initialize()
    setActiveRuntime(this.currentRuntime)
    this.syncCurrentAccountInfoFromRuntime()
  }

  getBuckyOSConfig(): BuckyOSConfig | null {
    return this.currentRuntime?.getConfig() ?? null
  }

  getRuntimeType(): RuntimeType {
    if (this.currentRuntime) {
      return this.currentRuntime.getConfig().runtimeType
    }
    return this.detectEnvironmentRuntimeType()
  }

  getAppId(): string | null {
    if (this.currentRuntime) {
      return this.currentRuntime.getAppId()
    }

    console.error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
    return null
  }

  getAppDid(): string | null {
    return this.currentRuntime?.getAppDid() ?? null
  }

  getAppInstanceId(): string | null {
    return this.currentRuntime?.getAppInstanceId() ?? null
  }

  getAppDataDir(): string | null {
    return this.currentRuntime?.getDataDir() ?? null
  }

  /** Pin long-lived clients to this SDK's runtime, even if another module becomes active. */
  createSessionTokenProvider() {
    const runtime = this.currentRuntime
    return async () => {
      if (!runtime || runtime !== this.currentRuntime || !runtime.getSessionToken()) return null
      const token = await runtime.ensureSessionTokenReady()
      return runtime === this.currentRuntime ? token : null
    }
  }

  attachEvent(eventName: string, callback: Function) {
    const ignoredEventName = eventName
    const ignoredCallback = callback
    void ignoredEventName
    void ignoredCallback
  }

  removeEvent(cookieId: string) {
    const ignoredCookieId = cookieId
    void ignoredCookieId
  }

  getKEventClient(): KEventClient {
    if (this.currentRuntime == null) {
      throw new Error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
    }

    if (this.currentKEventClient) {
      return this.currentKEventClient
    }

    const runtimeType = this.currentRuntime.getConfig().runtimeType
    const mode: KEventTransportMode = runtimeType === RuntimeType.Browser || runtimeType === RuntimeType.AppRuntime
      ? 'browser'
      : 'native'

    this.currentKEventClient = new KEventClient({
      mode,
      streamUrl: this.currentRuntime.getZoneServiceURL('kevent'),
      sessionTokenProvider: this.currentRuntime.ensureSessionTokenReady.bind(this.currentRuntime),
    })

    return this.currentKEventClient
  }

  async createEventReader(
    patterns: KEventPatternInput,
    options: KEventReaderOptions = {},
  ): Promise<KEventReader> {
    return this.getKEventClient().createEventReader(patterns, options)
  }

  async create_event_reader(
    patterns: KEventPatternInput,
    options: KEventReaderOptions = {},
  ): Promise<KEventReader> {
    return this.createEventReader(patterns, options)
  }

  async subscribeKEvent(
    patterns: KEventPatternInput,
    callback: (event: KEvent) => void | Promise<void>,
    options: KEventSubscribeOptions = {},
  ): Promise<KEventSubscription> {
    return this.getKEventClient().subscribe(patterns, callback, options)
  }

  /**
   * Whom the current session speaks for: an account of this Zone, an External
   * DID (no account here) or an anonymous visitor. `getAccountInfo` stays
   * account-only and returns `null` for External sessions.
   */
  async getCurrentIdentity(): Promise<CurrentIdentity> {
    if (this.currentRuntime == null) {
      console.error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
      return ANONYMOUS_IDENTITY
    }
    const runtimeType = this.currentRuntime.getConfig().runtimeType
    if (runtimeType !== RuntimeType.Browser && runtimeType !== RuntimeType.AppRuntime) {
      return ANONYMOUS_IDENTITY
    }
    return this.currentRuntime.getCurrentIdentity()
  }

  /**
   * The signed-in user's settings for this page: theme, colour, language and profile. In a host's frame (a Desktop
   * window, the BuckyOS client) the appearance is the host's; alone in a tab the Zone answers what this page may see
   * (an App: the appearance and the public profile; a system service's page: the private profile too). `{}` for a
   * guest, or when the Zone cannot be reached.
   */
  async getUserPreferences(): Promise<UserPreferences> {
    return this.preferencesStore().get()
  }

  /** `listener` hears each change of `getUserPreferences` (the host's, or the Zone's read again whenever the page
   * comes back to the foreground); the returned function stops it. */
  onUserPreferencesChanged(listener: (preferences: UserPreferences) => void): () => void {
    return this.preferencesStore().subscribe(listener)
  }

  private preferencesStore(): UserPreferencesStore {
    this.userPreferences ??= new UserPreferencesStore(async () => {
      if (this.currentRuntime == null) return {}
      const identity = await this.getCurrentIdentity()
      if (identity.kind !== 'account') return {}
      return readUserPreferences(await this.getServiceRpcClient('control-panel').call('user.preferences.get', {}))
    })
    return this.userPreferences
  }

  async getAccountInfo(): Promise<AccountInfo | null> {
    if (this.currentRuntime == null) {
      console.error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
      return null
    }

    this.syncCurrentAccountInfoFromRuntime()
    const runtimeType = this.currentRuntime.getConfig().runtimeType
    if (runtimeType !== RuntimeType.Browser && runtimeType !== RuntimeType.AppRuntime) {
      return this.currentAccountInfo
    }

    const sessionToken = await this.currentRuntime.ensureSessionTokenReady()
    const userInfo = isBrowserStorageAvailable()
      ? getBrowserUserInfo()
      : null
    if (!sessionToken || !userInfo) {
      this.currentAccountInfo = null
      return null
    }

    this.currentAccountInfo = {
      user_name: userInfo.user_name,
      user_id: userInfo.user_id,
      user_type: userInfo.user_type,
      session_token: sessionToken,
      refresh_token: undefined,
    }
    return this.currentAccountInfo
  }

  async loginByPassword(username: string, password: string, target?: AuthTarget): Promise<AccountInfo | null> {
    // Explicit password login against verify-hub.
    const appId = this.getAppId()
    if (appId == null) {
      console.error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
      return null
    }
    const resolvedTarget = target ?? this.currentRuntime?.getAuthTarget()
    if (!resolvedTarget) {
      throw new Error('loginByPassword requires an AuthTarget')
    }
    const targetAppId = getAuthTargetAppId(resolvedTarget)
    if (targetAppId !== appId) {
      throw new Error(`auth target appid mismatch: ${targetAppId} != ${appId}`)
    }

    const loginNonce = Date.now()
    const passwordHash = hashPassword(username, password, loginNonce)
    if (isBrowserStorageAvailable()) {
      localStorage.removeItem(`buckyos.account_info.${appId}`)
    }

    try {
      const verifyHubClient = this.getVerifyHubClient()
      verifyHubClient.setSeq(loginNonce)
      const response = await verifyHubClient.loginByPassword({
        username,
        password: passwordHash,
        target: resolvedTarget,
        login_nonce: loginNonce,
        source_url: typeof window !== 'undefined' ? window.location.href : undefined,
      })

      const accountInfo: AccountInfo = {
        user_name: response.user_info.show_name,
        user_id: response.user_info.user_id,
        user_type: response.user_info.user_type,
        session_token: response.session_token,
        refresh_token: response.refresh_token,
      }

      if (isBrowserStorageAvailable()) {
        saveLocalAccountInfo(appId, accountInfo)
        clearBrowserIdentity()
        saveBrowserUserInfo({
          user_name: accountInfo.user_name,
          user_id: accountInfo.user_id,
          user_type: response.user_info.user_type,
        })
      }
      this.currentAccountInfo = accountInfo
      this.currentRuntime?.setSessionToken(accountInfo.session_token)
      this.currentRuntime?.setRefreshToken(accountInfo.refresh_token ?? null)
      return accountInfo
    } catch (error) {
      console.error('login failed: ', error)
      throw error
    }
  }

  async loginByRuntimeSession(): Promise<AccountInfo | null> {
    const runtime = this.currentRuntime
    if (runtime == null) {
      console.error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
      return null
    }

    await runtime.login()
    this.syncCurrentAccountInfoFromRuntime()
    return this.currentAccountInfo
  }

  async loginByBrowserSSO(): Promise<void> {
    const runtime = this.currentRuntime
    if (runtime == null) {
      console.error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
      return
    }

    const appId = this.getAppId()
    if (appId == null) {
      console.error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
      return
    }

    if (isBrowserStorageAvailable()) {
      cleanLocalAccountInfo(appId)
    }

    const zoneHostName = this.getZoneHostName()
    if (zoneHostName == null) {
      console.error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
      return
    }

    try {
      const authClient = new AuthClient(zoneHostName)
      await authClient.login()
    } catch (error) {
      console.error('login failed: ', error)
      throw error
    }
  }

  async login(): Promise<AccountInfo | null> {
    if (this.usesRuntimeManagedSession()) {
      return this.loginByRuntimeSession()
    }

    await this.loginByBrowserSSO()
    return this.currentAccountInfo
  }

  logout(cleanAccountInfo: boolean = true) {
    if (this.currentRuntime == null) {
      console.error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
      return
    }

    const appId = this.getAppId()
    if (appId == null) {
      console.error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
      return
    }

    if (cleanAccountInfo) {
      void this.currentRuntime.logoutBrowserSSO()
    }

    if (cleanAccountInfo && isBrowserStorageAvailable()) {
      cleanLocalAccountInfo(appId)
    }

    this.currentAccountInfo = null
    this.currentKEventClient = null
    this.currentRuntime.clearAuthState()
  }

  async getAppSetting(settingName: string | null = null): Promise<unknown> {
    if (this.currentRuntime == null) {
      throw new Error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
    }

    const settings = await this.currentRuntime.getMySettings()
    return getSettingValue(settings, settingName)
  }

  async setAppSetting(settingName: string | null = null, settingValue: string): Promise<void> {
    if (this.currentRuntime == null) {
      throw new Error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
    }

    const currentSettings = await this.currentRuntime.getMySettings()
    const nextSettings = setSettingValue(
      currentSettings && typeof currentSettings === 'object' && !Array.isArray(currentSettings)
        ? { ...(currentSettings as Record<string, unknown>) }
        : {},
      settingName,
      parseSettingValue(settingValue),
    )
    await this.currentRuntime.updateAllMySettings(nextSettings)
  }

  getCurrentWalletUser(): Promise<any> {
    if (typeof window === 'undefined') {
      throw new Error('BuckyApi is only available in browser runtime')
    }
    return getCurrentWalletUserFromHost()
  }

  resolve_did(did: string, docType: DidDocType | null = null): Promise<EncodedDocument | null> {
    if (typeof window === 'undefined') {
      throw new Error('BuckyApi is only available in browser runtime')
    }
    return resolveDidFromHost(did, docType)
  }

  walletSignWithActiveDid(payloads: Record<string, unknown>[]): Promise<WalletSignWithActiveDidResult | null> {
    if (typeof window === 'undefined') {
      throw new Error('BuckyApi is only available in browser runtime')
    }

    return (async () => {
      const result: any = await (window as any).BuckyApi.signJsonWithActiveDid(payloads)
      if (result.code === 0) {
        return {
          signatures: Array.isArray(result.data?.signatures) ? result.data.signatures : [],
          pwd_hash: typeof result.data?.pwd_hash === 'string' ? result.data.pwd_hash : null,
        }
      }

      console.error('BuckyApi.signWithActiveDid failed: ', result.message)
      return null
    })()
  }

  async openExternalUrl(url: string): Promise<void> {
    if (typeof window === 'undefined') {
      throw new Error('openExternalUrl is only available in browser runtime')
    }

    const buckyApi = (window as unknown as {
      BuckyApi?: { openExternalUrl?: (targetUrl: string) => Promise<unknown> | unknown }
    }).BuckyApi
    if (typeof buckyApi?.openExternalUrl === 'function') {
      await buckyApi.openExternalUrl(url)
      return
    }

    window.open(url, '_blank', 'noopener,noreferrer')
  }

  getZoneHostName(): string | null {
    if (this.currentRuntime == null) {
      console.error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
      return null
    }
    return this.currentRuntime.getZoneHostName()
  }

  getZoneServiceURL(serviceName: string): string {
    if (this.currentRuntime == null) {
      throw new Error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
    }
    return this.currentRuntime.getZoneServiceURL(serviceName)
  }

  getServiceRpcClient(serviceName: string): kRPCClient {
    if (this.currentRuntime == null) {
      console.error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
      throw new Error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
    }

    this.syncCurrentAccountInfoFromRuntime()
    return this.currentRuntime.getServiceRpcClient(serviceName)
  }

  getVerifyHubClient(): VerifyHubClient {
    if (this.currentRuntime == null) {
      console.error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
      throw new Error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
    }
    return this.currentRuntime.getVerifyHubClient()
  }

  getSystemConfigClient(): SystemConfigClient {
    if (this.currentRuntime == null) {
      console.error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
      throw new Error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
    }
    return this.currentRuntime.getSystemConfigClient()
  }

  getTaskManagerClient(): TaskManagerClient {
    if (this.currentRuntime == null) {
      console.error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
      throw new Error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
    }
    return this.currentRuntime.getTaskManagerClient()
  }

  getWorkflowClient(): WorkflowClient {
    if (this.currentRuntime == null) {
      console.error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
      throw new Error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
    }
    return this.currentRuntime.getWorkflowClient()
  }

  getAiccClient(): AiccClient {
    if (this.currentRuntime == null) {
      throw new Error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
    }
    return this.currentRuntime.getAiccClient()
  }

  getAiWorkspaceClient(): AiWorkspaceClient {
    if (this.currentRuntime == null) {
      throw new Error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
    }
    return this.currentRuntime.getAiWorkspaceClient()
  }

  getBucketClient(): BucketClient {
    if (this.currentRuntime == null) {
      throw new Error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
    }
    return this.currentRuntime.getBucketClient()
  }

  getMsgQueueClient(): MsgQueueClient {
    if (this.currentRuntime == null) {
      throw new Error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
    }
    return this.currentRuntime.getMsgQueueClient()
  }

  getMsgCenterClient(): MsgCenterClient {
    if (this.currentRuntime == null) {
      throw new Error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
    }
    return this.currentRuntime.getMsgCenterClient()
  }

  getRepoClient(): RepoClient {
    if (this.currentRuntime == null) {
      throw new Error('BuckyOS WebSDK is not initialized,call initBuckyOS first')
    }
    return this.currentRuntime.getRepoClient()
  }

  private buildRuntimeConfig(appid: string, config: BuckyOSConfig | null): BuckyOSConfig {
    if (config) {
      let runtimeType = config.runtimeType
      if (runtimeType === RuntimeType.NodeJS && this.target !== 'browser') {
        runtimeType = inferNodeRuntimeType()
      }

      return {
        ...DEFAULT_CONFIG,
        ...config,
        appId: config.appId || appid,
        runtimeType,
      }
    }

    if (this.target === 'browser') {
      return {
        ...DEFAULT_CONFIG,
        appId: appid,
        runtimeType: this.detectEnvironmentRuntimeType(),
        defaultProtocol: typeof window !== 'undefined' ? window.location.protocol + '//' : 'http://',
      }
    }

    if (this.target === 'node') {
      return {
        ...DEFAULT_CONFIG,
        appId: appid,
        runtimeType: inferNodeRuntimeType(),
        defaultProtocol: 'https://',
        zoneHost: trimToNull(getNodeEnv().BUCKYOS_ZONE_HOST) ?? '',
      }
    }

    if (isBrowserRuntime()) {
      return {
        ...DEFAULT_CONFIG,
        appId: appid,
        runtimeType: this.detectEnvironmentRuntimeType(),
        defaultProtocol: window.location.protocol + '//',
      }
    }

    return {
      ...DEFAULT_CONFIG,
      appId: appid,
      runtimeType: inferNodeRuntimeType(),
      defaultProtocol: 'https://',
      zoneHost: trimToNull(getNodeEnv().BUCKYOS_ZONE_HOST) ?? '',
    }
  }

  private async tryGetZoneHostName(appid: string, host: string, defaultProtocol: string): Promise<string> {
    const ignoredAppId = appid
    void ignoredAppId

    // Inside a BuckyOS zone every app subdomain (e.g. `sys-test.test.buckyos.io`)
    // serves the same `/1.0/identifiers/self` document as the zone root, so we
    // cannot infer the zone host from "did this URL respond 200?" alone — that
    // logic would happily pin the zone host to whatever app the user is
    // currently visiting, and AuthClient would then build SSO URLs like
    // `sys.<app>.<zone>/login` (wrong) instead of `sys.<zone>/login`.
    //
    // The ZoneDocument itself carries the canonical zone host in its
    // `hostname` field. Use that as the primary signal, and only fall back to
    // the walk-up-the-DNS-tree probe when this host serves no ZoneDocument.
    const zoneFromDoc = await this.fetchZoneHostFromIdentifierDoc(defaultProtocol + host + '/1.0/identifiers/self')
    if (zoneFromDoc) {
      return zoneFromDoc
    }

    const upHost = host.split('.').slice(1).join('.')
    if (!upHost) {
      return host
    }

    const zoneFromParent = await this.fetchZoneHostFromIdentifierDoc(defaultProtocol + upHost + '/1.0/identifiers/self')
    if (zoneFromParent) {
      return zoneFromParent
    }

    return host
  }

  private async fetchZoneHostFromIdentifierDoc(url: string): Promise<string | null> {
    try {
      const response = await fetch(url)
      if (response.status !== 200) {
        return null
      }
      const doc = await response.json() as { hostname?: unknown }
      const hostname = typeof doc.hostname === 'string' ? doc.hostname.trim() : ''
      return hostname.length > 0 ? hostname : null
    } catch {
      return null
    }
  }

  private syncCurrentAccountInfoFromRuntime() {
    if (this.currentRuntime == null) {
      return
    }

    const sessionToken = this.currentRuntime.getSessionToken()
    if (!sessionToken) {
      return
    }

    const claims = parseSessionTokenClaims(sessionToken)
    const userId = typeof claims?.sub === 'string'
      ? claims.sub
      : typeof claims?.userid === 'string'
        ? claims.userid
        : this.currentRuntime.getOwnerUserId() ?? 'root'
    const userType = typeof claims?.user_type === 'string'
      ? claims.user_type
      : this.currentRuntime.getConfig().runtimeType === RuntimeType.AppService
        ? 'service'
        : undefined

    this.currentAccountInfo = {
      user_name: userId,
      user_id: userId,
      user_type: userType,
      session_token: sessionToken,
      refresh_token: this.currentRuntime.getRefreshToken() ?? undefined,
    }
  }

  private usesRuntimeManagedSession(): boolean {
    if (this.currentRuntime == null) {
      return false
    }

    const runtimeType = this.currentRuntime.getConfig().runtimeType
    return runtimeType === RuntimeType.AppClient || runtimeType === RuntimeType.AppService
  }

  private detectEnvironmentRuntimeType(): RuntimeType {
    if (this.target === 'browser') {
      if (typeof window !== 'undefined' && (window as unknown as { BuckyApi?: unknown }).BuckyApi) {
        return RuntimeType.AppRuntime
      }
      return typeof window !== 'undefined' ? RuntimeType.Browser : RuntimeType.Unknown
    }

    if (this.target === 'node') {
      const runtimeProcess = (globalThis as { process?: { versions?: { node?: string } } }).process
      if (runtimeProcess?.versions?.node) {
        return inferNodeRuntimeType()
      }
      return RuntimeType.Unknown
    }

    if (typeof window !== 'undefined') {
      if ((window as unknown as { BuckyApi?: unknown }).BuckyApi) {
        return RuntimeType.AppRuntime
      }
      return RuntimeType.Browser
    }

    const runtimeProcess = (globalThis as { process?: { versions?: { node?: string } } }).process
    if (runtimeProcess?.versions?.node) {
      return RuntimeType.NodeJS
    }

    return RuntimeType.Unknown
  }
}

export function createSDKModule(target: SDKTarget) {
  const sdk = new BuckyOSSDK(target)

  const api = {
    initBuckyOS: sdk.initBuckyOS.bind(sdk),
    getBuckyOSConfig: sdk.getBuckyOSConfig.bind(sdk),
    getRuntimeType: sdk.getRuntimeType.bind(sdk),
    getAppId: sdk.getAppId.bind(sdk),
    getAppDid: sdk.getAppDid.bind(sdk),
    getAppInstanceId: sdk.getAppInstanceId.bind(sdk),
    getAppDataDir: sdk.getAppDataDir.bind(sdk),
    getKEventClient: sdk.getKEventClient.bind(sdk),
    createEventReader: sdk.createEventReader.bind(sdk),
    create_event_reader: sdk.create_event_reader.bind(sdk),
    subscribeKEvent: sdk.subscribeKEvent.bind(sdk),
    attachEvent: sdk.attachEvent.bind(sdk),
    removeEvent: sdk.removeEvent.bind(sdk),
    getAccountInfo: sdk.getAccountInfo.bind(sdk),
    loginByPassword: sdk.loginByPassword.bind(sdk),
    loginByBrowserSSO: sdk.loginByBrowserSSO.bind(sdk),
    loginByRuntimeSession: sdk.loginByRuntimeSession.bind(sdk),
    login: sdk.login.bind(sdk),
    logout: sdk.logout.bind(sdk),
    getAppSetting: sdk.getAppSetting.bind(sdk),
    setAppSetting: sdk.setAppSetting.bind(sdk),
    getCurrentWalletUser: sdk.getCurrentWalletUser.bind(sdk),
    getCurrentIdentity: sdk.getCurrentIdentity.bind(sdk),
    getUserPreferences: sdk.getUserPreferences.bind(sdk),
    onUserPreferencesChanged: sdk.onUserPreferencesChanged.bind(sdk),
    resolve_did: sdk.resolve_did.bind(sdk),
    walletSignWithActiveDid: sdk.walletSignWithActiveDid.bind(sdk),
    openExternalUrl: sdk.openExternalUrl.bind(sdk),
    getZoneHostName: sdk.getZoneHostName.bind(sdk),
    getZoneServiceURL: sdk.getZoneServiceURL.bind(sdk),
    getServiceRpcClient: sdk.getServiceRpcClient.bind(sdk),
    getVerifyHubClient: sdk.getVerifyHubClient.bind(sdk),
    getSystemConfigClient: sdk.getSystemConfigClient.bind(sdk),
    getTaskManagerClient: sdk.getTaskManagerClient.bind(sdk),
    getWorkflowClient: sdk.getWorkflowClient.bind(sdk),
    getAiccClient: sdk.getAiccClient.bind(sdk),
    getAiWorkspaceClient: sdk.getAiWorkspaceClient.bind(sdk),
    getBucketClient: sdk.getBucketClient.bind(sdk),
    getMsgQueueClient: sdk.getMsgQueueClient.bind(sdk),
    getMsgCenterClient: sdk.getMsgCenterClient.bind(sdk),
    getRepoClient: sdk.getRepoClient.bind(sdk),
  }

  return {
    ...api,
    createSessionTokenProvider: sdk.createSessionTokenProvider.bind(sdk),
    buckyos: {
      kRPCClient,
      AuthClient,
      ...api,
      hashPassword,
      getRuntimeEnvironment,
    },
  }
}

export type { BuckyOSConfig }
export { RuntimeType }
export { parseSessionTokenClaims }
export {
  ZONE_USER_TYPES,
  EXTERNAL_PRINCIPAL_CLAIM,
  parseZoneUserType,
  isExternalPrincipal,
} from './runtime'
export type { ZoneUserType, TokenPrincipalKind } from './runtime'
export { VerifyHubClient }
export { RPCError } from './krpc_client'
export * from './hybrid_sso'
export { readUserPreferences, type FrameAppearance, type UserPreferences } from './user_preferences'
export * from './app_login'
export type {
  AppAuthTarget,
  AuthTarget,
  LoginByJwtParams,
  LoginByPasswordParams,
  RefreshTokenParams,
  SudoByPasswordParams,
  SudoByPasswordResponse,
  SystemAuthTarget,
  TokenPair,
  VerifyTokenParams,
} from './verify-hub-client'
export { SystemConfigClient }
export * from './task_mgr_client'
export * from './workflow_client'
export * from './aicc_client'
export { MsgQueueClient }
export {
  MsgCenterClient,
  mailboxAddress,
  mailboxResource,
  NOTIFY_INTENT,
  NOTIFY_DELIVERED_INTENT,
  NOTIFY_DATA_VERSION,
  NOTIFY_SESSION_PREFIX,
  NOTIFY_CHOICE_CONTROL_ID,
  NOTIFY_TEXT_CONTROL_ID,
  NOTIFY_ACTION_ANSWER,
  NOTIFY_ACTION_DISMISS,
  NOTIFY_LINK_PATH,
  NOTIFY_ERR_NOT_DECLARED,
  NOTIFY_ERR_DISABLED,
  isNotifyClosed,
  notifyCategorySessionId,
  notifyCategoryFromSessionId,
  inputPrompt,
  promptOptions,
  notifyAnswerToTaskResult,
  validateNotifyAnswer,
  notifyUrl,
  msgMachineData,
  notifyMessageData,
  commitNotifyAnswer,
  answerNotify,
  waitNotify,
  FRIEND_INTENT,
  CONTACT_TAG_ZONE_USER,
  CONTACT_TAG_ZONE_AGENT,
  CONTACT_TAG_HOMESTATION_FOLLOWING,
  CONTACT_CHANGED_EVENT_PATTERN,
  WELL_KNOWN_CONTACT_TAGS,
  USER_TYPE_GROUP_REF_PREFIX,
  USER_GROUP_REF_PREFIX,
  contactTagApp,
  contactTagKind,
  isUserGroupRefTag,
} from './msg_center_client'
export type {
  AccessGroupLevel,
  Contact,
  ContactPatch,
  ContactQuery,
  ContactSource,
  FriendState,
  ContactTagKind,
  WellKnownContactTag,
  FriendRequestDirection,
  FriendRequestState,
  FriendRequestDecision,
  FriendDeliveryState,
  FriendDelivery,
  FriendRequest,
  FriendRequestResult,
  FriendMessageData,
  LookupKind,
  LookupSection,
  LookupInputKind,
  ReachabilityState,
  LookupErrorCode,
  Reachability,
  LookupRelation,
  LookupGroupInfo,
  LookupCandidate,
  LookupResult,
  ContactLookupReq,
  ListFriendRequestsReq,
  ContactChangedEvent,
  MailboxAddress,
  GetNextParams,
  PeekBoxParams,
  ListBoxByTimeParams,
  NotifyKind,
  NotifyCategory,
  NotifyLevel,
  NotifyStatus,
  NotifyConversation,
  NotifySource,
  NotifySendReq,
  NotifyRecordRef,
  NotifyDelivery,
  NotifyResult,
  NotifyView,
  NotifyListReq,
  NotifyListResult,
  NotifySummary,
  NotifyApp,
  NotifyMessageData,
  NotifyDeliveredData,
  NotifyAnswer,
  NotifyTaskAccess,
  NotifyCommit,
  WaitNotifyOptions,
} from './msg_center_client'
export { RepoClient }
export * from './kevent_client'
