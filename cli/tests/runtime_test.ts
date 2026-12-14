import './setup.ts'
import { withDeadline } from '../core/runtime.ts'
import { normalizeError } from '../core/errors.ts'
import { assertEquals, assertRejects } from './test_helpers.ts'
import { buildDistributionPolicy, getHost } from '../runtime/host.ts'

Deno.test('local timeout returns the stable TIMEOUT error', async () => {
  await assertRejects(
    () => withDeadline(new Promise(() => {}), 1),
    'TIMEOUT',
  )
})

Deno.test('local cancellation does not mutate a remote operation', async () => {
  const controller = new AbortController()
  let remoteCompleted = false
  const remote = new Promise<string>((resolve) => {
    setTimeout(() => {
      remoteCompleted = true
      resolve('done')
    }, 5)
  })
  controller.abort()
  await assertRejects(() => withDeadline(remote, 100, controller.signal), 'CANCELED')
  await remote
  assertEquals(remoteCompleted, true)
})

Deno.test('distribution policy grants Docker only to pikg and excludes the system root', () => {
  const host = getHost()
  const buckyosRoot = host.path.resolve(host.homeDir(), 'test-buckyos-root')
  const common = {
    distribution: 'developer' as const,
    cwd: host.cwd(),
    packageRoot: host.cwd(),
    homeDir: host.homeDir(),
    environment: { HOME: host.homeDir(), BUCKYOS_ROOT: buckyosRoot },
    runtimeExecutable: host.runtimeExecutable,
    path: host.path,
  }
  const pikg = buildDistributionPolicy({ ...common, argv: ['pikg', 'build', './dapp_meta'] })
  const doctor = buildDistributionPolicy({ ...common, argv: ['pikg', 'doctor'] })
  const externalMeta = getHost().path.resolve(getHost().homeDir(), 'external', 'dapp_meta')
  const externalBuild = buildDistributionPolicy({
    ...common,
    argv: ['pikg', 'build', externalMeta],
  })
  const weights = host.path.resolve(host.homeDir(), 'weights', 'qwen3.5-4b-q4_k_m')
  const modelBuild = buildDistributionPolicy({ ...common, argv: ['pikg', 'build', externalMeta, '--content-dir', weights] })
  const explicitReadOne = host.path.resolve(host.homeDir(), 'explicit-read-one')
  const explicitReadTwo = host.path.resolve(host.cwd(), '../explicit-read-two')
  const explicitRead = buildDistributionPolicy({
    ...common,
    argv: [
      '--allow-read',
      explicitReadOne,
      `--allow-read=${explicitReadTwo}`,
      '--allow-read',
      explicitReadOne,
      'pikg',
      'build',
      './dapp_meta',
    ],
  })
  const skillPikg = host.path.resolve(host.homeDir(), 'skills', 'hello-0.1.0.pikg')
  const skillInstall = buildDistributionPolicy({
    ...common,
    argv: ['skill', 'install', '--replace', skillPikg, '--agent', 'jarvis.test.zone'],
  })
  const topLevel = buildDistributionPolicy({ ...common, argv: ['--version'] })
  const online = buildDistributionPolicy({ ...common, argv: ['system', 'status'] })
  assertEquals(pikg.subprocesses, ['docker'])
  // a wish macro runs with the tool's own Deno, and only for the verbs that run one
  const runExec = buildDistributionPolicy({ ...common, argv: ['aiws', 'run-exec', '--dir', 'work'] })
  const runGet = buildDistributionPolicy({ ...common, argv: ['aiws', 'run-get'] })
  assertEquals(runExec.subprocesses, [host.runtimeExecutable])
  assertEquals(runGet.subprocesses, [])
  assertEquals(doctor.subprocesses, [host.path.join(buckyosRoot, 'bin', 'opendan', host.path.sep === '\\' ? 'opendan.exe' : 'opendan')])
  assertEquals(online.subprocesses, [])
  assertEquals(pikg.network, false)
  assertEquals(topLevel.network, false)
  assertEquals(online.network, true)
  assertEquals(
    externalBuild.writePaths.includes(getHost().path.dirname(externalMeta)),
    true,
  )
  assertEquals(pikg.readPaths.includes(buckyosRoot), false)
  assertEquals(pikg.environment.includes('BUCKYOS_ROOT'), false)
  const buckyosIdentityHome = host.path.resolve(host.path.join(host.homeDir(), '.buckyos'))
  const buckycliIdentityHome = host.path.resolve(host.path.join(host.homeDir(), '.buckycli'))
  assertEquals(pikg.readPaths.includes(buckyosIdentityHome), true)
  assertEquals(pikg.readPaths.includes(buckycliIdentityHome), true)
  assertEquals(pikg.writePaths.includes(buckyosIdentityHome), false)
  assertEquals(pikg.writePaths.includes(buckycliIdentityHome), false)
  assertEquals(explicitRead.readPaths.includes(explicitReadOne), true)
  assertEquals(explicitRead.readPaths.includes(explicitReadTwo), true)
  assertEquals(explicitRead.readPaths.filter((path) => path === explicitReadOne).length, 1)
  assertEquals(explicitRead.writePaths.includes(explicitReadOne), false)
  assertEquals(explicitRead.writePaths.includes(explicitReadTwo), false)
  // a model App's weights are read where they are, never written
  assertEquals(modelBuild.readPaths.includes(weights), true)
  assertEquals(modelBuild.writePaths.includes(weights), false)
  assertEquals(skillInstall.readPaths.includes(skillPikg), true)
  assertEquals(skillInstall.writePaths.includes(skillPikg), false)
  assertEquals(skillInstall.network, true)
})

