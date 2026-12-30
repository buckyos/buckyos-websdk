# BuckyOS Tool internals

This directory is the single source for the `buckyos` command shipped in the npm `buckyos` package
and in BuckyOS system images. CLI modules are internal implementation details; the package's public
JavaScript exports remain the SDK exports declared in `package.json`.

## Two distributions, one command registry

- `cli/launcher.mjs` starts the prebuilt `cli/dist/cli.mjs` on Node for `npx buckyos`. The developer
  package contains no second runtime.
- `cli/system_bootstrap.ts` starts `cli/system_launcher.ts` with the Deno binary bundled in
  `$BUCKYOS_ROOT/libexec/buckyos-tool/runtime/`. The bootstrap derives Deno permissions from the
  same system policy enforced by the host.
- `main.ts`, `core/`, and `modules/` depend only on the typed host in `runtime/host.ts`. Runtime
  APIs are confined to `host_node.ts` and `host_deno.ts`; the boundary check blocks regressions.

Neither distribution discovers, invokes, overwrites, or updates the other. Use
`buckyos --version --verbose` or `buckyos pikg doctor` to see the selected executable, host,
distribution, policy, artifact versions, target and identity candidate order.

## Local development

Build the Node CLI before using its launcher:

```bash
pnpm run build
node cli/launcher.mjs --version
node cli/launcher.mjs command describe pikg build
```

The PIKG-first App workflow is:

```bash
node cli/launcher.mjs --non-interactive pikg init . \
  --owner did:bns:root --kind static-web --source ./web/dist
node cli/launcher.mjs pikg build ./dapp_meta
node cli/launcher.mjs pikg pack ./dapp_dist
node cli/launcher.mjs pikg info ./dapp_dist/example-0.1.0.pikg
node cli/launcher.mjs --non-interactive --yes pikg clean ./dapp_meta
```

`pikg` consumes existing build output; it does not replace an App's Vite, Webpack, Cargo, or Docker
build scripts. Set `SOURCE_DATE_EPOCH` for byte-reproducible Node/Deno PIKG builds.

## Provision (first activation of an installed root)

`provision status|check|activate` initialise an installed, not yet activated BuckyOS root on this
machine (single OOD, `did:web`, no SN/BNS). They are local commands: no Zone session, no network, no
TaskManager. The activation itself is the SDK API exported from `buckyos/provision`
(`inspectActivationRoot`, `checkOfflineActivation`, `activateOfflineZone`); the module only adds
argv, host-policy checks, the hidden password prompt / secret `--input` field, confirmation and
output. See `doc/modules/provision.md` for the commit protocol and error codes.

```bash
buckyos provision status --root /opt/buckyos
buckyos provision check --root /opt/buckyos --domain corp.example.com --owner-name admin \
  --owner-key-backup /secure-backup/corp-owner.pem
buckyos --non-interactive --yes --input activation.json provision activate \
  --root /opt/buckyos --owner-key-backup /secure-backup/corp-owner.pem
```

The launcher grants filesystem permissions only for the `--root` and `--owner-key-backup` paths
given on the command line; `admin_password` is accepted only as the secret field of `--input` JSON
or from a terminal prompt.

## Policy and identity

The developer policy grants the package root, cwd, Tool config, the read-only `~/.buckyos` and
`~/.buckycli` roots, and explicit non-identity input/output paths. It does not include
`$BUCKYOS_ROOT` or scan system credentials. The system policy additionally grants its paired BuckyOS
root. Both policies constrain environment names and subprocesses; only PIKG Docker inputs may invoke
`docker`.

`~/.buckyos` is the regular operations identity root and is always eligible. Before touching the
developer-only `~/.buckycli` root, the Tool reads `system.dev_mode.get` from the target Zone and
requires a valid `BuckyOSDevConfig` with `enabled: true`. Automatic discovery tries `~/.buckyos`
first and consults developer mode only if no operations identity succeeds; the combined search is
limited to eight usable candidates. An explicitly selected identity is tried once. Rotation occurs
only during session creation and only for `IDENTITY_KIND_NOT_ACCEPTED` or `AUTHENTICATION_REJECTED`;
timeouts, network errors, capability mismatches and RBAC denial never rotate. Private keys and
tokens are never shown.

## Personal objects

On an installed node, `xcall` uses the signed-in human or Agent session. The system Tool’s
`buckyos obj call` passes the same arguments to its paired `agent_tool xcall`.

