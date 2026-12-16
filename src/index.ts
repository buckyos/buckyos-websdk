import { createSDKModule } from './sdk_core'
import { hashPassword } from './account'

const sdkModule = createSDKModule('universal')

export const buckyos = sdkModule.buckyos
export const initBuckyOS = sdkModule.initBuckyOS
export const getBuckyOSConfig = sdkModule.getBuckyOSConfig
export const getRuntimeType = sdkModule.getRuntimeType
export const getAppId = sdkModule.getAppId
export const getAppDid = sdkModule.getAppDid
export const getAppInstanceId = sdkModule.getAppInstanceId
export const getAppDataDir = sdkModule.getAppDataDir
export const getKEventClient = sdkModule.getKEventClient
export const createEventReader = sdkModule.createEventReader
export const create_event_reader = sdkModule.create_event_reader
export const subscribeKEvent = sdkModule.subscribeKEvent
export const attachEvent = sdkModule.attachEvent
export const removeEvent = sdkModule.removeEvent
export const getAccountInfo = sdkModule.getAccountInfo
export const getCurrentIdentity = sdkModule.getCurrentIdentity
export const getUserPreferences = sdkModule.getUserPreferences
export const onUserPreferencesChanged = sdkModule.onUserPreferencesChanged
export const loginByPassword = sdkModule.loginByPassword
export const loginByBrowserSSO = sdkModule.loginByBrowserSSO
export const loginByRuntimeSession = sdkModule.loginByRuntimeSession
export const login = sdkModule.login
export const logout = sdkModule.logout
export const getAppSetting = sdkModule.getAppSetting
export const setAppSetting = sdkModule.setAppSetting
export const getCurrentWalletUser = sdkModule.getCurrentWalletUser
export const resolve_did = sdkModule.resolve_did
export const walletSignWithActiveDid = sdkModule.walletSignWithActiveDid
export const openExternalUrl = sdkModule.openExternalUrl
export const getZoneHostName = sdkModule.getZoneHostName
export const getZoneServiceURL = sdkModule.getZoneServiceURL
export const getServiceRpcClient = sdkModule.getServiceRpcClient
export const getVerifyHubClient = sdkModule.getVerifyHubClient
export const getSystemConfigClient = sdkModule.getSystemConfigClient
export const getTaskManagerClient = sdkModule.getTaskManagerClient
export const getWorkflowClient = sdkModule.getWorkflowClient
export const getAiccClient = sdkModule.getAiccClient
export const getAiWorkspaceClient = sdkModule.getAiWorkspaceClient
export const getBucketClient = sdkModule.getBucketClient
export const getMsgQueueClient = sdkModule.getMsgQueueClient
export const getMsgCenterClient = sdkModule.getMsgCenterClient
export const getRepoClient = sdkModule.getRepoClient

export { hashPassword }
export * from './sdk_core'
export * from './types'
export * from './app_identity'
export * as namelib from './namelib'
export * as bns from './bns_client'
export * from './bns_evm_tx'
export * from './bns_tx_executor'
export * as sn from './sn_client'
export * as ndn from './ndn'
export * as ndm from './ndm_client'
export * as portableName from './portable_name'
export * as pikg from './pikg'
export { ensureObjId, type EnsureObjIdOptions } from './content_objid'
export * as ndm_proxy from './ndm_proxy'
export * from './open_app'
export * from './buckyos_link'
export * from './runtime_env'
export * from './audio'
export { createZoneClients, type ZoneClients, type ZoneClientsOptions } from './zone_clients'

export * from './executor_client'
export * from './aiworkspace_client'
export * from './aiws_rrule'
export * from './aiws_schedule'
export * from './aiws_footprint_record'
export * from './aiws_order_record'
export * from './aiws_reldate'
export * from './aiws_tree'
export * from './aiws_event_record'
export * from './aiws_write'
export * from './aiws_bind'
export * from './aiws_ext'
export * from './aiws_scene'
export * as bucket from './bucket_client'
export * as objectUrl from './object_url'
export { DIDObjectClient, DIDObjectError } from './did_object_client'
export type { DIDObjectCard, DIDObjectClientOptions } from './did_object_client'
