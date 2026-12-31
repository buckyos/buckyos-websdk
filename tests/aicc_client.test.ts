import { kRPCClient } from '../src/krpc_client'
import {
  AICC_AI_METHODS,
  AICC_API_TOKEN_METHODS,
  AICC_CORE_METHODS,
  AICC_EXECUTION_MODES,
  AICC_MANAGEMENT_METHODS,
  AICC_POLICY_METHODS,
  AICC_ROUTING_METHODS,
  AICC_VOICE_METHODS,
  aiccErrorOf,
  aiccRefusalOf,
  AICC_METHODS,
  AiccError,
  AiccClient,
  AiccRouteOverlay,
  AiccRouteTraceEvent,
  AiTaskOptions,
  AiUsage,
  ApiType,
  Capability,
  InferenceResponse,
  Money,
  ProviderCatalogEntry,
  ProviderInstanceView,
  QueryUsageRequest,
  RouteResolveResponse,
  ResourceRef,
  aiccMessageTextContent,
  aiccTextMessage,
  isAiccAiMethod,
  isAiccApiTokenId,
  parseVideoPrompt,
  validateVideoGeneration,
  VideoGenerateRequest,
  videoGenerationRequirement,
  type PolicyDraft,
} from '../src/aicc_client'
// Shared with buckyos/src/kernel/buckyos-api/tests/fixtures/video_generate_cases.json; keep the two identical.
import videoCases from './fixtures/aicc_video_generate_cases.json'

function response(result: unknown, seq = 1) {
  return { ok: true, status: 200, json: async () => ({ result, sys: [seq] }) }
}

function sent(fetcher: jest.Mock) {
  return JSON.parse((fetcher.mock.calls[0][1] as RequestInit).body as string)
}

function lastSent(fetcher: jest.Mock) {
  const call = fetcher.mock.calls[fetcher.mock.calls.length - 1]
  return JSON.parse((call[1] as RequestInit).body as string)
}

function echoingFetcher(result: unknown) {
  return jest.fn().mockImplementation(async (_url: string, init: RequestInit) => {
    const request = JSON.parse(init.body as string)
    return response(result, request.sys[0])
  })
}

