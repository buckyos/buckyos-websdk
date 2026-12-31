import { NfspError } from "./nfsp.mjs";
import { U as NdnError, ah as buildNamedObjectByJson, a6 as ObjId, Y as OBJ_TYPE_FILE, X as OBJ_TYPE_DIR, ak as bytesToHex, aC as sha256Utf8, aM as base64UrlDecodeToBytes, aP as decodeJwtHeaderWithoutVerify, aN as verifyJwtEdDSA } from "./ndn_types-3bdb04a8.mjs";
import { e as encodeObjQueryComponent, c as canonicalJson, b as objServiceUrl, n as normalizeObjectUrl, p as parseObjectUrl, d as objectSegments } from "./object_url-9f48e397.mjs";
const AIWORKSPACE_SERVICE_NAME = "aiworkspace";
class AiwsFailure extends Error {
  constructor(error) {
    super(`${error.code}${error.sub_code ? `/${error.sub_code}` : ""}: ${error.detail}`);
    this.name = "AiwsFailure";
    this.code = error.code;
    this.subCode = error.sub_code;
    this.data = error.data;
  }
}
function aiwsReferenceUrl(reference, workspaceId) {
  const ws = reference.workspace_id ?? workspaceId;
  if (!ws)
    throw new Error("reference names no workspace");
  const query = [];
  if (reference.mode === "fixed")
    query.push("mode=fixed");
  if (reference.selector != null)
    query.push(`selector=${encodeObjQueryComponent(canonicalJson(reference.selector))}`);
  if (reference.version != null)
    query.push(`version=${encodeObjQueryComponent(canonicalJson(reference.version))}`);
  const base = objServiceUrl("aiworkspace", [ws, "entities", reference.entity_id]);
  return normalizeObjectUrl(query.length ? `${base}?${query.join("&")}` : base);
}
function parseAiwsReferenceUrl(url) {
  const parsed = parseObjectUrl(url);
  const segments = objectSegments(parsed);
  if (parsed.kind !== "obj" || parsed.host.name !== "aiworkspace" || segments.length !== 3 || segments[1] !== "entities") {
    throw new Error(`${url} is not an AI Workspace entity url`);
  }
  const reference = {
    workspace_id: segments[0],
    entity_id: segments[2],
    mode: parsed.query.mode === "fixed" ? "fixed" : "live"
  };
  if (parsed.query.selector !== void 0)
    reference.selector = JSON.parse(parsed.query.selector);
  if (parsed.query.version !== void 0)
    reference.version = JSON.parse(parsed.query.version);
  return reference;
}
function pubName(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
}
const RESERVED_WORKSPACE_SLUGS = /* @__PURE__ */ new Set(["home", "kapi", "api", "s3", "bucket", "ndm", "nfs", "assets", "aiworkspace", "messagehub"]);
function aiwsPageUrl(publicBase, workspaceTitle, surface) {
  if (!publicBase)
    return null;
  const slug = pubName(workspaceTitle);
  const base = `${publicBase.replace(/\/+$/, "")}/${!slug || RESERVED_WORKSPACE_SLUGS.has(slug) ? "workspace" : slug}`;
  return surface ? `${base}/${pubName(surface.title) || "surface"}?${new URLSearchParams({ id: surface.id })}` : base;
}
function aiwsTarget(target) {
  return target.startsWith("/") || target.startsWith("~") ? { path: target } : { entity_id: target };
}
const AIWS_COMMIT_PART_BYTES = 6 * 1024 * 1024;
const AIWS_COMMIT_MAX_BYTES = 32 * 1024 * 1024;
const AIWS_COMMIT_MAX_OPERATIONS = 5e4;
const utf8 = new TextEncoder();
function jsonBytes(value) {
  const text = JSON.stringify(value);
  return text.length + (/[^\x00-\x7f]/.test(text) ? utf8.encode(text).length - text.length : 0);
}
function splitCommitOperations(operations, partBytes = AIWS_COMMIT_PART_BYTES) {
  const parts = [];
  let current = [];
  let size = 2;
  for (const op of operations) {
    const bytes = jsonBytes(op) + 1;
    if (current.length > 0 && size + bytes > partBytes) {
      parts.push(current);
      current = [];
      size = 2;
    }
    current.push(op);
    size += bytes;
  }
  if (current.length > 0 || parts.length === 0)
    parts.push(current);
  return parts;
}
function commitOverLimit(operations) {
  if (operations.length > AIWS_COMMIT_MAX_OPERATIONS)
    return { limit: "operations", value: operations.length, max: AIWS_COMMIT_MAX_OPERATIONS };
  let bytes = 2;
  for (const op of operations)
    bytes += jsonBytes(op) + 1;
  return bytes + 4096 > AIWS_COMMIT_MAX_BYTES ? { limit: "bytes", value: bytes, max: AIWS_COMMIT_MAX_BYTES } : null;
}
async function commitWithParts(call, request, options = {}) {
  var _a, _b;
  const method = options.method ?? "doc.commit";
  const operations = Array.isArray(request.operations) ? request.operations : [];
  const parts = splitCommitOperations(operations, options.partBytes ?? AIWS_COMMIT_PART_BYTES);
  if (parts.length <= 1)
    return await call(method, request);
  const { workspace_id, epoch, idempotency_key } = request;
  for (let attempt = 0; ; attempt++) {
    const staged = [];
    for (let part = 0; part < parts.length - 1; part++) {
      (_a = options.onPart) == null ? void 0 : _a.call(options, part + 1, parts.length);
      const held = await call("doc.stage", { workspace_id, epoch, idempotency_key, part, operations: parts[part] });
      if (!held || held.ok === false || typeof held.digest !== "string") {
        const error = (held == null ? void 0 : held.error) ?? { code: "STORAGE_IO_ERROR", retryable: true, detail: "doc.stage returned no digest" };
        return { status: "rejected", code: error.code, retryable: error.retryable, detail: error.detail, ...error.sub_code ? { sub_code: error.sub_code } : {}, errors: [error] };
      }
      staged.push(held.digest);
    }
    (_b = options.onPart) == null ? void 0 : _b.call(options, parts.length, parts.length);
    const result = await call(method, { ...request, staged, operations: parts[parts.length - 1] });
    if (attempt === 0 && (result == null ? void 0 : result.status) === "rejected" && result.sub_code === "STAGED_PARTS_MISSING")
      continue;
    return result;
  }
}
class AiWorkspaceClient {
  constructor(rpcClient) {
    this.rpcClient = rpcClient;
    this.raw = (method, params) => this.rpcClient.call(method, params);
  }
  async call(method, params) {
    const raw = await this.rpcClient.call(method, params);
    if (raw && typeof raw === "object" && raw.ok === false)
      throw new AiwsFailure(raw.error);
    return raw;
  }
  // ---- workspace
  /** A new Workspace; `name` (unique among the caller's, fixed) answers `NAME_CONFLICT` when the caller already uses it. */
  create(title, opts = {}) {
    return this.call("ws.create", { title, ...opts });
  }
  /** The caller's Workspace named `name`, created (titled `title`, else the name) when it has none. */
  ensure(name, title) {
    return this.call("ws.ensure", { name, ...title === void 0 ? {} : { title } });
  }
  /** The service clock (unix ms): calibrate against half the round trip. */
  time() {
    return this.call("ws.time", {});
  }
  list() {
    return this.call("ws.list", {});
  }
  info(workspace_id) {
    return this.call("ws.get_info", { workspace_id });
  }
  getUserState(workspace_id) {
    return this.call("ws.get_user_state", { workspace_id });
  }
  setUserState(workspace_id, entries, expect) {
    return this.call("ws.set_user_state", { workspace_id, entries, ...expect ? { expect } : {} });
  }
  // ---- document
  resolve(workspace_id, reference) {
    return this.call("doc.resolve", { workspace_id, reference });
  }
  resolvePath(workspace_id, path) {
    return this.call("doc.resolve", { workspace_id, path });
  }
  /** The native content (`target`: a path or an entity id, see `aiwsTarget`). */
  read(workspace_id, target, selector) {
    return this.call("doc.read", { workspace_id, ...aiwsTarget(target), ...selector ? { selector } : {} });
  }
  readView(workspace_id, target, view) {
    return this.call("doc.read", { workspace_id, ...aiwsTarget(target), selector: { ...view, kind: "table_view" } });
  }
  readMeta(workspace_id, target) {
    return this.call("doc.read", { workspace_id, ...aiwsTarget(target), as: "meta" });
  }
  /** One page of the plain-text body; follow `next_cursor` (bound to `etag`) for the rest. */
  readBody(workspace_id, target, params = {}) {
    return this.call("doc.read", { workspace_id, ...aiwsTarget(target), as: "body", ...params });
  }
  /** `doc.list`: the readable direct children of `at` (default `/`), in tree order. */
  listEntities(workspace_id, params = {}) {
    return this.call("doc.list", { workspace_id, ...params });
  }
  /** `doc.find`: a pre-order walk under `at` by name / title, type and schema. */
  findEntities(workspace_id, params = {}) {
    return this.call("doc.find", { workspace_id, ...params });
  }
  /** `doc.query { text }`: a literal (1–256 characters) in names, titles and bodies. */
  textQuery(workspace_id, text, params = {}) {
    return this.call("doc.query", { workspace_id, text, ...params });
  }
  /** `doc.query { sql }`: one SELECT over the logical tables (`FROM "/data/销售"`, `"~<entity_id>"`, an alias of `tables`). */
  sql(workspace_id, sql, params = {}) {
    return this.call("doc.query", { workspace_id, sql, ...params });
  }
  /** `doc.source_query`: rows of a URL table from its remote source. */
  sourceQuery(workspace_id, source_id, params) {
    return this.call("doc.source_query", { workspace_id, source_id, ...params });
  }
  /** `doc.list_annotations`: annotations anchored to `target_ids` and / or placed under `parent_id` (a canvas's
   * content folder holds its sticky notes and comments). */
  listAnnotations(workspace_id, params) {
    return this.call("doc.list_annotations", { workspace_id, ...params });
  }
  outline(workspace_id) {
    return this.call("doc.outline", { workspace_id });
  }
  prepare(workspace_id, request) {
    return commitWithParts(this.raw, { workspace_id, ...request }, { method: "doc.prepare" });
  }
  /** The three-state commit result (`status: accepted | conflict | rejected`), never thrown. One call per Commit
   * whatever its size (up to `AIWS_COMMIT_MAX_BYTES` / `AIWS_COMMIT_MAX_OPERATIONS`): a large one is sent in parts. */
  commit(workspace_id, request, options = {}) {
    return commitWithParts(this.raw, { workspace_id, ...request }, options);
  }
  getSubmission(workspace_id, epoch, idempotency_key) {
    return this.call("doc.get_submission", { workspace_id, epoch, idempotency_key });
  }
  /** Changes after `after_seq` (`filter.detail: "touched"` for the touched entities only). */
  getChanges(workspace_id, epoch, after_seq, opts = {}) {
    return this.call("doc.get_changes", { workspace_id, epoch, after_seq, ...opts.limit ? { limit: opts.limit } : {}, ...opts.touchedOnly ? { filter: { detail: "touched" } } : {} });
  }
  /** Long poll until the head passes `after_seq` (or `timeout_ms`). */
  waitChanges(workspace_id, after_seq, opts = {}) {
    return this.call("doc.wait_changes", { workspace_id, after_seq, ...opts });
  }
  /** A whole-Workspace package (`.bcanvas`): `download` names it in the owner's exports bucket. */
  exportDoc(workspace_id, mode, self_contained, include_notes) {
    return this.call("doc.export", { workspace_id, mode, self_contained, ...include_notes === void 0 ? {} : { include_notes } });
  }
  // ---- assets
  /** Register a FileObject as a staged asset: `{ bucket_id, key }` (the uploader's binding) or `{ obj_id }`.
   * `aspect` (`W:H`) centre-crops a picture off that ratio by more than 5%; the answer is then the crop and
   * `original` the picture as it came. */
  assetImportObject(workspace_id, source, options = {}) {
    return this.call("asset.import_object", { workspace_id, ...source, ...options.aspect ? { aspect: options.aspect } : {} });
  }
  assetBeginUpload(workspace_id, file) {
    return this.call("asset.begin_upload", { workspace_id, ...file });
  }
  assetFinishUpload(workspace_id, ticket, link) {
    return this.call("asset.finish_upload", { workspace_id, ticket, link });
  }
  dirList(workspace_id, entity_id, options = {}) {
    return this.call("dir.list", { workspace_id, entity_id, ...options });
  }
  dirQuery(workspace_id, entity_ids, options = {}) {
    return this.call("dir.query", { workspace_id, entity_ids, ...options });
  }
  // ---- Block-controls (code-registered layouts such as the mind map)
  controlsList() {
    return this.call("control.list", {});
  }
  controlsDescribe(kind) {
    return this.call("control.describe", { kind });
  }
  controlsImport(workspace_id, params) {
    return this.call("control.import", { workspace_id, ...params });
  }
  controlsExport(workspace_id, entity_id, format) {
    return this.call("control.export", { workspace_id, entity_id, ...format ? { format } : {} });
  }
  // ---- extension controls (README “Extension controls”; buckyos-websdk src/aiws_ext.ts drives them)
  /** Build one control's source files into the Workspace; `BUILD_FAILED` carries `data.diagnostics`. */
  extBuild(workspace_id, params) {
    return this.call("ext.build", { workspace_id, ...params });
  }
  /** The bundle of definitions (`purpose: pull` needs read only and synthesizes the source of never-built ones). */
  extExport(workspace_id, entity_ids, purpose = "package") {
    return this.call("ext.export", { workspace_id, entity_ids, purpose });
  }
  /** Into the caller's library: a `.pikg` object or one bound into the caller's `exports` bucket (consumed), or
   * definitions of a Workspace (`from` + `package`). */
  extInstall(params) {
    return this.call("ext.install", params);
  }
  /** Pack definitions (and what they build on, and templates of the Workspace) as an `aiws` `.pikg` into the caller's
   * `exports` bucket (unsigned). */
  extPack(workspace_id, entity_ids, pkg, templates) {
    return this.call("ext.pack", { workspace_id, entity_ids, package: pkg, ...templates ? { templates } : {} });
  }
  /** Rebuild imported definitions from the caller's library (same Zone; across Zones `ext.build { provenance, upgrade }`):
   * `EXT_LOCAL_CHANGES` when the snapshot was built locally since, unless `force`. */
  extUpgrade(params) {
    return this.call("ext.upgrade", { ...params });
  }
  /** Chosen Surfaces as a template snapshot: the manifest item, the definitions it needs and the files (base64) of
   * `templates/<id>/`. */
  extExportTemplate(params) {
    return this.call("ext.export_template", { ...params });
  }
  /** A new Workspace from a template of the caller's library (installing a template never creates one). A scene
   * template takes `data`: refused with `INVALID_SCHEMA` / `TEMPLATE_DATA_INVALID` and `data.problems` when it does not
   * fit, else bound into the Workspace and kept as `template_data`. */
  extCreateFromTemplate(params) {
    return this.call("ext.create_from_template", params);
  }
  /** What a scene template's data is: the schema (expanded and as documents), the wizard, the bindings. */
  extTemplateSchema(pkg_id, template_id) {
    return this.call("ext.template_schema", { pkg_id, template_id });
  }
  extAddFromTemplate(params) {
    return this.call("ext.add_from_template", params);
  }
  extListLibrary() {
    return this.call("ext.list_library", {});
  }
  extUninstall(pkg_id) {
    return this.call("ext.uninstall", { pkg_id });
  }
  /** A library package's controls with their bytes (base64): what a client relays into a Workspace of another Zone. */
  extLibraryBundle(pkg_id, idents) {
    return this.call("ext.library_bundle", { pkg_id, ...idents ? { idents } : {} });
  }
  /** Bring library controls into a Workspace of this Zone (one Commit). */
  extImport(workspace_id, items, opts = {}) {
    return this.call("ext.import", { workspace_id, items, ...opts });
  }
  // ---- runs (M3 executor protocol)
  runStart(workspace_id, program, params, idempotency_key) {
    return this.call("proc.start", { workspace_id, program, params, idempotency_key });
  }
  runGet(workspace_id, run_id) {
    return this.call("proc.get", { workspace_id, run_id });
  }
  runList(workspace_id, wish_id, limit) {
    return this.call("proc.list", { workspace_id, ...wish_id ? { wish_id } : {}, ...limit ? { limit } : {} });
  }
  runClaim(workspace_id, run_id, claim_token, executor) {
    return this.call("proc.claim", { workspace_id, run_id, claim_token, ...executor ? { executor } : {} });
  }
  runHeartbeat(workspace_id, run_id, attempt, progress) {
    return this.call("proc.heartbeat", { workspace_id, run_id, attempt, ...progress ? { progress } : {} });
  }
  runReport(workspace_id, report) {
    return this.call("proc.report", { workspace_id, ...report });
  }
  /** Take back what the run wrote: only the record that is current for its stage. When the outcome was changed since,
   * nothing is written and the answer is `status: "needs_confirm"` with what would be `lost`; again with `confirm`. */
  runRollback(workspace_id, run_id, opts = {}) {
    return this.call("proc.rollback", { workspace_id, run_id, ...opts.confirm ? { confirm: true } : {}, ...opts.session_id ? { session_id: opts.session_id } : {} });
  }
  runCancel(workspace_id, run_id) {
    return this.call("proc.cancel", { workspace_id, run_id });
  }
}
const str = { t: "str" };
const u64 = { t: "u64" };
const f64 = { t: "f64" };
const bool = { t: "bool" };
const strmap = { t: "strmap" };
const arr = (item) => ({ t: "arr", item });
const obj = (fields, flatten = false) => ({ t: "obj", fields, flatten });
const RUST_WHITESPACE = "\\u0009-\\u000d\\u0020\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const RUST_SURROUNDING_WHITESPACE = new RegExp(`^[${RUST_WHITESPACE}]|[${RUST_WHITESPACE}]$`);
const RUST_ANY_WHITESPACE = new RegExp(`[${RUST_WHITESPACE}]`);
const MAX_SAFE = Number.MAX_SAFE_INTEGER;
function invalid(message) {
  return new NdnError("InvalidData", message);
}
function setOwn(target, key, value) {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}
function shapeError(typeName, path, expected) {
  return new NdnError("DecodeError", `invalid ${typeName}: ${path} must be ${expected}`);
}
const isRecord$1 = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
function decodeValue(value, shape, path, typeName) {
  switch (shape.t) {
    case "str":
      if (typeof value !== "string")
        throw shapeError(typeName, path, "a string");
      return value;
    case "u64":
      if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
        throw shapeError(typeName, path, "a non-negative integer");
      }
      return value;
    case "f64":
      if (typeof value !== "number" || !Number.isFinite(value))
        throw shapeError(typeName, path, "a number");
      return value;
    case "bool":
      if (typeof value !== "boolean")
        throw shapeError(typeName, path, "a boolean");
      return value;
    case "json":
      return value;
    case "strmap": {
      if (!isRecord$1(value))
        throw shapeError(typeName, path, "an object");
      const out = {};
      for (const [key, item] of Object.entries(value)) {
        if (typeof item !== "string")
          throw shapeError(typeName, `${path}.${key}`, "a string");
        setOwn(out, key, item);
      }
      return out;
    }
    case "arr":
      if (!Array.isArray(value))
        throw shapeError(typeName, path, "an array");
      return value.map((item, i) => decodeValue(item, shape.item, `${path}[${i}]`, typeName));
    case "obj": {
      if (!isRecord$1(value))
        throw shapeError(typeName, path || typeName, "an object");
      const out = {};
      for (const field of shape.fields) {
        const raw = value[field.key];
        const fieldPath = path ? `${path}.${field.key}` : field.key;
        if (raw === void 0) {
          if (field.req)
            throw new NdnError("DecodeError", `invalid ${typeName}: missing field \`${field.key}\``);
          continue;
        }
        if (raw === null) {
          if (field.req || field.omit && !field.nullable)
            decodeValue(raw, field.shape, fieldPath, typeName);
          continue;
        }
        const decoded = decodeValue(raw, field.shape, fieldPath, typeName);
        if (field.omit === "false" && decoded === false)
          continue;
        if (field.omit === "empty" && (Array.isArray(decoded) ? decoded.length === 0 : isRecord$1(decoded) && Object.keys(decoded).length === 0))
          continue;
        setOwn(out, field.key, decoded);
      }
      if (shape.flatten) {
        const declared = new Set(shape.fields.map((f) => f.key));
        for (const [key, item] of Object.entries(value)) {
          if (!declared.has(key))
            setOwn(out, key, item);
        }
      }
      return out;
    }
  }
}
function hasFloat(value, path = "", allowed = []) {
  if (allowed.includes(path))
    return false;
  if (typeof value === "number")
    return !Number.isInteger(value);
  if (Array.isArray(value))
    return value.some((item) => hasFloat(item, path, allowed));
  if (isRecord$1(value)) {
    return Object.entries(value).some(([key, item]) => hasFloat(item, path ? `${path}.${key}` : key, allowed));
  }
  return false;
}
function fromJsonChecked(objType, value, shape, validate, opts = {}) {
  var _a;
  const label2 = opts.label ?? objType;
  if (!isRecord$1(value))
    throw invalid(`a ${label2} is a JSON object`);
  if (hasFloat(value, "", opts.floatPaths))
    throw invalid("floating point numbers are not allowed");
  (_a = opts.before) == null ? void 0 : _a.call(opts, value);
  const [objId] = buildNamedObjectByJson(objType, value);
  const decoded = decodeValue(value, shape, "", label2);
  validate(decoded);
  const [normalizedId] = buildNamedObjectByJson(objType, decoded);
  if (!normalizedId.equals(objId))
    throw invalid(`${label2} JSON is not in canonical form`);
  return [decoded, objId];
}
const charCount = (text) => Array.from(text).length;
const utf8Length = (text) => new TextEncoder().encode(text).length;
function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname !== "";
  } catch {
    return false;
  }
}
function parseObjIdLoose(value) {
  try {
    const id = ObjId.fromString(value);
    return id.objType !== "" && id.objHash.length === 32 ? id : null;
  } catch {
    return null;
  }
}
const OBJ_TYPE_FEED = "cyfeed";
const OBJ_TYPE_PRODUCT = "cyprod";
const OBJ_TYPE_ORDER = "cyorder";
const OBJ_TYPE_EVENT = "cyevent";
const OBJ_TYPE_MAIL = "cymail";
const OBJ_TYPE_FOOTPRINT = "cyfoot";
const FEED_NOUN_TYPES = [OBJ_TYPE_PRODUCT, OBJ_TYPE_ORDER, OBJ_TYPE_EVENT, OBJ_TYPE_MAIL, OBJ_TYPE_FOOTPRINT];
const FEED_MAX_OBJECT_BYTES = 65536;
const FEED_MAX_INLINE_TEXT = 8e3;
const FEED_MAX_MEDIA_PARTS = 9;
const FEED_TAG_LIMITS = [["topic", 16], ["person", 16], ["place", 4]];
const FEED_MAX_TAG_CHARS = 64;
const FEED_MAX_MENTIONS = 20;
const FEED_MAX_STATUS_TEXT = 40;
const FEED_MAX_STATUS_PRESET = 64;
const FEED_MAX_SOURCE_NAME = 120;
const FEED_KINDS = ["post", "comment"];
const FEED_COMMENT_TYPES = ["text", "like", "dislike", "bookmark", "repost", "quote"];
const FEED_ACTS = ["added", "changed", "removed"];
const KNOWN_CONTENT_TYPES = ["files", "text", "image", "video", "audio", "article", "link", "product", "order", "event", "email", "footprint"];
const WRAPS_RULE = {
  product: [null, OBJ_TYPE_PRODUCT],
  order: [OBJ_TYPE_ORDER],
  event: [OBJ_TYPE_EVENT],
  footprint: [OBJ_TYPE_FOOTPRINT],
  email: [OBJ_TYPE_MAIL],
  article: [null, OBJ_TYPE_FILE, OBJ_TYPE_DIR]
};
const FEED_OBJECT_RESERVED_KEYS = [
  "kind",
  "comment_type",
  "publisher",
  "iat",
  "nonce",
  "entry",
  "content",
  "wraps",
  "references",
  "tags",
  "source",
  "act",
  "link",
  "publication_category",
  "base_on",
  "mentions"
];
const FIELD = (key, shape, extra = {}) => ({ key, shape, ...extra });
const FEED_SHAPE = obj([
  FIELD("kind", str, { req: true }),
  FIELD("comment_type", str),
  FIELD("publisher", str, { req: true }),
  FIELD("iat", u64, { req: true }),
  FIELD("nonce", str),
  FIELD("entry", str),
  FIELD("content", obj([
    FIELD("type", str, { req: true }),
    FIELD("text", str),
    FIELD("title", str),
    FIELD("summary", str),
    FIELD("cover", str),
    FIELD("media", arr(obj([FIELD("object", str, { req: true }), FIELD("alt", str)])), { omit: "empty" }),
    FIELD("user_status", obj([FIELD("preset", str), FIELD("text", str)]))
  ])),
  FIELD("wraps", str),
  FIELD("references", arr(obj([FIELD("relation", str, { req: true }), FIELD("object_id", str, { req: true })])), { omit: "empty" }),
  FIELD("tags", arr(str), { omit: "empty" }),
  FIELD("source", obj([
    FIELD("kind", str, { req: true }),
    FIELD("original_url", str, { req: true }),
    FIELD("original_author", str),
    FIELD("name", str),
    FIELD("captured_at_ms", u64, { req: true }),
    FIELD("section", str)
  ])),
  FIELD("act", str),
  FIELD("link", str),
  FIELD("publication_category", str),
  FIELD("base_on", str),
  FIELD("mentions", obj([FIELD("dids", arr(str), { omit: "empty" })]), { omit: "empty", nullable: true })
], true);
function feedTagDimension(tag) {
  if (tag.startsWith("person:"))
    return "person";
  if (tag.startsWith("place:"))
    return "place";
  return "topic";
}
function feedTagValue(tag) {
  const dimension = feedTagDimension(tag);
  return dimension === "topic" ? tag : tag.slice(dimension.length + 1);
}
const RUST_TRIM = new RegExp(`^[${RUST_WHITESPACE}]+|[${RUST_WHITESPACE}]+$`, "g");
const rustTrim = (text) => text.replace(RUST_TRIM, "");
function validateFeedTags(tags) {
  for (const tag of tags) {
    if (rustTrim(feedTagValue(tag)) === "" || charCount(tag) > FEED_MAX_TAG_CHARS) {
      throw invalid(`a tag has 1–${FEED_MAX_TAG_CHARS} characters`);
    }
  }
  for (const [dimension, limit] of FEED_TAG_LIMITS) {
    if (tags.filter((tag) => feedTagDimension(tag) === dimension).length > limit) {
      throw invalid(dimension === "topic" ? `at most ${limit} tags` : `at most ${limit} ${dimension} tags`);
    }
  }
}
function validateFeedMentions(dids) {
  if (dids.length > FEED_MAX_MENTIONS)
    throw invalid(`at most ${FEED_MAX_MENTIONS} mentions`);
  const seen = /* @__PURE__ */ new Set();
  for (const did of dids) {
    if (!did.startsWith("did:") || seen.has(did))
      throw invalid("mentions are distinct DIDs");
    seen.add(did);
  }
}
function validateFeedUserStatus(status) {
  const text = status.text === void 0 ? void 0 : rustTrim(status.text) || void 0;
  const preset = status.preset || void 0;
  if (text === void 0 && preset === void 0)
    throw invalid("a status has a preset or a text");
  if (text !== void 0 && charCount(text) > FEED_MAX_STATUS_TEXT || preset !== void 0 && charCount(preset) > FEED_MAX_STATUS_PRESET) {
    throw invalid(`a status text has at most ${FEED_MAX_STATUS_TEXT} characters`);
  }
}
function parseObjRef(field, value) {
  if (value.includes("://"))
    throw invalid(`${field} must be an ObjId, not a URL`);
  const id = parseObjIdLoose(value);
  if (!id)
    throw invalid(`${field}: invalid ObjId ${JSON.stringify(value)}`);
  return id;
}
function validEntry(entry) {
  if (entry.startsWith("did:")) {
    const second = entry.indexOf(":", 4);
    return second > 4 && second < entry.length - 1;
  }
  try {
    const url = new URL(entry);
    return (url.protocol === "https:" || url.protocol === "cyfs:") && url.hostname !== "";
  } catch {
    return false;
  }
}
function validateFeedObject(feed) {
  if (!feed.publisher.startsWith("did:"))
    throw invalid("publisher must be a DID");
  if (feed.kind === "post" && feed.comment_type !== void 0)
    throw invalid("a post has no comment_type");
  if (feed.kind === "comment" && feed.comment_type === void 0)
    throw invalid("a comment needs comment_type");
  if (feed.entry !== void 0 && !validEntry(feed.entry))
    throw invalid("entry must be a DID or an https:// / cyfs:// URL");
  const wraps = feed.wraps === void 0 ? void 0 : parseObjRef("wraps", feed.wraps);
  if (feed.base_on !== void 0)
    parseObjRef("base_on", feed.base_on);
  for (const reference of feed.references ?? []) {
    if (reference.relation === "")
      throw invalid("reference relation is empty");
    parseObjRef("references.object_id", reference.object_id);
  }
  const content = feed.content;
  if (content) {
    if (content.type === "")
      throw invalid("content.type is empty");
    if (content.cover !== void 0)
      parseObjRef("content.cover", content.cover);
    const media = content.media ?? [];
    if (media.length > FEED_MAX_MEDIA_PARTS)
      throw invalid(`at most ${FEED_MAX_MEDIA_PARTS} media parts`);
    for (const part of media)
      parseObjRef("content.media.object", part.object);
    if (content.user_status)
      validateFeedUserStatus(content.user_status);
    const inline = [content.text, content.title, content.summary].reduce((sum, text) => sum + (text === void 0 ? 0 : charCount(text)), 0);
    if (inline > FEED_MAX_INLINE_TEXT) {
      throw invalid(`inline content exceeds ${FEED_MAX_INLINE_TEXT} characters; wrap a file instead`);
    }
    const wrapsType = wraps ? wraps.objType : null;
    const rule = WRAPS_RULE[content.type];
    const matches = rule ? rule.includes(wrapsType) : !KNOWN_CONTENT_TYPES.includes(content.type) || wrapsType === null || !FEED_NOUN_TYPES.includes(wrapsType);
    if (!matches)
      throw invalid(`content.type ${content.type} does not match wraps ${wrapsType ?? "(none)"}`);
  }
  if (feed.link !== void 0 && !isHttpUrl(feed.link))
    throw invalid("link must be an http(s) URL");
  const source = feed.source;
  if (source) {
    if (source.kind === "")
      throw invalid("source.kind is empty");
    if (!isHttpUrl(source.original_url))
      throw invalid("source.original_url must be an http(s) URL");
    if (source.name !== void 0 && (rustTrim(source.name) === "" || charCount(source.name) > FEED_MAX_SOURCE_NAME)) {
      throw invalid(`source.name has 1–${FEED_MAX_SOURCE_NAME} characters`);
    }
    if (source.section !== void 0) {
      if (source.section === "")
        throw invalid("source.section is empty");
      if (feed.act === void 0)
        throw invalid("source.section is only allowed with act");
    }
  }
  if (feed.act !== void 0) {
    if (!feed.source || feed.wraps === void 0)
      throw invalid("act requires source and wraps");
    if (feed.act !== "added" && feed.base_on === void 0)
      throw invalid(`act ${feed.act} requires base_on`);
  }
  if (feed.publication_category === "")
    throw invalid("publication_category is empty");
  validateFeedTags(feed.tags ?? []);
  if (feed.mentions)
    validateFeedMentions(feed.mentions.dids ?? []);
  const commentOn = (feed.references ?? []).filter((r) => r.relation === "comment_on").length;
  const hasText = (content == null ? void 0 : content.text) !== void 0 && rustTrim(content.text) !== "";
  switch (feed.comment_type) {
    case "text":
      if (commentOn !== 1)
        throw invalid("a text comment references exactly one comment_on target");
      if (!hasText)
        throw invalid("a text comment needs text");
      break;
    case "like":
    case "dislike":
    case "bookmark":
      if (commentOn !== 1 || feed.wraps !== void 0)
        throw invalid("a like/dislike/bookmark references exactly one comment_on target");
      break;
    case "repost":
      if (feed.wraps === void 0)
        throw invalid("a repost wraps its target");
      break;
    case "quote":
      if (feed.wraps === void 0 || !hasText)
        throw invalid("a quote wraps its target and carries text");
      break;
    default:
      if (feed.content === void 0 && feed.wraps === void 0)
        throw invalid("a post is self-contained or wraps an object");
  }
  for (const [key, value] of Object.entries(feed)) {
    if (!FEED_OBJECT_RESERVED_KEYS.includes(key) && hasFloat(value, key))
      throw invalid("floating point numbers are not allowed");
  }
  if (utf8Length(JSON.stringify(feed)) > FEED_MAX_OBJECT_BYTES)
    throw invalid("object too large");
}
function checkClosed(raw, field, allowed) {
  const value = raw[field];
  if (value === void 0 || value === null)
    return;
  if (typeof value !== "string" || !allowed.includes(value))
    throw invalid(`${field} must be one of ${allowed.join(", ")}`);
}
function feedObjectFromJsonChecked(value) {
  return fromJsonChecked(OBJ_TYPE_FEED, value, FEED_SHAPE, validateFeedObject, {
    label: "FeedObject",
    before: (raw) => {
      checkClosed(raw, "kind", FEED_KINDS);
      checkClosed(raw, "comment_type", FEED_COMMENT_TYPES);
      checkClosed(raw, "act", FEED_ACTS);
    }
  });
}
function feedObjectId(feed) {
  return buildNamedObjectByJson(OBJ_TYPE_FEED, feed)[0];
}
function feedCommentTarget(feed) {
  var _a, _b;
  if (feed.comment_type === "repost" || feed.comment_type === "quote")
    return feed.wraps;
  if (feed.comment_type === void 0)
    return void 0;
  return (_b = (_a = feed.references) == null ? void 0 : _a.find((r) => r.relation === "comment_on")) == null ? void 0 : _b.object_id;
}
function feedChildObjs(feed) {
  const content = feed.content;
  return [feed.wraps, content == null ? void 0 : content.cover, ...((content == null ? void 0 : content.media) ?? []).map((m) => m.object)].filter((id) => id !== void 0);
}
const RECORD_MAX_OBJECT_BYTES = 65536;
const RECORD_MAX_SAFE_INTEGER = MAX_SAFE;
const RECORD_MAX_IMAGES = 9;
const RECORD_MAX_URL_CHARS = 2048;
const RECORD_MAX_VARIANT_ITEMS = 8;
const PARTY_RSVP = ["accepted", "declined", "tentative", "needs_action"];
const F = (key, shape, extra = {}) => ({ key, shape, ...extra });
const OPT_LIST = { omit: "empty" };
const MONEY = obj([F("amount", u64, { req: true }), F("currency", str, { req: true })]);
const PARTY = obj([
  F("name", str),
  F("email", str),
  F("url", str),
  F("did", str),
  F("role", str),
  F("rsvp", str),
  F("self", bool, { omit: "false" })
]);
const GEO = obj([F("lat", f64, { req: true }), F("lon", f64, { req: true }), F("alt", f64), F("heading", f64), F("accuracy_m", f64)]);
const PLACE = obj([
  F("name", str),
  F("address", str),
  F("locality", str),
  F("region", str),
  F("country", str),
  F("postal_code", str),
  F("geo", GEO)
]);
const RECIPIENT = obj([F("name", str), F("phone", str), F("place", PLACE, { req: true })]);
function checkText(field, value, max, multiline) {
  if (value === "")
    throw invalid(`${field} is empty`);
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    const control = code <= 31 || code >= 127 && code <= 159;
    if (control && !(multiline && (char === "\n" || char === "	")))
      throw invalid(`${field} has control characters`);
  }
  if (RUST_SURROUNDING_WHITESPACE.test(value))
    throw invalid(`${field} has surrounding whitespace`);
  if (charCount(value) > max)
    throw invalid(`${field} exceeds ${max} characters`);
}
const checkLine = (field, value, max) => checkText(field, value, max, false);
const checkPara = (field, value, max) => checkText(field, value, max, true);
const checkOptLine = (field, value, max) => {
  if (value !== void 0)
    checkLine(field, value, max);
};
function checkUrl(field, value) {
  checkLine(field, value, RECORD_MAX_URL_CHARS);
  if (!isHttpUrl(value))
    throw invalid(`${field} must be an http(s) URL`);
}
const checkOptUrl = (field, value) => {
  if (value !== void 0)
    checkUrl(field, value);
};
function checkSafe(field, value) {
  if (value > MAX_SAFE)
    throw invalid(`${field} exceeds 2^53-1`);
}
function checkOneOf(field, value, allowed) {
  if (!allowed.includes(value))
    throw invalid(`${field} must be one of ${allowed.join(", ")}`);
}
const checkOptOneOf = (field, value, allowed) => {
  if (value !== void 0)
    checkOneOf(field, value, allowed);
};
function checkMax(field, length, max) {
  if (length > max)
    throw invalid(`${field} has more than ${max} entries`);
}
const isLeap$1 = (y) => y % 4 === 0 && y % 100 !== 0 || y % 400 === 0;
function validDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m)
    return false;
  const y = +m[1], mo = +m[2], d = +m[3];
  const days = [31, isLeap$1(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= days;
}
function validLocalDatetime(value) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(value);
  return !!m && validDate(m[1]) && +m[2] <= 23 && +m[3] <= 59 && +m[4] <= 59;
}
const isRecordDate = validDate;
const isLocalDatetime = validLocalDatetime;
function checkDate(field, value) {
  if (!validDate(value))
    throw invalid(`${field} must be a date YYYY-MM-DD`);
}
const checkOptDate = (field, value) => {
  if (value !== void 0)
    checkDate(field, value);
};
function checkLocalDatetime(field, value) {
  if (!validLocalDatetime(value))
    throw invalid(`${field} must be a local time YYYY-MM-DDTHH:MM:SS`);
}
function isFileRef(value) {
  try {
    const id = ObjId.fromString(value);
    return id.objType === OBJ_TYPE_FILE && id.objHash.length === 32 && id.toString() === value;
  } catch {
    return false;
  }
}
function checkFileRef(field, value) {
  if (!isFileRef(value))
    throw invalid(`${field} must be a cyfile ObjId`);
}
const checkOptFileRef = (field, value) => {
  if (value !== void 0)
    checkFileRef(field, value);
};
function checkImages(field, images) {
  checkMax(field, images.length, RECORD_MAX_IMAGES);
  images.forEach((image, i) => checkFileRef(`${field}[${i}]`, image));
}
function isRecordSite(value) {
  const label2 = (part) => /^[a-z0-9-]{1,63}$/.test(part) && !part.startsWith("-") && !part.endsWith("-");
  return value.length <= 253 && !value.startsWith("www.") && value.split(".").every(label2);
}
function checkSite(field, value) {
  if (!isRecordSite(value))
    throw invalid(`${field} must be a lowercase host name without www.`);
}
function checkLang(field, value) {
  const parts = value.split("-");
  const ok = value.length <= 35 && /^[A-Za-z]{2,8}$/.test(parts[0]) && parts.slice(1).every((p) => /^[A-Za-z0-9]{1,8}$/.test(p));
  if (!ok)
    throw invalid(`${field} must be a BCP 47 language tag`);
}
const checkOptLang = (field, value) => {
  if (value !== void 0)
    checkLang(field, value);
};
function checkTz(field, value) {
  if (!/^[A-Za-z0-9_+/-]{1,64}$/.test(value) || value.startsWith("/") || value.endsWith("/")) {
    throw invalid(`${field} must be an IANA time zone name`);
  }
}
function checkEmail(field, value) {
  checkLine(field, value, 254);
  const at = value.indexOf("@");
  const ok = at > 0 && at < value.length - 1 && !RUST_ANY_WHITESPACE.test(value) && !/[A-Z]/.test(value);
  if (!ok)
    throw invalid(`${field} must be a lowercase email address`);
}
function compareCodePoints(a, b) {
  const x = Array.from(a, (c) => c.codePointAt(0));
  const y = Array.from(b, (c) => c.codePointAt(0));
  for (let i = 0; i < Math.min(x.length, y.length); i++)
    if (x[i] !== y[i])
      return x[i] - y[i];
  return x.length - y.length;
}
function checkVariant(field, variant) {
  const entries = Object.entries(variant ?? {});
  checkMax(field, entries.length, RECORD_MAX_VARIANT_ITEMS);
  entries.sort(([a], [b]) => compareCodePoints(a, b));
  for (const [key, value] of entries) {
    checkLine(`${field} key`, key, 64);
    checkLine(`${field}.${key}`, value, 120);
  }
}
function checkItemIndexes(field, indexes, items) {
  const list2 = indexes ?? [];
  checkMax(field, list2.length, 100);
  const seen = /* @__PURE__ */ new Set();
  for (const index of list2) {
    if (index >= items || seen.has(index))
      throw invalid(`${field} must list distinct indexes into items`);
    seen.add(index);
  }
}
function checkMoney(field, money) {
  checkSafe(`${field}.amount`, money.amount);
  if (!/^[A-Z]{3}$/.test(money.currency))
    throw invalid(`${field}.currency must be an ISO 4217 code`);
}
const checkOptMoney = (field, money) => {
  if (money !== void 0)
    checkMoney(field, money);
};
function checkPriceSet(field, price, low, high, others) {
  checkOptMoney(`${field}.price`, price);
  checkOptMoney(`${field}.low_price`, low);
  checkOptMoney(`${field}.high_price`, high);
  if (price && (low || high))
    throw invalid(`${field}.price cannot be combined with low_price/high_price`);
  if (low && high && low.amount > high.amount)
    throw invalid(`${field}.low_price is above high_price`);
  const currencies = [price, low, high, ...others].filter((m) => m !== void 0).map((m) => m.currency);
  if (currencies.some((c) => c !== currencies[0]))
    throw invalid(`${field} uses more than one currency`);
}
function checkParty(field, party, attendee) {
  if (party.name === void 0 && party.email === void 0 && party.url === void 0) {
    throw invalid(`${field} needs a name, email or url`);
  }
  checkOptLine(`${field}.name`, party.name, 200);
  if (party.email !== void 0)
    checkEmail(`${field}.email`, party.email);
  checkOptUrl(`${field}.url`, party.url);
  if (party.did !== void 0) {
    checkLine(`${field}.did`, party.did, 256);
    if (!party.did.startsWith("did:"))
      throw invalid(`${field}.did must be a DID`);
  }
  checkOptLine(`${field}.role`, party.role, 64);
  if (attendee) {
    if (party.rsvp === void 0)
      throw invalid(`${field}.rsvp is required`);
    checkOneOf(`${field}.rsvp`, party.rsvp, PARTY_RSVP);
  } else if (party.rsvp !== void 0 || party.self === true) {
    throw invalid(`${field}: rsvp and self are only for attendees`);
  }
}
const checkOptParty = (field, party) => {
  if (party !== void 0)
    checkParty(field, party, false);
};
function checkParties(field, parties, max) {
  const list2 = parties ?? [];
  checkMax(field, list2.length, max);
  list2.forEach((party, i) => checkParty(`${field}[${i}]`, party, false));
}
const rounded = (value, scale) => Number.isFinite(value) && Math.round(value * scale) / scale === value;
function checkPlace(field, place, geoAllowed) {
  if (place.name === void 0 && place.address === void 0)
    throw invalid(`${field} needs a name or an address`);
  checkOptLine(`${field}.name`, place.name, 300);
  checkOptLine(`${field}.address`, place.address, 500);
  checkOptLine(`${field}.locality`, place.locality, 120);
  checkOptLine(`${field}.region`, place.region, 120);
  if (place.country !== void 0 && !/^[A-Z]{2}$/.test(place.country)) {
    throw invalid(`${field}.country must be an ISO 3166-1 alpha-2 code`);
  }
  checkOptLine(`${field}.postal_code`, place.postal_code, 32);
  const geo = place.geo;
  if (geo) {
    if (!geoAllowed)
      throw invalid(`${field} has no geo`);
    const inRange = geo.lat >= -90 && geo.lat <= 90 && geo.lon >= -180 && geo.lon <= 180;
    const tenths = [geo.alt, geo.heading, geo.accuracy_m].every((v) => v === void 0 || rounded(v, 10));
    if (!inRange || !rounded(geo.lat, 1e6) || !rounded(geo.lon, 1e6) || !tenths) {
      throw invalid(`${field}.geo must be lat/lon with 6 decimals in range`);
    }
  }
}
function checkRecipient(field, recipient) {
  checkOptLine(`${field}.name`, recipient.name, 200);
  if (recipient.phone !== void 0) {
    checkLine(`${field}.phone`, recipient.phone, 40);
    if (RUST_ANY_WHITESPACE.test(recipient.phone))
      throw invalid(`${field}.phone must not contain whitespace`);
  }
  checkPlace(`${field}.place`, recipient.place, false);
}
function checkMeta(record, reserved) {
  for (const [key, value] of Object.entries(record)) {
    if (!reserved.includes(key) && hasFloat(value, key))
      throw invalid("floating point numbers are not allowed");
  }
}
function checkSize(record) {
  if (utf8Length(JSON.stringify(record)) > RECORD_MAX_OBJECT_BYTES)
    throw invalid("object too large");
}
const isEmpty = (value) => Object.keys(value).length === 0;
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;
const RUST_WS_EDGES = new RegExp(`^[${RUST_WHITESPACE}]+|[${RUST_WHITESPACE}]+$`, "g");
function cut(text, max) {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max).join("").replace(RUST_WS_EDGES, "");
}
function cleanLine(text, max) {
  if (typeof text !== "string")
    return void 0;
  const line = cut(text.replace(/[\s\u0085]+/g, " ").replace(CONTROL, "").replace(RUST_WS_EDGES, ""), max);
  return line === "" ? void 0 : line;
}
function cleanPara(text, max) {
  if (typeof text !== "string")
    return void 0;
  const para = text.replace(/\r\n?/g, "\n").replace(CONTROL, "").split("\n").map((line) => line.replace(/[ \t\u00a0]+/g, " ").replace(RUST_WS_EDGES, "")).join("\n").replace(/\n{3,}/g, "\n\n").replace(RUST_WS_EDGES, "");
  const out = cut(para, max);
  return out === "" ? void 0 : out;
}
function pruneEmpty(value) {
  if (Array.isArray(value))
    return value.map(pruneEmpty);
  if (value === null || typeof value !== "object")
    return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    const pruned = pruneEmpty(item);
    if (pruned === void 0 || pruned === null || pruned === "" || pruned === false)
      continue;
    if (Array.isArray(pruned) && pruned.length === 0)
      continue;
    if (typeof pruned === "object" && !Array.isArray(pruned) && Object.keys(pruned).length === 0)
      continue;
    out[key] = pruned;
  }
  return out;
}
const MINOR_UNITS = {
  BHD: 3,
  BIF: 0,
  CLF: 4,
  CLP: 0,
  DJF: 0,
  GNF: 0,
  IQD: 3,
  ISK: 0,
  JOD: 3,
  JPY: 0,
  KMF: 0,
  KRW: 0,
  KWD: 3,
  LYD: 3,
  OMR: 3,
  PYG: 0,
  RWF: 0,
  TND: 3,
  UGX: 0,
  UYI: 0,
  UYW: 4,
  VND: 0,
  VUV: 0,
  XAF: 0,
  XOF: 0,
  XPF: 0
};
function currencyMinorUnits(currency) {
  return MINOR_UNITS[currency] ?? 2;
}
function moneyFromDecimal(value, currency) {
  const code = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code))
    return null;
  const units = currencyMinorUnits(code);
  let text = typeof value === "number" ? value.toFixed(Math.min(units + 2, 8)) : value.replace(/[^\d.,]/g, "");
  if (!/\d/.test(text))
    return null;
  const lastDot = text.lastIndexOf(".");
  const lastComma = text.lastIndexOf(",");
  const decimalAt = Math.max(lastDot, lastComma);
  let intPart = text;
  let frac = "";
  if (decimalAt >= 0) {
    const tail = text.slice(decimalAt + 1);
    const separators = (text.match(/[.,]/g) ?? []).length;
    const isDecimal = !(separators === 1 && tail.length === 3 && units !== 3) || lastDot >= 0 && lastComma >= 0;
    if (isDecimal) {
      intPart = text.slice(0, decimalAt);
      frac = tail;
    }
  }
  intPart = intPart.replace(/[.,]/g, "");
  frac = frac.replace(/0+$/, "");
  if (frac.length > units)
    return null;
  const amount = Number((intPart || "0") + frac.padEnd(units, "0"));
  return Number.isSafeInteger(amount) ? { amount, currency: code } : null;
}
function gtinCheckDigitOk(digits) {
  if (!/^\d+$/.test(digits))
    return false;
  const values = Array.from(digits, Number);
  const check = values.pop();
  const sum = values.reverse().reduce((s, v, i) => s + (i % 2 === 0 ? v * 3 : v), 0);
  return (10 - sum % 10) % 10 === check;
}
function normalizeGtin(value) {
  if (value === null || value === void 0)
    return void 0;
  const digits = String(value).replace(/\D/g, "");
  if (![8, 12, 13, 14].includes(digits.length))
    return void 0;
  const padded = digits.padStart(14, "0");
  return gtinCheckDigitOk(padded) ? padded : void 0;
}
function recordSiteOf(url) {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
    const site = host.startsWith("www.") ? host.slice(4) : host;
    return isRecordSite(site) ? site : void 0;
  } catch {
    return void 0;
  }
}
const PRODUCT_AVAILABILITY = ["in_stock", "out_of_stock", "preorder", "backorder", "limited", "discontinued"];
const PRODUCT_CONDITION = ["new", "used", "refurbished", "damaged"];
const PRODUCT_OBJECT_RESERVED_KEYS = [
  "site",
  "site_id",
  "url",
  "name",
  "brand",
  "mpn",
  "gtin",
  "variant",
  "category",
  "images",
  "offer",
  "rating_permille",
  "lang"
];
const PRODUCT_SHAPE = obj([
  F("site", str, { req: true }),
  F("site_id", str),
  F("url", str, { req: true }),
  F("name", str, { req: true }),
  F("brand", str),
  F("mpn", str),
  F("gtin", str),
  F("variant", strmap, OPT_LIST),
  F("category", str),
  F("images", arr(str), OPT_LIST),
  F("offer", obj([
    F("price", MONEY),
    F("low_price", MONEY),
    F("high_price", MONEY),
    F("list_price", MONEY),
    F("availability", str),
    F("condition", str),
    F("seller", str),
    F("shipping", MONEY)
  ])),
  F("rating_permille", u64),
  F("lang", str)
], true);
function validateProductObject(p) {
  checkSite("site", p.site);
  checkOptLine("site_id", p.site_id, 128);
  checkUrl("url", p.url);
  checkLine("name", p.name, 300);
  checkOptLine("brand", p.brand, 120);
  checkOptLine("mpn", p.mpn, 64);
  if (p.gtin !== void 0 && (p.gtin.length !== 14 || !gtinCheckDigitOk(p.gtin))) {
    throw invalid("gtin must be 14 digits with a valid check digit");
  }
  checkVariant("variant", p.variant);
  checkOptLine("category", p.category, 300);
  checkImages("images", p.images ?? []);
  const offer = p.offer;
  if (offer) {
    if (isEmpty(offer))
      throw invalid("offer is empty");
    checkOptMoney("offer.list_price", offer.list_price);
    checkOptMoney("offer.shipping", offer.shipping);
    checkPriceSet("offer", offer.price, offer.low_price, offer.high_price, [offer.list_price, offer.shipping]);
    checkOptOneOf("offer.availability", offer.availability, PRODUCT_AVAILABILITY);
    checkOptOneOf("offer.condition", offer.condition, PRODUCT_CONDITION);
    checkOptLine("offer.seller", offer.seller, 120);
  }
  if (p.rating_permille !== void 0 && p.rating_permille > 1e3)
    throw invalid("rating_permille must be 0–1000");
  checkOptLang("lang", p.lang);
  checkMeta(p, PRODUCT_OBJECT_RESERVED_KEYS);
  checkSize(p);
}
function productObjectFromJsonChecked(value) {
  return fromJsonChecked(OBJ_TYPE_PRODUCT, value, PRODUCT_SHAPE, validateProductObject);
}
const ORDER_STATUS = ["placed", "processing", "shipped", "delivered", "cancelled", "returned", "refunded"];
const ORDER_FINAL_STATUS = ["delivered", "cancelled", "returned", "refunded"];
const ORDER_CHARGE_KIND = ["subtotal", "shipping", "tax", "discount", "fee", "gift_card", "other"];
const ORDER_SHIPMENT_STATUS = ["shipped", "delivered", "returned"];
const ORDER_DOCUMENT_KIND = ["invoice", "receipt", "credit_note", "packing_slip", "return_label", "other"];
const ORDER_MAX_ITEMS = 100;
const ORDER_MAX_QUANTITY = 1e6;
const ORDER_OBJECT_RESERVED_KEYS = [
  "site",
  "order_id",
  "url",
  "placed_on",
  "status",
  "seller",
  "buyer",
  "items",
  "total",
  "charges",
  "payments",
  "ship_to",
  "bill_to",
  "shipments",
  "refunds",
  "documents",
  "notes"
];
const INDEXES = arr(u64);
const ORDER_SHAPE = obj([
  F("site", str, { req: true }),
  F("order_id", str, { req: true }),
  F("url", str),
  F("placed_on", str, { req: true }),
  F("status", str, { req: true }),
  F("seller", PARTY),
  F("buyer", PARTY),
  F("items", arr(obj([
    F("name", str, { req: true }),
    F("site_id", str),
    F("url", str),
    F("variant", strmap, OPT_LIST),
    F("image", str),
    F("quantity", u64, { req: true }),
    F("unit_price", MONEY),
    F("total", MONEY),
    F("seller", PARTY),
    F("condition", str),
    F("status", str),
    F("return_by", str),
    F("review_url", str)
  ])), { req: true }),
  F("total", MONEY),
  F("charges", arr(obj([F("label", str, { req: true }), F("kind", str), F("amount", MONEY, { req: true })])), OPT_LIST),
  F("payments", arr(obj([F("method", str, { req: true }), F("last4", str), F("amount", MONEY)])), OPT_LIST),
  F("ship_to", RECIPIENT),
  F("bill_to", RECIPIENT),
  F("shipments", arr(obj([
    F("carrier", str),
    F("tracking", str),
    F("tracking_url", str),
    F("status", str),
    F("shipped_on", str),
    F("expected_on", str),
    F("delivered_on", str),
    F("items", INDEXES, OPT_LIST)
  ])), OPT_LIST),
  F("refunds", arr(obj([F("amount", MONEY, { req: true }), F("on", str), F("reason", str), F("items", INDEXES, OPT_LIST)])), OPT_LIST),
  F("documents", arr(obj([
    F("kind", str, { req: true }),
    F("number", str),
    F("issued_on", str),
    F("name", str),
    F("object", str, { req: true })
  ])), OPT_LIST),
  F("notes", str)
], true);
function checkOrderItem(field, item) {
  checkLine(`${field}.name`, item.name, 300);
  checkOptLine(`${field}.site_id`, item.site_id, 128);
  checkOptUrl(`${field}.url`, item.url);
  checkVariant(`${field}.variant`, item.variant);
  checkOptFileRef(`${field}.image`, item.image);
  if (item.quantity === 0 || item.quantity > ORDER_MAX_QUANTITY)
    throw invalid(`${field}.quantity must be 1–${ORDER_MAX_QUANTITY}`);
  checkOptMoney(`${field}.unit_price`, item.unit_price);
  checkOptMoney(`${field}.total`, item.total);
  checkOptParty(`${field}.seller`, item.seller);
  checkOptOneOf(`${field}.condition`, item.condition, PRODUCT_CONDITION);
  checkOptOneOf(`${field}.status`, item.status, ORDER_STATUS);
  checkOptDate(`${field}.return_by`, item.return_by);
  checkOptUrl(`${field}.review_url`, item.review_url);
}
function validateOrderObject(o) {
  checkSite("site", o.site);
  checkLine("order_id", o.order_id, 128);
  checkOptUrl("url", o.url);
  checkDate("placed_on", o.placed_on);
  checkOneOf("status", o.status, ORDER_STATUS);
  checkOptParty("seller", o.seller);
  checkOptParty("buyer", o.buyer);
  if (o.items.length === 0)
    throw invalid("items has no entries");
  checkMax("items", o.items.length, ORDER_MAX_ITEMS);
  o.items.forEach((item, i) => checkOrderItem(`items[${i}]`, item));
  checkOptMoney("total", o.total);
  const charges = o.charges ?? [];
  checkMax("charges", charges.length, 20);
  charges.forEach((charge, i) => {
    const field = `charges[${i}]`;
    checkLine(`${field}.label`, charge.label, 120);
    checkOptOneOf(`${field}.kind`, charge.kind, ORDER_CHARGE_KIND);
    checkMoney(`${field}.amount`, charge.amount);
  });
  const payments = o.payments ?? [];
  checkMax("payments", payments.length, 10);
  payments.forEach((payment, i) => {
    const field = `payments[${i}]`;
    checkLine(`${field}.method`, payment.method, 60);
    if (payment.last4 !== void 0 && !/^\d{4}$/.test(payment.last4))
      throw invalid(`${field}.last4 must be 4 digits`);
    checkOptMoney(`${field}.amount`, payment.amount);
  });
  if (o.ship_to)
    checkRecipient("ship_to", o.ship_to);
  if (o.bill_to)
    checkRecipient("bill_to", o.bill_to);
  const shipments = o.shipments ?? [];
  checkMax("shipments", shipments.length, 20);
  shipments.forEach((shipment, i) => {
    const field = `shipments[${i}]`;
    if (isEmpty(shipment))
      throw invalid(`${field} is empty`);
    checkOptLine(`${field}.carrier`, shipment.carrier, 60);
    checkOptLine(`${field}.tracking`, shipment.tracking, 64);
    checkOptUrl(`${field}.tracking_url`, shipment.tracking_url);
    checkOptOneOf(`${field}.status`, shipment.status, ORDER_SHIPMENT_STATUS);
    checkOptDate(`${field}.shipped_on`, shipment.shipped_on);
    checkOptDate(`${field}.expected_on`, shipment.expected_on);
    checkOptDate(`${field}.delivered_on`, shipment.delivered_on);
    checkItemIndexes(`${field}.items`, shipment.items, o.items.length);
  });
  const refunds = o.refunds ?? [];
  checkMax("refunds", refunds.length, 20);
  refunds.forEach((refund, i) => {
    const field = `refunds[${i}]`;
    checkMoney(`${field}.amount`, refund.amount);
    checkOptDate(`${field}.on`, refund.on);
    if (refund.reason !== void 0)
      checkPara(`${field}.reason`, refund.reason, 300);
    checkItemIndexes(`${field}.items`, refund.items, o.items.length);
  });
  const documents = o.documents ?? [];
  checkMax("documents", documents.length, 20);
  documents.forEach((document, i) => {
    const field = `documents[${i}]`;
    checkOneOf(`${field}.kind`, document.kind, ORDER_DOCUMENT_KIND);
    checkOptLine(`${field}.number`, document.number, 64);
    checkOptDate(`${field}.issued_on`, document.issued_on);
    checkOptLine(`${field}.name`, document.name, 200);
    checkFileRef(`${field}.object`, document.object);
  });
  if (o.notes !== void 0)
    checkPara("notes", o.notes, 1e3);
  checkMeta(o, ORDER_OBJECT_RESERVED_KEYS);
  checkSize(o);
}
function orderObjectFromJsonChecked(value) {
  return fromJsonChecked(OBJ_TYPE_ORDER, value, ORDER_SHAPE, validateOrderObject);
}
const EVENT_STATUS = ["confirmed", "tentative", "cancelled", "postponed"];
const EVENT_ATTENDANCE = ["offline", "online", "mixed"];
const EVENT_MAX_EXDATE = 1e3;
const EVENT_OBJECT_RESERVED_KEYS = [
  "uid",
  "recurrence_id",
  "sequence",
  "url",
  "title",
  "summary",
  "body",
  "all_day",
  "start",
  "end",
  "start_date",
  "end_date",
  "tz",
  "rrule",
  "exdate",
  "status",
  "attendance",
  "place",
  "online_url",
  "organizer",
  "performers",
  "attendees",
  "tickets",
  "images",
  "categories",
  "lang"
];
const EVENT_SHAPE = obj([
  F("uid", str, { req: true }),
  F("recurrence_id", str),
  F("sequence", u64),
  F("url", str),
  F("title", str, { req: true }),
  F("summary", str),
  F("body", str),
  F("all_day", bool, { omit: "false" }),
  F("start", str),
  F("end", str),
  F("start_date", str),
  F("end_date", str),
  F("tz", str),
  F("rrule", str),
  F("exdate", arr(str), OPT_LIST),
  F("status", str),
  F("attendance", str),
  F("place", PLACE),
  F("online_url", str),
  F("organizer", PARTY),
  F("performers", arr(PARTY), OPT_LIST),
  F("attendees", arr(PARTY), OPT_LIST),
  F("tickets", arr(obj([F("name", str), F("price", MONEY), F("low_price", MONEY), F("high_price", MONEY), F("availability", str)])), OPT_LIST),
  F("images", arr(str), OPT_LIST),
  F("categories", arr(str), OPT_LIST),
  F("lang", str)
], true);
function validateEventObject(e) {
  const allDay = e.all_day === true;
  const startLike = (field, value) => allDay ? checkDate(field, value) : checkLocalDatetime(field, value);
  checkLine("uid", e.uid, 512);
  if (e.sequence !== void 0)
    checkSafe("sequence", e.sequence);
  checkOptUrl("url", e.url);
  checkLine("title", e.title, 300);
  if (e.summary !== void 0)
    checkPara("summary", e.summary, 1e3);
  checkOptFileRef("body", e.body);
  if (allDay) {
    if (e.start !== void 0 || e.end !== void 0)
      throw invalid("an all-day event has start_date / end_date, not start / end");
    if (e.start_date === void 0)
      throw invalid("an all-day event needs start_date");
    checkDate("start_date", e.start_date);
    if (e.end_date !== void 0) {
      checkDate("end_date", e.end_date);
      if (e.end_date < e.start_date)
        throw invalid("end_date is before start_date");
    }
  } else {
    if (e.start_date !== void 0 || e.end_date !== void 0)
      throw invalid("a timed event has start / end, not start_date / end_date");
    if (e.start === void 0)
      throw invalid("a timed event needs start");
    checkLocalDatetime("start", e.start);
    if (e.end !== void 0) {
      checkLocalDatetime("end", e.end);
      if (e.end < e.start)
        throw invalid("end is before start");
    }
  }
  if (e.recurrence_id !== void 0)
    startLike("recurrence_id", e.recurrence_id);
  if (e.tz !== void 0)
    checkTz("tz", e.tz);
  checkOptLine("rrule", e.rrule, 1e3);
  const exdate = e.exdate ?? [];
  checkMax("exdate", exdate.length, EVENT_MAX_EXDATE);
  exdate.forEach((x, i) => startLike(`exdate[${i}]`, x));
  checkOptOneOf("status", e.status, EVENT_STATUS);
  checkOptOneOf("attendance", e.attendance, EVENT_ATTENDANCE);
  if (e.place)
    checkPlace("place", e.place, true);
  checkOptUrl("online_url", e.online_url);
  checkOptParty("organizer", e.organizer);
  checkParties("performers", e.performers, 50);
  const attendees = e.attendees ?? [];
  checkMax("attendees", attendees.length, 200);
  attendees.forEach((a, i) => checkParty(`attendees[${i}]`, a, true));
  if (attendees.filter((a) => a.self === true).length > 1)
    throw invalid("attendees has more than one self");
  const tickets = e.tickets ?? [];
  checkMax("tickets", tickets.length, 10);
  tickets.forEach((ticket, i) => {
    const field = `tickets[${i}]`;
    if (isEmpty(ticket))
      throw invalid(`${field} is empty`);
    checkOptLine(`${field}.name`, ticket.name, 120);
    checkPriceSet(field, ticket.price, ticket.low_price, ticket.high_price, []);
    checkOptOneOf(`${field}.availability`, ticket.availability, PRODUCT_AVAILABILITY);
  });
  checkImages("images", e.images ?? []);
  const categories = e.categories ?? [];
  checkMax("categories", categories.length, 8);
  categories.forEach((c, i) => checkLine(`categories[${i}]`, c, 120));
  checkOptLang("lang", e.lang);
  checkMeta(e, EVENT_OBJECT_RESERVED_KEYS);
  checkSize(e);
}
function eventObjectFromJsonChecked(value) {
  return fromJsonChecked(OBJ_TYPE_EVENT, value, EVENT_SHAPE, validateEventObject, { floatPaths: ["place.geo"] });
}
const MAIL_MAX_TEXT = 8e3;
const MAIL_MAX_HEADER = 998;
const MAIL_MAX_REFERENCES = 20;
const MAIL_MAX_RECIPIENTS = 200;
const MAIL_MAX_ATTACHMENTS = 32;
const MAIL_OBJECT_RESERVED_KEYS = [
  "message_id",
  "from",
  "sender",
  "reply_to",
  "to",
  "cc",
  "bcc",
  "subject",
  "date_ms",
  "in_reply_to",
  "references",
  "list_id",
  "text",
  "body",
  "html",
  "raw",
  "attachments",
  "lang"
];
const MAIL_SHAPE = obj([
  F("message_id", str),
  F("from", PARTY, { req: true }),
  F("sender", PARTY),
  F("reply_to", arr(PARTY), OPT_LIST),
  F("to", arr(PARTY), OPT_LIST),
  F("cc", arr(PARTY), OPT_LIST),
  F("bcc", arr(PARTY), OPT_LIST),
  F("subject", str),
  F("date_ms", u64),
  F("in_reply_to", str),
  F("references", arr(str), OPT_LIST),
  F("list_id", str),
  F("text", str),
  F("body", str),
  F("html", str),
  F("raw", str),
  F("attachments", arr(obj([F("name", str), F("mime", str), F("size", u64), F("object", str), F("cid", str)])), OPT_LIST),
  F("lang", str)
], true);
function validateMailObject(m) {
  checkOptLine("message_id", m.message_id, MAIL_MAX_HEADER);
  checkParty("from", m.from, false);
  checkOptParty("sender", m.sender);
  checkParties("reply_to", m.reply_to, MAIL_MAX_RECIPIENTS);
  checkParties("to", m.to, MAIL_MAX_RECIPIENTS);
  checkParties("cc", m.cc, MAIL_MAX_RECIPIENTS);
  checkParties("bcc", m.bcc, MAIL_MAX_RECIPIENTS);
  checkOptLine("subject", m.subject, MAIL_MAX_HEADER);
  if (m.date_ms !== void 0)
    checkSafe("date_ms", m.date_ms);
  checkOptLine("in_reply_to", m.in_reply_to, MAIL_MAX_HEADER);
  const references = m.references ?? [];
  checkMax("references", references.length, MAIL_MAX_REFERENCES);
  references.forEach((r, i) => checkLine(`references[${i}]`, r, MAIL_MAX_HEADER));
  checkOptLine("list_id", m.list_id, MAIL_MAX_HEADER);
  if (m.text !== void 0)
    checkPara("text", m.text, MAIL_MAX_TEXT);
  checkOptFileRef("body", m.body);
  checkOptFileRef("html", m.html);
  checkOptFileRef("raw", m.raw);
  const attachments = m.attachments ?? [];
  checkMax("attachments", attachments.length, MAIL_MAX_ATTACHMENTS);
  attachments.forEach((a, i) => {
    const field = `attachments[${i}]`;
    if (isEmpty(a))
      throw invalid(`${field} is empty`);
    checkOptLine(`${field}.name`, a.name, 255);
    checkOptLine(`${field}.mime`, a.mime, 255);
    if (a.size !== void 0)
      checkSafe(`${field}.size`, a.size);
    checkOptFileRef(`${field}.object`, a.object);
    checkOptLine(`${field}.cid`, a.cid, MAIL_MAX_HEADER);
  });
  checkOptLang("lang", m.lang);
  checkMeta(m, MAIL_OBJECT_RESERVED_KEYS);
  checkSize(m);
}
function mailObjectFromJsonChecked(value) {
  return fromJsonChecked(OBJ_TYPE_MAIL, value, MAIL_SHAPE, validateMailObject);
}
const RECORD_OBJ_TYPES = [OBJ_TYPE_PRODUCT, OBJ_TYPE_ORDER, OBJ_TYPE_EVENT, OBJ_TYPE_MAIL, OBJ_TYPE_FOOTPRINT];
function recordObjectFromJsonChecked(objType, value) {
  switch (objType) {
    case OBJ_TYPE_PRODUCT:
      return productObjectFromJsonChecked(value);
    case OBJ_TYPE_ORDER:
      return orderObjectFromJsonChecked(value);
    case OBJ_TYPE_EVENT:
      return eventObjectFromJsonChecked(value);
    case OBJ_TYPE_FOOTPRINT:
      return footprintObjectFromJsonChecked(value);
    case OBJ_TYPE_MAIL:
      return mailObjectFromJsonChecked(value);
    default:
      throw invalid(`not a record type: ${String(objType)}`);
  }
}
function validateRecordObject(objType, record) {
  switch (objType) {
    case OBJ_TYPE_PRODUCT:
      return validateProductObject(record);
    case OBJ_TYPE_ORDER:
      return validateOrderObject(record);
    case OBJ_TYPE_EVENT:
      return validateEventObject(record);
    case OBJ_TYPE_FOOTPRINT:
      return validateFootprintObject(record);
    case OBJ_TYPE_MAIL:
      return validateMailObject(record);
    default:
      throw invalid(`not a record type: ${String(objType)}`);
  }
}
function recordObjectId(objType, record) {
  return buildNamedObjectByJson(objType, record)[0];
}
function recordKey(objType, record) {
  switch (objType) {
    case OBJ_TYPE_FOOTPRINT:
      return footprintIdentityKey(record);
    case OBJ_TYPE_PRODUCT: {
      const p = record;
      return p.site_id !== void 0 ? `prod:${p.site}/${p.site_id}` : `prod:${p.url}`;
    }
    case OBJ_TYPE_ORDER: {
      const o = record;
      return `order:${o.site}/${o.order_id}`;
    }
    case OBJ_TYPE_EVENT: {
      const e = record;
      return e.recurrence_id !== void 0 ? `event:${e.uid}#${e.recurrence_id}` : `event:${e.uid}`;
    }
    case OBJ_TYPE_MAIL: {
      const m = record;
      if (m.message_id !== void 0)
        return `mail:${m.message_id}`;
      if (m.raw !== void 0)
        return `mail:${m.raw}`;
      const subject = bytesToHex(sha256Utf8(m.subject ?? "")).slice(0, 16);
      return `mail:${m.from.email ?? ""}/${m.date_ms ?? ""}/${subject}`;
    }
    default:
      throw invalid(`not a record type: ${String(objType)}`);
  }
}
function recordChildObjs(objType, record) {
  switch (objType) {
    case OBJ_TYPE_FOOTPRINT:
      return footprintChildObjs(record);
    case OBJ_TYPE_PRODUCT:
      return [...record.images ?? []];
    case OBJ_TYPE_ORDER: {
      const o = record;
      return [...o.items.flatMap((i) => i.image ? [i.image] : []), ...(o.documents ?? []).map((d) => d.object)];
    }
    case OBJ_TYPE_EVENT: {
      const e = record;
      return [...e.body ? [e.body] : [], ...e.images ?? []];
    }
    case OBJ_TYPE_MAIL: {
      const m = record;
      return [m.body, m.html, m.raw, ...(m.attachments ?? []).map((a) => a.object)].filter((x) => x !== void 0);
    }
    default:
      return [];
  }
}
const FOOTPRINT_FIELDS = [
  F("origin", obj([F("url", str), F("app_id", str), F("workspace_id", str), F("source_id", str), F("record_id", str)])),
  F("v", u64, { req: true }),
  F("actor", str, { req: true }),
  F("visit_id", str, { req: true }),
  F("kind", str, { req: true }),
  F("occurred_at_ms", u64, { req: true }),
  F("place", PLACE, { req: true }),
  F("tz", str),
  F("companions", arr(obj([F("name", str, { req: true }), F("did", str)])), OPT_LIST),
  F("stamp", str),
  F("title", str),
  F("note", str),
  F("attachments", arr(str), OPT_LIST)
];
const FOOTPRINT_SHAPE = obj(FOOTPRINT_FIELDS, true);
const FOOTPRINT_KEYS = new Set(FOOTPRINT_FIELDS.map((f) => f.key));
function checkDid(did) {
  checkLine("did", did, 256);
  if (!/^did:[a-z0-9]+:(?:[a-zA-Z0-9._:-]|%[a-fA-F0-9]{2})+$/.test(did) || did.endsWith(":"))
    throw invalid("a bare DID is required");
}
function checkFootprintJson(v) {
  if (v == null || Array.isArray(v) && !v.length)
    throw invalid("omit null and empty arrays");
  if (typeof v === "string" && /[\ud800-\udfff]/u.test(v))
    throw invalid("invalid Unicode");
  if (typeof v === "number" && (!Number.isFinite(v) || Math.abs(v) > MAX_SAFE || Object.is(v, -0)))
    throw invalid("unsafe number");
  if (typeof v === "object")
    for (const [key, item] of Object.entries(v)) {
      checkFootprintJson(key);
      checkFootprintJson(item);
    }
}
function checkFootprint(f) {
  var _a;
  if (f.v !== 1)
    throw invalid("unsupported footprint version");
  checkDid(f.actor);
  if (f.origin) {
    const { url, app_id } = f.origin;
    if (url !== void 0) {
      checkUrl("origin.url", url);
      if (!/^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(url) || url.includes("\\") || RUST_ANY_WHITESPACE.test(url)) {
        throw invalid("origin.url must be an absolute HTTP(S) URL without credentials");
      }
    } else if (app_id === void 0)
      throw invalid("origin requires url or app_id");
    for (const k of ["app_id", "workspace_id", "source_id", "record_id"])
      checkOptLine("origin." + k, f.origin[k], 256);
  }
  if (!/^[0-9a-f]{32}$/.test(f.visit_id))
    throw invalid("invalid visit_id");
  checkOneOf("kind", f.kind, ["arrive", "leave", "checkin"]);
  if (f.occurred_at_ms > 253402300799999)
    throw invalid("invalid occurred_at_ms");
  if (f.tz !== void 0)
    checkTz("tz", f.tz);
  checkPlace("place", f.place, true);
  if ((((_a = f.place.geo) == null ? void 0 : _a.accuracy_m) ?? 0) < 0)
    throw invalid("negative accuracy_m");
  checkParties("companions", f.companions, 20);
  const seen = /* @__PURE__ */ new Set([f.actor]);
  for (const { did } of f.companions ?? []) {
    if (did === void 0)
      continue;
    checkDid(did);
    if (seen.has(did))
      throw invalid("duplicate companion or actor");
    seen.add(did);
  }
  checkOptFileRef("stamp", f.stamp);
  checkImages("attachments", f.attachments ?? []);
  if (f.attachments && new Set(f.attachments).size !== f.attachments.length)
    throw invalid("duplicate attachment");
  checkOptLine("title", f.title, 300);
  if (f.note !== void 0)
    checkPara("note", f.note, 1e3);
  for (const k of Object.keys(f))
    if (!FOOTPRINT_KEYS.has(k) && !(k.startsWith("x_") && k.length > 2))
      throw invalid("unknown footprint field");
  checkSize(f);
  if (utf8Length(buildNamedObjectByJson(OBJ_TYPE_FOOTPRINT, f)[1]) > RECORD_MAX_OBJECT_BYTES)
    throw invalid("object too large");
}
function footprintObjectFromJsonChecked(value) {
  return fromJsonChecked(OBJ_TYPE_FOOTPRINT, value, FOOTPRINT_SHAPE, checkFootprint, { floatPaths: ["place.geo"], before: checkFootprintJson });
}
function validateFootprintObject(f) {
  footprintObjectFromJsonChecked(f);
}
function footprintJson(raw) {
  if (utf8Length(raw) > RECORD_MAX_OBJECT_BYTES)
    throw invalid("object too large");
  const value = JSON.parse(raw);
  const stack = [];
  for (const m of raw.matchAll(/"(?:[^"\\]|\\.)*"|[{}]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
    const token = m[0];
    if (token === "{")
      stack.push({ keys: /* @__PURE__ */ new Set(), key: "" });
    else if (token === "}")
      stack.pop();
    else if (token.startsWith('"')) {
      if (!raw.slice(m.index + token.length).trimStart().startsWith(":"))
        continue;
      const top = stack[stack.length - 1];
      top.key = JSON.parse(token);
      if (top.keys.has(top.key))
        throw invalid("duplicate key");
      top.keys.add(top.key);
    } else if (/[.eE]/.test(token) && !(stack.length === 3 && stack[0].key === "place" && stack[1].key === "geo")) {
      throw invalid("floating point numbers are not allowed");
    }
  }
  return value;
}
function footprintFromObjDataChecked(expected, data) {
  const parts = data.split(".");
  const raw = data.trimStart().startsWith("{") ? data : parts.length === 3 && parts[1].length <= 9e4 ? new TextDecoder("utf-8", { fatal: true }).decode(base64UrlDecodeToBytes(parts[1])) : "";
  const [obj2, id] = footprintObjectFromJsonChecked(footprintJson(raw));
  if (id.toString() !== expected)
    throw invalid("Footprint ObjId mismatch");
  return obj2;
}
async function verifyFootprintJwt(expected, jwt, signer, key) {
  var _a;
  const obj2 = footprintFromObjDataChecked(expected, jwt);
  const header = decodeJwtHeaderWithoutVerify(jwt);
  if (header.alg !== "EdDSA" || obj2.actor !== signer || ((_a = header.kid) == null ? void 0 : _a.split("#")[0]) !== signer)
    throw invalid("footprint signer must match actor");
  await verifyJwtEdDSA(jwt, key);
  return obj2;
}
function footprintIdentityKey(f) {
  return "footprint:" + bytesToHex(sha256Utf8(JSON.stringify([OBJ_TYPE_FOOTPRINT, f.actor, f.visit_id, f.kind])));
}
function footprintChildObjs(f) {
  return [.../* @__PURE__ */ new Set([...f.stamp ? [f.stamp] : [], ...f.attachments ?? []])];
}
function newFootprintVisitId() {
  return bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(16)));
}
function buildFootprint(input, original) {
  var _a, _b;
  const line = (s) => cleanLine(s, Infinity);
  const p = input.place;
  const g = p.geo;
  const f = pruneEmpty({
    v: 1,
    actor: input.actor,
    visit_id: input.visit_id ?? newFootprintVisitId(),
    kind: input.kind,
    occurred_at_ms: input.occurred_at_ms ?? Date.now(),
    tz: line(input.tz),
    place: {
      name: line(p.name),
      address: line(p.address),
      locality: line(p.locality),
      region: line(p.region),
      country: line(p.country),
      postal_code: line(p.postal_code),
      geo: g && { lat: g.lat, lon: g.lon, alt: g.alt, accuracy_m: g.accuracy_m, heading: g.heading }
    },
    companions: (_a = input.companions) == null ? void 0 : _a.map((c) => ({ name: line(c.name), did: c.did })),
    title: line(input.title),
    note: (_b = input.note) == null ? void 0 : _b.replace(/\r\n?/g, "\n").replace(CONTROL, "").replace(RUST_WS_EDGES, ""),
    stamp: input.stamp,
    attachments: input.attachments
  });
  const origin = (original == null ? void 0 : original.origin) ?? input.origin;
  if (origin !== void 0)
    Object.assign(f, { origin });
  if (f.tz)
    new Intl.DateTimeFormat("en", { timeZone: f.tz });
  for (const [key, value] of Object.entries(original ?? {}))
    if (key.startsWith("x_"))
      Object.assign(f, { [key]: value });
  return footprintObjectFromJsonChecked(f)[0];
}
const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
class RRuleError extends Error {
  constructor(message) {
    super(message);
    this.name = "RRuleError";
  }
}
const FREQS = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"];
const MAX_COUNT = 1e3;
const MAX_INTERVAL = 999;
function intIn(part, value, lo, hi, zero = false) {
  if (!/^[+-]?\d{1,3}$/.test(value))
    throw new RRuleError(`${part}: ${value} is not a number`);
  const n = Number(value);
  if (n < lo || n > hi || !zero && n === 0)
    throw new RRuleError(`${part}: ${value} is out of range`);
  return n;
}
function list(part, value, max) {
  const items = value.split(",");
  if (items.length === 0 || items.length > max || items.some((x) => x === ""))
    throw new RRuleError(`${part}: at most ${max} comma-separated values`);
  return items;
}
function untilOf(value) {
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  if (m) {
    const date = `${m[1]}-${m[2]}-${m[3]}`;
    if (!isDate(date))
      throw new RRuleError(`UNTIL: ${value} is not a date`);
    return date;
  }
  m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(value);
  if (m) {
    const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
    if (!isDate(`${m[1]}-${m[2]}-${m[3]}`) || +m[4] > 23 || +m[5] > 59 || +m[6] > 59)
      throw new RRuleError(`UNTIL: ${value} is not a UTC time`);
    return new Date(ms).toISOString();
  }
  throw new RRuleError(`UNTIL: ${value} must be YYYYMMDD or YYYYMMDDTHHMMSSZ`);
}
function parseRRule(text) {
  const body = text.startsWith("RRULE:") ? text.slice(6) : text;
  if (body.trim() === "")
    throw new RRuleError("empty rule");
  const seen = /* @__PURE__ */ new Set();
  const raw = {};
  for (const part of body.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0)
      throw new RRuleError(`${part || "(empty)"}: expected NAME=VALUE`);
    const name = part.slice(0, eq);
    const value = part.slice(eq + 1);
    if (name !== name.toUpperCase() || value !== value.toUpperCase())
      throw new RRuleError(`${part}: write the rule in upper case`);
    if (seen.has(name))
      throw new RRuleError(`${name}: given twice`);
    seen.add(name);
    if (!["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH", "BYSETPOS", "WKST"].includes(name)) {
      throw new RRuleError(`${name}: not supported (supported: FREQ, INTERVAL, COUNT, UNTIL, BYDAY, BYMONTHDAY, BYMONTH, BYSETPOS, WKST)`);
    }
    if (value === "")
      throw new RRuleError(`${name}: empty value`);
    raw[name] = value;
  }
  if (!raw.FREQ)
    throw new RRuleError("FREQ is required");
  if (!FREQS.includes(raw.FREQ))
    throw new RRuleError(`FREQ: ${raw.FREQ} is not supported (DAILY, WEEKLY, MONTHLY, YEARLY)`);
  const freq = raw.FREQ;
  const rule = { freq, interval: 1, wkst: 0 };
  if (raw.INTERVAL !== void 0)
    rule.interval = intIn("INTERVAL", raw.INTERVAL, 1, MAX_INTERVAL);
  if (raw.COUNT !== void 0 && raw.UNTIL !== void 0)
    throw new RRuleError("COUNT and UNTIL cannot both be given");
  if (raw.COUNT !== void 0)
    rule.count = intIn("COUNT", raw.COUNT, 1, MAX_COUNT);
  if (raw.UNTIL !== void 0)
    rule.until = untilOf(raw.UNTIL);
  if (raw.BYDAY !== void 0) {
    rule.byDay = list("BYDAY", raw.BYDAY, 7).map((item) => {
      const m = /^([+-]?\d)?(MO|TU|WE|TH|FR|SA|SU)$/.exec(item);
      if (!m)
        throw new RRuleError(`BYDAY: ${item} is not a weekday`);
      const weekday = WEEKDAYS.indexOf(m[2]);
      if (m[1] === void 0)
        return { weekday };
      if (freq !== "MONTHLY" && freq !== "YEARLY")
        throw new RRuleError(`BYDAY: ${item}: an ordinal needs FREQ=MONTHLY or YEARLY`);
      return { weekday, ordinal: intIn("BYDAY", m[1], -5, 5) };
    });
    const keys = rule.byDay.map((d) => `${d.ordinal ?? ""}${d.weekday}`);
    if (new Set(keys).size !== keys.length)
      throw new RRuleError("BYDAY: repeated day");
  }
  if (raw.BYMONTHDAY !== void 0) {
    if (freq !== "MONTHLY" && freq !== "YEARLY")
      throw new RRuleError("BYMONTHDAY needs FREQ=MONTHLY or YEARLY");
    rule.byMonthDay = list("BYMONTHDAY", raw.BYMONTHDAY, 31).map((v) => {
      const n = intIn("BYMONTHDAY", v, -1, 31);
      return n;
    });
    if (new Set(rule.byMonthDay).size !== rule.byMonthDay.length)
      throw new RRuleError("BYMONTHDAY: repeated day");
  }
  if (raw.BYMONTH !== void 0) {
    if (freq !== "YEARLY")
      throw new RRuleError("BYMONTH needs FREQ=YEARLY");
    rule.byMonth = list("BYMONTH", raw.BYMONTH, 12).map((v) => intIn("BYMONTH", v, 1, 12));
    if (new Set(rule.byMonth).size !== rule.byMonth.length)
      throw new RRuleError("BYMONTH: repeated month");
  }
  if (raw.BYSETPOS !== void 0) {
    if (freq !== "MONTHLY" || !rule.byDay)
      throw new RRuleError("BYSETPOS needs FREQ=MONTHLY and BYDAY");
    rule.bySetPos = intIn("BYSETPOS", raw.BYSETPOS, -5, 5);
  }
  if (raw.WKST !== void 0) {
    const w = WEEKDAYS.indexOf(raw.WKST);
    if (w < 0)
      throw new RRuleError(`WKST: ${raw.WKST} is not a weekday`);
    rule.wkst = w;
  }
  return rule;
}
function formatRRule(rule) {
  var _a, _b, _c;
  const parts = [`FREQ=${rule.freq}`];
  if (rule.interval > 1)
    parts.push(`INTERVAL=${rule.interval}`);
  if ((_a = rule.byMonth) == null ? void 0 : _a.length)
    parts.push(`BYMONTH=${rule.byMonth.join(",")}`);
  if ((_b = rule.byMonthDay) == null ? void 0 : _b.length)
    parts.push(`BYMONTHDAY=${rule.byMonthDay.join(",")}`);
  if ((_c = rule.byDay) == null ? void 0 : _c.length)
    parts.push(`BYDAY=${rule.byDay.map((d) => `${d.ordinal ?? ""}${WEEKDAYS[d.weekday]}`).join(",")}`);
  if (rule.bySetPos !== void 0)
    parts.push(`BYSETPOS=${rule.bySetPos}`);
  if (rule.count !== void 0)
    parts.push(`COUNT=${rule.count}`);
  if (rule.until !== void 0)
    parts.push(`UNTIL=${rule.until.length === 10 ? rule.until.replace(/-/g, "") : rule.until.replace(/[-:]/g, "").replace(/\.\d{3}/, "")}`);
  if (rule.wkst !== 0)
    parts.push(`WKST=${WEEKDAYS[rule.wkst]}`);
  return parts.join(";");
}
function isDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m)
    return false;
  const y = +m[1], mo = +m[2], d = +m[3];
  return y >= 1 && mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo);
}
const isLeap = (y) => y % 4 === 0 && y % 100 !== 0 || y % 400 === 0;
function daysInMonth(y, m) {
  return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}
