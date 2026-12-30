import './setup.ts'
import { join, parse as parsePath, resolve } from 'node:path'
import { BuckyOSToolApplication, type ToolStdio } from '../core/app.ts'
import { AIWS_MANIFEST_VERSION, aiwsTemplateDigest, namelib, pikg } from 'buckyos/node'
import { createDeterministicTarGz, createDirSnapshot, digestFile, dirClosureInPlace, listTarGzStream } from '../modules/pikg_archive.ts'
import type { DockerClient, DockerImageInfo } from '../modules/pikg.ts'
import { appDocObjectId, validateAppDocShape } from '../modules/pikg_protocol.ts'
import { getHost, HostError, installHost, resetHostForTest } from '../runtime/host.ts'
import { assert, assertEquals, assertRejects } from './test_helpers.ts'

class CaptureStdio implements ToolStdio {
  stdoutText = ''
  stderrText = ''

  stdout(value: string): Promise<void> {
    this.stdoutText += value
    return Promise.resolve()
  }

  stderr(value: string): Promise<void> {
    this.stderrText += value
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

class FakeDocker implements DockerClient {
  inspectReferences: string[] = []
  saveReferences: string[] = []
  readonly info: DockerImageInfo = {
    id: `sha256:${'ab'.repeat(32)}`,
    architecture: 'amd64',
    canonicalName: 'local/demo:0.1.0-amd64',
  }

  inspect(reference: string): Promise<DockerImageInfo> {
    this.inspectReferences.push(reference)
    return Promise.resolve(this.info)
  }

  async save(imageId: string, destinationTarGz: string): Promise<void> {
    this.saveReferences.push(imageId)
    const body = new TextEncoder().encode('local docker image fixture')
    const compressed = await new Response(
      new Blob([body]).stream().pipeThrough(new CompressionStream('gzip')),
    ).bytes()
    await Deno.writeFile(destinationTarGz, compressed, { createNew: true })
  }
}

Deno.test('pikg path workflow is offline, self-verifying, and safely cleanable', async () => {
  const root = await Deno.makeTempDir()
  try {
    const project = join(root, 'demo')
    await Deno.mkdir(join(project, 'web', 'dist'), { recursive: true })
    await Deno.writeTextFile(join(project, 'web', 'dist', 'index.html'), '<h1>Hello</h1>\n')
    const io = new CaptureStdio()
    let authenticationCreated = false
    const app = new BuckyOSToolApplication({
      cwd: project,
      homeDir: join(root, 'home'),
      environment: { HOME: join(root, 'home') },
      stdio: io,
      pikg: { now: () => 1_800_000_000 },
      createAuthentication: () => {
        authenticationCreated = true
        throw new Error('PIKG must not create authentication')
      },
    })

    assertEquals(
      await app.run([
        '--non-interactive',
        'pikg',
        'init',
        '.',
        '--owner',
        'did:bns:root',
        '--kind',
        'static-web',
        '--source',
        './web/dist',
      ]),
      0,
    )
    let envelope = io.takeEnvelope()
    assertEquals(envelope.data.app.did, 'did:bns:demo.root')
    assertEquals(envelope.data.subpackage.key, 'web')
    assertEquals(authenticationCreated, false)

    const appMetaPath = join(project, 'dapp_meta', 'app.json')
    const appMeta = JSON.parse(await Deno.readTextFile(appMetaPath))
    appMeta.pkg_list = {}
    await Deno.writeTextFile(appMetaPath, `${JSON.stringify(appMeta, null, 2)}\n`)
    assertEquals(await app.run(['pikg', 'build']), 2)
    envelope = io.takeEnvelope()
    assertEquals(envelope.error.code, 'SCHEMA_VALIDATION_FAILED')
    delete appMeta.pkg_list
    appMeta.presentation = 'invalid'
    await Deno.writeTextFile(appMetaPath, `${JSON.stringify(appMeta, null, 2)}\n`)
    assertEquals(await app.run(['pikg', 'build']), 2)
    envelope = io.takeEnvelope()
    assertEquals(envelope.error.code, 'SCHEMA_VALIDATION_FAILED')
    appMeta.presentation = undefined
    appMeta.window = { instance: 'many' }
    await Deno.writeTextFile(appMetaPath, `${JSON.stringify(appMeta, null, 2)}\n`)
    assertEquals(await app.run(['pikg', 'build']), 2)
    envelope = io.takeEnvelope()
    assertEquals(envelope.error.code, 'SCHEMA_VALIDATION_FAILED')
    appMeta.window = { browser_open_modes: ['tab'], desktop_browser_open: 'desktop' }
    await Deno.writeTextFile(appMetaPath, `${JSON.stringify(appMeta, null, 2)}\n`)
    assertEquals(await app.run(['pikg', 'build']), 2)
    assertEquals(io.takeEnvelope().error.code, 'SCHEMA_VALIDATION_FAILED')
    appMeta.window = {
      instance: 'multi', width: 960, browser_open_modes: ['tab', 'desktop'],
      desktop_browser_open: 'tab', mobile_browser_open: 'desktop',
    }
    appMeta.presentation = {
      title: { en: 'Demo', 'zh-CN': '示例' },
      summary: {},
      description: {},
      icons: { small: `cyfile:${'ab'.repeat(32)}` },
      links: { app_icon_url: '/icon.svg' },
      license: 'MIT',
    }
    await Deno.writeTextFile(appMetaPath, `${JSON.stringify(appMeta, null, 2)}\n`)

    const pikgMetaPath = join(project, 'dapp_meta', 'pikg.json')
    const pikgMeta = JSON.parse(await Deno.readTextFile(pikgMetaPath))
    pikgMeta.sub_pkgs.web.selector = 'linux'
    await Deno.writeTextFile(pikgMetaPath, `${JSON.stringify(pikgMeta, null, 2)}\n`)
    assertEquals(await app.run(['pikg', 'build']), 2)
    envelope = io.takeEnvelope()
    assertEquals(envelope.error.code, 'SCHEMA_VALIDATION_FAILED')
    delete pikgMeta.sub_pkgs.web.selector
    await Deno.writeTextFile(pikgMetaPath, `${JSON.stringify(pikgMeta, null, 2)}\n`)

    const buildExit = await app.run(['pikg', 'build'])
    assertEquals(buildExit, 0, io.stdoutText)
    envelope = io.takeEnvelope()
    assertEquals(envelope.data.ready_for_pack, true)
    assertEquals(envelope.data.subpackage_count, 1)
    assertEquals(authenticationCreated, false)
    const appDoc = JSON.parse(
      await Deno.readTextFile(join(envelope.data.dist_dir, 'APPDOC.json')),
    )
    assertEquals(appDoc.exp, 1_957_680_000)
    assertEquals(appDoc.name, 'demo')
    assertEquals(appDoc.categories, ['web'])
    assertEquals(appDoc.presentation, appMeta.presentation)
    assertEquals(appDoc.window, appMeta.window)
    assertEquals(appDoc.pkg_list.web.pkg_id, 'all.web.demo.root.bns.did#0.1.0')

    const packExit = await app.run(['pikg', 'pack'])
    assertEquals(packExit, 0, io.stdoutText)
    envelope = io.takeEnvelope()
    assertEquals(envelope.data.validation, 'passed')
    const pikgPath = envelope.data.pikg_path
    const originalPikg = await Deno.readFile(pikgPath)

    assertEquals(await app.run(['pikg', 'info', pikgPath]), 0)
    envelope = io.takeEnvelope()
    assertEquals(envelope.data.valid, true)
    assertEquals(envelope.data.offline_content_validation, 'passed')
    assertEquals(envelope.data.signature_validation, 'not-present')
    assertEquals(envelope.data.publication_validation, 'not-checked')

    const tamperedPikg = originalPikg.slice()
    tamperedPikg[Math.floor(tamperedPikg.length / 2)] ^= 1
    const tamperedPath = join(project, 'tampered.pikg')
    await Deno.writeFile(tamperedPath, tamperedPikg)
    assertEquals(await app.run(['pikg', 'info', tamperedPath]), 6)
    envelope = io.takeEnvelope()
    assertEquals(envelope.error.code, 'INVALID_PACKAGE')

    const payloadPath = join(project, 'dapp_dist', 'web.tar.gz')
    const originalPayload = await Deno.readFile(payloadPath)
    await Deno.writeFile(payloadPath, new Uint8Array([...originalPayload, 0]))
    assertEquals(await app.run(['pikg', 'pack']), 6)
    io.takeEnvelope()
    assertEquals(await Deno.readFile(pikgPath), originalPikg)
    await Deno.writeFile(payloadPath, originalPayload)

    assertEquals(await app.run(['--non-interactive', 'pikg', 'clean']), 4)
    envelope = io.takeEnvelope()
    assertEquals(envelope.error.code, 'CONFIRMATION_REQUIRED')
    assertEquals(await app.run(['--non-interactive', '--yes', 'pikg', 'clean']), 0)
    envelope = io.takeEnvelope()
    assertEquals(envelope.data.removed, true)
    await assertRejects(() => Deno.stat(join(project, 'dapp_dist')))
    assertEquals(authenticationCreated, false)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('pikg Docker workflow pins the image ID and never uses a session', async () => {
  const root = await Deno.makeTempDir()
  try {
    const project = join(root, 'docker-demo')
    await Deno.mkdir(project)
    const docker = new FakeDocker()
    const io = new CaptureStdio()
    const app = new BuckyOSToolApplication({
      cwd: project,
      homeDir: join(root, 'home'),
      environment: { HOME: join(root, 'home') },
      stdio: io,
      pikg: { docker, now: () => 1_800_000_000 },
      createAuthentication: () => {
        throw new Error('PIKG must not create authentication')
      },
    })
    assertEquals(
      await app.run([
        '--non-interactive',
        'pikg',
        'init',
        '.',
        '--owner',
        'did:bns:root',
        '--kind',
        'docker',
        '--source',
        'local/demo:0.1.0-amd64',
      ]),
      0,
    )
    io.takeEnvelope()
    assertEquals(docker.saveReferences, [])
    const buildExit = await app.run(['pikg', 'build'])
    assertEquals(buildExit, 0, io.stdoutText)
    io.takeEnvelope()
    assertEquals(docker.saveReferences, [docker.info.id])
    assert(docker.inspectReferences.length >= 3)
    const packExit = await app.run(['pikg', 'pack'])
    assertEquals(packExit, 0, io.stdoutText)
    const packed = io.takeEnvelope()
    assertEquals(await app.run(['pikg', 'info', packed.data.pikg_path]), 0)
    const inspected = io.takeEnvelope()
    assertEquals(inspected.data.subpackages[0].docker_image_digest, docker.info.id)
    assertEquals(inspected.data.subpackages[0].selector.arch, 'x86_64')
    assertEquals(
      inspected.data.subpackages[0].pkg_id,
      'nightly-linux-amd64.amd64_docker_image.docker-demo.root.bns.did#0.1.0',
    )
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('Rust and TypeScript share the canonical AppDoc v1 golden identity', async () => {
  const fixture = new URL('../fixtures/appdoc-v1.json', import.meta.url)
  const expectedId = new URL('../fixtures/appdoc-v1.object-id', import.meta.url)
  const appDoc = JSON.parse(await Deno.readTextFile(fixture))
  validateAppDocShape(appDoc)
  assertEquals(appDocObjectId(appDoc), (await Deno.readTextFile(expectedId)).trim())
})

Deno.test('AppDoc accepts BaseContentObject metadata but rejects PackageMeta fields', async () => {
  const fixture = new URL('../fixtures/appdoc-v1.json', import.meta.url)
  const appDoc = JSON.parse(await Deno.readTextFile(fixture))
  const contentDoc = {
    ...appDoc,
    name: 'portable-app-release',
    copyright: 'Copyright 2026 Example',
    tags: ['productivity', 'web'],
    categories: ['web'],
    base_on: `appdoc:${'07'.repeat(32)}`,
    directory: { catalog: {} },
    references: { homepage: {} },
  }
  validateAppDocShape(contentDoc)
  assert(appDocObjectId(contentDoc) !== appDocObjectId(appDoc))
  await assertRejects(() => validateAppDocShape({ ...contentDoc, deps: {} }))
  await assertRejects(() => validateAppDocShape({ ...contentDoc, size: 0, content: '' }))
})

Deno.test('AppDoc mount points are Linux paths in the container, whatever the host', async () => {
  const fixture = new URL('../fixtures/appdoc-v1.json', import.meta.url)
  const appDoc = JSON.parse(await Deno.readTextFile(fixture))
  const withMount = (field: string, path: string) => ({ ...appDoc, service_config_tips: { ...appDoc.service_config_tips, [field]: { [path]: null } } })
  for (const path of ['/photos', '/srv/', '/mnt/media/照片', '/opt/app data/in']) {
    for (const field of ['data_mount_points', 'local_cache_mount_points', 'external_mount_points']) validateAppDocShape(withMount(field, path))
  }
  for (const path of ['', '/', 'photos', './photos', '/photos/../etc', '/a//b', 'C:\\photos', 'C:/photos', '\\\\nas\\share', '/photos\\x', '/a:b']) {
    await assertRejects(() => validateAppDocShape(withMount('external_mount_points', path)), 'INVALID_PACKAGE')
  }
})

Deno.test('AppDoc permits local and storage RDB partitions only for system services', async () => {
  const fixture = new URL('../fixtures/appdoc-v1.json', import.meta.url)
  const doc = JSON.parse(await Deno.readTextFile(fixture))
  const withRdb = (app_type: string, partitions: string[]) => ({
    ...doc,
    app_type,
    service_config_tips: { rdb_instances: { main: { backend: 'sqlite', partitions } } },
  })
  validateAppDocShape(withRdb('service', ['local', 'storage']))
  await assertRejects(() => validateAppDocShape(withRdb('service', [])), 'INVALID_PACKAGE')
  await assertRejects(() => validateAppDocShape(withRdb('service', ['local', 'local'])), 'INVALID_PACKAGE')
  await assertRejects(() => validateAppDocShape(withRdb('web', ['cache', 'storage'])), 'INVALID_PACKAGE')
  await assertRejects(() => validateAppDocShape(withRdb('dapp', ['local'])), 'INVALID_PACKAGE')
  for (const name of ['../other', 'games?mode=ro', '$instance', '.node-updater-ignored', 'games ', 'games:stream']) {
    await assertRejects(() => validateAppDocShape({
      ...doc,
      app_type: 'dapp',
      service_config_tips: { rdb_instances: { [name]: { backend: 'sqlite' } } },
    }), 'INVALID_PACKAGE')
  }
})

Deno.test('AppDoc App SQLite declarations follow the node path rules', async () => {
  const fixture = new URL('../fixtures/appdoc-v1.json', import.meta.url)
  const doc = JSON.parse(await Deno.readTextFile(fixture))
  const withInstances = (rdb_instances: Record<string, Record<string, unknown>>, app_type = 'dapp') => ({
    ...doc,
    app_type,
    service_config_tips: { rdb_instances },
  })
  const sqlite = (options: Record<string, unknown> = {}) => ({ backend: 'sqlite', ...options })
  const rejects = (instances: Record<string, Record<string, unknown>>, detail: string) => {
    try {
      validateAppDocShape(withInstances(instances))
    } catch (error) {
      assertEquals((error as { code?: string }).code, 'INVALID_PACKAGE')
      assert(String((error as Error).message).includes(detail), `${JSON.stringify(instances)}: ${error}`)
      return
    }
    throw new Error(`accepted ${JSON.stringify(instances)}`)
  }
  for (const name of ['con', 'NUL.db', 'com1', 'Lpt9', 'aux .db', 'prn.backup.db']) {
    rejects({ [name]: sqlite() }, 'Windows device names')
  }
  for (const name of ['console', 'com10', 'nul_backup', 'conn.db']) {
    validateAppDocShape(withInstances({ [name]: sqlite() }))
  }
  for (const connection of [
    'sqlite:/tmp/games.db', 'sqlite:games.db', 'sqlite:$partdata/../games.db', 'sqlite:$partdata//games.db',
    'sqlite:$partdata/games.db?mode=ro', 'sqlite:$partdata\\games.db', 'sqlite:$partition/games.db',
    'sqlite:$partdata/con/games.db', 'sqlite:$partdata/$appid.db',
    'sqlite:$partdata/.BuckyOS-RDB/target.db', 'sqlite:$partdata/my.db-WAL',
    'sqlite:$partdata/old.db-shm/sub.db', 'sqlite:$partdata/data-journal',
  ]) {
    rejects({ games: sqlite({ connection }) }, 'private file under $partdata or $appdata')
  }
  for (const [connection, partitions] of [
    ['sqlite:$partdata/a/b.db', ['user_data']], ['sqlite://$partdata/$instance.db?mode=rwc', ['cache']],
    ['sqlite:$partdata/$partition/games.db', ['user_data', 'cache']], ['$appdata/games.db', ['user_data']],
  ] as const) {
    validateAppDocShape(withInstances({ games: sqlite({ connection, partitions }) }))
  }
  for (const instances of [
    { Games: sqlite(), games: sqlite() },
    { 'caf\u00e9': sqlite(), 'cafe\u0301': sqlite() },
    { a: sqlite({ connection: 'sqlite:$partdata/shared.db' }), b: sqlite({ connection: 'sqlite:$partdata/Shared.db' }) },
    { games: sqlite(), other: sqlite({ connection: 'sqlite:$partdata/games.db' }) },
    { a: sqlite({ connection: 'sqlite:$appdata/x.db' }), b: sqlite({ connection: 'sqlite:$partdata/x.db' }) },
    { a: sqlite({ partitions: ['cache'], connection: 'sqlite:$partdata/x.db' }), b: sqlite({ partitions: ['user_data', 'cache'], connection: 'sqlite:$partdata/x.db' }) },
  ] as Record<string, Record<string, unknown>>[]) {
    rejects(instances, 'use the same database file')
  }
  rejects({ a: sqlite({ connection: 'sqlite:$partdata/x' }), b: sqlite({ connection: 'sqlite:$partdata/x/y.db' }) }, 'inside the database path of a')
  validateAppDocShape(withInstances({
    a: sqlite({ partitions: ['user_data'], connection: 'sqlite:$partdata/x.db' }),
    b: sqlite({ partitions: ['cache'], connection: 'sqlite:$partdata/x.db' }),
    c: sqlite({ connection: 'sqlite:$partdata/x/c.db' }),
    'x.db.d': sqlite(),
  }))
  validateAppDocShape(withInstances({ Games: sqlite(), games: sqlite() }, 'service'))
})

for (const kind of ['script', 'static-web']) {
  Deno.test(`pikg doctor and build enforce App RDB declarations for ${kind}`, async () => {
    const root = await Deno.makeTempDir()
    try {
      const project = join(root, 'demo')
      const source = join(project, 'source')
      await Deno.mkdir(source, { recursive: true })
      await Deno.writeTextFile(join(source, kind === 'script' ? 'main.ts' : 'index.html'), '"demo"')
      const io = new CaptureStdio()
      const app = pikgApp(root, project, io)
      assertEquals(await app.run([
        '--non-interactive', 'pikg', 'init', '.', '--owner', 'did:bns:alice',
        '--kind', kind, '--source', './source',
      ]), 0, io.stdoutText)
      io.takeEnvelope()
      const path = join(project, 'dapp_meta', 'app.json')
      const meta = JSON.parse(await Deno.readTextFile(path))
      const doctorWith = async (instances: Record<string, Record<string, unknown>>) => {
        meta.service_config_tips.rdb_instances = instances
        await Deno.writeTextFile(path, JSON.stringify(meta))
        assertEquals(await app.run(['pikg', 'doctor', 'dapp_meta']), 0, io.stdoutText)
        return io.takeEnvelope().data
      }
      const doctor = (options: Record<string, unknown>) =>
        doctorWith({ games: { backend: 'sqlite', version: 1, ...options } })
      const schemaError = (data: { healthy: boolean; checks: { name: string; status: string; detail: string }[] }) => {
        assertEquals(data.healthy, false)
        const check = data.checks.find((item) => item.name === 'metadata_schema')!
        assertEquals(check.status, 'error')
        return check.detail
      }
      for (const [partitions, reason] of [
        [['wrong'], 'wrong'], [[], 'non-empty'], [['user_data', 'user_data'], 'duplicate'],
        [['local'], 'local'], [['storage'], 'storage'],
      ] as const) {
        const detail = schemaError(await doctor({ partitions }))
        assert(detail.includes('rdb_instances.games.partitions') && detail.includes(reason), detail)
      }
      for (const [instances, expected] of [
        [{ con: { backend: 'sqlite' } }, 'rdb_instances.con is not a portable SQLite instance name'],
        [{ games: { backend: 'sqlite', connection: 'sqlite:/tmp/games.db' } }, 'rdb_instances.games.connection must name a private file'],
        [{ Games: { backend: 'sqlite' }, games: { backend: 'sqlite' } }, 'rdb_instances.Games and games use the same database file'],
      ] as const) {
        const detail = schemaError(await doctorWith(instances))
        assert(detail.includes(expected), detail)
      }
      assertEquals(await app.run(['pikg', 'build']), 2, io.stdoutText)
      assertEquals(io.takeEnvelope().error.code, 'SCHEMA_VALIDATION_FAILED')
      assertEquals((await doctor({ version: 0 })).healthy, false)
      assertEquals((await doctor({ version: 2_147_483_647 })).healthy, true)
      assertEquals((await doctor({ version: 2_147_483_648 })).healthy, false)
      const userData = 'sqlite:$appdata/games.db'
      assertEquals((await doctor({ connection: userData })).healthy, true)
      assertEquals((await doctor({ connection: userData, partitions: ['cache'] })).healthy, false)
      const partitions = ['user_data', 'cache']
      assertEquals((await doctor({ connection: userData, partitions })).healthy, false)
      assertEquals((await doctor({ connection: 'sqlite:$partdata/games.db', partitions })).healthy, true)
      for (const partitions of [undefined, ['user_data'], ['cache'], ['cache', 'user_data']]) {
        assertEquals((await doctor({ partitions })).healthy, true)
      }
      const postgres = await doctor({ backend: 'postgres', partitions: ['user_data'] })
      assertEquals(postgres.healthy, true)
      const backend = postgres.checks.find((item: { name: string }) => item.name === 'rdb_backend')
      assertEquals(backend.status, 'skipped')
      assertEquals(backend.backends, ['postgres'])
      const bad = await doctor({ backend: 'postgres', connection: 'postgres://secret@example.org' })
      assertEquals(bad.healthy, false)
      assert(!JSON.stringify(bad).includes('secret'))
      const schema = { sqlite: 'CREATE TABLE games(id INTEGER)', postgres: 'CREATE TABLE games(id BIGINT)' }
      assertEquals((await doctor({ schema })).healthy, true)
      assertEquals(await app.run(['pikg', 'build']), 0, io.stdoutText)
      const doc = JSON.parse(await Deno.readTextFile(join(io.takeEnvelope().data.dist_dir, 'APPDOC.json')))
      assertEquals(doc.service_config_tips.rdb_instances, meta.service_config_tips.rdb_instances)
    } finally {
      await Deno.remove(root, { recursive: true })
    }
  })
}

Deno.test('AppDoc window declaration follows the Rust fields and is part of the ObjectId', async () => {
  const fixture = new URL('../fixtures/appdoc-v1.json', import.meta.url)
  const appDoc = JSON.parse(await Deno.readTextFile(fixture))
  for (
    const window of [
      {},
      { width: 960 },
      { mobile_browser_open: 'tab' },
      { desktop_browser_open: 'tab' },
      { browser_open_modes: ['tab'] },
      { browser_open_modes: ['desktop'], mobile_browser_open: 'desktop' },
      { browser_open_modes: ['desktop', 'tab'], desktop_browser_open: 'tab', mobile_browser_open: 'desktop' },
      {
        instance: 'multi', default_mode: 'maximized', width: 960, height: 640, min_width: 420, min_height: 280,
        resizable: false, allow_minimize: true, allow_maximize: false, mobile_header: 'standard', mobile_browser_open: 'desktop',
      },
    ]
  ) {
    validateAppDocShape({ ...appDoc, window })
    assert(appDocObjectId({ ...appDoc, window }) !== appDocObjectId(appDoc))
  }
  for (
    const window of [
      null, 'multi', [], { instance: 'many' }, { default_mode: 'fullscreen' }, { mobile_header: 'none' }, { mobile_header: 'compact' }, { width: '960' }, { width: 0 },
      { mobile_browser_open: 'windowed' }, { mobile_browser_open: false },
      { desktop_browser_open: 'windowed' }, { desktop_browser_open: false },
      { browser_open_modes: null }, { browser_open_modes: 'desktop' }, { browser_open_modes: [] },
      { browser_open_modes: ['desktop', 'desktop'] }, { browser_open_modes: ['tab', 'windowed'] },
      { browser_open_modes: ['tab', false] }, { browser_open_modes: ['tab', 'desktop', 'tab'] },
      { browser_open_modes: ['tab'], desktop_browser_open: 'desktop' },
      { browser_open_modes: ['desktop'], mobile_browser_open: 'tab' },
      { height: 16385 }, { width: 1.5 }, { resizable: 'no' }, { width: 400, min_width: 500 }, { height: 200, min_height: 300 }, { opacity: 1 },
    ]
  ) {
    await assertRejects(() => validateAppDocShape({ ...appDoc, window }), 'INVALID_PACKAGE')
  }
})

Deno.test('AppDoc presentation follows the Rust field types and rejects malformed metadata', async () => {
  const fixture = new URL('../fixtures/appdoc-v1.json', import.meta.url)
  const appDoc = JSON.parse(await Deno.readTextFile(fixture))
  const presentation: Record<string, unknown> = {
    title: { en: 'Demo', 'zh-CN': '示例' },
    summary: {},
    description: {},
    icons: { small: `cyfile:${'ab'.repeat(32)}` },
    links: { app_icon_url: '/icon.svg' },
    license: 'MIT',
  }
  validateAppDocShape({ ...appDoc, presentation })
  validateAppDocShape({ ...appDoc, presentation: null })
  for (const url of ['https://example.com/icon.svg', 'data:image/png;base64,aWNvbg==']) {
    validateAppDocShape({ ...appDoc, presentation: { ...presentation, links: { app_icon_url: url } } })
  }
  for (const field of Object.keys(presentation)) {
    const incomplete = { ...presentation }
    delete incomplete[field]
    await assertRejects(
      () => validateAppDocShape({ ...appDoc, presentation: incomplete }),
      'INVALID_PACKAGE',
    )
  }
  await assertRejects(
    () => validateAppDocShape({ ...appDoc, presentation: { ...presentation, unknown: true } }),
    'SCHEMA_VALIDATION_FAILED',
  )
  for (const invalid of [
    'invalid',
    [],
    { ...presentation, title: [] },
    { ...presentation, summary: { en: 1 } },
    { ...presentation, description: null },
    { ...presentation, icons: { small: '/icon.svg' } },
    { ...presentation, links: { app_icon_url: 1 } },
    { ...presentation, license: false },
  ]) {
    await assertRejects(
      () => validateAppDocShape({ ...appDoc, presentation: invalid }),
      'INVALID_PACKAGE',
    )
  }
})

Deno.test('pikg clean rejects protected, symlinked, and unmanaged targets', async () => {
  const root = await Deno.makeTempDir()
  try {
    const project = join(root, 'clean-demo')
    const source = join(project, 'web', 'dist')
    await Deno.mkdir(source, { recursive: true })
    await Deno.writeTextFile(join(source, 'index.html'), 'safe')
    const io = new CaptureStdio()
    const app = new BuckyOSToolApplication({
      cwd: project,
      homeDir: join(root, 'home'),
      environment: { HOME: join(root, 'home') },
      stdio: io,
      pikg: { now: () => 1_800_000_000 },
      createAuthentication: () => {
        throw new Error('PIKG must not create authentication')
      },
    })
    assertEquals(
      await app.run([
        '--non-interactive',
        'pikg',
        'init',
        '.',
        '--owner',
        'did:bns:root',
        '--kind',
        'static-web',
        '--source',
        './web/dist',
      ]),
      0,
    )
    io.takeEnvelope()
    assertEquals(await app.run(['pikg', 'build']), 0)
    io.takeEnvelope()

    const metaPath = join(project, 'dapp_meta', 'pikg.json')
    const original = JSON.parse(await Deno.readTextFile(metaPath))
    const rejectTarget = async (outputDir: string) => {
      await Deno.writeTextFile(
        metaPath,
        `${JSON.stringify({ ...original, output_dir: outputDir }, null, 2)}\n`,
      )
      assertEquals(await app.run(['--non-interactive', '--yes', 'pikg', 'clean']), 6)
      assertEquals(io.takeEnvelope().error.code, 'UNSAFE_CLEAN_TARGET')
    }

    await rejectTarget('..')
    await rejectTarget('../web/dist')
    await rejectTarget(parsePath(project).root)

    const unmanaged = join(project, 'user-output')
    await Deno.mkdir(unmanaged)
    await Deno.writeTextFile(join(unmanaged, 'keep.txt'), 'keep')
    await rejectTarget('../user-output')
    assertEquals(await Deno.readTextFile(join(unmanaged, 'keep.txt')), 'keep')

    if (Deno.build.os !== 'windows') {
      const linked = join(project, 'linked-output')
      await Deno.symlink(join(project, 'dapp_dist'), linked)
      await rejectTarget('../linked-output')
      assert((await Deno.lstat(linked)).isSymlink)
    }
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('deterministic tar.gz rejects source symlinks that escape the input root', async () => {
  const root = await Deno.makeTempDir()
  try {
    const source = join(root, 'source')
    await Deno.mkdir(join(source, 'nested'), { recursive: true })
    await Deno.writeTextFile(join(source, 'nested', 'b.txt'), 'b')
    await Deno.writeTextFile(join(source, 'a.txt'), 'a')
    const first = join(root, 'first.tar.gz')
    const second = join(root, 'second.tar.gz')
    await createDeterministicTarGz(source, first)
    await createDeterministicTarGz(source, second)
    assertEquals((await digestFile(first)).sha256, (await digestFile(second)).sha256)
    const tarBytes = await new Response(
      new Blob([await Deno.readFile(first)]).stream().pipeThrough(new DecompressionStream('gzip')),
    ).bytes()
    const decoder = new TextDecoder()
    const entries = new Map<string, string>()
    let offset = 0
    while (offset + 512 <= tarBytes.length && tarBytes[offset] !== 0) {
      const header = tarBytes.subarray(offset, offset + 512)
      const name = decoder.decode(header.subarray(0, 100)).replace(/\0.*$/, '')
      const sizeText = decoder.decode(header.subarray(124, 136)).replace(/\0.*$/, '').trim()
      const size = Number.parseInt(sizeText, 8)
      offset += 512
      if (!name.endsWith('/')) {
        entries.set(name, decoder.decode(tarBytes.subarray(offset, offset + size)))
      }
      offset += Math.ceil(size / 512) * 512
    }
    assertEquals(entries.get('a.txt'), 'a')
    assertEquals(entries.get('nested/b.txt'), 'b')

    if (Deno.build.os !== 'windows') {
      const outside = join(root, 'outside.txt')
      await Deno.writeTextFile(outside, 'outside')
      await Deno.symlink(outside, join(source, 'escape'))
      await assertRejects(
        () => createDeterministicTarGz(source, join(root, 'unsafe.tar.gz')),
        'INVALID_SOURCE',
      )
    }
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('pikg command schemas are local and expose the doctor workflow', () => {
  const app = new BuckyOSToolApplication({ environment: {} })
  const module = app.registry.modules().find((candidate) => candidate.name === 'pikg')
  assert(module)
  assertEquals(module.commands.map((command) => command.verb), [
    'doctor',
    'init',
    'build',
    'pack',
    'info',
    'sign',
    'clean',
  ])
  for (const command of module.commands) {
    assertEquals(command.requiresSession, false)
    assertEquals(command.execution, 'local')
    assertEquals(command.networkAccess, command.verb === 'sign', command.verb)
  }
})

Deno.test('content handler declarations reject unsafe entries and preserve normal declarations', async () => {
  const { validateContentHandlers } = await import('../modules/pikg_protocol.ts')
  const valid = [{ handler_id: 'text', version: 1, selectors: [{ mime: 'text/*' }], intents: { open: { entry: { type: 'web', path: '/open?src={source}' }, priority: 60 } } }]
  assertEquals(validateContentHandlers(valid, []), valid)
  for (const path of ['//evil.example/open', '/%2e%2e/secret', '/\\evil', '/open#x']) {
    const invalid = structuredClone(valid); invalid[0].intents.open.entry.path = path
    let rejected = false
    try { validateContentHandlers(invalid, []) } catch { rejected = true }
    assert(rejected)
  }
  const duplicate = [...valid, ...valid]
  let rejected = false
  try { validateContentHandlers(duplicate, []) } catch { rejected = true }
  assert(rejected)
})

// The same file as buckyos src/kernel/buckyos-api/tests/content_handler_vectors.json.
Deno.test('content handler declarations follow the vectors shared with buckyos', async () => {
  const { validateContentHandlers } = await import('../modules/pikg_protocol.ts')
  const vectors = JSON.parse(await Deno.readTextFile(new URL('../../tests/content_handler_vectors.json', import.meta.url)))
  const permissions = vectors.permissions.map((scope_path: string) => ({ scope_path }))
  for (const item of vectors.cases) {
    let valid = true
    try { validateContentHandlers(item.content_handlers, permissions) } catch { valid = false }
    assertEquals(valid, item.valid, item.name)
  }
})

Deno.test('aiws-controls packages: init writes a control skeleton, pack checks the bundle, info reports it', async () => {
  const root = await Deno.makeTempDir()
  try {
    const project = join(root, 'kpi-pack')
    await Deno.mkdir(project, { recursive: true })
    const io = new CaptureStdio()
    const app = new BuckyOSToolApplication({
      cwd: project,
      homeDir: join(root, 'home'),
      environment: { HOME: join(root, 'home') },
      stdio: io,
      pikg: { now: () => 1_800_000_000 },
      createAuthentication: () => {
        throw new Error('PIKG must not create authentication')
      },
    })
    assertEquals(await app.run(['--non-interactive', 'pikg', 'init', '.', '--owner', 'did:bns:alice', '--kind', 'aiws-controls', '--source', './aiws']), 0, io.stdoutText)
    let envelope = io.takeEnvelope()
    assertEquals(envelope.data.subpackage.key, 'aiws')
    assertEquals(envelope.data.app.categories, ['aiws'])
    const manifest = JSON.parse(await Deno.readTextFile(join(project, 'aiws', 'aiws-manifest.json')))
    assertEquals(manifest.controls[0].ident, 'did:bns:alice#kpi-pack')
    assertEquals(await app.run(['pikg', 'build']), 0, io.stdoutText)
    envelope = io.takeEnvelope()
    const appDoc = JSON.parse(await Deno.readTextFile(join(envelope.data.dist_dir, 'APPDOC.json')))
    assertEquals(appDoc.app_type, 'aiws')
    assertEquals(Object.keys(appDoc.pkg_list), ['aiws'])
    assertEquals(await app.run(['pikg', 'pack', envelope.data.dist_dir]), 0, io.stdoutText)
    envelope = io.takeEnvelope()
    const pikgPath = envelope.data.pikg_path
    assertEquals(await app.run(['pikg', 'info', pikgPath]), 0, io.stdoutText)
    envelope = io.takeEnvelope()
    assertEquals(envelope.data.app.app_type, 'aiws')
    assertEquals(envelope.data.aiws.controls[0].ident, 'did:bns:alice#kpi-pack')

    // a control changed behind the manifest's digest: the snapshot no longer builds
    await Deno.writeTextFile(join(project, 'aiws', 'controls', 'kpi-pack', 'declarative.json'), '{"items":[]}')
    assertEquals(await app.run(['pikg', 'build']), 6, io.stdoutText)
    envelope = io.takeEnvelope()
    assertEquals(envelope.error.code, 'INVALID_PACKAGE')
    assert(String(envelope.error.message).includes('digest'), envelope.error.message)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('aiws-controls packages: --composite starts with a composite control that packs and reads back', async () => {
  const root = await Deno.makeTempDir()
  try {
    const project = join(root, 'board-pack')
    await Deno.mkdir(project, { recursive: true })
    const io = new CaptureStdio()
    const app = new BuckyOSToolApplication({
      cwd: project,
      homeDir: join(root, 'home'),
      environment: { HOME: join(root, 'home') },
      stdio: io,
      pikg: { now: () => 1_800_000_000 },
      createAuthentication: () => {
        throw new Error('PIKG must not create authentication')
      },
    })
    assertEquals(await app.run(['--non-interactive', 'pikg', 'init', '.', '--owner', 'did:bns:alice', '--kind', 'aiws-controls', '--source', './aiws', '--composite']), 0, io.stdoutText)
    io.takeEnvelope()
    const component = JSON.parse(await Deno.readTextFile(join(project, 'aiws', 'controls', 'board-pack', 'component.json')))
    assertEquals([component.manifest_version, component.kind, component.entry], [AIWS_MANIFEST_VERSION, 'composite', 'composition.json'])
    assertEquals(await app.run(['pikg', 'build']), 0, io.stdoutText)
    let envelope = io.takeEnvelope()
    assertEquals(await app.run(['pikg', 'pack', envelope.data.dist_dir]), 0, io.stdoutText)
    envelope = io.takeEnvelope()
    assertEquals(await app.run(['pikg', 'info', envelope.data.pikg_path]), 0, io.stdoutText)
    envelope = io.takeEnvelope()
    assertEquals(envelope.data.aiws.controls[0].kind, 'composite')
    // a composition the service would refuse fails the package check as well
    const compositionPath = join(project, 'aiws', 'controls', 'board-pack', 'composition.json')
    const composition = JSON.parse(await Deno.readTextFile(compositionPath))
    composition.events = {}
    await Deno.writeTextFile(compositionPath, JSON.stringify(composition))
    assertEquals(await app.run(['pikg', 'build']), 6, io.stdoutText)
    envelope = io.takeEnvelope()
    assert(String(envelope.error.message).includes('digest') || String(envelope.error.message).includes('events'), envelope.error.message)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('aiws-controls packages: Workspace templates are checked with the bundle (shape, snapshot, digest, controls, stray files)', async () => {
  const root = await Deno.makeTempDir()
  try {
    const project = join(root, 'team-pack')
    await Deno.mkdir(project, { recursive: true })
    const io = new CaptureStdio()
    const app = new BuckyOSToolApplication({
      cwd: project,
      homeDir: join(root, 'home'),
      environment: { HOME: join(root, 'home') },
      stdio: io,
      pikg: { now: () => 1_800_000_000 },
      createAuthentication: () => {
        throw new Error('PIKG must not create authentication')
      },
    })
    assertEquals(await app.run(['--non-interactive', 'pikg', 'init', '.', '--owner', 'did:bns:alice', '--kind', 'aiws-controls', '--source', './aiws']), 0, io.stdoutText)
    io.takeEnvelope()
    const bundle = join(project, 'aiws')
    const manifestPath = join(bundle, 'aiws-manifest.json')
    const manifest = JSON.parse(await Deno.readTextFile(manifestPath))
    assertEquals(manifest.manifest_version, AIWS_MANIFEST_VERSION)
    await Deno.mkdir(join(bundle, 'templates', 'team', 'objects'), { recursive: true })
    const snapshot = JSON.stringify({ format: 'aiws-template/1', content_root: 'r', entities: [] })
    await Deno.writeTextFile(join(bundle, 'templates', 'team', 'snapshot.json'), snapshot)
    await Deno.writeTextFile(join(bundle, 'templates', 'team', 'objects', 'o1'), '{}')
    const encoder = new TextEncoder()
    const digest = await aiwsTemplateDigest([['templates/team/snapshot.json', encoder.encode(snapshot)], ['templates/team/objects/o1', encoder.encode('{}')]], 'team')
    const template = { id: 'team', title: 'Team board', category: 'workspace', snapshot: 'templates/team/snapshot.json', digest, requires: { controls: [manifest.controls[0].ident] }, params: { team_name: { type: 'string', default: 'Team' } }, reset: { tables: ['tasks'] } }
    const writeManifest = (m: unknown) => Deno.writeTextFile(manifestPath, JSON.stringify(m))
    const refused = async (needle: string) => {
      assertEquals(await app.run(['pikg', 'build']), 6, io.stdoutText)
      const envelope = io.takeEnvelope()
      assertEquals(envelope.error.code, 'INVALID_PACKAGE')
      assert(String(envelope.error.message).includes(needle), envelope.error.message)
    }

    await writeManifest({ ...manifest, workspace_templates: [template] })
    assertEquals(await app.run(['pikg', 'build']), 0, io.stdoutText)
    let envelope = io.takeEnvelope()
    assertEquals(await app.run(['pikg', 'pack', envelope.data.dist_dir]), 0, io.stdoutText)
    envelope = io.takeEnvelope()
    assertEquals(await app.run(['pikg', 'info', envelope.data.pikg_path]), 0, io.stdoutText)
    envelope = io.takeEnvelope()
    assertEquals(envelope.data.aiws.manifest_version, AIWS_MANIFEST_VERSION)
    assertEquals(envelope.data.aiws.templates.map((t: { id: string; digest: string }) => [t.id, t.digest]), [['team', digest]])

    await writeManifest({ ...manifest, manifest_version: 2, workspace_templates: [template] })
    await refused('need manifest_version 3')
    await writeManifest({ ...manifest, workspace_templates: [{ ...template, requires: { controls: ['did:bns:bob#gauge'] } }] })
    await refused('is not a control of this manifest')
    await writeManifest({ ...manifest, workspace_templates: [{ ...template, snapshot: 'templates/team/other.json' }] })
    await refused('snapshot must be templates/team/snapshot.json')
    await writeManifest({ ...manifest, workspace_templates: [template] })
    await Deno.writeTextFile(join(bundle, 'templates', 'team', 'objects', 'o2'), '[]')
    await refused('template digest')
    await Deno.remove(join(bundle, 'templates', 'team', 'objects', 'o2'))
    await Deno.mkdir(join(bundle, 'templates', 'loose'), { recursive: true })
    await Deno.writeTextFile(join(bundle, 'templates', 'loose', 'snapshot.json'), snapshot)
    await refused('belongs to no control or template')
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

function extToolsApp(root: string, project: string) {
  const io = new CaptureStdio()
  const app = new BuckyOSToolApplication({
    cwd: project,
    homeDir: join(root, 'home'),
    environment: { HOME: join(root, 'home') },
    stdio: io,
    pikg: { now: () => 1_800_000_000 },
    createAuthentication: () => {
      throw new Error('PIKG must not create authentication')
    },
  })
  return { app, io }
}

// `pikg init --kind ext-tools` starts from the host's platform, and Windows on ARM is not one of the five.
const hostHasNoExtToolsPlatform = Deno.build.os === 'windows' && Deno.build.arch === 'aarch64'

async function asHost<T>(platform: string, arch: string, run: () => Promise<T>): Promise<T> {
  const real = getHost()
  resetHostForTest()
  installHost(Object.create(real, { platform: { value: platform }, arch: { value: arch } }))
  try {
    return await run()
  } finally {
    resetHostForTest()
    installHost(real)
  }
}

const extToolsInitArgs = (name: string) => ['--non-interactive', 'pikg', 'init', '.', '--name', name, '--owner', 'did:bns:alice', '--kind', 'ext-tools', '--source', '.']

async function initExtTools(root: string, name = 'ext-media') {
  const project = join(root, name)
  await Deno.mkdir(project, { recursive: true })
  const { app, io } = extToolsApp(root, project)
  assertEquals(await app.run(extToolsInitArgs(name)), 0, io.stdoutText)
  const envelope = io.takeEnvelope()
  const platform: string = envelope.data.subpackage.source.platform
  return { project, app, io, envelope, platform, payload: join(project, 'payload', platform) }
}

function failedChecks(data: { checks: Array<Record<string, unknown>> }): string[] {
  return data.checks.filter((check) => check.status === 'error').flatMap((check) => (check.errors ?? [check.detail]) as string[])
}

Deno.test('ext-tools packages: init writes a package that doctors, builds, packs and reads back', { ignore: hostHasNoExtToolsPlatform }, async () => {
  const root = await Deno.makeTempDir()
  try {
    const { project, app, io, envelope, platform, payload } = await initExtTools(root)
    assertEquals(envelope.data.app.categories, ['ext_tools'])
    assertEquals(envelope.data.subpackage.key, `ext_tools_${platform.replace('-', '_')}`)
    const manifest = JSON.parse(await Deno.readTextFile(join(project, 'ext-manifest.json')))
    assertEquals(manifest.schema, 'buckyos.ext_tools/1')
    assertEquals(manifest.provides[0].command, 'ext-media')
    assertEquals(await Deno.readTextFile(join(payload, 'ext-manifest.json')), await Deno.readTextFile(join(project, 'ext-manifest.json')))

    assertEquals(await app.run(['pikg', 'doctor']), 0, io.stdoutText)
    let result = io.takeEnvelope()
    assertEquals(result.data.healthy, true, JSON.stringify(result.data.checks))
    const names = result.data.checks.map((check: { name: string }) => check.name)
    assert(names.includes('ext_tools_manifest') && names.includes('ext_tools_payload'), names.join())
    assertEquals(result.data.checks.find((check: { name: string }) => check.name === 'ext_tools_catalog').status, 'skipped')

    assertEquals(await app.run(['pikg', 'build']), 0, io.stdoutText)
    result = io.takeEnvelope()
    const appDoc = JSON.parse(await Deno.readTextFile(join(result.data.dist_dir, 'APPDOC.json')))
    assertEquals(appDoc.app_type, 'ext_tools')
    assertEquals(Object.keys(appDoc.pkg_list), [`ext_tools_${platform.replace('-', '_')}`])
    assertEquals(await app.run(['pikg', 'pack', result.data.dist_dir]), 0, io.stdoutText)
    result = io.takeEnvelope()
    assertEquals(await app.run(['pikg', 'info', result.data.pikg_path]), 0, io.stdoutText)
    result = io.takeEnvelope()
    assertEquals(result.data.app.app_type, 'ext_tools')
    assertEquals(result.data.ext_tools.id, 'ext-media')
    assertEquals(result.data.ext_tools.provides[0].smoke, 'smoke/ext-media.sh')
    assertEquals(result.data.subpackages[0].selector, envelope.data.subpackage.selector)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('ext-tools packages: a Windows host gets a .cmd launcher and a .ps1 smoke, and they doctor, build and pack', async () => {
  const root = await Deno.makeTempDir()
  try {
    await asHost('windows', 'x86_64', async () => {
      const { project, app, io, envelope, platform, payload } = await initExtTools(root)
      assertEquals(platform, 'windows-x86_64')
      assertEquals(envelope.data.subpackage.key, 'ext_tools_windows_x86_64')
      assert((await Deno.stat(join(payload, 'bin', 'ext-media.cmd'))).isFile)
      assert((await Deno.stat(join(payload, 'smoke', 'ext-media.ps1'))).isFile)
      const manifest = JSON.parse(await Deno.readTextFile(join(project, 'ext-manifest.json')))
      assertEquals(manifest.provides[0].smoke, 'smoke/ext-media.sh')

      assertEquals(await app.run(['pikg', 'doctor']), 0, io.stdoutText)
      const doctor = io.takeEnvelope()
      assertEquals(doctor.data.healthy, true, JSON.stringify(failedChecks(doctor.data)))
      assertEquals(await app.run(['pikg', 'build']), 0, io.stdoutText)
      const build = io.takeEnvelope()
      assertEquals(await app.run(['pikg', 'pack', build.data.dist_dir]), 0, io.stdoutText)
      assertEquals(io.takeEnvelope().ok, true)
    })
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('ext-tools packages: init refuses a host that no payload platform covers', async () => {
  const root = await Deno.makeTempDir()
  try {
    await asHost('windows', 'aarch64', async () => {
      const project = join(root, 'ext-media')
      await Deno.mkdir(project)
      const { app, io } = extToolsApp(root, project)
      assert(await app.run(extToolsInitArgs('ext-media')) !== 0, io.stdoutText)
      assertEquals(io.takeEnvelope().error.code, 'UNSUPPORTED_PLATFORM')
    })
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('ext-tools packages: doctor names what a package gets wrong, and build refuses it', { ignore: hostHasNoExtToolsPlatform }, async () => {
  const root = await Deno.makeTempDir()
  try {
    const { project, app, io, payload } = await initExtTools(root)
    const manifestPath = join(project, 'ext-manifest.json')
    const original = JSON.parse(await Deno.readTextFile(manifestPath))
    const writeManifest = async (value: unknown) => {
      const text = `${JSON.stringify(value, null, 2)}\n`
      await Deno.writeTextFile(manifestPath, text)
      await Deno.writeTextFile(join(payload, 'ext-manifest.json'), text)
    }
    const doctor = async () => {
      assertEquals(await app.run(['pikg', 'doctor']), 0, io.stdoutText)
      return io.takeEnvelope().data
    }
    const expectProblem = (data: { healthy: boolean; checks: Array<Record<string, unknown>> }, needle: string) => {
      assertEquals(data.healthy, false)
      assert(failedChecks(data).some((line) => line.includes(needle)), `${needle}: ${JSON.stringify(failedChecks(data))}`)
    }

    // a command with no launcher
    await writeManifest({ ...original, provides: [...original.provides, { command: 'ffmpeg', version_probe: 'ffmpeg -version' }] })
    expectProblem(await doctor(), 'bin/ffmpeg: the launcher of a provided command is missing')
    assertEquals(await app.run(['pikg', 'build']), 6, io.stdoutText)
    const failure = io.takeEnvelope()
    assertEquals(failure.error.code, 'INVALID_PACKAGE')
    assert(String(failure.error.message).includes('bin/ffmpeg'), failure.error.message)

    // the launcher is there but does not run: Windows has no execute bit to check
    await Deno.writeTextFile(join(payload, 'bin', 'ffmpeg'), '#!/bin/sh\nexit 0\n', { mode: 0o644 })
    if (Deno.build.os !== 'windows') {
      await Deno.chmod(join(payload, 'bin', 'ffmpeg'), 0o644)
      expectProblem(await doctor(), 'bin/ffmpeg: the launcher is not executable')
      await Deno.chmod(join(payload, 'bin', 'ffmpeg'), 0o755)
    }
    assertEquals((await doctor()).healthy, true)

    // a launcher that names the machine it was built on
    await Deno.writeTextFile(join(payload, 'bin', 'ffmpeg'), `#!/bin/sh\nexec ${join(project, 'payload', 'x')} "$@"\n`)
    expectProblem(await doctor(), 'on the machine that built it')
    await Deno.writeTextFile(join(payload, 'bin', 'ffmpeg'), '#!/bin/sh\nexec /home/ci/ffmpeg "$@"\n')
    expectProblem(await doctor(), '/home/')
    await Deno.writeTextFile(join(payload, 'bin', 'ffmpeg'), '#!/bin/sh\nexec "$(dirname "$0")/../store/ext-media/ffmpeg" "$@"\n')
    assertEquals((await doctor()).healthy, true)

    // a launcher the manifest does not declare would be a command nothing knows about
    await Deno.writeTextFile(join(payload, 'bin', 'ffplay'), '#!/bin/sh\n', { mode: 0o755 })
    expectProblem(await doctor(), 'bin/ffplay: not in provides')
    await Deno.remove(join(payload, 'bin', 'ffplay'))

    // the smoke script it promises
    await writeManifest({ ...original, provides: [...original.provides, { command: 'ffmpeg', version_probe: 'ffmpeg -version', smoke: 'smoke/ffmpeg.sh' }] })
    expectProblem(await doctor(), Deno.build.os === 'windows' ? 'smoke/ffmpeg.ps1' : 'smoke/ffmpeg.sh')
    await writeManifest({ ...original, provides: [...original.provides, { command: 'ffmpeg', version_probe: 'ffmpeg -version' }] })

    // only its own tree
    await Deno.mkdir(join(payload, 'store', 'pandoc'), { recursive: true })
    await Deno.writeTextFile(join(payload, 'uv-cache'), '')
    let data = await doctor()
    expectProblem(data, 'store/pandoc: a package only writes store/ext-media/')
    expectProblem(data, 'uv-cache: a package only holds')
    await Deno.remove(join(payload, 'store', 'pandoc'))
    await Deno.remove(join(payload, 'uv-cache'))

    // a symlink cannot reach out of the payload
    if (Deno.build.os !== 'windows') {
      await Deno.symlink('/bin/sh', join(payload, 'bin', 'ffmpeg-link'))
      expectProblem(await doctor(), 'bin/ffmpeg-link: a symlink out of the payload')
      await Deno.remove(join(payload, 'bin', 'ffmpeg-link'))
    }

    // a payload copy behind the package's manifest, and an id that is not the App's
    await Deno.writeTextFile(join(payload, 'ext-manifest.json'), `${JSON.stringify(original)}\n`)
    expectProblem(await doctor(), 'differs from the package')
    await writeManifest({ ...original, id: 'other', provides: [...original.provides, { command: 'ffmpeg', version_probe: 'ffmpeg -version' }] })
    expectProblem(await doctor(), 'is not the App name')
    // a command listed twice and a field the format does not have
    await writeManifest({ ...original, provides: [original.provides[0], original.provides[0]], writes: ['/usr/bin'] })
    data = await doctor()
    expectProblem(data, 'listed twice')
    expectProblem(data, 'writes is not a field')
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('ext-tools packages: a catalog answers requires and same-named commands', { ignore: hostHasNoExtToolsPlatform }, async () => {
  const root = await Deno.makeTempDir()
  try {
    const { project, app, io, payload } = await initExtTools(root)
    const catalog = join(root, 'catalog')
    await Deno.mkdir(join(catalog, 'ext-core'), { recursive: true })
    const other = {
      schema: 'buckyos.ext_tools/1', id: 'ext-core', version: '1.0.0', requires: [], conflicts: [],
      provides: [{ command: 'ext-media', version_probe: 'ext-media --version' }], platforms: ['linux-x86_64'],
    }
    await Deno.writeTextFile(join(catalog, 'ext-core', 'ext-manifest.json'), JSON.stringify(other))
    await Deno.writeTextFile(join(catalog, 'Dockerfile'), 'a catalog directory also holds other files')
    await Deno.mkdir(join(catalog, 'not-a-package'))
    const doctor = async () => {
      assertEquals(await app.run(['pikg', 'doctor', '--catalog', catalog]), 0, io.stdoutText)
      return io.takeEnvelope().data
    }
    const manifestPath = join(project, 'ext-manifest.json')
    const writeManifest = async (value: unknown) => {
      const text = `${JSON.stringify(value, null, 2)}\n`
      await Deno.writeTextFile(manifestPath, text)
      await Deno.writeTextFile(join(payload, 'ext-manifest.json'), text)
    }
    const original = JSON.parse(await Deno.readTextFile(manifestPath))

    let data = await doctor()
    assertEquals(data.healthy, false)
    assert(failedChecks(data).some((line) => line.includes('ext-core also provides ext-media')), JSON.stringify(failedChecks(data)))

    // either side saying `conflicts` is enough: the two are never enabled together
    await writeManifest({ ...original, conflicts: ['ext-core'] })
    data = await doctor()
    assertEquals(data.healthy, true, JSON.stringify(failedChecks(data)))
    assertEquals(data.checks.find((check: { name: string }) => check.name === 'ext_tools_catalog').packages, ['ext-core'])

    await writeManifest({ ...original, conflicts: ['ext-core'], requires: [{ id: 'ext-absent', version: '>=1.0' }] })
    data = await doctor()
    assert(failedChecks(data).some((line) => line.includes('requires ext-absent: not in the catalog')), JSON.stringify(failedChecks(data)))
    await writeManifest({ ...original, conflicts: ['ext-core'], requires: [{ id: 'ext-core', version: '>=1.0' }] })
    assertEquals((await doctor()).healthy, true)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('a payload too large to hold is listed from a stream, whatever its chunks', async () => {
  const root = await Deno.makeTempDir()
  try {
    const source = join(root, 'source')
    await Deno.mkdir(join(source, 'bin'), { recursive: true })
    await Deno.writeTextFile(join(source, 'bin', 'tool'), '#!/bin/sh\n', { mode: 0o755 })
    await Deno.writeTextFile(join(source, 'ext-manifest.json'), '{"id":"x"}')
    await Deno.writeFile(join(source, 'blob'), new Uint8Array(3 * 1024 * 1024))
    await Deno.writeFile(join(source, 'empty'), new Uint8Array())
    const tar = join(root, 'payload.tar.gz')
    await createDeterministicTarGz(source, tar)
    const bytes = await Deno.readFile(tar)
    for (const chunkSize of [1, 7, 513, bytes.length]) {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (let offset = 0; offset < bytes.length; offset += chunkSize) controller.enqueue(bytes.subarray(offset, offset + chunkSize))
          controller.close()
        },
      })
      const listing = await listTarGzStream(stream, 16 * 1024 * 1024, (path) => path !== 'blob')
      assertEquals([...listing.files.keys()].sort(), ['bin/tool', 'blob', 'empty', 'ext-manifest.json'])
      assertEquals(listing.files.get('bin/tool')?.executable, Deno.build.os !== 'windows')
      assertEquals(listing.files.get('blob')?.size, 3 * 1024 * 1024)
      assertEquals(new TextDecoder().decode(listing.captured.get('ext-manifest.json')), '{"id":"x"}')
      assertEquals(listing.captured.has('blob'), false)
      assertEquals(listing.captured.get('empty')?.length, 0)
      assert(listing.directories.has('bin'))
    }
    const limited = new Response(bytes).body!
    await assertRejects(() => listTarGzStream(limited, 1024, () => false))
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('an ext_tools AppDoc carries only its platform payloads', () => {
  const objid = `pkg:${'0'.repeat(64)}`
  const appDoc: Record<string, unknown> = {
    schema_version: 1, doc_type: 'app', did: 'did:bns:ext-core.alice', name: 'ext-core', version: '1.0.0', app_type: 'ext_tools', owner: 'did:bns:alice',
    controller: 'did:bns:alice', author: 'did:bns:alice', show_name: 'ext-core', selector_type: 'single', categories: ['ext_tools'],
    create_time: 1, last_update_time: 1, exp: 2, service_config_tips: {},
    pkg_list: { ext_tools_linux_x86_64: { pkg_objid: objid }, ext_tools_darwin_arm64: { pkg_objid: objid } },
  }
  validateAppDocShape(appDoc)
  const refused = (pkgList: unknown) => {
    try {
      validateAppDocShape({ ...appDoc, pkg_list: pkgList })
    } catch {
      return true
    }
    return false
  }
  assert(refused({ ext_tools_linux_x86_64: { pkg_objid: objid }, web: { pkg_objid: objid } }), 'another sub package')
  assert(refused({ ext_tools_windows_aarch64: { pkg_objid: objid } }), 'a platform that does not exist')
  let strayRefused = false
  try {
    validateAppDocShape({ ...appDoc, app_type: 'web', categories: ['web'], pkg_list: { web: { pkg_objid: objid }, ext_tools_linux_x86_64: { pkg_objid: objid } } })
  } catch {
    strayRefused = true
  }
  assert(strayRefused, 'a payload of an extension package in another App')
})

Deno.test('an aiws AppDoc carries exactly the aiws sub package', () => {
  const appDoc: Record<string, unknown> = {
    schema_version: 1, doc_type: 'app', did: 'did:bns:kpi.alice', name: 'kpi', version: '0.1.0', app_type: 'aiws', owner: 'did:bns:alice',
    controller: 'did:bns:alice', author: 'did:bns:alice', show_name: 'kpi', selector_type: 'single', categories: ['aiws'],
    create_time: 1, last_update_time: 1, exp: 2, service_config_tips: {}, permissions: [],
    pkg_list: { aiws: { pkg_objid: `pkg:${'0'.repeat(64)}` } },
  }
  validateAppDocShape(appDoc)
  appDoc.pkg_list = { aiws: { pkg_objid: `pkg:${'0'.repeat(64)}` }, web: { pkg_objid: `pkg:${'1'.repeat(64)}` } }
  let failed = false
  try {
    validateAppDocShape(appDoc)
  } catch {
    failed = true
  }
  assert(failed, 'an aiws package with another sub package must be refused')
})

Deno.test('ext-tools packages: a standard command cannot be provided, and a Windows payload smokes with .ps1', async () => {
  const { extToolsManifestErrors, extToolsPayloadErrors } = await import('../modules/pikg_protocol.ts')
  const manifest = {
    schema: 'buckyos.ext_tools/1', id: 'ext-x', version: '1.0.0', requires: [], conflicts: [],
    provides: [{ command: 'xagent', version_probe: 'xagent --version' }], platforms: ['linux-x86_64'],
  }
  assert(extToolsManifestErrors(manifest).some((error: string) => error.includes('standard command')))
  const windows = { ...manifest, provides: [{ command: 'tool', version_probe: 'tool -v', smoke: 'smoke/tool.sh' }], platforms: ['windows-x86_64'] }
  const tree = (files: string[]) => ({ files: new Map(files.map((path) => [path, { executable: false }])), directories: new Set<string>(), launchers: new Map() })
  assertEquals(extToolsPayloadErrors(windows, 'windows-x86_64', tree(['ext-manifest.json', 'bin/tool.cmd', 'smoke/tool.ps1'])), [])
  assert(extToolsPayloadErrors(windows, 'windows-x86_64', tree(['ext-manifest.json', 'bin/tool.cmd', 'smoke/tool.sh'])).some((error: string) => error.includes('smoke/tool.ps1')))
})

const onlineManifest = () => ({
  schema: 'buckyos.ext_tools/1', id: 'ext-x', version: '1.0.0', requires: [], conflicts: [],
  provides: [{ command: 'tool', version_probe: 'tool -v' }, { command: 'browse', version_probe: 'browse --version', smoke: 'smoke/browse.sh', needs: ['chromium'] }],
  platforms: ['linux-x86_64'],
  online: [{
    id: 'chromium', version: '159.0.8154.6', desc: 'A browser', license: "The upstream's", auto: true,
    platforms: {
      'linux-x86_64': {
        url: 'https://storage.googleapis.com/chrome-for-testing-public/159.0.8154.6/linux64/chrome-linux64.zip',
        sha256: 'ab'.repeat(32), size_bytes: 170_000_000, format: 'zip', into: 'chromium-1255',
        rename: [['chromium-1255/chrome-linux64/chrome', 'chromium-1255/chrome-linux64/chrome-bin']] as Array<[string, string]>,
        overlay: 'online/chromium',
      },
    },
  }],
})

Deno.test('ext-tools packages: an online item names an https archive of the upstream and stays inside its directory', async () => {
  const { extToolsManifestErrors, extToolsPayloadErrors } = await import('../modules/pikg_protocol.ts')
  assertEquals(extToolsManifestErrors(onlineManifest()), [])
  // A package of online items only, like the font package: no command, no bin/.
  const fonts = { ...onlineManifest(), provides: [] }
  assertEquals(extToolsManifestErrors(fonts), [])
  assertEquals(extToolsPayloadErrors(fonts, 'linux-x86_64', { files: new Map([['ext-manifest.json', { executable: false }]]), directories: new Set(['online', 'online/chromium']), launchers: new Map() }), [])
  assert(extToolsManifestErrors({ ...fonts, online: [] }).some((error: string) => error.includes('provides commands or declares online items')))
  // deno-lint-ignore no-explicit-any
  const source = (manifest: any) => manifest.online[0].platforms['linux-x86_64']
  // deno-lint-ignore no-explicit-any
  const changes: Array<[string, (manifest: any) => void]> = [
    ['must be lowercase', (m) => { m.online[0].id = 'Chromium' }],
    ['listed twice', (m) => { m.online.push(structuredClone(m.online[0])) }],
    ['version must be', (m) => { m.online[0].version = '1 2' }],
    ['platforms must not be empty', (m) => { m.online[0].platforms = {} }],
    ['is not a platform of the package', (m) => { m.online[0].platforms['darwin-arm64'] = source(m) }],
    ['mirror is not a field', (m) => { source(m).mirror = 'https://mirror.example/chrome.zip' }],
    ['must be an https address', (m) => { source(m).url = 'http://storage.googleapis.com/chrome.zip' }],
    ['must be an https address', (m) => { source(m).url = 'file:///etc/passwd' }],
    ['must be an https address', (m) => { source(m).url = 'https://' }],
    ['sha256 must be 64 hex digits', (m) => { source(m).sha256 = 'abc' }],
    ['sha256 must be 64 hex digits', (m) => { source(m).sha256 = 'zz'.repeat(32) }],
    ['size_bytes must be', (m) => { source(m).size_bytes = 0 }],
    ['must be zip or tar.gz', (m) => { source(m).format = '7z' }],
    ['into must be', (m) => { source(m).into = '../outside' }],
    ['into must be', (m) => { source(m).into = '/abs' }],
    ['rename must be', (m) => { source(m).rename = [['a', '../b']] }],
    ['rename must be', (m) => { source(m).rename = [['a', 'a']] }],
    ['rename must be', (m) => { source(m).rename = [['a']] }],
    ['overlay must be online/chromium', (m) => { source(m).overlay = 'store/ext-x/overlay' }],
    ['overlay must be online/chromium', (m) => { source(m).overlay = 'online/chromium/../other' }],
    ['overlay must be online/chromium', (m) => { source(m).overlay = 'online/chromium-other' }],
    ['needs firefox, which is not an online item', (m) => { m.provides[1].needs = ['firefox'] }],
    ['needs an online item twice', (m) => { m.provides[1].needs = ['chromium', 'chromium'] }],
    ['must list online items by id', (m) => { m.provides[1].needs = 'chromium' }],
    ['need is not a field of browse', (m) => { m.provides[1].need = ['chromium'] }],
    ['online must be a list', (m) => { m.online = {} }],
  ]
  for (const [needle, change] of changes) {
    const manifest = onlineManifest()
    change(manifest)
    const errors = extToolsManifestErrors(manifest)
    assert(errors.some((error: string) => error.includes(needle)), `${needle}: ${JSON.stringify(errors)}`)
  }

  const tree = (files: string[], directories: string[] = []) => ({
    files: new Map(files.map((path) => [path, { executable: true }])), directories: new Set(directories), launchers: new Map(),
  })
  const files = ['ext-manifest.json', 'bin/tool', 'bin/browse', 'smoke/browse.sh']
  const manifest = onlineManifest()
  assertEquals(extToolsPayloadErrors(manifest, 'linux-x86_64', tree(files)), ['online/chromium: the overlay of online item chromium is missing'])
  assertEquals(extToolsPayloadErrors(manifest, 'linux-x86_64', tree(files, ['online', 'online/chromium'])), [])
  assertEquals(extToolsPayloadErrors(manifest, 'linux-x86_64', tree([...files, 'online/chromium/chromium-1255/INSTALLATION_COMPLETE'])), [])
  assertEquals(
    extToolsPayloadErrors(manifest, 'linux-x86_64', tree([...files, 'online/chromium/marker', 'online/firefox/marker'])),
    ['online/firefox/marker: not an online item of the package'],
  )
})

Deno.test('ext-tools packages: a package with an online item doctors, builds, packs and reads back', { ignore: hostHasNoExtToolsPlatform }, async () => {
  const root = await Deno.makeTempDir()
  try {
    const { project, app, io, platform, payload } = await initExtTools(root)
    const manifestPath = join(project, 'ext-manifest.json')
    const manifest = JSON.parse(await Deno.readTextFile(manifestPath))
    const item = onlineManifest().online[0]
    manifest.online = [{ ...item, platforms: { [platform]: item.platforms['linux-x86_64'] } }]
    manifest.provides[0].needs = ['chromium']
    const text = `${JSON.stringify(manifest, null, 2)}\n`
    await Deno.writeTextFile(manifestPath, text)
    await Deno.writeTextFile(join(payload, 'ext-manifest.json'), text)

    assertEquals(await app.run(['pikg', 'doctor']), 0, io.stdoutText)
    let result = io.takeEnvelope()
    assertEquals(result.data.healthy, false)
    assert(failedChecks(result.data).some((line) => line.includes('the overlay of online item chromium is missing')), JSON.stringify(failedChecks(result.data)))
    assertEquals(await app.run(['pikg', 'build']), 6, io.stdoutText)
    assert(String(io.takeEnvelope().error.message).includes('overlay of online item chromium'))

    await Deno.mkdir(join(payload, 'online', 'chromium', 'chromium-1255'), { recursive: true })
    await Deno.writeTextFile(join(payload, 'online', 'chromium', 'chromium-1255', 'INSTALLATION_COMPLETE'), '')
    assertEquals(await app.run(['pikg', 'doctor']), 0, io.stdoutText)
    result = io.takeEnvelope()
    assertEquals(result.data.healthy, true, JSON.stringify(result.data.checks))

    assertEquals(await app.run(['pikg', 'build']), 0, io.stdoutText)
    result = io.takeEnvelope()
    assertEquals(await app.run(['pikg', 'pack', result.data.dist_dir]), 0, io.stdoutText)
    result = io.takeEnvelope()
    assertEquals(await app.run(['pikg', 'info', result.data.pikg_path]), 0, io.stdoutText)
    result = io.takeEnvelope()
    assertEquals(result.data.ext_tools.online[0].id, 'chromium')
    assertEquals(result.data.ext_tools.online[0].platforms[platform].overlay, 'online/chromium')
    assertEquals(result.data.ext_tools.provides[0].needs, ['chromium'])
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('agent-skills packages: init writes a skill in the directory layout, doctor lints the source', async () => {
  const root = await Deno.makeTempDir()
  try {
    const project = join(root, 'hello-skills')
    await Deno.mkdir(project)
    const io = new CaptureStdio()
    const app = new BuckyOSToolApplication({
      cwd: project,
      homeDir: join(root, 'home'),
      environment: { HOME: join(root, 'home') },
      stdio: io,
      pikg: { now: () => 1_800_000_000 },
    })
    const init = ['--non-interactive', 'pikg', 'init', '.', '--owner', 'did:bns:root', '--kind', 'agent-skills', '--source', './skills']
    assertEquals(await app.run(init), 0, io.stdoutText)
    assertEquals(io.takeEnvelope().data.subpackage.source.skeleton, true)
    const skills = join(project, 'skills')
    const skeleton = await Deno.readTextFile(join(skills, 'cmd_skills', 'hello_skills', 'SKILL.md'))
    assert(skeleton.startsWith('---\nname: hello_skills\n'))
    assert(skeleton.includes('A skill is text only') && !skeleton.includes('tools/'), skeleton)
    assertEquals([...Deno.readDirSync(skills)].map((entry) => entry.name), ['cmd_skills'])
    const lint = async () => {
      assertEquals(await app.run(['pikg', 'doctor']), 0, io.stdoutText)
      const data = io.takeEnvelope().data
      const check = data.checks.find((item: { name: string }) => item.name === 'skill_lint')
      return { healthy: data.healthy as boolean, check }
    }
    let result = await lint()
    assertEquals([result.healthy, result.check.status, result.check.warnings], [true, 'ok', []], JSON.stringify(result.check))
    assertEquals(result.check.skills, [{ kind: 'work', name: 'hello_skills', scope: 'work', size: result.check.skills[0].size, commands: [] }])
    assert(/^sha256:[0-9a-f]{64}$/.test(result.check.digest), JSON.stringify(result.check))

    // Warnings do not fail the doctor.
    await Deno.mkdir(join(skills, 'plan_skills', 'plan_hello'), { recursive: true })
    await Deno.writeTextFile(join(skills, 'plan_skills', 'plan_hello', 'SKILL.md'), '---\ndescription: p\n---\nRun `agent-session create-worksession`.\n')
    await Deno.writeTextFile(join(skills, 'cmd_skills', 'hello_skills', 'SKILL.md'), '---\ndescription: d\nscope: ui\n---\n```sh\nffmpeg -i a b\n```\n')
    await Deno.writeTextFile(join(skills, 'README.md'), 'not a skill file')
    result = await lint()
    assertEquals([result.healthy, result.check.status], [true, 'ok'])
    assertEquals(result.check.warnings.map((finding: { code: string }) => finding.code), ['undeclared_commands', 'plan_depends_on_commands', 'ui_scope'])
    assertEquals(result.check.ignored_files, ['README.md'])
    assertEquals(await app.run(['pikg', 'build']), 0, io.stdoutText)
    io.takeEnvelope()

    // What the Agent would refuse does.
    await Deno.writeTextFile(join(skills, 'goal_skills.md'), 'ignored: not in a skill directory')
    await Deno.mkdir(join(skills, 'goal_skills'))
    await Deno.writeTextFile(join(skills, 'goal_skills', 'flat.md'), 'flat')
    result = await lint()
    assertEquals([result.healthy, result.check.status], [false, 'error'])
    assert(result.check.detail.includes('move it to goal_skills/flat/SKILL.md'), result.check.detail)
    await Deno.remove(join(skills, 'goal_skills'), { recursive: true })
    await Deno.mkdir(join(skills, 'tools', 'hello_skills', 'bin'), { recursive: true })
    await Deno.writeTextFile(join(skills, 'tools', 'hello_skills', 'bin', 'hello'), '#!/bin/sh\necho hi\n')
    result = await lint()
    assertEquals([result.healthy, result.check.status, 'digest' in result.check], [false, 'error', false])
    assert(result.check.detail.startsWith('`tools/hello_skills/bin/hello`: a skill is text only and brings no command or install script'), result.check.detail)
    await Deno.remove(join(skills, 'tools'), { recursive: true })
    await Deno.writeFile(join(skills, 'cmd_skills', 'hello_skills', 'references.bin'), new Uint8Array([1]))
    result = await lint()
    assert(result.check.detail.includes('is not a skill file'), result.check.detail)
    await Deno.remove(join(skills, 'cmd_skills', 'hello_skills', 'references.bin'))
    await Deno.mkdir(join(skills, 'cmd_skills', 'hello_skills', 'references'))
    await Deno.writeFile(join(skills, 'cmd_skills', 'hello_skills', 'references', 'logo.png'), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff]))
    result = await lint()
    assertEquals(result.check.detail, 'cmd_skills/hello_skills/references/logo.png is not UTF-8 text: a skill is text only')
    await Deno.remove(join(skills, 'cmd_skills', 'hello_skills', 'references'), { recursive: true })
    await Deno.writeTextFile(join(skills, 'plan_skills', 'plan_hello', 'SKILL.md'), '---\ncommands: ffmpeg\n---\nx')
    result = await lint()
    assertEquals(result.check.status, 'error')
    assert(result.check.detail.includes('a plan skill declares no `commands`'), result.check.detail)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

function pikgApp(root: string, project: string, io: CaptureStdio) {
  return new BuckyOSToolApplication({
    cwd: project,
    homeDir: join(root, 'home'),
    environment: { HOME: join(root, 'home') },
    stdio: io,
    pikg: { now: () => 1_800_000_000 },
    createAuthentication: () => {
      throw new Error('PIKG must not create authentication')
    },
  })
}

Deno.test('M11: a build or a pack carrying skills stops on what the Agent would refuse', async () => {
  const root = await Deno.makeTempDir()
  try {
    const project = join(root, 'lint-skills')
    await Deno.mkdir(project)
    const io = new CaptureStdio()
    const app = pikgApp(root, project, io)
    assertEquals(await app.run(['--non-interactive', 'pikg', 'init', '.', '--owner', 'did:bns:root', '--kind', 'agent-skills', '--source', './skills']), 0)
    io.takeEnvelope()
    await Deno.mkdir(join(project, 'skills', 'tools', 'x'), { recursive: true })
    await Deno.writeTextFile(join(project, 'skills', 'tools', 'x', 'run.sh'), '#!/bin/sh\n')
    assertEquals(await app.run(['pikg', 'build']), 6, io.stdoutText)
    let envelope = io.takeEnvelope()
    assertEquals([envelope.error.code, envelope.error.details.sub_package], ['SKILL_LINT_FAILED', 'agent_skills'])
    await Deno.remove(join(project, 'skills', 'tools'), { recursive: true })
    assertEquals(await app.run(['pikg', 'build']), 0, io.stdoutText)
    envelope = io.takeEnvelope()
    assertEquals(await app.run(['pikg', 'pack', envelope.data.dist_dir]), 0, io.stdoutText)
    io.takeEnvelope()
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('XA5: init --kind agent scaffolds an Agent template that builds, packs and lints its skills', async () => {
  const root = await Deno.makeTempDir()
  try {
    const project = join(root, 'helper')
    await Deno.mkdir(project)
    const io = new CaptureStdio()
    const app = pikgApp(root, project, io)
    assertEquals(await app.run(['--non-interactive', 'pikg', 'init', '.', '--owner', 'did:bns:alice', '--kind', 'agent', '--source', './agent']), 0, io.stdoutText)
    const init = io.takeEnvelope().data
    assertEquals([init.subpackage.key, init.subpackage.source.skeleton, init.app.categories], ['agent', true, ['agent']])
    assertEquals(init.app.service_config_tips.service_endpoints.www.inner_port, 4060)
    for (const file of ['agent.toml', 'role.md', join('behaviors', 'chat.toml')]) {
      assert((await Deno.stat(join(project, 'agent', file))).isFile, file)
    }
    await assertRejects(() => Deno.stat(join(project, 'agent', 'self.md')))
    assert((await Deno.readTextFile(join(project, 'agent', 'agent.toml'))).includes('default_behavior = "chat"'))
    assertEquals(await app.run(['pikg', 'build']), 0, io.stdoutText)
    const built = io.takeEnvelope().data
    assertEquals(await app.run(['pikg', 'pack', built.dist_dir]), 0, io.stdoutText)
    const packed = io.takeEnvelope().data
    assertEquals(await app.run(['pikg', 'info', packed.pikg_path]), 0, io.stdoutText)
    assertEquals(io.takeEnvelope().data.app.app_type, 'agent')

    await Deno.writeTextFile(join(project, 'agent', 'cmd_skills', 'loose.md'), 'a flat manual is no skill\n')
    assertEquals(await app.run(['pikg', 'build']), 6, io.stdoutText)
    const envelope = io.takeEnvelope()
    assertEquals([envelope.error.code, envelope.error.details.sub_package], ['SKILL_LINT_FAILED', 'agent'])
    assert(String(envelope.error.message).includes('cmd_skills/loose/SKILL.md'), envelope.error.message)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('P3: an aiws sub package in dir form builds objects and chunks that pikg info checks', async () => {
  const root = await Deno.makeTempDir()
  try {
    const project = join(root, 'assets')
    await Deno.mkdir(project)
    const io = new CaptureStdio()
    const app = pikgApp(root, project, io)
    assertEquals(await app.run(['--non-interactive', 'pikg', 'init', '.', '--owner', 'did:bns:alice', '--kind', 'aiws-controls', '--source', './aiws']), 0)
    io.takeEnvelope()
    const metaPath = join(project, 'dapp_meta', 'pikg.json')
    const meta = JSON.parse(await Deno.readTextFile(metaPath))
    meta.sub_pkgs.aiws.format = 'zip'
    await Deno.writeTextFile(metaPath, JSON.stringify(meta))
    assertEquals(await app.run(['pikg', 'build']), 2)
    assertEquals(io.takeEnvelope().error.code, 'SCHEMA_VALIDATION_FAILED')
    meta.sub_pkgs.aiws.format = 'dir'
    await Deno.writeTextFile(metaPath, JSON.stringify(meta))
    assertEquals(await app.run(['pikg', 'build']), 0, io.stdoutText)
    const built = io.takeEnvelope().data
    assertEquals(built.subpackages[0].format, 'dir')
    assert(String(built.subpackages[0].digest).startsWith('cydir:'))
    const dist = [...Deno.readDirSync(built.dist_dir)].map((entry) => entry.name).sort()
    assert(dist.includes('aiws.dir.json') && dist.includes('aiws.dir.chunks') && !dist.includes('aiws.tar.gz'), dist.join())
    assertEquals(await app.run(['pikg', 'pack', built.dist_dir]), 0, io.stdoutText)
    const packed = io.takeEnvelope().data
    assertEquals(await app.run(['pikg', 'info', packed.pikg_path]), 0, io.stdoutText)
    const info = io.takeEnvelope().data
    assertEquals(info.subpackages[0].payload.format, 'dir')
    assertEquals(info.subpackages[0].payload.digest, built.subpackages[0].digest)
    assertEquals(info.subpackages[0].dir.files, 4)
    assertEquals(info.aiws.controls.length, 1)
    assertEquals(info.attached_objects, [])

    const chunks = join(built.dist_dir, 'aiws.dir.chunks')
    const bytes = await Deno.readFile(chunks)
    bytes[0] ^= 1
    await Deno.writeFile(chunks, bytes)
    assertEquals(await app.run(['pikg', 'pack', built.dist_dir]), 6)
    io.takeEnvelope()

    const web = join(root, 'site')
    await Deno.mkdir(join(web, 'dist'), { recursive: true })
    await Deno.writeTextFile(join(web, 'dist', 'index.html'), '<p>x</p>')
    const webApp = pikgApp(root, web, io)
    assertEquals(await webApp.run(['--non-interactive', 'pikg', 'init', '.', '--owner', 'did:bns:alice', '--kind', 'static-web', '--source', './dist']), 0)
    io.takeEnvelope()
    const webMetaPath = join(web, 'dapp_meta', 'pikg.json')
    const webMeta = JSON.parse(await Deno.readTextFile(webMetaPath))
    webMeta.sub_pkgs.web.format = 'dir'
    await Deno.writeTextFile(webMetaPath, JSON.stringify(webMeta))
    assertEquals(await webApp.run(['pikg', 'build']), 2)
    assertEquals(io.takeEnvelope().error.code, 'DIR_FORMAT_NOT_ALLOWED')
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('G1/G2: pikg sign writes a verified APPDOC.jwt and keeps the AppDoc Object ID', async () => {
  const root = await Deno.makeTempDir()
  try {
    const project = join(root, 'signed')
    await Deno.mkdir(join(project, 'dist'), { recursive: true })
    await Deno.writeTextFile(join(project, 'dist', 'index.html'), '<p>signed</p>')
    const io = new CaptureStdio()
    const app = pikgApp(root, project, io)
    assertEquals(await app.run(['--non-interactive', 'pikg', 'init', '.', '--owner', 'did:bns:alice', '--kind', 'static-web', '--source', './dist']), 0)
    io.takeEnvelope()
    assertEquals(await app.run(['pikg', 'build']), 0)
    const built = io.takeEnvelope().data
    assertEquals(await app.run(['pikg', 'pack', built.dist_dir]), 0)
    const packed = io.takeEnvelope().data

    assertEquals(await app.run(['--non-interactive', 'pikg', 'sign', packed.pikg_path]), 3, io.stdoutText)
    assertEquals(io.takeEnvelope().error.code, 'IDENTITY_NOT_FOUND')
    assertEquals(await app.run(['pikg', 'sign', packed.pikg_path, '--did', 'did:bns:alice']), 2)
    assertEquals(io.takeEnvelope().error.code, 'ARGUMENT_CONFLICT')

    const keyPath = join(project, 'publisher.pem')
    const { privateKeyPem, publicKeyJwk } = await namelib.generateEd25519KeyPair()
    await Deno.writeTextFile(keyPath, privateKeyPem)
    const out = join(project, 'signed.pikg')
    assertEquals(await app.run(['pikg', 'sign', packed.pikg_path, '--key', keyPath, '--did', 'did:bns:alice', '--out', out]), 0, io.stdoutText)
    const signed = io.takeEnvelope().data
    assertEquals(signed.app_doc_object_id, packed.app_doc_object_id)
    assert(signed.pikg_digest !== packed.pikg_digest)
    assertEquals(signed.signature, { signer_did: 'did:bns:alice', public_key: publicKeyJwk.x })
    assertEquals(await app.run(['pikg', 'info', out]), 0, io.stdoutText)
    const info = io.takeEnvelope().data
    assertEquals([info.app_doc_form, info.signature_validation, info.signature.signer_did], ['both', 'verified', 'did:bns:alice'])
    assertEquals(info.app.app_doc_object_id, packed.app_doc_object_id)

    const other = await namelib.generateEd25519KeyPair()
    await Deno.writeTextFile(keyPath, other.privateKeyPem)
    assertEquals(await app.run(['pikg', 'sign', out, '--key', keyPath, '--did', 'did:bns:bob']), 0, io.stdoutText)
    assertEquals(io.takeEnvelope().data.signature.signer_did, 'did:bns:bob')

    const original = await Deno.readFile(out)
    const text = new TextDecoder('latin1').decode(original)
    const at = text.indexOf('eyJ', text.indexOf('APPDOC.jwt'))
    const lastDot = text.indexOf('.', text.indexOf('.', at) + 1)
    const tampered = original.slice()
    tampered[lastDot + 10] = tampered[lastDot + 10] === 0x41 ? 0x42 : 0x41
    await Deno.writeFile(join(project, 'tampered.pikg'), tampered)
    assertEquals(await app.run(['pikg', 'info', join(project, 'tampered.pikg')]), 6)
    const refused = io.takeEnvelope().error
    assertEquals(refused.code, 'INVALID_PACKAGE')
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

/** An Agent's runtime: no identity of its own, a session token and the Zone's endpoint in the environment; the Control
 * Panel signs with the calling Agent's key (kept in the Zone). */
function agentSignApp(root: string, project: string, io: CaptureStdio, answer: (params: Record<string, unknown>) => Promise<unknown>) {
  const calls: Array<{ service: string; method: string; params: Record<string, unknown> }> = []
  const principal = { id: 'alice', appId: 'writer.alice.example', authentication: 'environment' as const }
  const app = new BuckyOSToolApplication({
    cwd: project,
    homeDir: join(root, 'home'),
    environment: { HOME: join(root, 'home'), BUCKYOS_APPCLIENT_SESSION_TOKEN: 'agent-runtime-token', BUCKYOS_TOOL_ENDPOINT: 'https://alice.example' },
    stdio: io,
    pikg: { now: () => 1_800_000_000 },
    createAuthentication: (config) => {
      const session = { token: 'agent-runtime-token', claims: { exp: 4_000_000_000 }, renewable: false, principal }
      return {
        config,
        connect: () => Promise.resolve(session),
        ensureValid: () => Promise.resolve(session),
        reconnect: () => Promise.resolve(session),
        current: () => session,
        status: () => ({ authenticated: true }),
      }
    },
    runtime: { initialize: () => Promise.resolve({ zone: 'alice.example', endpoint: 'https://alice.example', defaultProtocol: 'https://' }) },
    createClients: () => ({
      call: async <T>(service: string, method: string, params: Record<string, unknown>) => {
        calls.push({ service, method, params })
        return await answer(params) as T
      },
    }),
  })
  return { app, calls }
}

Deno.test('R7: an Agent signs its package through the Zone with its own key, and the reader verifies it', async () => {
  const root = await Deno.makeTempDir()
  try {
    const project = join(root, 'garden')
    await Deno.mkdir(join(project, 'dist'), { recursive: true })
    await Deno.writeTextFile(join(project, 'dist', 'index.html'), '<p>garden</p>')
    const io = new CaptureStdio()
    const local = pikgApp(root, project, io)
    assertEquals(await local.run(['--non-interactive', 'pikg', 'init', '.', '--owner', 'did:bns:alice', '--kind', 'static-web', '--source', './dist']), 0)
    io.takeEnvelope()
    assertEquals(await local.run(['pikg', 'build']), 0)
    const built = io.takeEnvelope().data
    assertEquals(await local.run(['pikg', 'pack', built.dist_dir]), 0)
    const packed = io.takeEnvelope().data

    const agentDid = 'did:web:writer.alice.example'
    const agentKey = await namelib.generateEd25519KeyPair()
    const otherKey = await namelib.generateEd25519KeyPair()
    // the server side: the calling Agent's own key, whatever the request says
    const { app, calls } = agentSignApp(root, project, io, async (params) => ({
      jwt: await pikg.signAppDoc(params.app_doc as Record<string, unknown>, agentKey.privateKeyPem, agentDid),
      signer_did: agentDid,
      public_key: agentKey.publicKeyJwk.x,
    }))
    assertEquals(await app.run(['pikg', 'sign', packed.pikg_path, '--as-agent', '--key', 'k.pem']), 2)
    assertEquals(io.takeEnvelope().error.code, 'ARGUMENT_CONFLICT')
    const out = join(project, 'garden.signed.pikg')
    assertEquals(await app.run(['pikg', 'sign', packed.pikg_path, '--as-agent', '--out', out]), 0, io.stdoutText)
    const signed = io.takeEnvelope().data
    assertEquals(calls.map((call) => [call.service, call.method]), [['control-panel', 'agent.sign_app_doc']])
    assertEquals(Object.keys(calls[0].params), ['app_doc'], 'the Agent names no key and no signer')
    assertEquals(signed.signature, { signer_did: agentDid, public_key: agentKey.publicKeyJwk.x })
    assertEquals(signed.signer_source, 'agent')
    assertEquals(signed.app_doc_object_id, packed.app_doc_object_id)
    assertEquals(await local.run(['pikg', 'info', out]), 0, io.stdoutText)
    const info = io.takeEnvelope().data
    assertEquals([info.signature_validation, info.signature.signer_did, info.signature.public_key], ['verified', agentDid, agentKey.publicKeyJwk.x])
    const bytes = await Deno.readFile(out)
    const read = await pikg.inspectPikgBytes(bytes)
    assertEquals(read.signature, { signer_did: agentDid, public_key: agentKey.publicKeyJwk.x })

    // no identity here and a session in the environment: the Agent's signature without the flag
    assertEquals(await app.run(['pikg', 'sign', packed.pikg_path, '--out', join(project, 'auto.pikg')]), 0, io.stdoutText)
    assertEquals(io.takeEnvelope().data.signature.signer_did, agentDid)
    assertEquals(calls.length, 2)

    // an answer that does not read back as the Agent's signature is refused
    const lying = agentSignApp(root, project, io, async (params) => ({
      jwt: await pikg.signAppDoc(params.app_doc as Record<string, unknown>, otherKey.privateKeyPem, agentDid),
      signer_did: agentDid,
      public_key: agentKey.publicKeyJwk.x,
    }))
    assertEquals(await lying.app.run(['pikg', 'sign', packed.pikg_path, '--as-agent', '--out', join(project, 'lie.pikg')]), 6)
    assertEquals(io.takeEnvelope().error.code, 'INVALID_PACKAGE')
    // the Zone refuses a read-only Agent (or a session that is not an Agent's)
    const refused = agentSignApp(root, project, io, () => Promise.reject(new Error('No permission:agent.sign_app_doc: the read-only Agent did:web:reader.alice.example signs and installs no package')))
    assertEquals(await refused.app.run(['pikg', 'sign', packed.pikg_path, '--as-agent']), 4)
    assertEquals(io.takeEnvelope().error.code, 'PERMISSION_DENIED')
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('R7: the APPDOC.jwt the Rust signer writes (agent.sign_app_doc) reads in TypeScript', async () => {
  const fixtures = resolve(Deno.cwd(), '..', '..', 'buckyos', 'doc', 'fixtures')
  let jwt: string
  try {
    jwt = (await Deno.readTextFile(join(fixtures, 'appdoc-v1.jwt'))).trim()
  } catch {
    console.warn(`skipped: no ${fixtures}`)
    return
  }
  const appDoc = JSON.parse(await Deno.readTextFile(join(fixtures, 'appdoc-v1.json')))
  const { claims, signature } = await pikg.verifyAppDocJwt(jwt)
  assertEquals(appDocObjectId(claims), appDocObjectId(appDoc))
  assertEquals(signature, {
    signer_did: appDoc.controller,
    public_key: (await Deno.readTextFile(join(fixtures, 'appdoc-v1.verifying-key'))).trim(),
  })
})

Deno.test('the SDK reader works on bytes and Blobs and reports the MIME type of .pikg', async () => {
  const { mediaTypeFromExtension } = await import('../../src/content_mime.ts')
  assertEquals(mediaTypeFromExtension('pikg'), pikg.PIKG_MEDIA_TYPE)
  assertEquals(pikg.PIKG_MEDIA_TYPE, 'application/vnd.buckyos.pikg+zip')
  let failure: unknown
  try {
    await pikg.inspectPikgBytes(new TextEncoder().encode('not a zip at all, but long enough'))
  } catch (error) {
    failure = error
  }
  assert(pikg.isPikgError(failure))
  assertEquals((failure as { stage: string }).stage, 'container')
})

Deno.test('P1: a file beyond 32 MiB is a chunk list in its closure, and a walk reads it back', () => {
  const sha = (fill: string) => fill.repeat(64)
  const big = pikg.mixChunkId(pikg.DIR_CHUNK_SIZE, sha('a'))
  const tail = pikg.mixChunkId(10, sha('b'))
  const small = pikg.mixChunkId(3, sha('c'))
  const closure = pikg.buildDirClosure('assets', [
    { path: 'video/clip.mp4', size: pikg.DIR_CHUNK_SIZE + 10, chunks: [big, tail] },
    { path: 'a.txt', size: 3, chunks: [small] },
    { path: 'empty', size: 0, chunks: [] },
  ], ['video', 'more'])
  const lists = [...closure.objects.keys()].filter((id) => id.startsWith('clist:'))
  assertEquals(lists.length, 1)
  assertEquals(closure.objects.get(lists[0]), [big, tail])
  assertEquals(pikg.namedObjectId('clist', [big, tail]), lists[0])
  const walk = pikg.walkDirClosure(closure.root, closure.objects)
  assertEquals(walk.totalSize, pikg.DIR_CHUNK_SIZE + 13)
  assertEquals(walk.files.map((file: { path: string }) => file.path).sort(), ['a.txt', 'empty', 'video/clip.mp4'])
  assertEquals([...walk.chunks.keys()].sort(), [big, small, tail].sort())
  assertEquals(walk.directories.sort(), ['more', 'video'])
  const broken = new Map(closure.objects)
  broken.delete(lists[0])
  let failure: unknown
  try {
    pikg.walkDirClosure(closure.root, broken)
  } catch (error) {
    failure = error
  }
  assertEquals((failure as { stage?: string }).stage, 'dir')
})

Deno.test('M8: pikg doctor runs the Agent Loader checks on an Agent package, and skips them without a Loader', async () => {
  const root = await Deno.makeTempDir()
  const real = getHost()
  const loader = join(root, 'buckyos', 'bin', 'opendan', 'opendan')
  const calls: string[][] = []
  let answer: { code: number; stdout: unknown } | 'absent' = { code: 0, stdout: { ok: true, problems: [] } }
  const stubbed = (allowed: boolean) =>
    Object.create(real, {
      policy: { value: { ...real.policy, subprocesses: allowed ? [...real.policy.subprocesses, loader] : real.policy.subprocesses } },
      run: {
        value: async (command: string, args: string[]) => {
          if (command !== loader) return await real.run(command, args)
          const files = await Array.fromAsync(Deno.readDir(args[1]))
          calls.push([...args, ...(files.length > 0 ? ['<files>'] : [])])
          if (answer === 'absent') throw new HostError('NotFound', `${command} not found`)
          return {
            success: answer.code === 0,
            code: answer.code,
            stdout: new TextEncoder().encode(JSON.stringify(answer.stdout)),
            stderr: new TextEncoder().encode(answer.code === 2 ? 'usage: opendan check-package <dir>' : ''),
          }
        },
      },
    })
  try {
    const project = join(root, 'helper')
    await Deno.mkdir(project)
    const io = new CaptureStdio()
    const app = pikgApp(root, project, io)
    assertEquals(await app.run(['--non-interactive', 'pikg', 'init', '.', '--owner', 'did:bns:alice', '--kind', 'agent', '--source', './agent']), 0)
    io.takeEnvelope()
    const doctor = async (allowed = true) => {
      resetHostForTest()
      installHost(stubbed(allowed))
      try {
        await app.run(['pikg', 'doctor'])
      } finally {
        resetHostForTest()
        installHost(real)
      }
      const data = io.takeEnvelope().data
      return { healthy: data.healthy, check: data.checks.find((item: { name: string }) => item.name === 'agent_package') }
    }

    let result = await doctor()
    assertEquals([result.check.status, result.check.loader], ['ok', loader])
    assertEquals(calls.at(-1)!.slice(0, 2), ['check-package', join(project, 'agent')])

    answer = { code: 1, stdout: { ok: false, problems: [{ file: 'behaviors/chat.toml', message: 'unknown key `foo`' }] } }
    result = await doctor()
    assertEquals([result.healthy, result.check.status, result.check.errors], [false, 'error', ['behaviors/chat.toml: unknown key `foo`']])

    answer = { code: 2, stdout: '' }
    result = await doctor()
    assertEquals(result.check.status, 'error')
    assert(String(result.check.detail).includes('exited 2'), result.check.detail)

    answer = 'absent'
    result = await doctor()
    assertEquals(result.check.status, 'skipped')
    assert(String(result.check.detail).includes('not installed'), result.check.detail)
    result = await doctor(false)
    assertEquals(result.check.status, 'skipped')

    // A finished .tar.gz source is unpacked for the Loader, and the unpacked copy goes away.
    answer = { code: 0, stdout: { ok: true, problems: [] } }
    await createDeterministicTarGz(join(project, 'agent'), join(project, 'agent.tar.gz'))
    const metaPath = join(project, 'dapp_meta', 'pikg.json')
    const meta = JSON.parse(await Deno.readTextFile(metaPath))
    meta.sub_pkgs.agent.source.path = '../agent.tar.gz'
    await Deno.writeTextFile(metaPath, JSON.stringify(meta))
    result = await doctor()
    assertEquals(result.check.status, 'ok')
    const unpacked = calls.at(-1)!
    assertEquals(unpacked[2], '<files>')
    await assertRejects(() => Deno.stat(unpacked[1]))
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

// A model App (buckyos local-model-runtime-todo §4.6, L3-3): fixed weights, metadata and clock, so the ids are golden.
const MODEL_WEIGHTS: Record<string, string> = {
  'tiny-q4_k_m.gguf': `GGUF${'tiny weights '.repeat(300)}`,
  'mmproj-f16.gguf': 'mmproj '.repeat(50),
}
const MODEL_BASE_URL = 'http://127.0.0.1:3180/ndn/models'

async function sha256Text(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function modelSection(): Promise<Record<string, unknown>> {
  const weights = MODEL_WEIGHTS['tiny-q4_k_m.gguf']
  return {
    schema: 'buckyos.model/1',
    catalog: { driver: 'qwen', id: 'tiny.model' },
    variant: 'q4_k_m',
    format: 'gguf',
    mode: 'chat',
    files: [{ role: 'model', name: 'tiny-q4_k_m.gguf' }, { role: 'mmproj', name: 'mmproj-f16.gguf' }],
    mem_mb: { base: 100, per_1k_ctx: 4 },
    defaults: { ctx_size: 4096, parallel: 1 },
    license: { name: 'Apache-2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0' },
    upstream: [{
      name: 'tiny-q4_k_m.gguf',
      url: 'https://huggingface.co/example/tiny/resolve/0123abc/tiny-q4_k_m.gguf',
      sha256: await sha256Text(weights),
      size: weights.length,
    }],
    origin: 'websdk test fixture',
  }
}

/** `pikg build` refuses a model App on Windows: its `pkg:<id>.cyobj` file name has a colon. */
const modelAppBuildRefusedHere = Deno.build.os === 'windows'

/** A model project (init + the filled-in `model` section) and its weight folder. */
async function modelProject(root: string, io: CaptureStdio) {
  const project = join(root, 'tiny-model')
  const weights = join(root, 'weights')
  await Deno.mkdir(project)
  await Deno.mkdir(weights)
  for (const [name, text] of Object.entries(MODEL_WEIGHTS)) await Deno.writeTextFile(join(weights, name), text)
  const app = pikgApp(root, project, io)
  assertEquals(
    await app.run([
      '--non-interactive', 'pikg', 'init', '.', '--name', 'tiny-model-q4-k-m', '--owner', 'did:bns:buckyos', '--kind', 'model',
      '--source', `${MODEL_BASE_URL}/`,
    ]),
    0,
    io.stdoutText,
  )
  const init = io.takeEnvelope().data
  assertEquals(init.app.did, 'did:bns:tiny-model-q4-k-m.buckyos')
  assertEquals(init.subpackage, { key: 'model', kind: 'model', source: { type: 'ndn', base_url: MODEL_BASE_URL }, required: true, selector: {} })
  assertEquals(await app.run(['pikg', 'doctor']), 0)
  const unfilled = io.takeEnvelope().data
  assertEquals(unfilled.healthy, false)
  assert(unfilled.checks.some((check: Record<string, unknown>) => check.name === 'model_metadata' && check.status === 'error'))
  const metaPath = join(project, 'dapp_meta', 'pikg.json')
  const meta = JSON.parse(await Deno.readTextFile(metaPath))
  assertEquals(meta.pikg_file, undefined)
  meta.sub_pkgs.model.model = await modelSection()
  await Deno.writeTextFile(metaPath, JSON.stringify(meta, null, 2))
  const appPath = join(project, 'dapp_meta', 'app.json')
  await Deno.writeTextFile(appPath, JSON.stringify({ ...JSON.parse(await Deno.readTextFile(appPath)), show_name: 'Tiny Model Q4_K_M' }, null, 2))
  assertEquals(await app.run(['pikg', 'doctor']), 0)
  const filled = io.takeEnvelope().data
  assertEquals(filled.checks.find((check: Record<string, unknown>) => check.name === 'model_metadata'), { name: 'model_metadata', status: 'ok' })
  assertEquals(filled.healthy, true)
  return { app, project, weights, metaPath, meta }
}

Deno.test('L3-3: pikg build of a model App makes the AppDoc, PackageMeta, .cyobj and feed item, no .pikg, with golden ids', { ignore: modelAppBuildRefusedHere }, async () => {
  const root = await Deno.makeTempDir()
  try {
    const io = new CaptureStdio()
    const { app, project, weights, metaPath, meta } = await modelProject(root, io)
    assertEquals(await app.run(['pikg', 'build', '--content-dir', weights]), 0, io.stdoutText)
    const built = io.takeEnvelope().data
    const dist = join(project, 'dapp_dist')
    const feedFile = 'tiny-model-q4-k-m.model_app.json'
    assertEquals(
      [...Deno.readDirSync(dist)].map((entry) => entry.name).sort(),
      ['.buckyos-pikg-dist.json', 'APPDOC.json', 'model.closure.json', 'model.package_meta.json', `${built.package_meta_id}.cyobj`, feedFile].sort(),
    )
    const read = async (name: string) => JSON.parse(await Deno.readTextFile(join(dist, name)))
    const appDoc = await read('APPDOC.json')
    const packageMeta = await read('model.package_meta.json')
    validateAppDocShape(appDoc)
    assertEquals(appDoc.app_type, 'model')
    assertEquals(appDoc.permissions, undefined)
    assertEquals(appDoc.service_config_tips, {})
    // the PackageMeta the AppDoc pins is this one, served at <prefix>/<its id>
    assertEquals(pikg.namedObjectId('pkg', packageMeta), built.package_meta_id)
    assertEquals(appDoc.pkg_list, {
      model: {
        pkg_id: 'all.model.tiny-model-q4-k-m.buckyos.bns.did#0.1.0',
        pkg_objid: built.package_meta_id,
        source_url: `${MODEL_BASE_URL}/${built.package_meta_id}`,
        selector: {},
        required: true,
      },
    })
    assertEquals(packageMeta.model, await modelSection())
    assertEquals([packageMeta.content, packageMeta.size], [built.content, built.size])
    assertEquals(appDocObjectId(appDoc), built.app_doc_object_id)
    assertEquals(await read(`${built.package_meta_id}.cyobj`), { obj_type: 'pkg', obj_id: built.package_meta_id, obj_json: packageMeta })
    const item = await read(feedFile)
    assertEquals(item, { schema_version: 1, app_did: 'did:bns:tiny-model-q4-k-m.buckyos', app_doc: appDoc, package_meta: packageMeta })
    assertEquals(pikg.validateModelAppFeedItem(item).package_meta_id, built.package_meta_id)
    // the same item the Rust feed parser (local_models::feed::parse_model_app) was run on
    assertEquals(item, JSON.parse(await Deno.readTextFile(new URL('../fixtures/model-app-v1.model_app.json', import.meta.url))))

    // the cydir is the PIKG dir form of the folder, root named `model`: computed again from the bytes, and walked
    const files = await Promise.all(Object.entries(MODEL_WEIGHTS).map(async ([path, text]) => ({
      path,
      size: text.length,
      chunks: [pikg.mixChunkId(text.length, await sha256Text(text))],
    })))
    assertEquals(pikg.buildDirClosure('model', files).root, built.content)
    const closure = await read('model.closure.json')
    assertEquals([closure.root, closure.total_size], [built.content, built.size])
    const walk = pikg.walkDirClosure(built.content, new Map(Object.entries(closure.objects)))
    assertEquals(walk.totalSize, built.size)
    assertEquals(walk.files.map((file: { path: string }) => file.path).sort(), Object.keys(MODEL_WEIGHTS).sort())
    assertEquals(pikg.validateModelApp(appDoc, packageMeta, new Map(Object.entries(closure.objects))).dir?.files.length, 2)

    // same inputs, same ids; the weights by reference (--content/--size) give the same App without the closure file
    assertEquals(await app.run(['pikg', 'build', '--content-dir', weights]), 0, io.stdoutText)
    const again = io.takeEnvelope().data
    assertEquals([again.app_doc_object_id, again.package_meta_id, again.content], [built.app_doc_object_id, built.package_meta_id, built.content])
    assertEquals(await app.run(['pikg', 'build', '--content', built.content, '--size', String(built.size)]), 0, io.stdoutText)
    const byReference = io.takeEnvelope().data
    assertEquals([byReference.app_doc_object_id, byReference.package_meta_id], [built.app_doc_object_id, built.package_meta_id])
    assert(![...Deno.readDirSync(dist)].some((entry) => entry.name === 'model.closure.json'))

    // a model App never has a .pikg
    assertEquals(await app.run(['pikg', 'pack']), 2)
    assertEquals(io.takeEnvelope().error.code, 'MODEL_APP_HAS_NO_PIKG')
    assertEquals(await app.run(['pikg', 'build']), 2)
    assertEquals(io.takeEnvelope().error.code, 'MISSING_REQUIRED_INPUT')
    assertEquals(await app.run(['pikg', 'build', '--content-dir', weights, '--size', '3']), 2)
    assertEquals(io.takeEnvelope().error.code, 'MISSING_REQUIRED_INPUT')

    // the files the model section names are at the top of the folder, and they are the upstream files
    const wrongSha = structuredClone(meta)
    wrongSha.sub_pkgs.model.model = { ...(await modelSection()), upstream: [{ ...(await modelSection() as { upstream: Record<string, unknown>[] }).upstream[0], sha256: 'f'.repeat(64) }] }
    await Deno.writeTextFile(metaPath, JSON.stringify(wrongSha))
    assertEquals(await app.run(['pikg', 'build', '--content-dir', weights]), 6)
    assertEquals(io.takeEnvelope().error.code, 'UPSTREAM_MISMATCH')
    const missing = structuredClone(meta)
    missing.sub_pkgs.model.model = { ...(await modelSection()), files: [{ role: 'model', name: 'other.gguf' }] }
    await Deno.writeTextFile(metaPath, JSON.stringify(missing))
    assertEquals(await app.run(['pikg', 'build', '--content-dir', weights]), 6)
    assertEquals(io.takeEnvelope().error.details.stage, 'dir')
    const extra = structuredClone(meta)
    extra.sub_pkgs.model.model = { ...(await modelSection()), ctx_size: 8192 }
    await Deno.writeTextFile(metaPath, JSON.stringify(extra))
    assertEquals(await app.run(['pikg', 'build', '--content-dir', weights]), 2)
    assertEquals(io.takeEnvelope().error.code, 'SCHEMA_VALIDATION_FAILED')

    assertEquals(await app.run(['--non-interactive', '--yes', 'pikg', 'clean']), 0)
    assertEquals(io.takeEnvelope().data.removed, true)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('L3-3: pikg build refuses a model App on Windows', async () => {
  const root = await Deno.makeTempDir()
  try {
    const io = new CaptureStdio()
    const { app, project, weights } = await modelProject(root, io)
    await asHost('windows', 'x86_64', async () => {
      assert(await app.run(['pikg', 'build', '--content-dir', weights]) !== 0, io.stdoutText)
      assertEquals(io.takeEnvelope().error.code, 'UNSUPPORTED_PLATFORM')
    })
    assertEquals(await Array.fromAsync(Deno.readDir(join(project, 'dapp_dist'))).catch(() => []), [])
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('phase 2: a TTS model, converted weights whose upstream is the source repository, and a directory-format model', { ignore: modelAppBuildRefusedHere }, async () => {
  const base = await modelSection()
  assertEquals(pikg.modelPackageInfoErrors({ ...base, mode: 'tts' }), [])
  assertEquals(pikg.modelPackageInfoErrors({ ...base, mode: 'speech' }), ['model.mode is one of chat, embedding, rerank, tts'])
  // converted weights name the files of the repository they were converted from, below its top too
  const sources = [{ name: 'speech_tokenizer/model.safetensors', url: 'https://huggingface.co/Qwen/x/resolve/1/speech_tokenizer/model.safetensors', sha256: 'a'.repeat(64), size: 3 }]
  assertEquals(pikg.modelPackageInfoErrors({ ...base, upstream: sources }), [])
  assertEquals(pikg.modelPackageInfoErrors({ ...base, upstream: [{ ...sources[0], name: '../x' }] }).length, 1)
  // a directory format: no `model` file needed, paths allowed; gguf keeps both rules
  const mlx = { ...base, format: 'mlx', variant: 'mlx-4bit', files: [] }
  assertEquals(pikg.modelPackageInfoErrors(mlx), [])
  assertEquals(pikg.modelPackageInfoErrors({ ...mlx, files: [{ role: 'config', name: 'sub/config.json' }] }), [])
  assertEquals(pikg.modelPackageInfoErrors({ ...mlx, files: [{ role: 'config', name: 'sub/../x' }] }).length, 1)
  assertEquals(pikg.modelPackageInfoErrors({ ...base, files: [] }), ['model.files needs a file with role `model`'])
  assertEquals(pikg.modelPackageInfoErrors({ ...base, files: [{ role: 'model', name: 'sub/x.gguf' }] }).length, 1)

  // built end to end: the converted model's sources are not in its folder, and the build still checks what is
  const root = await Deno.makeTempDir()
  try {
    const io = new CaptureStdio()
    const { app, project, weights, metaPath, meta } = await modelProject(root, io)
    const converted = structuredClone(meta)
    converted.sub_pkgs.model.model = { ...base, mode: 'tts', upstream: [...(base.upstream as unknown[]), ...sources] }
    await Deno.writeTextFile(metaPath, JSON.stringify(converted))
    assertEquals(await app.run(['pikg', 'build', '--content-dir', weights]), 0, io.stdoutText)
    const built = io.takeEnvelope().data
    const packageMeta = JSON.parse(await Deno.readTextFile(join(project, 'dapp_dist', 'model.package_meta.json')))
    assertEquals(packageMeta.model.mode, 'tts')
    const closure = JSON.parse(await Deno.readTextFile(join(project, 'dapp_dist', 'model.closure.json')))
    assertEquals(pikg.validateModelApp(JSON.parse(await Deno.readTextFile(join(project, 'dapp_dist', 'APPDOC.json'))), packageMeta, new Map(Object.entries(closure.objects))).package_meta_id, built.package_meta_id)
    const directory = structuredClone(meta)
    directory.sub_pkgs.model.model = { ...base, format: 'mlx', variant: 'mlx-4bit', files: [] }
    await Deno.writeTextFile(metaPath, JSON.stringify(directory))
    assertEquals(await app.run(['pikg', 'build', '--content-dir', weights]), 0, io.stdoutText)
    assertEquals(io.takeEnvelope().data.content, built.content)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('O4: --content-dir leaves out what the download service leaves out, and refuses what the two would read differently', { ignore: modelAppBuildRefusedHere }, async () => {
  const root = await Deno.makeTempDir()
  try {
    const io = new CaptureStdio()
    const { app, weights } = await modelProject(root, io)
    const build = async () => {
      const code = await app.run(['pikg', 'build', '--content-dir', weights])
      return { code, envelope: io.takeEnvelope() }
    }
    const clean = (await build()).envelope.data.content

    const junk = [
      '.DS_Store', '._tiny-q4_k_m.gguf', '.git/HEAD', '.cache/huggingface/x', 'm.gguf.cyobj', 'dirobj.meta', 'object.template',
      '__MACOSX/._tiny-q4_k_m.gguf', 'Thumbs.db', 'ehthumbs.db', 'desktop.ini', '$RECYCLE.BIN/x', 'System Volume Information/x',
      'empty/.DS_Store',
    ]
    for (const path of junk) {
      await Deno.mkdir(join(weights, parsePath(path).dir), { recursive: true })
      await Deno.writeTextFile(join(weights, path), 'junk')
    }
    // an ignored name is not looked at, whatever it is
    await Deno.symlink(join(root, 'nowhere'), join(weights, '.dangling'))
    await Deno.symlink(root, join(weights, '.outside'))
    const withJunk = await build()
    await Deno.remove(join(weights, 'empty', '.DS_Store'))
    const emptyFolder = (await build()).envelope.data.content
    assertEquals([withJunk.code, withJunk.envelope.data.content], [0, emptyFolder])
    await Deno.remove(join(weights, 'empty'))
    assertEquals((await build()).envelope.data.content, clean)

    // a link to a file inside is that file, as the download service reads it
    await Deno.symlink(join(weights, 'mmproj-f16.gguf'), join(weights, 'copy.gguf'))
    const linked = (await build()).envelope.data.content
    await Deno.remove(join(weights, 'copy.gguf'))
    await Deno.copyFile(join(weights, 'mmproj-f16.gguf'), join(weights, 'copy.gguf'))
    assertEquals((await build()).envelope.data.content, linked)
    assert(linked !== clean)

    // the service does not follow a link to a folder
    await Deno.mkdir(join(weights, 'sub'))
    await Deno.symlink(join(weights, 'sub'), join(weights, 'sub-link'))
    const folderLink = await build()
    assertEquals([folderLink.code, folderLink.envelope.error.code], [2, 'INVALID_SOURCE'])
    assert(folderLink.envelope.error.message.includes('sub-link'), folderLink.envelope.error.message)
    await Deno.remove(join(weights, 'sub-link'))
    await Deno.symlink(join(root, 'nowhere'), join(weights, 'dangling'))
    const dangling = await build()
    assertEquals([dangling.code, dangling.envelope.error.code, dangling.envelope.error.message], [2, 'INVALID_SOURCE', 'dangling symlink: dangling'])
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('O4: only a dir read in place leaves junk out; a dir sub package and a tar.gz keep every entry', async () => {
  const root = await Deno.makeTempDir()
  try {
    const clean = join(root, 'clean')
    const source = join(root, 'source')
    for (const dir of [clean, source]) {
      await Deno.mkdir(dir)
      await Deno.writeTextFile(join(dir, 'a.txt'), 'a')
    }
    await Deno.writeTextFile(join(source, '.DS_Store'), 'junk')
    await Deno.writeTextFile(join(source, 'Thumbs.db'), 'junk')
    assertEquals((await dirClosureInPlace(source, 'model')).root, (await dirClosureInPlace(clean, 'model')).root)

    await Deno.mkdir(join(source, 'linked'))
    await Deno.symlink(join(source, 'linked'), join(source, 'linked-folder'))
    const snapshot = await createDirSnapshot(source, 'aiws', join(root, 'aiws.dir.json'), join(root, 'aiws.dir.chunks'))
    const names = Object.values(JSON.parse(await Deno.readTextFile(join(root, 'aiws.dir.json'))).objects)
      .map((object) => (object as { name?: string }).name).sort()
    assertEquals(names, ['.DS_Store', 'Thumbs.db', 'a.txt', 'aiws', 'linked', 'linked-folder'])
    assertEquals(snapshot.objects, 6)
    const tar = join(root, 'payload.tar.gz')
    await createDeterministicTarGz(source, tar)
    const listing = await listTarGzStream(new Response(await Deno.readFile(tar)).body!, 1024 * 1024, () => false)
    assertEquals([...listing.files.keys()].sort(), ['.DS_Store', 'Thumbs.db', 'a.txt'])
    assert(listing.directories.has('linked-folder'))
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test('L3-3: a model AppDoc holds only pkg_list.model by reference, runs nothing, and is refused in a .pikg', async () => {
  const pkgObjid = `pkg:${'1'.repeat(64)}`
  const appDoc: Record<string, unknown> = {
    schema_version: 1, doc_type: 'app', did: 'did:bns:qwen3-5-4b-q4-k-m.buckyos', name: 'qwen3-5-4b-q4-k-m', version: '0.1.0',
    app_type: 'model', owner: 'did:bns:buckyos', controller: 'did:bns:buckyos', author: 'did:bns:buckyos', show_name: 'Qwen3.5 4B',
    selector_type: 'single', categories: ['model'], create_time: 1, last_update_time: 1, exp: 2, service_config_tips: {},
    pkg_list: {
      model: { pkg_id: 'all.model.qwen3-5-4b-q4-k-m.buckyos.bns.did#0.1.0', pkg_objid: pkgObjid, source_url: `https://dl.example.org/m/${pkgObjid}`, selector: {} },
    },
  }
  validateAppDocShape(appDoc)
  const desc = (appDoc.pkg_list as Record<string, Record<string, unknown>>).model
  const refused = (change: Record<string, unknown>) => {
    try {
      validateAppDocShape({ ...appDoc, ...change })
    } catch {
      return true
    }
    return false
  }
  assert(refused({ pkg_list: { model: desc, web: { pkg_objid: pkgObjid } } }), 'another sub package')
  assert(refused({ pkg_list: { model: { ...desc, source_url: undefined } } }), 'no source_url')
  assert(refused({ pkg_list: { model: { ...desc, source_url: 'https://dl.example.org/m/other' } } }), 'a source_url that is not <prefix>/<pkg_objid>')
  assert(refused({ pkg_list: { model: { ...desc, selector: { os: 'linux' } } } }), 'a platform selector')
  assert(refused({ pkg_list: { model: { ...desc, selector: undefined } } }), 'no selector')
  assert(refused({ permissions: [{ scope_path: 'fs.data', required: true }] }), 'permissions')
  assert(refused({ service_config_tips: { service_endpoints: { www: { protocol: 'http', inner_port: 80 } } } }), 'an endpoint')
  assert(refused({ app_type: 'web', categories: ['web'], pkg_list: { web: { pkg_objid: pkgObjid }, model: desc } }), 'model weights in another App')

  let failure: unknown
  try {
    pikg.validateObjectGraph(appDoc, { '@schema': 'buckyos.pikg.package-meta.v1', app_doc_id: appDocObjectId(appDoc), package_objects: {}, content_index: {} }, {
      payload: () => undefined,
      objects: new Map(),
    })
  } catch (error) {
    failure = error
  }
  assertEquals((failure as { stage?: string }).stage, 'appdoc')
  assert(String((failure as Error).message).includes('no .pikg'))

  assertEquals(pikg.modelAppName('qwen3.5-4b', 'q4_k_m'), 'qwen3-5-4b-q4-k-m')
  assertEquals(pikg.modelAppName('Qwen3.6-35B-A3B', 'UD_Q4_K_XL'), 'qwen3-6-35b-a3b-ud-q4-k-xl')
  const section = await modelSection()
  assertEquals(pikg.modelPackageInfoErrors(section), [])
  assertEquals(pikg.modelPackageInfoErrors({ ...section, files: [{ role: 'mmproj', name: 'x.gguf' }] }), ['model.files needs a file with role `model`'])
  assertEquals(pikg.modelPackageInfoErrors({ ...section, files: [{ role: 'model', name: '../x.gguf' }] }).length, 1)
  assertEquals(pikg.modelPackageInfoErrors({ ...section, schema: 'buckyos.model/2', defaults: { ctx_size: 0 } }).length, 2)
})

Deno.test('only a valid single script upgrade opts into AppDoc v2', async () => {
  const root = await Deno.makeTempDir()
  try {
    const project = join(root, 'demo')
    await Deno.mkdir(join(project, 'source'), { recursive: true })
    await Deno.writeTextFile(join(project, 'source', 'main.ts'), 'export {}')
    const io = new CaptureStdio()
    const app = pikgApp(root, project, io)
    assertEquals(await app.run([
      '--non-interactive', 'pikg', 'init', '.', '--owner', 'did:bns:alice',
      '--kind', 'script', '--source', './source',
    ]), 0, io.stdoutText)
    io.takeEnvelope()
    const path = join(project, 'dapp_meta', 'app.json')
    const meta = JSON.parse(await Deno.readTextFile(path))
    const step = (from: number, to: number) => ({ from, to, id: 'step-' + from, digest: 'sha256:' + 'a'.repeat(64) })
    const resource = { name: 'library', partition: 'user_data', target: 3, readable: [1, 2], steps: [step(1, 2), step(2, 3)] }
    const config = {
      rdb_instances: { library: { backend: 'sqlite', version: 3 } },
      rdb_upgrade: { mode: 'progressive', resources: [resource] },
    }
    await Deno.writeTextFile(path, JSON.stringify({ ...meta, service_config_tips: config }))
    assertEquals(await app.run(['pikg', 'build']), 0, io.stdoutText)
    const doc = JSON.parse(await Deno.readTextFile(join(io.takeEnvelope().data.dist_dir, 'APPDOC.json')))
    assertEquals(doc.schema_version, 2)
    assertEquals(doc.service_config_tips, config)
    validateAppDocShape(doc)
    await assertRejects(() => validateAppDocShape({ ...doc, schema_version: 1 }), 'INVALID_PACKAGE')
    await assertRejects(() => validateAppDocShape({ ...doc, selector_type: 'multi' }), 'INVALID_PACKAGE')
    await assertRejects(() => validateAppDocShape({ ...doc, pkg_list: { web: {} } }), 'INVALID_PACKAGE')
    for (const override of [
      { partition: 'cache' }, { name: 'unknown' }, { target: 1 }, { readable: [] }, { readable: [1, 1, 2] },
      { steps: [step(1, 2)] }, { steps: [step(1, 2), step(2, 1)] }, { steps: [step(1, 3), step(1, 2)] },
      { steps: [{ ...step(1, 3), digest: 'sha256:x' }] },
      { steps: [{ ...step(1, 3), id: '测'.repeat(43) }] },
    ]) {
      const rdb_upgrade = { mode: 'offline', resources: [{ ...resource, ...override }] }
      await assertRejects(() => validateAppDocShape({ ...doc, service_config_tips: { ...config, rdb_upgrade } }), 'INVALID_PACKAGE')
    }
    assertEquals(await app.run(['pikg', 'pack']), 0, io.stdoutText)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})
