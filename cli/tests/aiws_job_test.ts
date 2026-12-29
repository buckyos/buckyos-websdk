import { validateJob, validateResult } from '../runtime/aiws_device.ts'
import { assertEquals, assertRejects } from './test_helpers.ts'

const repo = 'acme/app'
const sha = 'a'.repeat(40)
const binding = {
  runtime_id: 'rt-dev',
  executor_id: 'dev',
  profile_id: 'aiws',
  account: 'developer',
  repos: ['Acme/App'],
  isolated: false,
}
const job = {
  id: 'github.status',
  version: 1,
  binding,
  trigger: 'manual',
  identity: 'did:web:agent.example.com',
  workspace_id: 'ws',
  run_id: 'run',
  operation_id: 'op',
  args: { repo, base: 'main' },
}
const artifact = { id: 'a'.repeat(64), sha256: 'a'.repeat(64) }

Deno.test('Device jobs repeat the resource, account, schedule and parameter checks', async () => {
  assertEquals(validateJob(job).binding.repos, [repo])
  for (
    const patch of [
      { id: 'executor.exec' },
      { version: 2 },
      { env: { PATH: '/tmp' } },
      { binding: { ...binding, account: 'root' } },
      { binding: { ...binding, isolated: true } },
      { args: { ...job.args, repo: 'acme/app-2' } },
      { args: { ...job.args, argv: ['git'] } },
      { args: { ...job.args, base: 'a/../b' } },
      { args: { ...job.args, base: '--help' } },
      { id: 'github.pull', trigger: 'schedule', args: { repo, number: 1, detail: true } },
      {
        id: 'github.prepare',
        trigger: 'schedule',
        args: { repo, base: 'main', branch: 'feature' },
      },
      {
        id: 'github.issue',
        args: {
          repo,
          key: 'delivery',
          title: 'A',
          body: 'B',
          links: ['https://github.com/acme/app-2/pull/1'],
        },
      },
    ]
  ) await assertRejects(() => validateJob({ ...job, ...patch }))
})

Deno.test('Coding jobs require one isolated device, pinned branches and digest references', async () => {
  const repoData = {
    repo,
    name: 'app',
    base: 'main',
    sha,
    branches: [{ branch: 'test', head: sha }],
    artifact,
  }
  const isolated = { ...binding, isolated: true }
  const target = {
    ...job,
    id: 'coding.verify',
    binding: isolated,
    args: { primary: 'app', repos: [repoData] },
  }
  const { executor_id, ...profile } = isolated
  const node = { ...profile, node_did: 'did:web:ood.example.com' }
  for (const device of [isolated, node]) {
    const request = { ...target, binding: device }
    const validated = validateJob(request)
    assertEquals(validated.binding, { ...device, repos: [repo] })
    assertEquals(validated.args, target.args)
    await assertRejects(() => validateJob({ ...request, trigger: 'schedule' }), 'COMMAND_DENIED')
    await assertRejects(
      () => validateJob({ ...target, binding: { ...device, isolated: false } }),
      'COMMAND_DENIED',
    )
  }
  for (const invalid of [profile, { ...node, executor_id }, { ...node, account: 'root' }]) {
    await assertRejects(() => validateJob({ ...target, binding: invalid }), 'COMMAND_DENIED')
  }
  for (
    const extra of [
      { repo: 'acme/mirror' },
      { branches: [] },
      { branches: [{ branch: '-x', head: sha }] },
      { sha: 'z'.repeat(40) },
      { script: 'go' },
      { path: '/home' },
      { artifact: { ...artifact, sha256: 'b'.repeat(64) } },
      { artifact: { ...artifact, path: '../other' } },
    ]
  ) {
    await assertRejects(() =>
      validateJob({ ...target, args: { ...target.args, repos: [{ ...repoData, ...extra }] } })
    )
  }
})

Deno.test('Device results cannot introduce undeclared fields or omit artifact digests', async () => {
  validateResult('github.bundle', { sha, artifact })
  await assertRejects(() => validateResult('github.bundle', { sha, artifact: { id: artifact.id } }))
  await assertRejects(() => validateResult('github.bundle', { sha, artifact, token: 'x' }))
  await assertRejects(() =>
    validateResult('github.bundle', { sha, artifact: { ...artifact, sha256: 'b'.repeat(64) } })
  )
})
