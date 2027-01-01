import { aiwsError, dispatchAiws } from '../core/aiws_command.ts'
import { createRegistry } from '../core/app.ts'

if (import.meta.main) {
  try {
    const input = await new Response(Deno.stdin.readable).json()
    const result = await dispatchAiws(createRegistry(), input)
    console.log(JSON.stringify({ ok: true, result }))
  } catch (error) {
    console.log(JSON.stringify(aiwsError(error)))
  }
}