Deno.test('system policy allows interactive login and keeps local commands offline', () => {
  const host = getHost()
  const network = (...argv: string[]) =>
    buildDistributionPolicy({
      distribution: 'system',
      argv,
      cwd: host.cwd(),
      packageRoot: host.cwd(),
      homeDir: host.homeDir(),
      environment: {},
      path: host.path,
    }).network

  const endpoint = 'http://127.0.0.1:3180'
  assertEquals(network('--cli'), true)
  assertEquals(network('--endpoint', endpoint, '--cli'), true)
  assertEquals(network('--cli', `--endpoint=${endpoint}`), true)
  assertEquals(network('--endpoint', endpoint, 'auth', 'whoami'), true)
  assertEquals(network('app', 'fetch', './demo.pikg'), true)
  assertEquals(network('--endpoint', endpoint), false)
  assertEquals(network('--help'), false)
  assertEquals(network('--version', '--cli'), false)
  assertEquals(network('--non-interactive', '--cli'), false)
  assertEquals(network('config', 'list'), false)
  assertEquals(network('pikg', 'build', './dapp_meta'), false)
  assertEquals(network('command', 'list', '--cli'), false)
})

Deno.test('distribution policy lets pikg sign reach the Control Panel and write the signed package', () => {
  const host = getHost()
  const common = {
    distribution: 'system' as const,
    cwd: host.cwd(),
    packageRoot: host.cwd(),
    homeDir: host.homeDir(),
    environment: { HOME: host.homeDir() },
    buckyosRoot: host.path.resolve(host.homeDir(), 'test-buckyos-root'),
    path: host.path,
  }
  const dist = host.path.resolve(host.homeDir(), 'garden', 'dapp_dist')
  const pikgPath = host.path.join(dist, 'garden-garden-0.1.0.pikg')
  // `--as-agent` is a flag: before the path it must not swallow it
  for (
    const argv of [
      ['pikg', 'sign', pikgPath, '--as-agent'],
      ['pikg', 'sign', '--as-agent', pikgPath],
    ]
  ) {
    const sign = buildDistributionPolicy({ ...common, argv })
    assertEquals(sign.network, true, argv.join(' '))
    assertEquals(sign.readPaths.includes(pikgPath), true, argv.join(' '))
    // signed in place through a temporary file beside the package
    assertEquals(sign.writePaths.includes(dist), true, argv.join(' '))
  }
  const outDir = host.path.resolve(host.homeDir(), 'signed')
  const keyPath = host.path.resolve(host.homeDir(), 'keys', 'owner.pem')
  const withKey = buildDistributionPolicy({
    ...common,
    argv: [
      'pikg',
      'sign',
      pikgPath,
      '--out',
      host.path.join(outDir, 'signed.pikg'),
      '--key',
      keyPath,
      '--did',
      'did:bns:owner',
    ],
  })
  assertEquals(withKey.writePaths.includes(outDir), true)
  assertEquals(withKey.readPaths.includes(keyPath), true)
  // the other pikg commands stay offline
  for (const verb of ['doctor', 'init', 'build', 'pack', 'info', 'clean']) {
    assertEquals(
      buildDistributionPolicy({ ...common, argv: ['pikg', verb, './dapp_meta'] }).network,
      false,
      verb,
    )
  }
})

