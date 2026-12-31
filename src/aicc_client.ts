import { kRPCClient, RPCError } from './krpc_client'

export const AICC_SERVICE_UNIQUE_ID = 'aicc'
export const AICC_SERVICE_SERVICE_NAME = 'aicc'
export const AICC_SERVICE_SERVICE_PORT = 4040

export const AICC_AI_METHODS = {
  CHAT_COMPLETIONS_CREATE: 'chat.completions.create',
  IMAGES_GENERATE: 'images.generate',
  EMBEDDING_TEXT: 'embedding.text',
  EMBEDDING_MULTIMODAL: 'embedding.multimodal',
  RERANK: 'rerank',
  DECISION_EVALUATE: 'decision.evaluate',
  IMAGE_IMG2IMG: 'image.img2img',
  IMAGE_INPAINT: 'image.inpaint',
  IMAGE_UPSCALE: 'image.upscale',
  IMAGE_BG_REMOVE: 'image.bg_remove',
  VISION_OCR: 'vision.ocr',
  VISION_CAPTION: 'vision.caption',
  VISION_DETECT: 'vision.detect',
  VISION_SEGMENT: 'vision.segment',
  AUDIO_TTS: 'audio.tts',
  AUDIO_ASR: 'audio.asr',
  AUDIO_CAPTION: 'audio.caption',
  AUDIO_MUSIC: 'audio.music',
  AUDIO_ENHANCE: 'audio.enhance',
  VIDEO_GENERATE: 'video.generate',
  VIDEO_EDIT: 'video.edit',
  VIDEO_EXTEND: 'video.extend',
  VIDEO_UPSCALE: 'video.upscale',
  AGENT_COMPUTER_USE: 'agent.computer_use',
} as const

export const AICC_CORE_METHODS = {
  ROUTE_RESOLVE: 'route.resolve',
  HELPER_LLM_CHAT: 'helper.llm_chat',
  HELPER_TEXT_TO_IMAGE: 'helper.text_to_image',
  HELPER_VIDEO_GENERATE: 'helper.video_generate',
  INFERENCE_LOOKUP: 'inference.lookup',
  CANCEL: 'cancel',
} as const

export const AICC_MANAGEMENT_METHODS = {
  SERVICE_RELOAD_SETTINGS: 'service.reload_settings',
  USAGE_QUERY: 'usage.query',
  TRACE_QUERY: 'trace.query',
  ROUTING_GET: 'routing.get',
  ROUTING_PREVIEW: 'routing.preview',
  ROUTING_UPDATE: 'routing.update',
  PROVIDER_PREVIEW_RULES: 'provider.preview_rules',
  PROVIDER_CATALOG: 'provider.catalog',
  PROTOCOL_ADAPTER_LIST: 'protocol_adapter.list',
  PROVIDER_PROBE: 'provider.probe',
  PROVIDER_VALIDATE: 'provider.validate',
  PROVIDER_ADD: 'provider.add',
  PROVIDER_LIST: 'provider.list',
  PROVIDER_HEALTH: 'provider.health',
  PROVIDER_UPDATE: 'provider.update',
  PROVIDER_DELETE: 'provider.delete',
  PROVIDER_REFRESH_MODELS: 'provider.refresh_models',
  MODELS_LIST: 'models.list',
  METADATA_FEED_STATUS: 'metadata_feed.status',
  METADATA_FEED_CHECK_NOW: 'metadata_feed.check_now',
  METADATA_ITEMS_LIST: 'metadata_items.list',
} as const

/** User policy, Credit price list and Credit accounts (buckyos doc/aicc/aicc_user_policy.md). */
export const AICC_POLICY_METHODS = {
  POLICY_LIST: 'policy.list',
  POLICY_GET: 'policy.get',
  POLICY_UPSERT: 'policy.upsert',
  POLICY_DELETE: 'policy.delete',
  POLICY_EFFECTIVE: 'policy.effective',
  POLICY_STATUS: 'policy.status',
  PRICE_GET: 'price.get',
  PRICE_UPDATE: 'price.update',
  CREDIT_ACCOUNT_GET: 'credit.account.get',
  CREDIT_ACCOUNT_LIST: 'credit.account.list',
  CREDIT_LEDGER_LIST: 'credit.ledger.list',
  CREDIT_RECHARGE: 'credit.recharge',
  CREDIT_RECHARGE_GET: 'credit.recharge.get',
  CREDIT_ADJUST: 'credit.adjust',
  CREDIT_EXPORT: 'credit.export',
  CREDIT_IMPORT: 'credit.import',
} as const

/** The usecase table, routing groups and App bindings (buckyos doc/aicc/aicc_router.md §11–§12). */
export const AICC_ROUTING_METHODS = {
  ROUTING_USECASES: 'routing.usecases',
  ROUTING_USECASE_SET: 'routing.usecase.set',
  ROUTING_GROUPS_LIST: 'routing.groups.list',
  ROUTING_GROUPS_CREATE: 'routing.groups.create',
  ROUTING_GROUPS_UPDATE: 'routing.groups.update',
  ROUTING_GROUPS_DELETE: 'routing.groups.delete',
  ROUTING_BINDINGS_LIST: 'routing.bindings.list',
  ROUTING_BINDINGS_SET: 'routing.bindings.set',
  ROUTING_BINDINGS_REMOVE: 'routing.bindings.remove',
} as const

/** Personal voices (buckyos notepads/aicc-audio-tts-personal-voice-todo.md): registered once on a local device,
 * then named by `voice.voice_ref` in `audio.tts`. Not inference methods: no task and no usage event. */
export const AICC_VOICE_METHODS = {
  AUDIO_VOICE_CREATE: 'audio.voice.create',
  AUDIO_VOICE_LIST: 'audio.voice.list',
  AUDIO_VOICE_DELETE: 'audio.voice.delete',
} as const

/** API Tokens (buckyos doc/aicc/aicc_user_policy.md, notepads/aicc-zone-aicc-provider-todo.md §4.3). */
export const AICC_API_TOKEN_METHODS = {
  API_TOKEN_CREATE: 'api_token.create',
  API_TOKEN_LIST: 'api_token.list',
  API_TOKEN_REVOKE: 'api_token.revoke',
} as const

export const AICC_METHODS = { ...AICC_AI_METHODS, ...AICC_CORE_METHODS, ...AICC_MANAGEMENT_METHODS, ...AICC_POLICY_METHODS, ...AICC_ROUTING_METHODS, ...AICC_API_TOKEN_METHODS, ...AICC_VOICE_METHODS } as const
export type AiccAiMethod = typeof AICC_AI_METHODS[keyof typeof AICC_AI_METHODS]
const INFERENCE_HELPERS = [AICC_CORE_METHODS.HELPER_LLM_CHAT, AICC_CORE_METHODS.HELPER_TEXT_TO_IMAGE, AICC_CORE_METHODS.HELPER_VIDEO_GENERATE] as const
export type AiccInferenceMethod = AiccAiMethod | typeof INFERENCE_HELPERS[number]
export type AiccMethod = typeof AICC_METHODS[keyof typeof AICC_METHODS]
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }
export type ApiType = 'llm' | 'embedding.text' | 'embedding.multimodal' | 'decision' | 'rerank' | 'image.txt2img' |
  'image.img2img' | 'image.inpaint' | 'image.upscale' | 'image.bg_remove' | 'vision.ocr' | 'vision.caption' |
  'vision.detect' | 'vision.segment' | 'audio.tts' | 'audio.asr' | 'audio.caption' | 'audio.music' | 'audio.enhance' |
  'video.generate' | 'video.edit' | 'video.extend' | 'video.upscale' | 'agent.computer_use'
export type Capability = 'llm' | 'embedding' | 'decision' | 'rerank' | 'image' | 'vision' | 'audio' | 'video' | 'agent'
export type Feature = string
export const AICC_FEATURES = {
  PLAN: 'plan', TOOL_CALL: 'tool_call', JSON_SCHEMA: 'json_schema', WEB_SEARCH: 'web_search',
  VISION: 'vision', IMAGE_GENERATION: 'image_generation', ASR: 'asr', VIDEO_UNDERSTAND: 'video_understand',
} as const
export const AICC_EXECUTION_MODES = { IMMEDIATE: 'immediate', STREAM: 'stream' } as const
export type AiccExecutionMode = typeof AICC_EXECUTION_MODES[keyof typeof AICC_EXECUTION_MODES]

export type ResourceRef =
  | { kind: 'url'; url: string; mime_hint?: string }
  | { kind: 'base64'; mime: string; data_base64: string }
  | { kind: 'named_object'; obj_id: string }
export type AiRole = 'system' | 'user' | 'assistant' | 'tool' | 'developer'
export type AiToolResultContent =
  | { type: 'text'; text: string }
  | { type: 'image'; source: ResourceRef }
  | { type: 'document'; source: ResourceRef; title?: string }
export type AiContent =
  | AiToolResultContent
  | { type: 'tool_use'; call_id: string; name: string; args: Record<string, JsonValue> }
  | { type: 'tool_result'; call_id: string; content: AiToolResultContent[]; is_error?: boolean }
  | { type: 'thinking'; summary?: string; text?: string; provider_metadata?: JsonValue }
  | { type: 'provider_state'; provider: string; value: JsonValue }
export interface AiMessage { role: AiRole; content: AiContent[] }
export interface AiToolSpec { type?: string; name: string; description: string; args_json_schema: JsonValue; output_schema?: JsonValue }
export interface LlmJsonSchema { name?: string; schema: JsonValue; strict?: boolean }
export interface LlmResponseFormat { type: 'text' | 'json_schema'; json_schema?: LlmJsonSchema }
/** Usage of one call (Rust `AiUsage`); a dimension the Provider did not report is absent. `reported_cost` is the
 * amount the Provider itself reported, in the currency its Provider metadata declares; `cost` is the Provider cost
 * AICC settled the call at. Credit is charged from these (doc/aicc/aicc_user_policy.md). */
export interface AiUsage { input_tokens?: number; output_tokens?: number; total_tokens?: number;
  cache_read_input_tokens?: number; cache_write_input_tokens?: number; cache_write_1h_input_tokens?: number;
  reasoning_tokens?: number; audio_input_tokens?: number; image_input_tokens?: number; video_input_tokens?: number;
  audio_output_tokens?: number; image_output_tokens?: number; video_output_tokens?: number;
  image_units?: number; audio_seconds?: number; video_seconds?: number; reference_images?: number; request_units?: number;
  characters?: number; compute_seconds?: number; megapixels?: number; reported_cost?: number; cost?: AiCost }
export interface Money { amount: number; currency: string }
export type AiCost = Money
export interface AiArtifact { name: string; resource: ResourceRef; mime?: string; metadata?: JsonValue }
export type AiccErrorCode = 'invalid_request' | 'invalid_method' | 'schema_validation_failed' | 'invalid_model_name' |
  'resource_invalid' | 'no_provider_available' | 'no_candidate_model' | 'provider_start_failed' |
  'provider_error' |
  /** The model does not support the requested operation or parameters: change them, or choose another model explicitly. */
  'unsupported_operation' |
  'unsupported_execution_mode' | 'timeout' | 'budget_exceeded' | 'policy_denied' | 'idempotency_conflict' |
  'settings_revision_conflict' | 'cancelled' | 'internal_error' |
  /** A time window limit that applies to the call is used up (`details`: QuotaDenialDetails). */
  'quota_exhausted' |
  /** The model is priced for the caller and their AI Credit balance is not above zero
   * (`details`: CreditInsufficientDetails). Not a Provider account running out of credits. */
  'credit_insufficient' |
  /** Policies, the balance or a limit counter could not be read; retry later, never treat it as unlimited. */
  'quota_unavailable' |
  /** The Provider / model is not permitted to the caller (hidden identities are not disclosed), or it has no
   * price for a caller who pays (`details.reason === 'unpriced'`). */
  'resource_not_permitted' |
  /** The AICC user of a delegated run cannot be determined. */
  'attribution_unavailable' |
  /** The request does not fit the model's context window (Provider refusal or no window holds it): shrink the input; retrying it as is cannot succeed. */
  'context_length_exceeded' |
  /** The Provider's own account has no balance left (`details.provider_instance_name` names it): every call through it
   * fails until it is topped up; AICC sent the Zone owner a notification with its balance page. Not the caller's AI
   * Credit (`credit_insufficient`); never retriable. */
  'provider_balance_exhausted'
export interface AiccError { code: AiccErrorCode; message: string; provider_code?: string; retriable?: boolean; details?: JsonValue }
/** User policy refusals (doc/aicc/aicc_user_policy.md §6). */
export const AICC_POLICY_REFUSAL_CODES: readonly AiccErrorCode[] = ['quota_exhausted', 'credit_insufficient', 'quota_unavailable', 'resource_not_permitted', 'attribution_unavailable']
/** The AICC error of a failed AICC call. Every AICC error reaches the client as a detailed kRPC error: the wire
 * `code` beside the text and the whole `AiccError` as `data` (Rust `AiccError::to_krpc_error`); the text is never
 * parsed, and a detailed error of the transport (`http_error`, `transport`) is not an AICC error. Read without
 * `instanceof`: the error may come from another bundle of this SDK. */
export function aiccErrorOf(error: unknown): AiccError | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const { code, data } = error as { code?: unknown; data?: unknown }
  if (typeof code !== 'string' || !code || typeof data !== 'object' || data === null) return undefined
  const body = data as Partial<AiccError>
  if (body.code !== code || typeof body.message !== 'string') return undefined
  return {
    code: body.code,
    message: body.message,
    ...(body.provider_code !== undefined ? { provider_code: body.provider_code } : {}),
    ...(body.retriable !== undefined ? { retriable: body.retriable } : {}),
    ...(body.details !== undefined ? { details: body.details } : {}),
  }
}
/** The AICC error of a call refused under the user's AI policy (its `code` and `details`). */
export function aiccRefusalOf(error: unknown): AiccError | undefined {
  if (!(error instanceof RPCError)) return undefined
  const aicc = aiccErrorOf(error)
  if (!aicc || !AICC_POLICY_REFUSAL_CODES.includes(aicc.code)) return undefined
  return { code: aicc.code, message: aicc.message, retriable: aicc.retriable, details: aicc.details }
}
export interface SettingsRevisionConflictDetails { expected_revision: number; actual_revision: number }
export interface RouteTraceAttempt { step: number; exact_model: string; started_at: string; ended_at?: string;
  outcome: 'succeeded' | 'failed' | 'skipped'; error_code?: AiccErrorCode; fallback_reason?: string }
/** The kind of usecase-table layer that chose the model (no group ids): zone < assigned user group < user < App group < the request's `route_group`. */
export type RouteUsecaseLayer = 'default' | 'zone' | 'user_group' | 'user' | 'app_group' | 'route_group'
/** `fallback`: set when the answer did not come from the usecase's own model.
 *  `usecase_layer`: set when the request named a usecase; the request's `route_group` took effect only when it is `'route_group'`.
 *  `route_group_ignored`: the request's `route_group` does not exist or is not the caller's own, and was routed as if none was given. */
export interface RouteTrace { attempts: RouteTraceAttempt[]; final_model?: string; fallback?: RouteFallback;
  usecase_layer?: RouteUsecaseLayer; route_group_ignored?: boolean }
