import { createInterface } from 'node:readline/promises'
import { stderr, stdin } from 'node:process'
import type { HostLineReader, ToolHost } from './host.ts'

/** The line editor of `--cli`. It holds the terminal for the whole session, so a question asked while it is open goes
 * through it: a second reader on the same input would echo the answer and leave it to be read as the next command. */
export interface SessionLineReader extends HostLineReader {
  readonly closed: boolean
  /** null when the question was canceled (Ctrl+C, or the terminal went away). */
  question(prompt: string, secret: boolean): Promise<string | null>
}

export function createSessionLineReader(
  options: Parameters<ToolHost['createLineReader']>[0],
): SessionLineReader {
  let muted = false
  let closed = false
  let asking: AbortController | undefined
  const output = new Proxy(stderr, {
    get(target, key) {
      if (key === 'write' && muted) return () => true
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  const reader = createInterface({
    input: stdin,
    output,
    terminal: true,
    history: options.history,
    historySize: options.historySize,
    completer: options.completer,
  })
  reader.on('SIGINT', () => {
    asking?.abort()
    options.onSigint()
  })
  reader.on('close', () => {
    closed = true
    asking?.abort()
  })
  // an answer is not a command: it does not enter the history the arrow keys walk
  reader.on('history', (history: string[]) => {
    if (asking) history.shift()
  })
  return {
    get closed() {
      return closed
    },
    [Symbol.asyncIterator]: () => reader[Symbol.asyncIterator](),
    write: (value) => stderr.write(value),
    setPrompt: (value) => reader.setPrompt(value),
    prompt: () => reader.prompt(),
    close: () => reader.close(),
    async question(prompt, secret) {
      asking = new AbortController()
      const answer = reader.question(prompt, { signal: asking.signal })
      muted = secret
      try {
        return await answer
      } catch (error) {
        if (!asking.signal.aborted) throw error
        Object.assign(reader, { line: '', cursor: 0 })
        return null
      } finally {
        asking = undefined
        muted = false
        if (secret) stderr.write('\n')
      }
    },
  }
}