const dayNumber = (y, m, d) => Math.floor(Date.UTC(y, m - 1, d) / 864e5);
function dayOf(date) {
  return dayNumber(+date.slice(0, 4), +date.slice(5, 7), +date.slice(8, 10));
}
function dateOf(day) {
  return new Date(day * 864e5).toISOString().slice(0, 10);
}
function ymdOf(day) {
  const t = new Date(day * 864e5);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}
const weekdayOf = (day) => ((day + 3) % 7 + 7) % 7;
const formatters = /* @__PURE__ */ new Map();
function formatter(tz) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    formatters.set(tz, f);
  }
  return f;
}
function isTimeZone(tz) {
  try {
    formatter(tz);
    return true;
  } catch {
    return false;
  }
}
function zonedParts(ms, tz) {
  const parts = {};
  for (const p of formatter(tz).formatToParts(new Date(ms)))
    if (p.type !== "literal")
      parts[p.type] = Number(p.value);
  return { y: parts.year, m: parts.month, d: parts.day, h: parts.hour === 24 ? 0 : parts.hour, mi: parts.minute, s: parts.second };
}
function offsetMs(ms, tz) {
  const p = zonedParts(ms, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1e3) * 1e3;
}
function wallToInstant(localMs, tz) {
  const before = offsetMs(localMs - 864e5, tz), after2 = offsetMs(localMs + 864e5, tz);
  const holds = (o) => offsetMs(localMs - o, tz) === o;
  const a = holds(before), b = holds(after2);
  if (a && b)
    return Math.min(localMs - before, localMs - after2);
  return b && !a ? localMs - after2 : localMs - before;
}
function zonedToUtc(day, minuteOfDay, secondOfMinute, tz) {
  return wallToInstant(day * 864e5 + minuteOfDay * 6e4 + secondOfMinute * 1e3, tz);
}
function localDay(ms, tz) {
  const p = zonedParts(ms, tz);
  return dayNumber(p.y, p.m, p.d);
}
const MAX_PERIODS = 2e5;
function candidates(rule, period, startDay) {
  const s = ymdOf(startDay);
  const out = [];
  const byDayAll = (day0, len, wanted) => {
    for (let i = 0; i < len; i++)
      if (wanted.some((w) => w.ordinal === void 0 && w.weekday === weekdayOf(day0 + i)))
        out.push(day0 + i);
  };
  const nth = (day0, len, w) => {
    const days = [];
    for (let i = 0; i < len; i++)
      if (weekdayOf(day0 + i) === w.weekday)
        days.push(day0 + i);
    const k = w.ordinal > 0 ? w.ordinal - 1 : days.length + w.ordinal;
    if (k >= 0 && k < days.length)
      out.push(days[k]);
  };
  const monthDays = (y, m, list2) => {
    const n = daysInMonth(y, m);
    for (const d of list2) {
      const day = d > 0 ? d : n + d + 1;
      if (day >= 1 && day <= n)
        out.push(dayNumber(y, m, day));
    }
  };
  switch (rule.freq) {
    case "DAILY": {
      const day = startDay + period * rule.interval;
      const { m, d } = ymdOf(day);
      if (rule.byMonth && !rule.byMonth.includes(m))
        break;
      if (rule.byMonthDay && !rule.byMonthDay.some((x) => x > 0 ? x === d : daysInMonth(ymdOf(day).y, m) + x + 1 === d))
        break;
      if (rule.byDay && !rule.byDay.some((w) => w.weekday === weekdayOf(day)))
        break;
      out.push(day);
      break;
    }
    case "WEEKLY": {
      const weekStart = startDay - (weekdayOf(startDay) - rule.wkst + 7) % 7 + period * rule.interval * 7;
      const wanted = rule.byDay ?? [{ weekday: weekdayOf(startDay) }];
      byDayAll(weekStart, 7, wanted);
      if (rule.byMonth)
        return out.filter((d) => rule.byMonth.includes(ymdOf(d).m)).sort((a, b) => a - b);
      break;
    }
    case "MONTHLY": {
      const index = s.y * 12 + (s.m - 1) + period * rule.interval;
      const y = Math.floor(index / 12), m = index % 12 + 1;
      const day0 = dayNumber(y, m, 1), len = daysInMonth(y, m);
      if (rule.byMonthDay) {
        monthDays(y, m, rule.byMonthDay);
        if (rule.byDay) {
          const keep = out.filter((d) => rule.byDay.some((w) => w.weekday === weekdayOf(d)));
          out.length = 0;
          out.push(...keep);
        }
      } else if (rule.byDay) {
        byDayAll(day0, len, rule.byDay);
        for (const w of rule.byDay)
          if (w.ordinal !== void 0)
            nth(day0, len, w);
      } else if (s.d <= len)
        out.push(dayNumber(y, m, s.d));
      break;
    }
    case "YEARLY": {
      const y = s.y + period * rule.interval;
      if (rule.byDay && !rule.byMonth && !rule.byMonthDay) {
        const day0 = dayNumber(y, 1, 1), len = isLeap(y) ? 366 : 365;
        byDayAll(day0, len, rule.byDay);
        for (const w of rule.byDay)
          if (w.ordinal !== void 0)
            nth(day0, len, w);
        break;
      }
      const months = rule.byMonth ?? [s.m];
      for (const m of months) {
        if (rule.byMonthDay)
          monthDays(y, m, rule.byMonthDay);
        else if (rule.byDay) {
          const day0 = dayNumber(y, m, 1), len = daysInMonth(y, m);
          byDayAll(day0, len, rule.byDay);
          for (const w of rule.byDay)
            if (w.ordinal !== void 0)
              nth(day0, len, w);
        } else if (s.d <= daysInMonth(y, m))
          out.push(dayNumber(y, m, s.d));
      }
      if (rule.byMonthDay && rule.byDay) {
        const keep = out.filter((d) => rule.byDay.some((w) => w.weekday === weekdayOf(d)));
        out.length = 0;
        out.push(...keep);
      }
      break;
    }
  }
  const sorted = [...new Set(out)].sort((a, b) => a - b);
  if (rule.bySetPos !== void 0) {
    const k = rule.bySetPos > 0 ? rule.bySetPos - 1 : sorted.length + rule.bySetPos;
    return k >= 0 && k < sorted.length ? [sorted[k]] : [];
  }
  return sorted;
}
function periodStart(rule, p, startDay) {
  const s = ymdOf(startDay);
  switch (rule.freq) {
    case "DAILY":
      return startDay + p * rule.interval;
    case "WEEKLY":
      return startDay - (weekdayOf(startDay) - rule.wkst + 7) % 7 + p * rule.interval * 7;
    case "MONTHLY": {
      const index = s.y * 12 + (s.m - 1) + p * rule.interval;
      return dayNumber(Math.floor(index / 12), index % 12 + 1, 1);
    }
    case "YEARLY":
      return dayNumber(s.y + p * rule.interval, 1, 1);
  }
}
function periodsBefore(rule, startDay, day) {
  const s = ymdOf(startDay);
  const t = ymdOf(day);
  let p;
  switch (rule.freq) {
    case "DAILY":
      p = Math.floor((day - startDay) / rule.interval);
      break;
    case "WEEKLY":
      p = Math.floor((day - periodStart(rule, 0, startDay)) / (7 * rule.interval));
      break;
    case "MONTHLY":
      p = Math.floor((t.y * 12 + t.m - (s.y * 12 + s.m)) / rule.interval);
      break;
    case "YEARLY":
      p = Math.floor((t.y - s.y) / rule.interval);
      break;
  }
  return Math.max(-1, p - 1);
}
function expandSeries(rule, start, window, opts = {}) {
  var _a, _b, _c;
  const limit = opts.limit ?? 2e3;
  const excluded = new Set(opts.exdate ?? []);
  const out = [];
  let startDay;
  let minute = 0, second = 0;
  let tz = "UTC";
  let fromDay, toDay;
  const viewerTz = opts.viewerTz ?? "UTC";
  if (start.kind === "date") {
    startDay = dayOf(start.date);
    fromDay = localDay(window.fromMs, viewerTz) - (opts.durationDays ?? 0);
    toDay = localDay(window.toMs - 1, viewerTz);
  } else {
    tz = start.tz;
    const ms = Date.parse(start.utc);
    const p = zonedParts(ms, tz);
    startDay = dayNumber(p.y, p.m, p.d);
    minute = p.h * 60 + p.mi;
    second = p.s;
    fromDay = localDay(window.fromMs - (opts.durationMs ?? 0), tz) - 1;
    toDay = localDay(window.toMs, tz) + 1;
  }
  const untilDay = ((_a = rule.until) == null ? void 0 : _a.length) === 10 ? dayOf(rule.until) : void 0;
  const untilMs = rule.until && rule.until.length > 10 ? Date.parse(rule.until) : void 0;
  let count = 0;
  const emit = (day) => {
    if (rule.count !== void 0 && count >= rule.count)
      return false;
    if (untilDay !== void 0 && day > untilDay)
      return false;
    let occ;
    if (start.kind === "date") {
      if (untilMs !== void 0 && day * 864e5 > untilMs)
        return false;
      const date = dateOf(day);
      occ = { original: date, date };
    } else {
      const firstMs = Date.parse(start.utc);
      const ms = day === startDay ? firstMs : zonedToUtc(day, minute, second, tz) + new Date(firstMs).getUTCMilliseconds();
      if (untilMs !== void 0 && ms > untilMs)
        return false;
      occ = { original: new Date(ms).toISOString(), startMs: ms };
    }
    count += 1;
    if (excluded.has(occ.original))
      return true;
    if (start.kind === "date") {
      if (day >= fromDay && day <= toDay)
        out.push(occ);
    } else if (occ.startMs + (opts.durationMs ?? 0) > window.fromMs && occ.startMs < window.toMs)
      out.push(occ);
    return true;
  };
  if (startDay > toDay || !emit(startDay))
    return out;
  let period = rule.count === void 0 ? periodsBefore(rule, startDay, fromDay) + 1 : 0;
  for (let guard = 0; guard < MAX_PERIODS && out.length < limit; guard++, period++) {
    if (periodStart(rule, period, startDay) > toDay)
      return out;
    for (const day of candidates(rule, period, startDay)) {
      if (day <= startDay)
        continue;
      if (day > toDay)
        return out;
      if (!emit(day))
        return out;
      if (out.length >= limit) {
        (_b = opts.onTruncated) == null ? void 0 : _b.call(opts);
        return out;
      }
    }
  }
  if (periodStart(rule, period, startDay) <= toDay)
    (_c = opts.onTruncated) == null ? void 0 : _c.call(opts);
  return out;
}
function seriesStartOf(values, tz, fallbackTz = "UTC") {
  if (values.all_day === true)
    return typeof values.start_date === "string" ? { kind: "date", date: values.start_date } : null;
  return typeof values.start === "string" ? { kind: "datetime", utc: values.start, tz: tz && isTimeZone(tz) ? tz : fallbackTz } : null;
}
function originalOf(occ) {
  return occ.date ?? new Date(occ.startMs).toISOString();
}
function occurrenceId(recordId, original) {
  return `${recordId}@${original}`;
}
function parseOccurrenceId(id) {
  const at = id.indexOf("@");
  return at < 0 ? { recordId: id, original: null } : { recordId: id.slice(0, at), original: id.slice(at + 1) };
}
const andJoin = (word) => (xs) => xs.length > 1 ? `${xs.slice(0, -1).join(", ")} ${word} ${xs[xs.length - 1]}` : xs.join("");
const ruPlural = (n, one, few, many) => {
  const d = n % 10, h = n % 100;
  return d === 1 && h !== 11 ? one : d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
};
const ZH_ORD = { 1: "第一个", 2: "第二个", 3: "第三个", 4: "第四个", 5: "第五个", [-1]: "最后一个", [-2]: "倒数第二个", [-3]: "倒数第三个", [-4]: "倒数第四个", [-5]: "倒数第五个" };
const ZH_WD = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
const zh = {
  day: (wd) => ZH_WD[wd],
  nth: (o, wd) => `${ZH_ORD[o]}${ZH_WD[wd]}`,
  nthWorkday: (o) => `${ZH_ORD[o]}工作日`,
  nthOf: (o, days) => `${ZH_ORD[o]}${days.map((wd) => ZH_WD[wd]).join("、")}`,
  monthlyDays: (items) => items.join("、"),
  monthDay: (d) => d === -1 ? "最后一天" : `${d} 日`,
  join: (xs) => xs.join("、"),
  daily: (n) => n === 1 ? "每天" : `每 ${n} 天`,
  workdays: "每个工作日",
  weekly: (n, on) => `${n === 1 ? "每周" : `每 ${n} 周的`}${on}`,
  monthly: (n, on) => `${n === 1 ? "每月" : `每 ${n} 个月的`}${on}`,
  yearly: (n, months, mdays, days) => `${n === 1 ? "每年" : `每 ${n} 年的`}${months ? months.map((m) => `${m} 月`).join("、") : ""}${mdays ? mdays.map(zh.monthDay).join("、") : days ? days.join("、") : ""}`,
  count: (n) => `，共 ${n} 次`,
  until: (date) => `，到 ${date} 为止`,
  preset: {
    none: "不重复",
    daily: "每天",
    weekdays: "每个工作日（周一至周五）",
    weekly: (wd) => `每周的${ZH_WD[wd]}`,
    monthlyDay: (d) => `每月 ${d} 日`,
    monthlyNth: (n, wd) => `每月${ZH_ORD[n]}${ZH_WD[wd]}`,
    monthlyLast: (wd) => `每月最后一个${ZH_WD[wd]}`,
    yearly: (m, d) => `每年 ${m} 月 ${d} 日`
  }
};
const TW_ORD = { 1: "第一個", 2: "第二個", 3: "第三個", 4: "第四個", 5: "第五個", [-1]: "最後一個", [-2]: "倒數第二個", [-3]: "倒數第三個", [-4]: "倒數第四個", [-5]: "倒數第五個" };
const TW_WD = ["週一", "週二", "週三", "週四", "週五", "週六", "週日"];
const zhTW = {
  day: (wd) => TW_WD[wd],
  nth: (o, wd) => `${TW_ORD[o]}${TW_WD[wd]}`,
  nthWorkday: (o) => `${TW_ORD[o]}工作日`,
  nthOf: (o, days) => `${TW_ORD[o]}${days.map((wd) => TW_WD[wd]).join("、")}`,
  monthlyDays: (items) => items.join("、"),
  monthDay: (d) => d === -1 ? "最後一天" : `${d} 日`,
  join: (xs) => xs.join("、"),
  daily: (n) => n === 1 ? "每天" : `每 ${n} 天`,
  workdays: "每個工作日",
  weekly: (n, on) => `${n === 1 ? "每週" : `每 ${n} 週的`}${on}`,
  monthly: (n, on) => `${n === 1 ? "每月" : `每 ${n} 個月的`}${on}`,
  yearly: (n, months, mdays, days) => `${n === 1 ? "每年" : `每 ${n} 年的`}${months ? months.map((m) => `${m} 月`).join("、") : ""}${mdays ? mdays.map(zhTW.monthDay).join("、") : days ? days.join("、") : ""}`,
  count: (n) => `，共 ${n} 次`,
  until: (date) => `，到 ${date} 為止`,
  preset: {
    none: "不重複",
    daily: "每天",
    weekdays: "每個工作日（週一至週五）",
    weekly: (wd) => `每週的${TW_WD[wd]}`,
    monthlyDay: (d) => `每月 ${d} 日`,
    monthlyNth: (n, wd) => `每月${TW_ORD[n]}${TW_WD[wd]}`,
    monthlyLast: (wd) => `每月最後一個${TW_WD[wd]}`,
    yearly: (m, d) => `每年 ${m} 月 ${d} 日`
  }
};
const EN_ORD = { 1: "first", 2: "second", 3: "third", 4: "fourth", 5: "fifth", [-1]: "last", [-2]: "second to last", [-3]: "third to last", [-4]: "fourth to last", [-5]: "fifth to last" };
const EN_WD = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const EN_MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const en = {
  day: (wd) => EN_WD[wd],
  nth: (o, wd) => `${EN_ORD[o]} ${EN_WD[wd]}`,
  nthWorkday: (o) => `the ${EN_ORD[o]} weekday`,
  nthOf: (o, days) => days.length === 1 ? `the ${EN_ORD[o]} ${EN_WD[days[0]]}` : `the ${EN_ORD[o]} of ${andJoin("and")(days.map((wd) => EN_WD[wd]))}`,
  monthlyDays: (items) => `the ${andJoin("and")(items)}`,
  monthDay: (d) => d === -1 ? "the last day" : `day ${d}`,
  join: andJoin("and"),
  daily: (n) => n === 1 ? "every day" : `every ${n} days`,
  workdays: "every weekday",
  weekly: (n, on) => `${n === 1 ? "every week" : `every ${n} weeks`}${on ? ` on ${on}` : ""}`,
  monthly: (n, on) => `${n === 1 ? "every month" : `every ${n} months`}${on ? ` on ${on}` : ""}`,
  yearly: (n, months, mdays, days) => {
    let on = months ? andJoin("and")(months.map((m) => EN_MONTH[m - 1])) : "";
    if (mdays)
      on += ` ${andJoin("and")(mdays.map((d) => d === -1 ? "last day" : String(d)))}`;
    else if (days)
      on += ` on the ${andJoin("and")(days)}`;
    return `${n === 1 ? "every year" : `every ${n} years`}${on.trim() ? ` in ${on.trim()}` : ""}`;
  },
  count: (n) => `, ${n} times`,
  until: (date) => `, until ${date}`,
  preset: {
    none: "Does not repeat",
    daily: "Daily",
    weekdays: "Every weekday (Monday to Friday)",
    weekly: (wd) => `Weekly on ${EN_WD[wd]}`,
    monthlyDay: (d) => `Monthly on day ${d}`,
    monthlyNth: (n, wd) => `Monthly on the ${EN_ORD[n]} ${EN_WD[wd]}`,
    monthlyLast: (wd) => `Monthly on the last ${EN_WD[wd]}`,
    yearly: (m, d) => `Annually on ${EN_MONTH[m - 1]} ${d}`
  }
};
const JA_WD = ["月曜日", "火曜日", "水曜日", "木曜日", "金曜日", "土曜日", "日曜日"];
const jaOrd = (o) => o > 0 ? `第${o}` : o === -1 ? "最終" : `最後から${-o}番目の`;
const ja = {
  day: (wd) => JA_WD[wd],
  nth: (o, wd) => `${jaOrd(o)}${JA_WD[wd]}`,
  nthWorkday: (o) => `${jaOrd(o)}平日`,
  nthOf: (o, days) => `${jaOrd(o)}${days.map((wd) => JA_WD[wd]).join("・")}`,
  monthlyDays: (items) => items.join("、"),
  monthDay: (d) => d === -1 ? "最終日" : `${d}日`,
  join: (xs) => xs.join("、"),
  daily: (n) => n === 1 ? "毎日" : `${n}日ごと`,
  workdays: "毎週平日",
  weekly: (n, on) => n === 1 ? `毎週${on}` : `${n}週間ごと${on ? `の${on}` : ""}`,
  monthly: (n, on) => n === 1 ? `毎月${on}` : `${n}か月ごと${on ? `の${on}` : ""}`,
  yearly: (n, months, mdays, days) => {
    const on = `${months ? months.map((m) => `${m}月`).join("、") : ""}${mdays ? mdays.map(ja.monthDay).join("、") : days ? days.join("、") : ""}`;
    return n === 1 ? `毎年${on}` : `${n}年ごと${on ? `の${on}` : ""}`;
  },
  count: (n) => `、${n}回`,
  until: (date) => `、${date}まで`,
  preset: {
    none: "繰り返さない",
    daily: "毎日",
    weekdays: "毎週平日（月曜日～金曜日）",
    weekly: (wd) => `毎週${JA_WD[wd]}`,
    monthlyDay: (d) => `毎月${d}日`,
    monthlyNth: (n, wd) => `毎月第${n}${JA_WD[wd]}`,
    monthlyLast: (wd) => `毎月最終${JA_WD[wd]}`,
    yearly: (m, d) => `毎年${m}月${d}日`
  }
};
const KO_WD = ["월요일", "화요일", "수요일", "목요일", "금요일", "토요일", "일요일"];
const KO_ORD = { 1: "첫째", 2: "둘째", 3: "셋째", 4: "넷째", 5: "다섯째", [-1]: "마지막", [-2]: "끝에서 둘째", [-3]: "끝에서 셋째", [-4]: "끝에서 넷째", [-5]: "끝에서 다섯째" };
const koOn = (head, on) => on ? `${head} ${on}` : head;
const ko = {
  day: (wd) => KO_WD[wd],
  nth: (o, wd) => `${KO_ORD[o]} ${KO_WD[wd]}`,
  nthWorkday: (o) => `${KO_ORD[o]} 평일`,
  nthOf: (o, days) => `${KO_ORD[o]} ${days.map((wd) => KO_WD[wd]).join("·")}`,
  monthlyDays: (items) => items.join(", "),
  monthDay: (d) => d === -1 ? "마지막 날" : `${d}일`,
  join: (xs) => xs.join(", "),
  daily: (n) => n === 1 ? "매일" : `${n}일마다`,
  workdays: "매주 평일",
  weekly: (n, on) => koOn(n === 1 ? "매주" : `${n}주마다`, on),
  monthly: (n, on) => koOn(n === 1 ? "매월" : `${n}개월마다`, on),
  yearly: (n, months, mdays, days) => {
    const on = [months ? months.map((m) => `${m}월`).join(", ") : "", mdays ? mdays.map(ko.monthDay).join(", ") : days ? days.join(", ") : ""].filter(Boolean).join(" ");
    return koOn(n === 1 ? "매년" : `${n}년마다`, on);
  },
  count: (n) => `, ${n}회`,
  until: (date) => `, ${date}까지`,
  preset: {
    none: "반복 안 함",
    daily: "매일",
    weekdays: "매주 평일(월요일~금요일)",
    weekly: (wd) => `매주 ${KO_WD[wd]}`,
    monthlyDay: (d) => `매월 ${d}일`,
    monthlyNth: (n, wd) => `매월 ${KO_ORD[n]} ${KO_WD[wd]}`,
    monthlyLast: (wd) => `매월 마지막 ${KO_WD[wd]}`,
    yearly: (m, d) => `매년 ${m}월 ${d}일`
  }
};
const FR_WD = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const FR_MONTH = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const FR_ORD = { 1: "premier", 2: "deuxième", 3: "troisième", 4: "quatrième", 5: "cinquième" };
const frNth = (o, what) => o > 0 ? `le ${FR_ORD[o]} ${what}` : o === -1 ? `le dernier ${what}` : o === -2 ? `l'avant-dernier ${what}` : `le ${FR_ORD[-o]} ${what} avant la fin`;
const frDay = (d) => d === 1 ? "1er" : String(d);
const frOn = (head, on) => on ? `${head} ${on}` : head;
const fr = {
  day: (wd) => `le ${FR_WD[wd]}`,
  nth: (o, wd) => frNth(o, FR_WD[wd]),
  nthWorkday: (o) => frNth(o, "jour ouvrable"),
  nthOf: (o, days) => frNth(o, days.length === 1 ? FR_WD[days[0]] : `jour parmi ${andJoin("et")(days.map((wd) => FR_WD[wd]))}`),
  monthlyDays: (items) => andJoin("et")(items),
  monthDay: (d) => d === -1 ? "le dernier jour" : `le ${frDay(d)}`,
  join: andJoin("et"),
  daily: (n) => n === 1 ? "tous les jours" : `tous les ${n} jours`,
  workdays: "tous les jours ouvrables",
  weekly: (n, on) => frOn(n === 1 ? "toutes les semaines" : `toutes les ${n} semaines`, on),
  monthly: (n, on) => frOn(n === 1 ? "tous les mois" : `tous les ${n} mois`, on),
  yearly: (n, months, mdays, days) => {
    let on;
    if ((months == null ? void 0 : months.length) === 1 && (mdays == null ? void 0 : mdays.length) === 1)
      on = mdays[0] === -1 ? `le dernier jour de ${FR_MONTH[months[0] - 1]}` : `le ${frDay(mdays[0])} ${FR_MONTH[months[0] - 1]}`;
    else
      on = [mdays ? andJoin("et")(mdays.map(fr.monthDay)) : days ? andJoin("et")(days) : "", months ? `en ${andJoin("et")(months.map((m) => FR_MONTH[m - 1]))}` : ""].filter(Boolean).join(" ");
    return frOn(n === 1 ? "tous les ans" : `tous les ${n} ans`, on);
  },
  count: (n) => `, ${n} fois`,
  until: (date) => `, jusqu’au ${date}`,
  preset: {
    none: "Ne se répète pas",
    daily: "Tous les jours",
    weekdays: "Tous les jours ouvrables (du lundi au vendredi)",
    weekly: (wd) => `Toutes les semaines le ${FR_WD[wd]}`,
    monthlyDay: (d) => `Tous les mois le ${frDay(d)}`,
    monthlyNth: (n, wd) => `Tous les mois ${frNth(n, FR_WD[wd])}`,
    monthlyLast: (wd) => `Tous les mois le dernier ${FR_WD[wd]}`,
    yearly: (m, d) => `Tous les ans le ${frDay(d)} ${FR_MONTH[m - 1]}`
  }
};
const DE_WD = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const DE_MONTH = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const DE_ORD = { 1: "ersten", 2: "zweiten", 3: "dritten", 4: "vierten", 5: "fünften", [-1]: "letzten", [-2]: "vorletzten", [-3]: "drittletzten", [-4]: "viertletzten", [-5]: "fünftletzten" };
const deOn = (head, on) => on ? `${head} ${on}` : head;
const de = {
  day: (wd) => `am ${DE_WD[wd]}`,
  nth: (o, wd) => `am ${DE_ORD[o]} ${DE_WD[wd]}`,
  nthWorkday: (o) => `am ${DE_ORD[o]} Werktag`,
  nthOf: (o, days) => days.length === 1 ? `am ${DE_ORD[o]} ${DE_WD[days[0]]}` : `am ${DE_ORD[o]} Tag aus ${andJoin("und")(days.map((wd) => DE_WD[wd]))}`,
  monthlyDays: (items) => andJoin("und")(items),
  monthDay: (d) => d === -1 ? "am letzten Tag" : `am ${d}.`,
  join: andJoin("und"),
  daily: (n) => n === 1 ? "täglich" : `alle ${n} Tage`,
  workdays: "an jedem Werktag",
  weekly: (n, on) => deOn(n === 1 ? "wöchentlich" : `alle ${n} Wochen`, on),
  monthly: (n, on) => deOn(n === 1 ? "monatlich" : `alle ${n} Monate`, on),
  yearly: (n, months, mdays, days) => {
    let on;
    if ((months == null ? void 0 : months.length) === 1 && (mdays == null ? void 0 : mdays.length) === 1)
      on = mdays[0] === -1 ? `am letzten Tag im ${DE_MONTH[months[0] - 1]}` : `am ${mdays[0]}. ${DE_MONTH[months[0] - 1]}`;
    else
      on = [mdays ? andJoin("und")(mdays.map(de.monthDay)) : days ? andJoin("und")(days) : "", months ? `im ${andJoin("und")(months.map((m) => DE_MONTH[m - 1]))}` : ""].filter(Boolean).join(" ");
    return deOn(n === 1 ? "jährlich" : `alle ${n} Jahre`, on);
  },
  count: (n) => `, ${n}-mal`,
  until: (date) => `, bis ${date}`,
  preset: {
    none: "Wiederholt sich nicht",
    daily: "Täglich",
    weekdays: "Jeden Werktag (Montag bis Freitag)",
    weekly: (wd) => `Wöchentlich am ${DE_WD[wd]}`,
    monthlyDay: (d) => `Monatlich am ${d}.`,
    monthlyNth: (n, wd) => `Monatlich am ${DE_ORD[n]} ${DE_WD[wd]}`,
    monthlyLast: (wd) => `Monatlich am letzten ${DE_WD[wd]}`,
    yearly: (m, d) => `Jährlich am ${d}. ${DE_MONTH[m - 1]}`
  }
};
const ES_WD = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];
const ES_MONTH = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const ES_ORD = { 1: "primer", 2: "segundo", 3: "tercer", 4: "cuarto", 5: "quinto", [-1]: "último", [-2]: "penúltimo", [-3]: "antepenúltimo", [-4]: "cuarto desde el final", [-5]: "quinto desde el final" };
const esNth = (o, what) => o < -3 ? `el ${ES_ORD[-o]} ${what} desde el final` : `el ${ES_ORD[o]} ${what}`;
const esOn = (head, on) => on ? `${head} ${on}` : head;
const es = {
  day: (wd) => `el ${ES_WD[wd]}`,
  nth: (o, wd) => esNth(o, ES_WD[wd]),
  nthWorkday: (o) => esNth(o, "día laborable"),
  nthOf: (o, days) => esNth(o, days.length === 1 ? ES_WD[days[0]] : `día entre ${andJoin("y")(days.map((wd) => ES_WD[wd]))}`),
  monthlyDays: (items) => andJoin("y")(items),
  monthDay: (d) => d === -1 ? "el último día" : `el día ${d}`,
  join: andJoin("y"),
  daily: (n) => n === 1 ? "todos los días" : `cada ${n} días`,
  workdays: "todos los días laborables",
  weekly: (n, on) => esOn(n === 1 ? "cada semana" : `cada ${n} semanas`, on),
  monthly: (n, on) => esOn(n === 1 ? "cada mes" : `cada ${n} meses`, on),
  yearly: (n, months, mdays, days) => {
    let on;
    if ((months == null ? void 0 : months.length) === 1 && (mdays == null ? void 0 : mdays.length) === 1)
      on = mdays[0] === -1 ? `el último día de ${ES_MONTH[months[0] - 1]}` : `el ${mdays[0]} de ${ES_MONTH[months[0] - 1]}`;
    else
      on = [mdays ? andJoin("y")(mdays.map(es.monthDay)) : days ? andJoin("y")(days) : "", months ? `de ${andJoin("y")(months.map((m) => ES_MONTH[m - 1]))}` : ""].filter(Boolean).join(" ");
    return esOn(n === 1 ? "cada año" : `cada ${n} años`, on);
  },
  count: (n) => `, ${n} veces`,
  until: (date) => `, hasta el ${date}`,
  preset: {
    none: "No se repite",
    daily: "Todos los días",
    weekdays: "Todos los días laborables (de lunes a viernes)",
    weekly: (wd) => `Cada semana el ${ES_WD[wd]}`,
    monthlyDay: (d) => `Cada mes el día ${d}`,
    monthlyNth: (n, wd) => `Cada mes ${esNth(n, ES_WD[wd])}`,
    monthlyLast: (wd) => `Cada mes el último ${ES_WD[wd]}`,
    yearly: (m, d) => `Cada año el ${d} de ${ES_MONTH[m - 1]}`
  }
};
const RU_WD = ["понедельник", "вторник", "среду", "четверг", "пятницу", "субботу", "воскресенье"];
const RU_WD_GENDER = [0, 0, 1, 0, 1, 1, 2];
const RU_ORD = {
  1: ["первый", "первую", "первое"],
  2: ["второй", "вторую", "второе"],
  3: ["третий", "третью", "третье"],
  4: ["четвёртый", "четвёртую", "четвёртое"],
  5: ["пятый", "пятую", "пятое"],
  [-1]: ["последний", "последнюю", "последнее"],
  [-2]: ["предпоследний", "предпоследнюю", "предпоследнее"]
};
const RU_MONTH_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const RU_MONTH_PREP = ["январе", "феврале", "марте", "апреле", "мае", "июне", "июле", "августе", "сентябре", "октябре", "ноябре", "декабре"];
const ruIn = (phrase) => `${/^вт/.test(phrase) ? "во" : "в"} ${phrase}`;
const ruOrd = (o, gender) => RU_ORD[o] ? RU_ORD[o][gender] : `${RU_ORD[-o][gender]} с конца`;
const ruOn = (head, on) => on ? `${head} ${on}` : head;
const ru = {
  day: (wd) => ruIn(RU_WD[wd]),
  nth: (o, wd) => ruIn(`${ruOrd(o, RU_WD_GENDER[wd])} ${RU_WD[wd]}`),
  nthWorkday: (o) => ruIn(`${ruOrd(o, 0)} рабочий день`),
  nthOf: (o, days) => days.length === 1 ? ruIn(`${ruOrd(o, RU_WD_GENDER[days[0]])} ${RU_WD[days[0]]}`) : ruIn(`${ruOrd(o, 0)} из дней: ${days.map((wd) => RU_WD[wd]).join(", ")}`),
  monthlyDays: (items) => andJoin("и")(items),
  monthDay: (d) => d === -1 ? "в последний день" : `${d}-го числа`,
  join: andJoin("и"),
  daily: (n) => n === 1 ? "каждый день" : `раз в ${n} ${ruPlural(n, "день", "дня", "дней")}`,
  workdays: "по будням",
  weekly: (n, on) => ruOn(n === 1 ? "каждую неделю" : `раз в ${n} ${ruPlural(n, "неделю", "недели", "недель")}`, on),
  monthly: (n, on) => ruOn(n === 1 ? "каждый месяц" : `раз в ${n} ${ruPlural(n, "месяц", "месяца", "месяцев")}`, on),
  yearly: (n, months, mdays, days) => {
    let on;
    if ((months == null ? void 0 : months.length) === 1 && (mdays == null ? void 0 : mdays.length) === 1)
      on = mdays[0] === -1 ? `в последний день ${RU_MONTH_GEN[months[0] - 1]}` : `${mdays[0]} ${RU_MONTH_GEN[months[0] - 1]}`;
    else
      on = [mdays ? andJoin("и")(mdays.map(ru.monthDay)) : days ? andJoin("и")(days) : "", months ? ruIn(andJoin("и")(months.map((m) => RU_MONTH_PREP[m - 1]))) : ""].filter(Boolean).join(" ");
    return ruOn(n === 1 ? "каждый год" : `раз в ${n} ${ruPlural(n, "год", "года", "лет")}`, on);
  },
  count: (n) => `, ${n} ${ruPlural(n, "раз", "раза", "раз")}`,
  until: (date) => `, до ${date}`,
  preset: {
    none: "Не повторяется",
    daily: "Каждый день",
    weekdays: "По будням (с понедельника по пятницу)",
    weekly: (wd) => `Каждую неделю ${ruIn(RU_WD[wd])}`,
    monthlyDay: (d) => `Каждый месяц ${d}-го числа`,
    monthlyNth: (n, wd) => `Каждый месяц ${ruIn(`${ruOrd(n, RU_WD_GENDER[wd])} ${RU_WD[wd]}`)}`,
    monthlyLast: (wd) => `Каждый месяц ${ruIn(`${ruOrd(-1, RU_WD_GENDER[wd])} ${RU_WD[wd]}`)}`,
    yearly: (m, d) => `Каждый год ${d} ${RU_MONTH_GEN[m - 1]}`
  }
};
const AR_DAYS = ["الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"];
const AR_MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const arNumber = new Intl.NumberFormat("ar");
const arList = (items) => items.join(" و");
const arOrdinal = (position) => {
  const ordinals = ["الأول", "الثاني", "الثالث", "الرابع", "الخامس"];
  if (position === -1)
    return "الأخير";
  const ordinal = ordinals[Math.abs(position) - 1] ?? arNumber.format(Math.abs(position));
  return position < 0 ? ordinal + " من النهاية" : ordinal;
};
const arEvery = (n, one, two, few, many) => {
  if (n === 1)
    return "كل " + one;
  if (n === 2)
    return "كل " + two;
  return "كل " + arNumber.format(n) + " " + (n % 100 >= 3 && n % 100 <= 10 ? few : many);
};
const arOn = (frequency, on) => on ? frequency + "، في " + on : frequency;
const ar = {
  day: (wd) => AR_DAYS[wd],
  nth: (o, wd) => `يوم ${AR_DAYS[wd]} ${arOrdinal(o)}`,
  nthWorkday: (o) => `يوم العمل ${arOrdinal(o)}`,
  nthOf: (o, days) => days.length === 1 ? ar.nth(o, days[0]) : `اليوم ${arOrdinal(o)} من بين أيام ${arList(days.map(ar.day))}`,
  monthlyDays: arList,
  monthDay: (d) => d === -1 ? "اليوم الأخير" : d < 0 ? `اليوم ${arOrdinal(d)}` : `اليوم ${arNumber.format(d)}`,
  join: arList,
  daily: (n) => arEvery(n, "يوم", "يومين", "أيام", "يومًا"),
  workdays: "من الاثنين إلى الجمعة",
  weekly: (n, on) => [arEvery(n, "أسبوع", "أسبوعين", "أسابيع", "أسبوعًا"), on].filter(Boolean).join("، "),
  monthly: (n, on) => arOn(arEvery(n, "شهر", "شهرين", "أشهر", "شهرًا"), on),
  yearly: (n, months, mdays, days) => {
    const month = months ? arList(months.map((m) => AR_MONTHS[m - 1])) : "";
    const day = mdays ? arList(mdays.map(ar.monthDay)) : arList(days ?? []);
    return arOn(arEvery(n, "سنة", "سنتين", "سنوات", "سنة"), [day, month].filter(Boolean).join(" من "));
  },
  count: (n) => `، عدد المرات: ${arNumber.format(n)}`,
  until: (date) => `، حتى ${date}`,
  preset: {
    none: "بلا تكرار",
    daily: "كل يوم",
    weekdays: "أيام العمل (من الاثنين إلى الجمعة)",
    weekly: (wd) => `كل أسبوع يوم ${ar.day(wd)}`,
    monthlyDay: (d) => ar.monthly(1, ar.monthDay(d)),
    monthlyNth: (n, wd) => ar.monthly(1, ar.nth(n, wd)),
    monthlyLast: (wd) => ar.monthly(1, ar.nth(-1, wd)),
    yearly: (m, d) => `كل سنة في ${arNumber.format(d)} ${AR_MONTHS[m - 1]}`
  }
};
const PHRASEBOOKS = { zh, "zh-TW": zhTW, en, ja, ko, fr, de, es, ru, ar };
const phrasebook = (locale) => PHRASEBOOKS[locale] ?? en;
const isWorkdays = (d) => !!d && d.length === 5 && d.every((x) => x.ordinal === void 0) && [0, 1, 2, 3, 4].every((w) => d.some((x) => x.weekday === w));
function describeRRule(rule, locale = "zh") {
  const p = phrasebook(locale);
  const n = rule.interval;
  const days = (d) => d.map((x) => x.ordinal === void 0 ? p.day(x.weekday) : p.nth(x.ordinal, x.weekday));
  let text;
  switch (rule.freq) {
    case "DAILY":
      text = p.daily(n);
      break;
    case "WEEKLY":
      text = isWorkdays(rule.byDay) && n === 1 ? p.workdays : p.weekly(n, rule.byDay ? p.join(days(rule.byDay)) : "");
      break;
    case "MONTHLY": {
      let on = "";
      if (rule.byMonthDay)
        on = p.join(rule.byMonthDay.map(p.monthDay));
      else if (rule.byDay && rule.bySetPos !== void 0) {
        on = isWorkdays(rule.byDay) ? p.nthWorkday(rule.bySetPos) : p.nthOf(rule.bySetPos, rule.byDay.map((x) => x.weekday));
      } else if (rule.byDay)
        on = p.monthlyDays(days(rule.byDay));
      text = p.monthly(n, on);
      break;
    }
    case "YEARLY":
      text = p.yearly(n, rule.byMonth, rule.byMonthDay, rule.byMonthDay ? void 0 : rule.byDay ? days(rule.byDay) : void 0);
      break;
  }
  if (rule.count !== void 0)
    text += p.count(rule.count);
  if (rule.until !== void 0)
    text += p.until(rule.until.slice(0, 10));
  return text;
}
function recurrencePresets(date, locale = "zh") {
  const day = dayOf(date);
  const { y, m, d } = ymdOf(day);
  const wd = weekdayOf(day);
  const nth = Math.floor((d - 1) / 7) + 1;
  const last = d + 7 > daysInMonth(y, m);
  const p = phrasebook(locale).preset;
  const w = WEEKDAYS[wd];
  const out = [
    { id: "none", label: p.none, rrule: null },
    { id: "daily", label: p.daily, rrule: "FREQ=DAILY" },
    { id: "weekdays", label: p.weekdays, rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" },
    { id: "weekly", label: p.weekly(wd), rrule: `FREQ=WEEKLY;BYDAY=${w}` },
    { id: "monthly_day", label: p.monthlyDay(d), rrule: `FREQ=MONTHLY;BYMONTHDAY=${d}` }
  ];
  if (nth <= 4)
    out.push({ id: "monthly_nth", label: p.monthlyNth(nth, wd), rrule: `FREQ=MONTHLY;BYDAY=${nth}${w}` });
  if (last)
    out.push({ id: "monthly_last", label: p.monthlyLast(wd), rrule: `FREQ=MONTHLY;BYDAY=-1${w}` });
  out.push({ id: "yearly", label: p.yearly(m, d), rrule: `FREQ=YEARLY;BYMONTH=${m};BYMONTHDAY=${d}` });
  return out;
}
const FOOTPRINT_SCHEMA_ID = "buckyos.footprint@1";
function footprintFields(locale = "zh", links = {}) {
  const names = {
    title: "标题",
    place_name: "地点",
    occurred_at: "发生时间",
    tz: "时区",
    actor: "本人",
    added_by: "提交人",
    kind: "动作",
    attribution: "来源",
    with_names: "同行人",
    stamp: "纪念章",
    note: "感受",
    attachments: "附件",
    footprint_id: "足迹版本",
    visit_id: "访问标识",
    place: "地点卡",
    item: "行程",
    arrive: "到达",
    leave: "离开",
    checkin: "来过",
    self: "本人",
    signed: "签名已核验",
    unverified: "来源未核验"
  };
  const label2 = (id) => locale === "zh" ? names[id] : id.charAt(0).toUpperCase() + id.slice(1).replace(/_/g, " ");
  const options = (ids) => ids.map((option_id) => ({ option_id, label: label2(option_id) }));
  const fields = ["title", "place_name", "occurred_at", "kind", "added_by", "actor", "attribution", "tz", "with_names", "note", "stamp", "attachments", "visit_id", "footprint_id"].map((field_id) => {
    const f = { field_id, name: label2(field_id), type: "text" };
    if (field_id === "added_by")
      Object.assign(f, { submitter: true, once: false });
    if (field_id === "occurred_at")
      f.type = "datetime";
    if (field_id === "attachments")
      f.type = "json";
    if (field_id === "kind" || field_id === "attribution") {
      f.type = "select";
      f.options = options(field_id === "kind" ? ["arrive", "leave", "checkin"] : ["self", "signed", "unverified"]);
    }
    if (!["tz", "with_names", "note", "stamp", "attachments"].includes(field_id))
      f.required = true;
    return f;
  });
  for (const field_id of ["place", "item"]) {
    const ref_table = links[field_id];
    if (ref_table)
      fields.push({ field_id, name: label2(field_id), type: "object_ref", ref_purpose: "record", ref_table });
  }
  return fields;
}
function footprintRecordId(f) {
  return footprintIdentityKey(f).slice("footprint:".length);
}
function footprintToRecord(object, addedBy, attribution = "unverified") {
  const [f, id] = footprintObjectFromJsonChecked(object);
  const place_name = f.place.name ?? f.place.address;
  const values = {
    footprint_id: id.toString(),
    added_by: addedBy,
    attribution,
    actor: f.actor,
    kind: f.kind,
    visit_id: f.visit_id,
    occurred_at: new Date(f.occurred_at_ms).toISOString(),
    place_name,
    title: f.title ?? place_name
  };
  if (f.companions)
    values.with_names = f.companions.map((c) => c.name).join("、");
  for (const k of ["note", "tz", "stamp", "attachments"])
    if (f[k] !== void 0)
      values[k] = f[k];
  return { record_id: footprintRecordId(f), values };
}
function localLinks(links) {
  return { ...links.place === void 0 ? {} : { place: links.place }, ...links.item === void 0 ? {} : { item: links.item } };
}
function addFootprint(source_id, object, options = {}) {
  const expect = options.expect ?? "absent";
  if (expect !== "absent" && !/^cyfoot:[a-f0-9]{64}$/.test(expect))
    throw new Error("Invalid footprint version");
  return { op: "table.put_footprint", source_id, object: footprintObjectFromJsonChecked(object)[0], expect, ...localLinks(options) };
}
function importFootprint(source_id, object, footprint_id, links = {}) {
  const [checked, id] = footprintObjectFromJsonChecked(object);
  if (id.toString() !== footprint_id)
    throw new Error("Footprint ObjId mismatch");
  if (links.jwt !== void 0)
    footprintFromObjDataChecked(footprint_id, links.jwt);
  return { op: "table.import_footprint", source_id, object: checked, footprint_id, ...localLinks(links), ...links.jwt === void 0 ? {} : { jwt: links.jwt } };
}
function redactFootprint(f, keep = {}) {
  return buildFootprint({
    ...f,
    origin: void 0,
    place: { ...f.place, geo: keep.geo ? f.place.geo : void 0 },
    companions: keep.companions ? f.companions : void 0,
    note: keep.note ? f.note : void 0,
    stamp: void 0,
    attachments: void 0
  });
}
function footprintTimeChoices(local, tz) {
  if (!isTimeZone(tz) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?$/.test(local))
    return [];
  const ms = Date.parse(local + "Z");
  if (!Number.isFinite(ms) || !new Date(ms).toISOString().startsWith(local))
    return [];
  const wall = (t) => {
    const p = zonedParts(t, tz);
    return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) + (t % 1e3 + 1e3) % 1e3;
  };
  const choices = [ms - 864e5, ms + 864e5].map((t) => ms - (wall(t) - t)).filter((t) => wall(t) === ms);
  return [...new Set(choices)].sort((a, b) => a - b);
}
function footprintDurations(rows) {
  const known = new Map(rows.filter((r) => r.values.attribution === "self" || r.values.attribution === "signed").map((r) => [r.record_id, r.values]));
  const result = /* @__PURE__ */ new Map();
  for (const [id, v] of known) {
    const { actor, visit_id } = v;
    if (v.kind !== "leave" || typeof actor !== "string" || typeof visit_id !== "string")
      continue;
    const key = (kind) => footprintRecordId({ actor, visit_id, kind });
    const a = known.get(key("arrive"));
    if (!a || id !== key("leave") || known.has(key("checkin")) || a.actor !== actor || a.visit_id !== visit_id || a.kind !== "arrive" || a.place_name !== v.place_name)
      continue;
    const delta = Date.parse(String(v.occurred_at)) - Date.parse(String(a.occurred_at));
    if (delta >= 0)
      result.set(id, delta);
  }
  return result;
}
function personalFootprints(actor, authorizedRows) {
  const current = /* @__PURE__ */ new Map();
  for (const row of authorizedRows) {
    const v = row.values;
    if (v.actor !== actor || v.attribution !== "self" && v.attribution !== "signed" || typeof v.visit_id !== "string")
      continue;
    if (row.record_id === footprintRecordId({ actor, visit_id: v.visit_id, kind: v.kind }))
      current.set(row.record_id, row);
  }
  return [...current.values()];
}
async function readPersonalFootprints(client, authorizedTables) {
  const rows = [];
  let actor;
  for (const { workspace_id, source_id } of authorizedTables) {
    const info = await client.call("ws.get_info", { workspace_id });
    if (!info.did || actor && actor !== info.did)
      throw new Error("A single authenticated DID is required");
    actor = info.did;
    const source = await client.call("doc.read", { workspace_id, entity_id: source_id });
    if (source.schema_id !== FOOTPRINT_SCHEMA_ID)
      throw new Error("Expected a footprint table");
    let after2 = "";
    let limit = 500;
    for (; ; ) {
      let page;
      try {
        page = await client.call("doc.query", {
          workspace_id,
          tables: { t: source_id },
          max_rows: limit,
          params: [actor, after2, limit],
          sql: `SELECT "_id", json_extract("_record", '$.values') FROM t
            WHERE json_extract("_record", '$.values.actor') = ? AND "_id" > ?
            AND json_extract("_record", '$.values.attribution') IN ('self', 'signed') ORDER BY "_id" LIMIT ?`
        });
        if (page.error)
          throw Object.assign(new Error(page.error.detail ?? page.error.code), page.error);
      } catch (error) {
        if (limit <= 1 || (error == null ? void 0 : error.code) !== "LIMIT_EXCEEDED")
          throw error;
        limit = Math.floor(limit / 2);
        continue;
      }
      for (const [record_id, values] of page.rows) {
        if (record_id <= after2)
          throw new Error("Invalid footprint cursor");
        after2 = record_id;
        rows.push({ record_id, values: typeof values === "string" ? JSON.parse(values) : values });
      }
      if (page.rows.length < limit)
        break;
    }
  }
  return actor ? personalFootprints(actor, rows) : [];
}
const REL_MAX = 999;
const DAY_MS = 864e5;
const DAY_MIN = -719162;
const DAY_MAX = 2932896;
function daysFromCivil(y, m, d) {
  y -= m <= 2 ? 1 : 0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}
