// AICC as an `LlmClient` (Rust `AiccLlmClient`). The client is the page's own
// `AiccClient` (`getAiccClient()`): calls run under the page's session; xllm
// never touches it.
//
// Error table (same order as Rust `aicc_provider_failure` /
// `provider_error_from_rpc`, no matching on message text). Every AICC error
// arrives as a detailed kRPC error (`code` + the `AiccError` as `data`):
//   quota_exhausted / credit_insufficient / resource_not_permitted /
//     attribution_unavailable / no_candidate_model /
//     unsupported_operation / policy_denied /
//     provider_balance_exhausted          → refused { code }
//   quota_unavailable                       → transient
//   context_length_exceeded, http_status 413 → context_limit
//   timeout, retriable                      → transient
//   kRPC http_error: 413 → context_limit, 408 / 504 → transient,
//     401 / 403 → refused { credentials }, other → unknown
//   transport failure                       → transient
//   anything else                           → unknown

import type {
  AiccClient, AiccError, AiToolSpec, HelperModelRequirement, LlmChatHelperRequest, LlmChatInvokeRequest,
  LlmChatInvokeResponse, LlmResponseFormat, ModelDisable,
} from '../../aicc_client'
import { aiccErrorOf } from '../../aicc_client'
import { RPC_HTTP_ERROR_CODE, RPC_TRANSPORT_ERROR_CODE } from '../../krpc_client'
import type { RPCError } from '../../krpc_client'
import type { AiResponse, JsonValue, LlmClient, LlmInferenceRequest, ProviderFailure } from '../core/types'
import { LLMComputeException, providerError } from '../core/errors'
import { isObject } from '../core/json'

export const REFUSED_QUOTA_EXHAUSTED = 'quota_exhausted'
/** The user's AI Credit balance is used up (not a Provider account balance). */
export const REFUSED_CREDIT_INSUFFICIENT = 'credit_insufficient'
export const REFUSED_RESOURCE_NOT_PERMITTED = 'resource_not_permitted'
export const REFUSED_ATTRIBUTION_UNAVAILABLE = 'attribution_unavailable'
/** No configured model can serve the request (Provider model inventory, required capabilities); AICC never switches models itself. */
export const REFUSED_NO_CANDIDATE_MODEL = 'no_candidate_model'
/** The model does not support the requested operation or parameters. */
export const REFUSED_UNSUPPORTED_OPERATION = 'unsupported_operation'
/** AICC denied the caller under its access rules (RBAC, API token, identity). */
export const REFUSED_POLICY_DENIED = 'policy_denied'
/** The service refused the caller's credentials: sign in again, then resume. */
export const REFUSED_CREDENTIALS = 'credentials'
/** The AI Provider's own account has no balance left: every call through it fails until it is topped up; AICC told
 * the Zone owner with a link to the balance page. */
export const REFUSED_PROVIDER_BALANCE_EXHAUSTED = 'provider_balance_exhausted'

/** AICC refusals: retrying as is cannot succeed, even when marked `retriable` (Rust `aicc_refusal`). */
const REFUSAL_CODES = [REFUSED_QUOTA_EXHAUSTED, REFUSED_CREDIT_INSUFFICIENT, REFUSED_RESOURCE_NOT_PERMITTED, REFUSED_ATTRIBUTION_UNAVAILABLE,
  REFUSED_NO_CANDIDATE_MODEL, REFUSED_UNSUPPORTED_OPERATION, REFUSED_POLICY_DENIED, REFUSED_PROVIDER_BALANCE_EXHAUSTED]

/** `force_json` without a schema: any JSON object (a bare `{"type":"object"}` gets `{}` from Gemini). */
export function anyJsonObjectSchema(): JsonValue {
  return { type: 'object', additionalProperties: true }
}

function refused(code: string): ProviderFailure {
  return { refused: { code } }
}

/** Failure class of an AICC error, `undefined` when the error does not say. */
export function aiccProviderFailure(error: Partial<AiccError>): ProviderFailure | undefined {
  const code = error.code as string | undefined
  if (code && REFUSAL_CODES.includes(code)) return refused(code)
  if (code === 'quota_unavailable') return 'transient'
  const httpStatus = isObject(error.details) ? error.details.http_status : undefined
  if (code === 'context_length_exceeded' || httpStatus === 413) return 'context_limit'
  if (code === 'timeout' || error.retriable === true) return 'transient'
  return undefined
}

/** A failed AICC call (a rejected kRPC call) as a provider error. */
export function providerErrorFromRpc(context: string, err: unknown): LLMComputeException {
  const message = err instanceof Error ? err.message : String(err)
  const text = `${context}: ${message}`
  // Read the structured fields of an `RPCError` without `instanceof`: the
  // page's AICC client may come from another bundle of this SDK.
  const code = typeof err === 'object' && err !== null ? (err as Partial<RPCError>).code : undefined
  if (typeof code !== 'string' || !code) return providerError('unknown', text)
  const rawData = (err as Partial<RPCError>).data
  const data = isObject(rawData) ? rawData : undefined
  const aicc = aiccErrorOf(err)
  const fromAicc = aicc && aiccProviderFailure(aicc)
  if (fromAicc) return providerError(fromAicc, text)
  if (code === RPC_HTTP_ERROR_CODE) {
    const status = typeof data?.status === 'number' ? data.status : undefined
    if (status === 413) return providerError('context_limit', text)
    if (status === 408 || status === 504) return providerError('transient', text)
    if (status === 401 || status === 403) return providerError(refused(REFUSED_CREDENTIALS), text)
    return providerError('unknown', text)
  }
  if (code === RPC_TRANSPORT_ERROR_CODE) return providerError('transient', text)
  return providerError('unknown', text)
}

