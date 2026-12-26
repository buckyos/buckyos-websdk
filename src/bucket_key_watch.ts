import { readNdjsonStream } from './ndjson_stream'

const KEEPALIVE_MS = 15_000
const DEFAULT_POLL_INTERVAL_MS = 60_000
const FIRST_RETRY_MS = 1_000

export interface WatchKeysOptions {
  /** How often every key is checked whatever the reminders say (they may be lost). */
  pollIntervalMs?: number
}

export interface BucketKeyWatch {
  close(): void
}

type KeyFrame =
  | { type: 'ack' }
  | { type: 'keepalive' }
  | { type: 'key_changed'; bucket_id: string; key: string; change: 'written' | 'removed' }
  | { type: 'end'; reason: 'session_expired' | 'session_ended' | 'access_denied' }

/**
 * How a try to follow the keys ended. `retry`: the network or the service failed, again after a
 * pause. `renew`: the token ran out, again at once with a new one. `poll`: reconnecting does not
 * help until something changes (no login, no access, an older Zone), again at the next poll.
 */
type Outcome = 'retry' | 'renew' | 'poll'

export interface KeyStreamSource {
  supported(): Promise<boolean>
  open(keepaliveMs: number, signal: AbortSignal): Promise<Response>
}

export class KeyWatcher implements BucketKeyWatch {
  private readonly pending = new Set<string>()
  private readonly pollIntervalMs: number
  private readonly pollTimer: ReturnType<typeof setInterval>
  private controller = new AbortController()
  private wake: (() => void) | null = null
  private checking = false
  private closed = false

  constructor(
    private readonly keys: string[],
    private readonly source: KeyStreamSource,
    private readonly onCheck: (keys: string[]) => void | Promise<void>,
    options: WatchKeysOptions,
  ) {
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
    this.pollTimer = setInterval(() => this.check(this.keys), this.pollIntervalMs)
    void this.run()
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    clearInterval(this.pollTimer)
    this.pending.clear()
    this.controller.abort()
    this.wake?.()
  }

  /** One check at a time; what changes meanwhile makes one more. */
  private check(keys: Iterable<string>): void {
    if (this.closed) return
    for (const key of keys) this.pending.add(key)
    if (this.checking) return
    this.checking = true
    void (async () => {
      while (this.pending.size > 0 && !this.closed) {
        const batch = [...this.pending]
        this.pending.clear()
        try {
          await this.onCheck(batch)
        } catch (error) {
          console.warn('bucket key check failed, the next poll tries again:', error)
        }
      }
      this.checking = false
    })()
  }

  private async run(): Promise<void> {
    let retryMs = FIRST_RETRY_MS
    let followed = false
    while (!this.closed) {
      const outcome = await this.follow(() => {
        retryMs = FIRST_RETRY_MS
        followed = true
        // Whatever changed while nobody listened.
        this.check(this.keys)
      }).catch((): Outcome => 'retry')
      if (this.closed) return
      if (!followed) {
        followed = true
        this.check(this.keys)
      }
      if (outcome === 'renew') continue
      await this.pause(outcome === 'poll' ? this.pollIntervalMs : retryMs)
      if (outcome === 'retry') retryMs = Math.min(retryMs * 2, this.pollIntervalMs)
    }
  }

  private async follow(onAck: () => void): Promise<Outcome> {
    // An older Zone would take the request for something else and answer with a whole bucket.
    if (!(await this.source.supported())) return 'poll'
    if (this.closed) return 'poll'
    this.controller = new AbortController()
    const response = await this.source.open(KEEPALIVE_MS, this.controller.signal)
    if (!response.ok || !response.body) {
      void response.body?.cancel().catch(() => undefined)
      return response.status >= 500 ? 'retry' : 'poll'
    }
    let outcome: Outcome = 'retry'
    await readNdjsonStream<KeyFrame>(response.body, this.controller, KEEPALIVE_MS, frame => {
      if (frame.type === 'ack') onAck()
      else if (frame.type === 'key_changed') this.check([frame.key])
      else if (frame.type === 'end') outcome = frame.reason === 'session_expired' ? 'renew' : 'poll'
    })
    return outcome
  }

  private pause(ms: number): Promise<void> {
    return new Promise(resolve => {
      const timer = setTimeout(done, ms)
      const self = this
      function done() {
        clearTimeout(timer)
        self.wake = null
        resolve()
      }
      this.wake = done
    })
  }
}