export interface AiToolCall { name: string; args: Record<string, JsonValue>; call_id: string }
export type AiMethodStatus = 'succeeded' | 'running' | 'failed'
export interface AiTaskOptions {
  parent_id?: string
  /** Store only an input summary in Task Manager and suppress provider echoes in task progress and errors.
   * AICC also does this automatically for Base64 and URL resources. INFO diagnostics and results are unchanged. */
  omit_input?: boolean
}
export interface AiOutputOptions { media_type?: string; size?: string; sample_rate?: number; fps?: number }
export interface ModelRequirement { decision?: DecisionRequirements; streaming?: boolean; tool_call?: boolean; json_schema?: boolean; web_search?: boolean;
  vision?: boolean; image_generation?: boolean; min_context_tokens?: number; video?: VideoGenerationRequirement }
export interface ModelDisable extends Omit<ModelRequirement, "decision" | "video"> {}
export interface HelperModelRequirement extends Omit<ModelRequirement, "decision"> {}
/** `no_fallback`: turn off the usecase's "when unavailable" policy for this request. */
export interface RoutePolicy { profile?: 'fast' | 'balanced' | 'quality'; local_only?: boolean;
  no_fallback?: boolean; explain?: boolean; allowed_provider_instances?: string[];
  blocked_provider_instances?: string[]; max_cost?: Money; max_latency_ms?: number }
export interface ModelItem { target: string; weight?: number }
export interface ModelItemPatch { target?: string; weight?: number }
export type AiccSchedulerProfile = 'latency_first' | 'quality_first' | 'balanced' | 'local_first' | 'strict_local'
export type LockedValue<T> = T | { value: T; locked?: boolean }
export interface AiccSchedulerProfileWeights { quality?: number; preference?: number; cache?: number; local?: number }
export interface AiccSchedulerProfileConfig { latency_first?: AiccSchedulerProfileWeights;
  quality_first?: AiccSchedulerProfileWeights; balanced?: AiccSchedulerProfileWeights; local_first?: AiccSchedulerProfileWeights;
  strict_local?: AiccSchedulerProfileWeights }
export interface AiccPolicyConfig { profile?: LockedValue<AiccSchedulerProfile>;
  scheduler_profiles?: LockedValue<AiccSchedulerProfileConfig>; local_only?: LockedValue<boolean>;
  explain?: LockedValue<boolean>;
  blocked_provider_instances?: LockedValue<string[]>; allowed_provider_instances?: LockedValue<string[]>;
  max_estimated_cost?: LockedValue<Money> }
export interface AiccLogicalNodeOverlay { children?: Record<string, AiccLogicalNodeOverlay>; source?: string;
  items?: Record<string, ModelItem>; item_overrides?: Record<string, ModelItemPatch>;
  exact_model_weights?: Record<string, number>; disable_line?: ModelDisable;
  policy?: AiccPolicyConfig; route_policy_override?: AiccPolicyConfig }
export type AiccRoutingCommand =
  | { kind: 'vendor_factor'; vendor: string; factor: number }
  | { kind: 'spec_factor'; spec: string; factor: number }
  | { kind: 'model_factor'; vendor: string; model: string; factor: number }
  | { kind: 'item_weight'; path: string; item: string; weight: number }
/** `usecases`: the administrator layer of the usecase table. */
export interface AiccRouteOverlay {
  logical_tree?: Record<string, AiccLogicalNodeOverlay>;
  global_exact_model_weights?: Record<string, number>; provider_weights?: Record<string, number>;
  routing_commands?: AiccRoutingCommand[]; policy?: AiccPolicyConfig; usecases?: AiccUsecaseRoutes
}

/** What a usecase does when the Provider of its model is unavailable: `none` (default) returns the real error; `same_model` uses the
 * same model on another Provider; `not_pricier` routes again without that Provider, only to a model known not to cost more;
 * `next_model` routes again without that Provider. */
export type OnUnavailable = 'none' | 'same_model' | 'not_pricier' | 'next_model'
/** One usecase in a layer or a routing group; absent fields follow the layer below. `model` is `model@provider`;
 * `enabled` only for `llm.fallback` in the administrator layer. */
export interface AiccUsecaseRoute { model?: LockedValue<string>; on_unavailable?: LockedValue<OnUnavailable>; enabled?: boolean }
export type AiccUsecaseRoutes = Record<string, AiccUsecaseRoute>
/** `coverage`: the usecase (`from`) had no model and the fallback LLM (`to` = `llm.fallback`) served it;
 * `unavailable`: the exact model `from` failed and its policy used `to`. */
export interface RouteFallback { kind: 'coverage' | 'unavailable'; from: string; to: string; policy?: OnUnavailable; reason?: string }
export type UsecaseModelState = 'available' | 'missing' | 'not_permitted' | 'unsuitable'
/** `fallback_llm`: served by the fallback LLM. */
export type UsecaseCoverage = 'covered' | 'fallback_llm' | 'uncovered'
/** `layer`: `zone`, `user` or `group:<id>`. */
export interface UsecaseLayerValue { layer: string; model?: string; model_locked?: boolean; model_state?: UsecaseModelState;
  on_unavailable?: OnUnavailable; on_unavailable_locked?: boolean; enabled?: boolean }
/** `model`: what this view routes the usecase to now; `*_source`: `default` or the layer that set it; `profile`: the scheduler profile of
 * the usecase's default route, used only when no layer chose a model (`profile_source`: `default`, the logical tree, or `zone`, the
 * administrator; `profile_locked`: requests cannot pick another); `fallback_to`: what the policy would use if the Provider of `model`
 * were unavailable (`fallback_note` says why it is empty); `detail`: the routing error, for administrators; `enabled`: the row of
 * `llm.fallback`. */
export interface UsecaseRow { usecase: string; api_type: string; model?: string; model_source?: string; on_unavailable: OnUnavailable;
  on_unavailable_source: string; model_locked?: boolean; on_unavailable_locked?: boolean; profile: AiccSchedulerProfile;
  profile_source: string; profile_locked?: boolean; layers?: UsecaseLayerValue[];
  fallback_to?: string; fallback_note?: string; coverage: UsecaseCoverage; coverage_reason?: string; detail?: string; enabled?: boolean;
  /** The logical tree marks the usecase essential: AI Center warns only while an essential usecase has no model. */
  essential?: boolean
  /** The usecase is no longer in the logical tree; the layers keep their settings. */
  removed?: boolean }
/** `view`: `self` (default), `zone` (administrators), `group:<id>`, `app:<app_id>`. `without_provider` (administrators): the table
 * as if that Provider were deleted or disabled. */
export interface RoutingUsecasesRequest { view?: string; without_provider?: string }
/** `revision`: what `routing.usecase.set` of this view's layer passes. */
/** Where the default layer (the logical tree) came from: `kind` is `preinstalled`, `publisher` or `local`; `iat` its release time. */
export interface DefaultTreeSource { kind: 'preinstalled' | 'publisher' | 'local'; publisher?: string; layer?: string; iat: number }
export interface RoutingUsecasesResponse { view: string; revision: number; settings_revision: number; fallback_llm_enabled: boolean;
  can_edit: boolean; rows: UsecaseRow[]; default_tree?: DefaultTreeSource }
export type UsecaseField = 'model' | 'on_unavailable' | 'profile'
/** `target`: `zone`, `user` or `group:<id>`; `locked` only for `zone`; `enabled` only for `llm.fallback` in `zone`; `profile` (and
 * clearing it) only for `zone`. A stale `revision` fails with `settings_revision_conflict`. */
export interface RoutingUsecaseSetRequest { target: string; usecase: string; model?: LockedValue<string>;
  on_unavailable?: LockedValue<OnUnavailable>; enabled?: boolean; profile?: LockedValue<AiccSchedulerProfile>; clear?: UsecaseField[];
  revision: number }
export interface RoutingUsecaseSetResponse { ok: boolean; revision: number }
/** `app_ids`: the Apps (or Agents) the group is bound to. */
export interface AiccRoutingGroup { group_id: string; name: string; usecases?: AiccUsecaseRoutes; version: number; updated_at_ms: number;
  app_ids?: string[] }
export interface RoutingGroupsListResponse { groups: AiccRoutingGroup[] }
export interface RoutingGroupCreateRequest { name: string; usecases?: AiccUsecaseRoutes }
export interface RoutingGroupUpdateRequest { group_id: string; version: number; name?: string; usecases?: AiccUsecaseRoutes }
export interface RoutingGroupDeleteRequest { group_id: string; version: number }
export interface RoutingGroupResponse { group: AiccRoutingGroup }
export interface RoutingOkResponse { ok: boolean }
export interface AiccRoutingBinding { app_id: string; group_id: string }
export interface AiccUserRoutingBinding { user_id: string; group_id: string; group_name: string }
export interface RoutingBindingsListResponse { bindings: AiccRoutingBinding[]; user_bindings: AiccUserRoutingBinding[] }
/** One usecase before and after a Provider is added (`provider.validate`). */
export interface UsecaseCoverageChange { usecase: string; before?: string; before_coverage: UsecaseCoverage; after?: string;
  after_coverage: UsecaseCoverage; essential?: boolean }

export interface RouteResolveRequest { trace_id?: string; execution_mode?: AiccExecutionMode; request_id?: string;
  api_type: ApiType; logical_model: string; requirements?: ModelRequirement;
  disable?: ModelDisable; policy?: RoutePolicy; estimated_input_tokens?: number; estimated_output_tokens?: number;
  /** A routing group of the caller's own user. */
  route_group?: string }
export interface RouteResolveResponse { selected_exact_model: string; selected_model_uid: string; provider_instance_name: string;
  provider_profile_id: string; protocol_adapter_id: string; model_driver_id: string; provider_driver?: string;
  origin_model_id: string; provider_model_id: string; operation: string; enabled_capabilities?: Feature[];
  disabled_capabilities?: Feature[]; route_trace?: RouteTrace; inventory_revision: string;
  /** Require true before sending content that depends on task_options.omit_input. Older servers may omit this. */
  supports_task_input_omission?: boolean }
export interface InferenceRequest { exact_model: string; trace_id?: string; execution_mode?: AiccExecutionMode;
  idempotency_key?: string; task_options?: AiTaskOptions }
export interface InferenceResponse { task_id: string; status: AiMethodStatus; usage?: AiUsage; cost?: AiCost;
  finish_reason?: string; provider_task_ref?: string; route_trace?: RouteTrace; event_ref?: string; error?: AiccError }
export interface InferenceLookupRequest { method: AiccInferenceMethod; idempotency_key: string }
/** Read-only snapshot of this caller's inference. Unknown usage must not be counted as zero. */
export interface InferenceLookupResponse {
  state: 'not_found' | 'submitted' | 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'
  task_id?: string
  usage_status: 'unknown' | 'reported'
  usage?: AiUsage
  upstream_cancel: 'unknown' | 'unsupported' | 'available' | 'ended' | 'stopped'
}
export interface AiccCancelAttempt {
  /** True only when AICC accepted this cancellation. Upstream confirmation is separate. */
  accepted: boolean
  outcome: 'not_found' | 'already_ended' | 'accepted' | 'unsupported' | 'not_accepted'
  /** Last lookup, before the cancel RPC if accepted. Call getStatus() for a fresh snapshot. */
  status: InferenceLookupResponse
}
export interface AiccInferenceHandle<T extends InferenceResponse> {
  readonly idempotencyKey: string
  /** The original RPC promise. The application decides when to stop waiting for it. */
  readonly result: Promise<T>
  getStatus(): Promise<InferenceLookupResponse>
  /** Bounded lookup retries cover calls still being admitted. Safe to retry after a miss. */
  cancel(): Promise<AiccCancelAttempt>
}
interface ChatFields { messages: AiMessage[]; tools?: AiToolSpec[]; response_format?: LlmResponseFormat; temperature?: number;
  top_p?: number; max_output_tokens?: number; seed?: number; stop?: string[]; output?: AiOutputOptions }
interface ImageGenerationFields { prompt: string; negative_prompt?: string; n?: number; aspect_ratio?: string; size?: string;
  quality?: string; style?: string; seed?: number; output?: AiOutputOptions }
export interface LlmChatInvokeRequest extends InferenceRequest, ChatFields { web_search?: boolean }
export interface LlmChatHelperRequest extends ChatFields { logical_model: string; requirements?: HelperModelRequirement; disable?: ModelDisable;
  trace_id?: string; execution_mode?: AiccExecutionMode; policy?: RoutePolicy; idempotency_key?: string;
  task_options?: AiTaskOptions; route_group?: string }
export interface LlmChatInvokeResponse extends InferenceResponse { message?: AiMessage; tool_calls?: AiToolCall[] }
export interface TextToImageInvokeRequest extends InferenceRequest, ImageGenerationFields {}
export interface TextToImageHelperRequest extends ImageGenerationFields { logical_model: string; requirements?: HelperModelRequirement;
  trace_id?: string; execution_mode?: AiccExecutionMode; disable?: ModelDisable; policy?: RoutePolicy;
  idempotency_key?: string; task_options?: AiTaskOptions; route_group?: string }
export interface TextToImageInvokeResponse extends InferenceResponse { images?: ResourceRef[]; provider_states?: AiContent[] }

export type EmbeddingTextItem = { type: 'text'; text: string; id?: string } | { type: 'resource'; resource: ResourceRef; id?: string }
export interface EmbeddingMultimodalItem { id: string; text?: string; image?: ResourceRef }
export interface EmbeddingChunking { strategy?: string; max_tokens?: number; overlap_tokens?: number }
export interface EmbeddingValue { index: number; id?: string; embedding: number[]; embedding_space_id: string }
export interface EmbeddingTextRequest extends InferenceRequest { items: EmbeddingTextItem[]; chunking?: EmbeddingChunking;
  embedding_space_id?: string; dimensions?: number; normalize?: boolean; prefer_artifact?: JsonValue }
export interface EmbeddingMultimodalRequest extends InferenceRequest { items: EmbeddingMultimodalItem[]; dimensions?: number; normalize?: boolean }
export interface EmbeddingTextResponse extends InferenceResponse { data?: EmbeddingValue[]; data_resource?: ResourceRef }
export type EmbeddingMultimodalResponse = EmbeddingTextResponse
export type DecisionText = string | JsonValue[] | { [key: string]: JsonValue }
export type DecisionQuestionType = 'choice' | 'score' | 'boolean'
export interface DecisionOption { id: string; description: DecisionText | null }
export interface DecisionBooleanCriteria { true?: DecisionText; false?: DecisionText }
export type DecisionQuestion =
  | { type: 'choice'; id: string; instructions: DecisionText; options: DecisionOption[] }
  | { type: 'score'; id: string; instructions: DecisionText; levels: DecisionText[] }
  | { type: 'boolean'; id: string; instructions: DecisionText; criteria?: DecisionBooleanCriteria }
export type DecisionAnswer =
  | { type: 'choice'; id: string; selected: string; probabilities: Record<string, number>; confidence?: number }
  | { type: 'score'; id: string; score: number; levels: DecisionText[]; probabilities: Record<string, number>; confidence?: number }
  | { type: 'boolean'; id: string; probability_true: number; confidence?: number }
export interface DecisionEvaluateRequest extends InferenceRequest { state: DecisionText; questions: DecisionQuestion[] }
export interface DecisionEvaluateResponse extends InferenceResponse { answers?: DecisionAnswer[]; model?: string }
export interface DecisionRequirements { question_types?: DecisionQuestionType[]; structured_state?: boolean; structured_rules?: boolean;
  question_count?: number; max_options?: number; max_levels?: number; input_bytes?: number; max_state_question_bytes?: number }

