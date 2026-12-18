import process from 'node:process'
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import spawn from 'cross-spawn'

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const workspace = await mkdtemp(join(tmpdir(), 'buckyos npm-smoke-示例-'))
const packDirectory = join(workspace, 'packed artifact')
await mkdir(packDirectory, { recursive: true })

try {
  const packed = run('npm', [
    'pack',
    '--json',
    '--pack-destination',
    packDirectory,
  ], packageRoot)
  const packResult = JSON.parse(packed.stdout)
  const tarball = join(packDirectory, packResult[0].filename)
  await stat(tarball)
  for (const manager of ['npm', 'pnpm']) await smokeManager(manager, tarball)
  process.stdout.write('npm tarball smoke passed with npm and pnpm (RDB exports and PIKG workflow).\n')
} finally {
  await rm(workspace, { recursive: true, force: true })
}

async function smokeManager(manager, tarball) {
  const project = join(workspace, `${manager} project with space-示例`)
  await mkdir(join(project, 'web', 'dist'), { recursive: true })
  await writeFile(
    join(project, 'package.json'),
    JSON.stringify({ name: `${manager}-smoke`, private: true }),
  )
  await writeFile(join(project, 'web', 'dist', 'index.html'), '<h1>pack smoke</h1>\n')
  const installArgs = manager === 'npm'
    ? ['install', '--ignore-scripts', tarball]
    : ['add', '--ignore-scripts', tarball]
  run(manager, installArgs, project)
  await checkRdbExports(project)
  const binary = join(
    project,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'buckyos.cmd' : 'buckyos',
  )
  await stat(binary)
  await assertMissing(join(project, 'node_modules', 'buckyos', 'cli', 'runtime', 'deno'))

  const traceId = 'smoke with spaces-示例'
  const commands = [
    ['--version'],
    ['--output', 'json', '--trace-id', traceId, 'command', 'list'],
    ['--output', 'json', '--trace-id', traceId, 'command', 'describe', 'pikg', 'build'],
    [
      '--non-interactive',
      '--output',
      'json',
      '--trace-id',
      traceId,
      'pikg',
      'init',
      '.',
      '--name',
      'smoke-app',
      '--owner',
      'did:bns:root',
      '--kind',
      'static-web',
      '--source',
      './web/dist',
    ],
    ['--output', 'json', '--trace-id', traceId, 'pikg', 'build'],
    ['--output', 'json', '--trace-id', traceId, 'pikg', 'pack'],
    ['--output', 'json', '--trace-id', traceId, 'pikg', 'info', './dapp_dist/smoke-app-0.1.0.pikg'],
    ['--non-interactive', '--yes', '--output', 'json', '--trace-id', traceId, 'pikg', 'clean'],
  ]
  for (const args of commands) {
    const result = run(binary, args, project)
    if (args.includes('--trace-id') && JSON.parse(result.stdout).meta?.trace_id !== traceId) {
      throw new Error(`${manager}: installed CLI did not preserve the trace ID argument`)
    }
  }
}

async function checkRdbExports(project) {
  run(process.execPath, ['--conditions=browser', '--input-type=module', '-e', `
    import assert from 'node:assert/strict'
    import { createRequire } from 'node:module'
    const require = createRequire(import.meta.url)
    for (const name of ['buckyos', 'buckyos/browser', 'buckyos/node']) {
      for (const sdk of [require(name), await import(name)]) {
        assert.equal(typeof sdk.buckyos.openRdb, name === 'buckyos/node' ? 'function' : 'undefined')
        assert.equal(sdk.buckyos.openRdb, sdk.openRdb)
      }
    }
  `], project)
  await writeFile(join(project, 'rdb.ts'), `
    import { buckyos, type RdbValue, type RdbRow, type RdbDatabase } from 'buckyos/node'
    import { buckyos as browser } from 'buckyos/browser'
    // @ts-expect-error browser clients cannot open a database
    browser.openRdb('games')
    async function claim(id: RdbValue): Promise<RdbRow[]> {
      const db: RdbDatabase = await buckyos.openRdb('games', { partition: 'user_data' })
      return db.transaction(tx => tx.query('SELECT $1 AS id', [id]))
    }
  `)
  run(process.execPath, [
    join(packageRoot, 'node_modules', 'typescript', 'bin', 'tsc'),
    '--noEmit', '--strict', '--skipLibCheck', '--target', 'es2020', '--module', 'node16', 'rdb.ts',
  ], project)
}

function run(command, args, cwd) {
  const result = spawn.sync(command, args, {
    cwd,
    env: { ...process.env, SOURCE_DATE_EPOCH: '1800000000' },
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} failed (${result.status}):\n${result.stderr}${result.stdout}`,
    )
  }
  return result
}

async function assertMissing(path) {
  try {
    await stat(path)
  } catch (error) {
    if (error?.code === 'ENOENT') return
    throw error
  }
  throw new Error(`developer tarball unexpectedly contains a Deno runtime: ${path}`)
}