function civilFromDays(z) {
  z += 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return [yoe + era * 400 + (m <= 2 ? 1 : 0), m, d];
}
const pad = (n, w = 2) => String(n).padStart(w, "0");
function relDayOf(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m)
    return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (y < 1 || mo < 1 || mo > 12 || d < 1)
    return null;
  const day = daysFromCivil(y, mo, d);
  const [yy, mm, dd] = civilFromDays(day);
  return yy === y && mm === mo && dd === d ? day : null;
}
function relDateOf(day) {
  const [y, m, d] = civilFromDays(day);
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}
function parseN(s) {
  if (!/^-?(0|[1-9]\d{0,2})$/.test(s) || s === "-0")
    return null;
  return Number(s);
}
function clock(s) {
  const m = /^(\d{2}):(\d{2})$/.exec(s);
  if (!m)
    return null;
  const h = +m[1], mi = +m[2];
  return h <= 23 && mi <= 59 ? h * 60 + mi : null;
}
function parseRelDate(s) {
  if (typeof s !== "string" || s[0] !== "D")
    return null;
  const n = parseN(s.slice(1));
  return n === null ? null : { n };
}
function parseRelTime(s) {
  if (typeof s !== "string" || s[0] !== "D")
    return null;
  const t = s.indexOf("T");
  if (t < 0)
    return null;
  const n = parseN(s.slice(1, t));
  const rest = s.slice(t + 1);
  if (n === null || rest.length < 5)
    return null;
  const minute = clock(rest.slice(0, 5));
  if (minute === null)
    return null;
  const zone = rest.slice(5);
  let offset = null;
  if (zone === "Z")
    offset = 0;
  else if (zone !== "") {
    const sign2 = zone[0] === "+" ? 1 : zone[0] === "-" ? -1 : 0;
    const c = clock(zone.slice(1));
    if (!sign2 || c === null)
      return null;
    offset = sign2 * c + 0;
  }
  return { n, minute, offset };
}
function formatRelDate(d) {
  return `D${d.n}`;
}
function formatRelTime(t) {
  const head = `D${t.n}T${pad(Math.floor(t.minute / 60))}:${pad(t.minute % 60)}`;
  if (t.offset === null)
    return head;
  if (t.offset === 0)
    return `${head}Z`;
  const o = Math.abs(t.offset);
  return `${head}${t.offset < 0 ? "-" : "+"}${pad(Math.floor(o / 60))}:${pad(o % 60)}`;
}
function isRelative(v) {
  return typeof v === "string" && v[0] === "D" && (parseRelDate(v) !== null || parseRelTime(v) !== null);
}
const UNIT = "(?:d|days?|天|日)";
function parseRelativeInput(type, text) {
  const s = (text ?? "").trim();
  const day = (sign2, digits) => {
    const n2 = Number(digits) * (sign2 === "-" ? -1 : 1);
    return Number.isInteger(n2) && Math.abs(n2) <= REL_MAX ? n2 + 0 : null;
  };
  if (type === "date") {
    const m2 = new RegExp(`^d?\\s*([+-]?)\\s*(\\d{1,4})\\s*${UNIT}?$`, "i").exec(s);
    if (!m2)
      return null;
    const n2 = day(m2[1], m2[2]);
    return n2 === null ? null : formatRelDate({ n: n2 });
  }
  const m = new RegExp(`^d?\\s*([+-]?)\\s*(\\d{1,4})\\s*${UNIT}?(?:t|\\s+)(\\d{1,2})(?::(\\d{2}))?\\s*(z|[+-]\\d{1,2}(?::?\\d{2})?)?$`, "i").exec(s);
  if (!m)
    return null;
  const n = day(m[1], m[2]);
  const h = +m[3], mi = m[4] === void 0 ? 0 : +m[4];
  if (n === null || h > 23 || mi > 59)
    return null;
  let offset = null;
  if (m[5]) {
    if (/^z$/i.test(m[5]))
      offset = 0;
    else {
      const z = /^([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(m[5]);
      const oh = +z[2], om = z[3] === void 0 ? 0 : +z[3];
      if (oh > 23 || om > 59)
        return null;
      offset = (z[1] === "-" ? -1 : 1) * (oh * 60 + om) + 0;
    }
  }
  return formatRelTime({ n, minute: h * 60 + mi, offset });
}
function relativeText(value) {
  const t = parseRelTime(value);
  if (!t)
    return value;
  const s = formatRelTime(t);
  const at = s.indexOf("T");
  const zone = s.slice(at + 6);
  return `${s.slice(0, at)} ${s.slice(at + 1, at + 6)}${zone === "Z" ? " UTC" : zone ? ` ${zone}` : ""}`;
}
function relBaseOf(content) {
  const b = content == null ? void 0 : content.base;
  if (!b || typeof b !== "object")
    return null;
  return {
    date: typeof b.date === "string" && relDayOf(b.date) !== null ? b.date : null,
    tz: typeof b.tz === "string" ? b.tz : null,
    name: typeof b.name === "string" ? b.name : null
  };
}
function runtimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}
const baseDay = (reader) => {
  var _a;
  return ((_a = reader.base) == null ? void 0 : _a.date) ? relDayOf(reader.base.date) : null;
};
function relZone(reader) {
  var _a;
  const tz = (_a = reader.base) == null ? void 0 : _a.tz;
  if (tz && isTimeZone(tz))
    return tz;
  const own = reader.viewerTz ?? runtimeZone();
  return isTimeZone(own) ? own : "UTC";
}
function resolveRelDate(value, reader) {
  const r = parseRelDate(value);
  if (!r)
    return relDayOf(value) === null ? null : value;
  const base = baseDay(reader);
  if (base === null)
    return null;
  const day = base + r.n;
  return day < DAY_MIN || day > DAY_MAX ? null : relDateOf(day);
}
function resolveRelTimeMs(value, reader) {
  const t = parseRelTime(value);
  if (!t) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) && /^\d{4}-\d{2}-\d{2}T/.test(value) ? ms : null;
  }
  const base = baseDay(reader);
  if (base === null)
    return null;
  const day = base + t.n;
  if (day < DAY_MIN + 2 || day > DAY_MAX - 2)
    return null;
  if (t.offset !== null)
    return day * DAY_MS + (t.minute - t.offset) * 6e4;
  return wallToInstant(day * DAY_MS + t.minute * 6e4, relZone(reader));
}
function resolveRelative(type, value, reader) {
  if (type === "date")
    return resolveRelDate(value, reader);
  const ms = resolveRelTimeMs(value, reader);
  return ms === null ? null : new Date(ms).toISOString();
}
const sign = (n) => n < 0 ? -1 : n > 0 ? 1 : 0;
function relTimeOrder(a, b) {
  if (a.offset !== null && b.offset !== null)
    return sign(a.n * 1440 + a.minute - a.offset - (b.n * 1440 + b.minute - b.offset));
  return sign(a.n - b.n || a.minute - b.minute);
}
function compareRelative(type, a, b, reader) {
  const known = baseDay(reader) !== null;
  if (type === "datetime") {
    const x2 = parseRelTime(a), y2 = parseRelTime(b);
    if (!x2 && !y2 || known) {
      const p = resolveRelTimeMs(a, reader), q = resolveRelTimeMs(b, reader);
      return p === null || q === null ? null : sign(p - q);
    }
    return x2 && y2 ? relTimeOrder(x2, y2) : null;
  }
  const x = parseRelDate(a), y = parseRelDate(b);
  if (!x && !y)
    return a < b ? -1 : a > b ? 1 : 0;
  if (known) {
    const p = resolveRelDate(a, reader), q = resolveRelDate(b, reader);
    return p === null || q === null ? null : p < q ? -1 : p > q ? 1 : 0;
  }
  return x && y ? sign(x.n - y.n) : null;
}
function relativeSortKey(type, value, reader) {
  if (type === "datetime") {
    const ms = resolveRelTimeMs(value, reader);
    if (ms !== null)
      return [1, ms];
    const t = parseRelTime(value);
    return t ? [0, t.n * 1440 + t.minute - (t.offset ?? 0)] : [1, Number.MAX_SAFE_INTEGER];
  }
  const date = resolveRelDate(value, reader);
  if (date !== null)
    return [1, relDayOf(date)];
  const r = parseRelDate(value);
  return r ? [0, r.n] : [1, Number.MAX_SAFE_INTEGER];
}
function sortRelative(type, reader) {
  return (a, b) => {
    const x = relativeSortKey(type, a, reader), y = relativeSortKey(type, b, reader);
    return x[0] - y[0] || sign(x[1] - y[1]);
  };
}
function shiftRelative(value, days, minutes = 0) {
  const r = parseRelDate(value);
  if (r) {
    const n2 = r.n + days;
    return Math.abs(n2) <= REL_MAX ? formatRelDate({ n: n2 + 0 }) : null;
  }
  const t = parseRelTime(value);
  if (!t)
    return null;
  const total = (t.n + days) * 1440 + t.minute + minutes;
  const n = Math.floor(total / 1440), minute = total - n * 1440;
  return Math.abs(n) <= REL_MAX ? formatRelTime({ n: n + 0, minute, offset: t.offset }) : null;
}
function relativeDayNumber(type, value, reader) {
  const rel2 = type === "date" ? parseRelDate(value) : parseRelTime(value);
  if (rel2)
    return rel2.n;
  const base = baseDay(reader);
  if (base === null)
    return null;
  if (type === "date") {
    const day = relDayOf(value);
    return day === null ? null : day - base;
  }
  const ms = resolveRelTimeMs(value, reader);
  if (ms === null)
    return null;
  const p = zonedParts(ms, relZone(reader));
  return daysFromCivil(p.y, p.m, p.d) - base;
}
function toRelative(type, value, reader) {
  if (isRelative(value))
    return value;
  const n = relativeDayNumber(type, value, reader);
  if (n === null || Math.abs(n) > REL_MAX)
    return null;
  if (type === "date")
    return formatRelDate({ n });
  const p = zonedParts(resolveRelTimeMs(value, reader), relZone(reader));
  return formatRelTime({ n, minute: p.h * 60 + p.mi, offset: null });
}
function toConcrete(type, value, reader) {
  return resolveRelative(type, value, reader);
}
function shiftDateValue(value, days) {
  if (parseRelDate(value))
    return shiftRelative(value, days);
  const day = relDayOf(value);
  return day === null ? null : relDateOf(day + days);
}
const TODO_SCHEMA_ID = "buckyos.todo@1";
const CALENDAR_SCHEMA_ID = "buckyos.calendar@1";
const PLACE_SCHEMA_ID = "buckyos.place@1";
const PLACE_CATEGORIES = ["sight", "food", "lodging", "transport", "shop", "other"];
const SCHEDULE_WORKSPACE_NAME = "schedule";
const SCHEDULE_TODO_ID = "todo";
const SCHEDULE_CALENDAR_ID = "calendar";
const SCHEDULE_SURFACE_ID = "schedule-board";
const TODO_DONE = "done";
const TODO_SKIPPED = "skipped";
const TODO_TREE = { parent_field: "parent", order_field: "order" };
const AIWS_PROTOCOL_VERSION = "1.3";
const LABELS = {
  zh: {
    title: "标题",
    status: "状态",
    due: "截止",
    order: "顺序",
    done_at: "完成时间",
    ext: "扩展",
    todo: "待办",
    doing: "进行中",
    done: "已完成",
    skipped: "不适用",
    parent: "父任务",
    assignee: "负责人",
    all_day: "全天",
    start: "开始",
    end: "结束",
    start_date: "开始日期",
    end_date: "结束日期",
    confirmed: "已确认",
    tentative: "暂定",
    cancelled: "已取消",
    todo_table: "待办",
    calendar_table: "日程",
    workspace: "我的日程",
    board: "日程",
    place_title: "名称",
    address: "地址",
    lat: "纬度",
    lon: "经度",
    category: "类别",
    day: "第几天",
    date: "日期",
    note: "备注",
    url: "链接",
    sight: "景点",
    food: "餐饮",
    lodging: "住宿",
    transport: "交通",
    shop: "购物",
    other: "其他",
    footprint_table: "足迹",
    place_table: "地点"
  },
  en: {
    title: "Title",
    status: "Status",
    due: "Due",
    order: "Order",
    done_at: "Completed",
    ext: "Extension",
    todo: "To do",
    doing: "In progress",
    done: "Done",
    skipped: "Not applicable",
    parent: "Parent",
    assignee: "Assignee",
    all_day: "All day",
    start: "Start",
    end: "End",
    start_date: "Start date",
    end_date: "End date",
    confirmed: "Confirmed",
    tentative: "Tentative",
    cancelled: "Cancelled",
    todo_table: "To-do",
    calendar_table: "Calendar",
    workspace: "My schedule",
    board: "Schedule",
    place_title: "Name",
    address: "Address",
    lat: "Latitude",
    lon: "Longitude",
    category: "Category",
    day: "Day",
    date: "Date",
    note: "Note",
    url: "Link",
    sight: "Sight",
    food: "Food",
    lodging: "Lodging",
    transport: "Transport",
    shop: "Shopping",
    other: "Other",
    footprint_table: "Footprints",
    place_table: "Places"
  },
  "zh-TW": {
    title: "標題",
    status: "狀態",
    due: "截止",
    order: "順序",
    done_at: "完成時間",
    ext: "擴充",
    todo: "待辦",
    doing: "進行中",
    done: "已完成",
    skipped: "不適用",
    parent: "父任務",
    assignee: "負責人",
    all_day: "全天",
    start: "開始",
    end: "結束",
    start_date: "開始日期",
    end_date: "結束日期",
    confirmed: "已確認",
    tentative: "暫定",
    cancelled: "已取消",
    todo_table: "待辦事項",
    calendar_table: "行程",
    workspace: "我的行程",
    board: "行程",
    place_title: "名稱",
    address: "地址",
    lat: "緯度",
    lon: "經度",
    category: "類別",
    day: "第幾天",
    date: "日期",
    note: "備註",
    url: "連結",
    sight: "景點",
    food: "餐飲",
    lodging: "住宿",
    transport: "交通",
    shop: "購物",
    other: "其他",
    footprint_table: "足跡",
    place_table: "地點"
  },
  ja: {
    title: "タイトル",
    status: "ステータス",
    due: "期限",
    order: "順序",
    done_at: "完了日時",
    ext: "拡張",
    todo: "未着手",
    doing: "進行中",
    done: "完了",
    skipped: "対象外",
    parent: "親タスク",
    assignee: "担当者",
    all_day: "終日",
    start: "開始",
    end: "終了",
    start_date: "開始日",
    end_date: "終了日",
    confirmed: "確定",
    tentative: "仮",
    cancelled: "キャンセル",
    todo_table: "ToDo",
    calendar_table: "予定",
    workspace: "マイスケジュール",
    board: "スケジュール",
    place_title: "名前",
    address: "住所",
    lat: "緯度",
    lon: "経度",
    category: "カテゴリ",
    day: "日目",
    date: "日付",
    note: "メモ",
    url: "リンク",
    sight: "観光",
    food: "食事",
    lodging: "宿泊",
    transport: "交通",
    shop: "買い物",
    other: "その他",
    footprint_table: "足跡",
    place_table: "場所"
  },
  ko: {
    title: "제목",
    status: "상태",
    due: "마감",
    order: "순서",
    done_at: "완료 시각",
    ext: "확장",
    todo: "할 일",
    doing: "진행 중",
    done: "완료",
    skipped: "해당 없음",
    parent: "상위 작업",
    assignee: "담당자",
    all_day: "종일",
    start: "시작",
    end: "종료",
    start_date: "시작일",
    end_date: "종료일",
    confirmed: "확정",
    tentative: "미정",
    cancelled: "취소됨",
    todo_table: "할 일",
    calendar_table: "일정",
    workspace: "내 일정",
    board: "일정",
    place_title: "이름",
    address: "주소",
    lat: "위도",
    lon: "경도",
    category: "분류",
    day: "일차",
    date: "날짜",
    note: "메모",
    url: "링크",
    sight: "명소",
    food: "음식",
    lodging: "숙소",
    transport: "교통",
    shop: "쇼핑",
    other: "기타",
    footprint_table: "발자취",
    place_table: "장소"
  },
  fr: {
    title: "Titre",
    status: "Statut",
    due: "Échéance",
    order: "Ordre",
    done_at: "Terminé le",
    ext: "Extension",
    todo: "À faire",
    doing: "En cours",
    done: "Terminé",
    skipped: "Sans objet",
    parent: "Tâche parente",
    assignee: "Responsable",
    all_day: "Toute la journée",
    start: "Début",
    end: "Fin",
    start_date: "Date de début",
    end_date: "Date de fin",
    confirmed: "Confirmé",
    tentative: "Provisoire",
    cancelled: "Annulé",
    todo_table: "Tâches",
    calendar_table: "Calendrier",
    workspace: "Mon agenda",
    board: "Agenda",
    place_title: "Nom",
    address: "Adresse",
    lat: "Latitude",
    lon: "Longitude",
    category: "Catégorie",
    day: "Jour",
    date: "Date",
    note: "Note",
    url: "Lien",
    sight: "Visite",
    food: "Restauration",
    lodging: "Hébergement",
    transport: "Transport",
    shop: "Shopping",
    other: "Autre",
    footprint_table: "Visites",
    place_table: "Lieux"
  },
  de: {
    title: "Titel",
    status: "Status",
    due: "Fällig",
    order: "Reihenfolge",
    done_at: "Erledigt am",
    ext: "Erweiterung",
    todo: "Offen",
    doing: "In Arbeit",
    done: "Erledigt",
    skipped: "Entfällt",
    parent: "Übergeordnete Aufgabe",
    assignee: "Zuständig",
    all_day: "Ganztägig",
    start: "Beginn",
    end: "Ende",
    start_date: "Startdatum",
    end_date: "Enddatum",
    confirmed: "Bestätigt",
    tentative: "Vorläufig",
    cancelled: "Abgesagt",
    todo_table: "Aufgaben",
    calendar_table: "Kalender",
    workspace: "Mein Terminplan",
    board: "Terminplan",
    place_title: "Name",
    address: "Adresse",
    lat: "Breitengrad",
    lon: "Längengrad",
    category: "Kategorie",
    day: "Tag",
    date: "Datum",
    note: "Notiz",
    url: "Link",
    sight: "Sehenswürdigkeit",
    food: "Essen",
    lodging: "Unterkunft",
    transport: "Verkehr",
    shop: "Einkaufen",
    other: "Sonstiges",
    footprint_table: "Besuche",
    place_table: "Orte"
  },
  es: {
    title: "Título",
    status: "Estado",
    due: "Vencimiento",
    order: "Orden",
    done_at: "Completado el",
    ext: "Extensión",
    todo: "Pendiente",
    doing: "En curso",
    done: "Hecho",
    skipped: "No aplica",
    parent: "Tarea principal",
    assignee: "Responsable",
    all_day: "Todo el día",
    start: "Inicio",
    end: "Fin",
    start_date: "Fecha de inicio",
    end_date: "Fecha de fin",
    confirmed: "Confirmado",
    tentative: "Provisional",
    cancelled: "Cancelado",
    todo_table: "Tareas",
    calendar_table: "Calendario",
    workspace: "Mi agenda",
    board: "Agenda",
    place_title: "Nombre",
    address: "Dirección",
    lat: "Latitud",
    lon: "Longitud",
    category: "Categoría",
    day: "Día",
    date: "Fecha",
    note: "Nota",
    url: "Enlace",
    sight: "Lugar de interés",
    food: "Comida",
    lodging: "Alojamiento",
    transport: "Transporte",
    shop: "Compras",
    other: "Otro",
    footprint_table: "Visitas",
    place_table: "Lugares"
  },
  ar: {
    title: "العنوان",
    status: "الحالة",
    due: "تاريخ الاستحقاق",
    order: "الترتيب",
    done_at: "وقت الإكمال",
    ext: "بيانات إضافية",
    todo: "قيد الانتظار",
    doing: "قيد التنفيذ",
    done: "مكتملة",
    skipped: "لا ينطبق",
    parent: "المهمة الأصلية",
    assignee: "المسؤول",
    all_day: "طوال اليوم",
    start: "البداية",
    end: "النهاية",
    start_date: "تاريخ البدء",
    end_date: "تاريخ الانتهاء",
    confirmed: "مؤكد",
    tentative: "مبدئي",
    cancelled: "ملغى",
    todo_table: "المهام",
    calendar_table: "التقويم",
    workspace: "جدولي",
    board: "الجدول",
    place_title: "الاسم",
    address: "العنوان",
    lat: "خط العرض",
    lon: "خط الطول",
    category: "الفئة",
    day: "اليوم",
    date: "التاريخ",
    note: "ملاحظة",
    url: "الرابط",
    sight: "معلم سياحي",
    food: "طعام",
    lodging: "إقامة",
    transport: "مواصلات",
    shop: "تسوق",
    other: "أخرى",
    footprint_table: "الزيارات",
    place_table: "الأماكن"
  },
  ru: {
    title: "Название",
    status: "Статус",
    due: "Срок",
    order: "Порядок",
    done_at: "Выполнено",
    ext: "Расширение",
    todo: "К выполнению",
    doing: "В работе",
    done: "Готово",
    skipped: "Неприменимо",
    parent: "Родительская задача",
    assignee: "Исполнитель",
    all_day: "Весь день",
    start: "Начало",
    end: "Конец",
    start_date: "Дата начала",
    end_date: "Дата окончания",
    confirmed: "Подтверждено",
    tentative: "Предварительно",
    cancelled: "Отменено",
    todo_table: "Задачи",
    calendar_table: "Календарь",
    workspace: "Моё расписание",
    board: "Расписание",
    place_title: "Название",
    address: "Адрес",
    lat: "Широта",
    lon: "Долгота",
    category: "Категория",
    day: "День",
    date: "Дата",
    note: "Заметка",
    url: "Ссылка",
    sight: "Достопримечательность",
    food: "Еда",
    lodging: "Жильё",
    transport: "Транспорт",
    shop: "Покупки",
    other: "Другое",
    footprint_table: "Посещения",
    place_table: "Места"
  }
};
function scheduleLabel(locale, key) {
  var _a;
  return ((_a = LABELS[locale]) == null ? void 0 : _a[key]) ?? LABELS.en[key] ?? key;
}
function todoFields(locale = "zh") {
  const l = (k) => scheduleLabel(locale, k);
  return [
    { field_id: "title", name: l("title"), type: "text", required: true },
    { field_id: "status", name: l("status"), type: "select", required: true, default: "todo", options: ["todo", "doing", "done"].map((id) => ({ option_id: id, label: l(id) })) },
    { field_id: "due", name: l("due"), type: "date", nullable: true },
    { field_id: "order", name: l("order"), type: "text", nullable: true },
    { field_id: "done_at", name: l("done_at"), type: "datetime", nullable: true },
    { field_id: "ext", name: l("ext"), type: "json", nullable: true }
  ];
}
function todoParentField(tableId, locale = "zh") {
  return { field_id: "parent", name: scheduleLabel(locale, "parent"), type: "object_ref", ref_purpose: "record", ref_table: tableId, nullable: true };
}
function todoAssigneeField(locale = "zh") {
  return { field_id: "assignee", name: scheduleLabel(locale, "assignee"), type: "person", multiple: true, nullable: true };
}
function todoUpgradeOps(tableId, content, want, locale = "zh") {
  var _a, _b;
  const has = (id) => ((content == null ? void 0 : content.fields) ?? []).some((f) => f.field_id === id);
  const ops = [];
  if (want.subtasks) {
    if (!has("parent"))
      ops.push({ op: "table.add_field", source_id: tableId, field: todoParentField(tableId, locale) });
    if (!((_a = content == null ? void 0 : content.payload) == null ? void 0 : _a.tree)) {
      ops.push({ op: "entity.set_keys", entity_id: tableId, keys: [{ key: "tree", value: has("order") ? { ...TODO_TREE } : { parent_field: "parent" }, expect: { rev: ((_b = content == null ? void 0 : content.key_revs) == null ? void 0 : _b.tree) ?? 0 } }] });
    }
  }
  if (want.assignee && !has("assignee"))
    ops.push({ op: "table.add_field", source_id: tableId, field: todoAssigneeField(locale) });
  return ops;
}
function calendarFields(locale = "zh") {
  const l = (k) => scheduleLabel(locale, k);
  return [
    { field_id: "title", name: l("title"), type: "text", required: true },
    { field_id: "all_day", name: l("all_day"), type: "boolean", nullable: true },
    { field_id: "start", name: l("start"), type: "datetime", nullable: true },
    { field_id: "end", name: l("end"), type: "datetime", nullable: true },
    { field_id: "start_date", name: l("start_date"), type: "date", nullable: true },
    { field_id: "end_date", name: l("end_date"), type: "date", nullable: true },
    { field_id: "status", name: l("status"), type: "select", nullable: true, options: ["confirmed", "tentative", "cancelled"].map((id) => ({ option_id: id, label: l(id) })) },
    { field_id: "ext", name: l("ext"), type: "json", nullable: true }
  ];
}
function placeFields(locale = "zh") {
  const l = (k) => scheduleLabel(locale, k);
  return [
    { field_id: "title", name: l("place_title"), type: "text", required: true },
    { field_id: "address", name: l("address"), type: "text", nullable: true },
    { field_id: "lat", name: l("lat"), type: "number", nullable: true },
    { field_id: "lon", name: l("lon"), type: "number", nullable: true },
    { field_id: "category", name: l("category"), type: "select", nullable: true, options: PLACE_CATEGORIES.map((id) => ({ option_id: id, label: l(id) })) },
    { field_id: "day", name: l("day"), type: "number", nullable: true },
    { field_id: "date", name: l("date"), type: "date", nullable: true },
    { field_id: "order", name: l("order"), type: "text", nullable: true },
    { field_id: "note", name: l("note"), type: "text", nullable: true },
    { field_id: "url", name: l("url"), type: "text", nullable: true },
    { field_id: "ext", name: l("ext"), type: "json", nullable: true }
  ];
}
const STANDARD_TABLES = {
  todo: { schema: TODO_SCHEMA_ID, name: "todo_table", fields: todoFields },
  calendar: { schema: CALENDAR_SCHEMA_ID, name: "calendar_table", fields: calendarFields },
  place: { schema: PLACE_SCHEMA_ID, name: "place_table", fields: placeFields },
  footprint: { schema: FOOTPRINT_SCHEMA_ID, name: "footprint_table", fields: footprintFields }
};
function standardTableKind(schemaId) {
  return Object.keys(STANDARD_TABLES).find((k) => STANDARD_TABLES[k].schema === schemaId) ?? null;
}
function standardTableOp(kind, args) {
  const locale = args.locale ?? "zh";
  const table = STANDARD_TABLES[kind];
  const fields = table.fields(locale);
  const payload = { title_field_id: "title" };
  if (kind === "todo") {
    fields.splice(fields.findIndex((f) => f.field_id === "ext"), 0, todoParentField(args.entity_id, locale), todoAssigneeField(locale));
    payload.tree = { ...TODO_TREE };
  }
  payload.fields = fields;
  if (args.base_date !== void 0 && args.base_date !== null)
    payload.base_date = args.base_date;
  return {
    op: "entity.create",
    entity_id: args.entity_id,
    type_id: "buckyos.table-source",
    parent_id: args.parent_id,
    order_key: args.order_key,
    schema_id: table.schema,
    name: args.name ?? scheduleLabel(locale, table.name),
    payload
  };
}
const DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz";
const MAX_KEY_LEN = 64;
const APPEND_WIDTH = 8;
function isOrderKey(k) {
  return typeof k === "string" && k.length > 0 && k.length <= MAX_KEY_LEN && /^[0-9a-z]+$/.test(k) && !k.endsWith("0");
}
function midpoint(a, b) {
  if (b !== null) {
    let n = 0;
    while (n < b.length && (a[n] ?? "0") === b[n])
      n++;
    if (n > 0)
      return b.slice(0, n) + midpoint(a.length > n ? a.slice(n) : "", b.slice(n));
  }
  const da = a.length ? DIGITS.indexOf(a[0]) : 0;
  const db = b !== null ? DIGITS.indexOf(b[0]) : DIGITS.length;
  if (db - da > 1)
    return DIGITS[Math.floor((da + db + 1) / 2)];
  if (b !== null && b.length > 1)
    return b[0];
  return DIGITS[da] + midpoint(a.length > 1 ? a.slice(1) : "", null);
}
function after(a) {
  const out = a.padEnd(Math.max(a.length, APPEND_WIDTH), "0").split("");
  let i = out.length - 1;
  while (i >= 0 && out[i] === "z")
    i--;
  if (i >= 0) {
    out[i] = DIGITS[DIGITS.indexOf(out[i]) + 1];
    for (let j = i + 1; j < out.length; j++)
      out[j] = "0";
    if (out[out.length - 1] === "0")
      out[out.length - 1] = "1";
    return out.join("");
  }
  if (out.length >= MAX_KEY_LEN)
    throw new Error("order key space exhausted; rebalance");
  const longer = out.join("").padEnd(Math.min(out.length + APPEND_WIDTH, MAX_KEY_LEN), "0");
  return longer.slice(0, -1) + "1";
}
function orderKeyBetween(a, b) {
  const lo = a ?? null, hi = b ?? null;
  if (lo !== null && hi !== null && lo >= hi)
    throw new Error("orderKeyBetween requires a < b");
  const key = lo !== null && hi === null ? after(lo) : midpoint(lo ?? "", hi);
  if (!isOrderKey(key))
    throw new Error("order key space exhausted; rebalance");
  return key;
}
function orderKeysBetween(a, b, count) {
  const out = [];
  let lo = a;
  for (let i = 0; i < count; i++) {
    lo = orderKeyBetween(lo, b);
    out.push(lo);
  }
  return out;
}
let counter = 0;
function newRecordId(prefix = "r") {
  counter = (counter + 1) % 1296;
  const rand = Math.floor(Math.random() * 36 ** 6).toString(36).padStart(6, "0");
  return `${prefix}${Date.now().toString(36)}${counter.toString(36).padStart(2, "0")}${rand}`;
}
function recordRef(tableId, recordId) {
  return { entity_id: tableId, version: { mode: "live_head" }, selector: { kind: "table_record", record_id: recordId } };
}
function recordRefId(value, tableId) {
  var _a;
  if (typeof value === "string")
    return value || null;
  if (!value || typeof value !== "object")
    return null;
  const v = value;
  if (v.workspace_id !== void 0 || tableId !== void 0 && v.entity_id !== tableId)
    return null;
  return ((_a = v.selector) == null ? void 0 : _a.kind) === "table_record" && typeof v.selector.record_id === "string" ? v.selector.record_id : null;
}
function peopleOf(value) {
  if (typeof value === "string")
    return value ? [value] : [];
  return Array.isArray(value) ? value.filter((x) => typeof x === "string" && x !== "") : [];
}
function setValuesOps(sourceId, row, changes) {
  var _a;
  const set = [];
  const unset = [];
  for (const [field, value] of Object.entries(changes)) {
    const cell = { record_id: row.record_id, field_id: field, expect: { rev: ((_a = row.revs) == null ? void 0 : _a[field]) ?? 0 } };
    if (value === null || value === void 0) {
      if (row.values[field] !== void 0 && row.values[field] !== null)
        unset.push(cell);
    } else {
      set.push({ ...cell, value });
    }
  }
  const out = [];
  if (set.length)
    out.push({ op: "table.set_values", source_id: sourceId, values: set });
  if (unset.length)
    out.push({ op: "table.unset_values", source_id: sourceId, values: unset });
  return out;
}
function insertRecordOp(sourceId, records) {
  return {
    op: "table.insert_records",
    source_id: sourceId,
    records: records.map((r) => ({ record_id: r.record_id, values: Object.fromEntries(Object.entries(r.values).filter(([, v]) => v !== void 0 && v !== null)) }))
  };
}
function deleteRecordsOp(sourceId, rows) {
  return { op: "table.delete_records", source_id: sourceId, records: rows.map((r) => ({ record_id: r.record_id, expect: { rev: r.rev ?? 0 } })) };
}
function canonicalOriginal(x) {
  if (isDate(x))
    return x;
  const t = Date.parse(x);
  return Number.isFinite(t) ? new Date(t).toISOString() : x;
}
const originals = (v) => Array.isArray(v) ? v.filter((x) => typeof x === "string").map(canonicalOriginal) : [];
const extOf = (row) => {
  const e = row == null ? void 0 : row.values.ext;
  return e && typeof e === "object" && !Array.isArray(e) ? { ...e } : {};
};
const isClosedStatus = (status) => status === TODO_DONE || status === TODO_SKIPPED;
function todoItem(row) {
  const v = row.values;
  const status = typeof v.status === "string" ? v.status : "todo";
  const ext = extOf(row);
  const assignee = peopleOf(v.assignee);
  return {
    record_id: row.record_id,
    created_seq: row.created_seq,
    rev: row.rev,
    revs: row.revs,
    values: row.values,
    body_ref: row.body_ref,
    title: typeof v.title === "string" ? v.title : "",
    status,
    due: typeof v.due === "string" ? v.due : null,
    order: isOrderKey(v.order) ? v.order : null,
    done: status === TODO_DONE,
    closed: isClosedStatus(status),
    done_at: typeof v.done_at === "string" ? v.done_at : null,
    parent: recordRefId(v.parent),
    assignee: assignee.length ? assignee : peopleOf(ext.assignee),
    ext
  };
}
function todoDueDate(item, reader) {
  return item.due === null ? null : resolveRelDate(item.due, reader);
}
function todoOverdue(item, today, reader) {
  if (item.closed)
    return false;
  const due = todoDueDate(item, reader);
  return due !== null && due < today;
}
const STATUS_ICONS = ["circle", "half", "check", "dash", "star", "flag", "clock", "pause", "question", "bed", "plane", "ticket", "utensils"];
const OPTION_COLORS = ["accent", "green", "amber", "red", "blue", "purple", "gray"];
const DEFAULT_LOOKS = {
  todo: { icon: "circle", color: null, title: "plain" },
  doing: { icon: "half", color: "accent", title: "plain" },
  done: { icon: "check", color: null, title: "strike" },
  skipped: { icon: "dash", color: null, title: "dim" }
};
function statusLook(status, option, style) {
  const base = DEFAULT_LOOKS[status] ?? DEFAULT_LOOKS.todo;
  const icon = option == null ? void 0 : option.icon;
  const entity = icon && typeof icon === "object" ? icon.entity_id : void 0;
  const title = style && typeof style === "object" ? style[status] : void 0;
  return {
    icon: typeof icon === "string" && icon ? icon : typeof entity === "string" ? { entity_id: entity } : base.icon,
    color: typeof (option == null ? void 0 : option.color) === "string" && option.color ? option.color : base.color,
    title: title === "plain" || title === "dim" || title === "strike" ? title : base.title
  };
}
function sortTodos(items) {
  return [...items].sort((a, b) => a.order === b.order ? a.record_id.localeCompare(b.record_id) : a.order === null ? 1 : b.order === null ? -1 : a.order < b.order ? -1 : 1);
}
function todoAddOps(sourceId, input, place = {}) {
  var _a;
  const record_id = input.record_id ?? newRecordId("t");
  let order = input.order ?? null;
  if (!order) {
    if (place.after !== void 0 || place.before !== void 0)
      order = orderKeyBetween(place.after ?? null, place.before ?? null);
    else {
      const last = (place.items ?? []).map((i) => i.order).filter(isOrderKey).sort().pop() ?? null;
      order = orderKeyBetween(last, null);
    }
  }
  const status = input.status;
  const values = {
    title: input.title,
    status,
    order,
    due: input.due ?? void 0,
    ext: input.ext && Object.keys(input.ext).length ? input.ext : void 0,
    done_at: status === TODO_DONE ? input.done_at ?? (/* @__PURE__ */ new Date()).toISOString() : void 0,
    parent: input.parent ? recordRef(sourceId, input.parent) : void 0,
    assignee: ((_a = input.assignee) == null ? void 0 : _a.length) ? input.assignee : void 0
  };
  return { record_id, order, ops: [insertRecordOp(sourceId, [{ record_id, values }])] };
}
function todoCompleteOps(sourceId, row, done, opts = {}) {
  if (done)
    return setValuesOps(sourceId, row, { status: TODO_DONE, done_at: opts.now ?? (/* @__PURE__ */ new Date()).toISOString() });
  return setValuesOps(sourceId, row, { status: opts.reopenStatus ?? "todo", done_at: null });
}
function todoSkipOps(sourceId, row) {
  return setValuesOps(sourceId, row, { status: TODO_SKIPPED, done_at: null });
}
function todoMoveOps(sourceId, row, to, opts = {}) {
  const changes = {};
  const was = typeof row.values.status === "string" ? row.values.status : void 0;
  if (to.status !== void 0 && to.status !== was) {
    changes.status = to.status;
    if (to.status === TODO_DONE)
      changes.done_at = opts.now ?? (/* @__PURE__ */ new Date()).toISOString();
    else if (was === TODO_DONE)
      changes.done_at = null;
  }
  if (to.order !== void 0 && to.order !== row.values.order)
    changes.order = to.order;
  return Object.keys(changes).length ? setValuesOps(sourceId, row, changes) : [];
}
function todoUpdateOps(sourceId, row, changes) {
  var _a;
  const out = {};
  for (const k of ["title", "status", "due", "order", "done_at"])
    if (changes[k] !== void 0)
      out[k] = changes[k];
  if (changes.parent !== void 0)
    out.parent = changes.parent ? recordRef(sourceId, changes.parent) : null;
  if (changes.assignee !== void 0)
    out.assignee = ((_a = changes.assignee) == null ? void 0 : _a.length) ? changes.assignee : null;
  if (changes.ext !== void 0)
    out.ext = changes.ext && Object.keys(changes.ext).length ? changes.ext : null;
  if (changes.ext_merge) {
    const ext = extOf(row);
    for (const [k, v] of Object.entries(changes.ext_merge))
      if (v === null)
        delete ext[k];
      else
        ext[k] = v;
    out.ext = Object.keys(ext).length ? ext : null;
  }
  if (out.status !== void 0 && out.status !== row.values.status && out.done_at === void 0) {
    if (out.status === TODO_DONE)
      out.done_at = (/* @__PURE__ */ new Date()).toISOString();
    else if (row.values.status === TODO_DONE)
      out.done_at = null;
  }
  return setValuesOps(sourceId, row, out);
}
function orderAt(items, index) {
  const keys = items.map((i) => i.order);
  const before = index > 0 ? keys[index - 1] : null;
  const afterKey = index < keys.length ? keys[index] : null;
  if (before !== null && !isOrderKey(before))
    return orderKeyBetween(null, null);
  if (afterKey !== null && isOrderKey(afterKey) && (before === null || before < afterKey))
    return orderKeyBetween(before, afterKey);
  return orderKeyBetween(before, null);
}
const DEFAULT_EVENT_MS = 36e5;
const NO_BASE = { base: null, viewerTz: "UTC" };
const instantOf = (value, reader) => {
  if (typeof value !== "string")
    return null;
  const ms = isRelative(value) ? resolveRelTimeMs(value, reader) : Date.parse(value);
  return ms !== null && Number.isFinite(ms) ? ms : null;
};
const rel = (value) => isRelative(value) ? value : void 0;
function rowTimes(row, reader = NO_BASE) {
  const v = row.values;
  if (v.all_day === true) {
    const startDate = typeof v.start_date === "string" ? resolveRelDate(v.start_date, reader) : null;
    if (startDate === null)
      return null;
    const end2 = typeof v.end_date === "string" ? resolveRelDate(v.end_date, reader) : null;
    return { allDay: true, startDate, endDate: end2 !== null && end2 >= startDate ? end2 : startDate, relStart: rel(v.start_date), relEnd: rel(v.end_date) };
  }
  const startMs = instantOf(v.start, reader);
  if (startMs === null)
    return null;
  const end = instantOf(v.end, reader);
  return { allDay: false, startMs, endMs: end !== null && end >= startMs ? end : startMs + DEFAULT_EVENT_MS, relStart: rel(v.start), relEnd: rel(v.end) };
}
function eventIsRelative(row) {
  return row.values.all_day === true ? isRelative(row.values.start_date) : isRelative(row.values.start);
}
function addDays(date, n) {
  return dateOf(dayOf(date) + n);
}
const daysBetween = (a, b) => dayOf(b) - dayOf(a);
function occurrenceOf(row, times, extra) {
  const ext = extOf(row);
  const occ = {
    id: row.record_id,
    row,
    title: typeof row.values.title === "string" ? row.values.title : "",
    allDay: times.allDay,
    startMs: times.startMs,
    endMs: times.endMs,
    startDate: times.startDate,
    endDate: times.endDate,
    status: typeof row.values.status === "string" ? row.values.status : null,
    ext,
    recurring: false,
    override: false,
    agentWritten: false,
    ...extra
  };
  if (times.relStart !== void 0)
    occ.relStart = times.relStart;
  if (times.relEnd !== void 0)
    occ.relEnd = times.relEnd;
  return occ;
}
function overlaps(o, window, viewerTz) {
  if (!o.allDay)
    return o.startMs < window.toMs && Math.max(o.endMs, o.startMs + 1) > window.fromMs;
  const from = localDate(window.fromMs, viewerTz), to = localDate(window.toMs - 1, viewerTz);
  return o.startDate <= to && o.endDate >= from;
}
function localDate(ms, tz) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
  return f.format(new Date(ms));
}
function viewerTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}
function calendarOccurrences(rows, window, opts = {}) {
  const viewerTz = opts.viewerTz ?? viewerTimeZone();
  const reader = { base: opts.base ?? null, viewerTz };
  const out = [];
  const overrides = /* @__PURE__ */ new Map();
  for (const row of rows) {
    const rid = extOf(row).recurrence_id;
    if (rid && typeof rid === "object" && !Array.isArray(rid) && typeof rid.master === "string" && typeof rid.original === "string")
      overrides.set(`${rid.master}@${canonicalOriginal(rid.original)}`, row);
  }
  const byId = new Map(rows.map((r) => [r.record_id, r]));
  for (const row of rows) {
    const times = rowTimes(row, reader);
    if (!times)
      continue;
    const ext = extOf(row);
    const rid = ext.recurrence_id;
    if (rid && typeof rid === "object") {
      const master = typeof rid.master === "string" ? byId.get(rid.master) : void 0;
      const original = typeof rid.original === "string" ? canonicalOriginal(rid.original) : void 0;
      const occ2 = occurrenceOf(row, times, { id: master && original ? occurrenceId(master.record_id, original) : row.record_id, master, original, recurring: Boolean(master), override: true });
      if (overlaps(occ2, window, viewerTz))
        out.push(occ2);
      continue;
    }
    const duration = times.allDay ? daysBetween(times.startDate, times.endDate) : times.endMs - times.startMs;
    const shift = (o) => {
      const key = `${row.record_id}@${o.original}`;
      if (overrides.has(key))
        return null;
      if (times.allDay)
        return occurrenceOf(row, { allDay: true, startDate: o.date, endDate: addDays(o.date, duration) }, { id: key, master: row, original: o.original, recurring: true });
      return occurrenceOf(row, { allDay: false, startMs: o.startMs, endMs: o.startMs + duration }, { id: key, master: row, original: o.original, recurring: true });
    };
    let rule = null;
    if (typeof ext.rrule === "string") {
      try {
        rule = parseRRule(ext.rrule);
      } catch {
        rule = null;
      }
    }
    if (rule) {
      const start = seriesStartOf(row.values, typeof ext.tz === "string" ? ext.tz : void 0, viewerTz);
      if (!start)
        continue;
      const exdate = originals(ext.exdate);
      const occs = expandSeries(rule, start, window, { exdate, viewerTz, durationMs: times.allDay ? void 0 : duration, durationDays: times.allDay ? duration : void 0, limit: opts.limit, onTruncated: opts.onTruncated });
      for (const o of occs) {
        const s = shift(o);
        if (s)
          out.push(s);
      }
      continue;
    }
    if (Array.isArray(ext.occurrences) && ext.occurrences.length > 0) {
      const exdate = new Set(originals(ext.exdate));
      for (const raw of ext.occurrences) {
        if (typeof raw !== "string")
          continue;
        const x = canonicalOriginal(raw);
        if (exdate.has(x))
          continue;
        const o = times.allDay ? { original: x, date: x } : { original: x, startMs: Date.parse(x) };
        if (!times.allDay && !Number.isFinite(o.startMs))
          continue;
        if (times.allDay && !isDate(x))
          continue;
        const s = shift(o);
        if (s && overlaps(s, window, viewerTz))
          out.push({ ...s, agentWritten: true });
      }
      continue;
    }
    const occ = occurrenceOf(row, times, {});
    if (overlaps(occ, window, viewerTz))
      out.push(occ);
  }
  return out.sort((a, b) => sortKey(a) - sortKey(b) || a.id.localeCompare(b.id));
}
const sortKey = (o) => o.allDay ? relDayOf(o.startDate) * 864e5 : o.startMs;
function pendingEvents(rows, base) {
  if (base == null ? void 0 : base.date)
    return [];
  const out = [];
  for (const row of rows) {
    if (!eventIsRelative(row))
      continue;
    const allDay = row.values.all_day === true;
    const start = allDay ? row.values.start_date : row.values.start;
    const end = allDay ? row.values.end_date : row.values.end;
    out.push({ row, title: typeof row.values.title === "string" ? row.values.title : "", allDay, relStart: start, relEnd: isRelative(end) ? end : void 0, status: typeof row.values.status === "string" ? row.values.status : null });
  }
  const day = (e) => e.allDay ? parseRelDate(e.relStart).n : parseRelTime(e.relStart).n;
  const clock2 = (e) => e.allDay ? -1 : parseRelTime(e.relStart).minute;
  return out.sort((a, b) => day(a) - day(b) || clock2(a) - clock2(b) || a.row.record_id.localeCompare(b.row.record_id));
}
function eventMoveTimes(row, startMinutes, endMinutes = startMinutes) {
  const v = row.values;
  if (v.all_day === true) {
    if (typeof v.start_date !== "string")
      return null;
    const move = (value, minutes) => {
      const days = Math.round(minutes / 1440);
      if (isRelative(value))
        return shiftRelative(value, days);
      return isDate(value) ? addDays(value, days) : null;
    };
    const startDate = move(v.start_date, startMinutes);
    const endDate = move(typeof v.end_date === "string" ? v.end_date : v.start_date, endMinutes);
    return startDate !== null && endDate !== null ? { allDay: true, startDate, endDate } : null;
  }
  if (typeof v.start !== "string")
    return null;
  if (isRelative(v.start)) {
    const start = shiftRelative(v.start, 0, startMinutes);
    const end = isRelative(v.end) ? shiftRelative(v.end, 0, endMinutes) : shiftRelative(v.start, 0, endMinutes + DEFAULT_EVENT_MS / 6e4);
    return start !== null && end !== null ? { allDay: false, start, end } : null;
  }
  const startMs = Date.parse(v.start);
  if (!Number.isFinite(startMs))
    return null;
  const endMs = typeof v.end === "string" && Number.isFinite(Date.parse(v.end)) ? Date.parse(v.end) : startMs + DEFAULT_EVENT_MS;
  return { allDay: false, start: new Date(startMs + startMinutes * 6e4).toISOString(), end: new Date(endMs + endMinutes * 6e4).toISOString() };
}
function eventAddOps(sourceId, input) {
  const record_id = input.record_id ?? newRecordId("e");
  const values = { title: input.title, status: input.status ?? void 0, ext: input.ext && Object.keys(input.ext).length ? input.ext : void 0 };
  if (input.all_day) {
    values.all_day = true;
    values.start_date = input.start_date ?? void 0;
    values.end_date = input.end_date && input.end_date !== input.start_date ? input.end_date : void 0;
  } else {
    values.start = input.start ?? void 0;
    values.end = input.end ?? void 0;
  }
  return { record_id, ops: [insertRecordOp(sourceId, [{ record_id, values }])] };
}
function timesChanges(times) {
  return times.allDay ? { all_day: true, start_date: times.startDate, end_date: times.endDate !== times.startDate ? times.endDate : null, start: null, end: null } : { all_day: null, start: times.start, end: times.end, start_date: null, end_date: null };
}
function overridesOf(rows, masterId) {
  return rows.filter((r) => {
    const rid = extOf(r).recurrence_id;
    return rid && typeof rid === "object" && rid.master === masterId;
  });
}
const isoShift = (iso, deltaMs) => new Date(Date.parse(iso) + deltaMs).toISOString();
function shiftOriginal(original, allDay, deltaMs, deltaDays) {
  return allDay ? addDays(original, deltaDays) : isoShift(original, deltaMs);
}
function shiftRule(rule, deltaDays) {
  if (!deltaDays)
    return rule;
  const next = { ...rule };
  if (rule.byDay && rule.byDay.every((d) => d.ordinal === void 0) && (rule.freq === "WEEKLY" || rule.freq === "DAILY")) {
    next.byDay = rule.byDay.map((d) => ({ weekday: ((d.weekday + deltaDays) % 7 + 7) % 7 }));
  } else if (rule.byDay && rule.freq === "MONTHLY" && rule.byDay.length === 1 && rule.bySetPos === void 0 && Math.abs(deltaDays) < 7) {
    next.byDay = [{ ...rule.byDay[0], weekday: ((rule.byDay[0].weekday + deltaDays) % 7 + 7) % 7 }];
  } else if (rule.byMonthDay && rule.byMonthDay.length === 1 && rule.byMonthDay[0] > 0) {
    const d = rule.byMonthDay[0] + deltaDays;
    if (d >= 1 && d <= 28)
      next.byMonthDay = [d];
  }
  return next;
}
function eventEditOps(sourceId, occ, change, scope, ctx) {
  const newId = ctx.newRecordId ?? (() => newRecordId("e"));
  const fieldChanges = (row) => {
    const out = { ...change.values };
    if (change.ext_merge) {
      const ext = extOf(row);
      for (const [k, v] of Object.entries(change.ext_merge))
        if (v === null)
          delete ext[k];
        else
          ext[k] = v;
      out.ext = Object.keys(ext).length ? ext : null;
    }
    return out;
  };
  const master = occ.master;
  if (!master || occ.row !== master && scope === "one") {
    const row = occ.row;
    const changes = { ...fieldChanges(row), ...change.times ? timesChanges(change.times) : {} };
    if (change.rrule !== void 0 && !master) {
      const ext = changes.ext ?? extOf(row);
      const next = { ...ext ?? {} };
      if (change.rrule === null)
        delete next.rrule;
      else
        next.rrule = formatRRule(parseRRule(change.rrule));
      if (change.rrule === null)
        delete next.exdate;
      changes.ext = Object.keys(next).length ? next : null;
    }
    return { ops: setValuesOps(sourceId, row, changes), record_id: row.record_id };
  }
  const original = occ.original;
  const masterTimes = rowTimes(master);
  const masterExt = extOf(master);
  if (scope === "one") {
    const id2 = newId();
    const ext = { ...masterExt, recurrence_id: { master: master.record_id, original } };
    delete ext.rrule;
    delete ext.exdate;
    delete ext.occurrences;
    delete ext.rule_text;
    delete ext.covered_until;
    delete ext.maintenance;
    const base = { title: master.values.title, status: master.values.status, ext };
    const times2 = change.times ?? (occ.allDay ? { allDay: true, startDate: occ.startDate, endDate: addDays(occ.startDate, daysBetween(masterTimes.startDate, masterTimes.endDate)) } : { allDay: false, start: new Date(occ.startMs).toISOString(), end: new Date(occ.startMs + (masterTimes.endMs - masterTimes.startMs)).toISOString() });
    const values2 = { ...base, ...fieldChanges({ record_id: id2, values: { ext } }), ...timesChanges(times2) };
    if (!values2.ext)
      values2.ext = ext;
    return { ops: [insertRecordOp(sourceId, [{ record_id: id2, values: values2 }])], record_id: id2 };
  }
  let deltaMs = 0, deltaDays = 0;
  let durationMs = masterTimes.allDay ? 0 : masterTimes.endMs - masterTimes.startMs;
  let durationDays = masterTimes.allDay ? daysBetween(masterTimes.startDate, masterTimes.endDate) : 0;
  if (change.times) {
    if (change.times.allDay !== masterTimes.allDay)
      throw new Error("changing a series between all-day and timed: edit the series itself (scope all) with new times");
    if (change.times.allDay) {
      deltaDays = daysBetween(original, change.times.startDate);
      durationDays = daysBetween(change.times.startDate, change.times.endDate);
    } else {
      deltaMs = Date.parse(change.times.start) - Date.parse(original);
      deltaDays = Math.round(deltaMs / 864e5);
      durationMs = Date.parse(change.times.end) - Date.parse(change.times.start);
    }
  }
  const rule = typeof masterExt.rrule === "string" ? parseRRule(masterExt.rrule) : null;
  const overrides = overridesOf(ctx.rows, master.record_id);
  const exdate = originals(masterExt.exdate);
  const isFirst = masterTimes.allDay ? original === masterTimes.startDate : original === new Date(masterTimes.startMs).toISOString();
  const seriesTimes = (startMs, startDate) => masterTimes.allDay ? { allDay: true, startDate: addDays(startDate, deltaDays), endDate: addDays(addDays(startDate, deltaDays), durationDays) } : { allDay: false, start: new Date(startMs + deltaMs).toISOString(), end: new Date(startMs + deltaMs + durationMs).toISOString() };
  const nextRule = (r) => {
    if (change.rrule !== void 0)
      return change.rrule === null ? null : formatRRule(parseRRule(change.rrule));
    return r ? formatRRule(shiftRule(r, deltaDays)) : null;
  };
  const ops = [];
  if (scope === "all" || isFirst) {
    const times2 = seriesTimes(masterTimes.startMs, masterTimes.startDate);
    const ext = { ...masterExt };
    const r = nextRule(rule);
    if (r)
      ext.rrule = r;
    else {
      delete ext.rrule;
      delete ext.exdate;
    }
    if (r && exdate.length)
      ext.exdate = exdate.map((x) => shiftOriginal(x, masterTimes.allDay, deltaMs, deltaDays));
    const fc2 = fieldChanges({ record_id: master.record_id, values: { ext } });
    const extOut = fc2.ext !== void 0 ? fc2.ext : ext;
    ops.push(...setValuesOps(sourceId, master, { ...fc2, ...timesChanges(times2), ext: extOut && Object.keys(extOut).length ? extOut : null }));
    for (const o of overrides) {
      const oext = extOf(o);
      const rid = oext.recurrence_id;
      if (!r) {
        ops.push(deleteRecordsOp(sourceId, [o]));
        continue;
      }
      if (deltaMs || deltaDays)
        ops.push(...setValuesOps(sourceId, o, { ext: { ...oext, recurrence_id: { ...rid, original: shiftOriginal(String(rid.original), masterTimes.allDay, deltaMs, deltaDays) } } }));
    }
    return { ops, record_id: master.record_id };
  }
  if (!rule)
    throw new Error("not a repeating event");
  const id = newId();
  const before = (x) => masterTimes.allDay ? x < original : Date.parse(x) < Date.parse(original);
  let headRule = { ...rule };
  let tailRule = { ...rule };
  if (rule.count !== void 0) {
    const start = seriesStartOf(master.values, typeof masterExt.tz === "string" ? masterExt.tz : void 0);
    const fromMs = masterTimes.allDay ? Date.parse(`${masterTimes.startDate}T00:00:00Z`) - 864e5 * 2 : masterTimes.startMs;
    const toMs = masterTimes.allDay ? Date.parse(`${original}T00:00:00Z`) : Date.parse(original);
    const done = expandSeries(rule, start, { fromMs, toMs }, { viewerTz: "UTC" }).filter((o) => before(o.original)).length;
    headRule = { ...rule, count: Math.max(1, done) };
    tailRule = { ...rule, count: Math.max(1, rule.count - done) };
  } else {
    headRule = { ...rule, until: masterTimes.allDay ? addDays(original, -1) : new Date(Date.parse(original) - 1e3).toISOString().replace(/\.\d{3}Z$/, ".000Z") };
  }
  const headExt = { ...masterExt, rrule: formatRRule(headRule) };
  const headEx = exdate.filter(before);
  if (headEx.length)
    headExt.exdate = headEx;
  else
    delete headExt.exdate;
  ops.push(...setValuesOps(sourceId, master, { ext: headExt }));
  const tailExt = { ...masterExt };
  const tr = nextRule(tailRule);
  if (tr)
    tailExt.rrule = tr;
  else
    delete tailExt.rrule;
  const tailEx = exdate.filter((x) => !before(x)).map((x) => shiftOriginal(x, masterTimes.allDay, deltaMs, deltaDays));
  if (tailEx.length && tr)
    tailExt.exdate = tailEx;
  else
    delete tailExt.exdate;
  const times = seriesTimes(masterTimes.allDay ? void 0 : Date.parse(original), masterTimes.allDay ? original : void 0);
  const fc = fieldChanges({ record_id: id, values: { ext: tailExt } });
  const values = { title: master.values.title, status: master.values.status, ...fc, ...timesChanges(times) };
  values.ext = (fc.ext !== void 0 ? fc.ext : tailExt) ?? void 0;
  ops.push(insertRecordOp(sourceId, [{ record_id: id, values }]));
  for (const o of overrides) {
    const oext = extOf(o);
    const rid = oext.recurrence_id;
    if (before(String(rid.original)))
      continue;
    if (!tr) {
      ops.push(deleteRecordsOp(sourceId, [o]));
      continue;
    }
    ops.push(...setValuesOps(sourceId, o, { ext: { ...oext, recurrence_id: { master: id, original: shiftOriginal(String(rid.original), masterTimes.allDay, deltaMs, deltaDays) } } }));
  }
  return { ops, record_id: id };
}
function eventDeleteOps(sourceId, occ, scope, ctx) {
  const master = occ.master;
  if (!master)
    return [deleteRecordsOp(sourceId, [occ.row])];
  const original = occ.original;
  const masterExt = extOf(master);
  const masterTimes = rowTimes(master);
  const overrides = overridesOf(ctx.rows, master.record_id);
  const isFirst = masterTimes.allDay ? original === masterTimes.startDate : original === new Date(masterTimes.startMs).toISOString();
  if (scope === "all" || scope === "following" && isFirst)
    return [deleteRecordsOp(sourceId, [master, ...overrides])];
  const ops = [];
  if (scope === "one") {
    const exdate = originals(masterExt.exdate);
    if (!exdate.includes(original))
      ops.push(...setValuesOps(sourceId, master, { ext: { ...masterExt, exdate: [...exdate, original].sort() } }));
    const own = overrides.filter((o) => canonicalOriginal(String(extOf(o).recurrence_id.original)) === original);
    if (own.length)
      ops.push(deleteRecordsOp(sourceId, own));
    return ops;
  }
  const rule = typeof masterExt.rrule === "string" ? parseRRule(masterExt.rrule) : null;
  if (!rule)
    return [deleteRecordsOp(sourceId, [occ.row])];
  const before = (x) => masterTimes.allDay ? x < original : Date.parse(x) < Date.parse(original);
  const head = { ...rule, count: void 0, until: masterTimes.allDay ? addDays(original, -1) : new Date(Date.parse(original) - 1e3).toISOString() };
  const ext = { ...masterExt, rrule: formatRRule(head) };
  if (Array.isArray(masterExt.exdate)) {
    const keep = originals(masterExt.exdate).filter(before);
    if (keep.length)
      ext.exdate = keep;
    else
      delete ext.exdate;
  }
  ops.push(...setValuesOps(sourceId, master, { ext }));
  const gone = overrides.filter((o) => !before(String(extOf(o).recurrence_id.original)));
  if (gone.length)
    ops.push(deleteRecordsOp(sourceId, gone));
  return ops;
}
const eventSkipOps = (sourceId, occ, ctx) => eventDeleteOps(sourceId, occ, "one", ctx);
function eventPostponeOps(sourceId, occ, minutes, ctx) {
  const moved = !occ.master && eventIsRelative(occ.row) ? eventMoveTimes(occ.row, occ.allDay ? Math.max(1, Math.round(minutes / 1440)) * 1440 : minutes) : null;
  const times = moved ?? (occ.allDay ? { allDay: true, startDate: addDays(occ.startDate, Math.max(1, Math.round(minutes / 1440))), endDate: addDays(occ.endDate, Math.max(1, Math.round(minutes / 1440))) } : { allDay: false, start: new Date(occ.startMs + minutes * 6e4).toISOString(), end: new Date(occ.endMs + minutes * 6e4).toISOString() });
  return eventEditOps(sourceId, occ, { times }, "one", ctx);
}
const ROWS_PAGE = 1e3;
class ScheduleClient {
  constructor(aiws, opts = {}) {
    this.aiws = aiws;
    this.opts = opts;
    this.handle = null;
    this.locale = opts.locale ?? "zh";
  }
  /** The schedule Workspace with its two tables (created when missing; concurrent first uses converge). */
  async ensure() {
    if (this.handle)
      return this.handle;
    const ws = await this.aiws.call("ws.ensure", { name: SCHEDULE_WORKSPACE_NAME, title: scheduleLabel(this.locale, "workspace") });
    return this.open(ws, true);
  }
  async open(ws, initialize = false) {
    var _a, _b, _c;
    const handle = { workspace_id: ws.workspace_id, epoch: ws.epoch, created: ws.created ?? false, todo: SCHEDULE_TODO_ID, calendar: SCHEDULE_CALENDAR_ID };
    if (!initialize) {
      this.handle = handle;
      return handle;
    }
    const have = /* @__PURE__ */ new Set();
    for (const id of [SCHEDULE_TODO_ID, SCHEDULE_CALENDAR_ID, SCHEDULE_SURFACE_ID]) {
      try {
        const read = await this.aiws.call("doc.read", { workspace_id: ws.workspace_id, entity_id: id, as: "meta" });
        const schema = id === SCHEDULE_TODO_ID ? TODO_SCHEMA_ID : id === SCHEDULE_CALENDAR_ID ? CALENDAR_SCHEMA_ID : void 0;
        if (schema && read.schema_id !== schema)
          throw new AiwsFailure({ code: "RESOURCE_TYPE_MISMATCH", detail: id + " is not the expected schedule table", retryable: false });
        if (!read.deleted)
          have.add(id);
      } catch (error) {
        const code = error == null ? void 0 : error.code;
        if (code !== "NOT_FOUND" && code !== "TARGET_DELETED")
          throw error;
      }
    }
    const ops = [];
    if (!have.has(SCHEDULE_TODO_ID))
      ops.push(standardTableOp("todo", { entity_id: SCHEDULE_TODO_ID, parent_id: "data", order_key: "u", locale: this.locale }));
    if (!have.has(SCHEDULE_CALENDAR_ID))
      ops.push(standardTableOp("calendar", { entity_id: SCHEDULE_CALENDAR_ID, parent_id: "data", order_key: "v", locale: this.locale }));
    if (!have.has(SCHEDULE_SURFACE_ID))
      ops.push(...scheduleBoardOps(this.locale));
    if (ops.length) {
      const initKey = `init-${this.opts.idempotencyKey ?? newRecordId("k")}`;
      const result = await this.commitTo(handle, ops, "create the schedule", "system", initKey);
      const idConflict = (result.sub_code ?? ((_b = (_a = result.errors) == null ? void 0 : _a[0]) == null ? void 0 : _b.sub_code) ?? ((_c = result.error) == null ? void 0 : _c.sub_code)) === "ID_CONFLICT";
      if (result.status !== "accepted") {
        if (!(result.status === "rejected" && idConflict))
          throw failureOf(result);
        for (const id of [SCHEDULE_TODO_ID, SCHEDULE_CALENDAR_ID, SCHEDULE_SURFACE_ID]) {
          const meta = await this.aiws.call("doc.read", { workspace_id: ws.workspace_id, entity_id: id, as: "meta" });
          if (id !== SCHEDULE_SURFACE_ID && meta.schema_id !== (id === SCHEDULE_TODO_ID ? TODO_SCHEMA_ID : CALENDAR_SCHEMA_ID))
            throw failureOf(result);
        }
      }
    }
    this.handle = handle;
    return handle;
  }
  async commitTo(handle, operations, message, origin = "agent", key = this.opts.idempotencyKey ?? `sched-${newRecordId("k")}`) {
    var _a;
    const request = (epoch) => ({ protocol_version: AIWS_PROTOCOL_VERSION, workspace_id: handle.workspace_id, epoch, idempotency_key: key, origin, message, operations });
    let result = await this.aiws.call("doc.commit", request(handle.epoch));
    if (result.status === "rejected" && (result.code ?? ((_a = result.error) == null ? void 0 : _a.code)) === "EPOCH_MISMATCH") {
      if (this.opts.idempotencyKey)
        throw new AiwsFailure({ code: "WRITE_OUTCOME_UNKNOWN", retryable: false, detail: "original workspace epoch changed", data: { workspace_id: handle.workspace_id, idempotency_key: key } });
      const info = await this.aiws.call("ws.get_info", { workspace_id: handle.workspace_id });
      handle.epoch = info.epoch;
      result = await this.aiws.call("doc.commit", request(handle.epoch));
    }
    return result;
  }
  /** Commit operations into the schedule; a refusal or conflict throws with the service's reason. */
  async commit(operations, message) {
    const handle = await this.ensure();
    const result = await this.commitTo(handle, operations, message);
    if (result.status !== "accepted")
      throw failureOf(result);
    return result;
  }
  /** Every live record of a table, as `doc.read` answers one (the SQL `_record` column), by record id. */
  async rows(sourceId) {
    const handle = await this.ensure();
    const rows = [];
    for (let i = 0; ; i++) {
      const page = await this.aiws.call("doc.query", {
        workspace_id: handle.workspace_id,
        sql: 'SELECT "_record" FROM t ORDER BY "_id" LIMIT ? OFFSET ?',
        params: [ROWS_PAGE, i * ROWS_PAGE],
        tables: { t: sourceId },
        max_rows: ROWS_PAGE
      });
      for (const [record] of page.rows)
        rows.push(typeof record === "string" ? JSON.parse(record) : record);
      if (page.rows.length < ROWS_PAGE)
        break;
    }
    return rows;
  }
  async row(sourceId, recordId) {
    const handle = await this.ensure();
    const r = await this.aiws.call("doc.read", { workspace_id: handle.workspace_id, entity_id: sourceId, selector: { kind: "table_record", record_id: recordId } });
    const row = r.content;
    if (!(row == null ? void 0 : row.record_id))
      throw new AiwsFailure({ code: "NOT_FOUND", retryable: false, detail: `record ${recordId} not found` });
    return row;
  }
  // ---- to-do
  /** The to-dos, open ones by default (`includeDone`: also the closed ones — done, or marked not applicable). */
  async todos(opts = {}) {
    const items = sortTodos((await this.rows(SCHEDULE_TODO_ID)).map(todoItem));
    return opts.includeDone ? items : items.filter((i) => !i.closed);
  }
  async addTodo(input, place = {}) {
    var _a, _b, _c, _d;
    const all = sortTodos((await this.rows(SCHEDULE_TODO_ID)).map(todoItem));
    if (input.parent && !all.some((i) => i.record_id === input.parent))
      throw new AiwsFailure({ code: "NOT_FOUND", retryable: false, detail: `parent to-do ${input.parent} not found` });
    const items = all.filter((i) => i.parent === (input.parent ?? null));
    const at = (id) => items.find((i) => i.record_id === id);
    if (place.after && !at(place.after) || place.before && !at(place.before))
      throw new AiwsFailure({ code: "NOT_FOUND", retryable: false, detail: "placement anchor does not exist" });
    let pos = { items };
    if (place.after) {
      const i = items.findIndex((x) => x.record_id === place.after);
      pos = { after: ((_a = at(place.after)) == null ? void 0 : _a.order) ?? null, before: ((_b = items[i + 1]) == null ? void 0 : _b.order) ?? null };
    } else if (place.before) {
      const i = items.findIndex((x) => x.record_id === place.before);
      pos = { after: ((_c = items[i - 1]) == null ? void 0 : _c.order) ?? null, before: ((_d = at(place.before)) == null ? void 0 : _d.order) ?? null };
    }
    const { record_id, ops } = todoAddOps(SCHEDULE_TODO_ID, input, pos);
    await this.commit(ops, `add to-do: ${input.title}`);
    return todoItem(await this.row(SCHEDULE_TODO_ID, record_id));
  }
  async commitRowChange(source, row, ops, message, field = "title") {
    if (!ops.length && this.opts.idempotencyKey) {
      ops = setValuesOps(source, row, { [field]: row.values[field] ?? (field === "status" ? "todo" : row.values.title) });
    }
    if (ops.length)
      await this.commit(ops, message);
  }
  async completeTodo(recordId, done = true) {
    const row = await this.row(SCHEDULE_TODO_ID, recordId);
    const ops = todoCompleteOps(SCHEDULE_TODO_ID, row, done);
    await this.commitRowChange(SCHEDULE_TODO_ID, row, ops, `${done ? "complete" : "reopen"} to-do ${recordId}`, "status");
  }
  async updateTodo(recordId, changes) {
    const row = await this.row(SCHEDULE_TODO_ID, recordId);
    const ops = todoUpdateOps(SCHEDULE_TODO_ID, row, changes);
    await this.commitRowChange(SCHEDULE_TODO_ID, row, ops, `update to-do ${recordId}`);
  }
  /** Move a to-do before / after another one, and / or into another status. */
  async moveTodo(recordId, to) {
    const items = sortTodos((await this.rows(SCHEDULE_TODO_ID)).map(todoItem));
    const row = items.find((i) => i.record_id === recordId);
    if (!row)
      throw new AiwsFailure({ code: "NOT_FOUND", retryable: false, detail: `to-do ${recordId} not found` });
    const others = items.filter((i) => i.record_id !== recordId);
    let order;
    if (to.before || to.after) {
      const anchor = others.findIndex((i) => i.record_id === (to.before ?? to.after));
      if (anchor < 0)
        throw new AiwsFailure({ code: "NOT_FOUND", retryable: false, detail: `to-do ${to.before ?? to.after} not found` });
      order = orderAt(others, to.before ? anchor : anchor + 1);
    }
    const ops = todoMoveOps(SCHEDULE_TODO_ID, row, { status: to.status, order });
    await this.commitRowChange(SCHEDULE_TODO_ID, row, ops, `move to-do ${recordId}`, "status");
  }
  async removeTodos(recordIds) {
    const rows = await Promise.all(recordIds.map((id) => this.row(SCHEDULE_TODO_ID, id)));
    await this.commit([deleteRecordsOp(SCHEDULE_TODO_ID, rows)], `delete to-do ${recordIds.join(", ")}`);
  }
  // ---- calendar
  /** The base date of a table as the caller has it (null: the table declares none). */
  async base(sourceId) {
    const handle = await this.ensure();
    const read = await this.aiws.call("doc.read", { workspace_id: handle.workspace_id, entity_id: sourceId });
    return relBaseOf(read.content);
  }
  async events(window, opts = {}) {
    const rows = await this.rows(SCHEDULE_CALENDAR_ID);
    const base = rows.some(eventIsRelative) ? await this.base(SCHEDULE_CALENDAR_ID) : null;
    return calendarOccurrences(rows, window, { ...opts, base });
  }
  async addEvent(input) {
    var _a;
    if (((_a = input.ext) == null ? void 0 : _a.rrule) !== void 0 && typeof input.ext.rrule === "string")
      input = { ...input, ext: { ...input.ext, rrule: formatRRule(parseRRule(input.ext.rrule)) } };
    const { record_id, ops } = eventAddOps(SCHEDULE_CALENDAR_ID, input);
    await this.commit(ops, `add event: ${input.title}`);
    return record_id;
  }
  /** The occurrence an id names (`record_id` or `<master>@<original>`), from all rows. */
  async occurrence(id) {
    const rows = await this.rows(SCHEDULE_CALENDAR_ID);
    const base = rows.some(eventIsRelative) ? await this.base(SCHEDULE_CALENDAR_ID) : null;
    return { occ: findOccurrence(rows, id, { base }), rows };
  }
  async editEvent(id, change, scope = "one") {
    const { occ, rows } = await this.occurrence(id);
    const { ops, record_id } = eventEditOps(SCHEDULE_CALENDAR_ID, occ, change, scope, { rows, newRecordId: this.opts.newRecordId });
    await this.commitRowChange(SCHEDULE_CALENDAR_ID, occ.row, ops, `edit event ${id} (${scope})`);
    return record_id;
  }
  async deleteEvent(id, scope = "one") {
    const { occ, rows } = await this.occurrence(id);
    await this.commit(eventDeleteOps(SCHEDULE_CALENDAR_ID, occ, scope, { rows }), `delete event ${id} (${scope})`);
  }
}
function failureOf(result) {
  var _a, _b, _c, _d;
  const first = (_a = result.errors) == null ? void 0 : _a[0];
  if (result.status === "conflict") {
    const c = (_b = result.conflicts) == null ? void 0 : _b[0];
    return new AiwsFailure({ code: result.code ?? "REVISION_CONFLICT", retryable: true, detail: `changed meanwhile, read it again${c ? `: ${JSON.stringify(c.selector ?? c)}` : ""}` });
  }
  return new AiwsFailure({ code: result.code ?? ((_c = result.error) == null ? void 0 : _c.code) ?? "REJECTED", sub_code: result.sub_code ?? (first == null ? void 0 : first.sub_code), retryable: false, detail: (first == null ? void 0 : first.detail) ?? result.detail ?? ((_d = result.error) == null ? void 0 : _d.detail) ?? "refused" });
}
function findOccurrence(rows, id, opts = {}) {
  const reader = { base: opts.base ?? null, viewerTz: opts.viewerTz ?? viewerTimeZone() };
  const at = id.indexOf("@");
  const recordId = at < 0 ? id : id.slice(0, at);
  const original = at < 0 ? null : canonicalOriginal(id.slice(at + 1));
  const row = rows.find((r) => r.record_id === recordId);
  if (!row)
    throw new AiwsFailure({ code: "NOT_FOUND", retryable: false, detail: `event ${recordId} not found` });
  if (original === null) {
    const times2 = rowTimes(row, reader);
    if (!times2)
      throw new AiwsFailure({ code: "INVALID_OPERATION", retryable: false, detail: eventIsRelative(row) ? `event ${recordId} is relative to a base date that is not set` : `event ${recordId} has no time` });
    const ext = extOf(row);
    const rid = ext.recurrence_id;
    const master = rid && typeof rid.master === "string" ? rows.find((r) => r.record_id === rid.master) : void 0;
    return occurrenceOf(row, times2, master ? { master, original: String(rid.original), recurring: true, override: true } : { recurring: typeof ext.rrule === "string", master: typeof ext.rrule === "string" ? row : void 0, original: typeof ext.rrule === "string" ? times2.allDay ? times2.startDate : new Date(times2.startMs).toISOString() : void 0 });
  }
  const override = rows.find((r) => {
    const rid = extOf(r).recurrence_id;
    return rid && rid.master === recordId && typeof rid.original === "string" && canonicalOriginal(rid.original) === canonicalOriginal(original);
  });
  const times = rowTimes(row);
  if (!times)
    throw new AiwsFailure({ code: "INVALID_OPERATION", retryable: false, detail: `event ${recordId} has no time` });
  if (override)
    return occurrenceOf(override, rowTimes(override), { id, master: row, original, recurring: true, override: true });
  const fromMs = Date.parse(times.allDay ? original + "T00:00:00Z" : original);
  const instance = Number.isFinite(fromMs) && calendarOccurrences([row], { fromMs, toMs: fromMs + 1 }, { viewerTz: "UTC" }).find((o) => o.original === original);
  if (!instance)
    throw new AiwsFailure({ code: "NOT_FOUND", retryable: false, detail: "occurrence is outside the series or was removed" });
  return instance;
}
function scheduleBoardOps(locale = "zh") {
  const folder = `${SCHEDULE_SURFACE_ID}-content`;
  const title = scheduleLabel(locale, "board");
  return [
    { op: "entity.create", entity_id: folder, type_id: "buckyos.container", parent_id: "canvas-content", order_key: "u", name: title, payload: { kind: "folder", title, system: "surface_content", surface_id: SCHEDULE_SURFACE_ID } },
    { op: "entity.create", entity_id: SCHEDULE_SURFACE_ID, type_id: "buckyos.container", parent_id: "surfaces", order_key: "a", name: title, payload: { kind: "surface", layout: { mode: "free" }, title, content_folder_id: folder } },
    {
      op: "entity.create",
      entity_id: `${SCHEDULE_SURFACE_ID}-calendar`,
      type_id: "buckyos.container",
      parent_id: SCHEDULE_SURFACE_ID,
      order_key: "a",
      placement: { x: 40, y: 40, w: 880, h: 640 },
      payload: { kind: "calendar", layout: { mode: "data" }, title: scheduleLabel(locale, "calendar_table"), bindings: { events: [{ entity_id: SCHEDULE_CALENDAR_ID }], todo: [{ entity_id: SCHEDULE_TODO_ID }] }, config: { view: "week" } }
    },
    {
      op: "entity.create",
      entity_id: `${SCHEDULE_SURFACE_ID}-todo`,
      type_id: "buckyos.container",
      parent_id: SCHEDULE_SURFACE_ID,
      order_key: "b",
      placement: { x: 960, y: 40, w: 420, h: 640 },
      payload: { kind: "todo", layout: { mode: "data" }, title: scheduleLabel(locale, "todo_table"), bindings: { items: { entity_id: SCHEDULE_TODO_ID } }, config: { mode: "list" } }
    }
  ];
}
class BindFailure extends Error {
  constructor(message, code, node, binding) {
    super(message);
    this.code = code;
    this.node = node;
    this.binding = binding;
  }
}
const STANDARD_SCHEMAS = [TODO_SCHEMA_ID, CALENDAR_SCHEMA_ID, PLACE_SCHEMA_ID, FOOTPRINT_SCHEMA_ID];
const asList = (v) => v === void 0 ? [] : Array.isArray(v) ? v : [v];
const label = (name, decl) => decl.title ?? name;
function bindingAccepts(decl, data) {
  if (decl.accepts && decl.accepts.length > 0 && !decl.accepts.includes(data.type_id))
    return false;
  if (decl.schema_id && data.schema_id !== decl.schema_id)
    return false;
  return true;
}
const queryOf = (decl) => {
  var _a;
  return { ...((_a = decl.accepts) == null ? void 0 : _a.length) ? { accepts: decl.accepts } : {}, ...decl.schema_id ? { schema_id: decl.schema_id } : {} };
};
function noUiDialogs() {
  const fail = (title) => {
    throw new BindFailure(`needs a choice: ${title}`, "NEEDS_UI");
  };
  return { pickOne: async (o) => fail(o.title), pickMany: async (o) => fail(o.title), confirm: async (o) => fail(o.title) };
}
let refSeq = 0;
const newRef = () => `ref:${++refSeq}`;
const MAX_ITEMS = 32;
const MAX_CREATE = 16;
function checkBindResult(value, decls, node) {
  const bad = (message) => {
    throw new BindFailure(`on_bind result: ${message}`, "INVALID", node);
  };
  const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
  if (!isObject(value) || !isObject(value.bindings))
    return bad("{ bindings, create? } (or null to cancel)");
  const created = value.create === void 0 ? [] : value.create;
  if (!Array.isArray(created) || created.length > MAX_CREATE)
    return bad(`create: a list of at most ${MAX_CREATE}`);
  const refs = /* @__PURE__ */ new Map();
  const create = created.map((c, i) => {
    const at = `create[${i}]`;
    if (!isObject(c) || typeof c.ref !== "string" || !c.ref)
      return bad(`${at}: { ref, kind, … }`);
    if (refs.has(c.ref))
      return bad(`${at}: ref ${c.ref} twice`);
    const ref = newRef();
    refs.set(c.ref, ref);
    const name = typeof c.name === "string" && c.name.trim() && c.name.length <= 128 ? c.name.trim() : null;
    if (c.kind === "standard") {
      if (typeof c.schema_id !== "string")
        return bad(`${at}: a standard table names its schema_id`);
      return { ref, kind: "standard", schema_id: c.schema_id, name: name ?? c.schema_id };
    }
    if (!name)
      return bad(`${at}: a name (at most 128 characters)`);
    if (c.kind === "table") {
      if (!Array.isArray(c.fields) || c.fields.length === 0)
        return bad(`${at}: a table lists its fields`);
      if (c.title_field_id !== void 0 && typeof c.title_field_id !== "string")
        return bad(`${at}: title_field_id is a field id`);
      return { ref, kind: "table", name, fields: c.fields, ...c.title_field_id ? { title_field_id: c.title_field_id } : {} };
    }
    if (c.kind === "dir")
      return { ref, kind: "dir", name };
    return bad(`${at}: kind standard, table or dir`);
  });
  const bindings = {};
  const used = /* @__PURE__ */ new Set();
  for (const [name, v] of Object.entries(value.bindings)) {
    const decl = decls[name];
    if (!decl)
      return bad(`${name} is not a declared binding`);
    if (v === null || v === void 0)
      continue;
    const list2 = typeof v === "string" ? [v] : Array.isArray(v) && v.every((x) => typeof x === "string" && x) ? v : bad(`${name}: an id, or a list of ids`);
    if (!decl.many && (Array.isArray(v) || list2.length !== 1))
      return bad(`${name} takes one`);
    if (list2.length > MAX_ITEMS || new Set(list2).size !== list2.length)
      return bad(`${name}: at most ${MAX_ITEMS}, each once`);
    const ids = list2.map((id) => {
      if (refs.has(id))
        used.add(id);
      return refs.get(id) ?? id;
    });
    if (decl.many) {
      if (ids.length > 0)
        bindings[name] = ids;
    } else
      bindings[name] = ids[0];
  }
  const unused = [...refs.keys()].filter((r) => !used.has(r));
  if (unused.length > 0)
    return bad(`created but not bound: ${unused.join(", ")}`);
  return { bindings, create };
}
const defaultOnBind = async (ctx) => {
  const bindings = {};
  const create = [];
  const parentData = ctx.parent ? Object.values(ctx.parent.bound).flatMap(asList) : [];
  const known = new Map(ctx.find({}).map((d) => [d.entity_id, d]));
  for (const [name, decl] of Object.entries(ctx.decls)) {
    const failNamed = (message, code) => new BindFailure(message, code, ctx.node, name);
    if (decl.explicit && !decl.required && ctx.given[name] === void 0)
      continue;
    if (ctx.reason === "rebind") {
      if (ctx.given[name] !== void 0 && ctx.no_ui) {
        bindings[name] = ctx.given[name];
        continue;
      }
      const current = asList(ctx.given[name]);
      if (decl.many) {
        const picked = await withName(name, () => ctx.dialogs.pickMany({ title: label(name, decl), query: queryOf(decl), preselect: current, allow_new: ctx.canCreate(decl) }));
        if (picked === null)
          return null;
        bindings[name] = picked.map((p) => {
          if (typeof p === "string")
            return p;
          const ref = newRef();
          create.push(standardSpec(ref, decl, ctx.title));
          return ref;
        });
      } else {
        const picked = await withName(name, () => ctx.dialogs.pickOne({ title: label(name, decl), query: queryOf(decl), allow_new: ctx.canCreate(decl), current: current[0] ?? null }));
        if (picked === null)
          return null;
        if (typeof picked === "string")
          bindings[name] = picked;
        else {
          const ref = newRef();
          create.push(standardSpec(ref, decl, ctx.title));
          bindings[name] = ref;
        }
      }
      continue;
    }
    if (ctx.given[name] !== void 0) {
      bindings[name] = decl.many ? asList(ctx.given[name]) : asList(ctx.given[name])[0];
      continue;
    }
    const fromParent = parentData.filter((id) => {
      const d = known.get(id);
      return d !== void 0 && bindingAccepts(decl, d);
    });
    if (decl.many && fromParent.length > 0) {
      bindings[name] = fromParent;
      continue;
    }
    if (!decl.many && fromParent.length === 1) {
      bindings[name] = fromParent[0];
      continue;
    }
    const found = ctx.find(queryOf(decl)).filter((d) => bindingAccepts(decl, d));
    if (found.length === 0) {
      if (!decl.required)
        continue;
      if (!ctx.canCreate(decl))
        throw failNamed(`no ${label(name, decl)} in this Workspace yet`, "NO_DATA");
      const ref = newRef();
      create.push(standardSpec(ref, decl, ctx.title));
      bindings[name] = decl.many ? [ref] : ref;
    } else if (decl.many) {
      bindings[name] = found.map((d) => d.entity_id);
    } else if (found.length === 1) {
      bindings[name] = found[0].entity_id;
    } else if (decl.required) {
      const picked = await withName(name, () => ctx.dialogs.pickOne({ title: label(name, decl), query: queryOf(decl), allow_new: ctx.canCreate(decl) }));
      if (picked === null)
        return null;
      if (typeof picked === "string")
        bindings[name] = picked;
      else {
        const ref = newRef();
        create.push(standardSpec(ref, decl, ctx.title));
        bindings[name] = ref;
      }
    }
  }
  return { bindings, create };
};
function standardSpec(ref, decl, title) {
  return { ref, kind: "standard", schema_id: decl.schema_id, name: title || decl.title || "Table" };
}
async function withName(binding, run) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof BindFailure && error.code === "NEEDS_UI")
      throw new BindFailure(`binding ${binding} needs a choice: give it`, "NEEDS_UI", void 0, binding);
    throw error;
  }
}
function stepsOnBind(steps) {
  return async (ctx) => {
    var _a;
    const bindings = {};
    const create = [];
    for (const step of steps) {
      const decl = ctx.decls[step.binding] ?? {};
      if (ctx.given[step.binding] !== void 0 && ctx.reason === "insert") {
        bindings[step.binding] = ctx.given[step.binding];
        continue;
      }
      if ("from_parent" in step) {
        const v = (_a = ctx.parent) == null ? void 0 : _a.bound[step.from_parent];
        if (v !== void 0)
          bindings[step.binding] = decl.many ? asList(v) : asList(v)[0];
      } else if ("pick" in step) {
        const query = queryOf(decl);
        const title = step.title ?? label(step.binding, decl);
        const allowNew = step.allow_new !== false && ctx.canCreate(decl);
        const current = asList(ctx.given[step.binding]);
        if (step.pick === "all")
          bindings[step.binding] = ctx.find(query).filter((d) => bindingAccepts(decl, d)).map((d) => d.entity_id);
        else if (step.pick === "many") {
          const picked = await withName(step.binding, () => ctx.dialogs.pickMany({ title, query, preselect: current.length ? current : "none", allow_new: allowNew }));
          if (picked === null)
            return null;
          bindings[step.binding] = picked.map((p) => {
            if (typeof p === "string")
              return p;
            const ref = newRef();
            create.push(standardSpec(ref, decl, ctx.title));
            return ref;
          });
        } else {
          const picked = await withName(step.binding, () => ctx.dialogs.pickOne({ title, query, allow_new: allowNew, current: current[0] ?? null }));
          if (picked === null)
            return null;
          if (typeof picked === "string")
            bindings[step.binding] = decl.many ? [picked] : picked;
          else {
            const ref = newRef();
            create.push(standardSpec(ref, decl, ctx.title));
            bindings[step.binding] = decl.many ? [ref] : ref;
          }
        }
      } else {
        const missing = ctx.find(queryOf(decl)).filter((d) => bindingAccepts(decl, d)).length === 0;
        if ((step.when ?? "missing") === "missing" && !missing)
          continue;
        const ref = newRef();
        const c = step.create;
        create.push("standard" in c ? { ref, kind: "standard", schema_id: c.standard, name: label(step.binding, decl) } : "table" in c ? { ref, kind: "table", name: c.table.name, title_field_id: c.table.title_field_id, fields: c.table.fields } : { ref, kind: "dir", name: c.dir.name });
        bindings[step.binding] = decl.many ? [ref] : ref;
      }
    }
    const rest = Object.fromEntries(Object.entries(ctx.decls).filter(([name]) => bindings[name] === void 0));
    if (Object.keys(rest).length > 0) {
      const more = await defaultOnBind({ ...ctx, decls: rest });
      if (more === null)
        return null;
      Object.assign(bindings, more.bindings);
      create.push(...more.create);
    }
    return { bindings, create };
  };
}
const missingOf = (decls, bound) => Object.entries(decls).filter(([name, d]) => d.required && asList(bound[name]).length === 0).map(([name, d]) => label(name, d));
const defaultOnInit = async (ctx) => {
  const own = missingOf(ctx.decls, ctx.bound);
  if (own.length > 0)
    return `${ctx.title}: ${own.join(", ")} not bound`;
  const waiting = ctx.children.filter((c) => !c.ready);
  return waiting.length > 0 ? `not ready: ${waiting.map((c) => `${c.title} (${c.missing.join(", ")})`).join("; ")}` : true;
};
async function resolveBindings(root, host) {
  const schemas = host.standardSchemas ?? STANDARD_SCHEMAS;
  const dialogs = host.no_ui ? noUiDialogs() : host.dialogs;
  const results = /* @__PURE__ */ new Map();
  const then = [];
  const visit = async (node, parent) => {
    const ctx = {
      reason: host.reason,
      no_ui: host.no_ui,
      node: node.id,
      title: node.title,
      decls: node.decls,
      given: node.given ?? {},
      parent,
      find: host.find,
      canCreate: (d) => Boolean(d.schema_id && schemas.includes(d.schema_id)),
      dialogs
    };
    const run = typeof node.onBind === "function" ? node.onBind : Array.isArray(node.onBind) ? stepsOnBind(node.onBind) : defaultOnBind;
    let result;
    try {
      result = await run(ctx);
    } catch (error) {
      if (error instanceof BindFailure)
        throw new BindFailure(error.message, error.code, error.node ?? node.id, error.binding);
      throw error;
    }
    if (result === null)
      throw new BindFailure(`${node.title}: cancelled`, "CANCELLED", node.id);
    result = checkBindResult(result, node.decls, node.id);
    results.set(node.id, result);
    const children = [];
    for (const child2 of node.children)
      children.push(await visit(child2, { decls: node.decls, bound: result.bindings }));
    const init = typeof node.onInit === "function" ? node.onInit : defaultOnInit;
    const steps = Array.isArray(node.onInit) ? node.onInit : [];
    const verdict = await init({ reason: host.reason, no_ui: host.no_ui, node: node.id, title: node.title, decls: node.decls, bound: result.bindings, children, dialogs });
    if (verdict !== true)
      throw new BindFailure(verdict, "NOT_READY", node.id);
    for (const step of steps)
      if ("then" in step)
        then.push({ node: node.id, action: step.then.action });
    return { node: node.id, title: node.title, ready: true, missing: [] };
  };
  try {
    await visit(root, host.parent ?? null);
    return { ok: true, results, then };
  } catch (error) {
    if (error instanceof BindFailure)
      return { ok: false, error };
    throw error;
  }
}
function createOps(results, opts) {
  const ops = [];
  const ids = {};
  for (const result of results.values()) {
    for (const spec of result.create) {
      const entity_id = opts.newId();
      ids[spec.ref] = entity_id;
      const base = { entity_id, parent_id: opts.folderId, order_key: opts.orderKey(), name: opts.freeName(spec.name) };
      if (spec.kind === "standard") {
        const kind = standardTableKind(spec.schema_id);
        if (!kind)
          throw new BindFailure(`cannot create a table of ${spec.schema_id}`, "INVALID");
        ops.push(standardTableOp(kind, { ...base, locale: opts.locale }));
      } else if (spec.kind === "table") {
        ops.push({ op: "entity.create", type_id: "buckyos.table-source", ...base, payload: { fields: spec.fields, ...spec.title_field_id ? { title_field_id: spec.title_field_id } : {} } });
      } else {
        ops.push({ op: "entity.create", type_id: "buckyos.dir", ...base, payload: { members: {} } });
      }
    }
  }
  return { ops, ids };
}
function bindingsPayload(bound, decls, ids) {
  var _a;
  const out = {};
  for (const [name, value] of Object.entries(bound)) {
    const list2 = asList(value).map((id) => ({ entity_id: ids[id] ?? id }));
    if (((_a = decls[name]) == null ? void 0 : _a.many) || Array.isArray(value)) {
      if (list2.length > 0)
        out[name] = list2;
    } else if (list2[0])
      out[name] = list2[0];
  }
  return out;
}
function boundIds(value) {
  return value === null || value === void 0 ? [] : Array.isArray(value) ? value : [value];
}
function checkBindSteps(onBind, onInit, decls, actions) {
  var _a, _b, _c, _d;
  const out = [];
  if (onBind !== void 0) {
    if (!Array.isArray(onBind) || onBind.length > 16)
      out.push("on_bind: at most 16 steps");
    else
      for (const [i, raw] of onBind.entries()) {
        const s = raw;
        const where = `on_bind[${i}]`;
        if (!s || typeof s !== "object" || typeof s.binding !== "string") {
          out.push(`${where}: names a binding`);
          continue;
        }
        const decl = decls[s.binding];
        if (!decl) {
          out.push(`${where}: ${s.binding} is not a declared binding`);
          continue;
        }
        const kinds = ["pick", "from_parent", "create"].filter((k) => k in s);
        if (kinds.length !== 1) {
          out.push(`${where}: one of pick, from_parent, create`);
          continue;
        }
        if ("pick" in s && !["one", "many", "all"].includes(String(s.pick)))
          out.push(`${where}: pick is one, many or all`);
        if ("pick" in s && s.pick !== "one" && !decl.many)
          out.push(`${where}: ${s.binding} takes one`);
        if ("from_parent" in s && typeof s.from_parent !== "string")
          out.push(`${where}: from_parent names a binding of the parent`);
        if ("create" in s) {
          const c = s.create;
          const which = c && typeof c === "object" ? ["standard", "table", "dir"].filter((k) => k in c) : [];
          if (which.length !== 1)
            out.push(`${where}: create one of standard, table, dir`);
          else if (which[0] === "standard" && !STANDARD_SCHEMAS.includes(String(c.standard)))
            out.push(`${where}: no standard table ${String(c.standard)}`);
          else if (which[0] === "table" && (!Array.isArray((_a = c.table) == null ? void 0 : _a.fields) || typeof ((_b = c.table) == null ? void 0 : _b.name) !== "string"))
            out.push(`${where}: create.table needs name and fields`);
          else if (which[0] === "dir" && typeof ((_c = c.dir) == null ? void 0 : _c.name) !== "string")
            out.push(`${where}: create.dir needs name`);
          if (s.when !== void 0 && s.when !== "missing" && s.when !== "always")
            out.push(`${where}: when is missing or always`);
        }
      }
  }
  if (onInit !== void 0) {
    if (!Array.isArray(onInit) || onInit.length > 16)
      out.push("on_init_control: at most 16 steps");
    else
      for (const [i, raw] of onInit.entries()) {
        const s = raw;
        const where = `on_init_control[${i}]`;
        if ((s == null ? void 0 : s.require) === "children")
          continue;
        const action = (_d = s == null ? void 0 : s.then) == null ? void 0 : _d.action;
        if (typeof action !== "string")
          out.push(`${where}: { require: "children" } or { then: { action } }`);
        else if (!actions.includes(action))
          out.push(`${where}: ${action} is not a declared action`);
      }
  }
  return out;
}
const AIWS_COMPONENT_FILE = "component.json";
const AIWS_COMPOSITION_FILE = "composition.json";
const AIWS_MANIFEST_FILE = "aiws-manifest.json";
const AIWS_BUILD_STATE_FILE = ".aiws-build.json";
const AIWS_MANIFEST_VERSION = 7;
const AIWS_HTML_API_VERSION = 8;
const AIWS_DECLARATIVE_API_VERSION = 1;
const AIWS_TEMPLATE_FORMAT = "aiws-template/1";
const AIWS_MAX_SOURCE_FILES = 64;
class AiwsSourceError extends Error {
  constructor(diagnostics) {
    super(diagnostics.filter((d) => d.severity === "error").map((d) => `${d.file ? `${d.file}: ` : ""}${d.message}`).join("; ") || "invalid control source");
    this.name = "AiwsSourceError";
    this.diagnostics = diagnostics;
  }
}
const encoder = new TextEncoder();
const decoder = new TextDecoder();
function joinPath(dir, name) {
  return `${dir.replace(/\/+$/, "")}/${name}`;
}
function folderName(title) {
  const cleaned = title.replace(/[/\\\u0000-\u001f]/g, " ").replace(/^\.+/, "").trim();
  return cleaned.slice(0, 80) || "Workspace";
}
function homeControlDir(owner, workspaceTitle, name) {
  return `/home/${owner}/AI Workspace/${folderName(workspaceTitle)}/controls/${name}`;
}
function homeExportDir(owner, pkg) {
  return `/home/${owner}/AI Workspace/exports/${pkg}`;
}
function sourceStateKey(defEntityId) {
  return `aiws:src:${defEntityId}`;
}
async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
async function aiwsContentDigest(files) {
  const pairs = [];
  for (const [name, bytes] of files)
    pairs.push([name, await sha256Hex(bytes)]);
  pairs.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  return `sha256:${await sha256Hex(encoder.encode(JSON.stringify(pairs)))}`;
}
function sourcesKey(files) {
  return JSON.stringify([...files].sort((a, b) => a.name.localeCompare(b.name)).map((f) => [f.name, f.obj_id ?? f.etag ?? ""]));
}
const AIWS_MAX_INLINE_BYTES = 4 * 1024 * 1024;
function base64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 32768)
    binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(binary);
}
async function packBuildFiles(files, upload, byRef = []) {
  let total = files.reduce((n, f) => n + f.bytes.length, 0);
  const uploaded = /* @__PURE__ */ new Map();
  if (total > AIWS_MAX_INLINE_BYTES) {
    if (!upload)
      throw new AiwsSourceError([{ file: "", severity: "error", message: `a control's inline files are limited to ${AIWS_MAX_INLINE_BYTES} bytes per build` }]);
    for (const f of [...files].sort((a, b) => b.bytes.length - a.bytes.length)) {
      if (total <= AIWS_MAX_INLINE_BYTES)
        break;
      uploaded.set(f.name, await upload(f.name, f.bytes));
      total -= f.bytes.length;
    }
  }
  const out = [...byRef];
  for (const f of files) {
    const obj2 = uploaded.get(f.name);
    out.push(obj2 ? { name: f.name, obj_id: obj2 } : { name: f.name, base64: base64(f.bytes) });
  }
  return out.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}
