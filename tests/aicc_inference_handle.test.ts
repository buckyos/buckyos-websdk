import { AICC_AI_METHODS, AICC_CONTRACT_VERSION, AiccClient, aiccTextMessage, type InferenceLookupResponse } from '../src/aicc_client'
import { kRPCClient } from '../src/krpc_client'

const missing: InferenceLookupResponse = { state: 'not_found', usage_status: 'unknown', upstream_cancel: 'unknown' }
const running: InferenceLookupResponse = { ...missing, state: 'running', task_id: 't1', upstream_cancel: 'unsupported' }
const cancelled: InferenceLookupResponse = { ...running, state: 'cancelled', upstream_cancel: 'unknown' }
const completed: InferenceLookupResponse = {
  state: 'succeeded', task_id: 't1', usage_status: 'reported', usage: { total_tokens: 39 }, upstream_cancel: 'ended',
}
const chat = { logical_model: 'llm.chat', messages: [aiccTextMessage('user', 'private prompt')] }

type Reply = { result: unknown } | { error: string; code: string; data: { code: string; message: string } }
function failure(code: string): Reply {
  return { error: code, code, data: { code, message: code } }
}

/** Keep the original HTTP call pending while the same kRPC client looks up and cancels the task. */
function slowModel(statuses: InferenceLookupResponse[], cancel: Reply = { result: { task_id: 't1', accepted: true } }) {
  const sent: Array<{ method: string; params: Record<string, unknown> }> = []
  let finish!: (reply: Reply) => void
  const result = new Promise<Reply>(resolve => { finish = resolve })
  const client = new AiccClient(new kRPCClient('/kapi/aicc/', null, 1, {
    fetcher: async (_, init) => {
      const { method, params, sys } = JSON.parse(init!.body as string)
      sent.push({ method, params })
      let reply: Reply
      if (method === 'inference.lookup') {
        if (!statuses.length) throw new Error('unexpected extra lookup')
        reply = { result: statuses.shift() }
      } else if (method === 'cancel') {
        reply = cancel
      } else {
        reply = await result
      }
      return new Response(JSON.stringify({ ...reply, sys: [sys[0]] }))
    },
  }))
  return { client, sent, finish }
}