export interface RerankDocument { id: string; text?: string; resource?: ResourceRef; metadata?: JsonValue }
export interface RerankResult { index: number; id: string; score: number; document?: RerankDocument }
export interface RerankRequest extends InferenceRequest { query: string; documents: RerankDocument[]; n?: number; return_documents?: boolean }
export interface RerankResponse extends InferenceResponse { results?: RerankResult[] }
/** Image-to-image takes its size in `output.size`; text-to-image takes a top-level `size`. AICC normalizes the spelling. */
export interface ImageToImageRequest extends InferenceRequest { images: ResourceRef[]; prompt: string; negative_prompt?: string;
  aspect_ratio?: string; quality?: string; seed?: number; strength?: number; output?: AiOutputOptions }
export interface ImageInpaintRequest extends InferenceRequest { image: ResourceRef; mask: ResourceRef; prompt: string;
  mask_semantics?: 'white_area_is_edit_area' | 'black_area_is_edit_area' | 'alpha_zero_is_edit_area'; output?: AiOutputOptions }
export interface ImageUpscaleRequest extends InferenceRequest { image: ResourceRef; scale?: number; target_width?: number;
  target_height?: number; preserve_faces?: boolean; output?: AiOutputOptions }
export interface ImageBackgroundRemoveRequest extends InferenceRequest { image: ResourceRef; mode?: string; output?: AiOutputOptions }
export interface ImageToImageResponse extends InferenceResponse { images?: ResourceRef[]; provider_states?: AiContent[] }
export type ImageInpaintResponse = ImageToImageResponse
export interface ImageUpscaleResponse extends InferenceResponse { image?: ResourceRef }
export type ImageBackgroundRemoveResponse = ImageUpscaleResponse
export interface BoundingBox { format: 'xywh'; unit: 'px' | 'relative'; x: number; y: number; width: number; height: number }
export interface OcrLine { text: string; confidence?: number }
export interface OcrBlock { type: string; bbox: BoundingBox; lines?: OcrLine[] }
export interface OcrPage { page_index: number; width: number; height: number; blocks?: OcrBlock[] }
export interface VisionOcrRequest extends InferenceRequest { document: ResourceRef; level?: string; language_hints?: string[];
  return_layout?: boolean; return_artifacts?: string[] }
export interface VisionOcrResponse extends InferenceResponse { text?: string; pages?: OcrPage[]; artifacts?: Record<string, ResourceRef> }
export interface Caption { text: string; confidence?: number }
export interface VisionCaptionRequest extends InferenceRequest { image: ResourceRef; style?: string; language?: string; n?: number }
export interface VisionCaptionResponse extends InferenceResponse { captions?: Caption[] }
export interface Detection { label: string; class_id?: string; score: number; bbox: BoundingBox }
export interface VisionDetectRequest extends InferenceRequest { image: ResourceRef; classes?: string[]; score_threshold?: number;
  bbox_spec?: { format: 'xywh'; unit: 'px' | 'relative' } }
export interface VisionDetectResponse extends InferenceResponse { detections?: Detection[] }
export type SegmentationPrompt = { type: 'box'; bbox: BoundingBox } | { type: 'point'; x: number; y: number; label?: string } | { type: 'text'; text: string }
export type AiMask = { format: 'rle'; size: [number, number]; counts: string } | { format: 'polygon'; points: [number, number][] } |
  { format: 'bitmap_resource'; resource: ResourceRef }
export interface SegmentationMask { id: string; score: number; bbox?: BoundingBox; mask: AiMask }
export interface VisionSegmentRequest extends InferenceRequest { image: ResourceRef; prompt: SegmentationPrompt; mask_format?: string;
  return_bitmap_mask?: boolean }
export interface VisionSegmentResponse extends InferenceResponse { masks?: SegmentationMask[] }
export type VoiceGender = 'female' | 'male' | 'neutral'
export type VoiceStyle = 'bright' | 'upbeat' | 'informative' | 'firm' | 'excitable' | 'youthful' | 'breezy' | 'easy_going' |
  'breathy' | 'clear' | 'smooth' | 'gravelly' | 'soft' | 'even' | 'mature' | 'forward' | 'friendly' | 'casual' | 'gentle' |
  'lively' | 'knowledgeable' | 'warm'
/** Provider-independent voice requirements (Rust `VoiceSpec`). A Provider's native voice ID is not part of it.
 * `voice_ref` names a personal voice from `audioVoiceCreate`: the speaker is then fixed, `gender` is refused, and
 * only the model and device the voice was registered on serve the request. */
export interface VoiceSpec { language?: string; gender?: VoiceGender; style?: VoiceStyle; instructions?: string; voice_ref?: string }
export interface AudioTextToSpeechRequest extends InferenceRequest { text: string; voice: VoiceSpec; speed?: number; output?: AiOutputOptions }
export interface AudioTextToSpeechResponse extends InferenceResponse { audio?: ResourceRef }
/** Registers the caller's own voice on the local device that serves `exact_model`. `reference_text` is the
 * word-for-word transcript of `reference_audio` (an object in the Zone the caller may read, or inline bytes). */
export interface AudioVoiceCreateRequest { exact_model: string; reference_audio: ResourceRef; reference_text: string; name?: string; trace_id?: string }
export interface AudioVoiceInfo { voice_ref: string; exact_model: string; name?: string; created_at_ms: number }
export type AudioVoiceCreateResponse = AudioVoiceInfo
export interface AudioVoiceListResponse { voices: AudioVoiceInfo[] }
/** `device_cleared` is false while the device cannot be reached; the reference is unusable either way. */
export interface AudioVoiceDeleteResponse { voice_ref: string; deleted: boolean; device_cleared: boolean }
const VOICE_REF_PATTERN = /^vref_[0-9a-f]{32}$/
function voiceRef(value: string) {
  if (!VOICE_REF_PATTERN.test(value ?? '')) throw new RPCError('voice_ref must be a reference issued by audio.voice.create')
}
function validateVoiceSpec(voice: VoiceSpec) {
  const unknown = Object.keys(voice ?? {}).filter((key) => !['language', 'gender', 'style', 'instructions', 'voice_ref'].includes(key))
  if (unknown.length > 0) throw new RPCError(`unknown voice field \`${unknown[0]}\``)
  if (voice?.voice_ref !== undefined) {
    voiceRef(voice.voice_ref)
    if (voice.gender !== undefined) throw new RPCError('voice.gender cannot be combined with voice.voice_ref')
  }
}
export interface AsrSegment { id: string; start_seconds: number; end_seconds: number; text: string; speaker?: string; confidence?: number }
export interface AudioSpeechRecognitionRequest extends InferenceRequest { audio: ResourceRef; language?: string; timestamps?: string;
  diarization?: boolean; output_formats?: string[] }
export interface AudioSpeechRecognitionResponse extends InferenceResponse { text?: string; segments?: AsrSegment[];
  artifacts?: Record<string, ResourceRef>; diagnostic?: JsonValue }
/** `short`: one or two sentences on the most noticeable sound (default). `dense`: also instrumentation, timbre,
 * rhythm, dynamics and changes within the range. */
export type AudioCaptionStyle = 'short' | 'dense'
/** Seconds on the source audio (zero is the start of the resource, not of `time_range`). */
export interface AudioCaptionSegment { start_seconds: number; end_seconds: number; text: string }
/** `text` describes the whole requested range. `segments` is present only when `return_segments` was true; then it
 * has at least one segment and the segments cover the range end to end in time order. */
export interface AudioCaption { text: string; segments?: AudioCaptionSegment[] }
/** Describes a piece of music or a range of it (`time_range`, half-open, in source seconds). `language` is a BCP 47
 * tag for every description; `n` asks for that many independent candidates. Plain-text readers take `captions[0].text`. */
export interface AudioCaptionRequest extends InferenceRequest { audio: ResourceRef; time_range?: TimeRange; style?: AudioCaptionStyle;
  language?: string; n?: number; return_segments?: boolean }
export interface AudioCaptionResponse extends InferenceResponse { captions?: AudioCaption[] }
const LANGUAGE_TAG_PATTERN = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/
function validateAudioCaption(r: AudioCaptionRequest) {
  const range = r.time_range
  if (range !== undefined) {
    const { start_seconds: start, end_seconds: end } = range
    if (!Number.isFinite(start) || !Number.isFinite(end)) throw new RPCError('time_range bounds must be finite seconds')
    if (start < 0) throw new RPCError('time_range.start_seconds must not be negative')
    if (start >= end) throw new RPCError('time_range is empty: start_seconds must be before end_seconds')
  }
  if (r.n !== undefined && (!Number.isInteger(r.n) || r.n < 1)) throw new RPCError('n must be a positive number of candidates')
  if (r.style !== undefined && r.style !== 'short' && r.style !== 'dense') throw new RPCError('style must be `short` or `dense`')
  if (r.language !== undefined && !LANGUAGE_TAG_PATTERN.test(r.language)) throw new RPCError('language must be a BCP 47 tag such as zh-CN')
}
export interface MusicSection { name: string; start_seconds: number; end_seconds: number }
export interface MusicStructure { lyrics?: string; sections?: MusicSection[] }
export interface AudioMusicRequest extends InferenceRequest { prompt: string; duration_seconds?: number; instrumental?: boolean;
  lyrics?: string; seed?: number; output?: AiOutputOptions }
export interface AudioMusicResponse extends InferenceResponse { audio?: ResourceRef; structure?: MusicStructure }
export interface AudioEnhanceRequest extends InferenceRequest { audio: ResourceRef; task: string; strength?: number; return_stems?: boolean }
export interface AudioEnhanceResponse extends InferenceResponse { audio?: ResourceRef; stems?: ResourceRef[] }
export interface TimeRange { start_seconds: number; end_seconds: number }
/** Video generation inputs (doc/aicc/video_generation.md); `id` is referenced from the prompt as `@{id}`. */
export type KeyframePosition = 'start' | 'end'
export type VideoCondition =
  | { type: 'reference_image'; id: string; resource: ResourceRef }
  | { type: 'reference_video'; id: string; resource: ResourceRef; time_range?: TimeRange; include_audio?: boolean }
  | { type: 'reference_audio'; id: string; resource: ResourceRef; time_range?: TimeRange }
  | { type: 'keyframe'; id: string; resource: ResourceRef; position: KeyframePosition }
export type VideoConditionKind = VideoCondition['type']
export type VideoSize = { short_edge: number } | { width: number; height: number }
export type VideoAudioMode = 'auto' | 'generate' | 'none'
export interface VideoOutputSpec { duration_seconds?: number; aspect_ratio?: string; size?: VideoSize; fps?: number;
  audio?: VideoAudioMode; media_type?: string }
/** What a video request demands of a model; used by `route.resolve`, helpers and routing alike. */
export interface VideoGenerationRequirement { prompt?: boolean; negative_prompt?: boolean; seed?: boolean;
  reference_images?: number; reference_videos?: number; reference_audios?: number; keyframes?: KeyframePosition[];
  reference_video_audio?: boolean; time_ranges?: boolean; output?: VideoOutputSpec }
interface VideoGenerationFields { prompt?: string; negative_prompt?: string; conditions?: VideoCondition[];
  output?: VideoOutputSpec; seed?: number }
export interface VideoGenerateRequest extends InferenceRequest, VideoGenerationFields {}
export interface VideoGenerateHelperRequest extends VideoGenerationFields { logical_model: string; requirements?: HelperModelRequirement;
  trace_id?: string; execution_mode?: AiccExecutionMode; disable?: ModelDisable; policy?: RoutePolicy;
  idempotency_key?: string; task_options?: AiTaskOptions; route_group?: string }
export interface VideoEditRequest extends InferenceRequest { video: ResourceRef; prompt: string; output?: VideoOutputSpec }
export interface VideoExtendRequest extends InferenceRequest { video: ResourceRef; prompt: string; continuation_handle?: string;
  duration_seconds?: number; resolution?: string }
export interface VideoUpscaleRequest extends InferenceRequest { video: ResourceRef; target_resolution: string; denoise?: boolean;
  sharpen?: number; output?: AiOutputOptions }
export interface VideoMetadata { duration_seconds?: number; width?: number; height?: number; fps?: number; has_audio?: boolean }
export interface VideoDeviation { field: string; requested: JsonValue; actual: JsonValue; source: 'provider' | 'measured' }
/** `provider_metadata` is what the Provider reported; `measured_metadata` is read from the file by AICC when it had the bytes. */
export interface GeneratedVideo { resource: ResourceRef; media_type?: string; provider_metadata: VideoMetadata;
  measured_metadata?: VideoMetadata; last_frame?: ResourceRef; deviations?: VideoDeviation[] }
export interface VideoResponse extends InferenceResponse { videos?: GeneratedVideo[] }
export type VideoGenerateResponse = VideoResponse
export type VideoEditResponse = VideoResponse
export type VideoExtendResponse = VideoResponse
export type VideoUpscaleResponse = VideoResponse
export interface ComputerEnvironment { environment_id: string; session_id: string; screenshot: ResourceRef; viewport: { width: number; height: number } }
export type ComputerAction = { type: 'screenshot' } | { type: 'left_click' | 'right_click'; x: number; y: number } |
  { type: 'type'; text: string } | { type: 'key'; key: string } | { type: 'scroll'; delta_x: number; delta_y: number } |
  { type: 'wait'; duration_ms: number }
export interface ComputerUseRequest extends InferenceRequest { task: string; environment: ComputerEnvironment; allowed_actions: string[] }
export interface ComputerUseResponse extends InferenceResponse { actions?: ComputerAction[]; requires_next_observation?: boolean }

export type EmptyRequest = Record<string, never>
export type ServiceReloadSettingsRequest = EmptyRequest
export type RoutingGetRequest = EmptyRequest
/** `use` (default): what the caller may use; `manage` (admin): the whole inventory, each model marked `accessible`;
 * `provider`: what another AICC needs to add this one as a Provider (`AiccProviderView`). */
export type AiccListView = 'use' | 'manage' | 'provider'
export interface ListModelsRequest { view?: AiccListView }
export type ProviderCatalogRequest = EmptyRequest
export type ProtocolAdapterListRequest = EmptyRequest
export interface CancelRequest { task_id: string }
export interface ServiceReloadSettingsResponse { ok: boolean; settings_revision: number }
export type PolicySource = 'admin' | 'user'
/** `type:admin|user|limited`, `group:<id>`, `user:<id>` (user side: the more specific overrides), `app:<id>`,
 * `user_app:<user>/<app>` (App side: only narrows), `token:<id>` (an API Token: the most specific layer of a group
 * token, a narrowing layer of a sub-account token). */
export type PolicySubject = string
export type LimitPeriod = '5h' | '24h' | '7d'
export type LimitUnit = 'credit' | 'token'
/** `amount`: a decimal string (Credit, up to six decimals) or a whole number of tokens; `'0'` forbids use. */
export interface PolicyLimit { period: LimitPeriod; unit: LimitUnit; amount: string }
export type ProviderVisibility = 'all_models' | 'selected_models' | 'hidden'
export interface ProviderPolicy { visible?: ProviderVisibility; price_coefficient?: number; limits?: PolicyLimit[] }
export interface ModelPolicy { visible?: boolean; price_coefficient?: number; limits?: PolicyLimit[] }
/** Every field is optional: an absent field has no opinion. */
export interface PolicyBody { all_providers?: boolean; price_coefficient?: number; limits?: PolicyLimit[];
  providers?: Record<string, ProviderPolicy>; models?: Record<string, ModelPolicy>;
  /** The account may issue sub-account API Tokens and may be used by another Zone's AICC (user side layers only). */
  provider_access?: boolean }
export interface AiccPolicy { policy_id: string; source: PolicySource; subject: PolicySubject; enabled: boolean; body: PolicyBody;
  version: number; created_by: string; created_at_ms: number; updated_by: string; updated_at_ms: number }
