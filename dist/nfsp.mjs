const NFSP_VERSION = "nfsp/0";
const liveRef = (nodeId, gen = 0) => ({
  type: "live",
  node_id: nodeId,
  gen
});
const ARCHIVE_SEGMENT = "@";
const ARCHIVE_BRANCH = "archive";
const ARCHIVE_INNER_ROOT = "/archive";
const archiveInnerPath = (member) => member.replace(/^\/+|\/+$/g, "") ? `${ARCHIVE_INNER_ROOT}/${member.replace(/^\/+|\/+$/g, "")}` : ARCHIVE_INNER_ROOT;
const archiveObjectRef = (objId, member = "") => ({ type: "object", obj_id: objId, inner_path: archiveInnerPath(member) });
const archivePath = (filePath, member = "") => {
  const m = member.replace(/^\/+|\/+$/g, "");
  return `${filePath.replace(/\/+$/, "")}/${ARCHIVE_SEGMENT}/${ARCHIVE_BRANCH}${m ? `/${m}` : ""}`;
};
const archiveExtensionOf = (name, extensions) => {
  const lower = name.toLowerCase();
  let best = null;
  for (const ext of extensions) {
    if (lower.length > ext.length + 1 && lower.endsWith(`.${ext}`) && (best === null || ext.length > best.length))
      best = ext;
  }
  return best;
};
const ARCHIVE_ERROR_CODES = ["PASSWORD_REQUIRED", "PASSWORD_INVALID", "ARCHIVE_CORRUPT"];
const toLocator = (at) => {
  if (typeof at === "string") {
    if (at.includes("://"))
      return { uri: at };
    return { realm: "dfs", path: at };
  }
  if ("type" in at)
    return { ref: at };
  return at;
};
const APP_GRANT_FEATURE = "grant.app";
const toShareSource = (source) => typeof source === "object" && ("bucket_id" in source || "obj_ids" in source || "obj_id" in source && !("type" in source)) ? source : toLocator(source);
const newIdempotencyKey = () => typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
class NfspError extends Error {
  constructor(body, httpStatus) {
    super(`${body.code}: ${body.message}`);
    this.name = "NfspError";
    this.code = body.code;
    this.httpStatus = httpStatus;
    this.details = Object.fromEntries(Object.entries(body).filter(([key]) => key !== "code" && key !== "message"));
  }
}
class NfspClient {
  constructor(opts) {
    this.session = null;
    this.seq = 0;
    this.helloResult = null;
    this.renewal = null;
    this.sessionToken = opts.sessionToken;
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.fetchFn = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.chunkSize = opts.uploadChunkSize ?? 8 * 1024 * 1024;
    this.grantId = opts.grant;
  }
  get sessionId() {
    return this.session;
  }
  /** The Preview Pipeline converter reported by hello (null before hello). */
  get reprCapability() {
    var _a;
    return ((_a = this.helloResult) == null ? void 0 : _a.repr) ?? null;
  }
  /** Archive formats this server opens (null before hello or when it opens none). */
  get archiveCapability() {
    var _a, _b;
    return ((_b = (_a = this.helloResult) == null ? void 0 : _a.archive) == null ? void 0 : _b.available) ? this.helloResult.archive : null;
  }
  /** Whether files with this name open as archives here (`hello.archive`). */
  opensArchive(name) {
    var _a;
    const formats = ((_a = this.archiveCapability) == null ? void 0 : _a.formats) ?? [];
    return archiveExtensionOf(name, formats.flatMap((f) => f.extensions)) !== null;
  }
  /** Features advertised by the server in hello (empty before hello). */
  get features() {
    var _a;
    return ((_a = this.helloResult) == null ? void 0 : _a.features) ?? [];
  }
  get limits() {
    var _a;
    return ((_a = this.helloResult) == null ? void 0 : _a.limits) ?? null;
  }
  // ---------- session ----------
  /**
   * Opens the session every other call needs. It is needed once: the server forgets sessions when
   * it restarts, and the client then opens a new one for the same identity on its own. When the
   * caller is somebody else by then, calls fail with `reason: "session_principal_changed"` until
   * `hello()` is called again; drop what was cached for the previous identity first.
   */
  async hello(clientFeatures) {
    this.clientFeatures = clientFeatures;
    return this.adopt(await this.requestHello());
  }
  async requestHello() {
    const args = { versions: [NFSP_VERSION] };
    if (this.clientFeatures)
      args.features = this.clientFeatures;
    return await this.post("hello", { args });
  }
  adopt(r) {
    this.session = r.session;
    this.seq = 0;
    this.helloResult = r;
    return r;
  }
  async bye() {
    try {
      await this.post("bye", this.envelope({}));
    } catch (e) {
      if (!isSessionExpired(e))
        throw e;
    }
    this.session = null;
    this.helloResult = null;
  }
  /** Replaces the session `expired` unless another request already did; the identity must not change. */
  renewSession(expired) {
    if (this.session !== expired)
      return Promise.resolve();
    this.renewal ?? (this.renewal = this.requestHello().then((r) => {
      var _a, _b, _c;
      if (this.session !== expired)
        return;
      const before = (_a = this.helloResult) == null ? void 0 : _a.identity;
      if ((before == null ? void 0 : before.role) !== ((_b = r.identity) == null ? void 0 : _b.role) || (before == null ? void 0 : before.user_id) !== ((_c = r.identity) == null ? void 0 : _c.user_id)) {
        throw new NfspError({ code: "PERMISSION_DENIED", message: "session belongs to another principal; call hello() again", reason: "session_principal_changed" }, 403);
      }
      this.adopt(r);
    }).finally(() => {
      this.renewal = null;
    }));
    return this.renewal;
  }
  // ---------- resolve / stat / list / batch ----------
  async resolve(at, want) {
    return await this.call("resolve", { at: toLocator(at), want });
  }
  /** stat with an optional child `name` step (server-side walk). */
  async stat(at, opts) {
    return await this.call("stat", {
      at: toLocator(at),
      want: opts == null ? void 0 : opts.want,
      args: (opts == null ? void 0 : opts.name) ? { name: opts.name } : {}
    });
  }
  async list(at, opts, want) {
    return await this.call("list", {
      at: toLocator(at),
      want,
      args: opts ?? {}
    });
  }
  async batch(start, ops, onError = "abort") {
    return await this.call("batch", {
      args: { start: toLocator(start), ops, on_error: onError }
    });
  }
  // ---------- structure writes ----------
  /**
   * Ref form: create one child under `parent` (optional CAS via
   * `expectedRevision`). Path form: pass a dfs path string and no name —
   * behaves like `mkdir -p` (idempotent, no CAS).
   */
  async mkdir(parent, name, opts) {
    const args = {};
    if (name !== void 0)
      args.name = name;
    if (opts == null ? void 0 : opts.expectedRevision)
      args.expected_revision = opts.expectedRevision;
    return await this.write("mkdir", { at: toLocator(parent), args });
  }
  async move(from, to, opts) {
    return await this.write("move", {
      args: {
        from: { parent_ref: from.parentRef, name: from.name },
        to: { parent_ref: to.parentRef, name: to.name },
        expected_from_revision: opts == null ? void 0 : opts.expectedFromRevision,
        expected_to_revision: opts == null ? void 0 : opts.expectedToRevision
      }
    });
  }
  /** Destroys a native entry. Reference entries must use `unlink` instead. */
  async delete(parent, name, opts) {
    return await this.write("delete", {
      at: toLocator(parent),
      args: {
        name,
        recursive: opts == null ? void 0 : opts.recursive,
        expected_revision: opts == null ? void 0 : opts.expectedRevision
      }
    });
  }
  async bindRef(parentRef, name, targetRef, opts) {
    return await this.write("bind_ref", {
      args: {
        parent_ref: parentRef,
        name,
        target_ref: targetRef,
        expected_revision: opts == null ? void 0 : opts.expectedRevision
      }
    });
  }
  /** Removes a reference entry (`be_*`) only; the target is never touched. */
  async unlink(entryRef, opts) {
    return await this.write("unlink", {
      args: { entry_ref: entryRef, expected_revision: opts == null ? void 0 : opts.expectedRevision }
    });
  }
  // ---------- content writes (open_write / tus / commit_file / probe) ----------
  async openWrite(target) {
    const args = "ref" in target ? { ref: target.ref } : { parent_ref: target.parentRef, name: target.name, size: target.size };
    return await this.write("open_write", { args });
  }
  /** Current upload offset (tus HEAD) — resume point after interruption. */
  async uploadOffset(fbHandle) {
    const resp = await this.fetchFn(`${this.baseUrl}/nfs/v1/uploads/${fbHandle}`, {
      method: "HEAD",
      headers: await this.authHeaders()
    });
    if (!resp.ok)
      throw await this.httpError(resp);
    return Number(resp.headers.get("Upload-Offset") ?? "0");
  }
  /** One tus PATCH. Returns the new offset. */
  async uploadChunk(fbHandle, offset, chunk) {
    const resp = await this.fetchFn(`${this.baseUrl}/nfs/v1/uploads/${fbHandle}`, {
      method: "PATCH",
      headers: {
        ...await this.authHeaders(),
        "Upload-Offset": String(offset),
        "Content-Type": "application/offset+octet-stream"
      },
      body: chunk
    });
    if (resp.status !== 204)
      throw await this.httpError(resp);
    return Number(resp.headers.get("Upload-Offset") ?? String(offset + chunk.byteLength));
  }
  /** Uploads a whole buffer in chunks, resuming from the server's offset. */
  async uploadContent(fbHandle, content, onProgress) {
    let offset = await this.uploadOffset(fbHandle);
    while (offset < content.byteLength) {
      const chunk = content.subarray(offset, Math.min(offset + this.chunkSize, content.byteLength));
      offset = await this.uploadChunk(fbHandle, offset, chunk);
      onProgress == null ? void 0 : onProgress(offset, content.byteLength);
    }
  }
  async abortWrite(leaseId) {
    await this.write("abort_write", { args: { lease_id: leaseId } });
  }
  async authHeaders() {
    var _a;
    const token = await ((_a = this.sessionToken) == null ? void 0 : _a.call(this));
    return token ? { Authorization: `Bearer ${token}` } : {};
  }
  async commitFile(parent, name, source, opts) {
    const args = {
      name,
      overwrite: opts == null ? void 0 : opts.overwrite,
      expected_revision: opts == null ? void 0 : opts.expectedRevision
    };
    if ("fbHandle" in source) {
      args.fb_handle = source.fbHandle;
      if (source.leaseId)
        args.lease_id = source.leaseId;
    } else {
      args.hash = source.hash;
    }
    return await this.write("commit_file", { at: toLocator(parent), args });
  }
  async commitObject(parent, name, objId, opts) {
    return await this.write("commit_object", {
      at: toLocator(parent),
      args: { name, obj_id: objId, overwrite: opts == null ? void 0 : opts.overwrite, expected_revision: opts == null ? void 0 : opts.expectedRevision, lease_id: opts == null ? void 0 : opts.leaseId }
    });
  }
  /** Which of these digests must be uploaded (§ probe / 秒传). */
  async probe(digests) {
    return await this.call("probe", { args: { digests } });
  }
  /**
   * Convenience: open_write + chunked tus upload + commit_file.
   * Overwrites an existing file only when `opts.overwrite` is set.
   */
  async uploadFile(parentRef, name, content, opts) {
    const ow = await this.openWrite({ parentRef, name, size: content.byteLength });
    await this.uploadContent(ow.fb_handle, content, opts == null ? void 0 : opts.onProgress);
    return this.commitFile({ ref: parentRef }, name, {
      fbHandle: ow.fb_handle,
      leaseId: ow.lease.lease_id
    }, { overwrite: opts == null ? void 0 : opts.overwrite });
  }
  // ---------- data plane read ----------
  /**
   * URL for `GET /nfs/v1/read/{node_id}` (usable in <img>, <a download>, …).
   * It carries no token: same-origin requests authenticate with the SSO cookie,
   * anything else only reads public paths.
   */
  readUrl(nodeId, opts) {
    const params = new URLSearchParams();
    if (opts == null ? void 0 : opts.download)
      params.set("download", "1");
    if (opts == null ? void 0 : opts.name)
      params.set("name", opts.name);
    if (this.grantId)
      params.set("grant", this.grantId);
    const qs = params.size > 0 ? `?${params.toString()}` : "";
    return `${this.baseUrl}/nfs/v1/read/${encodeURIComponent(nodeId)}${qs}`;
  }
  /** Reads file content; `range` is inclusive byte positions. */
  async readFile(nodeId, opts) {
    const headers = await this.authHeaders();
    if (opts == null ? void 0 : opts.range) {
      headers.Range = `bytes=${opts.range.start}-${opts.range.end ?? ""}`;
    }
    if (opts == null ? void 0 : opts.ifNoneMatch)
      headers["If-None-Match"] = opts.ifNoneMatch;
    const resp = await this.fetchFn(this.readUrl(nodeId), { headers, cache: "no-store" });
    if (!resp.ok && resp.status !== 304)
      throw await this.httpError(resp);
    return resp;
  }
  // ---------- meta ----------
  async getMeta(target, ns) {
    const loc = toLocator(target);
    const args = { ns };
    if (loc.ref)
      args.ref = loc.ref;
    return await this.call("get_meta", { at: loc, args });
  }
  /** v1: only `ns: "user"` records are writable. */
  async setMeta(target, records) {
    const loc = toLocator(target);
    const args = { records };
    if (loc.ref)
      args.ref = loc.ref;
    return await this.write("set_meta", { at: loc, args });
  }
  // ---------- ratings ----------
  /**
   * Sets (0–5) or clears (`null`) one rating on the target's content. A user sets their own;
   * a service (the Admin session) sets the rating of the `rater` it names.
   */
  async ratingSet(target, value, opts) {
    const args = { value, rater: opts == null ? void 0 : opts.rater };
    if (typeof target === "object" && "obj" in target) {
      args.obj = target.obj;
      return await this.write("rating.set", { args });
    }
    return await this.write("rating.set", { at: toLocator(target), args });
  }
  /** All ratings of each object (`objs`) and path (`ats`) the caller can read, with the caller's own. */
  async ratingGet(items) {
    var _a;
    const ats = (_a = items.ats) == null ? void 0 : _a.map((at) => pruneUndefined(toLocator(at)));
    return await this.call("rating.get", { args: { objs: items.objs, ats } });
  }
  // ---------- search ----------
  async search(q, opts, want) {
    return await this.call("search", {
      want,
      args: {
        q,
        limit: opts == null ? void 0 : opts.limit,
        cursor: opts == null ? void 0 : opts.cursor,
        scope: (opts == null ? void 0 : opts.scope) !== void 0 ? toLocator(opts.scope) : void 0,
        modes: opts == null ? void 0 : opts.modes
      }
    });
  }
  // ---------- views & collections ----------
  async openView(viewId, want) {
    return await this.call("open_view", { want, args: { view_id: viewId } });
  }
  async createCollection(title, collectionId, want) {
    return await this.write("create_collection", {
      want,
      args: { title, collection_id: collectionId }
    });
  }
  async openCollection(collectionId, want) {
    return await this.call("open_collection", {
      want,
      args: { collection_id: collectionId }
    });
  }
  async collectionPatch(ref, ops, opts) {
    return await this.write("collection_patch", {
      args: { ref, ops, expected_revision: opts == null ? void 0 : opts.expectedRevision }
    });
  }
  // ---------- grants ----------
  /**
   * Lets one of the user's Apps read a folder as itself, for `ttl` seconds (30 days when omitted).
   * Only the system's own pages may ask; an App opens the system's folder dialog instead.
   */
  async grant(subtree, appInstance, opts) {
    return await this.write("grant", {
      args: { subtree: toLocator(subtree), app_instance: appInstance, ops: opts == null ? void 0 : opts.ops, ttl: opts == null ? void 0 : opts.ttl }
    });
  }
  /** The folders Apps of this user may read right now. */
  async listGrants() {
    return (await this.call("list_grants", {})).grants;
  }
  async revoke(capId) {
    return await this.write("revoke", { args: { cap_id: capId } });
  }
  // ---------- acl ----------
  async getAcl(at) {
    return await this.call("get_acl", { at: toLocator(at) });
  }
  /** Replaces the node's own record; `inherit: true` with no entries removes it. */
  async setAcl(at, acl, opts) {
    return await this.write("set_acl", {
      at: toLocator(at),
      args: { inherit: acl.inherit, entries: acl.entries, expected_revision: opts == null ? void 0 : opts.expectedRevision }
    });
  }
  /** Every ACL record the caller may manage (all of them for the zone owner). */
  async listAcls() {
    return await this.call("list_acls", {});
  }
  // ---------- Preview Pipeline ----------
  /** Ensures a preview of `at` (or `args.source`); idempotent per work key. */
  async repr(at, args = {}) {
    return await this.call("repr", { at: at ? toLocator(at) : void 0, args: { ...args } });
  }
  /** Queries a work this principal ensured; never starts an attempt. */
  async getRepr(workKey) {
    return await this.call("get_repr", { args: { work_key: workKey } });
  }
  // ---------- archives ----------
  /** Checks a password against an encrypted member (`at` a member or the archive root) and keeps it for this session. */
  async archiveUnlock(at, password) {
    return await this.call("archive.unlock", { at: toLocator(at), args: { password } });
  }
  /** Forgets this user's passwords for one archive (`at` its root) or for all archives. */
  async archiveForget(at) {
    if (typeof at === "object" && "all" in at)
      return await this.call("archive.forget", { args: { all: true } });
    return await this.call("archive.forget", { at: toLocator(at) });
  }
  // ---------- shares (`share.*`) ----------
  async shareCapabilities() {
    return await this.call("share.capabilities", {});
  }
  /** Side-effect free: size, exclusions, existing links, Public state, target fit. */
  async sharePlan(source, opts) {
    return await this.call("share.plan", {
      args: { source: toShareSource(source), intent: opts == null ? void 0 : opts.intent, target: opts == null ? void 0 : opts.target, source_app: opts == null ? void 0 : opts.sourceApp }
    });
  }
  /** Snapshots the source and creates a link. Large sources return `state: 'running'`. */
  async shareCreate(source, policy, opts) {
    return await this.write("share.create", {
      args: {
        source: toShareSource(source),
        source_app: opts == null ? void 0 : opts.sourceApp,
        policy,
        title: opts == null ? void 0 : opts.title,
        idempotency_key: (opts == null ? void 0 : opts.idempotencyKey) ?? newIdempotencyKey(),
        plan_fingerprint: opts == null ? void 0 : opts.planFingerprint,
        source_hint: opts == null ? void 0 : opts.sourceHint
      }
    });
  }
  async shareOperation(operationId, opts) {
    return await this.call("share.operation", {
      args: { operation_id: operationId, cancel: opts == null ? void 0 : opts.cancel }
    });
  }
  /** The handoff a target app was launched with (`handoff.launch` carries its share id). */
  async shareHandoff(shareId) {
    const op = await this.call("share.operation", { args: { share_id: shareId } });
    return op.handoff ?? null;
  }
  /** Polls a running operation until it settles. */
  async waitShareOperation(op, opts) {
    var _a, _b;
    let cur = op;
    while (cur.state === "running" || cur.state === "preparing") {
      if ((_a = opts == null ? void 0 : opts.signal) == null ? void 0 : _a.aborted)
        throw new DOMException("aborted", "AbortError");
      await new Promise((r) => setTimeout(r, (opts == null ? void 0 : opts.intervalMs) ?? 1e3));
      cur = await this.shareOperation(cur.operation_id);
      (_b = opts == null ? void 0 : opts.onProgress) == null ? void 0 : _b.call(opts, cur);
    }
    return cur;
  }
  async shareGet(shareId) {
    return await this.call("share.get", { args: { share_id: shareId } });
  }
  async shareList(filter) {
    const source = (filter == null ? void 0 : filter.source) === void 0 || typeof filter.source === "string" ? filter == null ? void 0 : filter.source : toShareSource(filter.source);
    return await this.call("share.list", {
      args: {
        kind: filter == null ? void 0 : filter.kind,
        status: filter == null ? void 0 : filter.status,
        source,
        obj_id: filter == null ? void 0 : filter.objId,
        q: filter == null ? void 0 : filter.q,
        include_hidden: filter == null ? void 0 : filter.includeHidden,
        limit: filter == null ? void 0 : filter.limit,
        cursor: filter == null ? void 0 : filter.cursor
      }
    });
  }
  /** `password: null` removes it, `expires_at: null` = no expiry. REVISION_CONFLICT carries `current`. */
  async shareUpdate(shareId, revision, changes, reason) {
    return await this.write("share.update", {
      args: { share_id: shareId, revision, changes, reason }
    });
  }
  async shareStop(shareId, revision, reason) {
    return await this.write("share.stop", {
      args: { share_id: shareId, revision, reason }
    });
  }
  async shareHide(shareId, hidden) {
    return await this.write("share.hide", { args: { share_id: shareId, hidden } });
  }
  /** Snapshot for an app target; the result's `handoff.launch` opens the app. `caption` is for the target alone. */
  async shareAppHandoff(source, targetApp, opts) {
    return await this.write("share.app.handoff", {
      args: {
        source: toShareSource(source),
        source_app: opts == null ? void 0 : opts.sourceApp,
        target_app: targetApp,
        title: opts == null ? void 0 : opts.title,
        caption: opts == null ? void 0 : opts.caption,
        idempotency_key: (opts == null ? void 0 : opts.idempotencyKey) ?? newIdempotencyKey()
      }
    });
  }
  /** What the target app did; older facts (by `observedAt`, ms) are refused. */
  async shareAppReport(shareId, deliveryState, opts) {
    return await this.write("share.app.report", {
      args: {
        share_id: shareId,
        delivery_state: deliveryState,
        business_ref: opts == null ? void 0 : opts.businessRef,
        error: opts == null ? void 0 : opts.error,
        observed_at: (opts == null ? void 0 : opts.observedAt) ?? Date.now()
      }
    });
  }
  async sharePublicList(opts) {
    return await this.call("share.public.list", { args: { refresh: opts == null ? void 0 : opts.refresh } });
  }
  async shareStats(opts) {
    return await this.call("share.stats", {
      args: { share_id: opts == null ? void 0 : opts.shareId, from: opts == null ? void 0 : opts.from, to: opts == null ? void 0 : opts.to, granularity: opts == null ? void 0 : opts.granularity }
    });
  }
  // ---------- watch (SSE) ----------
  /** Whether the server offers the watch stream; ask again after every `hello()`. */
  get canWatch() {
    return this.features.includes("watch.sse");
  }
  /**
   * Opens the watch stream. `tokens` filters to specific containers using the
   * `watch_token` returned by list. The stream is lossy by contract: on any
   * `resync` event, re-list watched containers.
   *
   * Throws `UNSUPPORTED`, without asking the server, when it does not offer
   * watch (`canWatch`) or when `tokens` is given but empty: list hands out no
   * token when there is nothing to watch, and an unfiltered stream is not a
   * substitute. Do not retry it; re-check what you care about instead.
   */
  watch(opts) {
    if (!this.session)
      throw new Error("watch requires an active session; call hello() first");
    const controller = new AbortController();
    if (opts == null ? void 0 : opts.signal) {
      opts.signal.addEventListener("abort", () => controller.abort(), { once: true });
    }
    const connect = async () => {
      var _a;
      if (!this.canWatch || ((_a = opts == null ? void 0 : opts.tokens) == null ? void 0 : _a.length) === 0) {
        throw new NfspError({ code: "UNSUPPORTED", message: "the server offers no watch stream for this" }, 501);
      }
      const params = new URLSearchParams({ session: this.session ?? "" });
      if (opts == null ? void 0 : opts.tokens)
        params.set("tokens", opts.tokens.join(","));
      const resp = await this.fetchFn(`${this.baseUrl}/nfs/v1/watch?${params.toString()}`, {
        headers: { ...await this.authHeaders(), Accept: "text/event-stream" },
        signal: controller.signal
      });
      if (!resp.ok)
        throw await this.httpError(resp);
      return resp;
    };
    const open = () => this.withSession(connect);
    async function* events() {
      const resp = await open();
      if (!resp.body)
        throw new Error("watch failed: no response body");
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      try {
        for (; ; ) {
          const { done, value } = await reader.read();
          if (done)
            return;
          buf += decoder.decode(value, { stream: true });
          for (; ; ) {
            const sep = buf.indexOf("\n\n");
            if (sep < 0)
              break;
            const frame = buf.slice(0, sep);
            buf = buf.slice(sep + 2);
            let event = "message";
            let id;
            const dataLines = [];
            for (const line of frame.split("\n")) {
              if (line.startsWith("event:"))
                event = line.slice(6).trim();
              else if (line.startsWith("data:"))
                dataLines.push(line.slice(5).trim());
              else if (line.startsWith("id:"))
                id = line.slice(3).trim();
            }
            if (dataLines.length === 0 && event === "message")
              continue;
            let data = {};
            if (dataLines.length > 0) {
              try {
                data = JSON.parse(dataLines.join("\n"));
              } catch {
                data = { raw: dataLines.join("\n") };
              }
            }
            yield { event, data, id };
          }
        }
      } finally {
        reader.cancel().catch(() => {
        });
      }
    }
    const it = events();
    it.close = () => controller.abort();
    return it;
  }
  // ---------- envelope plumbing ----------
  /** Read-path call: no seq. Throws NfspError on `ok:false`. */
  async call(method, extras) {
    return this.withSession(() => this.post(method, this.envelope(extras)));
  }
  /**
   * Runs `request`, and once more in a new session when the server no longer knows this one
   * (it restarted). The server refuses before it executes anything, so the second run is safe.
   */
  async withSession(request) {
    const session = this.session;
    try {
      return await request();
    } catch (e) {
      if (session === null || !isSessionExpired(e))
        throw e;
      await this.renewSession(session);
      return request();
    }
  }
  /**
   * Write-path call: assigns the next seq once and reuses it across network
   * retries so the server's replay window guarantees exactly-once.
   *
   * The window is gone when the server restarted between two attempts: whether the first one was
   * carried out is unknown, so the call fails with `reason: "session_expired"` and the caller has
   * to read the state back.
   */
  async write(method, extras, retries = 2) {
    let body = {};
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        if (attempt > 0)
          return await this.post(method, body);
        return await this.withSession(() => {
          body = { ...this.envelope(extras), seq: ++this.seq };
          return this.post(method, body);
        });
      } catch (e) {
        if (e instanceof NfspError)
          throw e;
        lastErr = e;
      }
    }
    throw lastErr;
  }
  envelope(extras) {
    const body = { args: pruneUndefined(extras.args ?? {}) };
    if (this.grantId)
      body.grant = this.grantId;
    if (this.session)
      body.session = this.session;
    if (extras.at)
      body.at = pruneUndefined(extras.at);
    if (extras.want)
      body.want = extras.want;
    return body;
  }
  async post(method, body) {
    var _a;
    const token = await ((_a = this.sessionToken) == null ? void 0 : _a.call(this));
    const resp = await this.fetchFn(`${this.baseUrl}/nfs/v1/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...token ? { Authorization: `Bearer ${token}` } : {} },
      body: JSON.stringify(body)
    });
    let parsed;
    try {
      parsed = await resp.json();
    } catch {
      throw new NfspError(
        { code: "INTERNAL", message: `non-JSON response (HTTP ${resp.status})` },
        resp.status
      );
    }
    if (parsed.ok !== true) {
      throw new NfspError(
        parsed.error ?? { code: "INTERNAL", message: "malformed error envelope" },
        resp.status
      );
    }
    return parsed.result;
  }
  async httpError(resp) {
    try {
      const parsed = await resp.json();
      if (parsed.error)
        return new NfspError(parsed.error, resp.status);
    } catch {
    }
    return new NfspError({ code: "INTERNAL", message: `HTTP ${resp.status}` }, resp.status);
  }
}
const isSessionExpired = (e) => e instanceof NfspError && e.details.reason === "session_expired";
const pruneUndefined = (obj) => {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== void 0)
      out[k] = v;
  }
  return out;
};
export {
  APP_GRANT_FEATURE,
  ARCHIVE_BRANCH,
  ARCHIVE_ERROR_CODES,
  ARCHIVE_INNER_ROOT,
  ARCHIVE_SEGMENT,
  NFSP_VERSION,
  NfspClient,
  NfspError,
  archiveExtensionOf,
  archiveInnerPath,
  archiveObjectRef,
  archivePath,
  liveRef,
  toLocator
};
//# sourceMappingURL=nfsp.mjs.map
