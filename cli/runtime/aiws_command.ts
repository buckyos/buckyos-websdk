import { aiwsError, dispatchAiws } from '../core/aiws_command.ts'
import { createRegistry } from '../core/app.ts'
import { aiwsDeviceModules } from './aiws_device.ts'
import { aiwsExternalModules } from './aiws_external.ts'

export function createAiwsRegistry() {
  const registry = createRegistry()
  for (const module of [...aiwsDeviceModules(), ...aiwsExternalModules()]) registry.register(module)
  return registry
}

if (import.meta.main) {
  try {
    const input = await new Response(Deno.stdin.readable).json()
    const result = await dispatchAiws(createAiwsRegistry(), input)
    console.log(JSON.stringify({ ok: true, result }))
  } catch (error) {
    console.log(JSON.stringify(aiwsError(error)))
  }
}
