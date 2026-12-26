/** Keepalive periods without any data after which a stream counts as dead. */
const SILENT_PERIODS = 3

/** Hands every JSON line of `body` to `onFrame` until it ends, `controller` aborts or it falls silent. */
export async function readNdjsonStream<TFrame>(
  body: ReadableStream<Uint8Array>,
  controller: AbortController,
  keepaliveMs: number,
  onFrame: (frame: TFrame) => void,
): Promise<void> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const takeLines = (rest: string): string => {
    const lines = rest.split('\n')
    const last = lines.pop() ?? ''
    for (const line of lines) {
      if (line.trim()) onFrame(JSON.parse(line) as TFrame)
    }
    return last
  }
  // A connection that broke without notice never ends by itself. Periods are counted instead of
  // measured, so a page that was frozen does not give up a working stream when it wakes up.
  let silentPeriods = 0
  const watchdog = setInterval(() => {
    silentPeriods += 1
    if (silentPeriods >= SILENT_PERIODS) {
      controller.abort()
      void reader.cancel().catch(() => undefined)
    }
  }, keepaliveMs)

  try {
    while (!controller.signal.aborted) {
      const { value, done } = await reader.read()
      if (done) break
      silentPeriods = 0
      buffer = takeLines(buffer + decoder.decode(value, { stream: true }))
    }
    takeLines(`${buffer}${decoder.decode()}\n`)
  } finally {
    clearInterval(watchdog)
    await reader.cancel().catch(() => undefined)
  }
}