describe('AICC inference handles', () => {
  afterEach(() => { jest.useRealTimers() })

  it('looks up each supported method without sending an inference body or execution mode', async () => {
    expect(AICC_CONTRACT_VERSION).toBe(2)
    const methods = [...Object.values(AICC_AI_METHODS), 'helper.llm_chat', 'helper.text_to_image', 'helper.video_generate'] as const
    const { client, sent } = slowModel(methods.map(() => missing))
    for (const method of methods) {
      const params = { method, idempotency_key: 'k' }
      expect(await client.lookupInference(params)).toEqual(missing)
      expect(sent[sent.length - 1]).toEqual({ method: 'inference.lookup', params })
    }
    expect(() => client.lookupInference({ method: 'cancel', idempotency_key: 'k' } as never)).toThrow('inference method')
    expect(() => client.lookupInference({ method: 'helper.llm_chat', idempotency_key: 'k', messages: [] } as never)).toThrow('unknown field')
    expect(() => client.lookupInference({ method: 'helper.llm_chat', idempotency_key: ' ' })).toThrow('idempotency_key')
    expect(() => client.helperLlmChatWithHandle({ ...chat, idempotency_key: '手'.repeat(86) })).toThrow('idempotency_key')
    expect(sent).toHaveLength(methods.length)
  })

  it('requires an explicit key before submission when Web Crypto is unavailable', async () => {
    const { client, sent, finish } = slowModel([])
    const cryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: undefined })
    try {
      expect(() => client.helperLlmChatWithHandle(chat)).toThrow('Provide a unique idempotency_key')
      const handle = client.helperLlmChatWithHandle({ ...chat, idempotency_key: 'game-3-move-7' })
      finish({ result: { task_id: 't1', status: 'succeeded' } })
      expect((await handle.result).status).toBe('succeeded')
      expect(sent).toHaveLength(1)
      expect(sent[0].params.idempotency_key).toBe('game-3-move-7')
    } finally {
      if (cryptoDescriptor) Object.defineProperty(globalThis, 'crypto', cryptoDescriptor)
      else Reflect.deleteProperty(globalThis, 'crypto')
    }
  })

  it('keeps local timeout, AICC acceptance, upstream support and unknown usage separate', async () => {
    const { client, sent, finish } = slowModel([running, missing, running, cancelled])
    const handle = client.helperLlmChatWithHandle(chat)
    const key = handle.idempotencyKey
    expect(key).toBeTruthy()
    expect(chat).not.toHaveProperty('idempotency_key')
    expect(await Promise.race([handle.result, Promise.resolve('timeout')])).toBe('timeout')
    expect(sent).toEqual([{ method: 'helper.llm_chat', params: { ...chat, idempotency_key: key, execution_mode: 'immediate' } }])
    expect(await handle.getStatus()).toEqual(running)
    const attempt = handle.cancel()
    expect(handle.cancel()).toBe(attempt)
    expect(await attempt).toEqual({ accepted: true, outcome: 'accepted', status: running })
    expect(await handle.getStatus()).toEqual(cancelled)
    const lookup = { method: 'inference.lookup', params: { method: 'helper.llm_chat', idempotency_key: key } }
    expect(sent.slice(1)).toEqual([lookup, lookup, lookup, { method: 'cancel', params: { task_id: 't1' } }, lookup])
    finish(failure('cancelled'))
    // An application can ignore this rejection or still await the original promise later.
    await new Promise(resolve => setImmediate(resolve))
    await expect(handle.result).rejects.toMatchObject({ code: 'cancelled' })
  })

  it('bounds admission retries and allows another cancellation without ever resubmitting the prompt', async () => {
    jest.useFakeTimers()
    const { client, sent, finish } = slowModel([missing, missing, missing, missing, running, cancelled])
    const handle = client.chatCompletionsCreateWithHandle({ exact_model: 'm@p', messages: [], idempotency_key: 'turn-3' })
    expect(handle.idempotencyKey).toBe('turn-3')
    const attempt = handle.cancel()
    await jest.advanceTimersByTimeAsync(1000)
    expect(await attempt).toEqual({ accepted: false, outcome: 'not_found', status: missing })
    expect(sent.slice(1)).toEqual(Array(4).fill({
      method: 'inference.lookup', params: { method: 'chat.completions.create', idempotency_key: 'turn-3' },
    }))
    expect((await handle.cancel()).accepted).toBe(true)
    expect(await handle.cancel()).toEqual({ accepted: false, outcome: 'already_ended', status: cancelled })
    const reply = { task_id: 't1', status: 'failed', error: { code: 'cancelled', message: 'execution cancelled' } }
    finish({ result: reply })
    await expect(handle.result).resolves.toEqual(reply)
    expect(sent.filter(r => r.method === 'chat.completions.create')).toHaveLength(1)
    expect(sent.filter(r => r.method === 'cancel')).toHaveLength(1)
  })

  it('reports the winning completion and usage when cancel is declined during the race', async () => {
    const { client, sent, finish } = slowModel([running, completed, completed], { result: { accepted: false, task_id: 't1' } })
    const handle = client.helperLlmChatWithHandle({ ...chat, idempotency_key: 'game-2' })
    expect(await handle.cancel()).toEqual({ accepted: false, outcome: 'already_ended', status: completed })
    expect((await handle.cancel()).outcome).toBe('already_ended')
    expect(sent.filter(r => r.method === 'cancel')).toHaveLength(1)
    const reply = { task_id: 't1', status: 'succeeded', usage: completed.usage }
    finish({ result: reply })
    expect(await handle.result).toEqual(reply)
  })

  it('keeps the original promise on servers without lookup support and never retries inference', async () => {
    const methods: string[] = []
    const client = new AiccClient(new kRPCClient('/kapi/aicc/', null, 1, {
      fetcher: async (_, init) => {
        const { method } = JSON.parse(init!.body as string)
        methods.push(method)
        return new Response(JSON.stringify(method === 'inference.lookup'
          ? failure('invalid_method')
          : { result: { task_id: 't1', status: 'succeeded' } }))
      },
    }))
    const handle = client.helperLlmChatWithHandle(chat)
    await expect(handle.cancel()).rejects.toMatchObject({ code: 'invalid_method' })
    expect((await handle.result).task_id).toBe('t1')
    expect(methods).toEqual(['helper.llm_chat', 'inference.lookup'])
  })

  it('distinguishes an unsupported cancellation from a denied one and retains the original result', async () => {
    const unsupported = slowModel([running], failure('unsupported_operation'))
    const denied = slowModel([running], failure('policy_denied'))
    const a = unsupported.client.helperLlmChatWithHandle(chat)
    const b = denied.client.helperLlmChatWithHandle(chat)
    expect(a.idempotencyKey).not.toBe(b.idempotencyKey)
    expect(await a.cancel()).toEqual({ accepted: false, outcome: 'unsupported', status: running })
    await expect(b.cancel()).rejects.toMatchObject({ code: 'policy_denied' })
    for (const model of [unsupported, denied]) model.finish({ result: { task_id: 't1', status: 'succeeded' } })
    expect((await a.result).status).toBe('succeeded')
    expect((await b.result).status).toBe('succeeded')
  })
})
