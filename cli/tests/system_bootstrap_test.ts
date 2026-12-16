import { fileURLToPath } from 'node:url'
import { writeIdentity } from './identity_fixture.ts'
import { assertEquals } from './test_helpers.ts'

const packageRoot = fileURLToPath(new URL('../..', import.meta.url))
// The launchers allow the bundled binary by its full path. A bare `deno` would also need PATH and, on Windows, PATHEXT.
const deno = Deno.execPath()
const bootstrap = [
  'run',
  '--no-prompt',
  `--allow-read=${packageRoot}`,
  '--allow-env=HOME,BUCKYOS_ROOT',
  `--allow-run=${deno}`,
  fileURLToPath(new URL('../system_bootstrap.ts', import.meta.url)),
]

// A launcher written before a name was added to TOOL_ENVIRONMENT_NAMES (the system's bin/buckyos, an aios image's)
// does not allow it. The bootstrap reads it as unset, instead of every command stopping with Deno NotCapable.
Deno.test('the bootstrap runs under a launcher that allows fewer environment names than the tool reads', async () => {
  const output = await new Deno.Command(deno, {
    args: [...bootstrap, '--version'],
    env: { BUCKYOS_EXTTOOL_DIR: '/nonexistent/tools', BUCKYOS_THIS_DEVICE: '{"name":"ood1"}' },
    stdout: 'piped',
    stderr: 'piped',
  }).output()
  const stderr = new TextDecoder().decode(output.stderr)
  assertEquals(stderr.includes('NotCapable'), false, stderr)
  assertEquals(output.code, 0, stderr)
  assertEquals(new TextDecoder().decode(output.stdout).startsWith('buckyos '), true)
})

Deno.test('the system bootstrap lets --cli and auth whoami reach Verify Hub', async () => {
  const logins: string[] = []
  await using server = Deno.serve(
    { hostname: '127.0.0.1', port: 0, onListen() {} },
    async (request) => {
      if (request.method === 'POST' && new URL(request.url).pathname === '/kapi/verify-hub') {
        logins.push((await request.json()).method)
      }
      // Stop at the login RPC, before the CLI would enter the REPL.
      return new Response(null, { status: 403 })
    },
  )
  const home = await Deno.makeTempDir()
  // Windows opens no socket, loopback included, in a process without SystemRoot.
  const systemRoot = Deno.env.get('SystemRoot')
  try {
    // An ephemeral identity exercises the real login transport without requiring a terminal.
    await writeIdentity(home, 'did:bns:alice', 'alice')
    const endpoint = `http://127.0.0.1:${server.addr.port}`
    for (const command of [['--cli'], ['auth', 'whoami']]) {
      logins.length = 0
      const output = await new Deno.Command(deno, {
        args: [...bootstrap, '--endpoint', endpoint, ...command],
        clearEnv: true,
        env: {
          PATH: Deno.env.get('PATH')!,
          DENO_DIR: Deno.env.get('DENO_DIR') ?? `${home}/deno`,
          HOME: home,
          BUCKYOS_ROOT: home,
          ...(systemRoot ? { SystemRoot: systemRoot } : {}),
        },
        stdin: 'null',
      }).output()
      const decoder = new TextDecoder()
      const stdout = decoder.decode(output.stdout)
      const diagnostic = `${command.join(' ')}: ${decoder.decode(output.stderr)}${stdout}`
      assertEquals(logins, ['login_by_jwt'], diagnostic)
      assertEquals(JSON.parse(stdout).error.code, 'PERMISSION_DENIED', diagnostic)
    }
  } finally {
    await Deno.remove(home, { recursive: true })
  }
})