Deno.test('invalid token errors are not misclassified as missing resources', () => {
  const error = normalizeError(
    new Error('RPC call error: Invalid token: users/ood1/settings not found'),
  )
  assertEquals(error.code, 'INVALID_SESSION')
  assertEquals(error.exitCode, 3)
})

Deno.test('an AICC policy denial is a permission error by its wire code', () => {
  const denied = Object.assign(new Error('RPC call error: this operation requires an administrator (policy_denied)'), {
    code: 'policy_denied',
    data: { code: 'policy_denied', message: 'this operation requires an administrator' },
  })
  const error = normalizeError(denied)
  assertEquals(error.code, 'PERMISSION_DENIED')
  assertEquals(error.exitCode, 4)
})

Deno.test('error normalization removes named and database credentials', () => {
  const error = normalizeError(
    new Error('RPC call error: password=hunter2 database=postgres://alice:pw@db/app'),
  )
  assertEquals(error.message.includes('hunter2'), false)
  assertEquals(error.message.includes('alice:pw'), false)
})

Deno.test('system app policy grants writes only to the local PIKG inbox', () => {
  const host = getHost()
  const root = host.path.join(host.cwd(), 'system-root')
  const options = {
    cwd: host.cwd(),
    packageRoot: host.cwd(),
    homeDir: host.homeDir(),
    environment: {},
    path: host.path,
    buckyosRoot: root,
    argv: ['app', 'install', 'demo.pikg'],
  }
  const system = buildDistributionPolicy({ ...options, distribution: 'system' })
  const developer = buildDistributionPolicy({ ...options, distribution: 'developer' })
  const inbox = host.path.join(root, 'cache', 'control_panel', 'pikg_staging', 'incoming')
  assertEquals(system.writePaths.includes(inbox), true)
  assertEquals(system.writePaths.includes(root), false)
  assertEquals(developer.writePaths.includes(inbox), false)
})

Deno.test('ext-tools ensure may read the tools directory it is pointed at, and the environment naming it and this node', () => {
  const host = getHost()
  const options = {
    cwd: host.cwd(),
    packageRoot: host.cwd(),
    homeDir: host.homeDir(),
    environment: { BUCKYOS_EXTTOOL_DIR: '/opt/buckyos/tools' },
    path: host.path,
    distribution: 'developer' as const,
  }
  const container = buildDistributionPolicy({ ...options, argv: ['ext-tools', 'ensure', 'ext-core', 'chromium'] })
  assertEquals(container.readPaths.includes(host.path.resolve('/opt/buckyos/tools')), true)
  const given = buildDistributionPolicy({ ...options, argv: ['ext-tools', 'ensure', 'ext-core', 'chromium', '--root', '/srv/tools', '--json'] })
  assertEquals(given.readPaths.includes(host.path.resolve('/srv/tools')), true)
  const other = buildDistributionPolicy({ ...options, argv: ['ext-tools', 'status'] })
  assertEquals(other.readPaths.includes(host.path.resolve('/opt/buckyos/tools')), false)
  const provision = buildDistributionPolicy({ ...options, argv: ['ext-tools', 'download', 'ext-core', 'chromium', '--root', '/srv/tools'] })
  assertEquals(provision.readPaths.includes(host.path.resolve('/srv/tools')), false)
  for (const name of ['BUCKYOS_EXTTOOL_DIR', 'BUCKYOS_THIS_DEVICE']) assertEquals(container.environment.includes(name), true)
})
