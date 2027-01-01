import { R as RuntimeType, o as parseSessionTokenClaims, c as createSDKModule } from "./aiws_write-48f91b9e.mjs";
import { ae, aL, aQ, ah, aR, am, al, an, ao, aT, aS, aV, aU, b_, bP, bQ, bL, bM, bN, bO, bR, g, B, bT, bS, bX, bV, m, cc, cb, ca, c9, a6, a5, a4, a3, bh, ad, aB, E, cd, cg, ce, a2, aA, aM, bF, bE, v, M, F, G, C, z, y, J, I, N, H, A, D, aN, aO, ch, az, q, aC, bl, S, b1, b0, a$, b4, b2, a_, aW, aX, b3, aY, b5, aZ, aw, ax, av, b6, ay, aP, cl, bi, bf, bk, bm, ba, bj, bo, be, bb, bd, a9, a8, V, W, a7, aJ, aF, aK, aD, aH, aI, bp, aE, aG, bD, bw, bq, bz, bu, by, bt, br, bv, bx, bC, bB, bA, bs, Z, ag, b$, a0, bI, bG, cn, bZ, bg, cV, b, f, ct, cU, cB, $, cW, au, aa, ab, bJ, e, bU, c7, cf, cF, cA, cT, j, l, k, h, c6, c4, ak, aj, cu, P, u, K, bc, ac, aq, ap, cy, c5, at, w, x, cX, cQ, Y, a, d, n, T, O, L, _, X, c8, cG, cw, ci, ck, cv, cz, af, bH, bK, ar, ai, t, c1, i, cR, p, Q, as, cj, bY, cP, r, c2, cS, s, c0, c3, cs, cq, cI, cK, cE, cC, cD, cH, cJ, bn, b9, b7, b8, cL, cO, cN, cM, cr, cm, cx, co, cp, U, a1, bW } from "./aiws_write-48f91b9e.mjs";
import { h as h2 } from "./account-089abd2e.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
import { Buffer } from "node:buffer";
import { I as kRPCClient, R as RPCError, J as RPC_TRANSPORT_ERROR_CODE, K as RPC_HTTP_ERROR_CODE } from "./aicc_client-ecb28bf9.mjs";
import { c, i as i2, r as r2, p as p2, q as q2, d as d2, l as l2, k as k2, e as e2, j as j2, f as f2, m as m2, g as g2, a as a10, b as b10, A as A2, h as h3, y as y2, P as P2, n as n2, w as w2, v as v2, o, u as u2, z as z2, t as t2, s as s2, D as D2, x as x2, C as C2, B as B2, G as G2, F as F2, E as E2, H as H2 } from "./aicc_client-ecb28bf9.mjs";
import { a as a11, D as D3, N as N2, r as r3, q as q3, g as g3, j as j3, f as f3, c as c10, e as e3, b as b11, d as d3, k as k3, h as h4, i as i3, n as n3, o as o2, m as m3, l as l3, p as p3 } from "./ndn_types-3bdb04a8.mjs";
import { APP_OPEN_ACTION, appWindowId, formatAppOpenUrl, isAppPath, isBrowserOpenMode, isBrowserOpenModes, parseAppOpenUrl, parseAppWindowId, parseBuckyosUrl, parseSystemOpenApp, readAppOpenRequest, readAppWindowDeclaration, resolveOpenApp, systemAppUrl, systemOpenAppUrl } from "./open-app.mjs";
import { g as g4, a as a12, r as r4 } from "./user_preferences-1d49850a.mjs";
import { o as o3 } from "./object_url-9f48e397.mjs";
import { bt as bt2, bq as bq2, br as br2, bw as bw2, bv as bv2, bs as bs2, bu as bu2, bH as bH2, by as by2, V as V2, bx as bx2, a as a13, bz as bz2, bd as bd2, J as J2, aH as aH2, ak as ak2, K as K2, P as P3, aS as aS2, R, M as M2, N as N3, L as L2, S as S2, be as be2, aj as aj2, aE as aE2, O as O2, T as T2, Q as Q2, U as U2, W as W2, aL as aL2, bF as bF2, e as e4, f as f4, bS as bS2, bf as bf2, bn as bn2, bo as bo2, c3 as c32, bJ as bJ2, a0 as a02, aw as aw2, ae as ae2, bh as bh2, bp as bp2, bO as bO2, bN as bN2, bM as bM2, bZ as bZ2, l as l4, b5 as b52, bQ as bQ2, c6 as c62, c7 as c72, bm as bm2, u as u3, t as t3, d as d4, r as r5, bi as bi2, bk as bk2, ad as ad2, H as H3, bV as bV2, az as az2, aB as aB2, aA as aA2, at as at2, ay as ay2, aD as aD2, aC as aC2, C as C3, bU as bU2, bW as bW2, aF as aF2, bB as bB2, aP as aP2, aI as aI2, aJ as aJ2, aO as aO2, aK as aK2, n as n4, aX as aX2, aY as aY2, bX as bX2, bC as bC2, bD as bD2, aM as aM2, ac as ac2, af as af2, o as o4, q as q4, a4 as a42, aZ as aZ2, bL as bL2, i as i4, bA as bA2, au as au2, B as B3, a7 as a72, bg as bg2, F as F3, as as as2, a5 as a52, a6 as a62, E as E3, bK as bK2, bI as bI2, G as G3, p as p4, aV as aV2, aW as aW2, a_ as a_2, ax as ax2, aa as aa2, aQ as aQ2, a1 as a14, c4 as c42, c1 as c12, aR as aR2, a8 as a82, a9 as a92, I as I2, aN as aN2, b0 as b02, aU as aU2, aT as aT2, b1 as b12, b9 as b92, b6 as b62, a$ as a$2, bl as bl2, b2 as b22, b3 as b32, b4 as b42, aG as aG2, X as X2, D as D4, ab as ab2, bc as bc2, b8 as b82, bP as bP2, b7 as b72, am as am2, bE as bE2, b$ as b$2, bG as bG2, a2 as a22, a3 as a32, al as al2, bj as bj2, bR as bR2, bb as bb2, ba as ba2, an as an2, _ as _2, ao as ao2, ah as ah2, Y as Y2, ag as ag2, aq as aq2, ai as ai2, Z as Z2, ap as ap2, ar as ar2, $ as $2, c0 as c02, bT as bT2, av as av2, x as x3, c5 as c52, w as w3, c2 as c22, bY as bY2, b_ as b_2, y as y3, v as v3, z as z3 } from "./aiws_ext-326076b7.mjs";
import { SCENE_OBJ_TYPE_KEY, SCENE_SCHEMA_BASE, SCENE_SCHEMA_DIALECT, SCHEMA_OBJ_TYPE, SceneValidator, formatSceneProblems, isFinalSchemaUrl, normalizeAjvErrors, sceneInstanceObjId, sceneProblems, schemaDocumentProblem, schemaMatches, schemaObjId } from "./aiws_scene.mjs";
import { NfspClient, NfspError } from "./nfsp.mjs";
import { DEFAULT_JUMP_BASE_URL, JUMP_ACTION_PATHS, buildJumpUrl, normalizeZoneHostname, zoneActionUrl } from "./invoke.mjs";
import "./content.mjs";
import "./_md-9f003b9a.mjs";
class RdbError extends Error {
  constructor(code, retryable = false) {
    super(`RDB: ${code}`);
    this.code = code;
    this.retryable = retryable;
    this.name = "RdbError";
  }
}
function record(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function acknowledged(value) {
  return value === null || value === true || record(value) && (value.ok === true || !Object.keys(value).length);
}
function validNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value));
}
function encode(value) {
  if (value === null || typeof value === "string" || validNumber(value))
    return value;
  if (typeof value === "bigint" && BigInt.asIntN(64, value) === value) {
    return { type: "i64", value: value.toString() };
  }
  if (value instanceof Uint8Array)
    return { type: "bytes", value: Buffer.from(value).toString("base64") };
  throw new RdbError("invalid_parameter");
}
function decode(cell) {
  if (cell === null || typeof cell === "string" || validNumber(cell))
    return cell;
  if (record(cell) && typeof cell.value === "string") {
    if (cell.type === "i64" && /^-?(0|[1-9][0-9]{0,18})$/.test(cell.value)) {
      const n5 = BigInt(cell.value);
      if (BigInt.asIntN(64, n5) === n5)
        return n5;
    }
    if (cell.type === "bytes") {
      const bytes = Buffer.from(cell.value, "base64");
      if (bytes.toString("base64") === cell.value)
        return new Uint8Array(bytes);
    }
  }
  throw new RdbError("invalid_response");
}
function openParams(name, options) {
  if (typeof name !== "string" || !name.trim() || name === "." || name === ".." || /[/\\\0]/.test(name)) {
    throw new RdbError("invalid_instance_name");
  }
  if (!record(options) || Object.keys(options).some((k4) => k4 !== "partition" && k4 !== "create")) {
    throw new RdbError("invalid_options");
  }
  const { partition, create } = options;
  if (partition !== void 0 && partition !== "user_data" && partition !== "cache") {
    throw new RdbError("partition_not_allowed_for_app");
  }
  if (create !== void 0 && (!record(create) || Object.entries(create).some(([backend, ddl]) => backend !== "sqlite" && backend !== "postgres" || typeof ddl !== "string" || !ddl.trim()))) {
    throw new RdbError("invalid_options");
  }
  return { name, partition, create: create && { ...create } };
}
function endpoint() {
  try {
    const url = new URL(process.env.BUCKYOS_RDB_ENDPOINT ?? "");
    const host = url.hostname;
    const local = host === "localhost" || host === "[::1]" || host === "host.docker.internal" || host === process.env.BUCKYOS_HOST_GATEWAY || /^127\.\d+\.\d+\.\d+$/.test(host);
    if (local && (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password && !url.search && !url.hash)
      return url.href;
  } catch {
  }
  throw new RdbError("rdb_unavailable");
}
function createCall(sdk) {
  const config = sdk.getBuckyOSConfig();
  if ((config == null ? void 0 : config.runtimeType) !== RuntimeType.AppService || !config.appInstanceId) {
    throw new RdbError("app_service_required");
  }
  const tokenForRuntime = sdk.createSessionTokenProvider();
  const rpc = new kRPCClient(endpoint(), null, null, {
    fetcher: (url, init) => fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(3e4) }),
    sessionTokenProvider: async () => {
      let token;
      try {
        token = await tokenForRuntime();
      } catch {
        throw new RdbError("session_unavailable");
      }
      const claims = parseSessionTokenClaims(token);
      if (!token || (claims == null ? void 0 : claims.iss) !== "verify-hub" || claims.principal_kind !== "app" || claims.target_kind !== "app" || claims.token_use !== "session" || claims.app_instance_id !== config.appInstanceId || claims.app_owner_user_id !== config.ownerUserId || claims.appid !== config.appId || typeof claims.exp !== "number" || claims.exp <= Date.now() / 1e3) {
        throw new RdbError("session_unavailable");
      }
      return token;
    }
  });
  return async (method, params) => {
    try {
      return await rpc.call(method.startsWith("upgrade.") ? method : "rdb." + method, params);
    } catch (error) {
      if (error instanceof RdbError)
        throw error;
      if (error instanceof RPCError && error.code && /^[a-z][a-z0-9_]{0,63}$/.test(error.code) && error.code !== RPC_TRANSPORT_ERROR_CODE && error.code !== RPC_HTTP_ERROR_CODE) {
        if (error.code === "method_not_found" || error.code === "unknown_method")
          throw new RdbError("rdb_unavailable");
        const retryable = error.code !== "outcome_unknown" && record(error.data) && error.data.retryable === true;
        throw new RdbError(error.code, retryable);
      }
      if (method === "commit" || method === "execute" && !params.txId)
        throw new RdbError("outcome_unknown");
      throw new RdbError("rdb_unavailable", true);
    }
  };
}
function statements(call, schedule, handle, txId) {
  function run(method, sql, params, read) {
    let args;
    try {
      if (typeof sql !== "string" || !sql.trim() || sql.includes("\0"))
        throw new RdbError("invalid_sql");
      if (!Array.isArray(params))
        throw new RdbError("invalid_parameter");
      args = Array.from(params, encode);
    } catch (error) {
      return schedule(async () => {
        throw error;
      });
    }
    return schedule(async () => read(await call(method, { handle, txId, sql, params: args })));
  }
  return {
    query: (sql, params = []) => run("query", sql, params, (result) => {
      const rows = record(result) ? result.rows : result;
      if (!Array.isArray(rows))
        throw new RdbError("invalid_response");
      return rows.map((row) => {
        if (!record(row))
          throw new RdbError("invalid_response");
        return Object.fromEntries(Object.entries(row).map(([key, cell]) => [key, decode(cell)]));
      });
    }),
    execute: (sql, params = []) => run("execute", sql, params, (result) => {
      const n5 = record(result) ? result.rowsAffected : null;
      if (typeof n5 !== "number" || !Number.isSafeInteger(n5) || n5 < 0) {
        throw new RdbError(txId ? "invalid_response" : "outcome_unknown");
      }
      return { rowsAffected: n5 };
    })
  };
}
function database(call, handle, metadata) {
  let tail = Promise.resolve();
  let closing;
  let unusable = false;
  const context = new AsyncLocalStorage();
  function rejectReentry(tx) {
    const error = new RdbError("transaction_active");
    tx.failure ?? (tx.failure = error);
    return Promise.reject(error);
  }
  function schedule(work) {
    const tx = context.getStore();
    if (tx == null ? void 0 : tx.active)
      return rejectReentry(tx);
    if (closing)
      return Promise.reject(new RdbError("handle_closed"));
    const result = tail.then(() => {
      if (unusable)
        throw new RdbError("handle_closed");
      return work();
    });
    tail = result.then(() => {
    }, () => {
    });
    return result;
  }
  async function transaction(fn) {
    const begin = await call("begin", { handle }).catch((error) => {
      if (error instanceof RdbError && error.code === "rdb_unavailable")
        unusable = true;
      throw error;
    });
    const txId = record(begin) ? begin.txId : begin;
    if (typeof txId !== "string" || !txId) {
      unusable = true;
      throw new RdbError("invalid_response");
    }
    const state = { active: true };
    let pending = Promise.resolve();
    const enqueue = (work) => {
      if (!state.active)
        return Promise.reject(new RdbError("transaction_closed"));
      const result = pending.then(() => {
        if (state.failure)
          throw state.failure;
        return work();
      });
      pending = result.then(() => {
      }, (error) => {
        state.failure ?? (state.failure = error);
      });
      return result;
    };
    let committing = false;
    try {
      const tx = statements(call, enqueue, handle, txId);
      let value;
      try {
        const result = context.run(state, () => fn(tx));
        value = typeof (result == null ? void 0 : result.then) === "function" ? await result : result;
      } finally {
        state.active = false;
        await pending;
      }
      if (state.failure)
        throw state.failure;
      committing = true;
      const ack = await call("commit", { handle, txId });
      if (!acknowledged(ack))
        throw new RdbError("outcome_unknown");
      return value;
    } catch (error) {
      if (committing && error instanceof RdbError && error.code === "outcome_unknown") {
        unusable = true;
      } else {
        try {
          if (!acknowledged(await call("rollback", { handle, txId })))
            unusable = true;
        } catch {
          unusable = true;
        }
      }
      throw error;
    }
  }
  return {
    ...metadata,
    ...statements(call, schedule, handle),
    transaction: (fn) => schedule(() => transaction(fn)),
    close() {
      const tx = context.getStore();
      if (tx == null ? void 0 : tx.active)
        return rejectReentry(tx);
      return closing ?? (closing = tail.then(async () => {
        context.disable();
        if (!acknowledged(await call("close", { handle })))
          throw new RdbError("invalid_response");
      }));
    }
  };
}
async function open(call, params, copy, taskId) {
  const result = await call("open", copy ? { ...params, copyId: copy.copyId, taskId } : params);
  if (!record(result) || typeof result.handle !== "string" || !result.handle)
    throw new RdbError("invalid_response");
  const { handle, backend, version, partition } = result;
  if (backend !== "sqlite" || typeof version !== "number" || !Number.isSafeInteger(version) || version < 1 || partition !== "user_data" && partition !== "cache" || params.partition && params.partition !== partition || copy && (copy.version !== version || result.copyId !== void 0 && result.copyId !== copy.copyId)) {
    await call("close", { handle }).catch(() => {
    });
    throw new RdbError(backend === "sqlite" ? "invalid_response" : "unsupported_backend");
  }
  return database(call, handle, { backend, version, partition });
}
function createOpenRdb(sdk) {
  return async function openRdb2(name, options = {}) {
    const params = openParams(name, options);
    return open(createCall(sdk), params);
  };
}
function upgradeStatus(status) {
  if (status === null)
    throw new RdbError("upgrade_not_declared");
  const seen = /* @__PURE__ */ new Set();
  function copies(items) {
    return Array.isArray(items) && items.every((item) => {
      if (!record(item) || typeof item.name !== "string" || !item.name || item.partition !== "user_data" || typeof item.copyId !== "string" || !item.copyId || seen.has(item.copyId) || typeof item.version !== "number" || !Number.isSafeInteger(item.version) || item.version < 1)
        return false;
      seen.add(item.copyId);
      return true;
    });
  }
  if (!record(status) || typeof status.taskId !== "string" || !status.taskId || !["preparing", "serving", "draining", "failed"].includes(String(status.phase)) || status.mode !== "offline" && status.mode !== "progressive" || !copies(status.targets) || !seen.size || !Array.isArray(status.reused) || !status.reused.every((id) => typeof id === "string" && seen.has(id)) || !copies(status.sources)) {
    throw new RdbError("invalid_response");
  }
  return status;
}
function createRdbUpgrade(sdk) {
  async function prepareRdbUpgrade2(prepare, onDrain) {
    const call = createCall(sdk);
    let status = upgradeStatus(await call("upgrade.status", {}));
    const { taskId } = status;
    let timer;
    let stopped = false;
    let failed = false;
    let confirming = false;
    function accept(payload) {
      const next = upgradeStatus(payload);
      if (next.taskId !== taskId)
        throw new RdbError("stale_upgrade_task");
      status = next;
    }
    async function refresh() {
      accept(await call("upgrade.status", {}));
    }
    async function update(method, extra = {}) {
      accept(await call("upgrade." + method, { taskId, ...extra }));
    }
    function target(name, partition) {
      const found = status.targets.find((copy) => copy.name === name && copy.partition === partition);
      if (!found)
        throw new RdbError("instance_not_declared");
      return found;
    }
    async function openCopy(copy, readOnly, create) {
      const db = await open(call, openParams(copy.name, { partition: copy.partition, create }), copy, taskId);
      return Object.assign(db, { copyId: copy.copyId, readOnly });
    }
    const ctx = {
      get status() {
        return status;
      },
      async openSources(name, partition = "user_data") {
        target(name, partition);
        const opened = [];
        try {
          for (const copy of status.sources) {
            if (copy.name === name && copy.partition === partition)
              opened.push(await openCopy(copy, true));
          }
          return opened;
        } catch (error) {
          await Promise.allSettled(opened.map((source) => source.close()));
          throw error;
        }
      },
      async openTarget(name, partition = "user_data", create) {
        const copy = target(name, partition);
        return openCopy(copy, status.phase === "preparing" && status.reused.includes(copy.copyId), create);
      },
      async reportReady() {
        if (failed)
          throw new RdbError("not_ready");
        if (status.phase === "serving")
          return;
        confirming = true;
        try {
          await update("ready");
        } catch (error) {
          if (!(error instanceof RdbError) || error.code !== "rdb_unavailable")
            throw error;
          await refresh();
          if (ctx.status.phase !== "serving")
            throw error;
          return;
        }
        if (ctx.status.phase !== "serving")
          throw new RdbError("not_ready");
      },
      async releaseSources(copyIds) {
        const ids = [...copyIds];
        try {
          await update("release", { copyIds: ids });
        } catch (error) {
          if (!(error instanceof RdbError) || error.code !== "rdb_unavailable")
            throw error;
          await refresh();
          if (status.sources.some((source) => ids.includes(source.copyId)))
            throw error;
        }
      },
      reportProgress: (progress) => update("progress", { progress }),
      async fail(error) {
        failed = true;
        await update("fail", { error });
      },
      stopWatching() {
        stopped = true;
        clearTimeout(timer);
      }
    };
    if (status.phase === "failed" || status.phase === "draining")
      throw new RdbError("not_ready");
    try {
      await prepare(ctx);
      await ctx.reportReady();
    } catch (error) {
      const blocked = error instanceof RdbError && !error.retryable && ["sources_still_required", "required_copy_missing", "schema_mismatch", "transaction_active"].includes(error.code);
      const uncertain = error instanceof RdbError && (error.retryable || ["outcome_unknown", "rdb_unavailable", "session_unavailable", "invalid_response", "stale_upgrade_task", "access_denied"].includes(error.code));
      if (!failed && status.phase === "preparing" && (confirming ? blocked : !uncertain)) {
        await ctx.fail(error instanceof RdbError ? error.code : "prepare_failed").catch(() => {
        });
      }
      throw error;
    }
    if (onDrain) {
      const poll = async () => {
        try {
          await refresh();
        } catch (error) {
          if (error instanceof RdbError && (error.code === "stale_upgrade_task" || error.code === "access_denied")) {
            ctx.stopWatching();
          }
        }
        if (stopped)
          return;
        if (status.phase === "draining") {
          ctx.stopWatching();
          try {
            await onDrain(ctx);
            await call("upgrade.drained", { taskId });
          } catch {
            console.warn("RDB: drain_incomplete");
          }
        } else {
          timer = setTimeout(poll, 500);
        }
      };
      timer = setTimeout(poll, 500);
    }
    return ctx;
  }
  async function rdbUpgradeStatus2() {
    const status = await createCall(sdk)("upgrade.status", {});
    return status === null ? null : upgradeStatus(status);
  }
  return { rdbUpgradeStatus: rdbUpgradeStatus2, prepareRdbUpgrade: prepareRdbUpgrade2 };
}
const sdkModule = createSDKModule("node");
const openRdb = createOpenRdb(sdkModule);
const { rdbUpgradeStatus, prepareRdbUpgrade } = createRdbUpgrade(sdkModule);
const buckyos = Object.assign(sdkModule.buckyos, { openRdb, rdbUpgradeStatus, prepareRdbUpgrade });
const initBuckyOS = sdkModule.initBuckyOS;
const getBuckyOSConfig = sdkModule.getBuckyOSConfig;
const getRuntimeType = sdkModule.getRuntimeType;
const getAppId = sdkModule.getAppId;
const getAppDid = sdkModule.getAppDid;
const getAppInstanceId = sdkModule.getAppInstanceId;
const getAppDataDir = sdkModule.getAppDataDir;
const getKEventClient = sdkModule.getKEventClient;
const createEventReader = sdkModule.createEventReader;
const create_event_reader = sdkModule.create_event_reader;
const subscribeKEvent = sdkModule.subscribeKEvent;
const attachEvent = sdkModule.attachEvent;
const removeEvent = sdkModule.removeEvent;
const getAccountInfo = sdkModule.getAccountInfo;
const getCurrentIdentity = sdkModule.getCurrentIdentity;
const getUserPreferences = sdkModule.getUserPreferences;
const onUserPreferencesChanged = sdkModule.onUserPreferencesChanged;
const loginByPassword = sdkModule.loginByPassword;
const loginByBrowserSSO = sdkModule.loginByBrowserSSO;
const loginByRuntimeSession = sdkModule.loginByRuntimeSession;
const login = sdkModule.login;
const logout = sdkModule.logout;
const getAppSetting = sdkModule.getAppSetting;
const setAppSetting = sdkModule.setAppSetting;
const getCurrentWalletUser = sdkModule.getCurrentWalletUser;
const resolve_did = sdkModule.resolve_did;
const walletSignWithActiveDid = sdkModule.walletSignWithActiveDid;
const openExternalUrl = sdkModule.openExternalUrl;
const getZoneHostName = sdkModule.getZoneHostName;
const getZoneServiceURL = sdkModule.getZoneServiceURL;
const getServiceRpcClient = sdkModule.getServiceRpcClient;
const getVerifyHubClient = sdkModule.getVerifyHubClient;
const getSystemConfigClient = sdkModule.getSystemConfigClient;
const getTaskManagerClient = sdkModule.getTaskManagerClient;
const getWorkflowClient = sdkModule.getWorkflowClient;
export {
  ae as ACCESS_DENIED_ERROR_CODE,
  aL as AGENT_DELEGATE_TASK_SCHEMA_ID,
  c as AICC_AI_METHODS,
  i2 as AICC_API_TOKEN_METHODS,
  r2 as AICC_API_TOKEN_PREFIX,
  aQ as AICC_COMPUTE_TASK_SCHEMA_ID,
  p2 as AICC_CONTRACT_VERSION,
  q2 as AICC_CONTRACT_VERSION_PARAM,
  d2 as AICC_CORE_METHODS,
  l2 as AICC_EXECUTION_MODES,
  k2 as AICC_FEATURES,
  e2 as AICC_MANAGEMENT_METHODS,
  j2 as AICC_METHODS,
  f2 as AICC_POLICY_METHODS,
  m2 as AICC_POLICY_REFUSAL_CODES,
  g2 as AICC_ROUTING_METHODS,
  a10 as AICC_SERVICE_SERVICE_NAME,
  b10 as AICC_SERVICE_SERVICE_PORT,
  A2 as AICC_SERVICE_UNIQUE_ID,
  h3 as AICC_VOICE_METHODS,
  bt2 as AIWS_BUILD_STATE_FILE,
  bq2 as AIWS_COMPONENT_FILE,
  br2 as AIWS_COMPOSITION_FILE,
  bw2 as AIWS_DECLARATIVE_API_VERSION,
  bv2 as AIWS_HTML_API_VERSION,
  bs2 as AIWS_MANIFEST_FILE,
  bu2 as AIWS_MANIFEST_VERSION,
  bH2 as AIWS_MAX_INLINE_BYTES,
  by2 as AIWS_MAX_SOURCE_FILES,
  V2 as AIWS_PROTOCOL_VERSION,
  bx2 as AIWS_TEMPLATE_FORMAT,
  ah as ANONYMOUS_IDENTITY,
  aR as APP_INSTALL_TASK_SCHEMA_ID,
  am as APP_LOGIN_EXCHANGE_METHOD,
  al as APP_LOGIN_ISSUE_METHOD,
  an as APP_LOGIN_SETTINGS_GET_METHOD,
  ao as APP_LOGIN_SETTINGS_SET_METHOD,
  APP_OPEN_ACTION,
  aT as APP_START_TASK_SCHEMA_ID,
  aS as APP_UNINSTALL_TASK_SCHEMA_ID,
  aV as APP_UPDATE_BATCH_TASK_SCHEMA_ID,
  aU as APP_UPDATE_TASK_SCHEMA_ID,
  y2 as AiccClient,
  a13 as AiwsFailure,
  bz2 as AiwsSourceError,
  b_ as AudioError,
  bP as BNS_DNS_TXT_DEFAULT_TTL,
  bQ as BNS_DNS_TXT_DOC_TYPE,
  bL as BNS_EVM_DEFAULT_GAS_LIMIT,
  bM as BNS_EVM_DEFAULT_MAX_FEE_PER_GAS,
  bN as BNS_EVM_DEFAULT_MAX_PRIORITY_FEE_PER_GAS,
  bO as BNS_MAX_INLINE_DOCUMENT_BYTES,
  bR as BNS_PUBLISH_DOCUMENT_ABI,
  g as BS_SERVICE_TASK_MANAGER,
  B as BS_SERVICE_VERIFY_HUB,
  bd2 as BindFailure,
  bT as BnsEvmTxBuilder,
  bS as BnsEvmTxError,
  bX as BnsTxExecutor,
  bV as BnsTxExecutorError,
  m as BuckyOSSDK,
  J2 as CALENDAR_SCHEMA_ID,
  cc as COMPUTER_ELEMENT_ACTIONS,
  cb as COMPUTER_ELEMENT_STATES,
  ca as COMPUTER_ROLES,
  c9 as COMPUTER_SEMANTIC_FORMAT,
  a6 as CONTACT_CHANGED_EVENT_PATTERN,
  a5 as CONTACT_TAG_HOMESTATION_FOLLOWING,
  a4 as CONTACT_TAG_ZONE_AGENT,
  a3 as CONTACT_TAG_ZONE_USER,
  bh as DEFAULT_CHILD_CONTROL_POLICY,
  DEFAULT_JUMP_BASE_URL,
  ad as DENY_REASONS,
  a11 as DID_OBJECT_SERVICE_ID,
  D3 as DID_OBJECT_SERVICE_TYPE,
  aB as DOWNLOAD_TASK_SCHEMA_ID,
  E as EXTERNAL_PRINCIPAL_CLAIM,
  cd as ExecutorClient,
  cg as ExecutorCommandStream,
  ce as ExecutorStreamError,
  aH2 as FOOTPRINT_SCHEMA_ID,
  a2 as FRIEND_INTENT,
  aA as HUMAN_APPROVAL_SCHEMA_ID,
  aM as HUMAN_INPUT_TASK_SCHEMA_ID,
  JUMP_ACTION_PATHS,
  bF as KEventClient,
  bE as KEventReader,
  v as MsgCenterClient,
  M as MsgQueueClient,
  N2 as NODE_IDENTITY_SCHEMA_V2,
  F as NOTIFY_ACTION_ANSWER,
  G as NOTIFY_ACTION_DISMISS,
  C as NOTIFY_CHOICE_CONTROL_ID,
  z as NOTIFY_DATA_VERSION,
  y as NOTIFY_DELIVERED_INTENT,
  J as NOTIFY_ERR_DISABLED,
  I as NOTIFY_ERR_NOT_DECLARED,
  N as NOTIFY_INTENT,
  H as NOTIFY_LINK_PATH,
  A as NOTIFY_SESSION_PREFIX,
  D as NOTIFY_TEXT_CONTROL_ID,
  NfspClient,
  NfspError,
  aN as OPENDAN_ASYNC_TOOL_TASK_SCHEMA_ID,
  aO as OPENDAN_COMMAND_TASK_SCHEMA_ID,
  ak2 as OPTION_COLORS,
  ch as ORDER_SCHEMA_ID,
  K2 as PLACE_CATEGORIES,
  P3 as PLACE_SCHEMA_ID,
  P2 as PROVIDER_ACCESS_DISABLED_REASON,
  az as RAW_TASK_SCHEMA_ID,
  aS2 as REL_MAX,
  RPCError,
  R as RRuleError,
  RdbError,
  q as RepoClient,
  RuntimeType,
  SCENE_OBJ_TYPE_KEY,
  SCENE_SCHEMA_BASE,
  SCENE_SCHEMA_DIALECT,
  aC as SCHEDULER_DISPATCH_THUNK_TASK_SCHEMA_ID,
  M2 as SCHEDULE_CALENDAR_ID,
  N3 as SCHEDULE_SURFACE_ID,
  L2 as SCHEDULE_TODO_ID,
  S2 as SCHEDULE_WORKSPACE_NAME,
  SCHEMA_OBJ_TYPE,
  be2 as STANDARD_SCHEMAS,
  aj2 as STATUS_ICONS,
  SceneValidator,
  aE2 as ScheduleClient,
  bl as StorageDomain,
  S as SystemConfigClient,
  b1 as TASK_ERR_ALREADY_COMPLETED,
  b0 as TASK_ERR_CONTROL_ALREADY_PENDING,
  a$ as TASK_ERR_CONTROL_NOT_AVAILABLE,
  b4 as TASK_ERR_IDEMPOTENCY_CONFLICT,
  b2 as TASK_ERR_INPUT_SCHEMA_MISMATCH,
  a_ as TASK_ERR_INVALID_PHASE,
  aW as TASK_ERR_NOT_FOUND,
  aX as TASK_ERR_PERMISSION_DENIED,
  b3 as TASK_ERR_RESULT_SCHEMA_MISMATCH,
  aY as TASK_ERR_REVISION_CONFLICT,
  b5 as TASK_ERR_SCHEMA_NOT_FOUND,
  aZ as TASK_ERR_STALE_RUNNER_EPOCH,
  aw as TASK_MANAGER_SERVICE_NAME,
  ax as TASK_MANAGER_SERVICE_PORT,
  av as TASK_MANAGER_SERVICE_UNIQUE_ID,
  b6 as TASK_MGR_ERROR_CODES,
  ay as TASK_POLICY_PRESET_COLLABORATIVE_TREE_V1,
  O2 as TODO_DONE,
  T2 as TODO_SCHEMA_ID,
  Q2 as TODO_SKIPPED,
  U2 as TODO_TREE,
  aP as TOOL_EXEC_BASH_TASK_SCHEMA_ID,
  cl as TREE_MAX_LEVELS,
  bi as TaskAction,
  bf as TaskControlAction,
  bk as TaskDataScope,
  bm as TaskEventType,
  ba as TaskExecutorKind,
  bj as TaskGrantScope,
  bo as TaskManagerClient,
  be as TaskOutcome,
  bb as TaskPhase,
  bd as TaskWaitReasonKind,
  a9 as USER_GROUP_REF_PREFIX,
  a8 as USER_TYPE_GROUP_REF_PREFIX,
  V as VerifyHubClient,
  W as WEB3_BRIDGE_HOST,
  W2 as WEEKDAYS,
  a7 as WELL_KNOWN_CONTACT_TAGS,
  aJ as WORKFLOW_EXECUTE_RPC_TASK_SCHEMA_ID,
  aF as WORKFLOW_MAP_SHARD_TASK_SCHEMA_ID,
  aK as WORKFLOW_RUN_TARGET_TASK_SCHEMA_ID,
  aD as WORKFLOW_RUN_TREE_TASK_SCHEMA_ID,
  aH as WORKFLOW_SCHEDULE_TASK_SCHEMA_ID,
  aI as WORKFLOW_SEND_MESSAGE_TASK_SCHEMA_ID,
  bp as WORKFLOW_SERVICE_NAME,
  aE as WORKFLOW_STEP_TASK_SCHEMA_ID,
  aG as WORKFLOW_THUNK_TASK_SCHEMA_ID,
  bD as WorkflowClient,
  bw as WorkflowDefinitionStatus,
  bq as WorkflowErrorCode,
  bz as WorkflowHumanActionKind,
  bu as WorkflowJoinMode,
  by as WorkflowNodeRunState,
  bt as WorkflowOutputMode,
  br as WorkflowRequestError,
  bv as WorkflowRetryFallback,
  bx as WorkflowRunStatus,
  bC as WorkflowScheduledTaskFireStatus,
  bB as WorkflowScheduledTaskMisfirePolicy,
  bA as WorkflowScheduledTaskStatus,
  bs as WorkflowStepType,
  Z as ZONE_USER_TYPES,
  ag as accessDenialOf,
  b$ as acquireBackgroundAudio,
  aL2 as addFootprint,
  n2 as aiccErrorOf,
  w2 as aiccMessageFirstText,
  v2 as aiccMessageTextContent,
  o as aiccRefusalOf,
  u2 as aiccTextMessage,
  bF2 as aiwsContentDigest,
  e4 as aiwsPageUrl,
  f4 as aiwsTarget,
  bS2 as aiwsTemplateDigest,
  a0 as answerNotify,
  bI as appDidFromId,
  bG as appIdFromDid,
  appWindowId,
  cn as arrangeTree,
  attachEvent,
  bZ as audioCapabilities,
  bg as baselineTaskControlProfile,
  bf2 as bindingAccepts,
  bn2 as bindingsPayload,
  cV as blockCreate,
  b as bns,
  bo2 as boundIds,
  f as bucket,
  buckyos,
  c32 as buildControl,
  bJ2 as buildFiles,
  buildJumpUrl,
  a02 as calendarFields,
  aw2 as calendarOccurrences,
  ct as canPlaceUnder,
  ae2 as canonicalOriginal,
  cU as canvasCreate,
  cB as cellValue,
  bh2 as checkBindResult,
  bp2 as checkBindSteps,
  bO2 as checkComponent,
  bN2 as checkComposition,
  bM2 as checkDeclarative,
  bZ2 as collectSources,
  $ as commitNotifyAnswer,
  cW as commitOps,
  l4 as commitWithParts,
  b52 as compareRelative,
  bQ2 as compatManifest,
  au as completeAppAccessTokenLogin,
  aa as contactTagApp,
  ab as contactTagKind,
  c62 as controlSkeleton,
  bJ as createAppInstanceId,
  c72 as createControlSource,
  createEventReader,
  bm2 as createOps,
  createSDKModule,
  e as createZoneClients,
  create_event_reader,
  u3 as dateOf,
  t3 as dayNumber,
  d4 as dayOf,
  r5 as daysInMonth,
  z2 as decisionRequirements,
  bU as decodeBnsPublishDocumentCalldata,
  bi2 as defaultOnBind,
  bk2 as defaultOnInit,
  c7 as deleteRecording,
  ad2 as deleteRecordsOp,
  H3 as describeRRule,
  cf as encodeExecutorControl,
  bV2 as ensureFolder,
  az2 as eventAddOps,
  aB2 as eventDeleteOps,
  aA2 as eventEditOps,
  at2 as eventIsRelative,
  ay2 as eventMoveTimes,
  aD2 as eventPostponeOps,
  aC2 as eventSkipOps,
  C3 as expandSeries,
  bU2 as exportBundle,
  cF as fieldAdd,
  cA as fieldNamed,
  bW2 as findFolder,
  aF2 as findOccurrence,
  cT as folderCreate,
  bB2 as folderName,
  aP2 as footprintDurations,
  aI2 as footprintFields,
  aJ2 as footprintRecordId,
  aO2 as footprintTimeChoices,
  aK2 as footprintToRecord,
  formatAppOpenUrl,
  n4 as formatRRule,
  aX2 as formatRelDate,
  aY2 as formatRelTime,
  formatSceneProblems,
  getAccountInfo,
  j as getActiveRuntimeType,
  l as getActiveSessionToken,
  k as getActiveZoneGatewayOrigin,
  getAppDataDir,
  getAppDid,
  getAppId,
  getAppInstanceId,
  getAppSetting,
  g4 as getBuckyApi,
  getBuckyOSConfig,
  getCurrentIdentity,
  getCurrentWalletUser,
  h as getCurrentWalletUserFromHost,
  r3 as getDidIdentifier,
  q3 as getDidMethod,
  getKEventClient,
  c6 as getRecording,
  c4 as getRecordingStatus,
  a12 as getRuntimeEnvironment,
  getRuntimeType,
  getServiceRpcClient,
  getSystemConfigClient,
  getTaskManagerClient,
  getUserPreferences,
  getVerifyHubClient,
  getWorkflowClient,
  getZoneHostName,
  getZoneServiceURL,
  bX2 as hasControlSource,
  h2 as hashPassword,
  bC2 as homeControlDir,
  bD2 as homeExportDir,
  ak as identityAllows,
  aj as identityKey,
  aM2 as importFootprint,
  cu as indentPlace,
  initBuckyOS,
  P as inputPrompt,
  ac2 as insertRecordOp,
  t2 as isAiccAiMethod,
  s2 as isAiccApiTokenId,
  isAppPath,
  isBrowserOpenMode,
  isBrowserOpenModes,
  g3 as isBuckyOSAgentDocument,
  j3 as isBuckyOSDIDObjectCard,
  f3 as isBuckyOSDeviceDocument,
  c10 as isBuckyOSDeviceMiniDocument,
  e3 as isBuckyOSLocalNodeIdentityConfig,
  b11 as isBuckyOSOwnerDocument,
  d3 as isBuckyOSZoneBootDocument,
  k3 as isBuckyOSZoneConfig,
  h4 as isBuckyOSZoneDocument,
  af2 as isClosedStatus,
  o4 as isDate,
  u as isExternalPrincipal,
  isFinalSchemaUrl,
  q4 as isLeap,
  K as isNotifyClosed,
  a42 as isOrderKey,
  aZ2 as isRelative,
  bL2 as isSourcePath,
  bc as isTerminalTaskPhase,
  i4 as isTimeZone,
  ac as isUserGroupRefTag,
  i3 as isW3CDIDDocumentBase,
  aq as issueAppCustomerLink,
  ap as issueAppLoginCode,
  bA2 as joinPath,
  cy as liftChildrenOps,
  c5 as listRecordings,
  au2 as localDate,
  B3 as localDay,
  login,
  at as loginByAppAccessToken,
  loginByBrowserSSO,
  loginByPassword,
  loginByRuntimeSession,
  logout,
  w as mailboxAddress,
  x as mailboxResource,
  cX as markdownToBlocks,
  cQ as move,
  Y as msgMachineData,
  n3 as namelib,
  a as ndm,
  d as ndm_proxy,
  n as ndn,
  a72 as newRecordId,
  bg2 as noUiDialogs,
  normalizeAjvErrors,
  normalizeZoneHostname,
  T as notifyAnswerToTaskResult,
  O as notifyCategoryFromSessionId,
  L as notifyCategorySessionId,
  _ as notifyMessageData,
  X as notifyUrl,
  o3 as objectUrl,
  F3 as occurrenceId,
  c8 as onRecordingState,
  onUserPreferencesChanged,
  openExternalUrl,
  openRdb,
  cG as optionAdd,
  as2 as orderAt,
  cw as orderKeyAt,
  a52 as orderKeyBetween,
  a62 as orderKeysBetween,
  ci as orderSourceFields,
  ck as orderToSourceRecord,
  E3 as originalOf,
  cv as outdentPlace,
  cz as outlineText,
  bK2 as outputProblems,
  bI2 as packBuildFiles,
  af as parseAccessDenial,
  bH as parseAppId,
  bK as parseAppInstanceId,
  ar as parseAppLoginExchangeResult,
  parseAppOpenUrl,
  parseAppWindowId,
  o2 as parseBuckyOSDIDDocument,
  m3 as parseBuckyOSDeviceMiniDocument,
  l3 as parseBuckyOSOwnerDocument,
  parseBuckyosUrl,
  ai as parseCurrentIdentity,
  G3 as parseOccurrenceId,
  p4 as parseRRule,
  aV2 as parseRelDate,
  aW2 as parseRelTime,
  a_2 as parseRelativeInput,
  parseSessionTokenClaims,
  parseSystemOpenApp,
  D2 as parseVideoPrompt,
  p3 as parseW3CDIDDocumentBase,
  t as parseZoneUserType,
  c1 as pauseRecording,
  ax2 as pendingEvents,
  aa2 as peopleOf,
  aQ2 as personalFootprints,
  i as pikg,
  a14 as placeFields,
  cR as placeViewport,
  p as portableName,
  prepareRdbUpgrade,
  Q as promptOptions,
  c42 as pullControl,
  as as randomAppLoginNonce,
  rdbUpgradeStatus,
  readAppOpenRequest,
  readAppWindowDeclaration,
  c12 as readBuildState,
  cj as readOrderSource,
  aR2 as readPersonalFootprints,
  r4 as readUserPreferences,
  bY as recognizeBuckyosLink,
  a82 as recordRef,
  a92 as recordRefId,
  I2 as recurrencePresets,
  aN2 as redactFootprint,
  b02 as relBaseOf,
  aU2 as relDateOf,
  aT2 as relDayOf,
  b12 as relZone,
  b92 as relativeDayNumber,
  b62 as relativeSortKey,
  a$2 as relativeText,
  removeEvent,
  cP as rename,
  bl2 as resolveBindings,
  r as resolveDidFromHost,
  resolveOpenApp,
  b22 as resolveRelDate,
  b32 as resolveRelTimeMs,
  b42 as resolveRelative,
  resolve_did,
  c2 as resumeRecording,
  sceneInstanceObjId,
  sceneProblems,
  aG2 as scheduleBoardOps,
  X2 as scheduleLabel,
  schemaDocumentProblem,
  schemaMatches,
  schemaObjId,
  D4 as seriesStartOf,
  setAppSetting,
  cS as setProps,
  ab2 as setValuesOps,
  bc2 as shiftDateValue,
  b82 as shiftRelative,
  bP2 as slotCells,
  s as sn,
  b72 as sortRelative,
  am2 as sortTodos,
  bE2 as sourceStateKey,
  b$2 as sourcesDigest,
  bG2 as sourcesKey,
  a22 as standardTableKind,
  a32 as standardTableOp,
  c0 as startRecording,
  al2 as statusLook,
  bj2 as stepsOnBind,
  c3 as stopRecording,
  subscribeKEvent,
  cs as subtreeLevels,
  cq as subtreeOf,
  systemAppUrl,
  systemOpenAppUrl,
  cI as tableBaseDate,
  cK as tableConfig,
  cE as tableDelete,
  cC as tableInsert,
  cD as tableSet,
  cH as tableTree,
  cJ as tableView,
  bn as taskEventProgressCounts,
  b9 as taskMgrErrorCode,
  b7 as taskMgrTaskEventPath,
  b8 as taskMgrTreeEventPath,
  bR2 as templateDir,
  cL as textAppend,
  cO as textDeleteBlocks,
  cN as textReplaceAll,
  cM as textReplaceBlock,
  bb2 as toConcrete,
  ba2 as toRelative,
  an2 as todoAddOps,
  _2 as todoAssigneeField,
  ao2 as todoCompleteOps,
  ah2 as todoDueDate,
  Y2 as todoFields,
  ag2 as todoItem,
  aq2 as todoMoveOps,
  ai2 as todoOverdue,
  Z2 as todoParentField,
  ap2 as todoSkipOps,
  ar2 as todoUpdateOps,
  $2 as todoUpgradeOps,
  cr as topmostOf,
  cm as treeDeclOf,
  cx as treeMoveOps,
  co as treeOf,
  cp as treePath,
  c02 as unbuiltChanges,
  x2 as validateAiccMessage,
  C2 as validateDecisionAnswers,
  B2 as validateDecisionRequest,
  U as validateNotifyAnswer,
  G2 as validateVideoEdit,
  F2 as validateVideoGeneration,
  E2 as validateVideoOutput,
  bT2 as verifyBundle,
  H2 as videoGenerationRequirement,
  av2 as viewerTimeZone,
  a1 as waitNotify,
  x3 as wallToInstant,
  walletSignWithActiveDid,
  bW as walletUserHasSnAccount,
  c52 as watchControl,
  w3 as weekdayOf,
  c22 as writeBuildState,
  bY2 as writeHomeFile,
  b_2 as writeSourceFile,
  y3 as ymdOf,
  zoneActionUrl,
  v3 as zonedParts,
  z3 as zonedToUtc
};
//# sourceMappingURL=node.mjs.map