export interface AiccPolicyView { policy: AiccPolicy; editable: boolean; unavailable_resources?: string[] }
export interface PolicyDraft { source?: PolicySource; subject: PolicySubject; enabled?: boolean; body?: PolicyBody }
export interface PolicyListRequest { scope?: 'mine' | 'manage' }
export interface PolicyListResponse { policies: AiccPolicyView[] }
export interface PolicyAuditRecord { audit_id: string; target_type: string; target_id: string; action: string; operator: string;
  before?: JsonValue; after?: JsonValue; created_at_ms: number }
export interface PolicyGetResponse { policy: AiccPolicyView; audit?: PolicyAuditRecord[] }
export interface PolicyUpsertRequest { draft: PolicyDraft; expected_version?: number }
/** `user`: the charged user (a group API Token is its own user `token:<id>`); `token`: a sub-account API Token's own limits. */
export type LimitCounter = { type: 'user'; user_id: string } | { type: 'app'; app_id: string } |
  { type: 'user_app'; user_id: string; app_id: string } | { type: 'token'; token_id: string }
export type LimitResource = { type: 'all' } | { type: 'provider'; provider_instance_name: string } |
  { type: 'model'; exact_model: string } | { type: 'hidden' }
export type LimitStatus = 'normal' | 'near_limit' | 'exhausted' | 'forbidden'
export interface EffectiveLimit { policy_id: string; source: PolicySource; subject: PolicySubject; counter: LimitCounter;
  resource: LimitResource; period: LimitPeriod; unit: LimitUnit; amount: string; used: string; window_start_ms?: number;
  /** End of the current window; absent when no window is open (it starts at the next use). */
  reset_at_ms?: number; status: LimitStatus }
export type CreditPriceSource = 'exact' | 'model' | 'provider_cost'
export type CreditPriceState = 'free' | 'priced' | 'unpriced'
/** A model's price for one caller. `pricing` token rates are per million tokens. */
export interface ModelCreditPrice { state: CreditPriceState; source?: CreditPriceSource; entry_key?: string; pricing?: JsonValue;
  provider_cost_currency?: string; credit_rate?: number; provider_coefficient: number; model_coefficient: number }
export interface EffectiveModel { exact_model: string; provider_instance_name: string; visible_from: string[];
  coefficient_from?: string[]; price: ModelCreditPrice; usable: boolean }
export interface PolicyEffectiveRequest { user_id?: string; app_id?: string; draft?: PolicyDraft }
export interface PolicyEffectiveResponse { user_id: string; app_id?: string; balance: string; models: EffectiveModel[];
  limits: EffectiveLimit[]; unpriced_models?: string[]; added?: string[]; removed?: string[]; affected_users?: string[];
  caller_loses?: string[];
  /** The user may issue sub-account API Tokens and may be used by another Zone's AICC; `provider_access_from` is
   * the policy (subject) it comes from. */
  provider_access: boolean; provider_access_from?: string }
export interface PolicyStatusRequest { app_id?: string }
export interface PolicyStatusResponse { user_id: string; balance: string; limits: EffectiveLimit[]; near_limit_count: number;
  exhausted_count: number }
/** `entry_key`: `model:<model_driver_id>:<origin_model_id>` or `exact:<provider_model_id>[:variant]@<instance>`;
 * `pricing` has the shape of a Provider price (`currency` CREDIT, token rates per million tokens). */
export interface PriceEntry { entry_key: string; pricing: JsonValue; note?: string; updated_by: string; updated_at_ms: number }
export interface PriceEntryInput { entry_key: string; pricing: JsonValue; note?: string }
export interface PriceGetResponse { revision: number; entries: PriceEntry[]; credit_rates?: Record<string, number>; unpriced_models?: string[] }
export interface PriceUpdateRequest { expected_revision: number; upserts?: PriceEntryInput[]; deletes?: string[];
  credit_rates?: Record<string, number> }
/** `user_id`: an account of the Zone, or `token:<id>` for a group API Token (`label`: its name). */
export interface CreditAccount { user_id: string; balance: string; updated_at_ms: number; label?: string }
/** `transfer_out` / `transfer_in`: a balance moved to or from another Zone's AICC; neither a recharge nor a charge. */
export type CreditEntryKind = 'recharge' | 'adjust' | 'transfer_out' | 'transfer_in'
/** `origin_zone`: the Zone (DID) that wrote a record imported with `credit.import`; absent for this Zone's own. */
export interface CreditEntry { entry_id: string; user_id: string; kind: CreditEntryKind; amount: string; balance_after: string;
  recharge_id?: string; external_ref?: JsonValue; operator: string; note?: string; created_at_ms: number; origin_zone?: string }
export type CreditChargeStatus = 'charged' | 'free' | 'unpriced' | 'unknown_usage'
export interface CreditCharge { attempt_id: string; task_id: string; user_id: string; app_id?: string; operator_id?: string;
  provider_instance_name: string; exact_model: string; admitted_at_ms: number; tokens: number; amount: string;
  status: CreditChargeStatus; settled_at_ms: number; origin_zone?: string }
export type CreditLedgerItem = ({ type: 'entry' } & CreditEntry) | ({ type: 'charge' } & CreditCharge)
export interface CreditLedgerListRequest { user_id?: string; start_time_ms?: number; end_time_ms?: number; cursor?: string; limit?: number }
export interface CreditLedgerListResponse { user_id: string; balance: string; items: CreditLedgerItem[]; next_cursor?: string }
/** `recharge_id` is the idempotency key (a payment order id); `external_ref` is kept, never interpreted. */
export interface CreditRechargeRequest { user_id: string; recharge_id: string; amount: string; note?: string; external_ref?: JsonValue }
export interface CreditAdjustRequest { user_id: string; adjust_id: string; amount: string; note: string; external_ref?: JsonValue }
export interface CreditEntryResponse { entry: CreditEntry; account: CreditAccount; replayed: boolean }
/** `credit.export`: one page of the Credit data of the account `did` is bound to; `transfer_id` also moves the balance out
 * (once per id). `limit` defaults to 500, at most 1000. */
export interface CreditExportRequest { did: string; transfer_id?: string; cursor?: string; limit?: number }
/** `amount`: what the target adds (the balance before the transfer; negative for a debt). */
export interface CreditTransfer { transfer_id: string; amount: string; created_at_ms: number }
export type CreditExportRecord = ({ type: 'entry' } & CreditEntry) | ({ type: 'charge' } & CreditCharge) |
  ({ type: 'usage' } & AiccUsageEvent)
/** The answer of `credit.export` and, unchanged, the request of `credit.import`. */
export interface CreditExport { did: string; source_zone: string; user_id: string; exported_at_ms: number; balance: string;
  transfer?: CreditTransfer; records: CreditExportRecord[]; next_cursor?: string }
export interface CreditImportResponse { user_id: string; inserted: number; updated: number; skipped: number;
  conflicts?: string[]; transfer?: CreditEntry; transfer_replayed?: boolean; account: CreditAccount }
export interface QuotaBlockingLimit { policy_id: string; source: PolicySource; subject: PolicySubject; resource: LimitResource;
  period: LimitPeriod; unit: LimitUnit; used: string; amount: string; reset_at_ms?: number }
/** `details` of `quota_exhausted`. */
export interface QuotaDenialDetails { provider_instance_name: string; exact_model: string; blocking: QuotaBlockingLimit[];
  reset_at_ms: number | null }
/** `details` of `credit_insufficient`. */
export interface CreditInsufficientDetails { balance: string; provider_instance_name: string; exact_model: string }
/** `details.reason` of `resource_not_permitted` when a sub-account API Token or a cross-Zone login is used while the
 * account's `provider_access` is off. */
export const PROVIDER_ACCESS_DISABLED_REASON = 'provider_access_disabled'
export interface ProviderAccessDeniedDetails { reason: typeof PROVIDER_ACCESS_DISABLED_REASON }
/** AICC contract version. Version 1 is the 0.7.0 interface. Version 2 adds `inference.lookup`.
 * Version 3 adds `task_options.omit_input` and `route.resolve` support reporting.
 * Sent by a calling AICC in the reserved kRPC parameter `aicc_contract_version`. */
export const AICC_CONTRACT_VERSION = 3
export const AICC_CONTRACT_VERSION_PARAM = 'aicc_contract_version'
/** API keys are `bkai_<16 lowercase hex token id>_<64 hex secret>`. */
export const AICC_API_TOKEN_PREFIX = 'bkai_'
export function isAiccApiTokenId(value: string): boolean { return /^[0-9a-f]{16}$/.test(value) }
/** `group`: issued by an administrator for a user group, its own Credit account `token:<id>`; `sub_account`: issued
 * under a user's name, charges that user and only narrows the user's policy. */
export type ApiTokenKind = 'group' | 'sub_account'
/** `suspended`: the group of a group token no longer exists, or the account of a sub-account token is not active or
 * has `provider_access` off. */
export type ApiTokenState = 'active' | 'expired' | 'revoked' | 'suspended'
/** An API Token as listed; never carries the secret. `balance`: Credit of a group token. */
export interface ApiTokenView { token_id: string; kind: ApiTokenKind; group_id?: string; owner_user_id?: string; name: string;
  created_by: string; created_at_ms: number; expires_at_ms?: number; revoked_at_ms?: number; last_used_at_ms?: number;
  state: ApiTokenState; balance?: string }
/** `group_id`: a group token (administrators only); otherwise a sub-account token of `user_id` (default: the caller). */
export interface ApiTokenCreateRequest { name: string; expires_at_ms?: number; group_id?: string; user_id?: string }
/** `api_key`: the full `bkai_…` key, returned this once; AICC keeps only its hash. */
export interface ApiTokenCreateResponse { token: ApiTokenView; api_key: string }
export interface ApiTokenListRequest { group_id?: string; user_id?: string; include_revoked?: boolean }
export interface ApiTokenListResponse { tokens: ApiTokenView[] }
export interface ApiTokenRevokeRequest { token_id: string }
export interface ApiTokenRevokeResponse { token: ApiTokenView }
/** One execution path of a model in the Provider view; an external caller may use `immediate` only. */
export interface AiccProviderViewOperation { api_type: ApiType; execution_modes: ProtocolExecutionMode[] }
export type AiccProviderViewAvailability = 'available' | 'unavailable'
/** One exact model an external caller may use, with the Model Driver identity the downstream matches. */
export interface AiccProviderViewModel { exact_model: string; provider_instance_name: string; provider_model_id: string;
  variant?: string; model_driver_id: string; origin_model_id: string; api_types: ApiType[]; operations: AiccProviderViewOperation[];
  capabilities?: Record<string, JsonValue>; canonical_fields?: Record<string, JsonValue>; video?: JsonValue;
  credit_price: ModelCreditPrice; availability: AiccProviderViewAvailability }
/** `models.list` with `view: 'provider'`. `revision` changes whenever the listed models or their prices change. */
export interface AiccProviderView { contract_version: number; revision: string; models: AiccProviderViewModel[] }
export interface ProviderCatalogEntry { provider_profile_id: string; display_name: string; base_url: string;
  protocol_adapter_id: string; extra_protocol_adapters?: string[]; state_namespace?: string; provider_rules_id?: string; rules_catalog?: JsonValue; model_driver_overrides?: Record<string, string>; ui_hints?: Record<string, JsonValue> }
export interface ProviderRulesPreviewRequest { provider_instance_name: string; rules_catalog: JsonValue; model_ids: string[] }
export interface ProviderRulesPreviewResponse { resolved_model_rules: Record<string, JsonValue> }
export interface ProviderCatalogResponse { generation: number; providers: ProviderCatalogEntry[] }
export type ProtocolAdapterStatus = 'stable' | 'preview' | 'deprecated'
export type ProtocolExecutionMode = 'immediate' | 'stream' | 'native_task'
export interface ProtocolAdapterOperation { operation_id: string; api_types: ApiType[]; capabilities: Capability[];
  supported_features: string[]; execution_modes: ProtocolExecutionMode[]; supports_cancel: boolean; supports_webhook: boolean }
/** How `provider.probe` tells whether an endpoint serves a client: an empty JSON POST to `path` under the rendered `base_url` template. */
export interface ProtocolAdapterProbe { base_url: string; path: string }
export interface ProtocolAdapterView { default_operations?: Record<string, string>; protocol_family_id: string; protocol_adapter_id: string;
  /** Custom Provider instances may list this client. */
  custom_provider_selectable?: boolean; interface_generation: string; status: ProtocolAdapterStatus;
  /** The client's base URL template when an instance names none: `{base}` is the instance base URL, `{origin}` its scheme and host. */
  default_base_url: string; probe?: ProtocolAdapterProbe; base_adapter_id?: string; operations: ProtocolAdapterOperation[] }
export interface ProtocolAdapterListResponse { adapters: ProtocolAdapterView[] }
export type ProviderCredentialKind = 'bearer' | 'named_header' | 'fal_key' | 'glm_jwt'
/** How the instance secret is presented to one protocol client. */
export interface ProviderClientCredential { kind: ProviderCredentialKind; header_name?: string }
/** One protocol client of a custom Provider instance; the first item of the list is the default client. */
export interface ProviderProtocolAdapter { id: string;
  /** `{base}` is the instance base URL, `{origin}` its scheme and host, or an absolute URL for another host; the client's own default when absent. */
  base_url?: string;
  /** The client's own credential contract when absent. */
  credential?: ProviderClientCredential }
/** `provider.probe`: the endpoint's base URL and the secret the instance would carry, if any. The probe writes no settings. */
export interface ProviderProbeRequest { base_url: string; credentials?: JsonValue }
/** `present`: 2xx, 400, 415 or 422; `unauthorized`: 401 or 403; `absent`: 404 or 405; `unknown`: a timeout, 5xx or any other answer. */
export type ProviderProbeStatus = 'present' | 'unauthorized' | 'absent' | 'unknown'
export interface ProviderProbeEvidence { method: string; url: string; http_status?: number; error?: string }
/** A Known Provider whose software signature the endpoint answers. */
export interface ProviderProbeSoftware { provider_profile_id: string; display_name: string; evidence: ProviderProbeEvidence }
export interface ProviderProbeFamily { protocol_family_id: string; status: ProviderProbeStatus; evidence: ProviderProbeEvidence;
  /** How the list accepted the secret, when that differs from the family's own credential header. */
  credential?: ProviderClientCredential; models?: string[] }
export interface ProviderProbeClient { protocol_adapter_id: string; protocol_family_id: string; status: ProviderProbeStatus; evidence: ProviderProbeEvidence;
  /** In `protocol_adapters`: the client is present and no ecosystem-style client derived from it is. */
  selected: boolean;
  /** The status is `unknown` or `unauthorized`: the user decides whether to list the client. */
  needs_confirmation: boolean; base_url?: string; credential?: ProviderClientCredential }
/** A draft custom instance: `base_url` and `protocol_adapters` go unchanged into `provider.validate` and `provider.add`. */
export interface ProviderProbeResponse { base_url: string; recognized: ProviderProbeSoftware[]; families: ProviderProbeFamily[]; clients: ProviderProbeClient[];
  protocol_adapters: ProviderProtocolAdapter[]; needs_confirmation: boolean }
interface ProviderConfig { provider_type: string; provider_profile_id: string;
  /** A custom instance's protocol clients, the default first; empty for a Known Provider. */
  protocol_adapters?: ProviderProtocolAdapter[];
  base_url: string; credentials: JsonValue; region?: string; workspace?: string; account?: string; provider_rules_id?: string;
  auth?: JsonValue; discovery?: JsonValue; instance_rules?: JsonValue; timeout_ms?: number; auto_sync_models?: boolean }