```bash
xcall owner who
xcall owner.cal add --params '{"title":"Review","start":"2026-11-20T14:00:00+08:00","end":"2026-11-20T14:30:00+08:00"}' --idempotency-key review-1120
xcall owner.todo list include_done=true
buckyos obj alias list
```

Save the creation receipt’s `record_ref` for later updates and its `open_url` for Desktop.
Native references carry the owner, Zone, and original workspace epoch. A workspace restore invalidates earlier record receipts.
An externally bound resource also supplies `provider_record_ref` for its original Provider.
Keep the complete `record_ref`, including its fragment, when calling the personal object after a change of binding.
A calendar list takes an offset-qualified `from` and `to`. An all-day event takes
`start_date` and an inclusive `end_date`. A resource owner can resolve a conflict between
existing named workspaces with `buckyos aiws select-name schedule --workspace <workspace_id>`.

### Workspace command grants

The owner reviews the exact version, resource schema, execution Agent, trigger modes and limits with
`buckyos aiws macro commands`. The command also returns the current `revision`. Preserve all desired
grants when updating that revision. An empty array revokes every grant. For a workspace that only
needs the installed version, the complete grants file might contain

```json
[{"id":"system.info","version":1,"resource":"zone","binding":{},"agent":"jarvis.example.com","max_calls":1,"schedule":false}]
```

```bash
buckyos aiws macro commands --workspace "$WS"
buckyos aiws macro grant --workspace "$WS" --revision "$REV" --grants-file grants.json
buckyos aiws macro publish macro-version --open-to alice --workspace "$WS"
buckyos aiws macro run macro-version --workspace "$WS"
buckyos aiws macro run macro-version --confirm-token "$CONFIRM_TOKEN" --yes --workspace "$WS"
```

Use the `confirm_token` from the reviewed preview. A grant, source or input change can invalidate it.
Start a new preview if it expires. The owner can use `trial` in place of `run` to test a draft.
Only explicitly granted background collection may be scheduled. Use `resume` to check an interrupted
operation and `retry-write` to apply the saved results again.

The AIWS section of `buckyos command describe bucket ls` documents listing one bound prefix. Bind
`{"target":"obj://bucket/user/build/alice/project/releases/"}` or the equivalent bare bucket path.
For media progress, bind `task.get` to `{"task_id":"t-parent","children":["t-child"]}`.
A macro requesting resource `transcode` can read its progress with
`await aiws.buckyos.command('task.get', { resource: 'transcode' })` and request the approved direct
child by adding `child: 't-child'`. Results expose phase, outcome and progress. CLI management,
session credentials, raw RPC and direct access to the host process are unavailable to background
macros. These native commands use the delegated Agent session without any device operations. A bucket
reference carries no authority. Reading it requires current permission on the underlying object.

### External programs and file copies

Grant `external.run` separately for each approved invocation template. A grant for a prepared
development account could look like this.

```json
{
  "id": "external.run",
  "version": 1,
  "resource": "dev",
  "agent": "jarvis.example.com",
  "max_calls": 1,
  "schedule": false,
  "binding": {
    "runtime_id": "dev",
    "executor_id": "builder-1",
    "profile_id": "exec-builder",
    "account": "builder",
    "uid": 1002,
    "root": "/home/builder",
    "cwd": "work",
    "program": "git",
    "argv": ["clone", "--", "https://example.com/team/app.git", {"param":"directory","type":"id"}],
    "env": {},
    "timeout_ms": 600000,
    "max_output_bytes": 65536
  }
}
```

Use `node_did` in place of `executor_id` on a Zone node. Set `account` to the OS account name and
`uid` to the device-reported UID. Omit `uid` only on a device that reports none. The root must match
an existing profile root. The relative working directory must already exist. Running a program grants
access to that account's local files and credentials. Use an isolated account for candidate code and
keep secrets off the command line and out of the grant. The profile needs Exec, Query and Cancel.
Existing AIWS job profiles cannot provide these rights. Rebind, review and publish before running.

The macro calls
`await aiws.buckyos.command('external.run', {resource:'dev', directory:'checkout-1'})`.
Each declared parameter fills exactly one argument. Use `id` for a short identifier,
`{"param":"mode","type":"enum","values":["check","report"]}` for fixed choices or
`{"param":"request","type":"json"}` for an object serialized as data to a trusted tool.
The tool must validate its input and must never evaluate the argument as code. All other arguments
are literal. An invocation starts one program with the selected environment overrides. Git handles
the download on the device. An existing checkout can be tested by granting the test script directly.

