import { c as createSDKModule } from "./aiws_write-2c319e38.mjs";
import { ae, aL, aQ, ah, aR, am, al, an, ao, aT, aS, aV, aU, bZ, bO, bP, bK, bL, bM, bN, bQ, g, B, bS, bR, bW, bU, m, cb, ca, c9, c8, a6, a5, a4, a3, bh, ad, aB, E, cc, cf, cd, a2, aA, aM, bE, bD, v, M, F, G, C, z, y, J, I, N, H, A, D, aN, aO, az, q, R, aC, bl, S, b1, b0, a$, b4, b2, a_, aW, aX, b3, aY, b5, aZ, aw, ax, av, b6, ay, aP, bi, bf, bk, bm, ba, bj, bn, be, bb, bd, a9, a8, V, W, a7, aJ, aF, aK, aD, aH, aI, bo, aE, aG, bC, bv, bp, by, bt, bx, bs, bq, bu, bw, bB, bA, bz, br, Z, ag, b_, a0, bH, bF, bY, bg, cx, b, f, cw, ch, $, cy, au, aa, ab, bI, e, bT, c6, ce, cl, cg, cv, j, l, k, h, c5, c3, ak, aj, P, u, K, bc, ac, aq, ap, c4, at, w, x, cz, cs, Y, a, d, n, T, O, L, _, X, c7, cm, af, bG, bJ, ar, ai, o, t, c0, i, ct, p, Q, as, bX, cr, r, c1, cu, s, b$, c2, ck, ci, cj, b9, b7, b8, cn, cq, cp, co, U, a1, bV } from "./aiws_write-2c319e38.mjs";
import { h as h2 } from "./account-83b7c4cf.mjs";
import { a as a10, D as D2, N as N2, r as r2, q as q2, g as g2, j as j2, f as f2, c, e as e2, b as b10, d as d2, k as k2, h as h3, i as i2, n as n2, o as o2, m as m2, l as l2, p as p2 } from "./ndn_types-198c9793.mjs";
import { e as e3 } from "./content_objid-c7382be6.mjs";
import { APP_OPEN_ACTION, appWindowId, formatAppOpenUrl, isAppPath, parseAppOpenUrl, parseAppWindowId, parseBuckyosUrl, parseSystemOpenApp, readAppOpenRequest, readAppWindowDeclaration, resolveOpenApp, systemAppUrl, systemOpenAppUrl } from "./open-app.mjs";
import { g as g3, a as a11, r as r3 } from "./user_preferences-1d49850a.mjs";
import { i as isTimeZone, p as parseRRule, z as zonedToUtc, d as dayOf } from "./aiws_ext-2f2cf0f6.mjs";
import { A as A2, aE as aE2, h as h4, j as j3, g as g4, aB as aB2, aC as aC2, aH as aH2, aG as aG2, aD as aD2, aF as aF2, aS as aS2, aJ as aJ2, O as O2, aI as aI2, m as m3, a as a12, aK as aK2, ao as ao2, I as I2, J as J2, P as P2, R as R2, L as L2, M as M2, K as K2, S as S2, ap as ap2, al as al2, N as N3, T as T2, W as W2, aQ as aQ2, e as e4, b as b11, f as f3, b0 as b02, aq as aq2, ay as ay2, az as az2, bd as bd2, aU as aU2, V as V2, af as af2, a5 as a52, as as as2, aA as aA2, aY as aY2, aX as aX2, aW as aW2, b7 as b72, k as k3, l as l3, a_ as a_2, bg as bg2, bh as bh2, ax as ax2, u as u2, t as t2, r as r4, at as at2, av as av2, a4 as a42, G as G2, b3 as b32, ag as ag2, ai as ai2, ah as ah2, ak as ak2, aj as aj2, B as B2, b2 as b22, b4 as b42, am as am2, aM as aM2, n as n3, b5 as b52, aN as aN2, aO as aO2, a3 as a32, o as o3, q as q3, _ as _2, aV as aV2, aL as aL2, ad as ad2, x as x2, a1 as a13, ar as ar2, E as E2, ac as ac2, $ as $2, a0 as a02, D as D3, aT as aT2, c as c10, F as F2, X as X2, be as be2, bb as bb2, H as H2, aw as aw2, an as an2, Q as Q2, C as C2, a2 as a22, aZ as aZ2, a7 as a72, aP as aP2, b9 as b92, aR as aR2, s as s2, Y as Y2, Z as Z2, au as au2, a$ as a$2, a8 as a82, a9 as a92, U as U2, a6 as a62, aa as aa2, ab as ab2, ba as ba2, b1 as b12, ae as ae2, bf as bf2, w as w2, bc as bc2, b6 as b62, b8 as b82, y as y2, v as v2 } from "./aiws_ext-2f2cf0f6.mjs";
import { SCENE_OBJ_TYPE_KEY, SCENE_SCHEMA_BASE, SCENE_SCHEMA_DIALECT, SCHEMA_OBJ_TYPE, SceneValidator, formatSceneProblems, isFinalSchemaUrl, normalizeAjvErrors, sceneInstanceObjId, sceneProblems, schemaDocumentProblem, schemaMatches, schemaObjId } from "./aiws_scene.mjs";
import { o as o4 } from "./object_url-4957612c.mjs";
import { D as D4, a as a14 } from "./did_object_client-66525f71.mjs";
import { c as c11, i as i3, r as r5, p as p3, q as q4, d as d3, l as l4, k as k4, e as e5, j as j4, f as f4, m as m4, g as g5, a as a15, b as b13, A as A3, h as h5, y as y3, P as P3, R as R3, n as n4, w as w3, v as v3, o as o5, u as u3, z as z2, t as t3, s as s3, D as D5, x as x3, C as C3, B as B3, G as G3, F as F3, E as E3, H as H3 } from "./aicc_client-c43e5f3e.mjs";
import { DEFAULT_JUMP_BASE_URL, JUMP_ACTION_PATHS, buildJumpUrl, normalizeZoneHostname, zoneActionUrl } from "./invoke.mjs";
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
  aL as AGENT_DELEGATE_TASK_SCHEMA_ID,
  c11 as AICC_AI_METHODS,
  i3 as AICC_API_TOKEN_METHODS,
  r5 as AICC_API_TOKEN_PREFIX,
  aQ as AICC_COMPUTE_TASK_SCHEMA_ID,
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
  aE2 as AIWS_BUILD_STATE_FILE,
  h4 as AIWS_COMMIT_MAX_BYTES,
  j3 as AIWS_COMMIT_MAX_OPERATIONS,
  g4 as AIWS_COMMIT_PART_BYTES,
  aB2 as AIWS_COMPONENT_FILE,
  aC2 as AIWS_COMPOSITION_FILE,
  aH2 as AIWS_DECLARATIVE_API_VERSION,
  aG2 as AIWS_HTML_API_VERSION,
  aD2 as AIWS_MANIFEST_FILE,
  aF2 as AIWS_MANIFEST_VERSION,
  aS2 as AIWS_MAX_INLINE_BYTES,
  aJ2 as AIWS_MAX_SOURCE_FILES,
  O2 as AIWS_PROTOCOL_VERSION,
  aI2 as AIWS_TEMPLATE_FORMAT,
  ah as ANONYMOUS_IDENTITY,
  aR as APP_INSTALL_TASK_SCHEMA_ID,
  am as APP_LOGIN_EXCHANGE_METHOD,
  al as APP_LOGIN_ISSUE_METHOD,
  an as APP_LOGIN_SETTINGS_GET_METHOD,
  ao as APP_LOGIN_SETTINGS_SET_METHOD,
  APP_OPEN_ACTION,
  aT as APP_START_TASK_SCHEMA_ID,
  aS as APP_UNINSTALL_TASK_SCHEMA_ID,
  aV as APP_UPDATE_BATCH_TASK_SCHEMA_ID,
  aU as APP_UPDATE_TASK_SCHEMA_ID,
  m3 as AiWorkspaceClient,
  y3 as AiccClient,
  a12 as AiwsFailure,
  aK2 as AiwsSourceError,
  bZ as AudioError,
  bO as BNS_DNS_TXT_DEFAULT_TTL,
  bP as BNS_DNS_TXT_DOC_TYPE,
  bK as BNS_EVM_DEFAULT_GAS_LIMIT,
  bL as BNS_EVM_DEFAULT_MAX_FEE_PER_GAS,
  bM as BNS_EVM_DEFAULT_MAX_PRIORITY_FEE_PER_GAS,
  bN as BNS_MAX_INLINE_DOCUMENT_BYTES,
  bQ as BNS_PUBLISH_DOCUMENT_ABI,
  g as BS_SERVICE_TASK_MANAGER,
  B as BS_SERVICE_VERIFY_HUB,
  ao2 as BindFailure,
  bS as BnsEvmTxBuilder,
  bR as BnsEvmTxError,
  bW as BnsTxExecutor,
  bU as BnsTxExecutorError,
  m as BuckyOSSDK,
  I2 as CALENDAR_SCHEMA_ID,
  cb as COMPUTER_ELEMENT_ACTIONS,
  ca as COMPUTER_ELEMENT_STATES,
  c9 as COMPUTER_ROLES,
  c8 as COMPUTER_SEMANTIC_FORMAT,
  a6 as CONTACT_CHANGED_EVENT_PATTERN,
  a5 as CONTACT_TAG_HOMESTATION_FOLLOWING,
  a4 as CONTACT_TAG_ZONE_AGENT,
  a3 as CONTACT_TAG_ZONE_USER,
  bh as DEFAULT_CHILD_CONTROL_POLICY,
  DEFAULT_JUMP_BASE_URL,
  ad as DENY_REASONS,
  D4 as DIDObjectClient,
  a14 as DIDObjectError,
  a10 as DID_OBJECT_SERVICE_ID,
  D2 as DID_OBJECT_SERVICE_TYPE,
  aB as DOWNLOAD_TASK_SCHEMA_ID,
  E as EXTERNAL_PRINCIPAL_CLAIM,
  cc as ExecutorClient,
  cf as ExecutorCommandStream,
  cd as ExecutorStreamError,
  a2 as FRIEND_INTENT,
  aA as HUMAN_APPROVAL_SCHEMA_ID,
  aM as HUMAN_INPUT_TASK_SCHEMA_ID,
  JUMP_ACTION_PATHS,
  bE as KEventClient,
  bD as KEventReader,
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
  aN as OPENDAN_ASYNC_TOOL_TASK_SCHEMA_ID,
  aO as OPENDAN_COMMAND_TASK_SCHEMA_ID,
  J2 as PLACE_CATEGORIES,
  P2 as PLACE_SCHEMA_ID,
  P3 as PROVIDER_ACCESS_DISABLED_REASON,
  az as RAW_TASK_SCHEMA_ID,
  R3 as RPCError,
  R2 as RRuleError,
  q as RepoClient,
  R as RuntimeType,
  SCENE_OBJ_TYPE_KEY,
  SCENE_SCHEMA_BASE,
  SCENE_SCHEMA_DIALECT,
  aC as SCHEDULER_DISPATCH_THUNK_TASK_SCHEMA_ID,
  L2 as SCHEDULE_CALENDAR_ID,
  M2 as SCHEDULE_SURFACE_ID,
  K2 as SCHEDULE_TODO_ID,
  S2 as SCHEDULE_WORKSPACE_NAME,
  SCHEMA_OBJ_TYPE,
  ap2 as STANDARD_SCHEMAS,
  SceneValidator,
  al2 as ScheduleClient,
  bl as StorageDomain,
  S as SystemConfigClient,
  b1 as TASK_ERR_ALREADY_COMPLETED,
  b0 as TASK_ERR_CONTROL_ALREADY_PENDING,
  a$ as TASK_ERR_CONTROL_NOT_AVAILABLE,
  b4 as TASK_ERR_IDEMPOTENCY_CONFLICT,
  b2 as TASK_ERR_INPUT_SCHEMA_MISMATCH,
  a_ as TASK_ERR_INVALID_PHASE,
  aW as TASK_ERR_NOT_FOUND,
  aX as TASK_ERR_PERMISSION_DENIED,
  b3 as TASK_ERR_RESULT_SCHEMA_MISMATCH,
  aY as TASK_ERR_REVISION_CONFLICT,
  b5 as TASK_ERR_SCHEMA_NOT_FOUND,
  aZ as TASK_ERR_STALE_RUNNER_EPOCH,
  aw as TASK_MANAGER_SERVICE_NAME,
  ax as TASK_MANAGER_SERVICE_PORT,
  av as TASK_MANAGER_SERVICE_UNIQUE_ID,
  b6 as TASK_MGR_ERROR_CODES,
  ay as TASK_POLICY_PRESET_COLLABORATIVE_TREE_V1,
  N3 as TODO_DONE,
  T2 as TODO_SCHEMA_ID,
  aP as TOOL_EXEC_BASH_TASK_SCHEMA_ID,
  bi as TaskAction,
  bf as TaskControlAction,
  bk as TaskDataScope,
  bm as TaskEventType,
  ba as TaskExecutorKind,
  bj as TaskGrantScope,
  bn as TaskManagerClient,
  be as TaskOutcome,
  bb as TaskPhase,
  bd as TaskWaitReasonKind,
  a9 as USER_GROUP_REF_PREFIX,
  a8 as USER_TYPE_GROUP_REF_PREFIX,
  V as VerifyHubClient,
  W as WEB3_BRIDGE_HOST,
  W2 as WEEKDAYS,
  a7 as WELL_KNOWN_CONTACT_TAGS,
  aJ as WORKFLOW_EXECUTE_RPC_TASK_SCHEMA_ID,
  aF as WORKFLOW_MAP_SHARD_TASK_SCHEMA_ID,
  aK as WORKFLOW_RUN_TARGET_TASK_SCHEMA_ID,
  aD as WORKFLOW_RUN_TREE_TASK_SCHEMA_ID,
  aH as WORKFLOW_SCHEDULE_TASK_SCHEMA_ID,
  aI as WORKFLOW_SEND_MESSAGE_TASK_SCHEMA_ID,
  bo as WORKFLOW_SERVICE_NAME,
  aE as WORKFLOW_STEP_TASK_SCHEMA_ID,
  aG as WORKFLOW_THUNK_TASK_SCHEMA_ID,
  bC as WorkflowClient,
  bv as WorkflowDefinitionStatus,
  bp as WorkflowErrorCode,
  by as WorkflowHumanActionKind,
  bt as WorkflowJoinMode,
  bx as WorkflowNodeRunState,
  bs as WorkflowOutputMode,
  bq as WorkflowRequestError,
  bu as WorkflowRetryFallback,
  bw as WorkflowRunStatus,
  bB as WorkflowScheduledTaskFireStatus,
  bA as WorkflowScheduledTaskMisfirePolicy,
  bz as WorkflowScheduledTaskStatus,
  br as WorkflowStepType,
  Z as ZONE_USER_TYPES,
  ag as accessDenialOf,
  b_ as acquireBackgroundAudio,
  n4 as aiccErrorOf,
  w3 as aiccMessageFirstText,
  v3 as aiccMessageTextContent,
  o5 as aiccRefusalOf,
  u3 as aiccTextMessage,
  aQ2 as aiwsContentDigest,
  e4 as aiwsPageUrl,
  b11 as aiwsReferenceUrl,
  f3 as aiwsTarget,
  b02 as aiwsTemplateDigest,
  a0 as answerNotify,
  bH as appDidFromId,
  bF as appIdFromDid,
  appWindowId,
  attachEvent,
  bY as audioCapabilities,
  bg as baselineTaskControlProfile,
  aq2 as bindingAccepts,
  ay2 as bindingsPayload,
  cx as blockCreate,
  b as bns,
  az2 as boundIds,
  f as bucket,
  buckyos,
  bd2 as buildControl,
  aU2 as buildFiles,
  buildJumpUrl,
  V2 as calendarFields,
  af2 as calendarOccurrences,
  a52 as canonicalOriginal,
  cw as canvasCreate,
  ch as cellValue,
  as2 as checkBindResult,
  aA2 as checkBindSteps,
  aY2 as checkComponent,
  aX2 as checkComposition,
  aW2 as checkDeclarative,
  b72 as collectSources,
  $ as commitNotifyAnswer,
  cy as commitOps,
  k3 as commitOverLimit,
  l3 as commitWithParts,
  a_2 as compatManifest,
  au as completeAppAccessTokenLogin,
  aa as contactTagApp,
  ab as contactTagKind,
  bg2 as controlSkeleton,
  bI as createAppInstanceId,
  bh2 as createControlSource,
  createEventReader,
  ax2 as createOps,
  createSDKModule,
  e as createZoneClients,
  create_event_reader,
  u2 as dateOf,
  t2 as dayNumber,
  dayOf,
  r4 as daysInMonth,
  z2 as decisionRequirements,
  bT as decodeBnsPublishDocumentCalldata,
  at2 as defaultOnBind,
  av2 as defaultOnInit,
  c6 as deleteRecording,
  a42 as deleteRecordsOp,
  G2 as describeRRule,
  ce as encodeExecutorControl,
  b32 as ensureFolder,
  e3 as ensureObjId,
  ag2 as eventAddOps,
  ai2 as eventDeleteOps,
  ah2 as eventEditOps,
  ak2 as eventPostponeOps,
  aj2 as eventSkipOps,
  eventToCalendarRecord,
  B2 as expandSeries,
  b22 as exportBundle,
  cl as fieldAdd,
  cg as fieldNamed,
  b42 as findFolder,
  am2 as findOccurrence,
  cv as folderCreate,
  aM2 as folderName,
  formatAppOpenUrl,
  n3 as formatRRule,
  formatSceneProblems,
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
  c5 as getRecording,
  c3 as getRecordingStatus,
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
  b52 as hasControlSource,
  h2 as hashPassword,
  aN2 as homeControlDir,
  aO2 as homeExportDir,
  ak as identityAllows,
  aj as identityKey,
  initBuckyOS,
  P as inputPrompt,
  a32 as insertRecordOp,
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
  isFinalSchemaUrl,
  q3 as isLeap,
  K as isNotifyClosed,
  _2 as isOrderKey,
  aV2 as isSourcePath,
  bc as isTerminalTaskPhase,
  isTimeZone,
  ac as isUserGroupRefTag,
  i2 as isW3CDIDDocumentBase,
  aq as issueAppCustomerLink,
  ap as issueAppLoginCode,
  aL2 as joinPath,
  c4 as listRecordings,
  ad2 as localDate,
  x2 as localDay,
  login,
  at as loginByAppAccessToken,
  loginByBrowserSSO,
  loginByPassword,
  loginByRuntimeSession,
  logout,
  w as mailboxAddress,
  x as mailboxResource,
  cz as markdownToBlocks,
  cs as move,
  Y as msgMachineData,
  n2 as namelib,
  a as ndm,
  d as ndm_proxy,
  n as ndn,
  a13 as newRecordId,
  ar2 as noUiDialogs,
  normalizeAjvErrors,
  normalizeZoneHostname,
  T as notifyAnswerToTaskResult,
  O as notifyCategoryFromSessionId,
  L as notifyCategorySessionId,
  _ as notifyMessageData,
  X as notifyUrl,
  o4 as objectUrl,
  E2 as occurrenceId,
  c7 as onRecordingState,
  onUserPreferencesChanged,
  openExternalUrl,
  cm as optionAdd,
  ac2 as orderAt,
  $2 as orderKeyBetween,
  a02 as orderKeysBetween,
  D3 as originalOf,
  aT2 as packBuildFiles,
  af as parseAccessDenial,
  c10 as parseAiwsReferenceUrl,
  bG as parseAppId,
  bJ as parseAppInstanceId,
  ar as parseAppLoginExchangeResult,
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
  c0 as pauseRecording,
  i as pikg,
  X2 as placeFields,
  ct as placeViewport,
  p as portableName,
  Q as promptOptions,
  be2 as pullControl,
  as as randomAppLoginNonce,
  readAppOpenRequest,
  readAppWindowDeclaration,
  bb2 as readBuildState,
  r3 as readUserPreferences,
  bX as recognizeBuckyosLink,
  H2 as recurrencePresets,
  removeEvent,
  cr as rename,
  aw2 as resolveBindings,
  r as resolveDidFromHost,
  resolveOpenApp,
  resolve_did,
  c1 as resumeRecording,
  sceneInstanceObjId,
  sceneProblems,
  an2 as scheduleBoardOps,
  Q2 as scheduleLabel,
  schemaDocumentProblem,
  schemaMatches,
  schemaObjId,
  C2 as seriesStartOf,
  setAppSetting,
  cu as setProps,
  a22 as setValuesOps,
  aZ2 as slotCells,
  s as sn,
  a72 as sortTodos,
  aP2 as sourceStateKey,
  b92 as sourcesDigest,
  aR2 as sourcesKey,
  s2 as splitCommitOperations,
  Y2 as standardTableKind,
  Z2 as standardTableOp,
  b$ as startRecording,
  au2 as stepsOnBind,
  c2 as stopRecording,
  subscribeKEvent,
  systemAppUrl,
  systemOpenAppUrl,
  ck as tableDelete,
  ci as tableInsert,
  cj as tableSet,
  b9 as taskMgrErrorCode,
  b7 as taskMgrTaskEventPath,
  b8 as taskMgrTreeEventPath,
  a$2 as templateDir,
  cn as textAppend,
  cq as textDeleteBlocks,
  cp as textReplaceAll,
  co as textReplaceBlock,
  a82 as todoAddOps,
  a92 as todoCompleteOps,
  U2 as todoFields,
  a62 as todoItem,
  aa2 as todoMoveOps,
  ab2 as todoUpdateOps,
  ba2 as unbuiltChanges,
  x3 as validateAiccMessage,
  C3 as validateDecisionAnswers,
  B3 as validateDecisionRequest,
  U as validateNotifyAnswer,
  G3 as validateVideoEdit,
  F3 as validateVideoGeneration,
  E3 as validateVideoOutput,
  b12 as verifyBundle,
  H3 as videoGenerationRequirement,
  ae2 as viewerTimeZone,
  a1 as waitNotify,
  walletSignWithActiveDid,
  bV as walletUserHasSnAccount,
  bf2 as watchControl,
  w2 as weekdayOf,
  bc2 as writeBuildState,
  b62 as writeHomeFile,
  b82 as writeSourceFile,
  y2 as ymdOf,
  zoneActionUrl,
  v2 as zonedParts,
  zonedToUtc
};
//# sourceMappingURL=index.mjs.map