describe('canonical AICC contract', () => {
  it('keeps typed method, api_type, and capability distinct', () => {
    const apiType: ApiType = 'image.txt2img'
    const capability: Capability = 'image'
    expect(AICC_AI_METHODS.IMAGES_GENERATE).toBe('images.generate')
    expect(AICC_AI_METHODS.IMAGES_GENERATE).not.toBe(apiType)
    expect(apiType).not.toBe(capability)
    expect(isAiccAiMethod('chat.completions.create')).toBe(true)
    expect(isAiccAiMethod('llm.chat')).toBe(false)
  })

  it('sends advanced provider rules and supports explicitly clearing channel presets', async () => {
    const fetcher = echoingFetcher({ ok: true, settings_revision: 2 })
    const client = new AiccClient(new kRPCClient('/kapi/aicc/', null, 1, { fetcher }))
    await client.updateProvider({ provider_instance_name: 'custom', settings_revision: 1,
      provider_rules_id: '', instance_rules: { model_driver_overrides: { local: 'qwen/qwen3.7-plus' },
        server_default_routes: { local: ['llm.chat'] } } })
    expect(sent(fetcher).params.provider_rules_id).toBe('')
    expect(sent(fetcher).params.instance_rules.server_default_routes).toEqual({ local: ['llm.chat'] })
  })

  it('dispatches canonical chat request without an envelope', async () => {
    const fetcher = jest.fn().mockResolvedValue(response({
      task_id: 't1', status: 'succeeded', message: aiccTextMessage('assistant', 'hello'),
    }, 2))
    const client = new AiccClient(new kRPCClient('/kapi/aicc/', null, 2, { fetcher }))
    const result = await client.chatCompletionsCreate({
      exact_model: 'gpt-5@openai-main',
      trace_id: 'trace-chat-1',
      web_search: true,
      execution_mode: AICC_EXECUTION_MODES.STREAM,
      messages: [aiccTextMessage('user', 'hello')],
      tools: [{ name: 'weather', description: 'weather', args_json_schema: { type: 'object' } }],
    })
    expect(aiccMessageTextContent(result.message!)).toBe('hello')
    expect(sent(fetcher)).toEqual({
      method: 'chat.completions.create',
      params: {
        exact_model: 'gpt-5@openai-main',
        trace_id: 'trace-chat-1',
        web_search: true,
        execution_mode: 'stream',
          messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
        tools: [{ name: 'weather', description: 'weather', args_json_schema: { type: 'object' } }],
      },
      sys: [2],
    })
  })

  it('preserves trace_id and route_group on route and helper request bodies', async () => {
    const fetcher = jest.fn().mockResolvedValue(response({}, 1))
    const client = new AiccClient(new kRPCClient('/kapi/aicc/', null, 1, { fetcher }))
    await client.routeResolve({ trace_id: 'trace-route', execution_mode: 'stream', api_type: 'llm', logical_model: 'llm.chat', route_group: 'rg_route' })
    expect(sent(fetcher).params.trace_id).toBe('trace-route')
    expect(sent(fetcher).params.execution_mode).toBe('stream')
    expect(sent(fetcher).params.route_group).toBe('rg_route')

    fetcher.mockClear()
    client.setSeq(1)
    await client.helperLlmChat({
      trace_id: 'trace-chat-helper',
      execution_mode: 'stream',
      logical_model: 'llm.chat',
      route_group: 'rg_chat',
      messages: [aiccTextMessage('user', 'hello')],
    })
    expect(sent(fetcher).params.trace_id).toBe('trace-chat-helper')
    expect(sent(fetcher).params.execution_mode).toBe('stream')
    expect(sent(fetcher).params.route_group).toBe('rg_chat')

    fetcher.mockClear()
    client.setSeq(1)
    await client.helperTextToImage({
      trace_id: 'trace-image-helper',
      execution_mode: 'stream',
      logical_model: 'image.generate',
      prompt: 'fox',
      route_group: 'rg_image',
    })
    expect(sent(fetcher).params.trace_id).toBe('trace-image-helper')
    expect(sent(fetcher).params.execution_mode).toBe('stream')
    expect(sent(fetcher).params.route_group).toBe('rg_image')
  })

  it('reports Task Manager input omission support without sending the input or assuming support on older servers', async () => {
    const fetcher = echoingFetcher({ supports_task_input_omission: true })
      .mockResolvedValueOnce(response({ inventory_revision: 'old' }))
    const client = new AiccClient(new kRPCClient('/kapi/aicc/', null, 1, { fetcher }))
    const route = { api_type: 'llm', logical_model: 'llm.vision', requirements: { vision: true } } as const
    expect((await client.routeResolve(route)).supports_task_input_omission).toBeUndefined()
    expect((await client.routeResolve(route)).supports_task_input_omission).toBe(true)
    expect(lastSent(fetcher)).toMatchObject({ method: 'route.resolve' })
    expect(lastSent(fetcher).params).toEqual({ ...route, execution_mode: 'immediate' })
  })

  it('forwards omit_input with the parent id for chat, inference handles and captioning', async () => {
    const fetcher = echoingFetcher({ task_id: 't', status: 'succeeded' })
    const client = new AiccClient(new kRPCClient('/kapi/aicc/', null, 1, { fetcher }))
    const task_options: AiTaskOptions = { parent_id: 'parent', omit_input: true }
    const image: ResourceRef = { kind: 'base64', mime: 'image/png', data_base64: 'AQID' }
    const messages = [aiccTextMessage('user', 'test')]
    const helper = { logical_model: 'llm.vision', messages, task_options }
    await client.helperLlmChat(helper)
    await client.helperLlmChatWithHandle({ ...helper, idempotency_key: 'h1' }).result
    await client.chatCompletionsCreateWithHandle({ exact_model: 'm@p', messages, task_options, idempotency_key: 'h2' }).result
    await client.visionCaption({ exact_model: 'm@p', image, task_options })
    expect(fetcher).toHaveBeenCalledTimes(4)
    for (const [, init] of fetcher.mock.calls) {
      expect(JSON.parse(init.body).params.task_options).toEqual({ parent_id: 'parent', omit_input: true })
    }
    expect(lastSent(fetcher).params.image).toEqual(image)
  })

  it('dispatches every canonical typed inference method', async () => {
    const fetcher = echoingFetcher({ task_id: 't', status: 'succeeded', answers: [{id:'q',type:'boolean',probability_true:0.5}] })
    const client = new AiccClient(new kRPCClient('/kapi/aicc/', null, 1, { fetcher }))
    const ref: ResourceRef = { kind: 'url', url: 'https://example.test/resource' }
    const inferenceCases: Array<[string, () => Promise<unknown>]> = [
      [AICC_AI_METHODS.CHAT_COMPLETIONS_CREATE, () => client.chatCompletionsCreate({ exact_model: 'm@p', messages: [] })],
      [AICC_AI_METHODS.IMAGES_GENERATE, () => client.imagesGenerate({ exact_model: 'm@p', prompt: 'cat' })],
      [AICC_AI_METHODS.EMBEDDING_TEXT, () => client.embeddingText({ exact_model: 'm@p', items: [{ type: 'text', text: 'cat' }] })],
      [AICC_AI_METHODS.EMBEDDING_MULTIMODAL, () => client.embeddingMultimodal({ exact_model: 'm@p', items: [{ id: '1', text: 'cat' }] })],
      [AICC_AI_METHODS.RERANK, () => client.rerank({ exact_model: 'm@p', query: 'cat', documents: [{ id: '1', text: 'cat' }] })],
      [AICC_AI_METHODS.DECISION_EVALUATE, () => client.decisionEvaluate({exact_model:'m@p',state:'s',questions:[{id:'q',type:'boolean',instructions:'q'}]})],
      [AICC_AI_METHODS.IMAGE_IMG2IMG, () => client.imageToImage({ exact_model: 'm@p', images: [ref], prompt: 'cat' })],
      [AICC_AI_METHODS.IMAGE_INPAINT, () => client.imageInpaint({ exact_model: 'm@p', image: ref, mask: ref, prompt: 'cat' })],
      [AICC_AI_METHODS.IMAGE_UPSCALE, () => client.imageUpscale({ exact_model: 'm@p', image: ref })],
      [AICC_AI_METHODS.IMAGE_BG_REMOVE, () => client.imageBackgroundRemove({ exact_model: 'm@p', image: ref })],
      [AICC_AI_METHODS.VISION_OCR, () => client.visionOcr({ exact_model: 'm@p', document: ref })],
      [AICC_AI_METHODS.VISION_CAPTION, () => client.visionCaption({ exact_model: 'm@p', image: ref })],
      [AICC_AI_METHODS.VISION_DETECT, () => client.visionDetect({ exact_model: 'm@p', image: ref })],
      [AICC_AI_METHODS.VISION_SEGMENT, () => client.visionSegment({ exact_model: 'm@p', image: ref, prompt: { type: 'text', text: 'cat' } })],
      [AICC_AI_METHODS.AUDIO_TTS, () => client.audioTextToSpeech({ exact_model: 'm@p', text: 'cat', voice: {} })],
      [AICC_AI_METHODS.AUDIO_ASR, () => client.audioSpeechRecognition({ exact_model: 'm@p', audio: ref })],
      [AICC_AI_METHODS.AUDIO_CAPTION, () => client.audioCaption({ exact_model: 'm@p', audio: ref })],
      [AICC_AI_METHODS.AUDIO_MUSIC, () => client.audioMusic({ exact_model: 'm@p', prompt: 'cat' })],
      [AICC_AI_METHODS.AUDIO_ENHANCE, () => client.audioEnhance({ exact_model: 'm@p', audio: ref, task: 'denoise' })],
      [AICC_AI_METHODS.VIDEO_GENERATE, () => client.videoGenerate({ exact_model: 'm@p', prompt: 'cat' })],
      [AICC_AI_METHODS.VIDEO_EDIT, () => client.videoEdit({ exact_model: 'm@p', video: ref, prompt: 'cat' })],
      [AICC_AI_METHODS.VIDEO_EXTEND, () => client.videoExtend({ exact_model: 'm@p', video: ref, prompt: 'cat' })],
      [AICC_AI_METHODS.VIDEO_UPSCALE, () => client.videoUpscale({ exact_model: 'm@p', video: ref, target_resolution: '1080p' })],
      [AICC_AI_METHODS.AGENT_COMPUTER_USE, () => client.computerUse({ exact_model: 'm@p', task: 'click', environment: {
        environment_id: 'e', session_id: 's', screenshot: ref, viewport: { width: 1, height: 1 },
      }, allowed_actions: ['left_click'] })],
    ]
    expect(inferenceCases.map(([method]) => method)).toEqual(Object.values(AICC_AI_METHODS))
    for (const [method, invoke] of inferenceCases) {
      await invoke()
      expect(lastSent(fetcher).method).toBe(method)
      expect(lastSent(fetcher).params.execution_mode).toBe('immediate')
    }
  })

  it('dispatches every canonical core and management method', async () => {
    const fetcher = echoingFetcher({ ok: true, settings_revision: 7 })
    const client = new AiccClient(new kRPCClient('/kapi/aicc/', null, 1, { fetcher }))
    const coreAndManagementCases: Array<[string, () => Promise<unknown>]> = [
      [AICC_CORE_METHODS.ROUTE_RESOLVE, () => client.routeResolve({ api_type: 'llm', logical_model: 'llm.chat' })],
      [AICC_CORE_METHODS.HELPER_LLM_CHAT, () => client.helperLlmChat({ logical_model: 'llm.chat', messages: [], route_group: 'rg_1', policy: { no_fallback: true } })],
      [AICC_CORE_METHODS.HELPER_TEXT_TO_IMAGE, () => client.helperTextToImage({ logical_model: 'image.generate', prompt: 'cat' })],
      [AICC_CORE_METHODS.HELPER_VIDEO_GENERATE, () => client.helperVideoGenerate({ logical_model: 'video.generate', prompt: 'cat' })],
      [AICC_CORE_METHODS.INFERENCE_LOOKUP, () => client.lookupInference({ method: 'helper.llm_chat', idempotency_key: 'k' })],
      [AICC_CORE_METHODS.CANCEL, () => client.cancel('task-1')],
      [AICC_MANAGEMENT_METHODS.SERVICE_RELOAD_SETTINGS, () => client.reloadSettings()],
      [AICC_MANAGEMENT_METHODS.USAGE_QUERY, () => client.queryUsage({ time_range: { kind: 'last1d' } })],
      [AICC_MANAGEMENT_METHODS.TRACE_QUERY, () => client.queryTrace()],
      [AICC_MANAGEMENT_METHODS.ROUTING_GET, () => client.getRouting()],
      [AICC_MANAGEMENT_METHODS.ROUTING_PREVIEW, () => client.previewRouting({ paths: ['decision'], requirements: {decision: {question_types: ['choice', 'score', 'boolean']}} })],
      [AICC_MANAGEMENT_METHODS.ROUTING_UPDATE, () => client.updateRouting({ settings_revision: 1, routing_commands: [{ kind: 'vendor_factor', vendor: 'claude', factor: 1.5 }] })],
      [AICC_MANAGEMENT_METHODS.PROVIDER_PREVIEW_RULES, () => client.previewProviderRules({
        provider_instance_name: 'custom', rules_catalog: { format: 'buckyos.aicc.provider-rules-catalog' }, model_ids: ['openai/gpt-6-sol'],
      })],
      [AICC_MANAGEMENT_METHODS.PROVIDER_CATALOG, () => client.providerCatalog()],
      [AICC_MANAGEMENT_METHODS.PROTOCOL_ADAPTER_LIST, () => client.listProtocolAdapters()],
      [AICC_MANAGEMENT_METHODS.PROVIDER_PROBE, () => client.probeProvider({ base_url: 'http://127.0.0.1:4000' })],
      [AICC_MANAGEMENT_METHODS.PROVIDER_VALIDATE, () => client.validateProvider({ provider_type: 'openai', provider_profile_id: 'openai', base_url: 'https://example.test', credentials: {} })],
      [AICC_MANAGEMENT_METHODS.PROVIDER_ADD, () => client.addProvider({ provider_instance_name: 'p', provider_type: 'openai', provider_profile_id: 'openai', base_url: 'https://example.test', credentials: {} })],
      [AICC_MANAGEMENT_METHODS.PROVIDER_LIST, () => client.listProviders()],
      [AICC_MANAGEMENT_METHODS.PROVIDER_HEALTH, () => client.providerHealth({ exact_model: 'm@p' })],
      [AICC_MANAGEMENT_METHODS.PROVIDER_UPDATE, () => client.updateProvider({ provider_instance_name: 'p', settings_revision: 1, marked_faulty: true })],
      [AICC_MANAGEMENT_METHODS.PROVIDER_DELETE, () => client.deleteProvider({ provider_instance_name: 'p' })],
      [AICC_MANAGEMENT_METHODS.PROVIDER_REFRESH_MODELS, () => client.refreshProviderModels({ provider_instance_name: 'p' })],
      [AICC_MANAGEMENT_METHODS.MODELS_LIST, () => client.listModels()],
      [AICC_MANAGEMENT_METHODS.METADATA_FEED_STATUS, () => client.metadataFeedStatus()],
      [AICC_MANAGEMENT_METHODS.METADATA_FEED_CHECK_NOW, () => client.checkMetadataFeedNow()],
      [AICC_MANAGEMENT_METHODS.METADATA_ITEMS_LIST, () => client.listMetadataItems()],
    ]
    const draft: PolicyDraft = { subject: 'user_app:bob/writer', body: { limits: [{ period: '5h', unit: 'credit', amount: '10' }] } }
    coreAndManagementCases.push(
      [AICC_POLICY_METHODS.POLICY_LIST, () => client.listPolicies({ scope: 'mine' })],
      [AICC_POLICY_METHODS.POLICY_GET, () => client.getPolicy('pol_1')],
      [AICC_POLICY_METHODS.POLICY_UPSERT, () => client.upsertPolicy({ draft })],
      [AICC_POLICY_METHODS.POLICY_DELETE, () => client.deletePolicy('pol_1', 2)],
      [AICC_POLICY_METHODS.POLICY_EFFECTIVE, () => client.effectivePolicy({ user_id: 'bob', draft })],
      [AICC_POLICY_METHODS.POLICY_STATUS, () => client.policyStatus()],
      [AICC_POLICY_METHODS.PRICE_GET, () => client.getPrices()],
      [AICC_POLICY_METHODS.PRICE_UPDATE, () => client.updatePrices({ expected_revision: 1, upserts: [{ entry_key: 'model:openai:gpt-6', pricing: { input_token: 1 } }] })],
      [AICC_POLICY_METHODS.CREDIT_ACCOUNT_GET, () => client.getCreditAccount()],
      [AICC_POLICY_METHODS.CREDIT_ACCOUNT_LIST, () => client.listCreditAccounts()],
      [AICC_POLICY_METHODS.CREDIT_LEDGER_LIST, () => client.listCreditLedger({ user_id: 'bob' })],
      [AICC_POLICY_METHODS.CREDIT_RECHARGE, () => client.rechargeCredit({ user_id: 'bob', recharge_id: 'r1', amount: '10' })],
      [AICC_POLICY_METHODS.CREDIT_RECHARGE_GET, () => client.getCreditRecharge('r1')],
      [AICC_POLICY_METHODS.CREDIT_ADJUST, () => client.adjustCredit({ user_id: 'bob', adjust_id: 'a1', amount: '-1', note: 'refund' })],
      [AICC_POLICY_METHODS.CREDIT_EXPORT, () => client.exportCredit({ did: 'did:bns:bob', transfer_id: 'switch-1' })],
      [AICC_POLICY_METHODS.CREDIT_IMPORT, () => client.importCredit({ did: 'did:bns:bob', source_zone: 'did:web:us01.example', user_id: 'bob', exported_at_ms: 1, balance: '0', transfer: { transfer_id: 'switch-1', amount: '20', created_at_ms: 1 }, records: [] })],
      [AICC_ROUTING_METHODS.ROUTING_USECASES, () => client.getRoutingUsecases({ view: 'group:rg_1' })],
      [AICC_ROUTING_METHODS.ROUTING_USECASE_SET, () => client.setRoutingUsecase({ target: 'zone', usecase: 'llm.code', model: { value: 'gpt-6@openai', locked: true }, on_unavailable: 'same_model', profile: { value: 'local_first', locked: true }, clear: ['profile'], revision: 3 })],
      [AICC_ROUTING_METHODS.ROUTING_GROUPS_LIST, () => client.listRoutingGroups()],
      [AICC_ROUTING_METHODS.ROUTING_GROUPS_CREATE, () => client.createRoutingGroup({ name: 'writing', usecases: { 'llm.chat': { on_unavailable: 'next_model' } } })],
      [AICC_ROUTING_METHODS.ROUTING_GROUPS_UPDATE, () => client.updateRoutingGroup({ group_id: 'rg_1', version: 1, name: 'drafts' })],
      [AICC_ROUTING_METHODS.ROUTING_GROUPS_DELETE, () => client.deleteRoutingGroup('rg_1', 2)],
      [AICC_ROUTING_METHODS.ROUTING_BINDINGS_LIST, () => client.listRoutingBindings()],
      [AICC_ROUTING_METHODS.ROUTING_BINDINGS_SET, () => client.setRoutingBinding('writer', 'rg_1')],
      [AICC_ROUTING_METHODS.ROUTING_BINDINGS_REMOVE, () => client.removeRoutingBinding('writer')],
      [AICC_API_TOKEN_METHODS.API_TOKEN_CREATE, () => client.apiTokenCreate({ name: 'zone-a', group_id: 'peers', expires_at_ms: 1 })],
      [AICC_API_TOKEN_METHODS.API_TOKEN_LIST, () => client.apiTokenList({ include_revoked: true })],
      [AICC_API_TOKEN_METHODS.API_TOKEN_REVOKE, () => client.apiTokenRevoke('0123456789abcdef')],
    )
    expect(coreAndManagementCases.map(([method]) => method)).toEqual([
      ...Object.values(AICC_CORE_METHODS), ...Object.values(AICC_MANAGEMENT_METHODS), ...Object.values(AICC_POLICY_METHODS),
      ...Object.values(AICC_ROUTING_METHODS), ...Object.values(AICC_API_TOKEN_METHODS),
    ])
    for (const [method, invoke] of coreAndManagementCases) {
      await invoke()
      expect(lastSent(fetcher).method).toBe(method)
      if (Object.values(AICC_CORE_METHODS).slice(0, 3).includes(method as never)) {
        expect(lastSent(fetcher).params.execution_mode).toBe('immediate')
      }
    }
    expect(new Set(Object.values(AICC_METHODS)).size).toBe(Object.values(AICC_METHODS).length)
    await client.setUserRoutingBinding('bob', 'rg_1')
    expect(lastSent(fetcher)).toMatchObject({ method: AICC_ROUTING_METHODS.ROUTING_BINDINGS_SET, params: { user_id: 'bob', group_id: 'rg_1' } })
    await client.removeUserRoutingBinding('bob')
    expect(lastSent(fetcher)).toMatchObject({ method: AICC_ROUTING_METHODS.ROUTING_BINDINGS_REMOVE, params: { user_id: 'bob' } })
    await client.apiTokenRevoke('0123456789abcdef')
    expect(lastSent(fetcher).params).toEqual({ token_id: '0123456789abcdef' })
    await client.providerView()
    expect(lastSent(fetcher)).toMatchObject({ method: AICC_MANAGEMENT_METHODS.MODELS_LIST, params: { view: 'provider' } })
    expect(['0123456789abcdef', '0123456789ABCDEF', '0123456789abcde', 'token:0123456789abcdef'].map(isAiccApiTokenId)).toEqual([true, false, false, false])
  })

  it('exposes quota refusals by their wire code', async () => {
    const fetcher = jest.fn(async () => new Response(JSON.stringify({
      error: 'a usage limit is used up', code: 'quota_exhausted',
      data: { code: 'quota_exhausted', message: 'a usage limit is used up', details: { blocking: [], reset_at_ms: null } },
      sys: [1],
    })))
    const client = new AiccClient(new kRPCClient('/kapi/aicc/', null, 1, { fetcher }))
    const error = await client.chatCompletionsCreate({ exact_model: 'm@p', messages: [] }).catch((e: unknown) => e)
    const refusal = aiccRefusalOf(error)
    expect(refusal?.code).toBe('quota_exhausted')
    expect((refusal?.details as { blocking: unknown[] }).blocking).toEqual([])
    expect(aiccRefusalOf(new Error('quota_exhausted'))).toBeUndefined()
  })

  it('reads every AICC error by its wire code and data, never by its text', async () => {
    // What AICC sends for every error (Rust `AiccError::to_krpc_error`): text, `code` and the whole error as `data`.
    const failing = (data: Record<string, unknown>) => new AiccClient(new kRPCClient('/kapi/aicc/', null, 1, {
      fetcher: jest.fn(async () => new Response(JSON.stringify({
        error: `${data.message} (${data.code})`, code: data.code, data, sys: [1],
      }))),
    }))
    const rejected = (data: Record<string, unknown>) =>
      failing(data).chatCompletionsCreate({ exact_model: 'm@p', messages: [] }).catch((e: unknown) => e)

    const unsupported = await rejected({ code: 'unsupported_operation', message: 'seed is not supported', retriable: false })
    expect(aiccErrorOf(unsupported)).toEqual({ code: 'unsupported_operation', message: 'seed is not supported', retriable: false })
    // Not a user policy refusal.
    expect(aiccRefusalOf(unsupported)).toBeUndefined()

    const conflict = await rejected({ code: 'settings_revision_conflict', message: 'settings revision conflict',
      details: { expected_revision: 12, actual_revision: 13 } })
    const conflictError: AiccError | undefined = aiccErrorOf(conflict)
    expect(conflictError?.code).toBe('settings_revision_conflict')
    expect(conflictError?.details).toEqual({ expected_revision: 12, actual_revision: 13 })

    const retriable = await rejected({ code: 'provider_error', message: 'rate limited', provider_code: 'openai/429', retriable: true })
    expect(aiccErrorOf(retriable)).toMatchObject({ code: 'provider_error', provider_code: 'openai/429', retriable: true })

    // Transport errors and text are not AICC errors.
    expect(aiccErrorOf(Object.assign(new Error('RPC call error: 413'), { code: 'http_error', data: { status: 413 } }))).toBeUndefined()
    expect(aiccErrorOf(new Error('Failed due to reason: {"code":"timeout","message":"slow"}'))).toBeUndefined()
    expect(aiccErrorOf({ code: 'timeout', data: { code: 'provider_error', message: 'x' } })).toBeUndefined()
  })

  it('sends image-to-image tuning options and leaves size spelling to the server', async () => {
    const fetcher = echoingFetcher({ task_id: 't', status: 'succeeded' })
    const client = new AiccClient(new kRPCClient('/kapi/aicc/', null, 1, { fetcher }))
    const ref: ResourceRef = { kind: 'url', url: 'https://example.test/source.png' }
    const options = { negative_prompt: 'watermark', aspect_ratio: '32:18', quality: 'high', seed: 7, strength: 0.4,
      output: { size: '1600*900' } }
    await client.imageToImage({ exact_model: 'm@p', images: [ref], prompt: 'edit', ...options })
    expect(sent(fetcher).params).toMatchObject(options)
    // The SDK does not check sizes; only the server's contract entry does (doc/aicc/aicc_api设计.md).
    await client.imagesGenerate({ exact_model: 'm@p', prompt: 'cat', size: '2k', aspect_ratio: '16:9' })
    expect(lastSent(fetcher).params).toMatchObject({ size: '2k', aspect_ratio: '16:9' })
    // Image-to-image has no top-level size.
    expect(() => client.imageToImage({ exact_model: 'm@p', images: [ref], prompt: 'edit', size: '2K' } as never))
      .toThrow('unknown field')
  })

  it('rejects unknown fields and invalid exact/logical model names before dispatch', async () => {
    const fetcher = jest.fn()
    const client = new AiccClient(new kRPCClient('/kapi/aicc/', null, 1, { fetcher }))
    expect(() => client.chatCompletionsCreate({
      exact_model: 'gpt-5@openai-main',
      messages: [],
      input_json: {},
    } as never)).toThrow('unknown field')
    expect(() => client.imagesGenerate({ exact_model: 'logical-model', prompt: 'cat' })).toThrow('exact_model')
    expect(() => client.routeResolve({ api_type: 'llm', logical_model: 'gpt-5@openai-main' })).toThrow('logical_model')
    expect(() => client.helperLlmChat({ logical_model: 'llm.chat', messages: [], session_overlay: {} } as never)).toThrow('unknown field')
    expect(() => client.embeddingText({
      exact_model: 'embedding@provider', items: [], execution_mode: 'native_task',
    } as never)).toThrow('execution_mode')
    expect(() => client.routeResolve({
      api_type: 'llm', logical_model: 'llm.chat', session_id: 's',
    } as never)).toThrow('unknown field')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('passes every declared routing.preview and usage.query field through unchanged', async () => {
    const fetcher = echoingFetcher({ settings_revision: 1, entries: [] })
    const client = new AiccClient(new kRPCClient('/kapi/aicc/', null, 1, { fetcher }))
    await client.previewRouting({ paths: ['llm.chat'], explain: true })
    expect(lastSent(fetcher).params).toEqual({ paths: ['llm.chat'], explain: true })
    // The server checks who may preview which view; the SDK only forwards it.
    for (const view of ['self', 'zone', 'app:gomoku', 'group:rg_1']) {
      await client.previewRouting({ view, paths: ['llm.chat'], explain: true })
      expect(lastSent(fetcher).params).toEqual({ view, paths: ['llm.chat'], explain: true })
    }
    expect(fetcher).toHaveBeenCalledTimes(5)
    expect(() => client.previewRouting({ view: 'self', app_id: 'gomoku' } as never)).toThrow('unknown field `app_id`')

    const usage: QueryUsageRequest = {
      time_range: { kind: 'last1d' }, group_by: ['provider_model'], group_limit: 50, group_offset: 100, sort_order: 'asc', cursor: 'c1',
      filters: { local_only: true, provider_instance_names: ['openai-main'] },
    }
    await client.queryUsage(usage)
    expect(lastSent(fetcher).params).toEqual(usage)
    expect(() => client.queryUsage({ time_range: { kind: 'last1d' }, group_page: 2 } as never)).toThrow('unknown field `group_page`')
    expect(fetcher).toHaveBeenCalledTimes(6)
  })

  it('round-trips canonical resources, routing, responses, errors, provider, usage, and trace DTOs', () => {
    const resource: ResourceRef = { kind: 'named_object', obj_id: 'chunk:123456' }
    const money: Money = { amount: 1.25, currency: 'USD' }
    const query: QueryUsageRequest = {
      time_range: { kind: 'explicit', start_time_ms: 100, end_time_ms: 200 },
      filters: { user_ids: ['u1'], methods: ['embedding.text'], provider_instance_names: ['openai-main'] },
      group_by: ['user_id', 'method', 'provider_instance_name'],
      output_mode: 'summary_and_events',
    }
    const overlay: AiccRouteOverlay = {
      logical_tree: { llm: { children: { chat: { items: { primary: { target: 'gpt-5@openai-main', weight: 2 } } } } } },
      policy: { profile: { value: 'quality_first', locked: true }, max_estimated_cost: money },
      provider_weights: { 'openai-main': 1 },
    }
    const route: RouteResolveResponse = {
      selected_exact_model: 'gpt-5@openai-main', selected_model_uid: 'uid', provider_instance_name: 'openai-main',
      provider_profile_id: 'openai', protocol_adapter_id: 'openai-responses', model_driver_id: 'openai',
      origin_model_id: 'gpt-5', provider_model_id: 'gpt-5', operation: 'responses.create', inventory_revision: 'r1',
    }
    const inference: InferenceResponse = { task_id: 'task-1', status: 'failed', error: {
      code: 'provider_error', message: 'failed', retriable: true,
    } }
    const error: AiccError = { code: 'settings_revision_conflict', message: 'conflict',
      details: { expected_revision: 1, actual_revision: 2 } }
    const provider: ProviderInstanceView = { provider_instance_name: 'openai-main', provider_type: 'openai',
      provider_profile_id: 'openai', protocol_adapter_id: 'openai-responses', base_url: 'https://example.test', enabled: true,
      auth: { mode: 'api_key', configured: true }, inventory: { state: 'loaded', model_count: 1, filtered_capabilities: [] },
      health: { state: 'healthy' } }
    const assigned: ProviderInstanceView = { ...provider, provider_instance_name: 'sn-aicc-provider', provider_profile_id: 'zone-aicc',
      base_url: 'https://sn.example.test/kapi/aicc', auth: { mode: 'dynamic_login', configured: true },
      upstream: { state: 'ready', base_url: 'https://aicc-2.example.test/kapi/aicc', recharge_url: 'https://sn.example.test/recharge' } }
    const catalogEntry: ProviderCatalogEntry = { provider_profile_id: 'glm', display_name: 'GLM', base_url: 'https://example.test',
      protocol_adapter_id: 'glm-chat', extra_protocol_adapters: ['openai-embeddings', 'glm-video'], state_namespace: 'glm' }
    const trace: AiccRouteTraceEvent = { trace_id: 'trace-1', tenant_id: 'tenant-1', task_id: 'task-1',
      request_model: 'llm.chat', api_type: 'llm', route_trace_json: { attempts: [] }, created_at_ms: 1 }
    for (const value of [resource, money, query, overlay, route, inference, error, provider, assigned, catalogEntry, trace]) {
      expect(JSON.parse(JSON.stringify(value))).toEqual(value)
    }
  })

  it('types every usage dimension of Rust AiUsage', () => {
    // Every field of Rust `buckyos_api::AiUsage`.
    const usage: Required<AiUsage> = {
      input_tokens: 120, output_tokens: 30, total_tokens: 150,
      cache_read_input_tokens: 20, cache_write_input_tokens: 10, cache_write_1h_input_tokens: 4, reasoning_tokens: 8,
      audio_input_tokens: 5, image_input_tokens: 6, video_input_tokens: 7,
      audio_output_tokens: 1, image_output_tokens: 2, video_output_tokens: 3,
      image_units: 1, audio_seconds: 6.95, video_seconds: 5, reference_images: 2, request_units: 1,
      characters: 42, compute_seconds: 3.42, megapixels: 2.07, reported_cost: 0.04,
      cost: { amount: 0.04, currency: 'USD' },
    }
    expect(Object.keys(usage)).toHaveLength(23)
    const inference: InferenceResponse = { task_id: 'task-1', status: 'succeeded', usage }
    expect(JSON.parse(JSON.stringify(inference))).toEqual(inference)
  })

  it('does not expose removed aliases in runtime exports', async () => {
    const module = await import('../src/aicc_client')
    const source = JSON.stringify({ methods: module.AICC_METHODS, prototype: Object.getOwnPropertyNames(module.AiccClient.prototype) })
    for (const removed of ['llm.chat', 'llm.completion', 'image.txt2img', 'callMethod', 'serviceReloadSettings']) {
      expect(source).not.toContain(removed)
    }
  })

  it('registers, lists and deletes personal voices and names them in TTS', async () => {
    const fetcher = echoingFetcher({ voice_ref: 'vref_0123456789abcdef0123456789abcdef', exact_model: 'qwen3-tts@local', created_at_ms: 1 })
    const client = new AiccClient(new kRPCClient('/kapi/aicc/', null, 1, { fetcher }))
    const voiceRef = 'vref_0123456789abcdef0123456789abcdef'
    const audio: ResourceRef = { kind: 'named_object', obj_id: 'cyfile:abc' }
    await client.audioVoiceCreate({ exact_model: 'qwen3-tts@local', reference_audio: audio, reference_text: 'I recorded this at home.', name: 'Me' })
    expect(lastSent(fetcher).method).toBe(AICC_VOICE_METHODS.AUDIO_VOICE_CREATE)
    expect(lastSent(fetcher).params).toEqual({ exact_model: 'qwen3-tts@local', reference_audio: audio, reference_text: 'I recorded this at home.', name: 'Me' })
    await client.audioVoiceList()
    expect(lastSent(fetcher).method).toBe(AICC_VOICE_METHODS.AUDIO_VOICE_LIST)
    await client.audioVoiceDelete(voiceRef)
    expect(lastSent(fetcher).params).toEqual({ voice_ref: voiceRef })
    await client.audioTextToSpeech({ exact_model: 'qwen3-tts@local', text: 'こんにちは', voice: { voice_ref: voiceRef, language: 'ja-JP' } })
    expect(lastSent(fetcher).params.voice).toEqual({ voice_ref: voiceRef, language: 'ja-JP' })

    // Native voice IDs and unissued references are refused before sending.
    const before = fetcher.mock.calls.length
    expect(() => client.audioTextToSpeech({ exact_model: 'm@p', text: 'x', voice: { voice_id: 'alloy' } as never })).toThrow(/voice_id/)
    expect(() => client.audioTextToSpeech({ exact_model: 'm@p', text: 'x', voice: { voice_ref: 'alloy' } })).toThrow(/voice_ref/)
    expect(() => client.audioTextToSpeech({ exact_model: 'm@p', text: 'x', voice: { voice_ref: voiceRef, gender: 'male' } })).toThrow(/gender/)
    expect(() => client.audioVoiceDelete('voice_123')).toThrow(/voice_ref/)
    expect(() => client.audioVoiceCreate({ exact_model: 'm@p', reference_audio: { kind: 'url', url: 'https://x.test/a.wav' }, reference_text: 'x' })).toThrow(/URL/)
    expect(() => client.audioVoiceCreate({ exact_model: 'm@p', reference_audio: audio, reference_text: ' ' })).toThrow(/transcript/)
    expect(fetcher.mock.calls.length).toBe(before)
  })

  it('describes music with ranges, candidates and segments', async () => {
    const segments = [
      { start_seconds: 30, end_seconds: 42, text: '低音弦乐反复，鼓点由疏到密。' },
      { start_seconds: 42, end_seconds: 50, text: '铜管和重鼓齐入，气势展开。' },
    ]
    const fetcher = echoingFetcher({ task_id: 't', status: 'succeeded', captions: [{ text: '弦乐铺底，铜管齐入。', segments }] })
    const client = new AiccClient(new kRPCClient('/kapi/aicc/', null, 1, { fetcher }))
    const audio: ResourceRef = { kind: 'url', url: 'https://example.com/track.wav' }
    const request = {
      exact_model: 'futga-7b@local', audio, time_range: { start_seconds: 30, end_seconds: 50 },
      style: 'short' as const, language: 'zh-CN', n: 2, return_segments: true,
    }
    const result = await client.audioCaption(request)
    expect(lastSent(fetcher).method).toBe(AICC_AI_METHODS.AUDIO_CAPTION)
    expect(lastSent(fetcher).params).toEqual({ ...request, execution_mode: 'immediate' })
    expect(result.captions?.[0].segments).toEqual(segments)

    const before = fetcher.mock.calls.length
    const bad: Array<[Partial<typeof request> & Record<string, unknown>, RegExp]> = [
      [{ time_range: { start_seconds: -1, end_seconds: 5 } }, /negative/],
      [{ time_range: { start_seconds: 5, end_seconds: 5 } }, /empty/],
      [{ n: 0 }, /positive/],
      [{ style: 'verbose' as never }, /style/],
      [{ language: 'Chinese' }, /BCP 47/],
      [{ prompt: 'describe the drums' }, /unknown field `prompt`/],
    ]
    for (const [change, error] of bad) {
      expect(() => client.audioCaption({ exact_model: 'm@p', audio, ...change } as never)).toThrow(error)
    }
    expect(fetcher.mock.calls.length).toBe(before)
  })

  it('keeps required fields in declarations', () => {
    if (false) {
      const client = null as unknown as AiccClient
      // @ts-expect-error exact_model is required
      client.imagesGenerate({ prompt: 'cat' })
      // @ts-expect-error prompt is required
      client.imagesGenerate({ exact_model: 'm@p' })
      // @ts-expect-error voice is required
      client.audioTextToSpeech({ exact_model: 'm@p', text: 'hello' })
      // @ts-expect-error provider base_url is required
      client.addProvider({ provider_instance_name: 'p', provider_type: 'openai', provider_profile_id: 'openai', credentials: {} })
      // @ts-expect-error removed all-in-one request export
      const legacyRequest = null as unknown as import('../src/aicc_client').AiccMethodRequest
      // @ts-expect-error removed payload export
      const legacyPayload = null as unknown as import('../src/aicc_client').AiccPayload
      // @ts-expect-error removed all-in-one client method
      client.callMethod(legacyRequest, legacyPayload)
      // @ts-expect-error removed per-input video method; use videoGenerate with conditions
      client.videoImageToVideo({ exact_model: 'm@p', image: { kind: 'url', url: 'https://example.test/a.png' }, prompt: 'cat' })
      // @ts-expect-error video options live in `output`
      client.videoGenerate({ exact_model: 'm@p', prompt: 'cat', duration_seconds: 5 })
    }
    expect(true).toBe(true)
  })
})

describe('decision.evaluate', () => {
  const request: import('../src/aicc_client').DecisionEvaluateRequest = {
    exact_model: 'jev-1.13.0@typesafe', state: { text: 'payment issue' },
    questions: [
      { id: 'team', type: 'choice', instructions: { task: 'Choose team' }, options: [{ id: 'billing', description: 'Payments' }, { id: 'support', description: null }] },
      { id: 'level', type: 'score', instructions: 'Priority', levels: ['Low', 'High'] },
      { id: 'urgent', type: 'boolean', instructions: 'Urgent?', criteria: { true: ['Explicit urgency'] } },
    ],
  }
  const answers = [
    { id: 'team', type: 'choice', selected: 'billing', probabilities: { billing: 0.9, support: 0.1 }, confidence: 0.7 },
    { id: 'level', type: 'score', score: 0.8, levels: ['Low', 'High'], probabilities: { 0: 0.2, 1: 0.8 } },
    { id: 'urgent', type: 'boolean', probability_true: 0.9 },
  ]

  it('sends a mixed batch and preserves probabilities, confidence and real usage', async () => {
    const fetcher = echoingFetcher({ task_id: 't', status: 'succeeded', answers, usage: { input_tokens: 31, output_tokens: 15 } })
    const client = new AiccClient(new kRPCClient('/kapi/aicc', null, 1, { fetcher }))
    const result = await client.decisionEvaluate(request)
    expect(sent(fetcher).method).toBe('decision.evaluate')
    expect(sent(fetcher).params.questions).toEqual(request.questions)
    expect(result.answers).toEqual(answers)
    expect(result.answers![2].confidence).toBeUndefined()
    expect(result.usage!.output_tokens).toBe(15)
    expect(isAiccAiMethod('decision.evaluate')).toBe(true)
  })

  it('rejects malformed requests before RPC and malformed successful responses', async () => {
    const fetcher = echoingFetcher({ task_id: 't', status: 'succeeded', answers: answers.slice(1) })
    const client = new AiccClient(new kRPCClient('/kapi/aicc', null, 1, { fetcher }))
    await expect(client.decisionEvaluate({ ...request, questions: [] })).rejects.toThrow()
    await expect(client.decisionEvaluate({ ...request, questions: [request.questions[0], request.questions[0]] })).rejects.toThrow()
    await expect(client.decisionEvaluate({ ...request, extra: true } as unknown as typeof request)).rejects.toThrow()
    expect(fetcher).not.toHaveBeenCalled()
    await expect(client.decisionEvaluate(request)).rejects.toThrow('decision answers')
  })

  it('derives routing requirements and rejects bad distributions without normalizing', async () => {
    const { decisionRequirements, validateDecisionAnswers } = await import('../src/aicc_client')
    expect(decisionRequirements(request).decision).toMatchObject({ question_types: ['choice', 'score', 'boolean'], structured_state: true, structured_rules: true, max_options: 2, max_levels: 2, question_count: 3 })
    for (const mutated of [
      [{ ...answers[0], selected: 'outside' }, answers[1], answers[2]],
      [{ ...answers[0], probabilities: { billing: 0.5, support: 0.1 } }, answers[1], answers[2]],
      [answers[0], { ...answers[1], score: 1.5 }, answers[2]],
      [answers[0], answers[1], { ...answers[2], probability_true: Number.NaN }],
    ]) expect(() => validateDecisionAnswers(request, mutated as import('../src/aicc_client').DecisionAnswer[])).toThrow()
  })
})

describe('video.generate protocol', () => {
  it('parses prompt references like the server', () => {
    for (const testCase of videoCases.prompt_cases) {
      if ('error' in testCase) expect(() => parseVideoPrompt(testCase.prompt)).toThrow()
      else expect(parseVideoPrompt(testCase.prompt)).toEqual(testCase.segments)
    }
  })

  it('accepts, rejects and derives requirements like the server', async () => {
    const fetcher = echoingFetcher({ task_id: 't', status: 'running' })
    const client = new AiccClient(new kRPCClient('/kapi/aicc/', null, 1, { fetcher }))
    for (const testCase of videoCases.requests) {
      const request = testCase.request as unknown as VideoGenerateRequest
      if (!testCase.valid) {
        await expect(async () => client.videoGenerate(structuredClone(request))).rejects.toThrow()
        continue
      }
      await client.videoGenerate(structuredClone(request))
      expect(lastSent(fetcher).params).toEqual({ ...request, execution_mode: 'immediate' })
      expect(videoGenerationRequirement(request)).toEqual(testCase.requirement)
      const { exact_model: _exact, ...fields } = request
      const helper = { ...fields, logical_model: 'video.generate' }
      await client.helperVideoGenerate(helper)
      expect(lastSent(fetcher).method).toBe('helper.video_generate')
      expect(videoGenerationRequirement(helper)).toEqual(testCase.requirement)
    }
  })

  it('lets a helper requirement tighten but not contradict the request', () => {
    const request = { prompt: 'a', output: { duration_seconds: 6 }, requirements: { video: { reference_images: 2, keyframes: ['end' as const] } } }
    expect(videoGenerationRequirement(request)).toEqual({ prompt: true, reference_images: 2, keyframes: ['end'], output: { duration_seconds: 6 } })
    expect(() => videoGenerationRequirement({ ...request, requirements: { video: { output: { duration_seconds: 8 } } } })).toThrow()
  })

  it('rejects the removed video methods and their fields', () => {
    expect(Object.values(AICC_METHODS)).not.toContain('video.txt2video')
    expect(Object.values(AICC_METHODS)).not.toContain('video.img2video')
    expect(Object.values(AICC_METHODS)).not.toContain('video.video2video')
    expect(() => validateVideoGeneration({ prompt: 'a', conditions: [{ type: 'keyframe', id: 'a', position: 'middle', resource: { kind: 'url', url: 'https://example.test/a.png' } } as never] })).toThrow()
  })
})
