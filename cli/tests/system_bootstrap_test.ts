import { fileURLToPath } from 'node:url'
import { assertEquals } from './test_helpers.ts'

const packageRoot = fileURLToPath(new URL('../..', import.meta.url))
const bootstrap = fileURLToPath(new URL('../system_bootstrap.ts', import.meta.url))

// A launcher written before a name was added to TOOL_ENVIRONMENT_NAMES (the system's bin/buckyos, an aios image's)
// does not allow it. The bootstrap reads it as unset, instead of every command stopping with Deno NotCapable.
Deno.test('the bootstrap runs under a launcher that allows fewer environment names than the tool reads', async () => {
  const output = await new Deno.Command('deno', {
    args: ['run', '--no-prompt', `--allow-read=${packageRoot}`, '--allow-env=HOME,BUCKYOS_ROOT', '--allow-run', bootstrap, '--version'],
    env: { BUCKYOS_EXTTOOL_DIR: '/nonexistent/tools', BUCKYOS_THIS_DEVICE: '{"name":"ood1"}' },
    stdout: 'piped',
    stderr: 'piped',
  }).output()
  const stderr = new TextDecoder().decode(output.stderr)
  assertEquals(stderr.includes('NotCapable'), false, stderr)
  assertEquals(output.code, 0, stderr)
  assertEquals(new TextDecoder().decode(output.stdout).startsWith('buckyos '), true)
})
