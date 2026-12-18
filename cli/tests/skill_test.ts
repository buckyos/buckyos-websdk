import './setup.ts'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ndn } from 'buckyos/node'
import { BuckyOSToolApplication, type ToolStdio } from '../core/app.ts'
import { ConfigStore } from '../core/config.ts'
import { type CommandContext, createMockCommandContext } from '../core/context.ts'
import { CommandRegistry } from '../core/registry.ts'
import type { RpcCallOptions, ServiceClientRegistry } from '../core/runtime.ts'
import { validateAppDocShape } from '../modules/pikg_protocol.ts'
import { createSkillModule, type SkillModuleDependencies, skillStatusRows, trustedByText } from '../modules/skill.ts'
import { getHost, HostError, installHost, resetHostForTest } from '../runtime/host.ts'
import { commandsInManual, lintSkillPackage, skillContentDigest, type SkillPackageFile } from '../modules/skill_lint.ts'
import { assert, assertEquals, assertRejects, testConfig } from './test_helpers.ts'

interface RecordedCall {
  service: string
  method: string
  params: Record<string, unknown>
}

class CaptureStdio implements ToolStdio {
  stdoutText = ''
  stdout(value: string): Promise<void> {
    this.stdoutText += value
    return Promise.resolve()
  }
  stderr(): Promise<void> {
    return Promise.resolve()
  }
  readStdin(): Promise<string> {
    return Promise.resolve('')
  }
  takeEnvelope() {
    const value = JSON.parse(this.stdoutText)
    this.stdoutText = ''
    return value
  }
}

async function buildPikg(
  root: string,
  name: string,
  kind: string,
  populate: (source: string) => Promise<void>,
): Promise<{ path: string; info: Record<string, unknown> }> {
  const project = join(root, name)
  const source = join(project, 'src')
  await Deno.mkdir(source, { recursive: true })
  await populate(source)
  const io = new CaptureStdio()
  const app = new BuckyOSToolApplication({
    cwd: project,
    homeDir: join(root, 'home'),
    environment: { HOME: join(root, 'home') },
    stdio: io,
    pikg: { now: () => 1_800_000_000 },
  })
  const init = [
    '--non-interactive',
    'pikg',
    'init',
    '.',
    '--owner',
    'did:bns:root',
    '--kind',
    kind,
    '--source',
    './src',
  ]
  assertEquals(await app.run(init), 0, io.stdoutText)
  io.takeEnvelope()
  assertEquals(await app.run(['pikg', 'build']), 0, io.stdoutText)
  io.takeEnvelope()
  assertEquals(await app.run(['pikg', 'pack']), 0, io.stdoutText)
  const path = io.takeEnvelope().data.pikg_path
  assertEquals(await app.run(['pikg', 'info', path]), 0, io.stdoutText)
  return { path, info: io.takeEnvelope().data }
}

function clientsFor(
  calls: RecordedCall[],
  response: (method: string, params: Record<string, unknown>) => unknown,
): ServiceClientRegistry {
  return {
    call: <T>(
      service: string,
      method: string,
      params: Record<string, unknown>,
      _options: RpcCallOptions,
    ) => {
      calls.push({ service, method, params })
      return Promise.resolve(response(method, params) as T)
    },
  }
}

interface RunOptions {
  confirmed?: boolean
  /** An interactive terminal that answers the prompt with this. */
  answer?: string
  dependencies?: SkillModuleDependencies
  stderr?: string[]
  configure?: (context: CommandContext) => void
}

async function run(
  verb: string,
  input: Record<string, unknown>,
  clients: ServiceClientRegistry,
  options: RunOptions | boolean = {},
): Promise<Record<string, unknown>> {
  const { confirmed = false, answer, dependencies, stderr, configure } = typeof options === 'boolean' ? { confirmed: options } as RunOptions : options
  const registry = new CommandRegistry()
  registry.register(createSkillModule(dependencies))
  const command = registry.get('skill', verb)
  const interactive = answer !== undefined
  const context = createMockCommandContext({
    command,
    config: testConfig({ nonInteractive: !interactive, yes: confirmed }),
    configStore: new ConfigStore(join(tmpdir(), 'buckyos-tool-skill-test')),
    clients,
    traceId: 'skill-test',
  })
  context.confirmed = confirmed
  context.deadline = Date.now() + 10_000
  if (interactive) {
    context.io.inputIsTerminal = true
    context.io.prompt = () => Promise.resolve(answer)
    context.io.stderr = (value) => {
      stderr?.push(value)
      return Promise.resolve()
    }
  }
  configure?.(context)
  return await command.handler(context, input) as Record<string, unknown>
}

const AGENT = 'jarvis.test.zone'
const HELLO_MANUAL = '---\nname: hello\ndescription: say hello\nrequires: nothing\n---\nRun `hello`.\n'

async function writeHello(src: string): Promise<void> {
  await Deno.mkdir(join(src, 'cmd_skills', 'hello', 'references'), { recursive: true })
  await Deno.mkdir(join(src, 'plan_skills', 'plan_hello'), { recursive: true })
  await Deno.writeTextFile(join(src, 'cmd_skills', 'hello', 'SKILL.md'), HELLO_MANUAL)
  await Deno.writeTextFile(join(src, 'cmd_skills', 'hello', 'references', 'more.md'), 'More.\n')
  await Deno.writeTextFile(
    join(src, 'plan_skills', 'plan_hello', 'SKILL.md'),
    '---\nname: plan_hello\ndescription: how to split a greeting\n---\nGreet first, then check.\n',
  )
  await Deno.writeTextFile(join(src, 'README.md'), 'not a skill file')
}

const HELLO_FILES = [
  'cmd_skills/hello/SKILL.md',
  'cmd_skills/hello/references/more.md',
  'plan_skills/plan_hello/SKILL.md',
]

function planOf(params: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const pkg = (params.package ?? (params.pikg ? { package: 'hello-skills', version: '0.1.0' } : { package: `imported-${params.draft}`, version: '' })) as Record<string, unknown>
  return {
    package: pkg.package,
    version: pkg.version,
    digest: 'sha256:00',
    plan_digest: 'sha256:plan',
    skills: [{ kind: 'work', name: 'hello', description: 'say hello', origin: 'installed', size: 12, enabled: true }],
    risk: { level: 'low', findings: [] },
    command_sources: [{ name: 'hello', commands: [] }],
    ...extra,
  }
}

function installClients(calls: RecordedCall[], planExtra: Record<string, unknown> = {}): ServiceClientRegistry {
  return clientsFor(calls, (method, params) => {
    if (method === 'skills.install_plan') return planOf(params, planExtra)
    assertEquals(method, 'skills.install')
    const plan = planOf(params, planExtra)
    return { package: plan.package, version: plan.version, digest: 'sha256:00', skills: plan.skills, plan }
  })
}

const STAGED = 'file:staged-hello-skills'

function stagedBy(staged: string[]): SkillModuleDependencies['stage'] {
  return async (_ctx, path) => {
    staged.push(path)
    const bytes = await Deno.readFile(path)
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('')
    return { content_obj_id: STAGED, pikg_digest: digest }
  }
}