export interface ProviderValidateRequest extends ProviderConfig { provider_instance_name?: string }
export type ProviderValidationErrorKind = 'configuration' | 'base_url' | 'authentication' | 'protocol' | 'models' | 'balance'
export interface ProviderValidationErrorDetail { kind: ProviderValidationErrorKind; message: string }
export interface FilteredProviderCapability { provider_model_id: string; protocol_adapter_id: string; api_type: string;
  operation_id: string | null; reason: string }
export interface ProviderValidateResponse { filtered_capabilities: FilteredProviderCapability[]; models_recognized: string[]; unmatched_models: JsonValue[]; unavailable_presets: JsonValue[];
  /** Every usecase of the Zone before and after this Provider is added. */
  usecase_coverage?: UsecaseCoverageChange[]; warnings: string[]; base_url_reachable: boolean; auth_valid: boolean; models_discovered: string[];
  balance_available: boolean; errors: string[]; error_details: ProviderValidationErrorDetail[]; resolved_protocol_adapter_id?: string }
export interface ProviderAddRequest extends ProviderConfig { provider_instance_name: string }
export interface ProviderReloadResult { ok: boolean; providers_registered: number }
export interface ProviderAddResponse { ok: boolean; provider_instance_name: string; settings_revision: number; reload: ProviderReloadResult }
export interface ProviderDeleteRequest { provider_instance_name: string }
export interface ProviderDeleteResponse { ok: boolean; provider_instance_name?: string; settings_revision?: number; reload?: ProviderReloadResult; reason?: string }
export interface ProviderRefreshModelsRequest { provider_instance_name: string }
export interface ProviderRefreshModelsResponse { ok: boolean; provider_instance_name: string; inventory_revision: string }
export interface ProviderListRequest { method?: string; view?: AiccListView }
export type ProviderInstanceAuthMode = 'api_key' | 'dynamic_login'
export interface ProviderInstanceAuthView { mode?: ProviderInstanceAuthMode; credential_kind?: string; configured: boolean }
export type ProviderInstanceInventoryState = 'disabled' | 'not_loaded' | 'loaded'
export interface ProviderInstanceInventoryView { filtered_capabilities: FilteredProviderCapability[]; state: ProviderInstanceInventoryState; revision?: string; model_count: number;
  updated_at_ms?: number }
export type ProviderInstanceHealthState = 'disabled' | 'not_loaded' | 'unknown' | 'healthy' | 'degraded' | 'unavailable'
export interface ProviderInstanceHealthView { state: ProviderInstanceHealthState; checked_at_ms?: number }
/** What the SN last answered about the AICC it assigned to this Zone (`provider.profile`). */
export type ProviderUpstreamState = 'ready' | 'pending' | 'switching' | 'blocked' | 'ineligible'
export interface ProviderUpstreamView { state: ProviderUpstreamState;
  /** The AICC that serves this Zone; only when `ready`. */
  base_url?: string; recharge_url?: string; manage_url?: string;
  /** The SN's own words for a state that is not `ready`. */
  message?: string }
export interface ProviderInstanceView {
  discovered_model_ids?: string[]; rules_catalog?: JsonValue;
  resolved_model_rules?: Record<string, JsonValue>;
  provider_rules_id?: string; instance_rules?: JsonValue; provider_instance_name: string; provider_type: string; provider_profile_id: string;
  protocol_adapter_id: string;
  /** A custom instance's protocol clients, in order; read-only: delete and re-add the instance to change them. */
  protocol_adapters?: ProviderProtocolAdapter[]; base_url: string; enabled: boolean; marked_faulty?: boolean;
  /** Only on a BuckyOS AICC instance whose address is an SN (`sn-aicc-provider`), also while it has no models. */
  upstream?: ProviderUpstreamView; auth: ProviderInstanceAuthView;
  inventory: ProviderInstanceInventoryView; health: ProviderInstanceHealthView }
export interface ProviderListResponse { providers: ProviderInstanceView[]; settings_revision: number; inventory_revision: string }
export interface ProviderHealthRequest { exact_model: string }
export interface ProviderHealthResponse { health: JsonValue }
export interface ProviderUpdateRequest { provider_rules_id?: string; provider_instance_name: string; settings_revision: number; enabled?: boolean; base_url?: string;
  credential?: JsonValue; provider_profile_id?: string; discovery?: JsonValue; instance_rules?: JsonValue;
  /** Routing is unchanged, calls are not sent: usecases with a "when unavailable" policy switch at once, others fail. */
  marked_faulty?: boolean }
export interface ProviderUpdateResponse { ok: boolean; settings_revision: number; provider?: JsonValue }
export interface CancelResponse { task_id: string; accepted: boolean }
export type UsageQueryTimeRange = { kind: 'last1d' | 'last7d' | 'last30d' } | { kind: 'explicit'; start_time_ms: number; end_time_ms: number }
export interface UsageQueryFilters { tenant_ids?: string[]; user_ids?: string[]; caller_app_ids?: string[]; caller_app_query?: string;
  request_models?: string[]; provider_models?: string[]; provider_model_query?: string; provider_instance_names?: string[];
  provider_instance_query?: string; capabilities?: string[]; task_ids?: string[]; idempotency_keys?: string[]; methods?: string[];
  /** `type:*` / `group:*` of the charged user at the time of the call (administrators only). */
  user_groups?: string[];
  /** Only usage served by a usecase's "when unavailable" policy. */
  fallback_only?: boolean;
  /** Count only usage recorded in this Zone, excluding history imported from other Zones. */
  local_only?: boolean }
/** `user_group` counts an event once per `type:*` / `group:*` subject (administrators only). */
export type UsageQueryGroup = 'provider_model' | 'provider_instance_name' | 'request_model' | 'method' | 'capability' |
  'caller_app_id' | 'user_id' | 'tenant_id' | 'user_group'
/**
 * `summary` / `events` / `summary_and_events` always compute `total` (plus `grouped` / `buckets` when asked);
 * `page` returns only the event page and `total_count`, `groups` only one page of `grouped` (requires `group_by`).
 * Neither of the last two takes a `time_bucket`.
 */
export type UsageQueryOutputMode = 'summary' | 'events' | 'summary_and_events' | 'page' | 'groups'
export interface QueryUsageRequest { time_range: UsageQueryTimeRange; filters?: UsageQueryFilters; group_by?: UsageQueryGroup[];
  /** Page size of `grouped` (default and maximum 1000), largest total tokens first, then requests, then the group values. */
  group_limit?: number
  /** The previous page's `next_group_offset`. */
  group_offset?: number
  time_bucket?: 'five_minutes' | 'hour' | 'day'; output_mode?: UsageQueryOutputMode; limit?: number;
  /** `next_cursor` of the previous page, from a query with the same `sort_order`. */
  cursor?: string
  /** Order of the event page by time, then `event_id`: `desc` (newest first, the default) or `asc`. */
  sort_order?: UsageSortOrder
  /** Admins only: every user of the Zone instead of the caller alone. */
  zone_wide?: boolean }
export type UsageSortOrder = 'asc' | 'desc'
/** Metered `AiUsage` fields summed by `UsageAggregate.dimensions`. */
export type UsageDimension = 'cache_read_input_tokens' | 'cache_write_input_tokens' | 'cache_write_1h_input_tokens' |
  'reasoning_tokens' | 'audio_input_tokens' | 'audio_output_tokens' | 'image_input_tokens' | 'image_output_tokens' |
  'video_input_tokens' | 'video_output_tokens' | 'image_units' | 'reference_images' | 'characters' |
  'audio_seconds' | 'video_seconds' | 'compute_seconds' | 'megapixels'
export interface UsageAggregate { total_requests: number; input_tokens: number; output_tokens: number; total_tokens: number;
  consumed_request_units: number; finance_totals: Money[]; finance_complete: boolean;
  /** Credit charged (decimal string); `credit_complete` is false when a charge is `unpriced` or `unknown_usage`. */
  credit_total: string; credit_complete: boolean
  /** Sums over the events that reported each field; a field no event reported is absent. */
  dimensions?: Partial<Record<UsageDimension, number>> }
export interface AiccUsageEvent { event_id: string; tenant_id: string; user_id: string; caller_app_id?: string; task_id: string;
  trace_id?: string; idempotency_key?: string; method: AiccAiMethod; capability: string; request_model: string; provider_instance_name: string;
  provider_model: string; input_tokens?: number; output_tokens?: number; total_tokens?: number; request_units?: number;
  usage_json: AiUsage; finance_snapshot_json?: JsonValue; operator_id?: string; attribution?: JsonValue;
  credit?: string; credit_status?: CreditChargeStatus; subjects?: string[]; created_at_ms: number;
  /** The exact model the usecase's "when unavailable" policy replaced. */
  fallback_from?: string
  /** The Zone (DID) that recorded the usage, for usage imported with `credit.import`. */
  origin_zone?: string }
export interface UsageGroupedRow { group: Record<string, string>; aggregate: UsageAggregate }
export interface UsageBucketedRow { bucket_start_ms: number; group?: Record<string, string>; aggregate: UsageAggregate }
export interface QueryUsageResponse {
  /** Absent in the `page` and `groups` modes. */
  total?: UsageAggregate
  grouped?: UsageGroupedRow[]
  /** Offset of the next page of `grouped`, when more groups remain. */
  next_group_offset?: number
  /** Events matching the filters, in the modes that return events. */
  total_count?: number
  buckets?: UsageBucketedRow[];
  /** Execution state by usage event ID for the current page. */
  execution_states?: Record<string, 'submitted' | 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'>;
  events?: AiccUsageEvent[]; next_cursor?: string }
export interface AiccRouteTraceEvent { trace_id: string; tenant_id: string; caller_app_id?: string; task_id: string;
  request_model: string; selected_exact_model?: string; provider_instance_name?: string; api_type: string;
  route_trace_json: RouteTrace; created_at_ms: number }
export interface QueryRouteTraceRequest { limit?: number; cursor?: string; start_time_ms?: number; end_time_ms?: number;
  task_ids?: string[]; request_ids?: string[]; api_types?: string[]; provider_instance_names?: string[];
  selected_exact_models?: string[]; scheduler_profiles?: string[]; query?: string; outcome?: string }
export interface QueryRouteTraceResponse { traces?: JsonValue[]; next_cursor?: string; total_count?: number }
export interface RoutingPreviewRequest { view?: string; paths?: string[]; explain?: boolean; requirements?: ModelRequirement }
export interface RoutingPreviewEntry { path: string; api_type: ApiType; kind: 'task' | 'spec' | 'family' | 'directory'; available: boolean; selected_exact_model?: string; error?: string; trace?: JsonValue }
export interface RoutingPreviewResponse { settings_revision: number; entries: RoutingPreviewEntry[] }
export interface RoutingGetResponse { settings_revision: number; routing: AiccRouteOverlay }
export interface RoutingUpdateRequest { settings_revision: number; provider_weights?: Record<string, number>;
  routing_commands?: AiccRoutingCommand[] }
export interface RoutingUpdateResponse { ok: boolean; settings_revision: number; routing: AiccRouteOverlay }
/** One Provider's inventory against the effective metadata `generation`. */
export interface MetadataProviderStatus { provider_instance_name: string; metadata_applied_seq: number; routable: boolean; last_error?: string }
/** `metadata_feed.status`: `feed` is the configuration subscription's status (buckyos doc/arch/config_feed.md). */
export interface MetadataFeedStatus { generation: number; feed: Record<string, unknown>; providers: MetadataProviderStatus[] }
export interface MetadataFeedCheckNowResponse { report: Record<string, unknown>; status: MetadataFeedStatus }
/** `metadata_items.list`: each effective item with its origin, trust and shadowed candidates. */
export interface MetadataItemsListResponse { generation: number; items: Record<string, unknown>[] }

