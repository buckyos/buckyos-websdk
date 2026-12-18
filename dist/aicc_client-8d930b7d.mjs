const RPC_HTTP_ERROR_CODE = "http_error";
const RPC_TRANSPORT_ERROR_CODE = "transport";
class RPCError extends Error {
  constructor(message, code, data) {
    super(message);
    this.name = "RPCError";
    this.code = code;
    this.data = data;
  }
}
const defaultFetcher = async (input, init) => {
  if (typeof window !== "undefined" && typeof window.fetch === "function") {
    return window.fetch(input, init);
  }
  if (typeof globalThis !== "undefined" && typeof globalThis.fetch === "function") {
    return globalThis.fetch(input, init);
  }
  throw new RPCError("fetch is not available in this runtime");
};
class kRPCClient {
  constructor(url, token = null, seq = null, options = {}) {
    this.serverUrl = url;
    this.protocolType = "HttpPostJson";
    this.seq = seq ?? Date.now();
    this.sessionToken = token || null;
    this.initToken = token || null;
    this.traceId = options.traceId || null;
    this.fetcher = options.fetcher ?? defaultFetcher;
    this.sessionTokenProvider = options.sessionTokenProvider ?? null;
    this.sessionTokenOverride = void 0;
  }
  async call(method, params, options = {}) {
    return this._call(method, params, options);
  }
  async callWithSessionToken(sessionToken, method, params) {
    return this._call(method, params, { sessionToken });
  }
  setSeq(seq) {
    this.seq = seq;
  }
  resetSessionToken() {
    this.sessionToken = this.initToken;
    this.sessionTokenOverride = void 0;
  }
  setSessionToken(token) {
    this.sessionToken = token || null;
    this.sessionTokenOverride = token || null;
  }
  getSessionToken() {
    return this.sessionToken;
  }
  // Trace id attached to subsequent requests (request sys trace slot), for
  // correlating a call chain across services. Pass null to clear.
  setTraceId(traceId) {
    this.traceId = traceId || null;
  }
  getTraceId() {
    return this.traceId;
  }
  buildRequest(method, params, seq, sessionToken, traceId) {
    let sys;
    if (traceId) {
      sys = [seq, sessionToken, traceId];
    } else {
      sys = sessionToken ? [seq, sessionToken] : [seq];
    }
    return {
      method,
      params,
      sys
    };
  }
  // Validates a response sys tuple and returns its trace id (if any). The
  // trace id is only checked for well-formedness; it must never be stored as
  // a session token.
  parseResponseSys(sys, currentSeq) {
    if (sys === void 0 || sys === null) {
      return null;
    }
    if (!Array.isArray(sys)) {
      throw new RPCError("sys is not array");
    }
    if (sys.length < 1) {
      throw new RPCError("sys is empty");
    }
    const responseSeq = sys[0];
    if (typeof responseSeq !== "number") {
      throw new RPCError("sys[0] is not number");
    }
    if (responseSeq !== currentSeq) {
      throw new RPCError(`seq not match: ${responseSeq}!=${currentSeq}`);
    }
    if (sys.length >= 2) {
      const traceId = sys[1];
      if (typeof traceId !== "string") {
        throw new RPCError("sys[1] trace_id is not string");
      }
      return traceId;
    }
    return null;
  }
  async prepareSessionToken(options) {
    if (Object.prototype.hasOwnProperty.call(options, "sessionToken")) {
      return options.sessionToken || null;
    }
    if (this.sessionTokenOverride !== void 0) {
      return this.sessionTokenOverride;
    }
    if (this.sessionTokenProvider) {
      const preparedToken = await this.sessionTokenProvider();
      if (preparedToken !== void 0) {
        this.sessionToken = preparedToken || null;
      }
    }
    return this.sessionToken;
  }
  prepareTraceId(options) {
    if (Object.prototype.hasOwnProperty.call(options, "traceId")) {
      return options.traceId || null;
    }
    return this.traceId;
  }
  async _call(method, params, options) {
    const sessionToken = await this.prepareSessionToken(options);
    const traceId = this.prepareTraceId(options);
    const currentSeq = this.seq;
    this.seq += 1;
    const requestBody = this.buildRequest(method, params, currentSeq, sessionToken, traceId);
    try {
      const response = await this.fetcher(this.serverUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(requestBody)
      });
      if (!response.ok) {
        throw new RPCError(`RPC call error: ${response.status}`, RPC_HTTP_ERROR_CODE, { status: response.status });
      }
      let rpcResponse;
      try {
        rpcResponse = await response.json();
      } catch (error) {
        throw new RPCError(`RPC call failed: invalid response body: ${error instanceof Error ? error.message : String(error)}`);
      }
      this.parseResponseSys(rpcResponse.sys, currentSeq);
      if ("error" in rpcResponse && rpcResponse.error) {
        throw new RPCError(
          `RPC call error: ${rpcResponse.error}`,
          typeof rpcResponse.code === "string" ? rpcResponse.code : void 0,
          rpcResponse.data
        );
      }
      if (!("result" in rpcResponse) || rpcResponse.result === void 0) {
        throw new RPCError("RPC response missing result");
      }
      return rpcResponse.result;
    } catch (error) {
      if (error instanceof RPCError) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new RPCError(`RPC call failed: ${message}`, RPC_TRANSPORT_ERROR_CODE);
    }
  }
}
const AICC_SERVICE_UNIQUE_ID = "aicc";
const AICC_SERVICE_SERVICE_NAME = "aicc";
const AICC_SERVICE_SERVICE_PORT = 4040;
const AICC_AI_METHODS = {
  CHAT_COMPLETIONS_CREATE: "chat.completions.create",
  IMAGES_GENERATE: "images.generate",
  EMBEDDING_TEXT: "embedding.text",
  EMBEDDING_MULTIMODAL: "embedding.multimodal",
  RERANK: "rerank",
  DECISION_EVALUATE: "decision.evaluate",
  IMAGE_IMG2IMG: "image.img2img",
  IMAGE_INPAINT: "image.inpaint",
  IMAGE_UPSCALE: "image.upscale",
  IMAGE_BG_REMOVE: "image.bg_remove",
  VISION_OCR: "vision.ocr",
  VISION_CAPTION: "vision.caption",
  VISION_DETECT: "vision.detect",
  VISION_SEGMENT: "vision.segment",
  AUDIO_TTS: "audio.tts",
  AUDIO_ASR: "audio.asr",
  AUDIO_CAPTION: "audio.caption",
  AUDIO_MUSIC: "audio.music",
  AUDIO_ENHANCE: "audio.enhance",
  VIDEO_GENERATE: "video.generate",
  VIDEO_EDIT: "video.edit",
  VIDEO_EXTEND: "video.extend",
  VIDEO_UPSCALE: "video.upscale",
  AGENT_COMPUTER_USE: "agent.computer_use"
};
const AICC_CORE_METHODS = {
  ROUTE_RESOLVE: "route.resolve",
  HELPER_LLM_CHAT: "helper.llm_chat",
  HELPER_TEXT_TO_IMAGE: "helper.text_to_image",
  HELPER_VIDEO_GENERATE: "helper.video_generate",
  INFERENCE_LOOKUP: "inference.lookup",
  CANCEL: "cancel"
};
const AICC_MANAGEMENT_METHODS = {
  SERVICE_RELOAD_SETTINGS: "service.reload_settings",
  USAGE_QUERY: "usage.query",
  TRACE_QUERY: "trace.query",
  ROUTING_GET: "routing.get",
  ROUTING_PREVIEW: "routing.preview",
  ROUTING_UPDATE: "routing.update",
  PROVIDER_PREVIEW_RULES: "provider.preview_rules",
  PROVIDER_CATALOG: "provider.catalog",
  PROTOCOL_ADAPTER_LIST: "protocol_adapter.list",
  PROVIDER_PROBE: "provider.probe",
  PROVIDER_VALIDATE: "provider.validate",
  PROVIDER_ADD: "provider.add",
  PROVIDER_LIST: "provider.list",
  PROVIDER_HEALTH: "provider.health",
  PROVIDER_UPDATE: "provider.update",
  PROVIDER_DELETE: "provider.delete",
  PROVIDER_REFRESH_MODELS: "provider.refresh_models",
  MODELS_LIST: "models.list",
  METADATA_FEED_STATUS: "metadata_feed.status",
  METADATA_FEED_CHECK_NOW: "metadata_feed.check_now",
  METADATA_ITEMS_LIST: "metadata_items.list"
};
const AICC_POLICY_METHODS = {
  POLICY_LIST: "policy.list",
  POLICY_GET: "policy.get",
  POLICY_UPSERT: "policy.upsert",
  POLICY_DELETE: "policy.delete",
  POLICY_EFFECTIVE: "policy.effective",
  POLICY_STATUS: "policy.status",
  PRICE_GET: "price.get",
  PRICE_UPDATE: "price.update",
  CREDIT_ACCOUNT_GET: "credit.account.get",
  CREDIT_ACCOUNT_LIST: "credit.account.list",
  CREDIT_LEDGER_LIST: "credit.ledger.list",
  CREDIT_RECHARGE: "credit.recharge",
  CREDIT_RECHARGE_GET: "credit.recharge.get",
  CREDIT_ADJUST: "credit.adjust",
  CREDIT_EXPORT: "credit.export",
  CREDIT_IMPORT: "credit.import"
};
const AICC_ROUTING_METHODS = {
  ROUTING_USECASES: "routing.usecases",
  ROUTING_USECASE_SET: "routing.usecase.set",
  ROUTING_GROUPS_LIST: "routing.groups.list",
  ROUTING_GROUPS_CREATE: "routing.groups.create",
  ROUTING_GROUPS_UPDATE: "routing.groups.update",
  ROUTING_GROUPS_DELETE: "routing.groups.delete",
  ROUTING_BINDINGS_LIST: "routing.bindings.list",
  ROUTING_BINDINGS_SET: "routing.bindings.set",
  ROUTING_BINDINGS_REMOVE: "routing.bindings.remove"
};
const AICC_VOICE_METHODS = {
  AUDIO_VOICE_CREATE: "audio.voice.create",
  AUDIO_VOICE_LIST: "audio.voice.list",
  AUDIO_VOICE_DELETE: "audio.voice.delete"
};
const AICC_API_TOKEN_METHODS = {
  API_TOKEN_CREATE: "api_token.create",
  API_TOKEN_LIST: "api_token.list",
  API_TOKEN_REVOKE: "api_token.revoke"
};
const AICC_METHODS = { ...AICC_AI_METHODS, ...AICC_CORE_METHODS, ...AICC_MANAGEMENT_METHODS, ...AICC_POLICY_METHODS, ...AICC_ROUTING_METHODS, ...AICC_API_TOKEN_METHODS, ...AICC_VOICE_METHODS };
const INFERENCE_HELPERS = [AICC_CORE_METHODS.HELPER_LLM_CHAT, AICC_CORE_METHODS.HELPER_TEXT_TO_IMAGE, AICC_CORE_METHODS.HELPER_VIDEO_GENERATE];
const AICC_FEATURES = {
  PLAN: "plan",
  TOOL_CALL: "tool_call",
  JSON_SCHEMA: "json_schema",
  WEB_SEARCH: "web_search",
  VISION: "vision",
  IMAGE_GENERATION: "image_generation",
  ASR: "asr",
  VIDEO_UNDERSTAND: "video_understand"
};
const AICC_EXECUTION_MODES = { IMMEDIATE: "immediate", STREAM: "stream" };
const AICC_POLICY_REFUSAL_CODES = ["quota_exhausted", "credit_insufficient", "quota_unavailable", "resource_not_permitted", "attribution_unavailable"];
function aiccErrorOf(error) {
  if (typeof error !== "object" || error === null)
    return void 0;
  const { code, data } = error;
  if (typeof code !== "string" || !code || typeof data !== "object" || data === null)
    return void 0;
  const body = data;
  if (body.code !== code || typeof body.message !== "string")
    return void 0;
  return {
    code: body.code,
    message: body.message,
    ...body.provider_code !== void 0 ? { provider_code: body.provider_code } : {},
    ...body.retriable !== void 0 ? { retriable: body.retriable } : {},
    ...body.details !== void 0 ? { details: body.details } : {}
  };
}
function aiccRefusalOf(error) {
  if (!(error instanceof RPCError))
    return void 0;
  const aicc = aiccErrorOf(error);
  if (!aicc || !AICC_POLICY_REFUSAL_CODES.includes(aicc.code))
    return void 0;
  return { code: aicc.code, message: aicc.message, retriable: aicc.retriable, details: aicc.details };
}
const VOICE_REF_PATTERN = /^vref_[0-9a-f]{32}$/;
function voiceRef(value) {
  if (!VOICE_REF_PATTERN.test(value ?? ""))
    throw new RPCError("voice_ref must be a reference issued by audio.voice.create");
}
function validateVoiceSpec(voice) {
  const unknown = Object.keys(voice ?? {}).filter((key) => !["language", "gender", "style", "instructions", "voice_ref"].includes(key));
  if (unknown.length > 0)
    throw new RPCError(`unknown voice field \`${unknown[0]}\``);
  if ((voice == null ? void 0 : voice.voice_ref) !== void 0) {
    voiceRef(voice.voice_ref);
    if (voice.gender !== void 0)
      throw new RPCError("voice.gender cannot be combined with voice.voice_ref");
  }
}
const LANGUAGE_TAG_PATTERN = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/;
function validateAudioCaption(r) {
  const range = r.time_range;
  if (range !== void 0) {
    const { start_seconds: start, end_seconds: end } = range;
    if (!Number.isFinite(start) || !Number.isFinite(end))
      throw new RPCError("time_range bounds must be finite seconds");
    if (start < 0)
      throw new RPCError("time_range.start_seconds must not be negative");
    if (start >= end)
      throw new RPCError("time_range is empty: start_seconds must be before end_seconds");
  }
  if (r.n !== void 0 && (!Number.isInteger(r.n) || r.n < 1))
    throw new RPCError("n must be a positive number of candidates");
  if (r.style !== void 0 && r.style !== "short" && r.style !== "dense")
    throw new RPCError("style must be `short` or `dense`");
  if (r.language !== void 0 && !LANGUAGE_TAG_PATTERN.test(r.language))
    throw new RPCError("language must be a BCP 47 tag such as zh-CN");
}
const PROVIDER_ACCESS_DISABLED_REASON = "provider_access_disabled";
const AICC_CONTRACT_VERSION = 2;
const AICC_CONTRACT_VERSION_PARAM = "aicc_contract_version";
const AICC_API_TOKEN_PREFIX = "bkai_";
function isAiccApiTokenId(value) {
  return /^[0-9a-f]{16}$/.test(value);
}
const AI_METHOD_SET = new Set(Object.values(AICC_AI_METHODS));
function isAiccAiMethod(method) {
  return AI_METHOD_SET.has(method);
}
function aiccTextMessage(role, text) {
  return { role, content: [{ type: "text", text }] };
}
function aiccMessageTextContent(message) {
  return message.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
}
function aiccMessageFirstText(message) {
  var _a;
  return (_a = message.content.find((b) => b.type === "text")) == null ? void 0 : _a.text;
}
function validateAiccMessage(message) {
  const allowed = {
    system: ["text"],
    developer: ["text"],
    user: ["text", "image", "document"],
    assistant: ["text", "image", "document", "tool_use", "thinking", "provider_state"],
    tool: ["tool_result"]
  };
  if (!message || !Array.isArray(message.content) || !allowed[message.role])
    throw new RPCError("invalid AiMessage");
  if (message.role === "tool" && (message.content.length !== 1 || message.content[0].type !== "tool_result")) {
    throw new RPCError("role Tool requires exactly one ToolResult block");
  }
  for (const block of message.content) {
    if (!allowed[message.role].includes(block.type))
      throw new RPCError(`AiMessage role ${message.role} cannot contain ${block.type} content`);
    if ((block.type === "tool_use" || block.type === "tool_result") && !block.call_id)
      throw new RPCError(`${block.type} requires call_id`);
    if (block.type === "tool_result" && block.content.length === 0)
      throw new RPCError("tool_result requires non-empty content");
  }
}
function exact(value) {
  if (!value || value.split("@").length !== 2 || value.startsWith("@") || value.endsWith("@")) {
    throw new RPCError("exact_model must be `<provider_model_id>[:<variant>]@<provider_instance_name>`");
  }
}
function logical(value) {
  if (!(value == null ? void 0 : value.trim()) || value.includes("@"))
    throw new RPCError("logical_model must be a non-empty logical path without `@`");
}
function validateInferenceKey(key) {
  if (typeof key !== "string" || !key.trim() || new TextEncoder().encode(key).length > 256) {
    throw new RPCError("idempotency_key must be non-empty and at most 256 UTF-8 bytes");
  }
}
function newInferenceKey() {
  var _a;
  if (typeof ((_a = globalThis.crypto) == null ? void 0 : _a.getRandomValues) !== "function") {
    throw new RPCError("crypto.getRandomValues is unavailable. Provide a unique idempotency_key for this inference.");
  }
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return "aicc-" + Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function inferenceEnded(status) {
  return status.state === "succeeded" || status.state === "failed" || status.state === "cancelled";
}
function strict(request, allowed) {
  for (const key of Object.keys(request))
    if (!allowed.includes(key))
      throw new RPCError(`unknown field \`${key}\``);
  const mode = request.execution_mode;
  if (mode !== void 0 && mode !== AICC_EXECUTION_MODES.IMMEDIATE && mode !== AICC_EXECUTION_MODES.STREAM) {
    throw new RPCError("execution_mode must be `immediate` or `stream`");
  }
}
const common = ["exact_model", "trace_id", "execution_mode", "idempotency_key", "task_options"];
const schemas = {
  [AICC_AI_METHODS.CHAT_COMPLETIONS_CREATE]: [...common, "web_search", "messages", "tools", "response_format", "temperature", "top_p", "max_output_tokens", "seed", "stop", "output"],
  [AICC_AI_METHODS.IMAGES_GENERATE]: [...common, "prompt", "negative_prompt", "n", "aspect_ratio", "size", "quality", "style", "seed", "output"],
  [AICC_AI_METHODS.EMBEDDING_TEXT]: [...common, "items", "chunking", "embedding_space_id", "dimensions", "normalize", "prefer_artifact"],
  [AICC_AI_METHODS.EMBEDDING_MULTIMODAL]: [...common, "items", "dimensions", "normalize"],
  [AICC_AI_METHODS.DECISION_EVALUATE]: [...common, "state", "questions"],
  [AICC_AI_METHODS.RERANK]: [...common, "query", "documents", "n", "return_documents"],
  [AICC_AI_METHODS.IMAGE_IMG2IMG]: [...common, "images", "prompt", "negative_prompt", "aspect_ratio", "quality", "seed", "strength", "output"],
  [AICC_AI_METHODS.IMAGE_INPAINT]: [...common, "image", "mask", "prompt", "mask_semantics", "output"],
  [AICC_AI_METHODS.IMAGE_UPSCALE]: [...common, "image", "scale", "target_width", "target_height", "preserve_faces", "output"],
  [AICC_AI_METHODS.IMAGE_BG_REMOVE]: [...common, "image", "mode", "output"],
  [AICC_AI_METHODS.VISION_OCR]: [...common, "document", "level", "language_hints", "return_layout", "return_artifacts"],
  [AICC_AI_METHODS.VISION_CAPTION]: [...common, "image", "style", "language", "n"],
  [AICC_AI_METHODS.VISION_DETECT]: [...common, "image", "classes", "score_threshold", "bbox_spec"],
  [AICC_AI_METHODS.VISION_SEGMENT]: [...common, "image", "prompt", "mask_format", "return_bitmap_mask"],
  [AICC_AI_METHODS.AUDIO_TTS]: [...common, "text", "voice", "speed", "output"],
  [AICC_VOICE_METHODS.AUDIO_VOICE_CREATE]: ["exact_model", "reference_audio", "reference_text", "name", "trace_id"],
  [AICC_VOICE_METHODS.AUDIO_VOICE_LIST]: [],
  [AICC_VOICE_METHODS.AUDIO_VOICE_DELETE]: ["voice_ref"],
  [AICC_AI_METHODS.AUDIO_ASR]: [...common, "audio", "language", "timestamps", "diarization", "output_formats"],
  [AICC_AI_METHODS.AUDIO_CAPTION]: [...common, "audio", "time_range", "style", "language", "n", "return_segments"],
  [AICC_AI_METHODS.AUDIO_MUSIC]: [...common, "prompt", "duration_seconds", "instrumental", "lyrics", "seed", "output"],
  [AICC_AI_METHODS.AUDIO_ENHANCE]: [...common, "audio", "task", "strength", "return_stems"],
  [AICC_AI_METHODS.VIDEO_GENERATE]: [...common, "prompt", "negative_prompt", "conditions", "output", "seed"],
  [AICC_AI_METHODS.VIDEO_EDIT]: [...common, "video", "prompt", "output"],
  [AICC_AI_METHODS.VIDEO_EXTEND]: [...common, "video", "prompt", "continuation_handle", "duration_seconds", "resolution"],
  [AICC_AI_METHODS.VIDEO_UPSCALE]: [...common, "video", "target_resolution", "denoise", "sharpen", "output"],
  [AICC_AI_METHODS.AGENT_COMPUTER_USE]: [...common, "task", "environment", "allowed_actions"],
  [AICC_CORE_METHODS.ROUTE_RESOLVE]: ["trace_id", "execution_mode", "request_id", "api_type", "logical_model", "requirements", "disable", "policy", "estimated_input_tokens", "estimated_output_tokens", "route_group"],
  [AICC_CORE_METHODS.HELPER_LLM_CHAT]: ["logical_model", "trace_id", "execution_mode", "requirements", "disable", "policy", "messages", "tools", "response_format", "temperature", "top_p", "max_output_tokens", "seed", "stop", "output", "idempotency_key", "task_options", "route_group"],
  [AICC_CORE_METHODS.HELPER_TEXT_TO_IMAGE]: ["logical_model", "trace_id", "execution_mode", "requirements", "disable", "policy", "prompt", "negative_prompt", "n", "aspect_ratio", "size", "quality", "style", "seed", "output", "idempotency_key", "task_options", "route_group"],
  [AICC_CORE_METHODS.HELPER_VIDEO_GENERATE]: ["logical_model", "trace_id", "execution_mode", "requirements", "disable", "policy", "prompt", "negative_prompt", "conditions", "output", "seed", "idempotency_key", "task_options", "route_group"],
  [AICC_CORE_METHODS.INFERENCE_LOOKUP]: ["method", "idempotency_key"],
  [AICC_CORE_METHODS.CANCEL]: ["task_id"],
  [AICC_MANAGEMENT_METHODS.SERVICE_RELOAD_SETTINGS]: [],
  [AICC_MANAGEMENT_METHODS.USAGE_QUERY]: ["time_range", "filters", "group_by", "group_limit", "group_offset", "time_bucket", "output_mode", "limit", "cursor", "sort_order", "zone_wide"],
  [AICC_MANAGEMENT_METHODS.TRACE_QUERY]: ["limit", "cursor", "start_time_ms", "end_time_ms", "task_ids", "request_ids", "api_types", "provider_instance_names", "selected_exact_models", "scheduler_profiles", "query", "outcome"],
  [AICC_MANAGEMENT_METHODS.ROUTING_GET]: [],
  [AICC_MANAGEMENT_METHODS.ROUTING_PREVIEW]: ["view", "paths", "explain", "requirements"],
  [AICC_MANAGEMENT_METHODS.ROUTING_UPDATE]: ["settings_revision", "provider_weights", "routing_commands"],
  [AICC_MANAGEMENT_METHODS.PROVIDER_PREVIEW_RULES]: ["provider_instance_name", "rules_catalog", "model_ids"],
  [AICC_MANAGEMENT_METHODS.PROVIDER_CATALOG]: [],
  [AICC_MANAGEMENT_METHODS.PROTOCOL_ADAPTER_LIST]: [],
  [AICC_MANAGEMENT_METHODS.PROVIDER_PROBE]: ["base_url", "credentials"],
  [AICC_MANAGEMENT_METHODS.PROVIDER_VALIDATE]: ["provider_instance_name", "provider_type", "provider_profile_id", "protocol_adapters", "base_url", "credentials", "region", "workspace", "account", "provider_rules_id", "auth", "discovery", "instance_rules", "timeout_ms", "auto_sync_models"],
  [AICC_MANAGEMENT_METHODS.PROVIDER_ADD]: ["provider_instance_name", "provider_type", "provider_profile_id", "protocol_adapters", "base_url", "credentials", "region", "workspace", "account", "provider_rules_id", "auth", "discovery", "instance_rules", "timeout_ms", "auto_sync_models"],
  [AICC_MANAGEMENT_METHODS.PROVIDER_LIST]: ["method", "view"],
  [AICC_MANAGEMENT_METHODS.PROVIDER_HEALTH]: ["exact_model"],
  [AICC_MANAGEMENT_METHODS.PROVIDER_UPDATE]: ["provider_rules_id", "provider_instance_name", "settings_revision", "enabled", "base_url", "credential", "provider_profile_id", "discovery", "instance_rules", "marked_faulty"],
  [AICC_MANAGEMENT_METHODS.PROVIDER_DELETE]: ["provider_instance_name"],
  [AICC_MANAGEMENT_METHODS.PROVIDER_REFRESH_MODELS]: ["provider_instance_name"],
  [AICC_MANAGEMENT_METHODS.MODELS_LIST]: ["view"],
  [AICC_MANAGEMENT_METHODS.METADATA_FEED_STATUS]: [],
  [AICC_MANAGEMENT_METHODS.METADATA_FEED_CHECK_NOW]: [],
  [AICC_MANAGEMENT_METHODS.METADATA_ITEMS_LIST]: []
};
class AiccClient {
  constructor(rpcClient) {
    this.rpcClient = rpcClient;
  }
  setSeq(seq) {
    this.rpcClient.setSeq(seq);
  }
  call(method, request) {
    const schema = schemas[method];
    const params = (schema == null ? void 0 : schema.includes("execution_mode")) && request.execution_mode === void 0 ? { ...request, execution_mode: AICC_EXECUTION_MODES.IMMEDIATE } : request;
    if (schema)
      strict(params, schema);
    return this.rpcClient.call(method, params);
  }
  inference(method, request) {
    exact(request.exact_model);
    return this.call(method, request);
  }
  lookupInference(r) {
    if (!isAiccAiMethod(r.method) && !INFERENCE_HELPERS.includes(r.method)) {
      throw new RPCError("lookup requires an inference method");
    }
    validateInferenceKey(r.idempotency_key);
    return this.call(AICC_CORE_METHODS.INFERENCE_LOOKUP, r);
  }
  async cancelInference(getStatus) {
    var _a;
    let status = await getStatus();
    for (const delayMs of [25, 75, 200]) {
      if (status.state !== "not_found")
        break;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      status = await getStatus();
    }
    if (status.state === "not_found")
      return { accepted: false, outcome: "not_found", status };
    if (inferenceEnded(status))
      return { accepted: false, outcome: "already_ended", status };
    if (!status.task_id)
      throw new RPCError("inference.lookup returned an active task without task_id");
    try {
      const { accepted } = await this.cancel(status.task_id);
      if (accepted)
        return { accepted: true, outcome: "accepted", status };
    } catch (error) {
      if (((_a = aiccErrorOf(error)) == null ? void 0 : _a.code) !== "unsupported_operation")
        throw error;
      return { accepted: false, outcome: "unsupported", status };
    }
    status = await getStatus();
    return { accepted: false, outcome: inferenceEnded(status) ? "already_ended" : "not_accepted", status };
  }
  inferenceHandle(method, idempotencyKey, result) {
    void result.catch(() => {
    });
    const getStatus = () => this.lookupInference({ method, idempotency_key: idempotencyKey });
    let pending;
    return {
      idempotencyKey,
      result,
      getStatus,
      cancel: () => pending ?? (pending = this.cancelInference(getStatus).finally(() => {
        pending = void 0;
      }))
    };
  }
  helperLlmChatWithHandle(r) {
    const key = r.idempotency_key ?? newInferenceKey();
    validateInferenceKey(key);
    return this.inferenceHandle(AICC_CORE_METHODS.HELPER_LLM_CHAT, key, this.helperLlmChat({ ...r, idempotency_key: key }));
  }
  chatCompletionsCreateWithHandle(r) {
    const key = r.idempotency_key ?? newInferenceKey();
    validateInferenceKey(key);
    return this.inferenceHandle(AICC_AI_METHODS.CHAT_COMPLETIONS_CREATE, key, this.chatCompletionsCreate({ ...r, idempotency_key: key }));
  }
  routeResolve(r) {
    logical(r.logical_model);
    return this.call(AICC_CORE_METHODS.ROUTE_RESOLVE, r);
  }
  chatCompletionsCreate(r) {
    r.messages.forEach(validateAiccMessage);
    return this.inference(AICC_AI_METHODS.CHAT_COMPLETIONS_CREATE, r);
  }
  imagesGenerate(r) {
    return this.inference(AICC_AI_METHODS.IMAGES_GENERATE, r);
  }
  helperLlmChat(r) {
    logical(r.logical_model);
    r.messages.forEach(validateAiccMessage);
    return this.call(AICC_CORE_METHODS.HELPER_LLM_CHAT, r);
  }
  helperTextToImage(r) {
    logical(r.logical_model);
    return this.call(AICC_CORE_METHODS.HELPER_TEXT_TO_IMAGE, r);
  }
  embeddingText(r) {
    return this.inference(AICC_AI_METHODS.EMBEDDING_TEXT, r);
  }
  embeddingMultimodal(r) {
    return this.inference(AICC_AI_METHODS.EMBEDDING_MULTIMODAL, r);
  }
  async decisionEvaluate(r) {
    validateDecisionRequest(r);
    const result = await this.inference(AICC_AI_METHODS.DECISION_EVALUATE, r);
    if (result.status === "succeeded")
      validateDecisionAnswers(r, result.answers ?? []);
    return result;
  }
  rerank(r) {
    return this.inference(AICC_AI_METHODS.RERANK, r);
  }
  imageToImage(r) {
    return this.inference(AICC_AI_METHODS.IMAGE_IMG2IMG, r);
  }
  imageInpaint(r) {
    return this.inference(AICC_AI_METHODS.IMAGE_INPAINT, r);
  }
  imageUpscale(r) {
    return this.inference(AICC_AI_METHODS.IMAGE_UPSCALE, r);
  }
  imageBackgroundRemove(r) {
    return this.inference(AICC_AI_METHODS.IMAGE_BG_REMOVE, r);
  }
  visionOcr(r) {
    return this.inference(AICC_AI_METHODS.VISION_OCR, r);
  }
  visionCaption(r) {
    return this.inference(AICC_AI_METHODS.VISION_CAPTION, r);
  }
  visionDetect(r) {
    return this.inference(AICC_AI_METHODS.VISION_DETECT, r);
  }
  visionSegment(r) {
    return this.inference(AICC_AI_METHODS.VISION_SEGMENT, r);
  }
  audioTextToSpeech(r) {
    validateVoiceSpec(r.voice);
    return this.inference(AICC_AI_METHODS.AUDIO_TTS, r);
  }
  audioVoiceCreate(r) {
    var _a, _b;
    exact(r.exact_model);
    if (!((_a = r.reference_text) == null ? void 0 : _a.trim()))
      throw new RPCError("reference_text must be the transcript of reference_audio");
    if (((_b = r.reference_audio) == null ? void 0 : _b.kind) === "url")
      throw new RPCError("reference_audio must be an object in the Zone or inline bytes, not a URL");
    return this.call(AICC_VOICE_METHODS.AUDIO_VOICE_CREATE, r);
  }
  audioVoiceList() {
    return this.call(AICC_VOICE_METHODS.AUDIO_VOICE_LIST, {});
  }
  audioVoiceDelete(voiceRefValue) {
    voiceRef(voiceRefValue);
    return this.call(AICC_VOICE_METHODS.AUDIO_VOICE_DELETE, { voice_ref: voiceRefValue });
  }
  audioSpeechRecognition(r) {
    return this.inference(AICC_AI_METHODS.AUDIO_ASR, r);
  }
  audioCaption(r) {
    validateAudioCaption(r);
    return this.inference(AICC_AI_METHODS.AUDIO_CAPTION, r);
  }
  audioMusic(r) {
    return this.inference(AICC_AI_METHODS.AUDIO_MUSIC, r);
  }
  audioEnhance(r) {
    return this.inference(AICC_AI_METHODS.AUDIO_ENHANCE, r);
  }
  videoGenerate(r) {
    validateVideoGeneration(r);
    return this.inference(AICC_AI_METHODS.VIDEO_GENERATE, r);
  }
  helperVideoGenerate(r) {
    logical(r.logical_model);
    validateVideoGeneration(r);
    videoGenerationRequirement(r);
    return this.call(AICC_CORE_METHODS.HELPER_VIDEO_GENERATE, r);
  }
  videoEdit(r) {
    validateVideoEdit(r);
    return this.inference(AICC_AI_METHODS.VIDEO_EDIT, r);
  }
  videoExtend(r) {
    return this.inference(AICC_AI_METHODS.VIDEO_EXTEND, r);
  }
  videoUpscale(r) {
    return this.inference(AICC_AI_METHODS.VIDEO_UPSCALE, r);
  }
  computerUse(r) {
    return this.inference(AICC_AI_METHODS.AGENT_COMPUTER_USE, r);
  }
  cancel(taskId) {
    if (!taskId)
      throw new RPCError("cancel requires non-empty task_id");
    return this.call(AICC_CORE_METHODS.CANCEL, { task_id: taskId });
  }
  reloadSettings() {
    return this.call(AICC_MANAGEMENT_METHODS.SERVICE_RELOAD_SETTINGS, {});
  }
  queryUsage(r) {
    return this.call(AICC_MANAGEMENT_METHODS.USAGE_QUERY, r);
  }
  queryTrace(r = {}) {
    return this.call(AICC_MANAGEMENT_METHODS.TRACE_QUERY, r);
  }
  previewRouting(r = {}) {
    return this.call(AICC_MANAGEMENT_METHODS.ROUTING_PREVIEW, r);
  }
  getRouting() {
    return this.call(AICC_MANAGEMENT_METHODS.ROUTING_GET, {});
  }
  updateRouting(r) {
    return this.call(AICC_MANAGEMENT_METHODS.ROUTING_UPDATE, r);
  }
  previewProviderRules(request) {
    return this.call(AICC_MANAGEMENT_METHODS.PROVIDER_PREVIEW_RULES, request);
  }
  providerCatalog() {
    return this.call(AICC_MANAGEMENT_METHODS.PROVIDER_CATALOG, {});
  }
  listProtocolAdapters() {
    return this.call(AICC_MANAGEMENT_METHODS.PROTOCOL_ADAPTER_LIST, {});
  }
  /** Asks an endpoint which protocol clients it serves; nothing is stored. */
  probeProvider(r) {
    return this.call(AICC_MANAGEMENT_METHODS.PROVIDER_PROBE, r);
  }
  validateProvider(r) {
    return this.call(AICC_MANAGEMENT_METHODS.PROVIDER_VALIDATE, r);
  }
  addProvider(r) {
    return this.call(AICC_MANAGEMENT_METHODS.PROVIDER_ADD, r);
  }
  listProviders(r = {}) {
    return this.call(AICC_MANAGEMENT_METHODS.PROVIDER_LIST, r);
  }
  providerHealth(r) {
    exact(r.exact_model);
    return this.call(AICC_MANAGEMENT_METHODS.PROVIDER_HEALTH, r);
  }
  updateProvider(r) {
    return this.call(AICC_MANAGEMENT_METHODS.PROVIDER_UPDATE, r);
  }
  deleteProvider(r) {
    return this.call(AICC_MANAGEMENT_METHODS.PROVIDER_DELETE, r);
  }
  refreshProviderModels(r) {
    return this.call(AICC_MANAGEMENT_METHODS.PROVIDER_REFRESH_MODELS, r);
  }
  listModels(r = {}) {
    return this.call(AICC_MANAGEMENT_METHODS.MODELS_LIST, r);
  }
  listPolicies(r = {}) {
    return this.call(AICC_POLICY_METHODS.POLICY_LIST, r);
  }
  getPolicy(policyId) {
    return this.call(AICC_POLICY_METHODS.POLICY_GET, { policy_id: policyId });
  }
  upsertPolicy(r) {
    return this.call(AICC_POLICY_METHODS.POLICY_UPSERT, r);
  }
  deletePolicy(policyId, expectedVersion) {
    return this.call(AICC_POLICY_METHODS.POLICY_DELETE, { policy_id: policyId, expected_version: expectedVersion });
  }
  effectivePolicy(r = {}) {
    return this.call(AICC_POLICY_METHODS.POLICY_EFFECTIVE, r);
  }
  policyStatus(r = {}) {
    return this.call(AICC_POLICY_METHODS.POLICY_STATUS, r);
  }
  getPrices() {
    return this.call(AICC_POLICY_METHODS.PRICE_GET, {});
  }
  updatePrices(r) {
    return this.call(AICC_POLICY_METHODS.PRICE_UPDATE, r);
  }
  getCreditAccount(userId) {
    return this.call(AICC_POLICY_METHODS.CREDIT_ACCOUNT_GET, userId ? { user_id: userId } : {});
  }
  listCreditAccounts(group) {
    return this.call(AICC_POLICY_METHODS.CREDIT_ACCOUNT_LIST, group ? { group } : {});
  }
  listCreditLedger(r = {}) {
    return this.call(AICC_POLICY_METHODS.CREDIT_LEDGER_LIST, r);
  }
  rechargeCredit(r) {
    return this.call(AICC_POLICY_METHODS.CREDIT_RECHARGE, r);
  }
  getCreditRecharge(rechargeId) {
    return this.call(AICC_POLICY_METHODS.CREDIT_RECHARGE_GET, { recharge_id: rechargeId });
  }
  adjustCredit(r) {
    return this.call(AICC_POLICY_METHODS.CREDIT_ADJUST, r);
  }
  exportCredit(r) {
    return this.call(AICC_POLICY_METHODS.CREDIT_EXPORT, r);
  }
  importCredit(page) {
    return this.call(AICC_POLICY_METHODS.CREDIT_IMPORT, page);
  }
  apiTokenCreate(r) {
    return this.call(AICC_API_TOKEN_METHODS.API_TOKEN_CREATE, r);
  }
  apiTokenList(r = {}) {
    return this.call(AICC_API_TOKEN_METHODS.API_TOKEN_LIST, r);
  }
  apiTokenRevoke(tokenId) {
    return this.call(AICC_API_TOKEN_METHODS.API_TOKEN_REVOKE, { token_id: tokenId });
  }
  /** What another AICC lists as this AICC's models (`models.list` with `view: 'provider'`). */
  providerView() {
    return this.call(AICC_MANAGEMENT_METHODS.MODELS_LIST, { view: "provider" });
  }
  getRoutingUsecases(r = {}) {
    return this.call(AICC_ROUTING_METHODS.ROUTING_USECASES, r);
  }
  setRoutingUsecase(r) {
    return this.call(AICC_ROUTING_METHODS.ROUTING_USECASE_SET, r);
  }
  listRoutingGroups() {
    return this.call(AICC_ROUTING_METHODS.ROUTING_GROUPS_LIST, {});
  }
  createRoutingGroup(r) {
    return this.call(AICC_ROUTING_METHODS.ROUTING_GROUPS_CREATE, r);
  }
  updateRoutingGroup(r) {
    return this.call(AICC_ROUTING_METHODS.ROUTING_GROUPS_UPDATE, r);
  }
  deleteRoutingGroup(groupId, version) {
    return this.call(AICC_ROUTING_METHODS.ROUTING_GROUPS_DELETE, { group_id: groupId, version });
  }
  listRoutingBindings() {
    return this.call(AICC_ROUTING_METHODS.ROUTING_BINDINGS_LIST, {});
  }
  setRoutingBinding(appId, groupId) {
    return this.call(AICC_ROUTING_METHODS.ROUTING_BINDINGS_SET, { app_id: appId, group_id: groupId });
  }
  removeRoutingBinding(appId) {
    return this.call(AICC_ROUTING_METHODS.ROUTING_BINDINGS_REMOVE, { app_id: appId });
  }
  setUserRoutingBinding(userId, groupId) {
    return this.call(AICC_ROUTING_METHODS.ROUTING_BINDINGS_SET, { user_id: userId, group_id: groupId });
  }
  removeUserRoutingBinding(userId) {
    return this.call(AICC_ROUTING_METHODS.ROUTING_BINDINGS_REMOVE, { user_id: userId });
  }
  metadataFeedStatus() {
    return this.call(AICC_MANAGEMENT_METHODS.METADATA_FEED_STATUS, {});
  }
  checkMetadataFeedNow() {
    return this.call(AICC_MANAGEMENT_METHODS.METADATA_FEED_CHECK_NOW, {});
  }
  listMetadataItems() {
    return this.call(AICC_MANAGEMENT_METHODS.METADATA_ITEMS_LIST, {});
  }
}
function decisionText(value, nonempty = true) {
  if (typeof value === "string")
    return !nonempty || value.trim().length > 0;
  return value !== null && typeof value === "object" && (!nonempty || Object.keys(value).length > 0);
}
function decisionId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_.-]{1,128}$/.test(value);
}
function decisionJson(value) {
  if (value === null || typeof value !== "object")
    return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map(decisionJson).join(",")}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${decisionJson(value[key])}`).join(",")}}`;
}
function decisionBytes(value) {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}
function decisionRequirements(request) {
  const stateBytes = decisionBytes(request.state);
  const decision = {
    question_types: [],
    structured_state: typeof request.state !== "string",
    structured_rules: false,
    question_count: request.questions.length,
    max_options: 0,
    max_levels: 0,
    input_bytes: stateBytes + decisionBytes(request.questions),
    max_state_question_bytes: 0
  };
  for (const question of request.questions) {
    if (!decision.question_types.includes(question.type))
      decision.question_types.push(question.type);
    const rules = [question.instructions];
    if (question.type === "choice") {
      decision.max_options = Math.max(decision.max_options, question.options.length);
      rules.push(...question.options.map((option) => option.description));
    } else if (question.type === "score") {
      decision.max_levels = Math.max(decision.max_levels, question.levels.length);
      rules.push(...question.levels);
    } else if (question.criteria)
      rules.push(...Object.values(question.criteria));
    decision.structured_rules || (decision.structured_rules = rules.some((value) => value !== null && typeof value === "object"));
    decision.max_state_question_bytes = Math.max(decision.max_state_question_bytes, stateBytes + decisionBytes(question));
  }
  return { decision };
}
function validateDecisionRequest(request) {
  exact(request.exact_model);
  strict(request, schemas[AICC_AI_METHODS.DECISION_EVALUATE]);
  if (!decisionText(request.state, false) || !Array.isArray(request.questions) || !request.questions.length || request.questions.length > 1024) {
    throw new RPCError("decision requires a text/JSON state and 1..1024 questions");
  }
  const ids = /* @__PURE__ */ new Set();
  for (const question of request.questions) {
    if (!question || !decisionId(question.id) || ids.has(question.id) || !decisionText(question.instructions))
      throw new RPCError("invalid decision question");
    ids.add(question.id);
    if (question.type === "choice") {
      strict(question, ["type", "id", "instructions", "options"]);
      if (!Array.isArray(question.options) || !question.options.length || question.options.length > 1024)
        throw new RPCError("invalid decision options");
      const options = /* @__PURE__ */ new Set();
      for (const option of question.options) {
        strict(option, ["id", "description"]);
        if (!decisionId(option.id) || options.has(option.id) || !(option.description === null || decisionText(option.description)))
          throw new RPCError("invalid decision option");
        options.add(option.id);
      }
    } else if (question.type === "score") {
      strict(question, ["type", "id", "instructions", "levels"]);
      if (!Array.isArray(question.levels) || question.levels.length < 2 || question.levels.length > 1024 || question.levels.some((level) => !decisionText(level)) || new Set(question.levels.map(decisionJson)).size !== question.levels.length)
        throw new RPCError("invalid decision levels");
    } else if (question.type === "boolean") {
      strict(question, ["type", "id", "instructions", "criteria"]);
      if (question.criteria !== void 0) {
        if (question.criteria === null || typeof question.criteria !== "object" || Array.isArray(question.criteria))
          throw new RPCError("invalid decision criteria");
        strict(question.criteria, ["true", "false"]);
        if (Object.values(question.criteria).some((value) => !decisionText(value)))
          throw new RPCError("invalid decision criteria");
      }
    } else
      throw new RPCError("invalid decision question type");
  }
  if (decisionRequirements(request).decision.input_bytes > 1024 * 1024)
    throw new RPCError("decision input exceeds 1 MiB");
}
function validateDecisionAnswers(request, answers) {
  const probability = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
  const invalid = () => {
    throw new RPCError("invalid or incomplete decision answers");
  };
  if (!Array.isArray(answers) || answers.length !== request.questions.length)
    invalid();
  const ids = /* @__PURE__ */ new Set();
  for (const answer of answers) {
    if (!answer || ids.has(answer.id))
      invalid();
    ids.add(answer.id);
    const question = request.questions.find((question2) => question2.id === answer.id);
    if (!question)
      throw new RPCError("unknown decision question ID");
    if (question.type !== answer.type || answer.confidence !== void 0 && !probability(answer.confidence))
      invalid();
    if (answer.type === "boolean") {
      strict(answer, ["type", "id", "probability_true", "confidence"]);
      if (!probability(answer.probability_true))
        invalid();
      continue;
    }
    strict(answer, answer.type === "choice" ? ["type", "id", "selected", "probabilities", "confidence"] : ["type", "id", "score", "levels", "probabilities", "confidence"]);
    const keys = question.type === "choice" ? question.options.map((option) => option.id) : question.type === "score" ? question.levels.map((_, i) => String(i)) : [];
    if (!answer.probabilities || Array.isArray(answer.probabilities) || Object.keys(answer.probabilities).length !== keys.length || keys.some((key) => !Object.prototype.hasOwnProperty.call(answer.probabilities, key) || !probability(answer.probabilities[key])) || Math.abs(Object.values(answer.probabilities).reduce((sum, p) => sum + p, 0) - 1) > 1e-4)
      invalid();
    if (answer.type === "choice") {
      if (!keys.includes(answer.selected) || Object.values(answer.probabilities).some((p) => p > answer.probabilities[answer.selected] + 1e-4))
        invalid();
    } else if (answer.type === "score" && question.type === "score") {
      const expected = keys.reduce((sum, key, i) => sum + i * answer.probabilities[key], 0);
      if (!Number.isFinite(answer.score) || answer.score < 0 || answer.score > keys.length - 1 || Math.abs(answer.score - expected) > 1e-4 * (keys.length - 1) || decisionJson(answer.levels) !== decisionJson(question.levels))
        invalid();
    } else
      invalid();
  }
}
const VIDEO_MAX_CONDITIONS = 32;
const VIDEO_CONDITION_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const VIDEO_CONDITION_FIELDS = {
  reference_image: ["type", "id", "resource"],
  reference_video: ["type", "id", "resource", "time_range", "include_audio"],
  reference_audio: ["type", "id", "resource", "time_range"],
  keyframe: ["type", "id", "resource", "position"]
};
const KEYFRAME_POSITIONS = ["start", "end"];
function parseVideoPrompt(prompt) {
  const segments = [];
  let text = "";
  for (let index = 0; index < prompt.length; index++) {
    const next = prompt[index + 1];
    if (prompt[index] !== "@")
      text += prompt[index];
    else if (next === "@") {
      text += "@";
      index++;
    } else if (next !== "{")
      text += "@";
    else {
      const end = prompt.indexOf("}", index + 2);
      if (end < 0)
        throw new RPCError("prompt reference `@{` is not closed");
      const id = prompt.slice(index + 2, end);
      if (!VIDEO_CONDITION_ID.test(id))
        throw new RPCError(`prompt reference \`${id}\` is not a valid condition id`);
      if (text)
        segments.push({ text });
      text = "";
      segments.push({ reference: id });
      index = end;
    }
  }
  if (text)
    segments.push({ text });
  return segments;
}
function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function finiteIn(value, min, max) {
  return typeof value === "number" && Number.isFinite(value) && value > min && value <= max;
}
function aspectRatio(value) {
  const match = typeof value === "string" ? /^(\d{1,3}):(\d{1,3})$/.exec(value) : null;
  const [width, height] = match ? [Number(match[1]), Number(match[2])] : [0, 0];
  return width >= 1 && width <= 100 && height >= 1 && height <= 100 ? [width, height] : void 0;
}
function reducedRatio(width, height) {
  const gcd = (a, b) => b === 0 ? a : gcd(b, a % b);
  const divisor = Math.max(gcd(width, height), 1);
  return `${width / divisor}:${height / divisor}`;
}
function validateResourceRef(value, field) {
  const fields = { url: ["kind", "url", "mime_hint"], base64: ["kind", "mime", "data_base64"], named_object: ["kind", "obj_id"] };
  if (!isObject(value) || typeof value.kind !== "string" || !fields[value.kind])
    throw new RPCError(`${field} must be a ResourceRef`);
  strict(value, fields[value.kind]);
}
function validateVideoOutput(output, field = "output") {
  if (!isObject(output))
    throw new RPCError(`${field} must be an object`);
  strict(output, ["duration_seconds", "aspect_ratio", "size", "fps", "audio", "media_type"]);
  if (output.duration_seconds !== void 0 && !finiteIn(output.duration_seconds, 0, 600))
    throw new RPCError(`${field}.duration_seconds must be a number in (0, 600]`);
  const ratio = output.aspect_ratio === void 0 ? void 0 : aspectRatio(output.aspect_ratio);
  if (output.aspect_ratio !== void 0 && !ratio)
    throw new RPCError(`${field}.aspect_ratio must be \`W:H\` with integers in 1..100`);
  const edge = (value, name) => {
    if (!Number.isInteger(value) || value < 16 || value > 8192)
      throw new RPCError(`${field}.size.${name} must be an integer in 16..8192`);
  };
  const size = output.size;
  if (size !== void 0) {
    if (!isObject(size))
      throw new RPCError(`${field}.size must be { short_edge } or { width, height }`);
    if ("short_edge" in size) {
      strict(size, ["short_edge"]);
      edge(size.short_edge, "short_edge");
    } else {
      strict(size, ["width", "height"]);
      edge(size.width, "width");
      edge(size.height, "height");
      if (ratio && reducedRatio(size.width, size.height) !== reducedRatio(...ratio))
        throw new RPCError(`${field}.size conflicts with aspect_ratio`);
    }
  }
  if (output.fps !== void 0 && !finiteIn(output.fps, 0, 240))
    throw new RPCError(`${field}.fps must be a number in (0, 240]`);
  if (output.audio !== void 0 && !["auto", "generate", "none"].includes(output.audio))
    throw new RPCError(`${field}.audio must be auto, generate or none`);
  if (output.media_type !== void 0 && !(typeof output.media_type === "string" && /^video\/[a-z0-9.+-]+$/.test(output.media_type)))
    throw new RPCError(`${field}.media_type must be a lowercase video/* MIME type`);
}
function validateVideoGeneration(request) {
  const { prompt, negative_prompt: negative, seed } = request;
  const conditions = request.conditions ?? [];
  if (prompt !== void 0 && typeof prompt !== "string")
    throw new RPCError("prompt must be a string");
  if (!Array.isArray(conditions))
    throw new RPCError("conditions must be an array");
  if (!(prompt == null ? void 0 : prompt.trim()) && !conditions.length)
    throw new RPCError("video generation requires a non-blank prompt or at least one condition");
  if (negative !== void 0 && (typeof negative !== "string" || !negative.trim()))
    throw new RPCError("negative_prompt must not be blank when present");
  if (seed !== void 0 && !(Number.isSafeInteger(seed) && seed >= 0))
    throw new RPCError("seed must be a non-negative integer");
  if (conditions.length > VIDEO_MAX_CONDITIONS)
    throw new RPCError(`video generation accepts at most ${VIDEO_MAX_CONDITIONS} conditions`);
  const ids = /* @__PURE__ */ new Set();
  const positions = /* @__PURE__ */ new Set();
  conditions.forEach((condition, index) => {
    const field = `conditions[${index}]`;
    if (!isObject(condition) || !(condition.type in VIDEO_CONDITION_FIELDS))
      throw new RPCError(`${field}.type must be a video condition type`);
    strict(condition, VIDEO_CONDITION_FIELDS[condition.type]);
    if (typeof condition.id !== "string" || !VIDEO_CONDITION_ID.test(condition.id))
      throw new RPCError(`${field}.id must match ${VIDEO_CONDITION_ID}`);
    if (ids.has(condition.id.toLowerCase()))
      throw new RPCError(`${field}.id \`${condition.id}\` is not unique (compared case-insensitively)`);
    ids.add(condition.id.toLowerCase());
    validateResourceRef(condition.resource, `${field}.resource`);
    if (condition.type === "keyframe") {
      if (!KEYFRAME_POSITIONS.includes(condition.position))
        throw new RPCError(`${field}.position must be start or end`);
      if (positions.has(condition.position))
        throw new RPCError(`${field}: at most one keyframe is allowed per position`);
      positions.add(condition.position);
    }
    if (condition.include_audio !== void 0 && typeof condition.include_audio !== "boolean")
      throw new RPCError(`${field}.include_audio must be a boolean`);
    const range = condition.time_range;
    if (range !== void 0) {
      if (!isObject(range))
        throw new RPCError(`${field}.time_range must be an object`);
      strict(range, ["start_seconds", "end_seconds"]);
      const { start_seconds: start, end_seconds: end } = range;
      if (typeof start !== "number" || typeof end !== "number" || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= end) {
        throw new RPCError(`${field}.time_range must be finite, non-negative and start before it ends`);
      }
    }
  });
  for (const segment of prompt ? parseVideoPrompt(prompt) : []) {
    if ("reference" in segment && !(request.conditions ?? []).some((condition) => condition.id === segment.reference)) {
      throw new RPCError(`prompt references unknown condition \`${segment.reference}\``);
    }
  }
  if (request.output !== void 0)
    validateVideoOutput(request.output);
}
function validateVideoEdit(request) {
  if (typeof request.prompt !== "string" || !request.prompt.trim())
    throw new RPCError("video edit requires a non-blank prompt");
  validateResourceRef(request.video, "video");
  if (request.output !== void 0)
    validateVideoOutput(request.output);
}
function videoGenerationRequirement(request) {
  var _a, _b;
  const conditions = request.conditions ?? [];
  const count = (type) => conditions.filter((condition) => condition.type === type).length;
  const declared = ((_a = request.requirements) == null ? void 0 : _a.video) ?? {};
  const requirement = {};
  const flag = (key, value) => {
    if (value || declared[key])
      requirement[key] = true;
  };
  flag("prompt", !!((_b = request.prompt) == null ? void 0 : _b.trim()));
  flag("negative_prompt", request.negative_prompt !== void 0);
  flag("seed", request.seed !== void 0);
  for (const [key, type] of [["reference_images", "reference_image"], ["reference_videos", "reference_video"], ["reference_audios", "reference_audio"]]) {
    const value = Math.max(count(type), declared[key] ?? 0);
    if (value)
      requirement[key] = value;
  }
  const keyframes = KEYFRAME_POSITIONS.filter((position) => {
    var _a2;
    return ((_a2 = declared.keyframes) == null ? void 0 : _a2.includes(position)) || conditions.some((condition) => condition.type === "keyframe" && condition.position === position);
  });
  if (keyframes.length)
    requirement.keyframes = keyframes;
  flag("reference_video_audio", conditions.some((condition) => condition.type === "reference_video" && condition.include_audio === true));
  flag("time_ranges", conditions.some((condition) => "time_range" in condition && condition.time_range !== void 0));
  const own = request.output && Object.values(request.output).some((value) => value !== void 0) ? request.output : void 0;
  if (own && declared.output && decisionJson(own) !== decisionJson(declared.output))
    throw new RPCError("requirements.video.output conflicts with the request output");
  if (!own && declared.output)
    validateVideoOutput(declared.output, "requirements.video.output");
  if (own ?? declared.output)
    requirement.output = own ?? declared.output;
  return requirement;
}
export {
  AICC_SERVICE_UNIQUE_ID as A,
  validateDecisionRequest as B,
  validateDecisionAnswers as C,
  parseVideoPrompt as D,
  validateVideoOutput as E,
  validateVideoGeneration as F,
  validateVideoEdit as G,
  videoGenerationRequirement as H,
  kRPCClient as I,
  RPC_TRANSPORT_ERROR_CODE as J,
  RPC_HTTP_ERROR_CODE as K,
  PROVIDER_ACCESS_DISABLED_REASON as P,
  RPCError as R,
  AICC_SERVICE_SERVICE_NAME as a,
  AICC_SERVICE_SERVICE_PORT as b,
  AICC_AI_METHODS as c,
  AICC_CORE_METHODS as d,
  AICC_MANAGEMENT_METHODS as e,
  AICC_POLICY_METHODS as f,
  AICC_ROUTING_METHODS as g,
  AICC_VOICE_METHODS as h,
  AICC_API_TOKEN_METHODS as i,
  AICC_METHODS as j,
  AICC_FEATURES as k,
  AICC_EXECUTION_MODES as l,
  AICC_POLICY_REFUSAL_CODES as m,
  aiccErrorOf as n,
  aiccRefusalOf as o,
  AICC_CONTRACT_VERSION as p,
  AICC_CONTRACT_VERSION_PARAM as q,
  AICC_API_TOKEN_PREFIX as r,
  isAiccApiTokenId as s,
  isAiccAiMethod as t,
  aiccTextMessage as u,
  aiccMessageTextContent as v,
  aiccMessageFirstText as w,
  validateAiccMessage as x,
  AiccClient as y,
  decisionRequirements as z
};
//# sourceMappingURL=aicc_client-8d930b7d.mjs.map