The receipt reports `state`, `exit_code`, `signal`, `duration_ms`, `stdout`, `stderr`, per-stream
truncation flags, `store_id` and `op_id`. A nonzero exit is still an `exited` process. The macro decides
whether that outcome is acceptable. Use `resume` to check an interrupted operation under its original
IDs. Use `retry-write` for a result conflict.

To transfer a file, grant `file.copy@1` on another resource. Bind the destination device with the
same device identity fields and root, then add a `source` object with the corresponding source fields,
`from` and `to` paths relative to those roots and `max_bytes` up to 256 MiB. A final `{sha256}`
component can name the approved digest. Both parent directories must exist. The source needs Stat,
Read and Query. The destination needs Stat, Write, Rename and Query. Call
`await aiws.buckyos.command('file.copy', {resource:'signingInput', sha256, size})` with a lowercase
SHA-256 digest and optional expected length. The source and received file are checked before
completion. Continue only after a `completed` receipt. Running a second command never transfers
files. A legacy plan that requires implicit imports now returns `COMMAND_REBIND_REQUIRED`. Existing
in-flight receipts can still be checked.

### Reading GitHub issues

`github.issues@1` takes a repository in `repo` and an optional nonnegative safe integer `offset`
that defaults to zero. Omit `since` to list open issues. Set `since` to a UTC timestamp such as
`2026-01-01T00:00:00Z` to include changes to closed issues. Keep this filter unchanged during a scan.

Each call reads one GitHub page of up to 100 rows in ascending update order. The result contains the
repository `id`, `items` and `truncated`. While `truncated` is true, add `items.length` to `offset` and
repeat the call. Count every row, including pull requests, before filtering. Pull requests have
`pull: true` and an empty body. Issue bodies include up to 6,000 characters. The device may return
part of a page to keep the UTF-8 receipt within 256 KiB. A full final page requires one more call,
which returns an empty list and `truncated: false`.

### AIWS project worktrees

The Vibe Coding project tool in `cli/runtime/vibe.ts` is an optional program installed on a
prepared device. Grant its invocation through `external.run`. Pin the role and absolute configuration
path before the single JSON parameter. The device configuration identifies the account, workspace,
allowed actions and local checkout paths with their approved branches. The tool handles Git,
repository layout, isolation and locks. Preview the primary checkout, approve the prepare script
at its exact commit, then sync and develop on the same device. Keep incomplete worktrees while
reconciling interrupted calls. Authorize publishing, GitHub operations and file copies separately.

The runner checks out the approved product commit in a temporary source directory. The executable
reads a JSON object on stdin containing `phase`, `version`, `versionRoot`, `root`, `primary` and
`repos`. Task calls add `task`, `worktree` and `description`, with the task name as the sole positional
argument. During `plan`, print a JSON object such as

```json
{"cwd":".","repos":[{"name":"app","repo":"example/app","base":"main","role":"write"}]}
```

Choose `.` or a participating repository name for `cwd`. Task plans also specify a `branch` on each
`write` entry. Use `read` for a detached dependency and `skip` to omit a tree. A product shell
repository can omit itself. The runner mounts the prepared group for `apply` and checks the exit
status and actual Git layout. The script runs in a private root with the approved checkout at
`/source`, system tools and no network. Only task write repositories are writable.

Use a non-root Linux execution account with Git, the chosen coding tool, and util-linux supporting
`unshare --map-current-user --keep-caps`, `mount`, `setpriv` and `chroot`. The host must allow
unprivileged user, mount, PID and network namespaces. The runner stops if it cannot enforce the
write boundary. The tool keeps its workspace records under the approved working directory.
Restore the original mount and workspace marker when identity checks fail. The workspace directory
contains `git/`, `state/`, `versions/<version>/base/` and `versions/<version>/tasks/<task>/`.
Changing the execution Agent requires a fresh grant.

Run `deno test -A tests/aiws_project_test.ts` from `cli/` on a compatible host for the local Git
and mount isolation tests. They use a scripted coding tool and local Git bundles.

## Verification

```bash
pnpm run check:cli
pnpm run test:cli
pnpm run test:cli-conformance
pnpm run test:tarball
pnpm run test:release-manifest
```

The conformance test executes registry/error cases and a complete PIKG lifecycle under both hosts,
then compares normalized stdout/stderr, exit codes and every generated file digest. The tarball test
installs the real package with npm and pnpm in paths containing spaces and non-ASCII characters and
runs the developer workflow with Node only. The release-manifest smoke also creates a deterministic
CycloneDX SBOM containing the production dependency graph, npm tarball hashes, lockfile hash, and
the pinned system Deno version and digest.