const AI_METHOD_SET = new Set<string>(Object.values(AICC_AI_METHODS))
export function isAiccAiMethod(method: string): method is AiccAiMethod { return AI_METHOD_SET.has(method) }
export function aiccTextMessage(role: AiRole, text: string): AiMessage { return { role, content: [{ type: 'text', text }] } }
export function aiccMessageTextContent(message: AiMessage): string {
  return message.content.filter((b): b is Extract<AiContent, { type: 'text' }> => b.type === 'text').map(b => b.text).join('\n')
}
export function aiccMessageFirstText(message: AiMessage): string | undefined {
  return message.content.find((b): b is Extract<AiContent, { type: 'text' }> => b.type === 'text')?.text
}
export function validateAiccMessage(message: AiMessage): void {
  const allowed: Record<AiRole, string[]> = { system: ['text'], developer: ['text'], user: ['text', 'image', 'document'],
    assistant: ['text', 'image', 'document', 'tool_use', 'thinking', 'provider_state'], tool: ['tool_result'] }
  if (!message || !Array.isArray(message.content) || !allowed[message.role]) throw new RPCError('invalid AiMessage')
  if (message.role === 'tool' && (message.content.length !== 1 || message.content[0].type !== 'tool_result')) {
    throw new RPCError('role Tool requires exactly one ToolResult block')
  }
  for (const block of message.content) {
    if (!allowed[message.role].includes(block.type)) throw new RPCError(`AiMessage role ${message.role} cannot contain ${block.type} content`)
    if ((block.type === 'tool_use' || block.type === 'tool_result') && !block.call_id) throw new RPCError(`${block.type} requires call_id`)
    if (block.type === 'tool_result' && block.content.length === 0) throw new RPCError('tool_result requires non-empty content')
  }
}
function exact(value: string) {
  if (!value || value.split('@').length !== 2 || value.startsWith('@') || value.endsWith('@')) {
    throw new RPCError('exact_model must be `<provider_model_id>[:<variant>]@<provider_instance_name>`')
  }
}
function logical(value: string) {
  if (!value?.trim() || value.includes('@')) throw new RPCError('logical_model must be a non-empty logical path without `@`')
}
function validateInferenceKey(key: string) {
  if (typeof key !== 'string' || !key.trim() || new TextEncoder().encode(key).length > 256) {
    throw new RPCError('idempotency_key must be non-empty and at most 256 UTF-8 bytes')
  }
}
function newInferenceKey(): string {
  if (typeof globalThis.crypto?.getRandomValues !== 'function') {
    throw new RPCError('crypto.getRandomValues is unavailable. Provide a unique idempotency_key for this inference.')
  }
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  return 'aicc-' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}
function inferenceEnded(status: InferenceLookupResponse): boolean {
  return status.state === 'succeeded' || status.state === 'failed' || status.state === 'cancelled'
}
function strict(request: object, allowed: readonly string[]) {
  for (const key of Object.keys(request)) if (!allowed.includes(key)) throw new RPCError(`unknown field \`${key}\``)
  const mode = (request as { execution_mode?: unknown }).execution_mode
  if (mode !== undefined && mode !== AICC_EXECUTION_MODES.IMMEDIATE && mode !== AICC_EXECUTION_MODES.STREAM) {
    throw new RPCError('execution_mode must be `immediate` or `stream`')
  }
}
const common = ['exact_model', 'trace_id', 'execution_mode', 'idempotency_key', 'task_options']
const schemas: Partial<Record<AiccMethod, string[]>> = {
  [AICC_AI_METHODS.CHAT_COMPLETIONS_CREATE]: [...common, 'web_search', 'messages', 'tools', 'response_format', 'temperature', 'top_p', 'max_output_tokens', 'seed', 'stop', 'output'],
  [AICC_AI_METHODS.IMAGES_GENERATE]: [...common, 'prompt', 'negative_prompt', 'n', 'aspect_ratio', 'size', 'quality', 'style', 'seed', 'output'],
  [AICC_AI_METHODS.EMBEDDING_TEXT]: [...common, 'items', 'chunking', 'embedding_space_id', 'dimensions', 'normalize', 'prefer_artifact'],
  [AICC_AI_METHODS.EMBEDDING_MULTIMODAL]: [...common, 'items', 'dimensions', 'normalize'],
  [AICC_AI_METHODS.DECISION_EVALUATE]: [...common, 'state', 'questions'],
  [AICC_AI_METHODS.RERANK]: [...common, 'query', 'documents', 'n', 'return_documents'],
  [AICC_AI_METHODS.IMAGE_IMG2IMG]: [...common, 'images', 'prompt', 'negative_prompt', 'aspect_ratio', 'quality', 'seed', 'strength', 'output'],
  [AICC_AI_METHODS.IMAGE_INPAINT]: [...common, 'image', 'mask', 'prompt', 'mask_semantics', 'output'],
  [AICC_AI_METHODS.IMAGE_UPSCALE]: [...common, 'image', 'scale', 'target_width', 'target_height', 'preserve_faces', 'output'],
  [AICC_AI_METHODS.IMAGE_BG_REMOVE]: [...common, 'image', 'mode', 'output'],
  [AICC_AI_METHODS.VISION_OCR]: [...common, 'document', 'level', 'language_hints', 'return_layout', 'return_artifacts'],
  [AICC_AI_METHODS.VISION_CAPTION]: [...common, 'image', 'style', 'language', 'n'],
  [AICC_AI_METHODS.VISION_DETECT]: [...common, 'image', 'classes', 'score_threshold', 'bbox_spec'],
  [AICC_AI_METHODS.VISION_SEGMENT]: [...common, 'image', 'prompt', 'mask_format', 'return_bitmap_mask'],
  [AICC_AI_METHODS.AUDIO_TTS]: [...common, 'text', 'voice', 'speed', 'output'],
  [AICC_VOICE_METHODS.AUDIO_VOICE_CREATE]: ['exact_model', 'reference_audio', 'reference_text', 'name', 'trace_id'],
  [AICC_VOICE_METHODS.AUDIO_VOICE_LIST]: [],
  [AICC_VOICE_METHODS.AUDIO_VOICE_DELETE]: ['voice_ref'],
  [AICC_AI_METHODS.AUDIO_ASR]: [...common, 'audio', 'language', 'timestamps', 'diarization', 'output_formats'],
  [AICC_AI_METHODS.AUDIO_CAPTION]: [...common, 'audio', 'time_range', 'style', 'language', 'n', 'return_segments'],
  [AICC_AI_METHODS.AUDIO_MUSIC]: [...common, 'prompt', 'duration_seconds', 'instrumental', 'lyrics', 'seed', 'output'],
  [AICC_AI_METHODS.AUDIO_ENHANCE]: [...common, 'audio', 'task', 'strength', 'return_stems'],
  [AICC_AI_METHODS.VIDEO_GENERATE]: [...common, 'prompt', 'negative_prompt', 'conditions', 'output', 'seed'],
  [AICC_AI_METHODS.VIDEO_EDIT]: [...common, 'video', 'prompt', 'output'],
  [AICC_AI_METHODS.VIDEO_EXTEND]: [...common, 'video', 'prompt', 'continuation_handle', 'duration_seconds', 'resolution'],
  [AICC_AI_METHODS.VIDEO_UPSCALE]: [...common, 'video', 'target_resolution', 'denoise', 'sharpen', 'output'],
  [AICC_AI_METHODS.AGENT_COMPUTER_USE]: [...common, 'task', 'environment', 'allowed_actions'],
  [AICC_CORE_METHODS.ROUTE_RESOLVE]: ['trace_id', 'execution_mode', 'request_id', 'api_type', 'logical_model', 'requirements', 'disable', 'policy', 'estimated_input_tokens', 'estimated_output_tokens', 'route_group'],
  [AICC_CORE_METHODS.HELPER_LLM_CHAT]: ['logical_model', 'trace_id', 'execution_mode', 'requirements', 'disable', 'policy', 'messages', 'tools', 'response_format', 'temperature', 'top_p', 'max_output_tokens', 'seed', 'stop', 'output', 'idempotency_key', 'task_options', 'route_group'],
  [AICC_CORE_METHODS.HELPER_TEXT_TO_IMAGE]: ['logical_model', 'trace_id', 'execution_mode', 'requirements', 'disable', 'policy', 'prompt', 'negative_prompt', 'n', 'aspect_ratio', 'size', 'quality', 'style', 'seed', 'output', 'idempotency_key', 'task_options', 'route_group'],
  [AICC_CORE_METHODS.HELPER_VIDEO_GENERATE]: ['logical_model', 'trace_id', 'execution_mode', 'requirements', 'disable', 'policy', 'prompt', 'negative_prompt', 'conditions', 'output', 'seed', 'idempotency_key', 'task_options', 'route_group'],
  [AICC_CORE_METHODS.INFERENCE_LOOKUP]: ['method', 'idempotency_key'],
  [AICC_CORE_METHODS.CANCEL]: ['task_id'],
  [AICC_MANAGEMENT_METHODS.SERVICE_RELOAD_SETTINGS]: [],
  [AICC_MANAGEMENT_METHODS.USAGE_QUERY]: ['time_range', 'filters', 'group_by', 'group_limit', 'group_offset', 'time_bucket', 'output_mode', 'limit', 'cursor', 'sort_order', 'zone_wide'],
  [AICC_MANAGEMENT_METHODS.TRACE_QUERY]: ['limit', 'cursor', 'start_time_ms', 'end_time_ms', 'task_ids', 'request_ids', 'api_types', 'provider_instance_names', 'selected_exact_models', 'scheduler_profiles', 'query', 'outcome'],
  [AICC_MANAGEMENT_METHODS.ROUTING_GET]: [],
  [AICC_MANAGEMENT_METHODS.ROUTING_PREVIEW]: ['view', 'paths', 'explain', 'requirements'],
  [AICC_MANAGEMENT_METHODS.ROUTING_UPDATE]: ['settings_revision', 'provider_weights', 'routing_commands'],
  [AICC_MANAGEMENT_METHODS.PROVIDER_PREVIEW_RULES]: ['provider_instance_name', 'rules_catalog', 'model_ids'],
  [AICC_MANAGEMENT_METHODS.PROVIDER_CATALOG]: [],
  [AICC_MANAGEMENT_METHODS.PROTOCOL_ADAPTER_LIST]: [],
  [AICC_MANAGEMENT_METHODS.PROVIDER_PROBE]: ['base_url', 'credentials'],
  [AICC_MANAGEMENT_METHODS.PROVIDER_VALIDATE]: ['provider_instance_name', 'provider_type', 'provider_profile_id', 'protocol_adapters', 'base_url', 'credentials', 'region', 'workspace', 'account', 'provider_rules_id', 'auth', 'discovery', 'instance_rules', 'timeout_ms', 'auto_sync_models'],
  [AICC_MANAGEMENT_METHODS.PROVIDER_ADD]: ['provider_instance_name', 'provider_type', 'provider_profile_id', 'protocol_adapters', 'base_url', 'credentials', 'region', 'workspace', 'account', 'provider_rules_id', 'auth', 'discovery', 'instance_rules', 'timeout_ms', 'auto_sync_models'],
  [AICC_MANAGEMENT_METHODS.PROVIDER_LIST]: ['method', 'view'],
  [AICC_MANAGEMENT_METHODS.PROVIDER_HEALTH]: ['exact_model'],
  [AICC_MANAGEMENT_METHODS.PROVIDER_UPDATE]: ['provider_rules_id', 'provider_instance_name', 'settings_revision', 'enabled', 'base_url', 'credential', 'provider_profile_id', 'discovery', 'instance_rules', 'marked_faulty'],
  [AICC_MANAGEMENT_METHODS.PROVIDER_DELETE]: ['provider_instance_name'],
  [AICC_MANAGEMENT_METHODS.PROVIDER_REFRESH_MODELS]: ['provider_instance_name'],
  [AICC_MANAGEMENT_METHODS.MODELS_LIST]: ['view'],
  [AICC_MANAGEMENT_METHODS.METADATA_FEED_STATUS]: [],
  [AICC_MANAGEMENT_METHODS.METADATA_FEED_CHECK_NOW]: [],
  [AICC_MANAGEMENT_METHODS.METADATA_ITEMS_LIST]: [],
}

