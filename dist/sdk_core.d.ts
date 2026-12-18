import type { AiWorkspaceClient } from './aiworkspace_client';
import type { BucketClient } from './bucket_client';
import { kRPCClient } from './krpc_client';
import { AuthClient } from './auth_client';
import type { CurrentIdentity } from './hybrid_sso';
import { hashPassword, AccountInfo } from './account';
import { BuckyOSConfig, RuntimeType, parseSessionTokenClaims } from './runtime';
import { AuthTarget, VerifyHubClient } from './verify-hub-client';
import { TaskManagerClient } from './task_mgr_client';
import { WorkflowClient } from './workflow_client';
import { SystemConfigClient } from './system_config_client';
import { AiccClient } from './aicc_client';
import { MsgQueueClient } from './msg_queue_client';
import { MsgCenterClient } from './msg_center_client';
import { RepoClient } from './repo_client';
import { getRuntimeEnvironment } from './runtime_env';
import { type UserPreferences } from './user_preferences';
import { KEventClient, KEvent, KEventPatternInput, KEventReader, KEventReaderOptions, KEventSubscribeOptions, KEventSubscription } from './kevent_client';
import type { DidDocType } from './types';
import type { EncodedDocument } from './namelib';
export declare const WEB3_BRIDGE_HOST = "web3.buckyos.ai";
export declare const BS_SERVICE_VERIFY_HUB = "verify-hub";
export declare const BS_SERVICE_TASK_MANAGER = "task-manager";
export type SDKTarget = 'universal' | 'browser' | 'node';
export interface WalletSignWithActiveDidResult {
    signatures: (string | null)[];
    pwd_hash: string | null;
}
export declare function getCurrentWalletUserFromHost(): Promise<any | null>;
export declare function resolveDidFromHost(did: string, docType?: DidDocType | null): Promise<EncodedDocument | null>;
export declare function getActiveRuntimeType(): RuntimeType;
export declare function getActiveZoneGatewayOrigin(): string | null;
export declare function getActiveSessionToken(): Promise<string | null>;
export declare class BuckyOSSDK {
    private currentRuntime;
    private currentAccountInfo;
    private currentKEventClient;
    private userPreferences;
    private readonly target;
    constructor(target: SDKTarget);
    initBuckyOS(appid?: string, config?: BuckyOSConfig | null): Promise<void>;
    getBuckyOSConfig(): BuckyOSConfig | null;
    getRuntimeType(): RuntimeType;
    getAppId(): string | null;
    getAppDid(): string | null;
    getAppInstanceId(): string | null;
    getAppDataDir(): string | null;
    /** Pin long-lived clients to this SDK's runtime, even if another module becomes active. */
    createSessionTokenProvider(): () => Promise<string | null>;
    attachEvent(eventName: string, callback: Function): void;
    removeEvent(cookieId: string): void;
    getKEventClient(): KEventClient;
    createEventReader(patterns: KEventPatternInput, options?: KEventReaderOptions): Promise<KEventReader>;
    create_event_reader(patterns: KEventPatternInput, options?: KEventReaderOptions): Promise<KEventReader>;
    subscribeKEvent(patterns: KEventPatternInput, callback: (event: KEvent) => void | Promise<void>, options?: KEventSubscribeOptions): Promise<KEventSubscription>;
    /**
     * Whom the current session speaks for: an account of this Zone, an External
     * DID (no account here) or an anonymous visitor. `getAccountInfo` stays
     * account-only and returns `null` for External sessions.
     */
    getCurrentIdentity(): Promise<CurrentIdentity>;
    /**
     * The signed-in user's settings for this page: theme, colour, language and profile. In a host's frame (a Desktop
     * window, the BuckyOS client) the appearance is the host's; alone in a tab the Zone answers what this page may see
     * (an App: the appearance and the public profile; a system service's page: the private profile too). `{}` for a
     * guest, or when the Zone cannot be reached.
     */
    getUserPreferences(): Promise<UserPreferences>;
    /** `listener` hears each change of `getUserPreferences` (the host's, or the Zone's read again whenever the page
     * comes back to the foreground); the returned function stops it. */
    onUserPreferencesChanged(listener: (preferences: UserPreferences) => void): () => void;
    private preferencesStore;
    getAccountInfo(): Promise<AccountInfo | null>;
    loginByPassword(username: string, password: string, target?: AuthTarget): Promise<AccountInfo | null>;
    loginByRuntimeSession(): Promise<AccountInfo | null>;
    loginByBrowserSSO(): Promise<void>;
    login(): Promise<AccountInfo | null>;
    logout(cleanAccountInfo?: boolean): void;
    getAppSetting(settingName?: string | null): Promise<unknown>;
    setAppSetting(settingName: string | null | undefined, settingValue: string): Promise<void>;
    getCurrentWalletUser(): Promise<any>;
    resolve_did(did: string, docType?: DidDocType | null): Promise<EncodedDocument | null>;
    walletSignWithActiveDid(payloads: Record<string, unknown>[]): Promise<WalletSignWithActiveDidResult | null>;
    openExternalUrl(url: string): Promise<void>;
    getZoneHostName(): string | null;
    getZoneServiceURL(serviceName: string): string;
    getServiceRpcClient(serviceName: string): kRPCClient;
    getVerifyHubClient(): VerifyHubClient;
    getSystemConfigClient(): SystemConfigClient;
    getTaskManagerClient(): TaskManagerClient;
    getWorkflowClient(): WorkflowClient;
    getAiccClient(): AiccClient;
    getAiWorkspaceClient(): AiWorkspaceClient;
    getBucketClient(): BucketClient;
    getMsgQueueClient(): MsgQueueClient;
    getMsgCenterClient(): MsgCenterClient;
    getRepoClient(): RepoClient;
    private buildRuntimeConfig;
    private tryGetZoneHostName;
    private fetchZoneHostFromIdentifierDoc;
    private syncCurrentAccountInfoFromRuntime;
    private usesRuntimeManagedSession;
    private detectEnvironmentRuntimeType;
}
export declare function createSDKModule(target: SDKTarget): {
    createSessionTokenProvider: () => () => Promise<string | null>;
    buckyos: {
        hashPassword: typeof hashPassword;
        getRuntimeEnvironment: typeof getRuntimeEnvironment;
        initBuckyOS: (appid?: string, config?: BuckyOSConfig | null) => Promise<void>;
        getBuckyOSConfig: () => BuckyOSConfig | null;
        getRuntimeType: () => RuntimeType;
        getAppId: () => string | null;
        getAppDid: () => string | null;
        getAppInstanceId: () => string | null;
        getAppDataDir: () => string | null;
        getKEventClient: () => KEventClient;
        createEventReader: (patterns: KEventPatternInput, options?: KEventReaderOptions) => Promise<KEventReader>;
        create_event_reader: (patterns: KEventPatternInput, options?: KEventReaderOptions) => Promise<KEventReader>;
        subscribeKEvent: (patterns: KEventPatternInput, callback: (event: KEvent) => void | Promise<void>, options?: KEventSubscribeOptions) => Promise<KEventSubscription>;
        attachEvent: (eventName: string, callback: Function) => void;
        removeEvent: (cookieId: string) => void;
        getAccountInfo: () => Promise<AccountInfo | null>;
        loginByPassword: (username: string, password: string, target?: AuthTarget | undefined) => Promise<AccountInfo | null>;
        loginByBrowserSSO: () => Promise<void>;
        loginByRuntimeSession: () => Promise<AccountInfo | null>;
        login: () => Promise<AccountInfo | null>;
        logout: (cleanAccountInfo?: boolean) => void;
        getAppSetting: (settingName?: string | null) => Promise<unknown>;
        setAppSetting: (settingName: string | null | undefined, settingValue: string) => Promise<void>;
        getCurrentWalletUser: () => Promise<any>;
        getCurrentIdentity: () => Promise<CurrentIdentity>;
        getUserPreferences: () => Promise<UserPreferences>;
        onUserPreferencesChanged: (listener: (preferences: UserPreferences) => void) => () => void;
        resolve_did: (did: string, docType?: DidDocType | null) => Promise<EncodedDocument | null>;
        walletSignWithActiveDid: (payloads: Record<string, unknown>[]) => Promise<WalletSignWithActiveDidResult | null>;
        openExternalUrl: (url: string) => Promise<void>;
        getZoneHostName: () => string | null;
        getZoneServiceURL: (serviceName: string) => string;
        getServiceRpcClient: (serviceName: string) => kRPCClient;
        getVerifyHubClient: () => VerifyHubClient;
        getSystemConfigClient: () => SystemConfigClient;
        getTaskManagerClient: () => TaskManagerClient;
        getWorkflowClient: () => WorkflowClient;
        getAiccClient: () => AiccClient;
        getAiWorkspaceClient: () => AiWorkspaceClient;
        getBucketClient: () => BucketClient;
        getMsgQueueClient: () => MsgQueueClient;
        getMsgCenterClient: () => MsgCenterClient;
        getRepoClient: () => RepoClient;
        kRPCClient: typeof kRPCClient;
        AuthClient: typeof AuthClient;
    };
    initBuckyOS: (appid?: string, config?: BuckyOSConfig | null) => Promise<void>;
    getBuckyOSConfig: () => BuckyOSConfig | null;
    getRuntimeType: () => RuntimeType;
    getAppId: () => string | null;
    getAppDid: () => string | null;
    getAppInstanceId: () => string | null;
    getAppDataDir: () => string | null;
    getKEventClient: () => KEventClient;
    createEventReader: (patterns: KEventPatternInput, options?: KEventReaderOptions) => Promise<KEventReader>;
    create_event_reader: (patterns: KEventPatternInput, options?: KEventReaderOptions) => Promise<KEventReader>;
    subscribeKEvent: (patterns: KEventPatternInput, callback: (event: KEvent) => void | Promise<void>, options?: KEventSubscribeOptions) => Promise<KEventSubscription>;
    attachEvent: (eventName: string, callback: Function) => void;
    removeEvent: (cookieId: string) => void;
    getAccountInfo: () => Promise<AccountInfo | null>;
    loginByPassword: (username: string, password: string, target?: AuthTarget | undefined) => Promise<AccountInfo | null>;
    loginByBrowserSSO: () => Promise<void>;
    loginByRuntimeSession: () => Promise<AccountInfo | null>;
    login: () => Promise<AccountInfo | null>;
    logout: (cleanAccountInfo?: boolean) => void;
    getAppSetting: (settingName?: string | null) => Promise<unknown>;
    setAppSetting: (settingName: string | null | undefined, settingValue: string) => Promise<void>;
    getCurrentWalletUser: () => Promise<any>;
    getCurrentIdentity: () => Promise<CurrentIdentity>;
    getUserPreferences: () => Promise<UserPreferences>;
    onUserPreferencesChanged: (listener: (preferences: UserPreferences) => void) => () => void;
    resolve_did: (did: string, docType?: DidDocType | null) => Promise<EncodedDocument | null>;
    walletSignWithActiveDid: (payloads: Record<string, unknown>[]) => Promise<WalletSignWithActiveDidResult | null>;
    openExternalUrl: (url: string) => Promise<void>;
    getZoneHostName: () => string | null;
    getZoneServiceURL: (serviceName: string) => string;
    getServiceRpcClient: (serviceName: string) => kRPCClient;
    getVerifyHubClient: () => VerifyHubClient;
    getSystemConfigClient: () => SystemConfigClient;
    getTaskManagerClient: () => TaskManagerClient;
    getWorkflowClient: () => WorkflowClient;
    getAiccClient: () => AiccClient;
    getAiWorkspaceClient: () => AiWorkspaceClient;
    getBucketClient: () => BucketClient;
    getMsgQueueClient: () => MsgQueueClient;
    getMsgCenterClient: () => MsgCenterClient;
    getRepoClient: () => RepoClient;
};
export type { BuckyOSConfig };
export { RuntimeType };
export { parseSessionTokenClaims };
export { ZONE_USER_TYPES, EXTERNAL_PRINCIPAL_CLAIM, parseZoneUserType, isExternalPrincipal, } from './runtime';
export type { ZoneUserType, TokenPrincipalKind } from './runtime';
export { VerifyHubClient };
export { RPCError } from './krpc_client';
export * from './hybrid_sso';
export { readUserPreferences, type FrameAppearance, type UserPreferences } from './user_preferences';
export * from './app_login';
export type { AppAuthTarget, AuthTarget, LoginByJwtParams, LoginByPasswordParams, RefreshTokenParams, SudoByPasswordParams, SudoByPasswordResponse, SystemAuthTarget, TokenPair, VerifyTokenParams, } from './verify-hub-client';
export { SystemConfigClient };
export * from './task_mgr_client';
export * from './workflow_client';
export * from './aicc_client';
export { MsgQueueClient };
export { MsgCenterClient, mailboxAddress, mailboxResource, NOTIFY_INTENT, NOTIFY_DELIVERED_INTENT, NOTIFY_DATA_VERSION, NOTIFY_SESSION_PREFIX, NOTIFY_CHOICE_CONTROL_ID, NOTIFY_TEXT_CONTROL_ID, NOTIFY_ACTION_ANSWER, NOTIFY_ACTION_DISMISS, NOTIFY_LINK_PATH, NOTIFY_ERR_NOT_DECLARED, NOTIFY_ERR_DISABLED, isNotifyClosed, notifyCategorySessionId, notifyCategoryFromSessionId, inputPrompt, promptOptions, notifyAnswerToTaskResult, validateNotifyAnswer, notifyUrl, msgMachineData, notifyMessageData, commitNotifyAnswer, answerNotify, waitNotify, FRIEND_INTENT, CONTACT_TAG_ZONE_USER, CONTACT_TAG_ZONE_AGENT, CONTACT_TAG_HOMESTATION_FOLLOWING, CONTACT_CHANGED_EVENT_PATTERN, WELL_KNOWN_CONTACT_TAGS, USER_TYPE_GROUP_REF_PREFIX, USER_GROUP_REF_PREFIX, contactTagApp, contactTagKind, isUserGroupRefTag, } from './msg_center_client';
export type { AccessGroupLevel, Contact, ContactPatch, ContactQuery, ContactSource, FriendState, ContactTagKind, WellKnownContactTag, FriendRequestDirection, FriendRequestState, FriendRequestDecision, FriendDeliveryState, FriendDelivery, FriendRequest, FriendRequestResult, FriendMessageData, LookupKind, LookupSection, LookupInputKind, ReachabilityState, LookupErrorCode, Reachability, LookupRelation, LookupGroupInfo, LookupCandidate, LookupResult, ContactLookupReq, ListFriendRequestsReq, ContactChangedEvent, MailboxAddress, GetNextParams, PeekBoxParams, ListBoxByTimeParams, NotifyKind, NotifyCategory, NotifyLevel, NotifyStatus, NotifyConversation, NotifySource, NotifySendReq, NotifyRecordRef, NotifyDelivery, NotifyResult, NotifyView, NotifyListReq, NotifyListResult, NotifySummary, NotifyApp, NotifyMessageData, NotifyDeliveredData, NotifyAnswer, NotifyTaskAccess, NotifyCommit, WaitNotifyOptions, } from './msg_center_client';
export { RepoClient };
export * from './kevent_client';
//# sourceMappingURL=sdk_core.d.ts.map