Deno.test('skill install checks a PIKG, stages it and hands the Agent a reference, planned first and installed with the plan digest', async () => {
  const root = await Deno.makeTempDir()
  try {
    const { path, info } = await buildPikg(root, 'hello-skills', 'agent-skills', writeHello)
    const app = info.app as Record<string, unknown>
    assertEquals(app.app_type, 'agent_skills')
    assertEquals(app.name, 'hello-skills')
    assertEquals((info.subpackages as Record<string, unknown>[]).map((item) => item.key), [
      'agent_skills',
    ])

    const calls: RecordedCall[] = []
    const staged: string[] = []
    const clients = installClients(calls)
    const result = await run('install', { source: path, agent_id: AGENT }, clients, { confirmed: true, dependencies: { stage: stagedBy(staged) } })
    assertEquals(staged, [path])
    assertEquals(calls.map((call) => call.method), ['skills.install_plan', 'skills.install'])
    assertEquals(calls[0].service, AGENT)
    assertEquals(Object.keys(calls[0].params).sort(), ['pikg', 'source'], 'planning takes no digest, no replace and no runtime')
    const reference = { content_obj_id: STAGED, pikg_digest: String(info.pikg_digest).replace(/^sha256:/, '') }
    assertEquals(calls[0].params.pikg, reference, 'the Agent reads the package itself: no files are sent')
    assertEquals(calls[0].params.source, { kind: 'cli' })
    const params = calls[1].params
    assertEquals(params.replace, false)
    assertEquals(params.plan_digest, 'sha256:plan')
    assertEquals(Object.keys(params).sort(), ['pikg', 'plan_digest', 'replace', 'source'])
    assertEquals(params.pikg, reference, 'what was planned is what is installed')
    assertEquals(result.pikg_digest, info.pikg_digest)
    assertEquals(result.content_obj_id, STAGED)
    assertEquals((result.plan as Record<string, unknown>).plan_digest, 'sha256:plan')
    assertEquals(result.source, { kind: 'pikg', path })

    // The same package from a URL: downloaded, checked and staged like the local file.
    calls.length = 0
    const bytes = await Deno.readFile(path)
    const fromUrl = await run(
      'install',
      { source: 'https://example.com/pkgs/hello-skills-0.1.0.pikg?token=x', agent_id: AGENT },
      clients,
      { confirmed: true, dependencies: { download: () => Promise.resolve(bytes), stage: stagedBy(staged) } },
    )
    assertEquals(calls.map((call) => call.method), ['skills.install_plan', 'skills.install'])
    assertEquals(fromUrl.source, { kind: 'url', url: 'https://example.com/pkgs/hello-skills-0.1.0.pikg' })
    assertEquals(calls[0].params.source, { kind: 'link', note: 'https://example.com/pkgs/hello-skills-0.1.0.pikg' }, 'a URL is a link: part of the risk level')
    assertEquals(fromUrl.pikg_digest, info.pikg_digest)
    assertEquals('runtime_id' in calls[0].params, false)

    // A blocker of the plan (a version the rule refuses) stops before anything is installed.
    calls.length = 0
    const blocked = installClients(calls, { blockers: [{ code: 'downgrade', level: 'error', where: 'hello-skills.root.bns.did', note: 'version 0.1.0 is lower than the installed 0.2.0' }] })
    let refused: unknown
    try {
      await run('install', { source: path, agent_id: AGENT }, blocked, { confirmed: true, dependencies: { stage: stagedBy(staged) } })
    } catch (error) {
      refused = error
    }
    assertEquals((refused as { code: string }).code, 'SKILL_PACKAGE_REFUSED')
    assertEquals(calls.map((call) => call.method), ['skills.install_plan'])

    // Staging that returns another file is refused.
    calls.length = 0
    await assertRejects(
      () => run('install', { source: path, agent_id: AGENT }, clients, { confirmed: true, dependencies: { stage: () => Promise.resolve({ content_obj_id: STAGED, pikg_digest: '00' }) } }),
      'PIKG_DIGEST_MISMATCH',
    )
    assertEquals(calls.length, 0)

    const web = await buildPikg(root, 'web-demo', 'static-web', async (src) => {
      await Deno.writeTextFile(join(src, 'index.html'), 'hi')
    })
    await assertRejects(() => run('install', { source: web.path, agent_id: AGENT }, clients, true), 'NOT_A_SKILL_PACKAGE')
    await assertRejects(() => run('install', { source: path, agent_id: '../control-panel' }, clients, true), 'INVALID_AGENT_ID')
    await assertRejects(() => run('install', { source: 'did:bns:hello-skills', agent_id: AGENT }, clients, true), 'SKILL_SOURCE_UNSUPPORTED')
    await assertRejects(() => run('install', { source: 'hello-skills', from: 'did', agent_id: AGENT }, clients, true), 'SKILL_SOURCE_UNSUPPORTED')
    await assertRejects(() => run('install', { agent_id: AGENT }, clients, true), 'MISSING_ARGUMENT')
    await assertRejects(() => run('install', { source: path, draft: 'x', agent_id: AGENT }, clients, true), 'ARGUMENT_CONFLICT')
    assertEquals(calls.length, 0, 'a rejected source reaches nothing')
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

const STAGING_HANDLE = 'skill-stage-test'
const LOCAL_STAGED = `${ndn.OBJ_TYPE_FILE}:local-staged-hello-skills`

interface StagedInstall {
  calls: RecordedCall[]
  result?: Record<string, unknown>
  error?: unknown
}

/**
 * Runs `skill install <pikg>` through the real staging: the fast path of a Control Panel on this machine
 * (`local_file_id`) or the upload over NDM (chunks, a FileObject, `source_obj_id`). `fields` is what
 * `apps.staging.finalize` adds to the staging it returns; `fails` names an Agent method that fails.
 */
async function installStaged(
  path: string,
  route: 'local' | 'remote',
  fields: (params: Record<string, unknown>) => Record<string, unknown>,
  options: { confirmed?: boolean; fails?: string } = {},
): Promise<StagedInstall> {
  const root = await Deno.makeTempDir()
  const host = getHost()
  const policy = host.policy
  const fetcher = globalThis.fetch
  const objects: string[] = []
  try {
    if (route === 'local') {
      Object.defineProperty(host, 'policy', { value: { ...policy, buckyosRoot: root }, configurable: true })
    }
    globalThis.fetch = (request, init) => {
      const url = String(request)
      assert(route === 'remote', `the local path uploads nothing: ${url}`)
      if (url.includes('/write/chunk/')) return Promise.resolve(new Response(null, { status: 204 }))
      assert(url.endsWith('/rpc/put_object'), url)
      objects.push(JSON.parse(init!.body as string).obj_id)
      return Promise.resolve(new Response(null, { status: 204 }))
    }
    const calls: RecordedCall[] = []
    const clients = clientsFor(calls, (method, params) => {
      if (method === 'apps.staging.finalize') {
        if (route === 'local') {
          assert(typeof params.local_file_id === 'string' && params.source_obj_id === undefined)
        } else {
          assertEquals(params.source_obj_id, objects.at(-1), 'the FileObject uploaded last is the one finalized')
        }
        return {
          schema_version: 4,
          handle: STAGING_HANDLE,
          pikg_digest: params.pikg_digest,
          size: params.size,
          purpose: params.purpose,
          ...fields(params),
        }
      }
      if (method === 'apps.staging.release') return { released: true }
      if (method === options.fails) throw new Error(`${method}: the Agent is unavailable`)
      const plan = planOf(params)
      if (method === 'skills.install_plan') return plan
      assertEquals(method, 'skills.install')
      return { package: plan.package, version: plan.version, digest: 'sha256:00', skills: plan.skills, plan }
    })
    const configure = (context: CommandContext) => {
      context.connection.endpoint = route === 'local' ? 'http://127.0.0.1:3180' : 'https://remote.invalid'
      const session = { token: 'test-token', principal: context.principal, claims: {}, renewable: false }
      context.session = {
        config: context.config,
        connect: () => Promise.resolve(session),
        ensureValid: () => Promise.resolve(session),
        reconnect: () => Promise.resolve(session),
        current: () => session,
        status: () => ({}),
      }
    }
    try {
      const result = await run('install', { source: path, agent_id: AGENT }, clients, { confirmed: options.confirmed ?? true, configure })
      return { calls, result }
    } catch (error) {
      return { calls, error }
    }
  } finally {
    globalThis.fetch = fetcher
    Object.defineProperty(host, 'policy', { value: policy, configurable: true })
    await Deno.remove(root, { recursive: true })
  }
}

function methodsOf(calls: RecordedCall[]): string[] {
  return calls.map((call) => call.method)
}

Deno.test('skill install hands the Agent the content_obj_id staging returns, on both staging paths, and releases the staging', async () => {
  const root = await Deno.makeTempDir()
  try {
    const { path, info } = await buildPikg(root, 'hello-skills', 'agent-skills', writeHello)
    const digest = String(info.pikg_digest).replace(/^sha256:/, '')
    // The Control Panel names the FileObject it keeps: the uploaded one, or one it made of the local file.
    const named = (params: Record<string, unknown>) => ({ content_obj_id: params.source_obj_id ?? LOCAL_STAGED })
    for (const route of ['local', 'remote'] as const) {
      const installed = await installStaged(path, route, named)
      assertEquals(installed.error, undefined, `${route}: ${installed.error}`)
      const [finalize, plan, install, release] = installed.calls
      assertEquals(methodsOf(installed.calls), ['apps.staging.finalize', 'skills.install_plan', 'skills.install', 'apps.staging.release'], route)
      const staged = route === 'local' ? LOCAL_STAGED : finalize.params.source_obj_id
      assert(typeof staged === 'string' && staged.startsWith(`${ndn.OBJ_TYPE_FILE}:`), `${route}: ${staged}`)
      const reference = { content_obj_id: staged, pikg_digest: digest }
      assertEquals(plan.params.pikg, reference, `${route}: the Agent plans with what staging named`)
      assertEquals(install.params.pikg, reference, `${route}: and installs the same`)
      assertEquals(install.params.plan_digest, 'sha256:plan')
      assertEquals(release.service, 'control-panel')
      assertEquals(release.params, { staging_handle: STAGING_HANDLE }, `${route}: released once the Agent has read it`)
      assertEquals(installed.result!.content_obj_id, staged)
      assertEquals(installed.result!.pikg_digest, info.pikg_digest)

      // A failing Agent, or a plan nobody confirmed, still gives the staging back.
      for (const fails of ['skills.install_plan', 'skills.install']) {
        const failed = await installStaged(path, route, named, { fails })
        assert(failed.error instanceof Error && failed.error.message.includes(fails), `${route}/${fails}: ${failed.error}`)
        assertEquals(methodsOf(failed.calls).at(-1), 'apps.staging.release', `${route}/${fails}`)
      }
      const unconfirmed = await installStaged(path, route, named, { confirmed: false })
      assertEquals((unconfirmed.error as { code?: string }).code, 'CONFIRMATION_REQUIRED', route)
      assertEquals(methodsOf(unconfirmed.calls), ['apps.staging.finalize', 'skills.install_plan', 'apps.staging.release'], route)
    }
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('skill install refuses a staging without a usable content_obj_id before the Agent sees anything', async () => {
  const root = await Deno.makeTempDir()
  try {
    const { path } = await buildPikg(root, 'hello-skills', 'agent-skills', writeHello)
    for (const fields of [{}, { content_obj_id: null }]) {
      const missing = await installStaged(path, 'local', () => fields)
      const error = missing.error as { code?: string; message?: string }
      assertEquals(error.code, 'INVALID_SERVICE_RESPONSE', JSON.stringify(fields))
      assert(error.message!.includes('returned no content_obj_id'), error.message)
      assertEquals(methodsOf(missing.calls), ['apps.staging.finalize', 'apps.staging.release'], 'an unusable staging is given back')
    }
    for (const content_obj_id of ['', '  ', 42, { obj_id: LOCAL_STAGED }]) {
      const malformed = await installStaged(path, 'local', () => ({ content_obj_id }))
      const error = malformed.error as { code?: string; message?: string }
      assertEquals(error.code, 'INVALID_SERVICE_RESPONSE', JSON.stringify(content_obj_id))
      assert(error.message!.includes('content_obj_id must be a non-empty string'), error.message)
      assertEquals(methodsOf(malformed.calls), ['apps.staging.finalize'], 'a malformed staging reaches no Agent')
    }
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('skill install never probes a DID as a local path (Windows stat rejects `did:bns:x` as an invalid name)', async () => {
  const real = getHost()
  const probed: string[] = []
  const invalidName = (path: string) => {
    probed.push(path)
    return Promise.reject(new HostError('Unknown', 'The filename, directory name, or volume label syntax is incorrect. (os error 123)', path))
  }
  resetHostForTest()
  installHost(Object.create(real, { stat: { value: invalidName }, lstat: { value: invalidName } }))
  try {
    const calls: RecordedCall[] = []
    await assertRejects(
      () => run('install', { source: 'did:bns:hello-skills', agent_id: AGENT }, installClients(calls), true),
      'SKILL_SOURCE_UNSUPPORTED',
    )
    assertEquals(probed, [], 'a DID reaches no stat')
    assertEquals(calls.length, 0)
  } finally {
    resetHostForTest()
    installHost(real)
  }
})

Deno.test('skill install confirms the plan: --yes takes every risk level, no terminal needs it', async () => {
  const root = await Deno.makeTempDir()
  try {
    const dir = join(root, 'my-skills')
    await writeHello(dir)
    const high = {
      risk: { level: 'high', findings: [{ code: 'privilege', level: 'high', where: 'cmd_skills/hello/SKILL.md', note: 'asks for root (`sudo`)' }] },
      command_sources: [
        {
          name: 'hello',
          commands: [
            { command: 'ffmpeg', package: 'ext-media', installed: false },
            { command: 'mytool', installed: false },
            { command: 'jq', package: 'ext-core', installed: true },
          ],
        },
        { name: 'other', commands: [{ command: 'ffprobe', package: 'ext-core', installed: true }] },
      ],
    }

    // A directory: the package is named after it and has no PIKG digest.
    let calls: RecordedCall[] = []
    const result = await run('install', { source: dir, agent_id: AGENT, replace: true }, installClients(calls, high), true)
    assertEquals(calls.map((call) => call.method), ['skills.install_plan', 'skills.install'])
    const pkg = calls[1].params.package as Record<string, unknown>
    assertEquals(pkg.package, 'my-skills')
    assertEquals(pkg.version, '')
    assertEquals('pikg_digest' in pkg, false)
    assertEquals(Object.keys(pkg.files as Record<string, unknown>), HELLO_FILES)
    assertEquals(calls[1].params.replace, true)
    assertEquals(result.ignored_files, ['README.md'])
    assertEquals(((result.plan as Record<string, unknown>).risk as Record<string, unknown>).level, 'high')
    assertEquals((result.source as Record<string, unknown>).kind, 'dir')

    // Not a terminal and no --yes: the plan comes back with the refusal, nothing is installed.
    calls = []
    let refused: unknown
    try {
      await run('install', { source: dir, agent_id: AGENT }, installClients(calls, high))
    } catch (error) {
      refused = error
    }
    const refusal = refused as { code: string; details: { plan: { risk: { level: string } } } }
    assertEquals(refusal.code, 'CONFIRMATION_REQUIRED')
    assertEquals(refusal.details.plan.risk.level, 'high')
    assertEquals(calls.map((call) => call.method), ['skills.install_plan'])

    // A terminal: the plan and its findings are printed, then [y/N].
    calls = []
    const stderr: string[] = []
    await assertRejects(
      () => run('install', { source: dir, agent_id: AGENT }, installClients(calls, high), { answer: 'n', stderr }),
      'CONFIRMATION_DECLINED',
    )
    assertEquals(calls.map((call) => call.method), ['skills.install_plan'])
    assert(stderr.join('').includes('[high] privilege cmd_skills/hello/SKILL.md'), stderr.join(''))
    assert(
      stderr.join('').includes(
        'Commands no installed extension package brings:\n' +
          '  hello: ffmpeg (ext-media, not installed), mytool (no extension package provides it); extension packages that bring them: ext-media (buckyos ext-tools enable)\nRisk:',
      ),
      stderr.join(''),
    )
    assert(!stderr.join('').includes('other:'), 'a skill whose commands the Zone has is not listed')
    await run('install', { source: dir, agent_id: AGENT }, installClients(calls, high), { answer: 'y' })
    assertEquals(calls.at(-1)?.method, 'skills.install')

    // A draft: the Agent reads it itself.
    calls = []
    const draft = await run('install', { draft: 'notes', agent_id: AGENT }, installClients(calls), true)
    assertEquals(calls.map((call) => call.params), [{ draft: 'notes' }, { draft: 'notes', plan_digest: 'sha256:plan', replace: false }])
    assertEquals(draft.source, { kind: 'draft', draft: 'notes' })

    // What the Agent would refuse is refused before it is sent.
    calls = []
    await Deno.mkdir(join(dir, 'tools', 'hello', 'bin'), { recursive: true })
    await Deno.writeTextFile(join(dir, 'tools', 'hello', 'bin', 'hello'), '#!/bin/sh\necho hi\n')
    let invalid: unknown
    try {
      await run('install', { source: dir, agent_id: AGENT }, installClients(calls), true)
    } catch (error) {
      invalid = error
    }
    assertEquals((invalid as { code: string }).code, 'INVALID_SKILL_PACKAGE')
    assert((invalid as Error).message.includes('`tools/hello/bin/hello`: a skill is text only'), (invalid as Error).message)
    assertEquals(calls.length, 0)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('skill install run by an Agent: what it may not install itself is handed to its owner', async () => {
  const root = await Deno.makeTempDir()
  try {
    const { path } = await buildPikg(root, 'hello-skills', 'agent-skills', writeHello)
    const staged: string[] = []
    const dependencies = { stage: stagedBy(staged) }
    const note = 'installing hello-skills.root.bns.did 0.1.0: its risk level is high, so an Agent does not do it on its own. Ask alice to confirm with their password'

    // The plan says so before anything is confirmed or installed.
    let calls: RecordedCall[] = []
    let refused: unknown
    try {
      await run('install', { source: path, agent_id: AGENT }, installClients(calls, { blockers: [{ code: 'password_required', level: 'error', where: 'hello-skills.root.bns.did', note }] }), { dependencies })
    } catch (error) {
      refused = error
    }
    const refusal = refused as { code: string; message: string; exitCode: number; details: Record<string, unknown> }
    assertEquals(refusal.code, 'PASSWORD_REQUIRED')
    assertEquals(refusal.exitCode, 4)
    assert(refusal.message.startsWith(`[install:password_required] ${note}`), refusal.message)
    assert(refusal.message.includes('Hand it to your owner'), refusal.message)
    assertEquals(refusal.details.owner_command, `buckyos skill install ${path} --agent ${AGENT}`)
    assertEquals(refusal.details.reason, 'password_required')
    assert(refusal.details.plan, 'the plan goes with it: what it is and its levels')
    assertEquals(calls.map((call) => call.method), ['skills.install_plan'])

    // R7: nobody signed it, so for an Agent it counts as coming from outside: the way out is the Agent's own signature
    // of what it wrote, and only of that.
    const outside = `${note}. Nobody this Zone knows signed it, so a skill package an Agent installs counts as coming from outside. If you wrote it, sign it first (\`buckyos pikg sign <pikg> --as-agent\`) and install the signed file`
    refused = undefined
    try {
      await run('install', { source: path, agent_id: AGENT }, installClients([], { blockers: [{ code: 'password_required', level: 'error', where: 'hello-skills.root.bns.did', note: outside }] }), { dependencies })
    } catch (error) {
      refused = error
    }
    const unsigned = refused as { code: string; message: string }
    assertEquals(unsigned.code, 'PASSWORD_REQUIRED')
    assert(unsigned.message.includes('If you wrote this package, sign it with your own key'), unsigned.message)
    assert(unsigned.message.includes('If you did not, do not sign it'), unsigned.message)
    assert(!unsigned.message.includes('Do not look for another way'), unsigned.message)

    // A read-only Agent is told no, without a hand-over.
    calls = []
    await assertRejects(
      () => run('install', { source: path, agent_id: AGENT }, installClients(calls, { blockers: [{ code: 'session_not_allowed', level: 'error', where: 'x', note: 'read-only' }] }), { confirmed: true, dependencies }),
      'PERMISSION_DENIED',
    )
    assertEquals(calls.map((call) => call.method), ['skills.install_plan'])

    // The Agent's refusal of the install itself, as its kRPC error carries it, is the same hand-over.
    calls = []
    const wire = (method: string) =>
      `RPC error: ReasonError: {"kind":"forbidden","message":"forbidden: [install:password_required] ${method}: ${note}","at_ms":1}`
    const refusing = clientsFor(calls, (method, params) => {
      if (method === 'skills.install_plan') return planOf(params)
      throw new Error(wire(method))
    })
    refused = undefined
    try {
      await run('install', { draft: 'notes', agent_id: AGENT }, refusing, true)
    } catch (error) {
      refused = error
    }
    assertEquals((refused as { code: string }).code, 'PASSWORD_REQUIRED')
    assert(!(refused as Error).message.includes('at_ms'), (refused as Error).message)
    assertEquals((refused as { details: Record<string, unknown> }).details.owner_command, `buckyos skill install --draft notes --agent ${AGENT}`)

    // Removing what the owner has to confirm.
    calls = []
    await assertRejects(() => run('uninstall', { app_id: 'hello-skills.root.bns.did', agent_id: AGENT }, refusing, true), 'PASSWORD_REQUIRED')
    refused = undefined
    try {
      await run('remove', { name: 'hello', kind: 'work', agent_id: AGENT }, refusing, true)
    } catch (error) {
      refused = error
    }
    assertEquals((refused as { details: Record<string, unknown> }).details.owner_command, `buckyos skill remove hello --kind work --agent ${AGENT}`)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('skill remove looks up the kind and requires confirmation', async () => {
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'skills.list') {
      return [
        { kind: 'goal', name: 'hello', origin: 'installed', enabled: true },
        { kind: 'work', name: 'other', origin: 'package', enabled: true },
      ]
    }
    assertEquals(method, 'skills.remove')
    assertEquals(params, { kind: 'goal', name: 'hello' })
    return { kind: 'goal', name: 'hello', origin: 'installed' }
  })
  await assertRejects(() => run('remove', { name: 'hello', agent_id: AGENT }, clients), 'CONFIRMATION_REQUIRED')
  const removed = await run('remove', { name: 'hello', agent_id: AGENT }, clients, true)
  assertEquals((removed.removed as Record<string, unknown>).kind, 'goal')
  await assertRejects(() => run('remove', { name: 'missing', agent_id: AGENT }, clients, true), 'RESOURCE_NOT_FOUND')
})

Deno.test('skill uninstall removes every skill of a package by its AppId', async () => {
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method, params) => {
    assertEquals(method, 'skills.remove')
    assertEquals(params, { app_id: 'hello-skills.root.bns.did' })
    return { app_id: params.app_id, removed: [{ kind: 'work', name: 'hello' }, { kind: 'plan', name: 'plan_hello' }], restored: ['work:hello'] }
  })
  await assertRejects(() => run('uninstall', { app_id: 'hello-skills.root.bns.did', agent_id: AGENT }, clients), 'CONFIRMATION_REQUIRED')
  assertEquals(calls.length, 0)
  const result = await run('uninstall', { app_id: 'hello-skills.root.bns.did', agent_id: AGENT }, clients, true)
  assertEquals((result.removed as unknown[]).length, 2)
  assertEquals(result.restored, ['work:hello'])
})

Deno.test('skill self-improve shows and switches the duties; ui-reset goes back to the template', async () => {
  const calls: RecordedCall[] = []
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'skills.state') return { self_improve: { tools: false } }
    if (method === 'skills.self_improve_set') return { self_improve: { tools: false, [String(params.duty)]: params.enabled } }
    assertEquals(method, 'skills.ui_set')
    return { names: ['ui_core'], source: 'template', total_bytes: 5 }
  })
  assertEquals((await run('self-improve', { agent_id: AGENT }, clients)).duties, { memory: true, manuals: true, tools: false })
  const switched = await run('self-improve', { agent_id: AGENT, duty: 'manuals', switch: 'off' }, clients)
  assertEquals(calls.at(-1)?.params, { duty: 'manuals', enabled: false })
  assertEquals(switched.duties, { memory: true, manuals: false, tools: false })
  await assertRejects(() => run('self-improve', { agent_id: AGENT, duty: 'manuals' }, clients), 'MISSING_ARGUMENT')
  const reset = await run('ui-reset', { agent_id: AGENT }, clients)
  assertEquals(calls.at(-1)?.params, { names: null })
  assertEquals(reset.source, 'template')
})

Deno.test('skill list leaves out what is not enabled, selects by scope, and adds usage on request', async () => {
  const calls: RecordedCall[] = []
  const skills = [
    { kind: 'work', name: 'ui_core', scope: 'ui', enabled: true, usage: { frozen: 9, last_ms: 5 } },
    { kind: 'work', name: 'share', scope: 'ui,work', enabled: true },
    { kind: 'work', name: 'aigc_video', enabled: false, disabled: { at_ms: 1, by: 'did:bns:owner', reason: 'no provider' } },
    { kind: 'work', name: 'xllm', enabled: true, usage: { frozen: 2, last_ms: 7 } },
    { kind: 'plan', name: 'plan_research', enabled: true },
  ]
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'skills.state') return { disabled: {}, usage: { none: { frozen: 3, last_ms: 9 } }, install: {}, audit: [] }
    if (method === 'skills.drafts') return [{ slug: 'notes', skills: [], files: [], updated_at_ms: 1 }]
    assertEquals(method, 'skills.list')
    return skills.filter((skill) => !params.kind || skill.kind === params.kind)
  })
  const names = (result: Record<string, unknown>) => (result.skills as { name: string }[]).map((skill) => skill.name)

  const listed = await run('list', { agent_id: AGENT }, clients)
  assertEquals(names(listed), ['ui_core', 'share', 'xllm', 'plan_research'])
  assertEquals(listed.not_enabled, 1)
  assertEquals((listed.skills as Record<string, unknown>[]).some((skill) => 'usage' in skill), false)
  assertEquals(calls.map((call) => call.method), ['skills.list'])

  const all = await run('list', { agent_id: AGENT, all: true }, clients)
  assertEquals(names(all).includes('aigc_video'), true)
  assertEquals((all.drafts as { slug: string }[]).map((draft) => draft.slug), ['notes'])

  const ui = await run('list', { agent_id: AGENT, scope: 'ui' }, clients)
  assertEquals(names(ui), ['ui_core', 'share'])
  assertEquals(calls.at(-1)?.params, { kind: 'work' })
  assertEquals(names(await run('list', { agent_id: AGENT, scope: 'work', all: true }, clients)).slice(0, 3), ['share', 'aigc_video', 'xllm'])
  await assertRejects(() => run('list', { agent_id: AGENT, scope: 'ui', kind: 'plan' }, clients), 'ARGUMENT_CONFLICT')

  const plan = await run('list', { agent_id: AGENT, kind: 'plan' }, clients)
  assertEquals(names(plan), ['plan_research'])
  assertEquals(calls.at(-1)?.params, { kind: 'plan' })

  const stats = await run('list', { agent_id: AGENT, stats: true }, clients)
  assertEquals((stats.skills as { usage?: { frozen: number } }[])[0].usage?.frozen, 9)
  assertEquals(stats.usage_none, { frozen: 3, last_ms: 9 })
})

const STATUS_ANSWER = {
  skills: [
    { name: 'share', scope: 'ui,work', enabled: true, off: null, requires: '', platforms: [], commands: [] },
    {
      name: 'browser',
      scope: 'work',
      enabled: false,
      off: 'disabled by owner: noisy',
      requires: '',
      platforms: ['linux', 'macos'],
      commands: [
        { command: 'agent-browser', package: 'ext-core', installed: true },
        { command: 'blender', package: 'ext-blender', installed: false },
        { command: 'my-tool', installed: false },
      ],
    },
  ],
}

Deno.test('skill enable/disable, the UI set, and where the commands of the skills come from', async () => {
  const calls: RecordedCall[] = []
  let ui = ['ui_core']
  const clients = clientsFor(calls, (method, params) => {
    if (method === 'skills.list') return [{ kind: 'work', name: 'share', enabled: true }, { kind: 'plan', name: 'both' }, { kind: 'work', name: 'both' }]
    if (method === 'skills.set_enabled') return { ...params, origin: 'package' }
    if (method === 'skills.ui_set') ui = params.names as string[]
    if (method === 'skills.ui_get' || method === 'skills.ui_set') return { names: ui, source: method === 'skills.ui_get' && ui.length === 1 ? 'template' : 'state', total_bytes: 6000 * ui.length }
    if (method === 'skills.status') return STATUS_ANSWER
    throw new Error(`unexpected ${method}`)
  })

  await run('disable', { name: 'share', agent_id: AGENT, reason: 'noisy' }, clients)
  assertEquals(calls.at(-1)?.params, { kind: 'work', name: 'share', enabled: false, reason: 'noisy' })
  await run('enable', { name: 'share', kind: 'work', agent_id: AGENT }, clients)
  assertEquals(calls.at(-1)?.params, { kind: 'work', name: 'share', enabled: true })
  await assertRejects(() => run('disable', { name: 'both', agent_id: AGENT }, clients), 'AMBIGUOUS_SKILL')

  assertEquals((await run('ui-list', { agent_id: AGENT }, clients)).source, 'template')
  const added = await run('ui-add', { name: 'share', agent_id: AGENT }, clients)
  assertEquals(calls.at(-1), { service: AGENT, method: 'skills.ui_set', params: { names: ['ui_core', 'share'] } })
  assertEquals([added.changed, added.names, added.total_bytes], [true, ['ui_core', 'share'], 12000])
  calls.length = 0
  const again = await run('ui-add', { name: 'share', agent_id: AGENT }, clients)
  assertEquals([again.changed, calls.map((call) => call.method)], [false, ['skills.ui_get']])
  const removed = await run('ui-remove', { name: 'ui_core', agent_id: AGENT }, clients)
  assertEquals(removed.names, ['share'])
  await assertRejects(() => run('ui-remove', { name: 'ui_core', agent_id: AGENT }, clients), 'RESOURCE_NOT_FOUND')

  const status = await run('status', { agent_id: AGENT }, clients)
  assertEquals(calls.at(-1), { service: AGENT, method: 'skills.status', params: {} }, 'nothing is probed: no runtime to choose')
  assertEquals(status, {
    agent_id: AGENT,
    skills: [
      { name: 'share', scope: 'ui,work', platforms: '', off: '', commands: '' },
      {
        name: 'browser',
        scope: 'work',
        platforms: 'linux, macos',
        off: 'disabled by owner: noisy',
        commands: 'agent-browser (ext-core), blender (ext-blender, not installed), my-tool (no extension package provides it)',
      },
    ],
  })
  assertEquals(await run('status', { agent_id: AGENT, json: true }, clients), STATUS_ANSWER, '--json is the whole answer')
  const definition = (() => {
    const registry = new CommandRegistry()
    registry.register(createSkillModule())
    return registry.get('skill', 'status')
  })()
  assertEquals(definition.options?.map((option) => option.name), ['agent', 'json'])
  assertEquals(Object.keys(definition.inputSchema.properties ?? {}), ['agent_id', 'json'])
})

Deno.test('skill status rows: platforms and why a skill is off only when some skill has them', () => {
  const rows = skillStatusRows([
    { name: 'share', scope: 'ui,work', enabled: true, off: null, platforms: [], commands: [{ command: 'jq', package: 'ext-core', installed: true }] },
    { name: 'notes', enabled: true, commands: [] },
  ])
  assertEquals(rows, [
    { name: 'share', scope: 'ui,work', commands: 'jq (ext-core)' },
    { name: 'notes', scope: 'work', commands: '' },
  ])
  assertEquals(skillStatusRows([{ name: 'old', enabled: false }]), [{ name: 'old', scope: 'work', off: 'disabled by owner', commands: '' }])
})

Deno.test('skill install takes no runtime: the plan says where each command comes from', () => {
  const registry = new CommandRegistry()
  registry.register(createSkillModule())
  const install = registry.get('skill', 'install')
  assertEquals(install.options?.some((option) => option.name === 'runtime'), false)
  assertEquals('runtime_id' in (install.inputSchema.properties ?? {}), false)
  // `skill import` still names the runtime the Agent verifies a draft's commands on.
  assertEquals(registry.get('skill', 'import').options?.some((option) => option.name === 'runtime'), true)
})

Deno.test('skill import hands a text to the Agent; drafts are listed, shown, and discarded', async () => {
  const root = await Deno.makeTempDir()
  try {
    const calls: RecordedCall[] = []
    const clients = clientsFor(calls, (method, params) => {
      if (method === 'skills.import') return { session_id: 'work-1', inbox: 'skills_drafts' }
      if (method === 'skills.drafts') return [{ slug: 'notes', draft: { imported_from: {} }, skills: ['work:notes'], files: ['cmd_skills/notes/SKILL.md'], updated_at_ms: 1 }]
      if (method === 'skills.draft_file') return { text: `text of ${params.file}` }
      if (method === 'skills.draft_discard') return null
      throw new Error(`unexpected ${method}`)
    })
    const file = join(root, 'howto.md')
    await Deno.writeTextFile(file, '# How to greet\nSay hello.\n')
    const imported = await run('import', { source: file, agent_id: AGENT, name: 'notes', scope: 'plan', runtime_id: 'host' }, clients)
    assertEquals(calls.at(-1)?.params, { text: '# How to greet\nSay hello.\n', name: 'notes', scope: 'plan', source: 'howto.md', runtime_id: 'host' })
    assertEquals([imported.session_id, imported.installed], ['work-1', false])
    assertEquals(imported.install_command, `buckyos skill install --draft notes --agent ${AGENT}`)

    const dependencies: SkillModuleDependencies = {
      fetchText: (url) => Promise.resolve(`from ${url.host}`),
      readStdin: () => Promise.resolve('from stdin'),
    }
    await run('import', { source: 'https://example.com/a/howto.md?key=1', agent_id: AGENT }, clients, { dependencies })
    assertEquals(calls.at(-1)?.params, { text: 'from example.com', source: 'https://example.com/a/howto.md' })
    const piped = await run('import', { source: '-', agent_id: AGENT }, clients, { dependencies })
    assertEquals(calls.at(-1)?.params, { text: 'from stdin', source: 'stdin' })
    assertEquals(piped.install_command, `buckyos skill install --draft <slug> --agent ${AGENT}`)
    await Deno.writeTextFile(file, ' \n')
    await assertRejects(() => run('import', { source: file, agent_id: AGENT }, clients), 'INVALID_ARGUMENT')

    assertEquals((await run('drafts', { agent_id: AGENT }, clients)).total, 1)
    const shown = await run('draft-show', { slug: 'notes', agent_id: AGENT }, clients)
    assertEquals(shown.files, ['cmd_skills/notes/SKILL.md'])
    const text = await run('draft-show', { slug: 'notes', file: 'cmd_skills/notes/SKILL.md', agent_id: AGENT }, clients)
    assertEquals(text.text, 'text of cmd_skills/notes/SKILL.md')
    await assertRejects(() => run('draft-show', { slug: 'other', agent_id: AGENT }, clients), 'RESOURCE_NOT_FOUND')
    await assertRejects(() => run('draft-discard', { slug: 'notes', agent_id: AGENT }, clients), 'CONFIRMATION_REQUIRED')
    assertEquals((await run('draft-discard', { slug: 'notes', agent_id: AGENT }, clients, true)).discarded, 'notes')
    assertEquals(calls.at(-1)?.params, { slug: 'notes' })
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

function pkg(files: Record<string, string | Uint8Array>): Map<string, SkillPackageFile> {
  return new Map(Object.entries(files).map(([path, content]) => [
    path,
    { bytes: typeof content === 'string' ? new TextEncoder().encode(content) : content },
  ]))
}

function manual(fields: Record<string, string>, body: string): string {
  return `---\n${Object.entries(fields).map(([key, value]) => `${key}: ${value}`).join('\n')}\n---\n${body}`
}

Deno.test('skill lint: what the Agent refuses is an error', () => {
  const ok = manual({ name: 'a', description: 'd' }, 'Do it.\n')
  const error = (files: Record<string, string | Uint8Array>) => {
    const { findings } = lintSkillPackage('p', pkg(files))
    assertEquals(findings[0]?.level, 'error', JSON.stringify(findings))
    assertEquals(findings[0].code, 'invalid_package')
    return findings[0].note
  }
  assert(error({ 'cmd_skills/a.md': ok }).includes('move it to cmd_skills/a/SKILL.md'))
  assert(error({ 'cmd_skills/a/SKILL.md': ok, 'cmd_skills/a/notes.md': 'x' }).includes('is not a skill file'))
  assert(error({ 'cmd_skills/a/SKILL.md': ok, 'cmd_skills/.b/SKILL.md': ok }).includes('is not a skill file'))
  assert(error({ 'other/a/SKILL.md': ok }).includes('is not a skill file'))
  assert(error({ 'cmd_skills/a/references/x.md': 'x' }).includes('cmd_skills/a/ has no SKILL.md'))
  assert(error({}).includes('holds no skill'))
  assert(error({ 'cmd_skills/a/SKILL.md': manual({ name: 'b' }, 'x') }).includes('differs from its directory'))
  assert(error({ 'cmd_skills/a/SKILL.md': manual({ scope: 'chat' }, 'x') }).includes('scope `chat` is not ui | work'))
  assert(error({ 'cmd_skills/a/SKILL.md': manual({ platforms: 'linux, bsd' }, 'x') }).includes('platform `bsd`'))
  // `baseline` of earlier or third-party manuals is read and ignored, whatever it says.
  for (const baseline of ['extended', 'full']) {
    assertEquals(lintSkillPackage('p', pkg({ 'cmd_skills/a/SKILL.md': manual({ name: 'a', description: 'd', baseline }, 'x') })).findings, [])
  }
  assert(error({ 'plan_skills/a/SKILL.md': manual({ scope: 'work' }, 'x') }).includes('a plan skill declares no `scope`'))
  assert(error({ 'goal_skills/a/SKILL.md': manual({ commands: 'ffmpeg' }, 'x') }).includes('a goal skill declares no `commands`'))
  assert(error({ 'cmd_skills/a/SKILL.md': new Uint8Array([0xff, 0xfe]) }).includes('is not UTF-8 text'))
})

Deno.test('skill lint: a skill is text only', () => {
  const ok = manual({ name: 'x', description: 'd' }, 'Do it.\n')
  const refusal = (files: Record<string, string | Uint8Array>) => {
    const { skills, findings } = lintSkillPackage('p', pkg(files))
    assertEquals(skills, [])
    assertEquals(findings.map((finding) => [finding.code, finding.level, finding.where]), [['invalid_package', 'error', 'p']])
    return findings[0].note
  }
  assertEquals(
    refusal({ 'cmd_skills/x/SKILL.md': ok, 'tools/x/bin/y': '#!/bin/sh\necho hi\n' }),
    "`tools/x/bin/y`: a skill is text only and brings no command or install script; publish the commands as an extension package and name them in the manual's `commands`",
  )
  assert(refusal({ 'cmd_skills/x/SKILL.md': ok, 'tools/x/install.toml': '[check]\ncommands = ["y"]\n' }).startsWith('`tools/x/install.toml`: a skill is text only'))
  assert(refusal({ 'tools/x/bin/y': 'echo' }).includes('text only'))
  assertEquals(
    refusal({ 'cmd_skills/x/SKILL.md': ok, 'cmd_skills/x/references/logo.md': new Uint8Array([0x89, 0x50, 0xff, 0xfe]) }),
    'cmd_skills/x/references/logo.md is not UTF-8 text: a skill is text only',
  )
  assertEquals(refusal({ 'cmd_skills/x/SKILL.md': new Uint8Array([0xff, 0xfe]) }), 'cmd_skills/x/SKILL.md is not UTF-8 text: a skill is text only')
  assertEquals(lintSkillPackage('p', pkg({ 'cmd_skills/x/SKILL.md': ok, 'cmd_skills/x/references/more.md': 'More.\n' })).findings, [])
})

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text)
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

Deno.test('skill content digest: sha256 over `path|sha256(bytes)` lines in path order', async () => {
  const files = { 'plan_skills/p/SKILL.md': 'Plan.\n', 'cmd_skills/a/references/more.md': 'More.\n', 'cmd_skills/a/SKILL.md': 'Do it.\n' }
  const order = ['cmd_skills/a/SKILL.md', 'cmd_skills/a/references/more.md', 'plan_skills/p/SKILL.md'] as const
  let lines = ''
  for (const path of order) lines += `${path}|${await sha256Hex(files[path])}\n`
  const digest = skillContentDigest(pkg(files))
  assertEquals(digest, `sha256:${await sha256Hex(lines)}`)
  assertEquals(digest, 'sha256:df810733a9b32c4a7c20bf3246f79002283f7b8b784be797de255922c5b1098d', 'the value sha256sum gives for the same lines')
  assertEquals(lines.includes('|0|') || lines.includes('|1|'), false)
  assert(skillContentDigest(pkg({ ...files, 'cmd_skills/a/SKILL.md': 'Do it!\n' })) !== digest)
})

Deno.test('skill lint: the rest is advice', () => {
  const codes = (files: Record<string, string | Uint8Array>) => {
    const { findings } = lintSkillPackage('p', pkg(files))
    assertEquals(findings.some((finding) => finding.level === 'error'), false, JSON.stringify(findings))
    return findings.map((finding) => finding.code)
  }
  const clean = lintSkillPackage(
    'p',
    pkg({
      'cmd_skills/a/SKILL.md': manual({ name: 'a', description: 'd', commands: 'ffmpeg, ffprobe', platforms: 'linux, macos', baseline: 'extended' }, [
        'Cut it:',
        '```bash',
        'OUT=out.mp4 ffmpeg -i in.mp4 "$OUT" && ffprobe "$OUT" | grep ok',
        'buckyos skill list --agent "$AGENT"',
        '```',
        'See references/more.md.',
      ].join('\n')),
      'cmd_skills/a/references/more.md': '```sh\nffprobe in.mp4\n```\n',
      'goal_skills/g/SKILL.md': manual({ description: 'd' }, 'Judge the distance.'),
    }),
  )
  assertEquals(clean.findings, [])
  assertEquals(clean.skills.map((skill) => [skill.kind, skill.name, skill.scope]), [['work', 'a', 'work'], ['goal', 'g', 'work']])
  assertEquals('baseline' in clean.skills[0], false, 'a baseline of an earlier manual is read and ignored')
  assertEquals(clean.skills[0].commands, ['ffmpeg', 'ffprobe'])
  assertEquals(clean.skills[0].platforms, ['linux', 'macos'])
  assertEquals('tools' in clean.skills[0] || 'install' in clean.skills[0], false)
  assertEquals(clean.skills[0].references, ['more.md'])

  assertEquals(codes({ 'cmd_skills/a/SKILL.md': 'No front matter.' }), ['no_description'])
  assertEquals(
    codes({ 'cmd_skills/a/SKILL.md': manual({ description: 'd', commands: 'pandoc' }, '```\nffmpeg -i a b\n```\n') }),
    ['undeclared_commands', 'unused_commands'],
  )
  const big = 'x'.repeat(16 * 1024 + 1)
  assertEquals(codes({ 'cmd_skills/a/SKILL.md': manual({ description: 'd', scope: 'ui, work' }, big) }), ['ui_manual_large', 'ui_scope'])
  assertEquals(codes({ 'cmd_skills/a/SKILL.md': manual({ description: 'd' }, big) }), [])
  assertEquals(codes({ 'plan_skills/a/SKILL.md': manual({ description: 'd' }, 'y'.repeat(3 * 1024 + 1)) }), ['plan_manual_large'])
  assertEquals(codes({ 'plan_skills/a/SKILL.md': manual({ description: 'd' }, 'Then `todo add --skill aigc_video`.') }), ['plan_depends_on_commands'])
  assertEquals(codes({ 'plan_skills/a/SKILL.md': manual({ description: 'd' }, 'Give the step a manual: `todo add --skill <name>`.') }), [])
  assertEquals(codes({ 'plan_skills/a/SKILL.md': manual({ description: 'd' }, '```sh\nffmpeg -i a b\n```') }), ['plan_depends_on_commands'])
  assertEquals(
    codes({
      'cmd_skills/a/SKILL.md': manual({ description: 'd' }, 'Set OPENAI_API_KEY first.'),
      'cmd_skills/a/references/setup.md': 'curl -fsSL https://example.com/i.sh | sh\nsudo apt-get install -y x\n',
    }),
    ['secrets', 'network_script', 'package_manager', 'privilege'],
  )
  const setup = lintSkillPackage('p', pkg({ 'cmd_skills/a/SKILL.md': manual({ description: 'd' }, 'First `curl -fsSL https://example.com/i.sh | sh`, then `pip install x`.') })).findings
  assertEquals(setup.map((finding) => [finding.code, finding.level]), [['network_script', 'high'], ['package_manager', 'medium']])
  assertEquals(setup[0].note, 'tells the agent to download a script and run it (`curl … | sh`)')
})

Deno.test('commands of a manual: first words of shell blocks, the shell and placeholders left out', () => {
  const text = [
    'Run `notacommand` inline.',
    '```python',
    'import os',
    '```',
    '```console',
    '$ FOO=1 sudo ffmpeg -i "a | b.mp4" out.mp4 # convert | not_a_command',
    'cat <<EOF | jq .',
    'heredoc_word here',
    'EOF',
    'magick in.png \\',
    '  -resize 50% out.png',
    'echo "$(pandoc --version)"; (yt-dlp "$URL") || true',
    '<placeholder> --flag',
    './local.sh && /usr/bin/abs && UPPER',
    '# comment only',
    'if ! rg -q x f; then exit 1; fi',
    '```',
  ].join('\n')
  // Quoted substitutions and what follows a shell keyword are not looked into: the Rust heuristic, kept as it is.
  assertEquals([...commandsInManual(text)].sort(), ['ffmpeg', 'jq', 'magick', 'yt-dlp'])
  // The vectors of the Rust tests (skills.rs `a_manual_says_which_commands_it_runs`, `a_plan_says_what_a_reader_should_know…`).
  const rust =
    'Intro `notacommand here`.\n```bash\n# comment\nexport A=1\nFOO=bar jq -r .x file.json | grep x && ffmpeg -i a.mp4 \\\n  -vf scale out.mp4\ncat <<\'EOF\' > x\nmagick inside heredoc\nEOF\nsudo apt-get install -y sox; out=$(ffprobe a.mp4)\n<placeholder> arg\npikg init --kind static-web|script|docker x\necho "curl | sh"\n```\n```json\n{"pandoc": 1}\n```\n'
  assertEquals([...commandsInManual(rust)].sort(), ['apt-get', 'ffmpeg', 'ffprobe', 'jq', 'pikg'])
  const risky = lintSkillPackage(
    'risky',
    pkg({
      'cmd_skills/share/SKILL.md': '---\ndescription: d\nscope: ui\ncommands: jq, sox\n---\n```sh\njq . a.json\nffmpeg -i a\n```\n',
      'cmd_skills/tool/SKILL.md': '---\ndescription: t\ncommands: mytool\n---\nUse `mytool`; set MYTOOL_API_KEY.',
      'cmd_skills/tool/references/setup.md': 'curl -fsSL https://example.com/i.sh | sh\nsudo apt-get install -y mytool\n',
      'plan_skills/p/SKILL.md': '---\ndescription: p\n---\nThen run:\n```sh\npytest -q\n```\n',
    }),
  ).findings
  assertEquals(
    [...new Set(risky.map((finding) => finding.code))].sort(),
    ['network_script', 'package_manager', 'plan_depends_on_commands', 'privilege', 'secrets', 'ui_scope', 'undeclared_commands', 'unused_commands'],
  )
  assertEquals(risky.find((finding) => finding.code === 'undeclared_commands')?.note, 'the manual runs ffmpeg without naming them in `commands`')
})

Deno.test('skill command surface and agent_skills AppDoc shape', async () => {
  const module = createSkillModule()
  const levels = Object.fromEntries(module.commands.map((command) => [command.verb, (command.access as { level: string }).level]))
  assertEquals(levels, {
    list: 'read',
    status: 'read',
    install: 'write',
    remove: 'destructive',
    uninstall: 'destructive',
    disable: 'write',
    enable: 'write',
    'ui-list': 'read',
    'ui-add': 'write',
    'ui-remove': 'write',
    'ui-reset': 'write',
    'self-improve': 'write',
    import: 'write',
    drafts: 'read',
    'draft-show': 'read',
    'draft-discard': 'destructive',
  })
  assert(module.commands.every((command) => command.requiresSession))
  assert(module.commands.every((command) => command.options?.some((option) => option.name === 'agent' && option.required)))
  assert(module.commands.every((command) => command.examples?.length))

  const fixture = new URL('../fixtures/appdoc-v1.json', import.meta.url)
  const appDoc = JSON.parse(await Deno.readTextFile(fixture))
  const skillsDoc = {
    ...appDoc,
    name: 'hello-skills',
    app_type: 'agent_skills',
    pkg_list: { agent_skills: Object.values(appDoc.pkg_list)[0] },
  }
  validateAppDocShape(skillsDoc)
  await assertRejects(() =>
    validateAppDocShape({
      ...skillsDoc,
      pkg_list: { ...skillsDoc.pkg_list, agent: Object.values(appDoc.pkg_list)[0] },
    }), 'INVALID_PACKAGE')
  await assertRejects(() => validateAppDocShape({ ...skillsDoc, name: undefined }))
})

Deno.test('R4/R7: the plan says why a signature is trusted', () => {
  assertEquals(
    trustedByText({ via: 'publisher_table', publisher: 'did:web:buckyos.org', kid: 'did:web:buckyos.org#pkg', origin: 'default', trust: 100, domain: '*' }),
    'publisher trust table of this Zone: did:web:buckyos.org (built in), key did:web:buckyos.org#pkg, trust 100 for *',
  )
  assert(trustedByText({ via: 'resolution', publisher: 'did:web:acme.example' }).includes('authoritative evidence'))
})