export class AiccClient {
  constructor(private rpcClient: kRPCClient) {}
  setSeq(seq: number) { this.rpcClient.setSeq(seq) }
  private call<R, Q extends object>(method: AiccMethod, request: Q): Promise<R> {
    const schema = schemas[method]
    const params = schema?.includes('execution_mode') && (request as { execution_mode?: unknown }).execution_mode === undefined
      ? { ...request, execution_mode: AICC_EXECUTION_MODES.IMMEDIATE } as Q
      : request
    if (schema) strict(params, schema)
    return this.rpcClient.call<R, Q>(method, params)
  }
  private inference<R, Q extends InferenceRequest>(method: AiccAiMethod, request: Q): Promise<R> {
    exact(request.exact_model)
    return this.call<R, Q>(method, request)
  }
  lookupInference(r: InferenceLookupRequest): Promise<InferenceLookupResponse> {
    if (!isAiccAiMethod(r.method) && !INFERENCE_HELPERS.includes(r.method)) {
      throw new RPCError('lookup requires an inference method')
    }
    validateInferenceKey(r.idempotency_key)
    return this.call(AICC_CORE_METHODS.INFERENCE_LOOKUP, r)
  }
  private async cancelInference(getStatus: () => Promise<InferenceLookupResponse>): Promise<AiccCancelAttempt> {
    let status = await getStatus()
    for (const delayMs of [25, 75, 200]) {
      if (status.state !== 'not_found') break
      await new Promise(resolve => setTimeout(resolve, delayMs))
      status = await getStatus()
    }
    if (status.state === 'not_found') return { accepted: false, outcome: 'not_found', status }
    if (inferenceEnded(status)) return { accepted: false, outcome: 'already_ended', status }
    if (!status.task_id) throw new RPCError('inference.lookup returned an active task without task_id')
    // AICC can still cancel local execution when the upstream has no cancellation API.
    try {
      const { accepted } = await this.cancel(status.task_id)
      if (accepted) return { accepted: true, outcome: 'accepted', status }
    } catch (error) {
      if (aiccErrorOf(error)?.code !== 'unsupported_operation') throw error
      return { accepted: false, outcome: 'unsupported', status }
    }
    // Completion or another cancellation may have won the race.
    status = await getStatus()
    return { accepted: false, outcome: inferenceEnded(status) ? 'already_ended' : 'not_accepted', status }
  }
  private inferenceHandle<T extends InferenceResponse>(
    method: AiccInferenceMethod, idempotencyKey: string, result: Promise<T>,
  ): AiccInferenceHandle<T> {
    // Observe late rejections even if the application abandons the wait. Keep result unchanged.
    void result.catch(() => {})
    const getStatus = () => this.lookupInference({ method, idempotency_key: idempotencyKey })
    let pending: Promise<AiccCancelAttempt> | undefined
    return {
      idempotencyKey, result, getStatus,
      cancel: () => pending ??= this.cancelInference(getStatus).finally(() => { pending = undefined }),
    }
  }
  helperLlmChatWithHandle(r: LlmChatHelperRequest): AiccInferenceHandle<LlmChatInvokeResponse> {
    const key = r.idempotency_key ?? newInferenceKey()
    validateInferenceKey(key)
    return this.inferenceHandle(AICC_CORE_METHODS.HELPER_LLM_CHAT, key, this.helperLlmChat({ ...r, idempotency_key: key }))
  }
  chatCompletionsCreateWithHandle(r: LlmChatInvokeRequest): AiccInferenceHandle<LlmChatInvokeResponse> {
    const key = r.idempotency_key ?? newInferenceKey()
    validateInferenceKey(key)
    return this.inferenceHandle(AICC_AI_METHODS.CHAT_COMPLETIONS_CREATE, key, this.chatCompletionsCreate({ ...r, idempotency_key: key }))
  }
  routeResolve(r: RouteResolveRequest) { logical(r.logical_model); return this.call<RouteResolveResponse, RouteResolveRequest>(AICC_CORE_METHODS.ROUTE_RESOLVE, r) }
  chatCompletionsCreate(r: LlmChatInvokeRequest) { r.messages.forEach(validateAiccMessage); return this.inference<LlmChatInvokeResponse, LlmChatInvokeRequest>(AICC_AI_METHODS.CHAT_COMPLETIONS_CREATE, r) }
  imagesGenerate(r: TextToImageInvokeRequest) { return this.inference<TextToImageInvokeResponse, TextToImageInvokeRequest>(AICC_AI_METHODS.IMAGES_GENERATE, r) }
  helperLlmChat(r: LlmChatHelperRequest) { logical(r.logical_model); r.messages.forEach(validateAiccMessage); return this.call<LlmChatInvokeResponse, LlmChatHelperRequest>(AICC_CORE_METHODS.HELPER_LLM_CHAT, r) }
  helperTextToImage(r: TextToImageHelperRequest) { logical(r.logical_model); return this.call<TextToImageInvokeResponse, TextToImageHelperRequest>(AICC_CORE_METHODS.HELPER_TEXT_TO_IMAGE, r) }
  embeddingText(r: EmbeddingTextRequest) { return this.inference<EmbeddingTextResponse, EmbeddingTextRequest>(AICC_AI_METHODS.EMBEDDING_TEXT, r) }
  embeddingMultimodal(r: EmbeddingMultimodalRequest) { return this.inference<EmbeddingMultimodalResponse, EmbeddingMultimodalRequest>(AICC_AI_METHODS.EMBEDDING_MULTIMODAL, r) }
  async decisionEvaluate(r: DecisionEvaluateRequest) {
    validateDecisionRequest(r)
    const result = await this.inference<DecisionEvaluateResponse, DecisionEvaluateRequest>(AICC_AI_METHODS.DECISION_EVALUATE, r)
    if (result.status === 'succeeded') validateDecisionAnswers(r, result.answers ?? [])
    return result
  }
  rerank(r: RerankRequest) { return this.inference<RerankResponse, RerankRequest>(AICC_AI_METHODS.RERANK, r) }
  imageToImage(r: ImageToImageRequest) { return this.inference<ImageToImageResponse, ImageToImageRequest>(AICC_AI_METHODS.IMAGE_IMG2IMG, r) }
  imageInpaint(r: ImageInpaintRequest) { return this.inference<ImageInpaintResponse, ImageInpaintRequest>(AICC_AI_METHODS.IMAGE_INPAINT, r) }
  imageUpscale(r: ImageUpscaleRequest) { return this.inference<ImageUpscaleResponse, ImageUpscaleRequest>(AICC_AI_METHODS.IMAGE_UPSCALE, r) }
  imageBackgroundRemove(r: ImageBackgroundRemoveRequest) { return this.inference<ImageBackgroundRemoveResponse, ImageBackgroundRemoveRequest>(AICC_AI_METHODS.IMAGE_BG_REMOVE, r) }
  visionOcr(r: VisionOcrRequest) { return this.inference<VisionOcrResponse, VisionOcrRequest>(AICC_AI_METHODS.VISION_OCR, r) }
  visionCaption(r: VisionCaptionRequest) { return this.inference<VisionCaptionResponse, VisionCaptionRequest>(AICC_AI_METHODS.VISION_CAPTION, r) }
  visionDetect(r: VisionDetectRequest) { return this.inference<VisionDetectResponse, VisionDetectRequest>(AICC_AI_METHODS.VISION_DETECT, r) }
  visionSegment(r: VisionSegmentRequest) { return this.inference<VisionSegmentResponse, VisionSegmentRequest>(AICC_AI_METHODS.VISION_SEGMENT, r) }
  audioTextToSpeech(r: AudioTextToSpeechRequest) { validateVoiceSpec(r.voice); return this.inference<AudioTextToSpeechResponse, AudioTextToSpeechRequest>(AICC_AI_METHODS.AUDIO_TTS, r) }
  audioVoiceCreate(r: AudioVoiceCreateRequest) {
    exact(r.exact_model)
    if (!r.reference_text?.trim()) throw new RPCError('reference_text must be the transcript of reference_audio')
    if (r.reference_audio?.kind === 'url') throw new RPCError('reference_audio must be an object in the Zone or inline bytes, not a URL')
    return this.call<AudioVoiceCreateResponse, AudioVoiceCreateRequest>(AICC_VOICE_METHODS.AUDIO_VOICE_CREATE, r)
  }
  audioVoiceList() { return this.call<AudioVoiceListResponse, EmptyRequest>(AICC_VOICE_METHODS.AUDIO_VOICE_LIST, {}) }
  audioVoiceDelete(voiceRefValue: string) {
    voiceRef(voiceRefValue)
    return this.call<AudioVoiceDeleteResponse, { voice_ref: string }>(AICC_VOICE_METHODS.AUDIO_VOICE_DELETE, { voice_ref: voiceRefValue })
  }
  audioSpeechRecognition(r: AudioSpeechRecognitionRequest) { return this.inference<AudioSpeechRecognitionResponse, AudioSpeechRecognitionRequest>(AICC_AI_METHODS.AUDIO_ASR, r) }
  audioCaption(r: AudioCaptionRequest) { validateAudioCaption(r); return this.inference<AudioCaptionResponse, AudioCaptionRequest>(AICC_AI_METHODS.AUDIO_CAPTION, r) }
  audioMusic(r: AudioMusicRequest) { return this.inference<AudioMusicResponse, AudioMusicRequest>(AICC_AI_METHODS.AUDIO_MUSIC, r) }
  audioEnhance(r: AudioEnhanceRequest) { return this.inference<AudioEnhanceResponse, AudioEnhanceRequest>(AICC_AI_METHODS.AUDIO_ENHANCE, r) }
  videoGenerate(r: VideoGenerateRequest) { validateVideoGeneration(r); return this.inference<VideoGenerateResponse, VideoGenerateRequest>(AICC_AI_METHODS.VIDEO_GENERATE, r) }
  helperVideoGenerate(r: VideoGenerateHelperRequest) {
    logical(r.logical_model); validateVideoGeneration(r); videoGenerationRequirement(r)
    return this.call<VideoGenerateResponse, VideoGenerateHelperRequest>(AICC_CORE_METHODS.HELPER_VIDEO_GENERATE, r)
  }
  videoEdit(r: VideoEditRequest) { validateVideoEdit(r); return this.inference<VideoEditResponse, VideoEditRequest>(AICC_AI_METHODS.VIDEO_EDIT, r) }
  videoExtend(r: VideoExtendRequest) { return this.inference<VideoExtendResponse, VideoExtendRequest>(AICC_AI_METHODS.VIDEO_EXTEND, r) }
  videoUpscale(r: VideoUpscaleRequest) { return this.inference<VideoUpscaleResponse, VideoUpscaleRequest>(AICC_AI_METHODS.VIDEO_UPSCALE, r) }
  computerUse(r: ComputerUseRequest) { return this.inference<ComputerUseResponse, ComputerUseRequest>(AICC_AI_METHODS.AGENT_COMPUTER_USE, r) }
  cancel(taskId: string) { if (!taskId) throw new RPCError('cancel requires non-empty task_id'); return this.call<CancelResponse, { task_id: string }>(AICC_CORE_METHODS.CANCEL, { task_id: taskId }) }
  reloadSettings() { return this.call<ServiceReloadSettingsResponse, EmptyRequest>(AICC_MANAGEMENT_METHODS.SERVICE_RELOAD_SETTINGS, {}) }
  queryUsage(r: QueryUsageRequest) { return this.call<QueryUsageResponse, QueryUsageRequest>(AICC_MANAGEMENT_METHODS.USAGE_QUERY, r) }
  queryTrace(r: QueryRouteTraceRequest = {}) { return this.call<QueryRouteTraceResponse, QueryRouteTraceRequest>(AICC_MANAGEMENT_METHODS.TRACE_QUERY, r) }
  previewRouting(r: RoutingPreviewRequest = {}) { return this.call<RoutingPreviewResponse, RoutingPreviewRequest>(AICC_MANAGEMENT_METHODS.ROUTING_PREVIEW, r) }
  getRouting() { return this.call<RoutingGetResponse, EmptyRequest>(AICC_MANAGEMENT_METHODS.ROUTING_GET, {}) }
  updateRouting(r: RoutingUpdateRequest) { return this.call<RoutingUpdateResponse, RoutingUpdateRequest>(AICC_MANAGEMENT_METHODS.ROUTING_UPDATE, r) }
  previewProviderRules(request: ProviderRulesPreviewRequest) { return this.call<ProviderRulesPreviewResponse, ProviderRulesPreviewRequest>(AICC_MANAGEMENT_METHODS.PROVIDER_PREVIEW_RULES, request) }
  providerCatalog() { return this.call<ProviderCatalogResponse, EmptyRequest>(AICC_MANAGEMENT_METHODS.PROVIDER_CATALOG, {}) }
  listProtocolAdapters() { return this.call<ProtocolAdapterListResponse, EmptyRequest>(AICC_MANAGEMENT_METHODS.PROTOCOL_ADAPTER_LIST, {}) }
  /** Asks an endpoint which protocol clients it serves; nothing is stored. */
  probeProvider(r: ProviderProbeRequest) { return this.call<ProviderProbeResponse, ProviderProbeRequest>(AICC_MANAGEMENT_METHODS.PROVIDER_PROBE, r) }
  validateProvider(r: ProviderValidateRequest) { return this.call<ProviderValidateResponse, ProviderValidateRequest>(AICC_MANAGEMENT_METHODS.PROVIDER_VALIDATE, r) }
  addProvider(r: ProviderAddRequest) { return this.call<ProviderAddResponse, ProviderAddRequest>(AICC_MANAGEMENT_METHODS.PROVIDER_ADD, r) }
  listProviders(r: ProviderListRequest = {}) { return this.call<ProviderListResponse, ProviderListRequest>(AICC_MANAGEMENT_METHODS.PROVIDER_LIST, r) }
  providerHealth(r: ProviderHealthRequest) { exact(r.exact_model); return this.call<ProviderHealthResponse, ProviderHealthRequest>(AICC_MANAGEMENT_METHODS.PROVIDER_HEALTH, r) }
  updateProvider(r: ProviderUpdateRequest) { return this.call<ProviderUpdateResponse, ProviderUpdateRequest>(AICC_MANAGEMENT_METHODS.PROVIDER_UPDATE, r) }
  deleteProvider(r: ProviderDeleteRequest) { return this.call<ProviderDeleteResponse, ProviderDeleteRequest>(AICC_MANAGEMENT_METHODS.PROVIDER_DELETE, r) }
  refreshProviderModels(r: ProviderRefreshModelsRequest) { return this.call<ProviderRefreshModelsResponse, ProviderRefreshModelsRequest>(AICC_MANAGEMENT_METHODS.PROVIDER_REFRESH_MODELS, r) }
  listModels(r: ListModelsRequest = {}) { return this.call<JsonValue, ListModelsRequest>(AICC_MANAGEMENT_METHODS.MODELS_LIST, r) }
  listPolicies(r: PolicyListRequest = {}) { return this.call<PolicyListResponse, PolicyListRequest>(AICC_POLICY_METHODS.POLICY_LIST, r) }
  getPolicy(policyId: string) { return this.call<PolicyGetResponse, { policy_id: string }>(AICC_POLICY_METHODS.POLICY_GET, { policy_id: policyId }) }
  upsertPolicy(r: PolicyUpsertRequest) { return this.call<AiccPolicyView, PolicyUpsertRequest>(AICC_POLICY_METHODS.POLICY_UPSERT, r) }
  deletePolicy(policyId: string, expectedVersion: number) { return this.call<{ ok: boolean; policy_id: string }, { policy_id: string; expected_version: number }>(AICC_POLICY_METHODS.POLICY_DELETE, { policy_id: policyId, expected_version: expectedVersion }) }
  effectivePolicy(r: PolicyEffectiveRequest = {}) { return this.call<PolicyEffectiveResponse, PolicyEffectiveRequest>(AICC_POLICY_METHODS.POLICY_EFFECTIVE, r) }
  policyStatus(r: PolicyStatusRequest = {}) { return this.call<PolicyStatusResponse, PolicyStatusRequest>(AICC_POLICY_METHODS.POLICY_STATUS, r) }
  getPrices() { return this.call<PriceGetResponse, EmptyRequest>(AICC_POLICY_METHODS.PRICE_GET, {}) }
  updatePrices(r: PriceUpdateRequest) { return this.call<PriceGetResponse, PriceUpdateRequest>(AICC_POLICY_METHODS.PRICE_UPDATE, r) }
  getCreditAccount(userId?: string) { return this.call<CreditAccount, { user_id?: string }>(AICC_POLICY_METHODS.CREDIT_ACCOUNT_GET, userId ? { user_id: userId } : {}) }
  listCreditAccounts(group?: string) { return this.call<{ accounts: CreditAccount[] }, { group?: string }>(AICC_POLICY_METHODS.CREDIT_ACCOUNT_LIST, group ? { group } : {}) }
  listCreditLedger(r: CreditLedgerListRequest = {}) { return this.call<CreditLedgerListResponse, CreditLedgerListRequest>(AICC_POLICY_METHODS.CREDIT_LEDGER_LIST, r) }
  rechargeCredit(r: CreditRechargeRequest) { return this.call<CreditEntryResponse, CreditRechargeRequest>(AICC_POLICY_METHODS.CREDIT_RECHARGE, r) }
  getCreditRecharge(rechargeId: string) { return this.call<{ entry?: CreditEntry; account?: CreditAccount }, { recharge_id: string }>(AICC_POLICY_METHODS.CREDIT_RECHARGE_GET, { recharge_id: rechargeId }) }
  adjustCredit(r: CreditAdjustRequest) { return this.call<CreditEntryResponse, CreditAdjustRequest>(AICC_POLICY_METHODS.CREDIT_ADJUST, r) }
  exportCredit(r: CreditExportRequest) { return this.call<CreditExport, CreditExportRequest>(AICC_POLICY_METHODS.CREDIT_EXPORT, r) }
  importCredit(page: CreditExport) { return this.call<CreditImportResponse, CreditExport>(AICC_POLICY_METHODS.CREDIT_IMPORT, page) }
  apiTokenCreate(r: ApiTokenCreateRequest) { return this.call<ApiTokenCreateResponse, ApiTokenCreateRequest>(AICC_API_TOKEN_METHODS.API_TOKEN_CREATE, r) }
  apiTokenList(r: ApiTokenListRequest = {}) { return this.call<ApiTokenListResponse, ApiTokenListRequest>(AICC_API_TOKEN_METHODS.API_TOKEN_LIST, r) }
  apiTokenRevoke(tokenId: string) { return this.call<ApiTokenRevokeResponse, ApiTokenRevokeRequest>(AICC_API_TOKEN_METHODS.API_TOKEN_REVOKE, { token_id: tokenId }) }
  /** What another AICC lists as this AICC's models (`models.list` with `view: 'provider'`). */
  providerView() { return this.call<AiccProviderView, ListModelsRequest>(AICC_MANAGEMENT_METHODS.MODELS_LIST, { view: 'provider' }) }
  getRoutingUsecases(r: RoutingUsecasesRequest = {}) { return this.call<RoutingUsecasesResponse, RoutingUsecasesRequest>(AICC_ROUTING_METHODS.ROUTING_USECASES, r) }
  setRoutingUsecase(r: RoutingUsecaseSetRequest) { return this.call<RoutingUsecaseSetResponse, RoutingUsecaseSetRequest>(AICC_ROUTING_METHODS.ROUTING_USECASE_SET, r) }
  listRoutingGroups() { return this.call<RoutingGroupsListResponse, EmptyRequest>(AICC_ROUTING_METHODS.ROUTING_GROUPS_LIST, {}) }
  createRoutingGroup(r: RoutingGroupCreateRequest) { return this.call<RoutingGroupResponse, RoutingGroupCreateRequest>(AICC_ROUTING_METHODS.ROUTING_GROUPS_CREATE, r) }
  updateRoutingGroup(r: RoutingGroupUpdateRequest) { return this.call<RoutingGroupResponse, RoutingGroupUpdateRequest>(AICC_ROUTING_METHODS.ROUTING_GROUPS_UPDATE, r) }
  deleteRoutingGroup(groupId: string, version: number) { return this.call<RoutingOkResponse, RoutingGroupDeleteRequest>(AICC_ROUTING_METHODS.ROUTING_GROUPS_DELETE, { group_id: groupId, version }) }
  listRoutingBindings() { return this.call<RoutingBindingsListResponse, EmptyRequest>(AICC_ROUTING_METHODS.ROUTING_BINDINGS_LIST, {}) }
  setRoutingBinding(appId: string, groupId: string) { return this.call<RoutingOkResponse, { app_id: string; group_id: string }>(AICC_ROUTING_METHODS.ROUTING_BINDINGS_SET, { app_id: appId, group_id: groupId }) }
  removeRoutingBinding(appId: string) { return this.call<RoutingOkResponse, { app_id: string }>(AICC_ROUTING_METHODS.ROUTING_BINDINGS_REMOVE, { app_id: appId }) }
  setUserRoutingBinding(userId: string, groupId: string) {
    return this.call<RoutingOkResponse, { user_id: string; group_id: string }>(AICC_ROUTING_METHODS.ROUTING_BINDINGS_SET, { user_id: userId, group_id: groupId })
  }
  removeUserRoutingBinding(userId: string) {
    return this.call<RoutingOkResponse, { user_id: string }>(AICC_ROUTING_METHODS.ROUTING_BINDINGS_REMOVE, { user_id: userId })
  }
  metadataFeedStatus() { return this.call<MetadataFeedStatus, EmptyRequest>(AICC_MANAGEMENT_METHODS.METADATA_FEED_STATUS, {}) }
  checkMetadataFeedNow() { return this.call<MetadataFeedCheckNowResponse, EmptyRequest>(AICC_MANAGEMENT_METHODS.METADATA_FEED_CHECK_NOW, {}) }
  listMetadataItems() { return this.call<MetadataItemsListResponse, EmptyRequest>(AICC_MANAGEMENT_METHODS.METADATA_ITEMS_LIST, {}) }
}

function decisionText(value: unknown, nonempty = true): value is DecisionText {
  if (typeof value === 'string') return !nonempty || value.trim().length > 0
  return value !== null && typeof value === 'object' && (!nonempty || Object.keys(value).length > 0)
}

function decisionId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(value)
}

function decisionJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(decisionJson).join(',')}]`
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${decisionJson((value as Record<string, unknown>)[key])}`).join(',')}}`
}

function decisionBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length
}

export function decisionRequirements(request: Pick<DecisionEvaluateRequest, 'state' | 'questions'>): ModelRequirement {
  const stateBytes = decisionBytes(request.state)
  const decision: Required<DecisionRequirements> = { question_types: [], structured_state: typeof request.state !== 'string',
    structured_rules: false, question_count: request.questions.length, max_options: 0, max_levels: 0,
    input_bytes: stateBytes + decisionBytes(request.questions), max_state_question_bytes: 0 }
  for (const question of request.questions) {
    if (!decision.question_types.includes(question.type)) decision.question_types.push(question.type)
    const rules: unknown[] = [question.instructions]
    if (question.type === 'choice') {
      decision.max_options = Math.max(decision.max_options, question.options.length)
      rules.push(...question.options.map(option => option.description))
    } else if (question.type === 'score') {
      decision.max_levels = Math.max(decision.max_levels, question.levels.length)
      rules.push(...question.levels)
    } else if (question.criteria) rules.push(...Object.values(question.criteria))
    decision.structured_rules ||= rules.some(value => value !== null && typeof value === 'object')
    decision.max_state_question_bytes = Math.max(decision.max_state_question_bytes, stateBytes + decisionBytes(question))
  }
  return { decision }
}

export function validateDecisionRequest(request: DecisionEvaluateRequest): void {
  exact(request.exact_model)
  strict(request, schemas[AICC_AI_METHODS.DECISION_EVALUATE]!)
  if (!decisionText(request.state, false) || !Array.isArray(request.questions) || !request.questions.length || request.questions.length > 1024) {
    throw new RPCError('decision requires a text/JSON state and 1..1024 questions')
  }
  const ids = new Set<string>()
  for (const question of request.questions) {
    if (!question || !decisionId(question.id) || ids.has(question.id) || !decisionText(question.instructions)) throw new RPCError('invalid decision question')
    ids.add(question.id)
    if (question.type === 'choice') {
      strict(question, ['type', 'id', 'instructions', 'options'])
      if (!Array.isArray(question.options) || !question.options.length || question.options.length > 1024) throw new RPCError('invalid decision options')
      const options = new Set<string>()
      for (const option of question.options) {
        strict(option, ['id', 'description'])
        if (!decisionId(option.id) || options.has(option.id) || !(option.description === null || decisionText(option.description))) throw new RPCError('invalid decision option')
        options.add(option.id)
      }
    } else if (question.type === 'score') {
      strict(question, ['type', 'id', 'instructions', 'levels'])
      if (!Array.isArray(question.levels) || question.levels.length < 2 || question.levels.length > 1024 || question.levels.some(level => !decisionText(level)) || new Set(question.levels.map(decisionJson)).size !== question.levels.length) throw new RPCError('invalid decision levels')
    } else if (question.type === 'boolean') {
      strict(question, ['type', 'id', 'instructions', 'criteria'])
      if (question.criteria !== undefined) {
        if (question.criteria === null || typeof question.criteria !== 'object' || Array.isArray(question.criteria)) throw new RPCError('invalid decision criteria')
        strict(question.criteria, ['true', 'false'])
        if (Object.values(question.criteria).some(value => !decisionText(value))) throw new RPCError('invalid decision criteria')
      }
    } else throw new RPCError('invalid decision question type')
  }
  if (decisionRequirements(request).decision!.input_bytes! > 1024 * 1024) throw new RPCError('decision input exceeds 1 MiB')
}

export function validateDecisionAnswers(request: DecisionEvaluateRequest, answers: DecisionAnswer[]): void {
  const probability = (value: number) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
  const invalid = () => { throw new RPCError('invalid or incomplete decision answers') }
  if (!Array.isArray(answers) || answers.length !== request.questions.length) invalid()
  const ids = new Set<string>()
  for (const answer of answers) {
    if (!answer || ids.has(answer.id)) invalid()
    ids.add(answer.id)
    const question = request.questions.find(question => question.id === answer.id)
    if (!question) throw new RPCError('unknown decision question ID')
    if (question.type !== answer.type || (answer.confidence !== undefined && !probability(answer.confidence))) invalid()
    if (answer.type === 'boolean') {
      strict(answer, ['type', 'id', 'probability_true', 'confidence'])
      if (!probability(answer.probability_true)) invalid()
      continue
    }
    strict(answer, answer.type === 'choice' ? ['type', 'id', 'selected', 'probabilities', 'confidence'] : ['type', 'id', 'score', 'levels', 'probabilities', 'confidence'])
    const keys = question.type === 'choice' ? question.options.map(option => option.id) : question.type === 'score' ? question.levels.map((_, i) => String(i)) : []
    if (!answer.probabilities || Array.isArray(answer.probabilities) || Object.keys(answer.probabilities).length !== keys.length || keys.some(key => !Object.prototype.hasOwnProperty.call(answer.probabilities, key) || !probability(answer.probabilities[key])) || Math.abs(Object.values(answer.probabilities).reduce((sum, p) => sum + p, 0) - 1) > 1e-4) invalid()
    if (answer.type === 'choice') {
      if (!keys.includes(answer.selected) || Object.values(answer.probabilities).some(p => p > answer.probabilities[answer.selected] + 1e-4)) invalid()
    } else if (answer.type === 'score' && question.type === 'score') {
      const expected = keys.reduce((sum, key, i) => sum + i * answer.probabilities[key], 0)
      if (!Number.isFinite(answer.score) || answer.score < 0 || answer.score > keys.length - 1 || Math.abs(answer.score - expected) > 1e-4 * (keys.length - 1) || decisionJson(answer.levels) !== decisionJson(question.levels)) invalid()
    } else invalid()
  }
}

const VIDEO_MAX_CONDITIONS = 32
const VIDEO_CONDITION_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/
const VIDEO_CONDITION_FIELDS: Record<VideoConditionKind, readonly string[]> = {
  reference_image: ['type', 'id', 'resource'],
  reference_video: ['type', 'id', 'resource', 'time_range', 'include_audio'],
  reference_audio: ['type', 'id', 'resource', 'time_range'],
  keyframe: ['type', 'id', 'resource', 'position'],
}
const KEYFRAME_POSITIONS: readonly KeyframePosition[] = ['start', 'end']

export type VideoPromptSegment = { text: string } | { reference: string }

/** Splits a prompt into text and `@{id}` references; `@@` is a literal `@`, any other `@` stays as written. */
export function parseVideoPrompt(prompt: string): VideoPromptSegment[] {
  const segments: VideoPromptSegment[] = []
  let text = ''
  for (let index = 0; index < prompt.length; index++) {
    const next = prompt[index + 1]
    if (prompt[index] !== '@') text += prompt[index]
    else if (next === '@') { text += '@'; index++ }
    else if (next !== '{') text += '@'
    else {
      const end = prompt.indexOf('}', index + 2)
      if (end < 0) throw new RPCError('prompt reference `@{` is not closed')
      const id = prompt.slice(index + 2, end)
      if (!VIDEO_CONDITION_ID.test(id)) throw new RPCError(`prompt reference \`${id}\` is not a valid condition id`)
      if (text) segments.push({ text })
      text = ''
      segments.push({ reference: id })
      index = end
    }
  }
  if (text) segments.push({ text })
  return segments
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function finiteIn(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value > min && value <= max
}

function aspectRatio(value: unknown): [number, number] | undefined {
  const match = typeof value === 'string' ? /^(\d{1,3}):(\d{1,3})$/.exec(value) : null
  const [width, height] = match ? [Number(match[1]), Number(match[2])] : [0, 0]
  return width >= 1 && width <= 100 && height >= 1 && height <= 100 ? [width, height] : undefined
}

function reducedRatio(width: number, height: number): string {
  const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b)
  const divisor = Math.max(gcd(width, height), 1)
  return `${width / divisor}:${height / divisor}`
}

function validateResourceRef(value: unknown, field: string) {
  const fields: Record<string, string[]> = { url: ['kind', 'url', 'mime_hint'], base64: ['kind', 'mime', 'data_base64'], named_object: ['kind', 'obj_id'] }
  if (!isObject(value) || typeof value.kind !== 'string' || !fields[value.kind]) throw new RPCError(`${field} must be a ResourceRef`)
  strict(value, fields[value.kind])
}

export function validateVideoOutput(output: unknown, field = 'output'): asserts output is VideoOutputSpec {
  if (!isObject(output)) throw new RPCError(`${field} must be an object`)
  strict(output, ['duration_seconds', 'aspect_ratio', 'size', 'fps', 'audio', 'media_type'])
  if (output.duration_seconds !== undefined && !finiteIn(output.duration_seconds, 0, 600)) throw new RPCError(`${field}.duration_seconds must be a number in (0, 600]`)
  const ratio = output.aspect_ratio === undefined ? undefined : aspectRatio(output.aspect_ratio)
  if (output.aspect_ratio !== undefined && !ratio) throw new RPCError(`${field}.aspect_ratio must be \`W:H\` with integers in 1..100`)
  const edge = (value: unknown, name: string) => {
    if (!Number.isInteger(value) || (value as number) < 16 || (value as number) > 8192) throw new RPCError(`${field}.size.${name} must be an integer in 16..8192`)
  }
  const size = output.size
  if (size !== undefined) {
    if (!isObject(size)) throw new RPCError(`${field}.size must be { short_edge } or { width, height }`)
    if ('short_edge' in size) { strict(size, ['short_edge']); edge(size.short_edge, 'short_edge') }
    else {
      strict(size, ['width', 'height']); edge(size.width, 'width'); edge(size.height, 'height')
      if (ratio && reducedRatio(size.width as number, size.height as number) !== reducedRatio(...ratio)) throw new RPCError(`${field}.size conflicts with aspect_ratio`)
    }
  }
  if (output.fps !== undefined && !finiteIn(output.fps, 0, 240)) throw new RPCError(`${field}.fps must be a number in (0, 240]`)
  if (output.audio !== undefined && !['auto', 'generate', 'none'].includes(output.audio as string)) throw new RPCError(`${field}.audio must be auto, generate or none`)
  if (output.media_type !== undefined && !(typeof output.media_type === 'string' && /^video\/[a-z0-9.+-]+$/.test(output.media_type))) throw new RPCError(`${field}.media_type must be a lowercase video/* MIME type`)
}

/** Client-side check of the `video.generate` / `helper.video_generate` body, matching the server's validation. */
export function validateVideoGeneration(request: VideoGenerationFields): void {
  const { prompt, negative_prompt: negative, seed } = request
  const conditions: unknown = request.conditions ?? []
  if (prompt !== undefined && typeof prompt !== 'string') throw new RPCError('prompt must be a string')
  if (!Array.isArray(conditions)) throw new RPCError('conditions must be an array')
  if (!prompt?.trim() && !conditions.length) throw new RPCError('video generation requires a non-blank prompt or at least one condition')
  if (negative !== undefined && (typeof negative !== 'string' || !negative.trim())) throw new RPCError('negative_prompt must not be blank when present')
  if (seed !== undefined && !(Number.isSafeInteger(seed) && seed >= 0)) throw new RPCError('seed must be a non-negative integer')
  if (conditions.length > VIDEO_MAX_CONDITIONS) throw new RPCError(`video generation accepts at most ${VIDEO_MAX_CONDITIONS} conditions`)
  const ids = new Set<string>()
  const positions = new Set<string>()
  conditions.forEach((condition: unknown, index: number) => {
    const field = `conditions[${index}]`
    if (!isObject(condition) || !(condition.type as string in VIDEO_CONDITION_FIELDS)) throw new RPCError(`${field}.type must be a video condition type`)
    strict(condition, VIDEO_CONDITION_FIELDS[condition.type as VideoConditionKind])
    if (typeof condition.id !== 'string' || !VIDEO_CONDITION_ID.test(condition.id)) throw new RPCError(`${field}.id must match ${VIDEO_CONDITION_ID}`)
    if (ids.has(condition.id.toLowerCase())) throw new RPCError(`${field}.id \`${condition.id}\` is not unique (compared case-insensitively)`)
    ids.add(condition.id.toLowerCase())
    validateResourceRef(condition.resource, `${field}.resource`)
    if (condition.type === 'keyframe') {
      if (!KEYFRAME_POSITIONS.includes(condition.position as KeyframePosition)) throw new RPCError(`${field}.position must be start or end`)
      if (positions.has(condition.position as string)) throw new RPCError(`${field}: at most one keyframe is allowed per position`)
      positions.add(condition.position as string)
    }
    if (condition.include_audio !== undefined && typeof condition.include_audio !== 'boolean') throw new RPCError(`${field}.include_audio must be a boolean`)
    const range = condition.time_range
    if (range !== undefined) {
      if (!isObject(range)) throw new RPCError(`${field}.time_range must be an object`)
      strict(range, ['start_seconds', 'end_seconds'])
      const { start_seconds: start, end_seconds: end } = range
      if (typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= end) {
        throw new RPCError(`${field}.time_range must be finite, non-negative and start before it ends`)
      }
    }
  })
  for (const segment of prompt ? parseVideoPrompt(prompt) : []) {
    if ('reference' in segment && !(request.conditions ?? []).some(condition => condition.id === segment.reference)) {
      throw new RPCError(`prompt references unknown condition \`${segment.reference}\``)
    }
  }
  if (request.output !== undefined) validateVideoOutput(request.output)
}

export function validateVideoEdit(request: VideoEditRequest): void {
  if (typeof request.prompt !== 'string' || !request.prompt.trim()) throw new RPCError('video edit requires a non-blank prompt')
  validateResourceRef(request.video, 'video')
  if (request.output !== undefined) validateVideoOutput(request.output)
}

/** The model requirement a video request implies, merged with a helper's `requirements.video` (which can only tighten it). */
export function videoGenerationRequirement(request: VideoGenerationFields & { requirements?: HelperModelRequirement }): VideoGenerationRequirement {
  const conditions = request.conditions ?? []
  const count = (type: VideoConditionKind) => conditions.filter(condition => condition.type === type).length
  const declared = request.requirements?.video ?? {}
  const requirement: VideoGenerationRequirement = {}
  const flag = (key: 'prompt' | 'negative_prompt' | 'seed' | 'reference_video_audio' | 'time_ranges', value: boolean) => {
    if (value || declared[key]) requirement[key] = true
  }
  flag('prompt', !!request.prompt?.trim())
  flag('negative_prompt', request.negative_prompt !== undefined)
  flag('seed', request.seed !== undefined)
  for (const [key, type] of [['reference_images', 'reference_image'], ['reference_videos', 'reference_video'], ['reference_audios', 'reference_audio']] as const) {
    const value = Math.max(count(type), declared[key] ?? 0)
    if (value) requirement[key] = value
  }
  const keyframes = KEYFRAME_POSITIONS.filter(position => declared.keyframes?.includes(position) ||
    conditions.some(condition => condition.type === 'keyframe' && condition.position === position))
  if (keyframes.length) requirement.keyframes = keyframes
  flag('reference_video_audio', conditions.some(condition => condition.type === 'reference_video' && condition.include_audio === true))
  flag('time_ranges', conditions.some(condition => 'time_range' in condition && condition.time_range !== undefined))
  const own = request.output && Object.values(request.output).some(value => value !== undefined) ? request.output : undefined
  if (own && declared.output && decisionJson(own) !== decisionJson(declared.output)) throw new RPCError('requirements.video.output conflicts with the request output')
  if (!own && declared.output) validateVideoOutput(declared.output, 'requirements.video.output')
  if (own ?? declared.output) requirement.output = own ?? declared.output
  return requirement
}