const DISABLE_FEATURES: Record<string, keyof ModelDisable> = {
  tool_call: 'tool_call', json_schema: 'json_schema', web_search: 'web_search', vision: 'vision',
  image_generation: 'image_generation', streaming: 'streaming',
}

function aiccErrorText(e: AiccError | undefined): string {
  return e ? ` (${e.code}: ${e.message})` : ''
}

/** `LlmClient` over the page's AICC client. `route_group`: the routing group of the host's session, sent with routed requests. */
export class AiccLlmClient implements LlmClient {
  constructor(private readonly client: AiccClient, private readonly options: { route_group?: string } = {}) {}

  async infer(req: LlmInferenceRequest): Promise<AiResponse> {
    const tools: AiToolSpec[] = req.allow_tool_calls
      ? req.tool_specs.map(s => ({ type: 'function', name: s.name, description: s.description, args_json_schema: s.args_schema }))
      : []
    const disable: ModelDisable = {}
    for (const f of req.disable_capabilities) {
      const key = DISABLE_FEATURES[f]
      if (key) (disable as Record<string, boolean>)[key] = true
    }
    let responseFormat: LlmResponseFormat | undefined
    if (req.force_json) {
      responseFormat = req.json_schema !== undefined
        ? { type: 'json_schema', json_schema: { name: 'llm_response', schema: req.json_schema } }
        : { type: 'json_schema', json_schema: { name: 'llm_response', schema: anyJsonObjectSchema(), strict: false } }
    }
    const common = {
      messages: req.messages,
      ...(tools.length ? { tools } : {}),
      ...(responseFormat ? { response_format: responseFormat } : {}),
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...(req.max_completion_tokens !== undefined ? { max_output_tokens: req.max_completion_tokens } : {}),
      ...(req.trace_id ? { trace_id: req.trace_id } : {}),
      execution_mode: 'immediate' as const,
    }
    const exact = req.model_alias.includes('@')
    const webSearch = isObject(req.provider_options) && req.provider_options.web_search === true
    const method = `${exact ? 'chat.completions.create' : 'helper.llm_chat'}${webSearch ? ' with web search' : ''}`
    let response: LlmChatInvokeResponse
    try {
      if (exact) {
        const r: LlmChatInvokeRequest = { exact_model: req.model_alias, ...(webSearch ? { web_search: true } : {}), ...common }
        response = await this.client.chatCompletionsCreate(r)
      } else {
        const requirements: HelperModelRequirement = {}
        if (req.allow_tool_calls && tools.length > 0) requirements.tool_call = true
        if (req.force_json) requirements.json_schema = true
        const r: LlmChatHelperRequest = {
          logical_model: req.model_alias, ...common,
          ...(Object.keys(requirements).length ? { requirements } : {}),
          ...(Object.keys(disable).length ? { disable } : {}),
          ...(this.options.route_group ? { route_group: this.options.route_group } : {}),
        }
        if (webSearch) {
          await this.checkWebSearch(r)
          r.requirements = { ...requirements, web_search: true }
        }
        response = await this.client.helperLlmChat(r)
      }
    } catch (e) {
      if (e instanceof LLMComputeException) throw e
      throw providerErrorFromRpc(`aicc ${method} failed`, e)
    }
    if (response.status === 'succeeded') {
      if (!response.message) throw providerError('unknown', `aicc ${method} succeeded but message is empty`)
      const out: AiResponse = { message: response.message }
      if (response.usage) out.usage = response.usage
      if (response.cost) out.cost = response.cost
      if (response.finish_reason) out.finish_reason = response.finish_reason
      if (response.provider_task_ref) out.provider_task_ref = response.provider_task_ref
      const model = response.route_trace?.final_model
      if (model) out.extra = { model }
      return out
    }
    if (response.status === 'failed') {
      const failure = (response.error && aiccProviderFailure(response.error)) ?? 'unknown'
      throw providerError(failure,
        `aicc ${method} failed${aiccErrorText(response.error)}: task_id=${response.task_id}, event_ref=${response.event_ref ?? ''}`)
    }
    throw providerError('permanent',
      `aicc ${method} returned async task \`${response.task_id}\`; xllm does not poll async tasks — use a synchronous-capable model`)
  }

  /**
   * The model a routed request lands on must search by itself (Rust
   * `check_web_search`): AICC never switches models, and requiring
   * `web_search` would route past the usecase's own model to one that can.
   */
  private async checkWebSearch(r: LlmChatHelperRequest): Promise<void> {
    let route
    try {
      route = await this.client.routeResolve({
        api_type: 'llm', logical_model: r.logical_model, execution_mode: 'immediate',
        ...(r.trace_id ? { trace_id: r.trace_id } : {}),
        ...(r.requirements ? { requirements: r.requirements } : {}),
        ...(r.disable ? { disable: r.disable } : {}),
        ...(r.route_group ? { route_group: r.route_group } : {}),
      })
    } catch (e) {
      throw providerErrorFromRpc('aicc route.resolve failed', e)
    }
    if (route.enabled_capabilities?.includes('web_search')) return
    const why = route.disabled_capabilities?.includes('web_search')
      ? `web search is turned off on \`${r.logical_model}\``
      : 'the model has no web search'
    throw providerError(refused(REFUSED_UNSUPPORTED_OPERATION),
      `web search unavailable: \`${r.logical_model}\` uses \`${route.selected_exact_model}\` and ${why}; AICC does not switch models for it, so search another way or choose a model with web search`)
  }
}