async function buildFiles(nfsp, files, upload) {
  var _a;
  const byRef = [];
  const inline = [];
  for (const f of files) {
    if ((_a = f.obj_id) == null ? void 0 : _a.startsWith("cyfile:")) {
      byRef.push({ name: f.name, obj_id: f.obj_id });
      continue;
    }
    if (!f.node_id)
      throw new AiwsSourceError([{ file: f.name, severity: "error", message: "the file service did not name this file" }]);
    inline.push({ name: f.name, bytes: new Uint8Array(await (await nfsp.readFile(f.node_id)).arrayBuffer()) });
  }
  return packBuildFiles(inline, upload, byRef);
}
const OUTPUT_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const OUTPUT_TYPES = ["text", "number", "boolean", "record", "json"];
const COMPONENT_KEYS = ["manifest_version", "ident", "kind", "title", "description", "host_api", "accepts", "allow_no_source", "default_size", "config_schema", "bindings", "entry", "assets", "catalog", "agent", "deps", "events", "actions", "on_bind", "on_init_control", "outputs"];
const SCHEMA_KEYWORDS = ["type", "enum", "default", "required", "title", "description", "minimum", "maximum", "minLength", "maxLength", "properties", "items"];
const NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const DID = /^did:[a-z0-9]+:[^/#\s]+$/;
const BINDING = /^[a-z][a-z0-9_]{0,31}$/;
const IDENT = /^did:[a-z0-9]+:[^/#\s]+#[a-z0-9][a-z0-9._-]{0,63}$/;
const V2_HINT = "needs manifest_version 2 (raise it in component.json)";
const V3_HINT = "needs manifest_version 3 (raise it in component.json)";
const V4_HINT = "needs manifest_version 4 (raise it in component.json)";
const V5_HINT = "needs manifest_version 5 (raise it in component.json)";
const EVENT_PARAM_TYPES = ["string", "number", "boolean", "object", "entity"];
const ITEM_KINDS = ["text", "value", "metric", "bar", "list", "badge"];
const ITEM_KEYS = ["kind", "text", "label", "bind", "by", "format", "limit"];
const ACTION_COMMANDS = ["open_source", "activate_editor", "open_definition"];
const INSPECTOR_KINDS = ["text", "number", "select", "boolean", "color"];
function isRecord(v) {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
function outputProblems(outputs) {
  if (!isRecord(outputs) || Object.keys(outputs).length > 16)
    return ["outputs must be an object of at most 16 names"];
  const text = (v, max) => v === void 0 || typeof v === "string" && [...v].length <= max;
  return Object.entries(outputs).flatMap(([name, output]) => {
    const at = `outputs.${name}`;
    if (!OUTPUT_NAME.test(name) || !isRecord(output))
      return [`${at}: a name and { type, title?, description?, from? }`];
    const extra = Object.keys(output).find((k) => !["type", "title", "description", "from"].includes(k));
    if (extra)
      return [`${at}: unknown key ${extra}`];
    if (!OUTPUT_TYPES.includes(output.type))
      return [`${at}: type is one of ${OUTPUT_TYPES.join(", ")}`];
    const from = output.from === void 0 || typeof output.from === "string" && /^config\..{1,128}$/.test(output.from);
    return text(output.title, 128) && text(output.description, 1e3) && from ? [] : [`${at}: title and description are texts, from is config.<key>`];
  });
}
function isSourcePath(name) {
  return name.length > 0 && encoder.encode(name).length <= 255 && !name.includes("\0") && name.split("/").every((seg) => seg.length > 0 && !seg.startsWith("."));
}
function configProps(configSchema) {
  const props = isRecord(configSchema) ? configSchema.properties : void 0;
  return isRecord(props) ? props : {};
}
function configPlaceholders(text, at, props, error) {
  for (const m of text.matchAll(/\{\{([^}]*)\}\}/g)) {
    const inner = m[1].trim();
    if (!inner.startsWith("config."))
      error(`${at}: only {{config.<key>}} may be used here`);
    else if (!(inner.slice(7) in props))
      error(`${at}: {{${inner}}} names no property of config_schema`);
  }
}
function eventProblems(v, out) {
  if (!isRecord(v)) {
    out.push("events must be an object { <name>: { title?, description?, params? } }");
    return;
  }
  if (Object.keys(v).length > 16)
    out.push("events: at most 16");
  for (const [name, raw] of Object.entries(v)) {
    const at = `events.${name}`;
    if (!BINDING.test(name))
      out.push(`${at}: an event name is [a-z][a-z0-9_]{0,31}`);
    if (!isRecord(raw)) {
      out.push(`${at} must be an object { title?, description?, params? }`);
      continue;
    }
    for (const [k, x] of Object.entries(raw)) {
      if (k === "title") {
        if (typeof x !== "string" || x.length > 256)
          out.push(`${at}.title: at most 256 characters`);
      } else if (k === "description") {
        if (typeof x !== "string" || x.length > 4e3)
          out.push(`${at}.description: at most 4000 characters`);
      } else if (k !== "params")
        out.push(`${at}: unknown key ${k} (title, description, params)`);
    }
    if (raw.params === void 0)
      continue;
    if (!isRecord(raw.params)) {
      out.push(`${at}.params must be an object { <param>: { type, required?, description? } }`);
      continue;
    }
    if (Object.keys(raw.params).length > 16)
      out.push(`${at}.params: at most 16`);
    for (const [p, spec] of Object.entries(raw.params)) {
      const pat = `${at}.params.${p}`;
      if (!BINDING.test(p))
        out.push(`${pat}: a param name is [a-z][a-z0-9_]{0,31}`);
      if (!isRecord(spec)) {
        out.push(`${pat} must be an object { type, required?, description? }`);
        continue;
      }
      for (const [k, x] of Object.entries(spec)) {
        if (k === "type") {
          if (typeof x !== "string" || !EVENT_PARAM_TYPES.includes(x))
            out.push(`${pat}.type: ${EVENT_PARAM_TYPES.join(", ")}`);
        } else if (k === "required") {
          if (typeof x !== "boolean")
            out.push(`${pat}.required must be a boolean`);
        } else if (k === "description") {
          if (typeof x !== "string" || x.length > 1e3)
            out.push(`${pat}.description: at most 1000 characters`);
        } else
          out.push(`${pat}: unknown key ${k} (type, required, description)`);
      }
      if (spec.type === void 0)
        out.push(`${pat}.type required`);
    }
  }
}
function schemaProblems(v, path, out) {
  if (!v || typeof v !== "object" || Array.isArray(v)) {
    out.push(`${path}: a schema is an object`);
    return;
  }
  for (const [k, x] of Object.entries(v)) {
    if (!SCHEMA_KEYWORDS.includes(k)) {
      out.push(`${path}/${k}: keyword ${k} is outside the supported subset`);
      continue;
    }
    if (k === "properties" && x && typeof x === "object")
      for (const [n, s] of Object.entries(x))
        schemaProblems(s, `${path}/properties/${n}`, out);
    if (k === "items")
      schemaProblems(x, `${path}/items`, out);
  }
}
function checkDeclarative(text, context = {}, file = "declarative.json") {
  const out = [];
  const error = (message, code) => out.push({ file, severity: "error", message, ...code ? { code } : {} });
  const warn = (message) => out.push({ file, severity: "warning", message });
  let o;
  try {
    const parsed = JSON.parse(text);
    if (!isRecord(parsed)) {
      error("a declarative definition is a JSON object");
      return out;
    }
    o = parsed;
  } catch (e) {
    error(e instanceof Error ? e.message : String(e));
    return out;
  }
  const bindings = isRecord(context.bindings) ? context.bindings : {};
  const props = configProps(context.configSchema);
  const strings = (v, at) => {
    if (typeof v === "string")
      configPlaceholders(v, at, props, error);
    else if (Array.isArray(v))
      v.forEach((x, i) => strings(x, `${at}[${i}]`));
    else if (isRecord(v))
      for (const [k, x] of Object.entries(v))
        strings(x, `${at}.${k}`);
  };
  const button = (it, at) => {
    if (context.manifestVersion !== void 0 && context.manifestVersion < 3)
      error(`${at}: a button ${V3_HINT}`);
    for (const k of Object.keys(it))
      if (!["kind", "label", "emit", "params"].includes(k))
        warn(`${at}: key ${k} is ignored by the interpreter`);
    if (typeof it.label !== "string" || !it.label)
      error(`${at}.label: the button's text (required)`);
    if (typeof it.emit !== "string" || !it.emit)
      error(`${at}.emit: the event the button raises (required)`);
    else if (context.events && !context.events.includes(it.emit))
      error(`${at}.emit ${it.emit}: not an event of component.json`, "EVENT_UNDECLARED");
    if (it.params !== void 0) {
      if (isRecord(it.params))
        strings(it.params, `${at}.params`);
      else
        error(`${at}.params must be an object`);
    }
  };
  const items = (list2, at) => {
    if (list2 === void 0)
      return;
    if (!Array.isArray(list2)) {
      error(`${at} must be an array`);
      return;
    }
    list2.forEach((it, i) => {
      const iat = `${at}[${i}]`;
      if (!isRecord(it)) {
        error(`${iat} must be an object`);
        return;
      }
      if (it.kind === "button") {
        button(it, iat);
        return;
      }
      if (typeof it.kind !== "string" || !ITEM_KINDS.includes(it.kind))
        error(`${iat}.kind ${JSON.stringify(it.kind)}: one of ${[...ITEM_KINDS, "button"].join(", ")}`);
      for (const k of Object.keys(it))
        if (!ITEM_KEYS.includes(k))
          warn(`${iat}: key ${k} is ignored by the interpreter`);
      if (it.format !== void 0 && !["text", "number", "percent", "currency"].includes(it.format))
        error(`${iat}.format ${JSON.stringify(it.format)}: text, number, percent or currency`);
      if (typeof it.bind === "string" && it.bind.includes(".")) {
        const prefix = it.bind.slice(0, it.bind.indexOf("."));
        if (prefix !== "props" && !(prefix in bindings))
          warn(`${iat}.bind ${JSON.stringify(it.bind)}: ${prefix} is not a declared binding, so it reads the field ${JSON.stringify(it.bind)} of the main source`);
      }
    });
  };
  for (const [k, v] of Object.entries(o)) {
    if (k === "layout") {
      if (v !== "stack" && v !== "row")
        error("layout: stack or row");
    } else if (k === "items")
      items(v, "items");
    else if (k === "view")
      items(isRecord(v) ? v.items : void 0, "view.items");
    else if (k === "accent") {
      if (typeof v !== "string")
        error("accent must be a colour string");
    } else if (k === "actions") {
      (Array.isArray(v) ? v : []).forEach((a, i) => {
        const r = isRecord(a) ? a : {};
        if (typeof r.command !== "string" || !ACTION_COMMANDS.includes(r.command))
          error(`actions[${i}].command: one of ${ACTION_COMMANDS.join(", ")}`);
        if (typeof r.id !== "string" || typeof r.label !== "string")
          error(`actions[${i}] needs id and label`);
      });
    } else if (k === "inspector") {
      (Array.isArray(v) ? v : []).forEach((f, i) => {
        const r = isRecord(f) ? f : {};
        if (typeof r.kind !== "string" || !INSPECTOR_KINDS.includes(r.kind))
          error(`inspector[${i}].kind: one of ${INSPECTOR_KINDS.join(", ")}`);
        if (typeof r.key !== "string" || typeof r.label !== "string")
          error(`inspector[${i}] needs key and label`);
      });
    } else
      warn(`key ${k} is not part of the declarative vocabulary`);
  }
  if (o.items === void 0 && o.view === void 0)
    warn("no items: the control draws nothing");
  return out;
}
function checkComposition(text, configSchema, file = AIWS_COMPOSITION_FILE, context = {}) {
  const out = [];
  const error = (message, code) => out.push({ file, severity: "error", message, ...code ? { code } : {} });
  let o;
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      error("a composition is a JSON object { layout, slots, chrome?, events? }");
      return out;
    }
    o = parsed;
  } catch (e) {
    error(e instanceof Error ? e.message : String(e));
    return out;
  }
  const props = configProps(configSchema);
  const placeholders = (t, at) => configPlaceholders(t, at, props, error);
  const dimension = (v, at, max) => {
    if (typeof v === "number" && v >= 0 && v <= max)
      return;
    if (typeof v === "string" && /^\s*\{\{.*\}\}\s*$/.test(v)) {
      placeholders(v, at);
      return;
    }
    error(`${at}: a number in [0, ${max}] or {{config.<key>}}`);
  };
  const before4 = context.manifestVersion !== void 0 && context.manifestVersion < 4;
  for (const k of Object.keys(o)) {
    if (!["layout", "slots", "chrome", "events", "projections", "media"].includes(k))
      error(`unknown key ${k} (a composition says layout, slots, chrome, events, projections and media)`);
    else if ((k === "projections" || k === "media") && before4)
      error(`${k} ${V4_HINT}`);
  }
  const layout = o.layout;
  let algorithm = "stack";
  if (!layout || typeof layout !== "object")
    error("layout { algorithm: stack | fixed | grid } required");
  else {
    if (layout.algorithm === "stack" || layout.algorithm === "fixed" || layout.algorithm === "grid")
      algorithm = layout.algorithm;
    else
      error(`layout.algorithm ${JSON.stringify(layout.algorithm)}: stack, fixed or grid (the algorithms the host ships)`);
    for (const [k, v] of Object.entries(layout)) {
      if (k === "algorithm")
        continue;
      if ((k === "direction" || k === "spacing") && algorithm !== "stack") {
        error(`layout.${k} belongs to the stack layout`);
        continue;
      }
      if ((k === "columns" || k === "gap") && algorithm !== "grid") {
        error(`layout.${k} belongs to the grid layout`);
        continue;
      }
      if (k === "direction") {
        if (v !== "column" && v !== "row")
          error("layout.direction: column or row");
      } else if (k === "spacing")
        dimension(v, "layout.spacing", 2e3);
      else if (k === "columns") {
        if (!Number.isInteger(v) || v < 1 || v > 12)
          error("layout.columns: an integer in [1, 12]");
      } else if (k === "gap")
        dimension(v, "layout.gap", 2e3);
      else if (k === "padding") {
        if (v && typeof v === "object" && !Array.isArray(v))
          for (const [side, n] of Object.entries(v)) {
            if (!["t", "r", "b", "l"].includes(side))
              error(`layout.padding.${side}: t, r, b or l`);
            dimension(n, `layout.padding.${side}`, 2e3);
          }
        else
          dimension(v, "layout.padding", 2e3);
      } else
        error(`layout: unknown key ${k}`);
    }
    if (algorithm === "grid" && layout.columns === void 0)
      error("layout.columns (1…12) required: the cells of a grid row");
  }
  const slots = o.slots && typeof o.slots === "object" && !Array.isArray(o.slots) ? o.slots : null;
  if (!slots)
    error("slots { <name>: { accepts?, min?, max?, placement? } } required");
  else {
    if (Object.keys(slots).length > 16)
      error("at most 16 slots");
    for (const [name, raw] of Object.entries(slots)) {
      const at = `slots.${name}`;
      if (!BINDING.test(name))
        error(`${at}: a slot name is [a-z][a-z0-9_]{0,31}`);
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        error(`${at} must be an object`);
        continue;
      }
      const slot = raw;
      for (const [k, v] of Object.entries(slot)) {
        if (k === "accepts") {
          if (!Array.isArray(v) || v.length === 0 || v.length > 32) {
            error(`${at}.accepts: 1…32 entries (cell:<ident>, a view type, container)`);
            continue;
          }
          for (const a of v) {
            if (typeof a === "string" && a.startsWith("cell:")) {
              if (!IDENT.test(a.slice(5)) || encoder.encode(a.slice(5)).length > 128)
                error(`${at}.accepts ${JSON.stringify(a)}: cell:<author_did>#<name>`);
            } else if (a !== "container" && !(typeof a === "string" && NAME.test(a)))
              error(`${at}.accepts ${JSON.stringify(a)}: cell:<ident>, a view type or container`);
          }
        } else if (k === "min") {
          if (!Number.isInteger(v) || v < 0 || v > 64)
            error(`${at}.min: an integer in [0, 64]`);
        } else if (k === "max") {
          if (!Number.isInteger(v) || v < 1 || v > 1e3)
            error(`${at}.max: an integer in [1, 1000]`);
        } else if (k === "placement") {
          if (v !== "stack" && v !== "top" && v !== "bottom" && v !== "free")
            error(`${at}.placement: stack, top, bottom or free`);
          else if (algorithm === "fixed" && v !== "free")
            error(`${at}.placement: a fixed layout keeps every child where it is (free)`);
          else if (algorithm === "grid" && v !== "stack")
            error(`${at}.placement: a grid fills its cells with the slots' children in slot order (stack)`);
        } else if (k === "title") {
          if (typeof v !== "string" || v.length > 256)
            error(`${at}.title: at most 256 characters`);
        } else if (k === "visible") {
          if (before4) {
            error(`${at}.visible ${V4_HINT}`);
            continue;
          }
          const vis = v;
          if (!isRecord(vis) || vis.from !== "first_open" || Object.keys(vis).some((x) => x !== "from" && x !== "for_ms"))
            error(`${at}.visible: { from: "first_open", for_ms }`);
          else if (typeof vis.for_ms === "string")
            placeholders(vis.for_ms, `${at}.visible.for_ms`);
          else if (!Number.isInteger(vis.for_ms) || vis.for_ms < 1 || vis.for_ms > 366 * 864e5)
            error(`${at}.visible.for_ms: milliseconds (≤ a year) or {{config.<key>}}`);
        } else
          error(`${at}: unknown key ${k}`);
      }
      if (Number.isInteger(slot.min) && Number.isInteger(slot.max) && slot.min > slot.max)
        error(`${at}: min exceeds max`);
    }
  }
  const chrome = o.chrome;
  if (chrome !== void 0) {
    if (!chrome || typeof chrome !== "object" || Array.isArray(chrome))
      error("chrome must be an object");
    else
      for (const [k, v] of Object.entries(chrome)) {
        const at = `chrome.${k}`;
        if (k === "background" || k === "border") {
          if (typeof v === "string" && v.length <= 64)
            placeholders(v, at);
          else
            error(`${at}: a colour (≤ 64 characters) or {{config.<key>}}`);
        } else if (k === "radius")
          dimension(v, at, 200);
        else if (k === "empty") {
          if (typeof v === "string" && v.length <= 1e3)
            placeholders(v, at);
          else
            error(`${at}: a text of at most 1000 characters`);
        } else if (k === "title") {
          const t = v;
          if (!t || typeof t !== "object" || Array.isArray(t)) {
            error(`${at}: { text, slot? }`);
            continue;
          }
          for (const [tk, tv] of Object.entries(t)) {
            if (tk === "text") {
              if (typeof tv === "string" && tv.length <= 256)
                placeholders(tv, "chrome.title.text");
              else
                error("chrome.title.text: at most 256 characters");
            } else if (tk === "slot") {
              if (typeof tv !== "string" || !slots || !(tv in slots))
                error(`chrome.title.slot ${JSON.stringify(tv)}: a slot of this composition`);
            } else
              error(`chrome.title: unknown key ${tk}`);
          }
          if (typeof t.text !== "string")
            error("chrome.title.text required");
        } else
          error(`chrome: unknown key ${k} (background, radius, border, title, empty)`);
      }
  }
  if (o.events !== void 0) {
    if (context.manifestVersion !== void 0 && context.manifestVersion < 3)
      error(`events ${V3_HINT}`);
    if (!isRecord(o.events))
      error("events must be an object { <name>: { from: { slot, event }, title?, description? } }");
    else {
      if (Object.keys(o.events).length > 16)
        error("events: at most 16");
      for (const [name, raw] of Object.entries(o.events)) {
        const at = `events.${name}`;
        if (!BINDING.test(name))
          error(`${at}: an event name is [a-z][a-z0-9_]{0,31}`);
        if (!isRecord(raw)) {
          error(`${at} must be an object { from: { slot, event }, title?, description? }`);
          continue;
        }
        for (const [k, v] of Object.entries(raw)) {
          if (k === "title") {
            if (typeof v !== "string" || v.length > 256)
              error(`${at}.title: at most 256 characters`);
          } else if (k === "description") {
            if (typeof v !== "string" || v.length > 4e3)
              error(`${at}.description: at most 4000 characters`);
          } else if (k === "on") {
            const list2 = Array.isArray(v) ? v : [v];
            if (before4)
              error(`${at}.on ${V4_HINT}`);
            else if (list2.length === 0 || list2.length > 4 || list2.some((h) => !isRecord(h) || !["write", "wish", "open", "notify"].includes(String(h.kind))))
              error(`${at}.on: a handler (write, wish, open, notify) or 1…4 of them`);
          } else if (k !== "from")
            error(`${at}: unknown key ${k} (from, title, description, on)`);
        }
        const from = raw.from;
        if (!isRecord(from)) {
          error(`${at}.from { slot, event } required: the child event it re-raises`);
          continue;
        }
        if (from.projection !== void 0) {
          if (before4) {
            error(`${at}.from.projection ${V4_HINT}`);
            continue;
          }
          const projections = isRecord(o.projections) ? o.projections : {};
          if (typeof from.projection !== "string" || !(from.projection in projections))
            error(`${at}.from.projection ${JSON.stringify(from.projection)}: a projection of this composition`);
          if (from.role !== void 0 && !(typeof from.role === "string" && BINDING.test(from.role)))
            error(`${at}.from.role: a role name of its template`);
          for (const k of Object.keys(from))
            if (k !== "projection" && k !== "role")
              error(`${at}.from: unknown key ${k} (projection, role)`);
          continue;
        }
        for (const k of Object.keys(from))
          if (k !== "slot" && k !== "event")
            error(`${at}.from: unknown key ${k} (slot, event)`);
        const event = typeof from.event === "string" && BINDING.test(from.event) ? from.event : void 0;
        if (!event)
          error(`${at}.from.event: an event name [a-z][a-z0-9_]{0,31}`);
        const slot = typeof from.slot === "string" && slots ? slots[from.slot] : void 0;
        if (!isRecord(slot)) {
          error(`${at}.from.slot ${JSON.stringify(from.slot)}: a slot of this composition`);
          continue;
        }
        if (!event)
          continue;
        const cells = (Array.isArray(slot.accepts) ? slot.accepts : []).filter((a) => typeof a === "string" && a.startsWith("cell:")).map((a) => a.slice(5));
        if (cells.length === 0) {
          error(`${at}: slot ${from.slot} accepts no cell:<ident>, so no control there declares ${event}`, "EVENT_UNDECLARED");
          continue;
        }
        const declared = cells.map((ident) => {
          var _a;
          return (_a = context.cellEvents) == null ? void 0 : _a.call(context, ident);
        });
        if (declared.every((names) => names !== void 0 && !names.includes(event)))
          error(`${at}: no control slot ${from.slot} accepts (${cells.join(", ")}) declares the event ${event}`, "EVENT_UNDECLARED");
      }
    }
  }
  if (o.projections !== void 0 && !before4) {
    if (!isRecord(o.projections) || Object.keys(o.projections).length > 8)
      error("projections: at most 8 of name → { source, template, layout }");
    else
      for (const [name, raw] of Object.entries(o.projections)) {
        const at = `projections.${name}`;
        if (!BINDING.test(name))
          error(`${at}: a projection name is [a-z][a-z0-9_]{0,31}`);
        if (!isRecord(raw)) {
          error(`${at} must be an object`);
          continue;
        }
        for (const k of Object.keys(raw))
          if (!["source", "mark", "template", "layout", "placement", "max_items"].includes(k))
            error(`${at}: unknown key ${k} (source, mark, template, layout, placement, max_items)`);
        const src = raw.source;
        const kind = isRecord(src) ? src.kind : void 0;
        if (!isRecord(src) || !["records", "members", "counts", "viewer"].includes(String(kind)) || kind !== "viewer" && typeof src.binding !== "string" || kind === "counts" && typeof src.field !== "string") {
          error(`${at}.source: { kind: records | members | counts | viewer, binding (a binding name), field? (counts) }`);
        }
        const nodes = isRecord(raw.template) && Array.isArray(raw.template.nodes) ? raw.template.nodes : null;
        if (!nodes || nodes.length === 0 || nodes.length > 32)
          error(`${at}.template: { nodes: [1…32 of { id, view: label | shape | asset, box?, config?, when?, role? }] }`);
        else
          nodes.forEach((n, i) => {
            if (!isRecord(n) || typeof n.id !== "string" || !BINDING.test(n.id))
              error(`${at}.template.nodes[${i}].id: a name [a-z][a-z0-9_]{0,31}`);
            else if (!["label", "shape", "asset"].includes(String(n.view)))
              error(`${at}.template.nodes[${i}].view: label, shape or asset`);
          });
        const lay = raw.layout;
        if (!isRecord(lay) || lay.algorithm !== "list" && lay.algorithm !== "grid" || !isRecord(lay.item) || lay.item.h === void 0)
          error(`${at}.layout: { algorithm: list | grid, columns? (grid), gap?, item: { w?, h } }`);
        else if (lay.algorithm === "grid" && lay.columns === void 0)
          error(`${at}.layout.columns required (grid)`);
        if (raw.placement !== void 0 && !["top", "stack", "bottom"].includes(String(raw.placement)))
          error(`${at}.placement: top, stack or bottom`);
      }
  }
  if (o.media !== void 0 && !before4) {
    const m = o.media;
    if (!isRecord(m) || typeof m.slot !== "string" || !slots || !(m.slot in slots) || typeof m.anchor !== "string" || Object.keys(props).length > 0 && !(m.anchor in props)) {
      error("media: { slot (a slot of this composition), anchor (a config property), loop? (a config property) }");
    }
  }
  return out;
}
function checkComponent(text, fileNames, readText, cellEvents) {
  const out = [];
  const f = AIWS_COMPONENT_FILE;
  const error = (message) => out.push({ file: f, severity: "error", message });
  let c;
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      error("must be a JSON object");
      return out;
    }
    c = parsed;
  } catch (e) {
    error(e instanceof Error ? e.message : String(e));
    return out;
  }
  for (const k of Object.keys(c))
    if (!COMPONENT_KEYS.includes(k))
      error(`unknown key ${k}`);
  const mv = c.manifest_version;
  const version = typeof mv === "number" && Number.isInteger(mv) && mv >= 1 ? mv : 0;
  if (c.actions !== void 0) {
    if (version > 0 && version < 4)
      error(`actions ${V4_HINT}`);
    else if (!Array.isArray(c.actions) || c.actions.length > 16)
      error("actions: at most 16 of { id, title, icon?, modes?, needs?, run }");
    else
      c.actions.forEach((a, i) => {
        if (!isRecord(a) || typeof a.id !== "string" || !BINDING.test(a.id) || typeof a.title !== "string" || !a.title)
          error(`actions[${i}]: { id, title, run } (id a name [a-z][a-z0-9_]{0,31})`);
        else {
          const run = Array.isArray(a.run) ? a.run : [a.run];
          if (run.length === 0 || run.length > 4 || run.some((h) => !isRecord(h) || !["write", "wish", "open", "notify", "config", "forward"].includes(String(h.kind))))
            error(`actions[${i}].run: a handler (write, wish, open, notify, config, forward) or 1…4 of them`);
        }
      });
  }
  if (!version)
    error(`manifest_version (1…${AIWS_MANIFEST_VERSION}) required`);
  else if (version > AIWS_MANIFEST_VERSION)
    error(`manifest_version ${mv} is newer than this client reads (${AIWS_MANIFEST_VERSION})`);
  const before3 = version > 0 && version < 3;
  const ident = c.ident;
  let self = "";
  if (!ident || typeof ident !== "object")
    error("ident { author_did, name } required");
  else {
    if (typeof ident.author_did !== "string" || !DID.test(ident.author_did))
      error("ident.author_did must be a DID (did:<method>:<id>)");
    if (typeof ident.name !== "string" || !NAME.test(ident.name))
      error("ident.name must be [a-z0-9][a-z0-9._-]{0,63}");
    if (typeof ident.author_did === "string" && typeof ident.name === "string") {
      self = `${ident.author_did}#${ident.name}`;
      if (encoder.encode(self).length > 128)
        error("an identity is at most 128 bytes");
    }
  }
  const composite = c.kind === "composite";
  if (c.kind !== "declarative" && c.kind !== "html" && !composite)
    error("kind must be declarative, html or composite");
  if (composite && version === 1)
    error(`kind composite ${V2_HINT}`);
  if (composite) {
    for (const k of ["accepts", "allow_no_source"])
      if (c[k] !== void 0)
        error(`${k}: a composite is a container of Blocks, not a Cell showing data`);
  }
  if (typeof c.title !== "string" || !c.title || c.title.length > 256)
    error("title: 1…256 characters");
  if (c.config_schema !== void 0) {
    const p = [];
    schemaProblems(c.config_schema, "config_schema", p);
    p.forEach(error);
  }
  if (c.bindings !== void 0) {
    if (!c.bindings || typeof c.bindings !== "object")
      error("bindings must be an object");
    else
      for (const [n, d] of Object.entries(c.bindings)) {
        if (!BINDING.test(n) || n === "props")
          error(`binding name ${n}: [a-z][a-z0-9_]{0,31}, not props`);
        if (!isRecord(d)) {
          error(`binding ${n} must be an object`);
          continue;
        }
        for (const k of Object.keys(d))
          if (!["accepts", "required", "many", "schema_id", "title", "description"].includes(k))
            error(`binding ${n}: unknown key ${k}`);
        if (d.many !== void 0 && typeof d.many !== "boolean")
          error(`binding ${n}.many: true or false`);
        if (d.schema_id !== void 0 && (typeof d.schema_id !== "string" || !d.schema_id || d.schema_id.length > 128))
          error(`binding ${n}.schema_id: a schema id such as buckyos.todo@1`);
      }
  }
  if (c.outputs !== void 0) {
    if (version > 0 && version < 5)
      error(`outputs ${V5_HINT}`);
    else if (c.kind !== "html")
      error("outputs: an HTML control answers them (aiws.on('output'))");
    else
      outputProblems(c.outputs).forEach(error);
  }
  if (c.on_bind !== void 0 || c.on_init_control !== void 0) {
    if (version > 0 && version < 5)
      error(`on_bind / on_init_control ${V5_HINT}`);
    else if (c.kind === "html") {
      for (const [k, ev] of [["on_bind", "bind"], ["on_init_control", "init_control"]]) {
        if (c[k] !== void 0 && c[k] !== "script")
          error(`${k}: an HTML control writes "script" (its behavior.js handles aiws.on('${ev}'))`);
      }
      if (!(typeof c.host_api === "number" && c.host_api >= 5))
        error(`on_bind / on_init_control "script": aiws.on('bind') / aiws.on('init_control') need host_api 5`);
    } else if (c.kind !== "composite")
      error('on_bind / on_init_control: declared steps are for a composite, "script" for an HTML control');
    else {
      const actionIds = Array.isArray(c.actions) ? c.actions.filter(isRecord).map((a) => String(a.id)) : [];
      checkBindSteps(c.on_bind, c.on_init_control, isRecord(c.bindings) ? c.bindings : {}, actionIds).forEach(error);
    }
  }
  if (c.deps !== void 0) {
    if (!Array.isArray(c.deps) || c.deps.length > 32)
      error("deps: at most 32 identities <author_did>#<name>");
    else if (c.deps.length > 0 && version === 1)
      error(`deps ${V2_HINT}`);
    else {
      const seen = /* @__PURE__ */ new Set();
      for (const d of c.deps) {
        if (typeof d !== "string" || !IDENT.test(d))
          error(`deps: ${JSON.stringify(d)} is not an identity <author_did>#<name>`);
        else if (d === self)
          error("deps: a control cannot depend on itself");
        else if (seen.has(d))
          error(`deps lists ${d} twice`);
        seen.add(String(d));
      }
    }
  }
  let events = [];
  if (c.events !== void 0) {
    if (composite)
      error("events: a composite declares its events in composition.json (events.<name>.from re-raises an event of a child)");
    else if (before3)
      error(`events ${V3_HINT}`);
    else {
      const p = [];
      eventProblems(c.events, p);
      p.forEach(error);
    }
    if (!composite && isRecord(c.events))
      events = Object.keys(c.events);
  }
  const has = (n) => typeof n === "string" && fileNames.includes(n);
  const named = /* @__PURE__ */ new Set([f]);
  if (c.kind === "html") {
    const e = c.entry;
    if (!e || typeof e !== "object" || typeof e.html !== "string")
      error("entry must be { html, css?, js? }");
    else
      for (const [k, n] of Object.entries(e)) {
        if (!has(n))
          error(`entry.${k} ${JSON.stringify(n)} is not in the directory`);
        else
          named.add(String(n));
      }
    if (c.host_api !== void 0 && (!Number.isInteger(c.host_api) || Number(c.host_api) < 2 || Number(c.host_api) > AIWS_HTML_API_VERSION))
      error(`host_api: the HTML Block host speaks API 2 to ${AIWS_HTML_API_VERSION}`);
    else if (typeof c.host_api === "number" && c.host_api >= 5 && version < 5)
      error(`host_api ${c.host_api} ${V5_HINT}`);
    else if (c.host_api === 4 && version < 4)
      error(`host_api 4 ${V4_HINT}`);
    else if (c.host_api === 3 && before3)
      error(`host_api 3 ${V3_HINT}`);
    if (events.length > 0 && !(typeof c.host_api === "number" && c.host_api >= 3))
      out.push({ file: f, severity: "warning", message: "events: an HTML control raises them with aiws.emit, which is host API 3 (set host_api to 3 or later)" });
  } else if (c.kind === "declarative" || composite) {
    if (!has(c.entry))
      error(`entry ${JSON.stringify(c.entry)} is not in the directory`);
    else {
      named.add(String(c.entry));
      const entryText = readText == null ? void 0 : readText(String(c.entry));
      const manifestVersion = version || void 0;
      if (entryText !== void 0 && composite)
        out.push(...checkComposition(entryText, c.config_schema, String(c.entry), { manifestVersion, cellEvents }));
      else if (entryText !== void 0)
        out.push(...checkDeclarative(entryText, { bindings: c.bindings, events, configSchema: c.config_schema, manifestVersion }, String(c.entry)));
    }
    if (composite && c.host_api !== void 0)
      error("host_api: a composite runs no code of its own (its layout and chrome are the host's)");
    if (!composite && c.host_api !== void 0 && c.host_api !== AIWS_DECLARATIVE_API_VERSION)
      error(`host_api: the declarative interpreter is version ${AIWS_DECLARATIVE_API_VERSION}`);
  }
  for (const a of Array.isArray(c.assets) ? c.assets : []) {
    if (!has(a))
      error(`asset ${JSON.stringify(a)} is not in the directory`);
    else
      named.add(String(a));
  }
  if (c.agent !== void 0) {
    if (!has(c.agent))
      error(`agent ${JSON.stringify(c.agent)} is not in the directory`);
    else
      named.add(String(c.agent));
  }
  for (const n of fileNames) {
    if (!isSourcePath(n))
      out.push({ file: n, severity: "error", message: "a file of a source directory: a relative path whose parts do not start with '.'" });
    else if (!named.has(n))
      out.push({ file: n, severity: "warning", message: "not named by component.json: kept in the source snapshot only" });
  }
  return out;
}
function slotCells(composition) {
  const out = /* @__PURE__ */ new Set();
  for (const slot of Object.values(composition.slots ?? {}))
    for (const a of slot.accepts ?? [])
      if (a.startsWith("cell:"))
        out.add(a.slice(5));
  return [...out].sort();
}
function compatManifest(value) {
  var _a;
  if (!value || typeof value !== "object")
    throw new AiwsSourceError([{ file: AIWS_MANIFEST_FILE, severity: "error", message: "must be a JSON object" }]);
  const m = value;
  const version = m.manifest_version;
  if (typeof version !== "number" || version < 1)
    throw new AiwsSourceError([{ file: AIWS_MANIFEST_FILE, severity: "error", message: "manifest_version required" }]);
  if (version > AIWS_MANIFEST_VERSION)
    throw new AiwsSourceError([{ file: AIWS_MANIFEST_FILE, severity: "error", message: `manifest_version ${version} needs a newer client (this one reads ${AIWS_MANIFEST_VERSION})` }]);
  if (m.purpose !== "aiws")
    throw new AiwsSourceError([{ file: AIWS_MANIFEST_FILE, severity: "error", message: "purpose must be aiws" }]);
  if (!Array.isArray(m.controls))
    throw new AiwsSourceError([{ file: AIWS_MANIFEST_FILE, severity: "error", message: "controls must be an array" }]);
  for (const [kind, supported] of Object.entries({ html: AIWS_HTML_API_VERSION, declarative: AIWS_DECLARATIVE_API_VERSION })) {
    const api = (_a = m.host_api) == null ? void 0 : _a[kind];
    if (typeof api === "number" && api > supported)
      throw new AiwsSourceError([{ file: AIWS_MANIFEST_FILE, severity: "error", message: `${kind} host_api ${api} needs a newer client (this one reads ${supported})` }]);
  }
  return { manifest_version: version, purpose: "aiws", host_api: m.host_api ?? {}, controls: m.controls, workspace_templates: Array.isArray(m.workspace_templates) ? m.workspace_templates : [] };
}
const TEMPLATE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const AIWS_TEMPLATE_META_BYTES = 4096;
function templateDir(id) {
  return `templates/${id}/`;
}
async function aiwsTemplateDigest(files, id) {
  const dir = templateDir(id);
  const own = [];
  for (const [path, bytes] of files)
    if (path.startsWith(dir))
      own.push([path.slice(dir.length), bytes]);
  return aiwsContentDigest(own);
}
function templateProblems(t, controls) {
  if (!isRecord(t))
    return ["a template is an object { id, title, snapshot, digest, requires, description?, params?, reset?, meta? }"];
  const out = [];
  for (const k of Object.keys(t))
    if (!["id", "title", "description", "snapshot", "digest", "requires", "params", "reset", "meta", "category", "data"].includes(k))
      out.push(`unknown key ${k}`);
  if (t.data !== void 0) {
    if (t.category !== "workspace")
      out.push("data: only a workspace template takes data");
    if (!isRecord(t.data) || typeof t.data.schema !== "string" || !/^https:\/\/[^\s#]+$/.test(t.data.schema))
      out.push("data: { schema: <https URL of a schema document>, schema_obj_id?, wizard?, bindings? }");
    else
      for (const k of Object.keys(t.data))
        if (!["schema", "schema_obj_id", "wizard", "bindings"].includes(k))
          out.push(`data: unknown key ${k}`);
  }
  if (t.category !== void 0 && !["workspace", "canvas", "paper"].includes(t.category))
    out.push("category: workspace, canvas or paper");
  if (t.meta !== void 0 && (!isRecord(t.meta) || encoder.encode(JSON.stringify(t.meta)).length > AIWS_TEMPLATE_META_BYTES))
    out.push(`meta: a JSON object of at most ${AIWS_TEMPLATE_META_BYTES} bytes (its JSON text)`);
  if (typeof t.id !== "string" || !TEMPLATE_ID.test(t.id))
    out.push("id: [a-z0-9][a-z0-9-]{0,63}");
  else if (t.snapshot !== `${templateDir(t.id)}snapshot.json`)
    out.push(`snapshot must be ${templateDir(t.id)}snapshot.json`);
  if (typeof t.title !== "string" || !t.title || t.title.length > 256)
    out.push("title: 1…256 characters");
  if (t.description !== void 0 && (typeof t.description !== "string" || t.description.length > 4e3))
    out.push("description: at most 4000 characters");
  if (typeof t.digest !== "string" || !/^sha256:[0-9a-f]{64}$/.test(t.digest))
    out.push("digest: sha256:<64 hex digits>");
  const requires = t.requires;
  if (!isRecord(requires))
    out.push("requires { host_api?, controls } required");
  else {
    for (const k of Object.keys(requires))
      if (k !== "host_api" && k !== "controls")
        out.push(`requires: unknown key ${k}`);
    if (requires.host_api !== void 0) {
      if (!isRecord(requires.host_api))
        out.push("requires.host_api must be an object { html?, declarative? }");
      else
        for (const [k, v] of Object.entries(requires.host_api))
          if (k !== "html" && k !== "declarative" || !Number.isInteger(v) || v < 1)
            out.push(`requires.host_api.${k}: html or declarative, a positive integer`);
    }
    if (!Array.isArray(requires.controls) || requires.controls.length > 256)
      out.push("requires.controls: at most 256 identities");
    else {
      const seen = /* @__PURE__ */ new Set();
      for (const ident of requires.controls) {
        if (typeof ident !== "string" || !controls.has(ident))
          out.push(`requires.controls: ${JSON.stringify(ident)} is not a control of this manifest`);
        else if (seen.has(ident))
          out.push(`requires.controls lists ${ident} twice`);
        seen.add(ident);
      }
    }
  }
  if (t.params !== void 0) {
    if (!isRecord(t.params) || Object.keys(t.params).length > 32)
      out.push("params: an object of at most 32 { type, title?, default? }");
    else
      for (const [name, p] of Object.entries(t.params)) {
        const at = `params.${name}`;
        if (!BINDING.test(name))
          out.push(`${at}: a param name is [a-z][a-z0-9_]{0,31}`);
        if (!isRecord(p)) {
          out.push(`${at} must be an object { type, title?, default? }`);
          continue;
        }
        for (const [k, v] of Object.entries(p)) {
          if (k === "type") {
            if (v !== "string" && v !== "number" && v !== "boolean")
              out.push(`${at}.type: string, number or boolean`);
          } else if (k === "title") {
            if (typeof v !== "string" || v.length > 256)
              out.push(`${at}.title: at most 256 characters`);
          } else if (k === "default") {
            if (!["string", "number", "boolean"].includes(typeof v))
              out.push(`${at}.default: a string, number or boolean`);
          } else
            out.push(`${at}: unknown key ${k} (type, title, default)`);
        }
        if (p.type === void 0)
          out.push(`${at}.type required`);
      }
  }
  if (t.reset !== void 0) {
    const tables = isRecord(t.reset) ? t.reset.tables : void 0;
    if (!isRecord(t.reset) || Object.keys(t.reset).some((k) => k !== "tables"))
      out.push("reset: { tables }");
    else if (tables !== void 0 && (!Array.isArray(tables) || tables.length > 64 || new Set(tables).size !== tables.length || tables.some((x) => typeof x !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(x))))
      out.push("reset.tables: at most 64 distinct table ids");
  }
  return out;
}
async function verifyBundle(files) {
  var _a, _b;
  const raw = files.get(AIWS_MANIFEST_FILE);
  if (!raw)
    throw new AiwsSourceError([{ file: AIWS_MANIFEST_FILE, severity: "error", message: "missing" }]);
  let parsed;
  try {
    parsed = JSON.parse(decoder.decode(raw));
  } catch (e) {
    throw new AiwsSourceError([{ file: AIWS_MANIFEST_FILE, severity: "error", message: String(e) }]);
  }
  const manifest = compatManifest(parsed);
  const diagnostics = [];
  const templates = manifest.workspace_templates;
  if (templates.length > 0 && manifest.manifest_version < 3)
    diagnostics.push({ file: AIWS_MANIFEST_FILE, severity: "error", message: `Workspace templates need manifest_version 3 (raise it in ${AIWS_MANIFEST_FILE})` });
  if (templates.length > 32)
    diagnostics.push({ file: AIWS_MANIFEST_FILE, severity: "error", message: "at most 32 Workspace templates" });
  if (manifest.controls.length === 0 && templates.length === 0)
    diagnostics.push({ file: AIWS_MANIFEST_FILE, severity: "error", message: "lists no control" });
  const declared = /* @__PURE__ */ new Map();
  for (const c of manifest.controls) {
    const component = typeof c.dir === "string" ? files.get(`${c.dir}${AIWS_COMPONENT_FILE}`) : void 0;
    try {
      const comp = component ? JSON.parse(decoder.decode(component)) : void 0;
      if (isRecord(comp))
        declared.set(c.ident, isRecord(comp.events) ? Object.keys(comp.events) : []);
    } catch {
    }
  }
  const dirs = /* @__PURE__ */ new Set();
  for (const c of manifest.controls) {
    if (typeof c.dir !== "string" || !/^controls\/[a-z0-9][a-z0-9._-]{0,70}\/$/.test(c.dir) || dirs.has(c.dir)) {
      diagnostics.push({ file: AIWS_MANIFEST_FILE, severity: "error", message: `control ${c.ident}: bad or repeated dir` });
      continue;
    }
    dirs.add(c.dir);
    const own = [...files].filter(([p]) => p.startsWith(c.dir)).map(([p, b]) => [p.slice(c.dir.length), b]);
    if (await aiwsContentDigest(own) !== c.digest)
      diagnostics.push({ file: c.dir, severity: "error", message: "the files do not match the manifest digest" });
    const component = own.find(([n]) => n === AIWS_COMPONENT_FILE);
    if (!component) {
      diagnostics.push({ file: `${c.dir}${AIWS_COMPONENT_FILE}`, severity: "error", message: "missing" });
      continue;
    }
    const text = (name) => {
      const hit = own.find(([n]) => n === name);
      return hit ? decoder.decode(hit[1]) : void 0;
    };
    for (const d of checkComponent(decoder.decode(component[1]), own.map(([n]) => n), text, (ident) => declared.get(ident)))
      diagnostics.push({ ...d, file: `${c.dir}${d.file}` });
    try {
      const comp = JSON.parse(decoder.decode(component[1]));
      if (`${(_a = comp.ident) == null ? void 0 : _a.author_did}#${(_b = comp.ident) == null ? void 0 : _b.name}` !== c.ident || comp.kind !== c.kind)
        diagnostics.push({ file: c.dir, severity: "error", message: "ident and kind must match its component.json" });
      if (JSON.stringify([...comp.deps ?? []].sort()) !== JSON.stringify([...c.deps ?? []].sort()))
        diagnostics.push({ file: c.dir, severity: "error", message: "deps must match its component.json" });
    } catch {
    }
  }
  const idents = new Set(manifest.controls.map((c) => c.ident));
  for (const c of manifest.controls)
    for (const d of c.deps ?? [])
      if (!idents.has(d))
        diagnostics.push({ file: AIWS_MANIFEST_FILE, severity: "error", message: `${c.ident} depends on ${d}, which the bundle does not carry` });
  for (const [i, t] of templates.entries()) {
    const label2 = isRecord(t) && typeof t.id === "string" ? `template ${t.id}` : `workspace_templates[${i}]`;
    for (const p of templateProblems(t, idents))
      diagnostics.push({ file: AIWS_MANIFEST_FILE, severity: "error", message: `${label2}: ${p}` });
    if (isRecord(t) && t.category === void 0 !== manifest.manifest_version < 6)
      diagnostics.push({ file: AIWS_MANIFEST_FILE, severity: "error", message: `${label2}: category (workspace, canvas or paper) is required from manifest_version 6 and unknown before it` });
    if (isRecord(t) && t.data !== void 0 && manifest.manifest_version < 7)
      diagnostics.push({ file: AIWS_MANIFEST_FILE, severity: "error", message: `${label2}: data needs manifest_version 7` });
    if (!isRecord(t) || typeof t.id !== "string" || !TEMPLATE_ID.test(t.id))
      continue;
    const dir = templateDir(t.id);
    if (dirs.has(dir)) {
      diagnostics.push({ file: AIWS_MANIFEST_FILE, severity: "error", message: `${label2} is listed twice` });
      continue;
    }
    dirs.add(dir);
    const snapshot = files.get(`${dir}snapshot.json`);
    let format;
    try {
      format = snapshot ? JSON.parse(decoder.decode(snapshot)).format : void 0;
    } catch {
      format = void 0;
    }
    if (!snapshot)
      diagnostics.push({ file: `${dir}snapshot.json`, severity: "error", message: "missing" });
    else if (format !== AIWS_TEMPLATE_FORMAT)
      diagnostics.push({ file: `${dir}snapshot.json`, severity: "error", message: `not a template snapshot (format ${AIWS_TEMPLATE_FORMAT})` });
    if (await aiwsTemplateDigest(files, t.id) !== t.digest)
      diagnostics.push({ file: dir, severity: "error", message: "the files do not match the template digest" });
  }
  for (const p of files.keys())
    if (p !== AIWS_MANIFEST_FILE && ![...dirs].some((d) => p.startsWith(d)))
      diagnostics.push({ file: p, severity: "error", message: "belongs to no control or template of the manifest" });
  return { manifest, diagnostics };
}
async function exportBundle(client, workspaceId, entityIds, fetchAsset) {
  const r = await client.extExport(workspaceId, entityIds, "package");
  const files = /* @__PURE__ */ new Map();
  files.set(AIWS_MANIFEST_FILE, encoder.encode(`${JSON.stringify(r.manifest, null, 2)}
`));
  for (const f of r.files)
    files.set(f.path, f.text !== void 0 ? encoder.encode(f.text) : await fetchAsset(workspaceId, String(f.obj_id)));
  return { manifest: compatManifest(r.manifest), files, controls: r.controls };
}
async function child(nfsp, folder, name) {
  const glob = /[*?[\]\\]/.test(name) ? void 0 : name;
  const page = await nfsp.list(typeof folder === "string" ? folder : { ref: folder }, { limit: glob ? 10 : 1e3, ...glob ? { filter: { name_glob: glob } } : {} }, ["base", "ident"]);
  return page.entries.find((e) => e.name === name);
}
async function ensureFolder(nfsp, path) {
  const parts = path.split("/").filter(Boolean);
  if (parts.length === 0)
    throw new Error(`not a folder path: ${path}`);
  let ref = (await nfsp.stat(`/${parts[0]}`)).ref;
  for (const name of parts.slice(1)) {
    const hit = await child(nfsp, ref, name);
    if (hit && hit.target.kind !== "dir")
      throw new AiwsSourceError([{ file: name, severity: "error", message: `${name} in ${path} is not a folder` }]);
    ref = hit ? hit.target.ref : (await nfsp.mkdir({ ref }, name)).ref;
  }
  return ref;
}
async function findFolder(nfsp, path) {
  const parts = path.split("/").filter(Boolean);
  if (parts.length === 0)
    return null;
  let ref = (await nfsp.stat(`/${parts[0]}`)).ref;
  for (const name of parts.slice(1)) {
    const hit = await child(nfsp, ref, name);
    if (!hit || hit.target.kind !== "dir")
      return null;
    ref = hit.target.ref;
  }
  return ref;
}
async function hasControlSource(nfsp, dir) {
  const ref = await findFolder(nfsp, dir);
  return ref !== null && await child(nfsp, ref, AIWS_COMPONENT_FILE) !== void 0;
}
async function writeHomeFile(nfsp, dir, name, bytes) {
  const ref = typeof dir === "string" ? await ensureFolder(nfsp, dir) : dir;
  await nfsp.uploadFile(ref, name, bytes, { overwrite: true });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function collectSources(nfsp, dir) {
  const out = [];
  const problems = [];
  const walk = async (folder, prefix, depth) => {
    var _a, _b, _c;
    let cursor;
    do {
      const page = await nfsp.list(typeof folder === "string" ? folder : { ref: folder }, { limit: 500, ...cursor ? { cursor } : {} }, ["base", "ident"]);
      for (const e of page.entries) {
        if (e.name.startsWith("."))
          continue;
        const name = `${prefix}${e.name}`;
        if (e.target.kind === "dir") {
          if (depth >= 8)
            problems.push({ file: name, severity: "error", message: "sub-folders nest at most 8 levels" });
          else
            await walk(e.target.ref, `${name}/`, depth + 1);
          continue;
        }
        if (e.target.kind !== "file") {
          problems.push({ file: name, severity: "error", message: "only files and folders belong to a control source" });
          continue;
        }
        const ref = e.target.ref;
        const objId = ref.type === "object" ? ref.obj_id : typeof ((_a = e.target.attrs) == null ? void 0 : _a.obj_id) === "string" ? e.target.attrs.obj_id : void 0;
        out.push({
          name,
          ...objId ? { obj_id: objId } : {},
          ...ref.type === "live" ? { node_id: ref.node_id } : {},
          ...typeof ((_b = e.target.attrs) == null ? void 0 : _b.etag) === "string" ? { etag: e.target.attrs.etag } : {},
          ...typeof ((_c = e.target.attrs) == null ? void 0 : _c.size) === "number" ? { size: e.target.attrs.size } : {}
        });
      }
      cursor = page.truncated ? page.next_cursor : void 0;
    } while (cursor);
  };
  await walk(dir, "", 0);
  if (out.length === 0)
    problems.push({ file: "", severity: "error", message: `${dir} holds no files` });
  if (out.length > AIWS_MAX_SOURCE_FILES)
    problems.push({ file: "", severity: "error", message: `a control holds at most ${AIWS_MAX_SOURCE_FILES} files` });
  if (problems.some((p) => p.severity === "error"))
    throw new AiwsSourceError(problems);
  return out.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}
async function writeSourceFile(nfsp, dir, name, bytes) {
  const cut2 = name.lastIndexOf("/");
  await writeHomeFile(nfsp, cut2 < 0 ? dir : joinPath(dir, name.slice(0, cut2)), cut2 < 0 ? name : name.slice(cut2 + 1), bytes);
}
async function sourcesDigest(nfsp, files) {
  const pairs = [];
  for (const f of files) {
    if (!f.node_id)
      throw new AiwsSourceError([{ file: f.name, severity: "error", message: "the file service did not name this file" }]);
    pairs.push([f.name, new Uint8Array(await (await nfsp.readFile(f.node_id)).arrayBuffer())]);
  }
  return aiwsContentDigest(pairs);
}
async function unbuiltChanges(client, nfsp, workspaceId, defEntityId, dir) {
  var _a;
  if (!await hasControlSource(nfsp, dir))
    return null;
  const home = await sourcesDigest(nfsp, await collectSources(nfsp, dir));
  const r = await client.extExport(workspaceId, [defEntityId], "pull");
  const built = String(((_a = r.controls[0]) == null ? void 0 : _a.digest) ?? "");
  return { changed: home !== built, home, built };
}
async function readBuildState(nfsp, dir) {
  try {
    const entry = await child(nfsp, dir, AIWS_BUILD_STATE_FILE);
    const nodeId = (entry == null ? void 0 : entry.target.ref.type) === "live" ? entry.target.ref.node_id : void 0;
    if (!nodeId)
      return null;
    const response = await nfsp.readFile(nodeId);
    return await response.json();
  } catch {
    return null;
  }
}
async function writeBuildState(nfsp, dir, state) {
  await writeHomeFile(nfsp, dir, AIWS_BUILD_STATE_FILE, encoder.encode(`${JSON.stringify(state, null, 2)}
`));
}
async function buildControl(client, nfsp, workspaceId, dir, opts = {}) {
  const files = await collectSources(nfsp, dir);
  const state = await readBuildState(nfsp, dir);
  const base = state && state.workspace_id === workspaceId ? { def_rev: state.def_rev, dir_rev: state.dir_rev } : void 0;
  const result = await client.extBuild(workspaceId, {
    files: await buildFiles(nfsp, files, opts.upload),
    ...opts.idSeed ? { id_seed: opts.idSeed } : {},
    ...opts.folderId ? { folder_id: opts.folderId } : {},
    ...base ? { expect: base } : {},
    ...opts.force ? { force: true } : {},
    ...opts.dryRun ? { dry_run: true } : {},
    ...opts.migration ? { migration: opts.migration } : {}
  });
  if (!opts.dryRun && typeof result.def_entity_id === "string" && typeof result.def_rev === "number") {
    await writeBuildState(nfsp, dir, { workspace_id: workspaceId, def_entity_id: result.def_entity_id, def_rev: result.def_rev, dir_rev: Number(result.dir_rev ?? 0), ident: String(result.ident ?? ""), at: (/* @__PURE__ */ new Date()).toISOString() });
  }
  return { ...result, files };
}
async function pullControl(client, nfsp, workspaceId, defEntityId, outDir, fetchAsset) {
  const r = await client.extExport(workspaceId, [defEntityId], "pull");
  const control = r.controls[0];
  await ensureFolder(nfsp, outDir);
  for (const f of control.files)
    await writeSourceFile(nfsp, outDir, f.name, f.text !== void 0 ? encoder.encode(f.text) : await fetchAsset(workspaceId, String(f.obj_id)));
  const state = { workspace_id: workspaceId, def_entity_id: control.entity_id, def_rev: control.def_rev, dir_rev: control.dir_rev, ident: control.ident, at: (/* @__PURE__ */ new Date()).toISOString() };
  await writeBuildState(nfsp, outDir, state);
  return { files: control.files.map((f) => f.name), state };
}
async function watchControl(nfsp, dir, onChange, opts = {}) {
  var _a, _b;
  let last = "";
  let timer;
  let running = Promise.resolve();
  const check = () => {
    running = running.then(async () => {
      let files;
      try {
        files = await collectSources(nfsp, dir);
      } catch {
        return;
      }
      const key = sourcesKey(files);
      if (key === last)
        return;
      last = key;
      await onChange(files);
    }).catch(() => void 0);
  };
  const watchToken = async () => {
    const token2 = nfsp.canWatch ? (await nfsp.list(dir, { limit: 1 }, ["base"])).watch_token : void 0;
    if (!token2)
      throw new NfspError({ code: "UNSUPPORTED", message: `changes of ${dir} are not reported by this Zone` }, 501);
    return token2;
  };
  let token = await watchToken();
  check();
  try {
    while (!((_a = opts.signal) == null ? void 0 : _a.aborted)) {
      const stream = nfsp.watch({ tokens: [token], signal: opts.signal });
      try {
        for await (const _ of stream) {
          if (timer)
            clearTimeout(timer);
          timer = setTimeout(check, opts.debounceMs ?? 500);
        }
      } catch (error) {
        if ((_b = opts.signal) == null ? void 0 : _b.aborted)
          break;
        if (error instanceof NfspError && error.code === "UNSUPPORTED")
          throw error;
        await sleep(2e3);
      } finally {
        stream.close();
      }
      token = await watchToken();
    }
  } finally {
    if (timer)
      clearTimeout(timer);
    await running;
  }
}
function controlSkeleton(opts) {
  const title = opts.title ?? opts.name;
  if (opts.kind === "composite") {
    const fixed = opts.algorithm === "fixed";
    const slots = opts.slots ?? { items: { placement: fixed ? "free" : "stack", title: "Items" } };
    const composition = {
      layout: fixed ? { algorithm: "fixed", padding: 12 } : { algorithm: "stack", direction: "column", spacing: "{{config.gap}}", padding: 12 },
      slots,
      chrome: { background: "{{config.background}}", radius: 12, title: { text: "{{config.title}}" }, empty: "Drop Blocks here" }
    };
    const component = {
      manifest_version: AIWS_MANIFEST_VERSION,
      ident: { author_did: opts.authorDid, name: opts.name },
      kind: "composite",
      title,
      description: `${title}: a panel of Blocks`,
      default_size: { w: 320, h: 360 },
      config_schema: { type: "object", properties: {
        title: { type: "string", title: "Title", default: title },
        background: { type: "string", title: "Background", default: "#f6f7fb" },
        gap: { type: "integer", title: "Gap (px)", default: 8, minimum: 0, maximum: 64 }
      } },
      entry: AIWS_COMPOSITION_FILE,
      deps: opts.deps ?? [],
      catalog: { group: "custom", description: `${title}` },
      agent: "AGENT.md"
    };
    const names = Object.keys(slots).map((n) => `\`${n}\``).join(", ");
    return {
      [AIWS_COMPONENT_FILE]: `${JSON.stringify(component, null, 2)}
`,
      [AIWS_COMPOSITION_FILE]: `${JSON.stringify(composition, null, 2)}
`,
      "AGENT.md": `# ${title}

A composite: an instance is a \`buckyos.container { kind: "composite", def_ref }\`; put Blocks under it with \`slot\` set to one of ${names}. Config: \`title\`, \`background\`, \`gap\`.
`
    };
  }
  const base = {
    manifest_version: AIWS_MANIFEST_VERSION,
    ident: { author_did: opts.authorDid, name: opts.name },
    kind: opts.kind ?? "declarative",
    title,
    description: `${title}: a control of this Workspace`,
    accepts: ["buckyos.table-source", "buckyos.record"],
    allow_no_source: true,
    default_size: { w: 260, h: 140 },
    config_schema: { type: "object", properties: { label: { type: "string", title: "Label", default: title } } },
    bindings: { data: { accepts: ["buckyos.table-source"], title: "Data", description: "The table this control summarizes" } },
    catalog: { group: "custom", description: `${title}` },
    agent: "AGENT.md"
  };
  const agent = `# ${title}

Bind \`data\` to a table. Config: \`label\` (text).
`;
  if (opts.kind === "html") {
    const events = { clicked: { title: "Clicked", description: "Raised when someone clicks the button (in run mode)", params: { count: { type: "number", description: "Rows of the bound table" } } } };
    return {
      [AIWS_COMPONENT_FILE]: `${JSON.stringify({ ...base, host_api: AIWS_HTML_API_VERSION, events, entry: { html: "view.html", css: "style.css", js: "behavior.js" } }, null, 2)}
`,
      "view.html": '<div class="card"><div class="label" id="label"></div><div class="value" id="value">—</div><button id="go" type="button">Go</button></div>\n',
      "style.css": ".card{font:14px system-ui;padding:12px}.label{opacity:.7}.value{font-size:28px;font-weight:600}\n",
      "behavior.js": [
        "document.getElementById('label').textContent = (aiws.context.config || {}).label || ''",
        "var count = 0",
        "if (aiws.bindings.data) aiws.input('data').rows().then(function (rows) { count = rows.length; document.getElementById('value').textContent = String(count) })",
        "// the public event of component.json: an instance binds handlers to it in its `on` (host API 3)",
        "document.getElementById('go').addEventListener('click', function () { aiws.emit('clicked', { count: count }) })",
        ""
      ].join("\n"),
      "AGENT.md": `${agent}Event: \`clicked\` (\`count\`), raised by its button; bind handlers to it in the instance's \`on\`.
`
    };
  }
  return {
    [AIWS_COMPONENT_FILE]: `${JSON.stringify({ ...base, entry: "declarative.json" }, null, 2)}
`,
    "declarative.json": `${JSON.stringify({ layout: "stack", items: [{ kind: "metric", label: title, bind: "data.count", format: "number" }, { kind: "text", text: "Rows of the bound table" }] }, null, 2)}
`,
    "AGENT.md": agent
  };
}
async function createControlSource(nfsp, dir, files) {
  const ref = await ensureFolder(nfsp, dir);
  const existing = await nfsp.list({ ref }, { limit: 500 }, ["base"]).catch(() => null);
  if (existing == null ? void 0 : existing.entries.some((e) => e.name === AIWS_COMPONENT_FILE))
    throw new AiwsSourceError([{ file: AIWS_COMPONENT_FILE, severity: "error", message: `${dir} already holds a control` }]);
  for (const [name, text] of Object.entries(files))
    await writeHomeFile(nfsp, ref, name, encoder.encode(text));
  return ref;
}
export {
  todoUpgradeOps as $,
  AIWORKSPACE_SERVICE_NAME as A,
  localDay as B,
  expandSeries as C,
  seriesStartOf as D,
  originalOf as E,
  occurrenceId as F,
  parseOccurrenceId as G,
  describeRRule as H,
  recurrencePresets as I,
  CALENDAR_SCHEMA_ID as J,
  PLACE_CATEGORIES as K,
  SCHEDULE_TODO_ID as L,
  SCHEDULE_CALENDAR_ID as M,
  SCHEDULE_SURFACE_ID as N,
  TODO_DONE as O,
  PLACE_SCHEMA_ID as P,
  TODO_SKIPPED as Q,
  RRuleError as R,
  SCHEDULE_WORKSPACE_NAME as S,
  TODO_SCHEMA_ID as T,
  TODO_TREE as U,
  AIWS_PROTOCOL_VERSION as V,
  WEEKDAYS as W,
  scheduleLabel as X,
  todoFields as Y,
  todoParentField as Z,
  todoAssigneeField as _,
  AiwsFailure as a,
  relativeText as a$,
  calendarFields as a0,
  placeFields as a1,
  standardTableKind as a2,
  standardTableOp as a3,
  isOrderKey as a4,
  orderKeyBetween as a5,
  orderKeysBetween as a6,
  newRecordId as a7,
  recordRef as a8,
  recordRefId as a9,
  eventEditOps as aA,
  eventDeleteOps as aB,
  eventSkipOps as aC,
  eventPostponeOps as aD,
  ScheduleClient as aE,
  findOccurrence as aF,
  scheduleBoardOps as aG,
  FOOTPRINT_SCHEMA_ID as aH,
  footprintFields as aI,
  footprintRecordId as aJ,
  footprintToRecord as aK,
  addFootprint as aL,
  importFootprint as aM,
  redactFootprint as aN,
  footprintTimeChoices as aO,
  footprintDurations as aP,
  personalFootprints as aQ,
  readPersonalFootprints as aR,
  REL_MAX as aS,
  relDayOf as aT,
  relDateOf as aU,
  parseRelDate as aV,
  parseRelTime as aW,
  formatRelDate as aX,
  formatRelTime as aY,
  isRelative as aZ,
  parseRelativeInput as a_,
  peopleOf as aa,
  setValuesOps as ab,
  insertRecordOp as ac,
  deleteRecordsOp as ad,
  canonicalOriginal as ae,
  isClosedStatus as af,
  todoItem as ag,
  todoDueDate as ah,
  todoOverdue as ai,
  STATUS_ICONS as aj,
  OPTION_COLORS as ak,
  statusLook as al,
  sortTodos as am,
  todoAddOps as an,
  todoCompleteOps as ao,
  todoSkipOps as ap,
  todoMoveOps as aq,
  todoUpdateOps as ar,
  orderAt as as,
  eventIsRelative as at,
  localDate as au,
  viewerTimeZone as av,
  calendarOccurrences as aw,
  pendingEvents as ax,
  eventMoveTimes as ay,
  eventAddOps as az,
  aiwsReferenceUrl as b,
  sourcesDigest as b$,
  relBaseOf as b0,
  relZone as b1,
  resolveRelDate as b2,
  resolveRelTimeMs as b3,
  resolveRelative as b4,
  compareRelative as b5,
  relativeSortKey as b6,
  sortRelative as b7,
  shiftRelative as b8,
  relativeDayNumber as b9,
  joinPath as bA,
  folderName as bB,
  homeControlDir as bC,
  homeExportDir as bD,
  sourceStateKey as bE,
  aiwsContentDigest as bF,
  sourcesKey as bG,
  AIWS_MAX_INLINE_BYTES as bH,
  packBuildFiles as bI,
  buildFiles as bJ,
  outputProblems as bK,
  isSourcePath as bL,
  checkDeclarative as bM,
  checkComposition as bN,
  checkComponent as bO,
  slotCells as bP,
  compatManifest as bQ,
  templateDir as bR,
  aiwsTemplateDigest as bS,
  verifyBundle as bT,
  exportBundle as bU,
  ensureFolder as bV,
  findFolder as bW,
  hasControlSource as bX,
  writeHomeFile as bY,
  collectSources as bZ,
  writeSourceFile as b_,
  toRelative as ba,
  toConcrete as bb,
  shiftDateValue as bc,
  BindFailure as bd,
  STANDARD_SCHEMAS as be,
  bindingAccepts as bf,
  noUiDialogs as bg,
  checkBindResult as bh,
  defaultOnBind as bi,
  stepsOnBind as bj,
  defaultOnInit as bk,
  resolveBindings as bl,
  createOps as bm,
  bindingsPayload as bn,
  boundIds as bo,
  checkBindSteps as bp,
  AIWS_COMPONENT_FILE as bq,
  AIWS_COMPOSITION_FILE as br,
  AIWS_MANIFEST_FILE as bs,
  AIWS_BUILD_STATE_FILE as bt,
  AIWS_MANIFEST_VERSION as bu,
  AIWS_HTML_API_VERSION as bv,
  AIWS_DECLARATIVE_API_VERSION as bw,
  AIWS_TEMPLATE_FORMAT as bx,
  AIWS_MAX_SOURCE_FILES as by,
  AiwsSourceError as bz,
  parseAiwsReferenceUrl as c,
  feedObjectFromJsonChecked as c$,
  unbuiltChanges as c0,
  readBuildState as c1,
  writeBuildState as c2,
  buildControl as c3,
  pullControl as c4,
  watchControl as c5,
  controlSkeleton as c6,
  createControlSource as c7,
  EVENT_ATTENDANCE as c8,
  EVENT_MAX_EXDATE as c9,
  OBJ_TYPE_ORDER as cA,
  OBJ_TYPE_PRODUCT as cB,
  ORDER_CHARGE_KIND as cC,
  ORDER_DOCUMENT_KIND as cD,
  ORDER_FINAL_STATUS as cE,
  ORDER_MAX_ITEMS as cF,
  ORDER_MAX_QUANTITY as cG,
  ORDER_OBJECT_RESERVED_KEYS as cH,
  ORDER_SHIPMENT_STATUS as cI,
  ORDER_STATUS as cJ,
  PARTY_RSVP as cK,
  PRODUCT_AVAILABILITY as cL,
  PRODUCT_CONDITION as cM,
  PRODUCT_OBJECT_RESERVED_KEYS as cN,
  RECORD_MAX_IMAGES as cO,
  RECORD_MAX_OBJECT_BYTES as cP,
  RECORD_MAX_SAFE_INTEGER as cQ,
  RECORD_MAX_URL_CHARS as cR,
  RECORD_MAX_VARIANT_ITEMS as cS,
  RECORD_OBJ_TYPES as cT,
  buildFootprint as cU,
  cleanLine as cV,
  cleanPara as cW,
  currencyMinorUnits as cX,
  eventObjectFromJsonChecked as cY,
  feedChildObjs as cZ,
  feedCommentTarget as c_,
  EVENT_OBJECT_RESERVED_KEYS as ca,
  EVENT_STATUS as cb,
  FEED_ACTS as cc,
  FEED_COMMENT_TYPES as cd,
  FEED_KINDS as ce,
  FEED_MAX_INLINE_TEXT as cf,
  FEED_MAX_MEDIA_PARTS as cg,
  FEED_MAX_MENTIONS as ch,
  FEED_MAX_OBJECT_BYTES as ci,
  FEED_MAX_SOURCE_NAME as cj,
  FEED_MAX_STATUS_PRESET as ck,
  FEED_MAX_STATUS_TEXT as cl,
  FEED_MAX_TAG_CHARS as cm,
  FEED_NOUN_TYPES as cn,
  FEED_OBJECT_RESERVED_KEYS as co,
  FEED_TAG_LIMITS as cp,
  MAIL_MAX_ATTACHMENTS as cq,
  MAIL_MAX_HEADER as cr,
  MAIL_MAX_RECIPIENTS as cs,
  MAIL_MAX_REFERENCES as ct,
  MAIL_MAX_TEXT as cu,
  MAIL_OBJECT_RESERVED_KEYS as cv,
  OBJ_TYPE_EVENT as cw,
  OBJ_TYPE_FEED as cx,
  OBJ_TYPE_FOOTPRINT as cy,
  OBJ_TYPE_MAIL as cz,
  dayOf as d,
  feedObjectId as d0,
  feedTagDimension as d1,
  feedTagValue as d2,
  footprintChildObjs as d3,
  footprintFromObjDataChecked as d4,
  footprintIdentityKey as d5,
  footprintObjectFromJsonChecked as d6,
  gtinCheckDigitOk as d7,
  isFileRef as d8,
  isLocalDatetime as d9,
  isRecordDate as da,
  isRecordSite as db,
  mailObjectFromJsonChecked as dc,
  moneyFromDecimal as dd,
  newFootprintVisitId as de,
  normalizeGtin as df,
  orderObjectFromJsonChecked as dg,
  productObjectFromJsonChecked as dh,
  pruneEmpty as di,
  recordChildObjs as dj,
  recordKey as dk,
  recordObjectFromJsonChecked as dl,
  recordObjectId as dm,
  recordSiteOf as dn,
  validateEventObject as dp,
  validateFeedMentions as dq,
  validateFeedObject as dr,
  validateFeedTags as ds,
  validateFeedUserStatus as dt,
  validateFootprintObject as du,
  validateMailObject as dv,
  validateOrderObject as dw,
  validateProductObject as dx,
  validateRecordObject as dy,
  verifyFootprintJwt as dz,
  aiwsPageUrl as e,
  aiwsTarget as f,
  AIWS_COMMIT_PART_BYTES as g,
  AIWS_COMMIT_MAX_BYTES as h,
  isTimeZone as i,
  AIWS_COMMIT_MAX_OPERATIONS as j,
  commitOverLimit as k,
  commitWithParts as l,
  AiWorkspaceClient as m,
  formatRRule as n,
  isDate as o,
  parseRRule as p,
  isLeap as q,
  daysInMonth as r,
  splitCommitOperations as s,
  dayNumber as t,
  dateOf as u,
  zonedParts as v,
  weekdayOf as w,
  wallToInstant as x,
  ymdOf as y,
  zonedToUtc as z
};
//# sourceMappingURL=aiws_ext-326076b7.mjs.map
