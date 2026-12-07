import { c as createSDKModule } from "./aiws_write-bb3c8f2f.mjs";
import { ae, aQ, aV, ah, aW, ar, aq, as, at, aY, aX, a_, aZ, c1, bT, bU, bP, bQ, bR, bS, bV, g, B, bX, bW, b$, bZ, m, cf, ce, cd, cc, a6, a5, a4, a3, bm, al, ad, aG, E, cg, cj, ch, a2, aF, aR, am, bJ, bI, v, M, F, G, C, z, y, J, I, N, H, A, D, aS, aT, aE, q, R, aH, bq, S, b6, b5, b4, b9, b7, b3, a$, b0, b8, b1, ba, b2, aB, aC, aA, bb, aD, aU, bn, bk, bp, br, bf, bo, bs, bj, bg, bi, a9, a8, V, W, a7, aO, aK, aP, aI, aM, aN, bt, aJ, aL, bH, bA, bu, bD, by, bC, bx, bv, bz, bB, bG, bF, bE, bw, Z, ag, c2, a0, bM, bK, c0, bl, cA, b, f, ap, cz, cl, $, cB, az, aa, ab, bN, e, bY, ca, ci, cp, ck, cy, j, l, k, h, c9, c7, ak, aj, P, u, K, bh, ac, av, au, c8, ay, w, x, cC, cw, Y, a, d, n, an, T, O, L, _, X, cb, cq, af, bL, bO, aw, ai, o, t, c4, i, p, Q, ax, cv, r, c5, cx, s, c3, c6, co, cm, cn, be, bc, bd, cr, cu, ct, cs, U, a1, b_, ao } from "./aiws_write-bb3c8f2f.mjs";
import { h as h2 } from "./account-801269ef.mjs";
import { a as a10, D as D2, N as N2, r as r2, q as q2, g as g2, j as j2, f as f2, c, e as e2, b as b10, d as d2, k as k2, h as h3, i as i2, n as n2, o as o2, m as m2, l as l2, p as p2 } from "./ndn_types-53de9a82.mjs";
import { e as e3 } from "./content_objid-291a15e2.mjs";
import { APP_OPEN_ACTION, appWindowId, formatAppOpenUrl, isAppPath, parseAppOpenUrl, parseAppWindowId, parseBuckyosUrl, parseSystemOpenApp, readAppOpenRequest, readAppWindowDeclaration, resolveOpenApp, systemAppUrl, systemOpenAppUrl } from "./open-app.mjs";
import { g as g3, a as a11, r as r3 } from "./user_preferences-1d49850a.mjs";
import { i as isTimeZone, p as parseRRule, z as zonedToUtc, d as dayOf } from "./aiws_ext-373b3f9e.mjs";
import { A as A2, aA as aA2, h as h4, j as j3, g as g4, ax as ax2, ay as ay2, aD as aD2, aC as aC2, az as az2, aB as aB2, aO as aO2, aF as aF2, N as N3, aE as aE2, m as m3, a as a12, aG as aG2, ak as ak2, I as I2, R as R2, K as K2, L as L2, J as J2, S as S2, al as al2, ah as ah2, M as M2, T as T2, W as W2, aM as aM2, e as e4, b as b11, f as f3, aY as aY2, am as am2, au as au2, av as av2, b9 as b92, aQ as aQ2, Q as Q2, ab as ab2, a1 as a13, ao as ao2, aw as aw2, aU as aU2, aT as aT2, aS as aS2, b3 as b32, k as k3, l as l3, aW as aW2, bc as bc2, bd as bd2, at as at2, u as u2, t as t2, r as r4, ap as ap2, ar as ar2, a0 as a02, G as G2, a$ as a$2, ac as ac2, ae as ae2, ad as ad2, ag as ag2, af as af2, B as B2, a_ as a_2, b0 as b02, ai as ai2, aI as aI2, n as n3, b1 as b12, aJ as aJ2, aK as aK2, $ as $2, o as o3, q as q3, V as V2, aR as aR2, aH as aH2, a9 as a92, x as x2, Z as Z2, an as an2, E as E2, a8 as a82, X as X2, Y as Y2, D as D3, aP as aP2, c as c10, F as F2, ba as ba2, b7 as b72, H as H2, as as as2, aj as aj2, O as O2, C as C2, _ as _2, aV as aV2, a3 as a32, aL as aL2, b5 as b52, aN as aN2, s as s2, U as U2, aq as aq2, aX as aX2, a4 as a42, a5 as a52, P as P2, a2 as a22, a6 as a62, a7 as a72, b6 as b62, aZ as aZ2, aa as aa2, bb as bb2, w as w2, b8 as b82, b2 as b22, b4 as b42, y as y2, v as v2 } from "./aiws_ext-373b3f9e.mjs";
import { o as o4 } from "./object_url-56f9b371.mjs";
import { D as D4, a as a14 } from "./did_object_client-bdb03f21.mjs";
import { c as c11, i as i3, r as r5, p as p3, q as q4, d as d3, l as l4, k as k4, e as e5, j as j4, f as f4, m as m4, g as g5, a as a15, b as b13, A as A3, h as h5, y as y3, P as P3, R as R3, n as n4, w as w3, v as v3, o as o5, u as u3, z as z2, t as t3, s as s3, D as D5, x as x3, C as C3, B as B3, G as G3, F as F3, E as E3, H as H3 } from "./aicc_client-c43e5f3e.mjs";
import "./content.mjs";
import "./_md-9f003b9a.mjs";
const MAX_LOCATION = 1024;
const MAX_RULE_TEXT = 256;
function runtimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}
const cut = (text, max) => Array.from(text).slice(0, max).join("");
function localToInstant(local, tz) {
  const [date, time] = local.split("T");
  const [h6, mi, s4] = time.split(":").map(Number);
  return new Date(zonedToUtc(dayOf(date), h6 * 60 + mi, s4, tz)).toISOString();
}
function eventToCalendarRecord(event, objectId, opts = {}) {
  var _a, _b, _c, _d;
  const fallback = opts.tz && isTimeZone(opts.tz) ? opts.tz : runtimeZone();
  const zone = event.tz && isTimeZone(event.tz) ? event.tz : fallback;
  const ext = {};
  const values = { title: event.title };
  if (event.all_day) {
    values.all_day = true;
    values.start_date = event.start_date;
    if (event.end_date && event.end_date !== event.start_date)
      values.end_date = event.end_date;
    if (event.tz)
      ext.tz = zone;
    if ((_a = event.exdate) == null ? void 0 : _a.length)
      ext.exdate = [...event.exdate];
  } else if (event.start) {
    values.start = localToInstant(event.start, zone);
    if (event.end)
      values.end = localToInstant(event.end, zone);
    ext.tz = zone;
    if ((_b = event.exdate) == null ? void 0 : _b.length)
      ext.exdate = event.exdate.map((x4) => localToInstant(x4, zone));
  }
  if (event.status)
    values.status = event.status === "postponed" ? "tentative" : event.status;
  if (event.rrule) {
    try {
      parseRRule(event.rrule);
      ext.rrule = event.rrule;
    } catch {
      ext.rule_text = cut(event.rrule, MAX_RULE_TEXT);
    }
  }
  const location = [(_c = event.place) == null ? void 0 : _c.name, (_d = event.place) == null ? void 0 : _d.address].filter(Boolean).join(", ") || event.online_url;
  if (location)
    ext.location = cut(location, MAX_LOCATION);
  const source = { object: objectId, uid: event.uid };
  if (event.url)
    source.url = event.url;
  if (event.recurrence_id)
    source.recurrence_id = event.recurrence_id;
  ext.source = source;
  values.ext = ext;
  return values;
}
const sdkModule = createSDKModule("universal");
const buckyos = sdkModule.buckyos;
const initBuckyOS = sdkModule.initBuckyOS;
const getBuckyOSConfig = sdkModule.getBuckyOSConfig;
const getRuntimeType = sdkModule.getRuntimeType;
const getAppId = sdkModule.getAppId;
const getAppDid = sdkModule.getAppDid;
const getAppInstanceId = sdkModule.getAppInstanceId;
const getAppDataDir = sdkModule.getAppDataDir;
const getKEventClient = sdkModule.getKEventClient;
const createEventReader = sdkModule.createEventReader;
const create_event_reader = sdkModule.create_event_reader;
const subscribeKEvent = sdkModule.subscribeKEvent;
const attachEvent = sdkModule.attachEvent;
const removeEvent = sdkModule.removeEvent;
const getAccountInfo = sdkModule.getAccountInfo;
const getCurrentIdentity = sdkModule.getCurrentIdentity;
const getUserPreferences = sdkModule.getUserPreferences;
const onUserPreferencesChanged = sdkModule.onUserPreferencesChanged;
const loginByPassword = sdkModule.loginByPassword;
const loginByBrowserSSO = sdkModule.loginByBrowserSSO;
const loginByRuntimeSession = sdkModule.loginByRuntimeSession;
const login = sdkModule.login;
const logout = sdkModule.logout;
const getAppSetting = sdkModule.getAppSetting;
const setAppSetting = sdkModule.setAppSetting;
const getCurrentWalletUser = sdkModule.getCurrentWalletUser;
const resolve_did = sdkModule.resolve_did;
const walletSignWithActiveDid = sdkModule.walletSignWithActiveDid;
const openExternalUrl = sdkModule.openExternalUrl;
const getZoneHostName = sdkModule.getZoneHostName;
const getZoneServiceURL = sdkModule.getZoneServiceURL;
const getServiceRpcClient = sdkModule.getServiceRpcClient;
const getVerifyHubClient = sdkModule.getVerifyHubClient;
const getSystemConfigClient = sdkModule.getSystemConfigClient;
const getTaskManagerClient = sdkModule.getTaskManagerClient;
const getWorkflowClient = sdkModule.getWorkflowClient;
const getAiccClient = sdkModule.getAiccClient;
const getAiWorkspaceClient = sdkModule.getAiWorkspaceClient;
const getBucketClient = sdkModule.getBucketClient;
const getMsgQueueClient = sdkModule.getMsgQueueClient;
const getMsgCenterClient = sdkModule.getMsgCenterClient;
const getRepoClient = sdkModule.getRepoClient;
export {
  ae as ACCESS_DENIED_ERROR_CODE,
  aQ as AGENT_DELEGATE_TASK_SCHEMA_ID,
  c11 as AICC_AI_METHODS,
  i3 as AICC_API_TOKEN_METHODS,
  r5 as AICC_API_TOKEN_PREFIX,
  aV as AICC_COMPUTE_TASK_SCHEMA_ID,
  p3 as AICC_CONTRACT_VERSION,
  q4 as AICC_CONTRACT_VERSION_PARAM,
  d3 as AICC_CORE_METHODS,
  l4 as AICC_EXECUTION_MODES,
  k4 as AICC_FEATURES,
  e5 as AICC_MANAGEMENT_METHODS,
  j4 as AICC_METHODS,
  f4 as AICC_POLICY_METHODS,
  m4 as AICC_POLICY_REFUSAL_CODES,
  g5 as AICC_ROUTING_METHODS,
  a15 as AICC_SERVICE_SERVICE_NAME,
  b13 as AICC_SERVICE_SERVICE_PORT,
  A3 as AICC_SERVICE_UNIQUE_ID,
  h5 as AICC_VOICE_METHODS,
  A2 as AIWORKSPACE_SERVICE_NAME,
  aA2 as AIWS_BUILD_STATE_FILE,
  h4 as AIWS_COMMIT_MAX_BYTES,
  j3 as AIWS_COMMIT_MAX_OPERATIONS,
  g4 as AIWS_COMMIT_PART_BYTES,
  ax2 as AIWS_COMPONENT_FILE,
  ay2 as AIWS_COMPOSITION_FILE,
  aD2 as AIWS_DECLARATIVE_API_VERSION,
  aC2 as AIWS_HTML_API_VERSION,
  az2 as AIWS_MANIFEST_FILE,
  aB2 as AIWS_MANIFEST_VERSION,
  aO2 as AIWS_MAX_INLINE_BYTES,
  aF2 as AIWS_MAX_SOURCE_FILES,
  N3 as AIWS_PROTOCOL_VERSION,
  aE2 as AIWS_TEMPLATE_FORMAT,
  ah as ANONYMOUS_IDENTITY,
  aW as APP_INSTALL_TASK_SCHEMA_ID,
  ar as APP_LOGIN_EXCHANGE_METHOD,
  aq as APP_LOGIN_ISSUE_METHOD,
  as as APP_LOGIN_SETTINGS_GET_METHOD,
  at as APP_LOGIN_SETTINGS_SET_METHOD,
  APP_OPEN_ACTION,
  aY as APP_START_TASK_SCHEMA_ID,
  aX as APP_UNINSTALL_TASK_SCHEMA_ID,
  a_ as APP_UPDATE_BATCH_TASK_SCHEMA_ID,
  aZ as APP_UPDATE_TASK_SCHEMA_ID,
  m3 as AiWorkspaceClient,
  y3 as AiccClient,
  a12 as AiwsFailure,
  aG2 as AiwsSourceError,
  c1 as AudioError,
  bT as BNS_DNS_TXT_DEFAULT_TTL,
  bU as BNS_DNS_TXT_DOC_TYPE,
  bP as BNS_EVM_DEFAULT_GAS_LIMIT,
  bQ as BNS_EVM_DEFAULT_MAX_FEE_PER_GAS,
  bR as BNS_EVM_DEFAULT_MAX_PRIORITY_FEE_PER_GAS,
  bS as BNS_MAX_INLINE_DOCUMENT_BYTES,
  bV as BNS_PUBLISH_DOCUMENT_ABI,
  g as BS_SERVICE_TASK_MANAGER,
  B as BS_SERVICE_VERIFY_HUB,
  ak2 as BindFailure,
  bX as BnsEvmTxBuilder,
  bW as BnsEvmTxError,
  b$ as BnsTxExecutor,
  bZ as BnsTxExecutorError,
  m as BuckyOSSDK,
  I2 as CALENDAR_SCHEMA_ID,
  cf as COMPUTER_ELEMENT_ACTIONS,
  ce as COMPUTER_ELEMENT_STATES,
  cd as COMPUTER_ROLES,
  cc as COMPUTER_SEMANTIC_FORMAT,
  a6 as CONTACT_CHANGED_EVENT_PATTERN,
  a5 as CONTACT_TAG_HOMESTATION_FOLLOWING,
  a4 as CONTACT_TAG_ZONE_AGENT,
  a3 as CONTACT_TAG_ZONE_USER,
  bm as DEFAULT_CHILD_CONTROL_POLICY,
  al as DEFAULT_JUMP_BASE_URL,
  ad as DENY_REASONS,
  D4 as DIDObjectClient,
  a14 as DIDObjectError,
  a10 as DID_OBJECT_SERVICE_ID,
  D2 as DID_OBJECT_SERVICE_TYPE,
  aG as DOWNLOAD_TASK_SCHEMA_ID,
  E as EXTERNAL_PRINCIPAL_CLAIM,
  cg as ExecutorClient,
  cj as ExecutorCommandStream,
  ch as ExecutorStreamError,
  a2 as FRIEND_INTENT,
  aF as HUMAN_APPROVAL_SCHEMA_ID,
  aR as HUMAN_INPUT_TASK_SCHEMA_ID,
  am as JUMP_ACTION_PATHS,
  bJ as KEventClient,
  bI as KEventReader,
  v as MsgCenterClient,
  M as MsgQueueClient,
  N2 as NODE_IDENTITY_SCHEMA_V2,
  F as NOTIFY_ACTION_ANSWER,
  G as NOTIFY_ACTION_DISMISS,
  C as NOTIFY_CHOICE_CONTROL_ID,
  z as NOTIFY_DATA_VERSION,
  y as NOTIFY_DELIVERED_INTENT,
  J as NOTIFY_ERR_DISABLED,
  I as NOTIFY_ERR_NOT_DECLARED,
  N as NOTIFY_INTENT,
  H as NOTIFY_LINK_PATH,
  A as NOTIFY_SESSION_PREFIX,
  D as NOTIFY_TEXT_CONTROL_ID,
  aS as OPENDAN_ASYNC_TOOL_TASK_SCHEMA_ID,
  aT as OPENDAN_COMMAND_TASK_SCHEMA_ID,
  P3 as PROVIDER_ACCESS_DISABLED_REASON,
  aE as RAW_TASK_SCHEMA_ID,
  R3 as RPCError,
  R2 as RRuleError,
  q as RepoClient,
  R as RuntimeType,
  aH as SCHEDULER_DISPATCH_THUNK_TASK_SCHEMA_ID,
  K2 as SCHEDULE_CALENDAR_ID,
  L2 as SCHEDULE_SURFACE_ID,
  J2 as SCHEDULE_TODO_ID,
  S2 as SCHEDULE_WORKSPACE_NAME,
  al2 as STANDARD_SCHEMAS,
  ah2 as ScheduleClient,
  bq as StorageDomain,
  S as SystemConfigClient,
  b6 as TASK_ERR_ALREADY_COMPLETED,
  b5 as TASK_ERR_CONTROL_ALREADY_PENDING,
  b4 as TASK_ERR_CONTROL_NOT_AVAILABLE,
  b9 as TASK_ERR_IDEMPOTENCY_CONFLICT,
  b7 as TASK_ERR_INPUT_SCHEMA_MISMATCH,
  b3 as TASK_ERR_INVALID_PHASE,
  a$ as TASK_ERR_NOT_FOUND,
  b0 as TASK_ERR_PERMISSION_DENIED,
  b8 as TASK_ERR_RESULT_SCHEMA_MISMATCH,
  b1 as TASK_ERR_REVISION_CONFLICT,
  ba as TASK_ERR_SCHEMA_NOT_FOUND,
  b2 as TASK_ERR_STALE_RUNNER_EPOCH,
  aB as TASK_MANAGER_SERVICE_NAME,
  aC as TASK_MANAGER_SERVICE_PORT,
  aA as TASK_MANAGER_SERVICE_UNIQUE_ID,
  bb as TASK_MGR_ERROR_CODES,
  aD as TASK_POLICY_PRESET_COLLABORATIVE_TREE_V1,
  M2 as TODO_DONE,
  T2 as TODO_SCHEMA_ID,
  aU as TOOL_EXEC_BASH_TASK_SCHEMA_ID,
  bn as TaskAction,
  bk as TaskControlAction,
  bp as TaskDataScope,
  br as TaskEventType,
  bf as TaskExecutorKind,
  bo as TaskGrantScope,
  bs as TaskManagerClient,
  bj as TaskOutcome,
  bg as TaskPhase,
  bi as TaskWaitReasonKind,
  a9 as USER_GROUP_REF_PREFIX,
  a8 as USER_TYPE_GROUP_REF_PREFIX,
  V as VerifyHubClient,
  W as WEB3_BRIDGE_HOST,
  W2 as WEEKDAYS,
  a7 as WELL_KNOWN_CONTACT_TAGS,
  aO as WORKFLOW_EXECUTE_RPC_TASK_SCHEMA_ID,
  aK as WORKFLOW_MAP_SHARD_TASK_SCHEMA_ID,
  aP as WORKFLOW_RUN_TARGET_TASK_SCHEMA_ID,
  aI as WORKFLOW_RUN_TREE_TASK_SCHEMA_ID,
  aM as WORKFLOW_SCHEDULE_TASK_SCHEMA_ID,
  aN as WORKFLOW_SEND_MESSAGE_TASK_SCHEMA_ID,
  bt as WORKFLOW_SERVICE_NAME,
  aJ as WORKFLOW_STEP_TASK_SCHEMA_ID,
  aL as WORKFLOW_THUNK_TASK_SCHEMA_ID,
  bH as WorkflowClient,
  bA as WorkflowDefinitionStatus,
  bu as WorkflowErrorCode,
  bD as WorkflowHumanActionKind,
  by as WorkflowJoinMode,
  bC as WorkflowNodeRunState,
  bx as WorkflowOutputMode,
  bv as WorkflowRequestError,
  bz as WorkflowRetryFallback,
  bB as WorkflowRunStatus,
  bG as WorkflowScheduledTaskFireStatus,
  bF as WorkflowScheduledTaskMisfirePolicy,
  bE as WorkflowScheduledTaskStatus,
  bw as WorkflowStepType,
  Z as ZONE_USER_TYPES,
  ag as accessDenialOf,
  c2 as acquireBackgroundAudio,
  n4 as aiccErrorOf,
  w3 as aiccMessageFirstText,
  v3 as aiccMessageTextContent,
  o5 as aiccRefusalOf,
  u3 as aiccTextMessage,
  aM2 as aiwsContentDigest,
  e4 as aiwsPageUrl,
  b11 as aiwsReferenceUrl,
  f3 as aiwsTarget,
  aY2 as aiwsTemplateDigest,
  a0 as answerNotify,
  bM as appDidFromId,
  bK as appIdFromDid,
  appWindowId,
  attachEvent,
  c0 as audioCapabilities,
  bl as baselineTaskControlProfile,
  am2 as bindingAccepts,
  au2 as bindingsPayload,
  cA as blockCreate,
  b as bns,
  av2 as boundIds,
  f as bucket,
  buckyos,
  b92 as buildControl,
  aQ2 as buildFiles,
  ap as buildJumpUrl,
  Q2 as calendarFields,
  ab2 as calendarOccurrences,
  a13 as canonicalOriginal,
  cz as canvasCreate,
  cl as cellValue,
  ao2 as checkBindResult,
  aw2 as checkBindSteps,
  aU2 as checkComponent,
  aT2 as checkComposition,
  aS2 as checkDeclarative,
  b32 as collectSources,
  $ as commitNotifyAnswer,
  cB as commitOps,
  k3 as commitOverLimit,
  l3 as commitWithParts,
  aW2 as compatManifest,
  az as completeAppAccessTokenLogin,
  aa as contactTagApp,
  ab as contactTagKind,
  bc2 as controlSkeleton,
  bN as createAppInstanceId,
  bd2 as createControlSource,
  createEventReader,
  at2 as createOps,
  createSDKModule,
  e as createZoneClients,
  create_event_reader,
  u2 as dateOf,
  t2 as dayNumber,
  dayOf,
  r4 as daysInMonth,
  z2 as decisionRequirements,
  bY as decodeBnsPublishDocumentCalldata,
  ap2 as defaultOnBind,
  ar2 as defaultOnInit,
  ca as deleteRecording,
  a02 as deleteRecordsOp,
  G2 as describeRRule,
  ci as encodeExecutorControl,
  a$2 as ensureFolder,
  e3 as ensureObjId,
  ac2 as eventAddOps,
  ae2 as eventDeleteOps,
  ad2 as eventEditOps,
  ag2 as eventPostponeOps,
  af2 as eventSkipOps,
  eventToCalendarRecord,
  B2 as expandSeries,
  a_2 as exportBundle,
  cp as fieldAdd,
  ck as fieldNamed,
  b02 as findFolder,
  ai2 as findOccurrence,
  cy as folderCreate,
  aI2 as folderName,
  formatAppOpenUrl,
  n3 as formatRRule,
  getAccountInfo,
  j as getActiveRuntimeType,
  l as getActiveSessionToken,
  k as getActiveZoneGatewayOrigin,
  getAiWorkspaceClient,
  getAiccClient,
  getAppDataDir,
  getAppDid,
  getAppId,
  getAppInstanceId,
  getAppSetting,
  getBucketClient,
  g3 as getBuckyApi,
  getBuckyOSConfig,
  getCurrentIdentity,
  getCurrentWalletUser,
  h as getCurrentWalletUserFromHost,
  r2 as getDidIdentifier,
  q2 as getDidMethod,
  getKEventClient,
  getMsgCenterClient,
  getMsgQueueClient,
  c9 as getRecording,
  c7 as getRecordingStatus,
  getRepoClient,
  a11 as getRuntimeEnvironment,
  getRuntimeType,
  getServiceRpcClient,
  getSystemConfigClient,
  getTaskManagerClient,
  getUserPreferences,
  getVerifyHubClient,
  getWorkflowClient,
  getZoneHostName,
  getZoneServiceURL,
  b12 as hasControlSource,
  h2 as hashPassword,
  aJ2 as homeControlDir,
  aK2 as homeExportDir,
  ak as identityAllows,
  aj as identityKey,
  initBuckyOS,
  P as inputPrompt,
  $2 as insertRecordOp,
  t3 as isAiccAiMethod,
  s3 as isAiccApiTokenId,
  isAppPath,
  g2 as isBuckyOSAgentDocument,
  j2 as isBuckyOSDIDObjectCard,
  f2 as isBuckyOSDeviceDocument,
  c as isBuckyOSDeviceMiniDocument,
  e2 as isBuckyOSLocalNodeIdentityConfig,
  b10 as isBuckyOSOwnerDocument,
  d2 as isBuckyOSZoneBootDocument,
  k2 as isBuckyOSZoneConfig,
  h3 as isBuckyOSZoneDocument,
  o3 as isDate,
  u as isExternalPrincipal,
  q3 as isLeap,
  K as isNotifyClosed,
  V2 as isOrderKey,
  aR2 as isSourcePath,
  bh as isTerminalTaskPhase,
  isTimeZone,
  ac as isUserGroupRefTag,
  i2 as isW3CDIDDocumentBase,
  av as issueAppCustomerLink,
  au as issueAppLoginCode,
  aH2 as joinPath,
  c8 as listRecordings,
  a92 as localDate,
  x2 as localDay,
  login,
  ay as loginByAppAccessToken,
  loginByBrowserSSO,
  loginByPassword,
  loginByRuntimeSession,
  logout,
  w as mailboxAddress,
  x as mailboxResource,
  cC as markdownToBlocks,
  cw as move,
  Y as msgMachineData,
  n2 as namelib,
  a as ndm,
  d as ndm_proxy,
  n as ndn,
  Z2 as newRecordId,
  an2 as noUiDialogs,
  an as normalizeZoneHostname,
  T as notifyAnswerToTaskResult,
  O as notifyCategoryFromSessionId,
  L as notifyCategorySessionId,
  _ as notifyMessageData,
  X as notifyUrl,
  o4 as objectUrl,
  E2 as occurrenceId,
  cb as onRecordingState,
  onUserPreferencesChanged,
  openExternalUrl,
  cq as optionAdd,
  a82 as orderAt,
  X2 as orderKeyBetween,
  Y2 as orderKeysBetween,
  D3 as originalOf,
  aP2 as packBuildFiles,
  af as parseAccessDenial,
  c10 as parseAiwsReferenceUrl,
  bL as parseAppId,
  bO as parseAppInstanceId,
  aw as parseAppLoginExchangeResult,
  parseAppOpenUrl,
  parseAppWindowId,
  o2 as parseBuckyOSDIDDocument,
  m2 as parseBuckyOSDeviceMiniDocument,
  l2 as parseBuckyOSOwnerDocument,
  parseBuckyosUrl,
  ai as parseCurrentIdentity,
  F2 as parseOccurrenceId,
  parseRRule,
  o as parseSessionTokenClaims,
  parseSystemOpenApp,
  D5 as parseVideoPrompt,
  p2 as parseW3CDIDDocumentBase,
  t as parseZoneUserType,
  c4 as pauseRecording,
  i as pikg,
  p as portableName,
  Q as promptOptions,
  ba2 as pullControl,
  ax as randomAppLoginNonce,
  readAppOpenRequest,
  readAppWindowDeclaration,
  b72 as readBuildState,
  r3 as readUserPreferences,
  H2 as recurrencePresets,
  removeEvent,
  cv as rename,
  as2 as resolveBindings,
  r as resolveDidFromHost,
  resolveOpenApp,
  resolve_did,
  c5 as resumeRecording,
  aj2 as scheduleBoardOps,
  O2 as scheduleLabel,
  C2 as seriesStartOf,
  setAppSetting,
  cx as setProps,
  _2 as setValuesOps,
  aV2 as slotCells,
  s as sn,
  a32 as sortTodos,
  aL2 as sourceStateKey,
  b52 as sourcesDigest,
  aN2 as sourcesKey,
  s2 as splitCommitOperations,
  U2 as standardTableOp,
  c3 as startRecording,
  aq2 as stepsOnBind,
  c6 as stopRecording,
  subscribeKEvent,
  systemAppUrl,
  systemOpenAppUrl,
  co as tableDelete,
  cm as tableInsert,
  cn as tableSet,
  be as taskMgrErrorCode,
  bc as taskMgrTaskEventPath,
  bd as taskMgrTreeEventPath,
  aX2 as templateDir,
  cr as textAppend,
  cu as textDeleteBlocks,
  ct as textReplaceAll,
  cs as textReplaceBlock,
  a42 as todoAddOps,
  a52 as todoCompleteOps,
  P2 as todoFields,
  a22 as todoItem,
  a62 as todoMoveOps,
  a72 as todoUpdateOps,
  b62 as unbuiltChanges,
  x3 as validateAiccMessage,
  C3 as validateDecisionAnswers,
  B3 as validateDecisionRequest,
  U as validateNotifyAnswer,
  G3 as validateVideoEdit,
  F3 as validateVideoGeneration,
  E3 as validateVideoOutput,
  aZ2 as verifyBundle,
  H3 as videoGenerationRequirement,
  aa2 as viewerTimeZone,
  a1 as waitNotify,
  walletSignWithActiveDid,
  b_ as walletUserHasSnAccount,
  bb2 as watchControl,
  w2 as weekdayOf,
  b82 as writeBuildState,
  b22 as writeHomeFile,
  b42 as writeSourceFile,
  y2 as ymdOf,
  ao as zoneActionUrl,
  v2 as zonedParts,
  zonedToUtc
};
//# sourceMappingURL=index.mjs.map
