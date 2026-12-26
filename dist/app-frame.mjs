import { readZoneContent, SystemDialogError, isOpenRequest, readContentHints, ShareError, readShareMessage, systemOpenUrl, isTransferableRef, isTransferableSession, SELECT_DIALOG_PATH, readSelectDialogResult, SHARE_DIALOG_PATH, readShareDialogResult, SYSTEM_DIALOG_ERROR_CODES } from "./content.mjs";
import { readAppOpenRequest, systemAppUrl, appWindowId } from "./open-app.mjs";
import { g as getBuckyApi, s as setFrameAppearance } from "./user_preferences-1d49850a.mjs";
import { MAX_CONTENT_REFS, CONTENT_REFS_FORMAT, readContentRefs, newOfferId } from "./transfer.mjs";
import "./object_url-9f48e397.mjs";
import "./ndn_types-3bdb04a8.mjs";
const dialogErrorCode = (value) => SYSTEM_DIALOG_ERROR_CODES.includes(value) ? value : "protocol";
const HEADER_EVENTS = ["search", "item", "menu", "title", "list", "address", "address_action"];
const HEADER_V2_CAPABILITY = "header.v2";
const HEADER_V3_CAPABILITY = "header.v3";
const text = (value, max) => typeof value === "string" ? value.slice(0, max) : void 0;
function readHeaderList(value, read) {
  if (!Array.isArray(value))
    return [];
  return value.slice(0, 32).flatMap((entry) => {
    const v = entry;
    if (!v || typeof v !== "object" || typeof v.id !== "string" || !v.id || v.id.length > 128 || typeof v.label !== "string")
      return [];
    return [read(v, { id: v.id, label: v.label.slice(0, 128) })];
  });
}
const readItems = (value) => readHeaderList(value, (v, base) => ({ ...base, ...v.active === true ? { active: true } : {} }));
const readMenu = (value) => readHeaderList(value, (v, base) => ({
  ...base,
  ...typeof v.icon === "string" ? { icon: v.icon.slice(0, 2048) } : {},
  ...v.danger === true ? { danger: true } : {},
  ...v.active === true ? { active: true } : {}
}));
function readAction(value) {
  const [action] = readHeaderList([value], (v, base) => ({ ...base, ...typeof v.icon === "string" ? { icon: v.icon.slice(0, 2048) } : {} }));
  return action;
}
function readSecondRow(value) {
  if (value === null)
    return null;
  if (!value || typeof value !== "object")
    return void 0;
  const v = value;
  if (v.kind === "tabs" || v.kind === "path")
    return { kind: v.kind, items: readItems(v.items) };
  if (v.kind !== "address")
    return void 0;
  const placeholder = text(v.placeholder, 128);
  const action = readAction(v.action);
  return {
    kind: "address",
    value: text(v.value, 2048) ?? "",
    ...placeholder !== void 0 ? { placeholder } : {},
    ...v.loading === true ? { loading: true } : {},
    ...v.secure === true ? { secure: true } : {},
    ...action ? { action } : {}
  };
}
function readHeader(p) {
  const header = {};
  const title = text(p.title, 256);
  if (title !== void 0)
    header.title = title;
  if (p.subtitle === null)
    header.subtitle = null;
  else if (typeof p.subtitle === "string")
    header.subtitle = p.subtitle.slice(0, 256);
  if (Array.isArray(p.title_menu))
    header.title_menu = readMenu(p.title_menu);
  if (p.title_panel === null)
    header.title_panel = null;
  else if (p.title_panel && typeof p.title_panel === "object")
    header.title_panel = p.title_panel.open === true ? { open: true } : {};
  if (p.list === null)
    header.list = null;
  else if (p.list && typeof p.list === "object")
    header.list = p.list.active === true ? { active: true } : {};
  const secondRow = readSecondRow(p.second_row);
  if (secondRow !== void 0)
    header.second_row = secondRow;
  if (Array.isArray(p.menu))
    header.menu = readMenu(p.menu);
  if (p.search === null)
    header.search = null;
  else if (p.search && typeof p.search === "object") {
    const search = p.search;
    const placeholder = text(search.placeholder, 128), value = text(search.value, 1024);
    header.search = { ...placeholder !== void 0 ? { placeholder } : {}, ...value !== void 0 ? { value } : {} };
  }
  if (typeof p.back === "boolean")
    header.back = p.back;
  return header;
}
const px = (value) => typeof value === "number" && Number.isFinite(value) ? Math.min(Math.max(Math.round(value), 0), 4096) : 0;
function readInsets(value) {
  if (!value || typeof value !== "object")
    return void 0;
  const v = value;
  return { top: px(v.top), bottom: px(v.bottom) };
}
function windowTransport(peer, origin) {
  return {
    post: (message, transfer) => {
      var _a;
      return (_a = peer()) == null ? void 0 : _a.postMessage(message, origin, transfer ?? []);
    },
    onMessage: (cb) => {
      const own = window;
      const listener = (event) => {
        if (event.source === peer() && event.origin === origin)
          cb(event.data, event.ports);
      };
      own.addEventListener("message", listener);
      return () => own.removeEventListener("message", listener);
    }
  };
}
function bridgeTransport(api) {
  return {
    post: (message) => {
      void Promise.resolve(api.call("frame.post", message)).catch(() => {
      });
    },
    onMessage: (cb) => api.on("frame.message", cb)
  };
}
const envelope = (type, payload, extra = {}) => ({ protocol: "buckyos.app-frame", version: 1, type, payload, ...extra });
const isMessage = (value) => {
  if (!value || typeof value !== "object")
    return false;
  const v = value;
  return v.protocol === "buckyos.app-frame" && v.version === 1 && typeof v.type === "string" && !!v.payload && typeof v.payload === "object";
};
const SHARE_CAPABILITY = "share";
function receivedShare(message) {
  return {
    ...message,
    items: message.items.map((item) => {
      if (item.kind !== "file")
        return item;
      const { url, ...file } = item;
      const read = async () => {
        let content;
        try {
          const response = await fetch(new URL(url, window.location.origin).href, { cache: "no-store", credentials: "omit" });
          if (response.status === 404)
            throw new ShareError("expired", `${file.name}: the share has ended`);
          if (!response.ok)
            throw new ShareError("failed", `${file.name}: HTTP ${response.status}`);
          content = await response.blob();
        } catch (error) {
          throw error instanceof ShareError ? error : new ShareError("failed", `${file.name}: ${error instanceof Error ? error.message : String(error)}`);
        }
        if (content.size !== file.size)
          throw new ShareError("failed", `${file.name}: ${content.size} of ${file.size} bytes`);
        return new File([content], file.name, { type: file.mime });
      };
      return { ...file, read };
    })
  };
}
const TRANSFER_CAPABILITY = "transfer.v1";
const TRANSFER_ERROR_CODES = ["unsupported", "stale", "denied"];
class TransferError extends Error {
  constructor(code, message) {
    super(message ?? `Transfer: ${code}`);
    this.code = code;
    this.name = "TransferError";
  }
}
const TRANSFER_ID = /^[A-Za-z0-9_-]{16,128}$/;
const DOCUMENT_ID = /^[A-Za-z0-9_-]{8,128}$/;
const FORMAT_NAME = /^(?:files|[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126})$/;
const ITEM_KINDS = ["zone-file", "zone-folder", "local-file", "text", "object"];
const OPERATIONS = ["copy", "move", "link"];
const ITEM_STATUSES = ["done", "accepted", "skipped", "failed", "cancelled"];
const MAX_FORMATS = 32;
const MAX_INLINE = 1024 * 1024;
const MAX_STRING_VALUE = 16 * 1024 * 1024;
const TRANSFER_TIMEOUT = { offer: 5e3, probe: 1500, read: 1e4, deliver: 15e3, status: 3e3 };
const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const isTransferId = (v) => typeof v === "string" && TRANSFER_ID.test(v);
const isItemKey = (v) => typeof v === "string" && /^(0|[1-9]\d{0,5})$/.test(v);
const isFormat = (v) => typeof v === "string" && FORMAT_NAME.test(v);
const readOperations = (v) => {
  if (!Array.isArray(v) || !v.length || v.length > 3 || !v.every((o) => OPERATIONS.includes(o)))
    return void 0;
  return [...new Set(v)];
};
const readFormats = (v) => Array.isArray(v) && v.length && v.length <= MAX_FORMATS && v.every(isFormat) ? [...new Set(v)] : void 0;
const readPoint = (v) => {
  if (v === "focus")
    return "focus";
  return isObject(v) && Number.isFinite(v.x) && Number.isFinite(v.y) ? { x: v.x, y: v.y } : void 0;
};
const readStringMap = (v, maxEntries, maxLength) => {
  if (!isObject(v))
    return void 0;
  const entries = Object.entries(v);
  if (entries.length > maxEntries || !entries.every(([key, value]) => key.length <= 128 && typeof value === "string" && value.length <= maxLength))
    return void 0;
  return Object.fromEntries(entries);
};
const transferCode = (v) => TRANSFER_ERROR_CODES.includes(v) ? v : "unsupported";
function readTransferOffer(value) {
  if (!isObject(value) || !isTransferId(value.offerId) || !["copy", "cut", "drag"].includes(value.purpose))
    return void 0;
  if (!Number.isSafeInteger(value.generation) || value.generation < 0)
    return void 0;
  if (!Array.isArray(value.items) || !value.items.length || value.items.length > MAX_CONTENT_REFS)
    return void 0;
  let inlineSize = 0;
  const items = [];
  for (const raw of value.items) {
    if (!isObject(raw) || !ITEM_KINDS.includes(raw.kind))
      return void 0;
    const formats = readFormats(raw.formats), operations = readOperations(raw.operations);
    if (!formats || !operations)
      return void 0;
    const item = { kind: raw.kind, formats, operations };
    if (raw.inline !== void 0) {
      const inline = readStringMap(raw.inline, MAX_FORMATS, MAX_INLINE);
      if (!inline || !Object.keys(inline).every((f) => formats.includes(f)))
        return void 0;
      inlineSize += Object.values(inline).reduce((n, s) => n + s.length, 0);
      if (inlineSize > MAX_INLINE)
        return void 0;
      item.inline = inline;
    }
    items.push(item);
  }
  const offer = { offerId: value.offerId, purpose: value.purpose, generation: value.generation, items };
  if (value.scope !== void 0) {
    const scope = readStringMap(value.scope, 8, 512);
    if (!scope)
      return void 0;
    offer.scope = scope;
  }
  return offer;
}
function readProbeItems(value) {
  if (!Array.isArray(value) || !value.length || value.length > MAX_CONTENT_REFS)
    return void 0;
  const items = [];
  for (const raw of value) {
    if (!isObject(raw) || !isItemKey(raw.itemKey) || !ITEM_KINDS.includes(raw.kind))
      return void 0;
    const formats = readFormats(raw.formats), operations = readOperations(raw.operations);
    if (!formats || !operations)
      return void 0;
    items.push({ itemKey: raw.itemKey, kind: raw.kind, formats, operations });
  }
  return items;
}
function readTransferProbe(value) {
  if (!isObject(value) || !isTransferId(value.operationId) || !Number.isSafeInteger(value.seq))
    return void 0;
  const items = readProbeItems(value.items), at = readPoint(value.at);
  return items && at ? { operationId: value.operationId, seq: value.seq, items, at } : void 0;
}
function readTransferProbeAnswer(value, probe) {
  if (!isObject(value) || typeof value.targetId !== "string" || !value.targetId || value.targetId.length > 256 || !Array.isArray(value.accept))
    return null;
  const shown = new Map(probe.items.map((item) => [item.itemKey, item]));
  const seen = /* @__PURE__ */ new Set();
  const accept = [];
  for (const raw of value.accept) {
    if (!isObject(raw) || typeof raw.itemKey !== "string" || seen.has(raw.itemKey))
      continue;
    const item = shown.get(raw.itemKey);
    if (!item || !item.formats.includes(raw.format) || !item.operations.includes(raw.operation))
      continue;
    seen.add(raw.itemKey);
    accept.push({ itemKey: raw.itemKey, format: raw.format, operation: raw.operation });
  }
  if (!accept.length)
    return null;
  return { targetId: value.targetId, accept, action: typeof value.action === "string" ? value.action.slice(0, 200) : "" };
}
function readTransferReadRequest(value) {
  if (!isObject(value) || !isTransferId(value.operationId) || !isTransferId(value.offerId) || !Number.isSafeInteger(value.generation))
    return void 0;
  if (!Array.isArray(value.items) || !value.items.length || value.items.length > MAX_CONTENT_REFS)
    return void 0;
  const items = [];
  for (const raw of value.items) {
    if (!isObject(raw) || !isItemKey(raw.itemKey) || !isFormat(raw.format))
      return void 0;
    items.push({ itemKey: raw.itemKey, format: raw.format });
  }
  return { operationId: value.operationId, offerId: value.offerId, generation: value.generation, items };
}
const isFileValue = (v) => typeof File !== "undefined" && v instanceof File;
const isBlobValue = (v) => typeof Blob !== "undefined" && v instanceof Blob;
function readTransferValue(format, value) {
  if (format === CONTENT_REFS_FORMAT) {
    if (typeof value === "string") {
      const items = readContentRefs(value);
      return (items == null ? void 0 : items.length) === 1 ? items[0] : void 0;
    }
    return readZoneContent(value);
  }
  if (format === "files")
    return isFileValue(value) ? value : void 0;
  if (typeof value === "string")
    return value.length <= MAX_STRING_VALUE ? value : void 0;
  return isBlobValue(value) && !format.startsWith("text/") ? value : void 0;
}
function readDeliveryItems(value) {
  if (!Array.isArray(value) || !value.length || value.length > MAX_CONTENT_REFS)
    return void 0;
  const items = [];
  for (const raw of value) {
    if (!isObject(raw) || !isItemKey(raw.itemKey) || !isFormat(raw.format))
      return void 0;
    const clean = readTransferValue(raw.format, raw.value);
    if (clean === void 0)
      return void 0;
    items.push({ itemKey: raw.itemKey, format: raw.format, value: clean });
  }
  return items;
}
function readTransferDelivery(value) {
  if (!isObject(value) || !isTransferId(value.operationId) || typeof value.targetId !== "string" || !value.targetId || value.targetId.length > 256)
    return void 0;
  if (!OPERATIONS.includes(value.operation))
    return void 0;
  const at = readPoint(value.at), items = readDeliveryItems(value.items);
  return at && items ? { operationId: value.operationId, targetId: value.targetId, operation: value.operation, at, items } : void 0;
}
function readTransferDeliveryResult(value, delivered) {
  if (!isObject(value) || !["done", "accepted", "cancelled", "failed"].includes(value.status) || !Array.isArray(value.items))
    return void 0;
  const given = /* @__PURE__ */ new Map();
  for (const raw of value.items) {
    if (!isObject(raw) || typeof raw.itemKey !== "string" || !ITEM_STATUSES.includes(raw.status))
      continue;
    given.set(raw.itemKey, { status: raw.status, ...typeof raw.error === "string" ? { error: raw.error.slice(0, 200) } : {} });
  }
  return {
    status: value.status,
    items: delivered.map(({ itemKey }) => ({ itemKey, ...given.get(itemKey) ?? { status: "failed", error: "no_result" } }))
  };
}
function readTransferReadValues(value, request, options) {
  const given = /* @__PURE__ */ new Map();
  if (Array.isArray(value))
    for (const raw of value) {
      if (isObject(raw) && typeof raw.itemKey === "string" && typeof raw.format === "string")
        given.set(`${raw.itemKey}
${raw.format}`, raw);
    }
  return request.items.map(({ itemKey, format }) => {
    const raw = given.get(`${itemKey}
${format}`);
    if (!raw)
      return { itemKey, format, error: "failed" };
    if ("error" in raw && raw.error !== void 0)
      return { itemKey, format, error: raw.error === "failed" ? "failed" : transferCode(raw.error) };
    if (format === "files" && !options.files)
      return { itemKey, format, error: "unsupported" };
    const clean = readTransferValue(format, raw.value);
    return clean === void 0 ? { itemKey, format, error: "failed" } : { itemKey, format, value: clean };
  });
}
const portLink = (documentId, port, receive) => {
  var _a;
  port.onmessage = (event) => receive(event.data);
  (_a = port.start) == null ? void 0 : _a.call(port);
  return { documentId, post: (message) => port.postMessage(message), close: () => {
    port.onmessage = null;
    port.close();
  } };
};
const FRAME_NAME_PREFIX = "buckyos.app-frame:";
function appFrameName(nonce) {
  return FRAME_NAME_PREFIX + nonce;
}
const OPEN_LIMIT = 5;
class AppFrameHost {
  constructor(options) {
    this.ready = false;
    this.capabilities = [];
    this.header = {};
    this.pending = /* @__PURE__ */ new Map();
    this.opens = /* @__PURE__ */ new Map();
    this.dialogOpen = false;
    this.transferPending = /* @__PURE__ */ new Map();
    this.callbacks = options;
    this.framed = !options.transport;
    this.init = options.transport ? { ...options.init, nonce: "" } : options.init;
    this.channel = options.transport ?? windowTransport(options.target, options.origin);
    this.detach = this.channel.onMessage((message, ports) => this.receive(message, ports));
  }
  /** The App document whose transfer link is bound (`transfer.v1`); undefined when none is. */
  get transferDocument() {
    var _a;
    return (_a = this.transferLink) == null ? void 0 : _a.documentId;
  }
  limited(type) {
    const recent = (this.opens.get(type) ?? []).filter((t) => t > Date.now() - 1e4);
    this.opens.set(type, recent);
    if (recent.length >= OPEN_LIMIT)
      return true;
    recent.push(Date.now());
    return false;
  }
  async appOpen(id, payload) {
    const reply = (result) => {
      if (this.ready)
        this.channel.post(envelope("app.openResult", result, { replyTo: id }));
    };
    if (!this.callbacks.onAppOpen)
      return reply({ ok: false, code: "unsupported" });
    const request = readAppOpenRequest(payload);
    if (!request || this.limited("app.open"))
      return reply({ ok: false, code: "denied" });
    try {
      reply(await this.callbacks.onAppOpen(request));
    } catch {
      reply({ ok: false, code: "denied" });
    }
  }
  async systemDialog(id, path, params) {
    const reply = (payload) => {
      if (this.ready)
        this.channel.post(envelope("sysdlg.openResult", payload, { replyTo: id }));
    };
    if (!this.callbacks.onSystemDialog || typeof path !== "string")
      return reply({ ok: false, code: "unsupported" });
    if (this.dialogOpen)
      return reply({ ok: false, code: "busy" });
    this.dialogOpen = true;
    try {
      reply(await this.callbacks.onSystemDialog(path, params));
    } catch (error) {
      reply({ ok: false, code: error instanceof SystemDialogError ? error.code : "closed" });
    } finally {
      this.dialogOpen = false;
    }
  }
  receive(m, ports) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _i, _j, _k, _l, _m, _n, _o, _p, _q, _r, _s;
    if (!isMessage(m))
      return;
    const p = m.payload;
    if (m.type === "frame.hello") {
      if (!Array.isArray(p.appCapabilities))
        return;
      if (this.framed) {
        if (p.nonce !== this.init.nonce)
          return;
      } else {
        if (typeof p.nonce !== "string" || !p.nonce || p.nonce.length > 128)
          return;
        if (p.nonce !== this.init.nonce) {
          this.failPending("App frame reloaded");
          this.dropTransfer();
        }
        this.init = { ...this.init, nonce: p.nonce };
      }
      if (this.transferLink && this.transferLink.documentId !== p.documentId)
        this.dropTransfer();
      this.ready = true;
      this.capabilities = p.appCapabilities.filter((c) => typeof c === "string");
      const { share, ...rest } = this.init;
      const takesShare = this.capabilities.includes(SHARE_CAPABILITY);
      this.send("frame.init", share && !takesShare ? rest : this.init);
      if (share && !takesShare)
        (_b = (_a = this.callbacks).onShareUnsupported) == null ? void 0 : _b.call(_a, share.requestId);
      if (this.focused !== void 0)
        this.send("frame.focusChanged", { focused: this.focused });
      if (Object.keys(this.header).length) {
        this.header = {};
        (_d = (_c = this.callbacks).onHeader) == null ? void 0 : _d.call(_c, {});
      }
      (_f = (_e = this.callbacks).onReady) == null ? void 0 : _f.call(_e);
      return;
    }
    if (!this.ready)
      return;
    if (m.type === "transfer.connect") {
      this.connectTransfer(p, ports);
      return;
    }
    if (m.type.startsWith("transfer.")) {
      if (!this.framed && this.transferLink)
        this.receiveTransfer(m, this.transferLink);
      return;
    }
    if (m.replyTo) {
      const pending = this.pending.get(m.replyTo);
      if (pending && m.type === pending.type + "Result") {
        clearTimeout(pending.timer);
        this.pending.delete(m.replyTo);
        pending.resolve(m.payload);
      }
      return;
    }
    if (m.type === "window.setTitle" && typeof p.title === "string")
      (_h = (_g = this.callbacks).onTitle) == null ? void 0 : _h.call(_g, p.title.slice(0, 256), p.dirty === true);
    if (m.type === "window.requestClose")
      (_j = (_i = this.callbacks).onRequestClose) == null ? void 0 : _j.call(_i);
    if (m.type === "header.set") {
      this.header = { ...this.header, ...readHeader(p) };
      (_l = (_k = this.callbacks).onHeader) == null ? void 0 : _l.call(_k, this.header);
    }
    if (m.type === "frame.scroll" && typeof p.top === "number" && Number.isFinite(p.top))
      (_n = (_m = this.callbacks).onScroll) == null ? void 0 : _n.call(_m, { top: Math.max(p.top, 0), end: p.end === true });
    if (m.type === "share.result" && typeof p.requestId === "string" && (p.status === "done" || p.status === "canceled")) {
      if (((_o = this.init.share) == null ? void 0 : _o.requestId) === p.requestId)
        this.init = { ...this.init, share: void 0 };
      (_q = (_p = this.callbacks).onShareResult) == null ? void 0 : _q.call(_p, { requestId: p.requestId, status: p.status });
    }
    if (m.type === "app.open" && typeof m.id === "string")
      void this.appOpen(m.id, p);
    if (m.type === "sysdlg.open" && typeof m.id === "string")
      void this.systemDialog(m.id, p.path, p.params);
    if (m.type === "content.open" && (p.target === "default" || p.target === "preview" || p.target === "chooser")) {
      const request = { ...p.request, requestId: crypto.randomUUID() };
      if (!isOpenRequest(request) || this.limited("content.open"))
        return;
      (_s = (_r = this.callbacks).onContentOpen) == null ? void 0 : _s.call(_r, request, p.target, { newWindow: p.newWindow === true, hints: readContentHints(p.hints) });
    }
  }
  update(init) {
    this.init = { ...this.init, ...init };
  }
  /** Reports whether the App's window is the focused one; only a change is sent. */
  setFocused(focused) {
    if (this.focused === focused)
      return;
    this.focused = focused;
    this.send("frame.focusChanged", { focused });
  }
  /** Tells the App what happened in the header the host draws for it. */
  headerEvent(event) {
    this.send("header.event", event);
  }
  /** Tells the App how much of its page the host covers (`header.v2`); only a change is sent. */
  setInsets(insets) {
    var _a;
    const next = { top: px(insets.top), bottom: px(insets.bottom) };
    if (((_a = this.init.insets) == null ? void 0 : _a.top) === next.top && this.init.insets.bottom === next.bottom)
      return;
    this.init = { ...this.init, insets: next };
    this.send("frame.insets", next);
  }
  send(type, payload) {
    if (this.ready)
      this.channel.post(envelope(type, payload));
  }
  request(type, payload, timeout = 3e3) {
    if (!this.ready)
      return Promise.reject(new Error("App frame is not ready"));
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("App frame timed out"));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer, type });
      this.channel.post(envelope(type, payload, { id }));
    });
  }
  async open(request) {
    if (!this.capabilities.includes("open"))
      return { accepted: false };
    return await this.request("frame.open", { request });
  }
  /** Gives a share to the open App; false when it refuses this one. Rejects with a `ShareError` when the App takes none. */
  async share(share) {
    if (!this.ready || !this.capabilities.includes(SHARE_CAPABILITY))
      throw new ShareError("unsupported", "The App does not take shares");
    return (await this.request("frame.share", { share })).accepted === true;
  }
  async beforeClose(reason = "user") {
    if (!this.ready || !this.capabilities.includes("beforeClose"))
      return "allow";
    const r = await this.request("frame.beforeClose", { reason });
    return r.decision === "allow" || r.decision === "pending" ? r.decision : "deny";
  }
  async back() {
    if (!this.capabilities.includes("back"))
      return false;
    return (await this.request("frame.back", {})).handled === true;
  }
  failPending(reason) {
    this.pending.forEach((p) => {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    });
    this.pending.clear();
  }
  /** Binds the transfer link of the document that just shook hands: its port (framed) or the bridge. */
  connectTransfer(p, ports) {
    var _a, _b;
    const port = (ports == null ? void 0 : ports.length) === 1 ? ports[0] : void 0;
    const refuse = () => ports == null ? void 0 : ports.forEach((x) => x.close());
    if (!this.init.shellCapabilities.includes(TRANSFER_CAPABILITY) || !this.capabilities.includes(TRANSFER_CAPABILITY))
      return refuse();
    if (typeof p.documentId !== "string" || !DOCUMENT_ID.test(p.documentId) || (this.framed ? !port : !!(ports == null ? void 0 : ports.length)))
      return refuse();
    this.dropTransfer();
    const documentId = p.documentId;
    let link;
    if (port)
      link = portLink(documentId, port, (message) => {
        if (this.transferLink === link)
          this.receiveTransfer(message, link);
      });
    else
      link = { documentId, post: (message) => this.channel.post(message), close: () => {
      } };
    this.transferLink = link;
    (_b = (_a = this.callbacks).onTransferConnect) == null ? void 0 : _b.call(_a, documentId);
  }
  /** Drops the transfer link: every request waiting on it fails `stale`, its offers are void. */
  dropTransfer() {
    var _a, _b;
    const link = this.transferLink;
    if (!link)
      return;
    this.transferLink = void 0;
    link.close();
    this.transferPending.forEach((p) => {
      clearTimeout(p.timer);
      p.reject(new TransferError("stale", "The App document changed"));
    });
    this.transferPending.clear();
    (_b = (_a = this.callbacks).onTransferDisconnect) == null ? void 0 : _b.call(_a, link.documentId);
  }
  receiveTransfer(m, link) {
    var _a, _b;
    if (!isMessage(m))
      return;
    const p = m.payload;
    if (m.replyTo) {
      const pending = this.transferPending.get(m.replyTo);
      if (pending && m.type === pending.type + "Result") {
        clearTimeout(pending.timer);
        this.transferPending.delete(m.replyTo);
        pending.resolve(m.payload);
      }
      return;
    }
    if (m.type === "transfer.offer" && typeof m.id === "string") {
      const id = m.id;
      const reply = (payload) => {
        if (this.transferLink === link)
          link.post(envelope("transfer.offerResult", payload, { replyTo: id }));
      };
      const offer = readTransferOffer(p);
      if (!offer)
        return reply({ ok: false, code: "unsupported" });
      if (!this.callbacks.onTransferOffer)
        return reply({ ok: false, code: "unsupported" });
      void Promise.resolve().then(() => this.callbacks.onTransferOffer(offer, link.documentId)).then((result) => reply(result.ok ? { ok: true } : { ok: false, code: transferCode(result.code) }), () => reply({ ok: false, code: "denied" }));
      return;
    }
    if (m.type === "transfer.cancel" && isTransferId(p.offerId))
      (_b = (_a = this.callbacks).onTransferWithdraw) == null ? void 0 : _b.call(_a, p.offerId, link.documentId);
  }
  transferRequest(type, payload, timeout) {
    const link = this.transferLink;
    if (!this.ready || !link)
      return Promise.reject(new TransferError("stale", "No transfer link"));
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.transferPending.delete(id);
        reject(new TransferError("timeout"));
      }, timeout);
      this.transferPending.set(id, { resolve, reject, timer, type });
      link.post(envelope(type, payload, { id }));
    }).then((reply) => {
      const r = isObject(reply) ? reply : {};
      if (r.ok !== true)
        throw new TransferError(transferCode(r.code));
      return r;
    });
  }
  /** Asks the App what it would do with these items at a point of its page or at its focus; null when nothing. */
  async transferProbe(probe, timeout = TRANSFER_TIMEOUT.probe) {
    const r = await this.transferRequest("transfer.probe", probe, timeout);
    return r.answer === null ? null : readTransferProbeAnswer(r.answer, probe);
  }
  /** Reads representations of a selection the App offered. Each value is checked by its format. */
  async transferRead(read, timeout = TRANSFER_TIMEOUT.read) {
    const r = await this.transferRequest("transfer.read", read, timeout);
    return readTransferReadValues(r.items, read, { files: this.framed });
  }
  /** Hands the chosen representations to the App; a retry with the same `operationId` must not commit twice. */
  async transferDeliver(delivery, timeout = TRANSFER_TIMEOUT.deliver) {
    if (!this.framed && delivery.items.some((item) => item.format === "files"))
      throw new TransferError("unsupported", "Local files cannot cross the bridge");
    const r = await this.transferRequest("transfer.deliver", delivery, timeout);
    const result = readTransferDeliveryResult(r.result, delivery.items);
    if (!result)
      throw new TransferError("unsupported", "Invalid delivery result");
    return result;
  }
  /** The final result of a delivery, by its `operationId`; null when the App does not know it. */
  async transferStatus(operationId, delivered, timeout = TRANSFER_TIMEOUT.status) {
    const r = await this.transferRequest("transfer.status", { operationId }, timeout);
    return r.result === null ? null : readTransferDeliveryResult(r.result, delivered) ?? null;
  }
  /** Tells the App an operation it took part in was dropped before it committed. */
  transferCancel(operationId) {
    var _a;
    (_a = this.transferLink) == null ? void 0 : _a.post(envelope("transfer.cancel", { operationId }));
  }
  dispose() {
    this.detach();
    this.failPending("App frame disposed");
    this.dropTransfer();
    this.ready = false;
  }
}
const DELIVERY_MEMORY = 64;
function embedderOrigin(accept) {
  var _a;
  if (window.parent === window)
    return getBuckyApi() && accept(window.location.origin) ? window.location.origin : null;
  const candidates = [(_a = window.location.ancestorOrigins) == null ? void 0 : _a[0], document.referrer];
  for (const candidate of candidates) {
    if (!candidate)
      continue;
    try {
      const origin = new URL(candidate).origin;
      if (accept(origin))
        return origin;
    } catch {
    }
  }
  return null;
}
const originInZone = (origin, zoneHost) => {
  try {
    const url = new URL(origin);
    return url.protocol === window.location.protocol && (url.hostname === zoneHost || url.hostname.endsWith(`.${zoneHost}`));
  } catch {
    return false;
  }
};
function openAppTab(systemOrigin, request) {
  var _a;
  const address = systemAppUrl(systemOrigin, request);
  if (((_a = window.navigator.userActivation) == null ? void 0 : _a.isActive) === false)
    return window.location.assign(address);
  if (request.mode === "new") {
    window.open(address, "_blank", "noopener");
    return;
  }
  const tab = window.open("", appWindowId(new URL(systemOrigin).hostname, request.app, request.window));
  if (!tab)
    return window.location.assign(address);
  let blank = false;
  try {
    blank = tab.location.href === "about:blank";
  } catch {
  }
  if (request.path !== void 0 || blank)
    tab.location.href = address;
  tab.focus();
}
class AppFrameClient {
  constructor(options) {
    this.options = options;
    this.header = {};
    this.dialogs = /* @__PURE__ */ new Map();
    this.appOpens = /* @__PURE__ */ new Map();
    this.documentId = newOfferId();
    this.transferPending = /* @__PURE__ */ new Map();
    this.deliveries = /* @__PURE__ */ new Map();
    this.generation = 0;
    this.shares = /* @__PURE__ */ new Set();
    const origin = new URL(options.shellOrigin).origin;
    const bridge = window.parent === window ? getBuckyApi() : void 0;
    this.native = !!bridge;
    const name = window.parent !== window ? window.name : "";
    this.nonce = (name == null ? void 0 : name.startsWith(FRAME_NAME_PREFIX)) ? name.slice(FRAME_NAME_PREFIX.length) : new URLSearchParams(window.location.hash.slice(1)).get("bfp") ?? (bridge ? crypto.randomUUID() : null);
    this.channel = bridge ? bridgeTransport(bridge) : windowTransport(() => window.parent, origin);
    this.detach = this.channel.onMessage((message) => {
      void this.receive(message);
    });
    this.applyInsets({ top: 0, bottom: 0 });
    if ((bridge || window.parent !== window) && this.nonce) {
      const hello = () => this.channel.post(envelope("frame.hello", { nonce: this.nonce, appCapabilities: [
        ...options.onOpen ? ["open"] : [],
        ...options.onBeforeClose ? ["beforeClose"] : [],
        ...options.onBack ? ["back"] : [],
        ...options.transfer ? [TRANSFER_CAPABILITY] : [],
        ...options.onShare ? [SHARE_CAPABILITY] : []
      ], ...options.transfer ? { documentId: this.documentId } : {} }));
      hello();
      this.helloTimer = setInterval(hello, 250);
      this.helloDeadline = setTimeout(() => clearInterval(this.helloTimer), bridge ? 1e4 : 1500);
    }
  }
  async receive(m) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _i, _j, _k, _l, _m, _n, _o, _p, _q, _r;
    if (!isMessage(m))
      return;
    const p = m.payload;
    if (m.type === "frame.init") {
      if (!this.nonce || p.nonce !== this.nonce || typeof p.locale !== "string" || !p.theme || typeof p.windowId !== "string" || p.launch && !isOpenRequest(p.launch))
        return;
      clearInterval(this.helloTimer);
      clearTimeout(this.helloDeadline);
      this.init = p;
      this.showAppearance({ theme: this.init.theme.mode === "dark" ? "dark" : "light", accent: this.init.theme.accent ?? null, locale: this.init.locale });
      this.title = void 0;
      this.focused = void 0;
      this.scrolled = void 0;
      if (Object.keys(this.header).length)
        this.send("header.set", this.header);
      this.applyInsets(readInsets(p.insets) ?? { top: 0, bottom: 0 });
      (_b = (_a = this.options).onInit) == null ? void 0 : _b.call(_a, this.init);
      this.connectTransfer();
      (_c = this.scrollSample) == null ? void 0 : _c.call(this);
      if (p.share)
        void this.receiveShare(p.share).then((accepted) => {
          if (!accepted)
            this.refuseShare(p.share);
        });
      return;
    }
    if (m.type.startsWith("transfer.")) {
      if (this.native && this.transferLink)
        void this.receiveTransfer(m, this.transferLink);
      return;
    }
    if (!this.init)
      return;
    if (m.type === "sysdlg.openResult") {
      const pending = m.replyTo ? this.dialogs.get(m.replyTo) : void 0;
      if (!pending)
        return;
      this.dialogs.delete(m.replyTo);
      if (p.ok !== true)
        return pending.reject(new SystemDialogError(dialogErrorCode(p.code)));
      const result = pending.read(p.result);
      if (result)
        pending.resolve(result);
      else
        pending.reject(new SystemDialogError("protocol"));
      return;
    }
    if (m.type === "app.openResult") {
      const code = p.code === "not_found" || p.code === "denied" ? p.code : "unsupported";
      if (m.replyTo)
        (_d = this.appOpens.get(m.replyTo)) == null ? void 0 : _d(p.ok === true ? { ok: true } : { ok: false, code });
      return;
    }
    if (m.type === "header.event") {
      if (!HEADER_EVENTS.includes(p.kind))
        return;
      (_f = (_e = this.options).onHeaderEvent) == null ? void 0 : _f.call(_e, { kind: p.kind, ...typeof p.id === "string" ? { id: p.id.slice(0, 128) } : {}, ...typeof p.value === "string" ? { value: p.value.slice(0, 2048) } : {} });
      return;
    }
    if (m.type === "frame.insets") {
      const insets = readInsets(p);
      if (insets) {
        this.init = { ...this.init, insets };
        this.applyInsets(insets);
      }
      return;
    }
    const reply = (payload) => this.channel.post(envelope(m.type + "Result", payload, { replyTo: m.id }));
    try {
      if (m.type === "frame.open" && isOpenRequest(p.request))
        reply(await ((_h = (_g = this.options).onOpen) == null ? void 0 : _h.call(_g, p.request)) ?? { accepted: false });
      if (m.type === "frame.share")
        reply({ accepted: await this.receiveShare(p.share) });
      if (m.type === "frame.beforeClose")
        reply({ decision: await ((_j = (_i = this.options).onBeforeClose) == null ? void 0 : _j.call(_i, p.reason)) ?? "allow" });
      if (m.type === "frame.back")
        reply({ handled: await ((_l = (_k = this.options).onBack) == null ? void 0 : _l.call(_k)) ?? false });
      if (m.type === "frame.themeChanged" && (p.mode === "dark" || p.mode === "light")) {
        this.showAppearance({ ...this.appearance, theme: p.mode, accent: typeof p.accent === "string" ? p.accent : null });
        (_n = (_m = this.options).onTheme) == null ? void 0 : _n.call(_m, p);
      }
      if (m.type === "frame.localeChanged" && typeof p.locale === "string") {
        this.showAppearance({ ...this.appearance, locale: p.locale });
        (_p = (_o = this.options).onLocale) == null ? void 0 : _p.call(_o, p.locale);
      }
      if (m.type === "frame.focusChanged" && this.focused !== (p.focused === true)) {
        this.focused = p.focused === true;
        (_r = (_q = this.options).onFocus) == null ? void 0 : _r.call(_q, this.focused);
      }
    } catch {
      if (m.type === "frame.open")
        reply({ accepted: false, fallback: "preview" });
      if (m.type === "frame.beforeClose")
        reply({ decision: "deny" });
    }
  }
  /** A share comes once, however often the host says so (a handshake may be answered twice). */
  async receiveShare(value) {
    const share = readShareMessage(value);
    if (!share || !this.options.onShare)
      return false;
    if (this.shares.has(share.requestId))
      return true;
    this.shares.add(share.requestId);
    try {
      return await this.options.onShare(receivedShare(share)) !== false;
    } catch {
      return false;
    }
  }
  refuseShare(value) {
    const requestId = value.requestId;
    if (typeof requestId === "string")
      this.shareResult(requestId, "canceled");
  }
  send(type, payload) {
    if (this.init)
      this.channel.post(envelope(type, payload));
  }
  /** This App is finished with a share. `done`: its content was sent or written, with every file uploaded; the client
   * then takes the user back to the App it came from. `canceled`: the user decided against it. The files cannot be read
   * any more after this. */
  shareResult(requestId, status) {
    this.send("share.result", { requestId, status });
  }
  setTitle(title, dirty = false) {
    const key = JSON.stringify([title, dirty]);
    if (!this.init || key === this.title)
      return;
    this.title = key;
    this.send("window.setTitle", { title, dirty });
  }
  requestClose() {
    this.send("window.requestClose", {});
  }
  /** Sets what the host shows in the header above this App. It may be called before the handshake. */
  setHeader(header) {
    this.header = { ...this.header, ...header };
    this.send("header.set", header);
  }
  /** What the host covers of this page now; zero where nothing is drawn over it. */
  get insets() {
    var _a;
    return ((_a = this.init) == null ? void 0 : _a.insets) ?? { top: 0, bottom: 0 };
  }
  applyInsets(insets) {
    var _a, _b, _c;
    const style = typeof document !== "undefined" ? (_a = document.documentElement) == null ? void 0 : _a.style : void 0;
    style == null ? void 0 : style.setProperty("--buckyos-inset-top", `${insets.top}px`);
    style == null ? void 0 : style.setProperty("--buckyos-inset-bottom", `${insets.bottom}px`);
    (_c = (_b = this.options).onInsets) == null ? void 0 : _c.call(_b, insets);
  }
  /**
   * Reports where this page's main scroller is to a host of `header.v2`, which hides its floating bars while the
   * content scrolls on. `element` is the scroller of an App that does not scroll the document. Calling it again watches
   * the new element instead; the returned function stops watching.
   */
  observeScroll(element) {
    var _a;
    (_a = this.scrollStop) == null ? void 0 : _a.call(this);
    const scroller = element ?? null;
    const target = scroller ?? window;
    let frame = 0;
    const sample = () => {
      var _a2;
      frame = 0;
      if (!((_a2 = this.init) == null ? void 0 : _a2.shellCapabilities.includes(HEADER_V2_CAPABILITY)))
        return;
      const el = scroller ?? document.scrollingElement ?? document.documentElement;
      const top = Math.max(0, Math.round(el.scrollTop));
      const end = el.scrollHeight - el.clientHeight - el.scrollTop <= 1;
      const key = `${top}/${end}`;
      if (key === this.scrolled)
        return;
      this.scrolled = key;
      this.send("frame.scroll", { top, end });
    };
    const schedule = () => {
      if (!frame)
        frame = requestAnimationFrame(sample);
    };
    target.addEventListener("scroll", schedule, { passive: true });
    this.scrollSample = sample;
    sample();
    const stop = () => {
      target.removeEventListener("scroll", schedule);
      if (frame)
        cancelAnimationFrame(frame);
      if (this.scrollStop === stop) {
        this.scrollStop = void 0;
        this.scrollSample = void 0;
      }
    };
    this.scrollStop = stop;
    return stop;
  }
  /**
   * Opens another App, or a page of one, in this App's Zone (or in `zone`). The host decides between a new window and
   * an open one. In a standalone tab it opens that App's own page on the Zone's system entry (`systemOrigin`) in a tab
   * of its own, which only reaches this App's own Zone. Never rejects.
   */
  openApp(request) {
    const clean = readAppOpenRequest(request);
    if (!clean)
      return Promise.resolve({ ok: false, code: "denied" });
    if (this.init) {
      if (!this.init.shellCapabilities.includes("app.open"))
        return Promise.resolve({ ok: false, code: "unsupported" });
      const id = crypto.randomUUID();
      return new Promise((resolve) => {
        const settle = (reply) => {
          clearTimeout(timer);
          this.appOpens.delete(id);
          resolve(reply);
        };
        const timer = setTimeout(() => settle({ ok: false, code: "unsupported" }), 3e4);
        this.appOpens.set(id, settle);
        this.channel.post(envelope("app.open", clean, { id }));
      });
    }
    if (!this.options.systemOrigin || clean.zone)
      return Promise.resolve({ ok: false, code: "unsupported" });
    openAppTab(this.options.systemOrigin, clean);
    return Promise.resolve({ ok: true });
  }
  /**
   * Asks the system to open content: with its default app, in Preview, or by letting the user choose (`chooser`).
   * Inside the shell or the BuckyOS client the request goes to the host. In a standalone tab Preview's own page opens as
   * `openApp` opens one; the default app and the choice open the Zone's system entry (`systemOrigin`) in a new tab.
   * Returns false when neither is available.
   */
  openContent(request, target = "default", options = {}) {
    const hints = options.hints ?? {};
    if (this.init) {
      this.send("content.open", { request, target, newWindow: options.newWindow === true, hints });
      return true;
    }
    if (!this.options.systemOrigin)
      return false;
    if (target === "preview") {
      const page = new URL(systemOpenUrl(this.options.systemOrigin, { request, target, hints: {} }));
      page.searchParams.delete("intent");
      openAppTab(this.options.systemOrigin, { app: "preview", path: `/${page.search}`, ...options.newWindow ? { mode: "new" } : {} });
      return true;
    }
    window.open(systemOpenUrl(this.options.systemOrigin, { request, target, hints, from: this.options.appId }), "_blank", "noopener");
    return true;
  }
  /**
   * Shows the system file picker (`sysdlg/select`) and resolves with what the user chose; cancelling resolves with
   * `{ action: 'cancelled' }`. Embedded in the shell the shell draws the dialog over this App's window; in a
   * standalone tab, and in the BuckyOS client unless it lists the dialog, the picker page of the Zone's system entry
   * (`systemOrigin`) is framed over this page. Rejects with a `SystemDialogError` when no picker is available or the
   * request did not complete.
   */
  selectContent(params = {}, options = {}) {
    return this.systemDialog(selectDialog(params), params, options);
  }
  /**
   * Shows the system share dialog (`sysdlg/share`) for content this App may share, and resolves with what was done;
   * cancelling resolves with `{ action: 'cancelled' }`. The dialog shows the user what it is, how large it is, who can
   * open it and for how long. The App only learns that a link was made or that another App took the content over.
   * Drawn and rejected as `selectContent`.
   */
  shareContent(params, options = {}) {
    return this.systemDialog(shareDialog, params, options);
  }
  /**
   * Shows the system installer dialog (`sysdlg/app_installer`) for a `.pikg`: a Zone file (`zone_path`), or the system
   * picker when there is none. The App never installs anything itself (PIKG §3.6): the dialog inspects the package,
   * shows its security and risk levels and asks an administrator to confirm. Resolves with what was installed, or
   * `{ action: 'closed' }`; in the shell the dialog is drawn over this App's window, in a standalone tab the
   * installer page of the Zone's system entry is framed over this page.
   */
  openAppInstaller(params = {}, options = {}) {
    return this.systemDialog(appInstallerDialog, params, options);
  }
  systemDialog(dialog, params, options) {
    var _a, _b, _c;
    const offered = (_a = this.init) == null ? void 0 : _a.shellCapabilities.includes(dialog.capability);
    if (this.init && (offered || !this.native)) {
      if (!offered)
        return Promise.reject(new SystemDialogError("unsupported"));
      if (this.dialogs.size)
        return Promise.reject(new SystemDialogError("busy"));
      const id = crypto.randomUUID();
      return new Promise((resolve, reject) => {
        this.dialogs.set(id, { resolve, reject, read: dialog.read });
        this.channel.post(envelope("sysdlg.open", { path: dialog.capability, params }, { id }));
      });
    }
    if (!this.options.systemOrigin)
      return Promise.reject(new SystemDialogError("unsupported"));
    const abort = this.embedAbort = new AbortController();
    (_b = options.signal) == null ? void 0 : _b.addEventListener("abort", () => abort.abort(), { once: true });
    if ((_c = options.signal) == null ? void 0 : _c.aborted)
      abort.abort();
    return openSystemDialogEmbed(this.options.systemOrigin, dialog, params, { ...options, signal: abort.signal });
  }
  /** Whether the Shell takes offers from this document (`transfer.v1` on both sides, link connected). */
  get transferAvailable() {
    return !!this.transferLink;
  }
  /** Once per document, after the first `frame.init` that lists `transfer.v1`: one port, to the exact Shell origin. */
  connectTransfer() {
    var _a, _b, _c;
    if (!this.options.transfer || this.transferLink || !((_a = this.init) == null ? void 0 : _a.shellCapabilities.includes(TRANSFER_CAPABILITY)))
      return;
    let link;
    if (this.native) {
      link = { documentId: this.documentId, post: (message) => this.channel.post(message), close: () => {
      } };
      this.channel.post(envelope("transfer.connect", { documentId: this.documentId }));
    } else {
      const channel = new MessageChannel();
      link = portLink(this.documentId, channel.port1, (message) => {
        void this.receiveTransfer(message, link);
      });
      this.channel.post(envelope("transfer.connect", { documentId: this.documentId }), [channel.port2]);
    }
    this.transferLink = link;
    try {
      (_c = (_b = this.options.transfer).onAvailable) == null ? void 0 : _c.call(_b, true);
    } catch {
    }
  }
  async receiveTransfer(m, link) {
    var _a;
    if (!isMessage(m) || this.transferLink !== link)
      return;
    const p = m.payload;
    if (m.replyTo) {
      const pending = this.transferPending.get(m.replyTo);
      if (pending && m.type === "transfer.offerResult") {
        clearTimeout(pending.timer);
        this.transferPending.delete(m.replyTo);
        pending.resolve(m.payload);
      }
      return;
    }
    const handlers = this.options.transfer ?? {};
    if (m.type === "transfer.cancel") {
      if (isTransferId(p.operationId))
        (_a = handlers.onCancel) == null ? void 0 : _a.call(handlers, p.operationId);
      return;
    }
    if (typeof m.id !== "string")
      return;
    const reply = (payload) => {
      if (this.transferLink === link)
        link.post(envelope(m.type + "Result", payload, { replyTo: m.id }));
    };
    const fail = (error) => reply({ ok: false, code: error instanceof TransferError && error.code !== "timeout" ? error.code : "denied" });
    try {
      if (m.type === "transfer.probe") {
        const probe = readTransferProbe(p);
        if (!probe || !handlers.onProbe)
          return reply({ ok: false, code: "unsupported" });
        const answer = await handlers.onProbe(probe);
        return reply({ ok: true, answer: answer ? readTransferProbeAnswer(answer, probe) : null });
      }
      if (m.type === "transfer.read") {
        const read = readTransferReadRequest(p);
        if (!read || !handlers.onRead)
          return reply({ ok: false, code: "unsupported" });
        return reply({ ok: true, items: readTransferReadValues(await handlers.onRead(read), read, { files: !this.native }) });
      }
      if (m.type === "transfer.deliver") {
        const delivery = readTransferDelivery(p);
        if (!delivery || !handlers.onDeliver)
          return reply({ ok: false, code: "unsupported" });
        let result = this.deliveries.get(delivery.operationId);
        if (!result) {
          const onDeliver = handlers.onDeliver;
          result = Promise.resolve().then(() => onDeliver(delivery));
          this.deliveries.set(delivery.operationId, result);
          result.catch(() => this.deliveries.delete(delivery.operationId));
          for (const key of [...this.deliveries.keys()].slice(0, Math.max(0, this.deliveries.size - DELIVERY_MEMORY)))
            this.deliveries.delete(key);
        }
        return reply({ ok: true, result: readTransferDeliveryResult(await result, delivery.items) });
      }
      if (m.type === "transfer.status") {
        if (!isTransferId(p.operationId))
          return reply({ ok: false, code: "unsupported" });
        const result = this.deliveries.get(p.operationId);
        return reply({ ok: true, result: result ? await result : null });
      }
      reply({ ok: false, code: "unsupported" });
    } catch (error) {
      fail(error);
    }
  }
  /**
   * Registers a selection with the Shell so another App can receive it (the Shell's drag handle, "Paste desktop
   * object…"). The offer id is generated here; withdraw it when the selection goes away. Never rejects.
   */
  offerTransfer(offer) {
    const link = this.transferLink;
    if (!link)
      return Promise.resolve({ ok: false, code: "unsupported" });
    const message = readTransferOffer({ ...offer, offerId: newOfferId(), generation: offer.generation ?? ++this.generation });
    if (!message)
      return Promise.resolve({ ok: false, code: "unsupported" });
    const id = crypto.randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.transferPending.delete(id);
        resolve({ ok: false, code: "unsupported" });
      }, TRANSFER_TIMEOUT.offer);
      this.transferPending.set(id, { timer, resolve: (reply) => {
        const r = isObject(reply) ? reply : {};
        resolve(r.ok === true ? { ok: true, offerId: message.offerId } : { ok: false, code: transferCode(r.code) });
      } });
      link.post(envelope("transfer.offer", message, { id }));
    });
  }
  /** Withdraws a selection offered with `offerTransfer`. */
  withdrawTransfer(offerId) {
    var _a;
    if (isTransferId(offerId))
      (_a = this.transferLink) == null ? void 0 : _a.post(envelope("transfer.cancel", { offerId }));
  }
  showAppearance(appearance) {
    this.appearance = appearance;
    setFrameAppearance(appearance);
  }
  dispose() {
    var _a, _b, _c;
    clearInterval(this.helloTimer);
    clearTimeout(this.helloDeadline);
    this.detach();
    (_a = this.scrollStop) == null ? void 0 : _a.call(this);
    if (this.appearance)
      setFrameAppearance(null);
    (_b = this.transferLink) == null ? void 0 : _b.close();
    this.transferLink = void 0;
    this.transferPending.forEach((p) => {
      clearTimeout(p.timer);
      p.resolve({ ok: false, code: "stale" });
    });
    this.transferPending.clear();
    this.appOpens.forEach((settle) => settle({ ok: false, code: "unsupported" }));
    this.dialogs.forEach((pending) => pending.reject(new SystemDialogError("closed")));
    this.dialogs.clear();
    (_c = this.embedAbort) == null ? void 0 : _c.abort();
  }
}
const PREVIEW_EMBED = "buckyos.preview-embed";
const embedEnvelope = (type, payload, protocol = PREVIEW_EMBED) => ({ protocol, version: 1, type, payload });
const isEmbedMessage = (value, protocol = PREVIEW_EMBED) => {
  const v = value;
  return !!v && v.protocol === protocol && v.version === 1 && typeof v.type === "string" && !!v.payload && typeof v.payload === "object";
};
const isEmbedSource = (value) => isTransferableRef(value) || !!value && typeof value === "object" && value.kind === "blob" && typeof Blob !== "undefined" && value.blob instanceof Blob && typeof value.name === "string";
const PREVIEW_EMBED_PATH = "/embed/preview";
class PreviewEmbed {
  constructor(options) {
    this.options = options;
    this.nonce = crypto.randomUUID();
    this.listener = (event) => this.receive(event);
    this.ready = false;
    this.origin = new URL(options.systemOrigin).origin;
    this.init = options.init;
    this.url = `${this.origin}${PREVIEW_EMBED_PATH}#bpe=${this.nonce}&po=${encodeURIComponent(window.location.origin)}`;
    window.addEventListener("message", this.listener);
  }
  post(type, payload) {
    var _a, _b;
    (_b = (_a = this.options.frame()) == null ? void 0 : _a.contentWindow) == null ? void 0 : _b.postMessage(embedEnvelope(type, payload), this.origin);
  }
  receive(event) {
    var _a, _b, _c, _d, _e, _f, _g;
    if (event.origin !== this.origin || event.source !== ((_a = this.options.frame()) == null ? void 0 : _a.contentWindow) || !isEmbedMessage(event.data))
      return;
    const { type, payload: p } = event.data;
    if (type === "embed.hello") {
      if (p.nonce === this.nonce) {
        this.ready = true;
        this.post("embed.init", { ...this.init, nonce: this.nonce });
      }
      return;
    }
    if (type === "embed.state" && (p.status === "loading" || p.status === "ready" || p.status === "error")) {
      const error = p.error;
      (_c = (_b = this.options).onState) == null ? void 0 : _c.call(_b, {
        status: p.status,
        error: error && typeof error.kind === "string" && typeof error.code === "string" ? { kind: error.kind, code: error.code } : void 0,
        title: typeof p.title === "string" ? p.title.slice(0, 256) : void 0,
        mediaType: typeof p.mediaType === "string" ? p.mediaType.slice(0, 128) : void 0
      });
    }
    if (type === "embed.openWith") {
      const request = p.request;
      if (request && isTransferableRef(request.source) && (request.session === void 0 || isTransferableSession(request.session))) {
        (_e = (_d = this.options).onOpenWith) == null ? void 0 : _e.call(_d, { request: { source: request.source, session: request.session }, hints: readContentHints(p.hints) });
      }
    }
    if (type === "embed.exit")
      (_g = (_f = this.options).onExit) == null ? void 0 : _g.call(_f);
  }
  update(patch) {
    this.init = { ...this.init, ...patch };
    if (this.ready)
      this.post("embed.update", patch);
  }
  dispose() {
    window.removeEventListener("message", this.listener);
  }
}
class PreviewEmbedHost {
  constructor(options) {
    this.options = options;
    this.ready = false;
    this.listener = (event) => this.receive(event);
    const params = new URLSearchParams(window.location.hash.slice(1));
    this.nonce = params.get("bpe");
    let parentOrigin = null;
    try {
      parentOrigin = new URL(params.get("po") ?? "").origin;
    } catch {
    }
    this.parentOrigin = window.parent !== window && this.nonce && parentOrigin && options.accept(parentOrigin) ? parentOrigin : null;
    if (!this.parentOrigin)
      return;
    window.addEventListener("message", this.listener);
    const hello = () => window.parent.postMessage(embedEnvelope("embed.hello", { nonce: this.nonce }), this.parentOrigin);
    hello();
    this.hello = setInterval(() => {
      if (!this.ready)
        hello();
    }, 250);
  }
  receive(event) {
    var _a, _b;
    if (event.source !== window.parent || event.origin !== this.parentOrigin || !isEmbedMessage(event.data))
      return;
    const { type, payload: p } = event.data;
    if (type === "embed.init") {
      if (p.nonce !== this.nonce || !isEmbedSource(p.source) || p.session !== void 0 && !isTransferableSession(p.session) || typeof p.locale !== "string")
        return;
      this.ready = true;
      clearInterval(this.hello);
      this.options.onInit({ nonce: String(p.nonce), source: p.source, session: p.session, theme: p.theme === "dark" ? "dark" : "light", locale: p.locale });
      return;
    }
    if (type === "embed.update" && this.ready) {
      const patch = {};
      if (p.theme === "dark" || p.theme === "light")
        patch.theme = p.theme;
      if (typeof p.locale === "string")
        patch.locale = p.locale;
      (_b = (_a = this.options).onUpdate) == null ? void 0 : _b.call(_a, patch);
    }
  }
  post(type, payload) {
    if (this.ready && this.parentOrigin)
      window.parent.postMessage(embedEnvelope(type, payload), this.parentOrigin);
  }
  state(state) {
    this.post("embed.state", state);
  }
  openWith(open) {
    this.post("embed.openWith", open);
  }
  exit() {
    this.post("embed.exit", {});
  }
  dispose() {
    clearInterval(this.hello);
    window.removeEventListener("message", this.listener);
  }
}
const SYSDLG_EMBED = "buckyos.sysdlg-embed";
const SELECT_EMBED_PATH = "/embed/sysdlg/select";
const SHARE_EMBED_PATH = "/embed/sysdlg/share";
const APP_INSTALLER_EMBED_PATH = "/embed/sysdlg/app_installer";
const APP_INSTALLER_DIALOG_PATH = "sysdlg/app_installer";
const PIKG_LANDING_KINDS = ["app", "agent_template", "aiws", "ext_tools", "agent_skills"];
function readAppInstallerResult(value) {
  if (!value || typeof value !== "object")
    return void 0;
  const v = value;
  if (v.action === "closed")
    return { action: "closed" };
  if (v.action !== "installed" || !PIKG_LANDING_KINDS.includes(v.kind) || typeof v.app_id !== "string" || typeof v.version !== "string")
    return void 0;
  if (v.detail !== void 0 && typeof v.detail !== "string")
    return void 0;
  return { action: "installed", kind: v.kind, app_id: v.app_id.slice(0, 512), version: v.version.slice(0, 128), ...typeof v.detail === "string" ? { detail: v.detail.slice(0, 512) } : {} };
}
let selectEmbedOpen = false;
function openSystemDialogEmbed(systemOrigin, dialog, params, options) {
  var _a, _b;
  if ((_a = options.signal) == null ? void 0 : _a.aborted)
    return Promise.reject(new SystemDialogError("closed"));
  if (selectEmbedOpen)
    return Promise.reject(new SystemDialogError("busy"));
  selectEmbedOpen = true;
  const origin = new URL(systemOrigin).origin;
  const locale = options.locale ?? navigator.language ?? "en";
  const theme = options.theme ?? (((_b = window.matchMedia) == null ? void 0 : _b.call(window, "(prefers-color-scheme: dark)").matches) ? "dark" : "light");
  const zh = locale.toLowerCase().startsWith("zh");
  return new Promise((resolve, reject) => {
    var _a2;
    const body = document.body;
    const html = document.documentElement;
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const scroll = { x: window.scrollX, y: window.scrollY };
    const saved = { body: body.getAttribute("style"), html: html.getAttribute("style") };
    const siblings = Array.from(body.children).filter((el) => el instanceof HTMLElement).map((el) => ({ el, inert: el.inert, hidden: el.getAttribute("aria-hidden") }));
    const root = document.createElement("div");
    root.setAttribute("data-buckyos-sysdlg", dialog.kind);
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-label", zh ? dialog.label.zh : dialog.label.en);
    root.style.cssText = "position:fixed;inset:0;height:100vh;height:100dvh;z-index:2147483647;background:rgba(0,0,0,.32);display:flex;align-items:center;justify-content:center";
    let frame;
    let nonce = "";
    let timer;
    let done = false;
    const block = (event) => {
      if (!root.contains(event.target)) {
        event.stopPropagation();
        event.preventDefault();
      }
    };
    const blocked = ["keydown", "pointerdown", "mousedown", "touchstart", "wheel"];
    const cleanup = () => {
      var _a3;
      if (done)
        return false;
      done = true;
      selectEmbedOpen = false;
      clearTimeout(timer);
      window.removeEventListener("message", receive);
      (_a3 = options.signal) == null ? void 0 : _a3.removeEventListener("abort", abort);
      if (!("inert" in HTMLElement.prototype))
        blocked.forEach((type) => document.removeEventListener(type, block, true));
      root.remove();
      siblings.forEach(({ el, inert, hidden }) => {
        el.inert = inert;
        if (hidden === null)
          el.removeAttribute("aria-hidden");
        else
          el.setAttribute("aria-hidden", hidden);
      });
      if (saved.body === null)
        body.removeAttribute("style");
      else
        body.setAttribute("style", saved.body);
      if (saved.html === null)
        html.removeAttribute("style");
      else
        html.setAttribute("style", saved.html);
      window.scrollTo(scroll.x, scroll.y);
      focused == null ? void 0 : focused.focus({ preventScroll: true });
      return true;
    };
    const finish = (result) => {
      if (cleanup())
        resolve(result);
    };
    const fail = (code) => {
      if (cleanup())
        reject(new SystemDialogError(code));
    };
    const abort = () => fail("closed");
    const showFailure = () => {
      frame == null ? void 0 : frame.remove();
      frame = void 0;
      const panel = document.createElement("div");
      panel.setAttribute("role", "alert");
      panel.style.cssText = `max-width:22rem;margin:1rem;padding:1.25rem;border-radius:16px;font:14px/1.6 system-ui,sans-serif;background:${theme === "dark" ? "#1f2329" : "#fff"};color:${theme === "dark" ? "#f2f3f5" : "#1f2329"};box-shadow:0 24px 64px rgba(0,0,0,.24)`;
      const text2 = document.createElement("p");
      text2.style.margin = "0 0 1rem";
      text2.textContent = zh ? `无法加载${dialog.label.zh}` : `Unable to load the ${dialog.label.en.toLowerCase()}`;
      const actions = document.createElement("div");
      actions.style.cssText = "display:flex;gap:.5rem;justify-content:flex-end";
      const button = (label, action) => {
        const el = document.createElement("button");
        el.type = "button";
        el.textContent = label;
        el.style.cssText = "min-height:2.25rem;padding:0 1rem;font:inherit;border-radius:999px;border:1px solid currentColor;background:transparent;color:inherit;cursor:pointer";
        el.addEventListener("click", action);
        actions.append(el);
        return el;
      };
      button(zh ? "取消" : "Cancel", () => fail("load_failed"));
      const retry = button(zh ? "重试" : "Retry", () => {
        panel.remove();
        load();
      });
      panel.append(text2, actions);
      root.append(panel);
      retry.focus();
    };
    const load = () => {
      nonce = crypto.randomUUID();
      frame = document.createElement("iframe");
      frame.title = zh ? dialog.label.zh : dialog.label.en;
      frame.style.cssText = "position:absolute;inset:0;width:100%;height:100%;border:0;background:transparent;color-scheme:normal";
      frame.setAttribute("allowtransparency", "true");
      frame.addEventListener("error", showFailure);
      frame.src = `${origin}${dialog.path}#bse=${nonce}&po=${encodeURIComponent(window.location.origin)}`;
      root.append(frame);
      timer = setTimeout(showFailure, 1e4);
    };
    const receive = (event) => {
      var _a3;
      if (!frame || event.origin !== origin || event.source !== frame.contentWindow || !isEmbedMessage(event.data, SYSDLG_EMBED))
        return;
      const { type, payload: p } = event.data;
      if (type === "embed.hello") {
        if (p.nonce !== nonce)
          return;
        clearTimeout(timer);
        (_a3 = frame.contentWindow) == null ? void 0 : _a3.postMessage(embedEnvelope("embed.init", { nonce, params, theme, locale }, SYSDLG_EMBED), origin);
        frame.focus();
      }
      if (type === "embed.error")
        fail(dialogErrorCode(p.code));
      if (type === "embed.result") {
        const result = dialog.read(p.result);
        if (result)
          finish(result);
        else
          fail("protocol");
      }
    };
    window.addEventListener("message", receive);
    (_a2 = options.signal) == null ? void 0 : _a2.addEventListener("abort", abort, { once: true });
    if ("inert" in HTMLElement.prototype)
      siblings.forEach(({ el }) => {
        el.inert = true;
      });
    else {
      siblings.forEach(({ el }) => el.setAttribute("aria-hidden", "true"));
      blocked.forEach((type) => document.addEventListener(type, block, true));
    }
    html.style.overflow = "hidden";
    body.style.position = "fixed";
    body.style.top = `${-scroll.y}px`;
    body.style.left = `${-scroll.x}px`;
    body.style.right = "0";
    body.style.overflow = "hidden";
    body.append(root);
    load();
  });
}
const selectDialog = (params) => ({
  kind: "select",
  capability: SELECT_DIALOG_PATH,
  path: SELECT_EMBED_PATH,
  label: { en: "File picker", zh: "文件选择器" },
  read: (value) => readSelectDialogResult(value, { allowLocal: params.allowLocal === true, grant: !!params.grant })
});
const shareDialog = {
  kind: "share",
  capability: SHARE_DIALOG_PATH,
  path: SHARE_EMBED_PATH,
  label: { en: "Share dialog", zh: "分享窗口" },
  read: readShareDialogResult
};
const appInstallerDialog = {
  kind: "app_installer",
  capability: APP_INSTALLER_DIALOG_PATH,
  path: APP_INSTALLER_EMBED_PATH,
  label: { en: "App installer", zh: "安装器" },
  read: readAppInstallerResult
};
function openSelectEmbed(systemOrigin, params, options = {}) {
  return openSystemDialogEmbed(systemOrigin, selectDialog(params), params, options);
}
function openShareEmbed(systemOrigin, params, options = {}) {
  return openSystemDialogEmbed(systemOrigin, shareDialog, params, options);
}
function openAppInstallerEmbed(systemOrigin, params = {}, options = {}) {
  return openSystemDialogEmbed(systemOrigin, appInstallerDialog, params, options);
}
class SelectEmbedHost {
  constructor(options) {
    this.options = options;
    this.ready = false;
    this.listener = (event) => this.receive(event);
    const params = new URLSearchParams(window.location.hash.slice(1));
    this.nonce = params.get("bse");
    let parentOrigin = null;
    try {
      parentOrigin = new URL(params.get("po") ?? "").origin;
    } catch {
    }
    this.parentOrigin = window.parent !== window && this.nonce && parentOrigin && options.accept(parentOrigin) ? parentOrigin : null;
    if (!this.parentOrigin)
      return;
    window.addEventListener("message", this.listener);
    const hello = () => window.parent.postMessage(embedEnvelope("embed.hello", { nonce: this.nonce }, SYSDLG_EMBED), this.parentOrigin);
    hello();
    this.hello = setInterval(() => {
      if (!this.ready)
        hello();
    }, 250);
  }
  receive(event) {
    if (event.source !== window.parent || event.origin !== this.parentOrigin || !isEmbedMessage(event.data, SYSDLG_EMBED))
      return;
    const { type, payload: p } = event.data;
    if (type !== "embed.init" || this.ready || p.nonce !== this.nonce || typeof p.locale !== "string")
      return;
    this.ready = true;
    clearInterval(this.hello);
    this.options.onInit({ nonce: String(p.nonce), params: p.params, theme: p.theme === "dark" ? "dark" : "light", locale: p.locale });
  }
  post(type, payload) {
    if (this.ready && this.parentOrigin)
      window.parent.postMessage(embedEnvelope(type, payload, SYSDLG_EMBED), this.parentOrigin);
  }
  result(result) {
    this.post("embed.result", { result });
  }
  error(code) {
    this.post("embed.error", { code });
  }
  dispose() {
    clearInterval(this.hello);
    window.removeEventListener("message", this.listener);
  }
}
const CONVERSATION_EMBED = "buckyos.conversation-embed";
const CONVERSATION_EMBED_PATH = "/embed/conversation";
const CONVERSATION_EMBED_ERROR_CODES = [
  "invalid_params",
  "not_found",
  "denied",
  "archived",
  "deleted",
  "memory_mode_conflict",
  "login_required",
  "unavailable",
  "busy",
  "conflict"
];
const CONVERSATION_EMBED_RECEIPT_ERRORS = [
  ...CONVERSATION_EMBED_ERROR_CODES,
  "timeout",
  "handshake_timeout",
  "disposed",
  "unsupported",
  "expired",
  "delivery_failed",
  "execution_failed"
];
const CONVERSATION_EMBED_RECEIPT_STATUSES = [
  "queued",
  "accepted",
  "running",
  "waiting_user",
  "completed",
  "failed",
  "not_found",
  "unknown"
];
const TURN_MODES = ["idle", "running", "interrupted", "paused", "answer"];
const MAX_EMBED_TEXT = 64 * 1024;
const MAX_EMBED_ATTACHMENTS = 32;
const readEmbedSend = (p) => {
  if (typeof p.text !== "string" || p.text.length > MAX_EMBED_TEXT)
    return null;
  if (p.attachments === void 0)
    return { text: p.text };
  if (!Array.isArray(p.attachments) || p.attachments.length > MAX_EMBED_ATTACHMENTS)
    return null;
  const attachments = [];
  for (const ref of p.attachments) {
    if (!isTransferableRef(ref) || ref.version !== void 0 && typeof ref.version !== "string")
      return null;
    const version = ref.version === void 0 ? {} : { version: ref.version };
    attachments.push(ref.kind === "cyfs-path" ? { kind: ref.kind, path: ref.path, ...version } : { kind: ref.kind, objectId: ref.objectId, ...ref.innerPath ? { innerPath: ref.innerPath } : {}, ...version });
  }
  return { text: p.text, attachments };
};
function embedId(value, max) {
  return typeof value === "string" && value.length > 0 && value.length <= max * 2 && value.trim() === value && !/[\u0000-\u001f\u007f-\u009f]/u.test(value) && Array.from(value).length <= max;
}
function readRequestId(value) {
  const id = typeof value === "string" ? value.trim() : void 0;
  return embedId(id, 128) ? id : void 0;
}
function readReceipt(value, requestId) {
  if (!isObject(value) || value.requestId !== requestId)
    return;
  const { status, sessionId, messageId, error, retryable } = value;
  if (!CONVERSATION_EMBED_RECEIPT_STATUSES.includes(status) || status === "queued")
    return;
  if (sessionId !== void 0 && !embedId(sessionId, 512))
    return;
  if (messageId !== void 0 && !embedId(messageId, 512))
    return;
  if (status === "accepted" && (!sessionId || !messageId))
    return;
  if (error !== void 0 && !CONVERSATION_EMBED_RECEIPT_ERRORS.includes(error))
    return;
  if (retryable !== void 0 && typeof retryable !== "boolean")
    return;
  return {
    requestId,
    status,
    ...sessionId ? { sessionId } : {},
    ...messageId ? { messageId } : {},
    ...error ? { error } : {},
    ...retryable !== void 0 ? { retryable } : {}
  };
}
class ConversationEmbed {
  constructor(options) {
    this.options = options;
    this.nonce = crypto.randomUUID();
    this.listener = (event) => this.receive(event);
    this.ready = false;
    this.loginRequired = false;
    this.disposed = false;
    this.outbox = /* @__PURE__ */ new Map();
    this.pending = /* @__PURE__ */ new Map();
    this.origin = new URL(options.systemOrigin).origin;
    this.init = options.init;
    this.url = `${this.origin}${CONVERSATION_EMBED_PATH}#bce=${this.nonce}&po=${encodeURIComponent(window.location.origin)}`;
    window.addEventListener("message", this.listener);
  }
  post(type, payload) {
    var _a, _b;
    (_b = (_a = this.options.frame()) == null ? void 0 : _a.contentWindow) == null ? void 0 : _b.postMessage(embedEnvelope(type, payload, CONVERSATION_EMBED), this.origin);
  }
  receive(event) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _i;
    if (this.disposed || event.origin !== this.origin || event.source !== ((_a = this.options.frame()) == null ? void 0 : _a.contentWindow) || !isEmbedMessage(event.data, CONVERSATION_EMBED))
      return;
    const { type, payload: p } = event.data;
    if (type === "embed.login_required") {
      if (p.nonce !== this.nonce)
        return;
      this.ready = false;
      this.loginRequired = true;
      for (const callId of this.outbox.keys()) {
        const pending = this.pending.get(callId);
        if (pending)
          this.settle(callId, { requestId: pending.requestId, status: "failed", error: "login_required", retryable: true });
      }
      (_c = (_b = this.options).onState) == null ? void 0 : _c.call(_b, { status: "error", error: "login_required" });
      return;
    }
    if (type === "embed.hello") {
      if (p.nonce !== this.nonce)
        return;
      this.ready = true;
      this.loginRequired = false;
      this.post("embed.init", { ...this.init, nonce: this.nonce });
      for (const item of this.outbox.values())
        this.post(item.type, item.payload);
      this.outbox.clear();
      return;
    }
    if (type === "embed.receipt" && this.ready && typeof p.callId === "string") {
      const pending = this.pending.get(p.callId);
      if (!pending)
        return;
      const receipt = readReceipt(p, pending.requestId);
      if (receipt)
        this.settle(p.callId, receipt);
      return;
    }
    if (type === "embed.state" && (p.status === "loading" || p.status === "ready" || p.status === "error")) {
      (_e = (_d = this.options).onState) == null ? void 0 : _e.call(_d, {
        status: p.status,
        sessionId: typeof p.sessionId === "string" ? p.sessionId.slice(0, 512) : void 0,
        ...typeof p.created === "boolean" ? { created: p.created } : {},
        error: typeof p.error === "string" ? p.error.slice(0, 128) : void 0
      });
    }
    if (type === "embed.turn" && TURN_MODES.includes(p.mode))
      (_g = (_f = this.options).onTurn) == null ? void 0 : _g.call(_f, p.mode);
    if (type === "embed.error" && CONVERSATION_EMBED_ERROR_CODES.includes(p.code))
      (_i = (_h = this.options).onError) == null ? void 0 : _i.call(_h, p.code);
  }
  update(patch) {
    this.init = { ...this.init, ...patch };
    if (this.ready)
      this.post("embed.update", patch);
  }
  /** Sends a message in the user's name. Before the handshake it waits and goes out right after `embed.init`. */
  send(message) {
    var _a;
    if (this.disposed)
      return;
    const payload = { text: message.text, ...((_a = message.attachments) == null ? void 0 : _a.length) ? { attachments: message.attachments } : {} };
    if (this.ready)
      this.post("embed.send", payload);
    else
      this.outbox.set(crypto.randomUUID(), { type: "embed.send", payload });
  }
  /** Submit once and await the system's receipt. An older host cannot interpret this as an ordinary send. */
  sendWithReceipt(message) {
    return this.call("embed.request", message.requestId, readEmbedSend(message));
  }
  /** Read a prior request in this conversation. A miss never sends a message. */
  getRequestStatus(requestId) {
    return this.call("embed.query", requestId);
  }
  call(type, id, message) {
    var _a;
    const requestId = readRequestId(id);
    if (!requestId || type === "embed.request" && !(message == null ? void 0 : message.text.trim()) && !((_a = message == null ? void 0 : message.attachments) == null ? void 0 : _a.length)) {
      return Promise.resolve(this.notify({ requestId: typeof id === "string" ? id.trim() : "", status: "failed", error: "invalid_params", retryable: false }));
    }
    if (this.disposed)
      return Promise.resolve(this.notify({ requestId, status: "unknown", error: "disposed" }));
    if (this.loginRequired)
      return Promise.resolve(this.notify({ requestId, status: "failed", error: "login_required", retryable: true }));
    const callId = crypto.randomUUID();
    const payload = { callId, requestId, ...message };
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.settle(callId, {
        requestId,
        status: "unknown",
        error: this.outbox.has(callId) ? "handshake_timeout" : "timeout",
        retryable: true
      }), this.options.receiptTimeoutMs ?? 3e4);
      this.pending.set(callId, { requestId, timer, resolve });
      if (type === "embed.request")
        this.notify({ requestId, status: "queued" });
      if (this.ready)
        this.post(type, payload);
      else
        this.outbox.set(callId, { type, payload });
    });
  }
  notify(receipt) {
    const callback = this.options.onReceipt;
    if (callback)
      queueMicrotask(() => callback({ ...receipt }));
    return receipt;
  }
  settle(callId, receipt) {
    const pending = this.pending.get(callId);
    if (!pending)
      return;
    clearTimeout(pending.timer);
    this.pending.delete(callId);
    this.outbox.delete(callId);
    pending.resolve(this.notify(receipt));
  }
  dispose() {
    this.disposed = true;
    this.ready = false;
    window.removeEventListener("message", this.listener);
    this.outbox.clear();
    for (const [callId, { requestId }] of this.pending)
      this.settle(callId, { requestId, status: "unknown", error: "disposed" });
  }
}
function conversationParent(accept) {
  if (window.parent === window)
    return;
  const params = new URLSearchParams(window.location.hash.slice(1));
  const nonce = params.get("bce");
  if (!embedId(nonce, 128))
    return;
  let origin;
  try {
    origin = new URL(params.get("po") ?? "").origin;
  } catch {
    return;
  }
  if (origin !== "null" && accept(origin))
    return { origin, nonce };
}
class ConversationEmbedHost {
  constructor(options) {
    this.options = options;
    this.ready = false;
    this.listener = (event) => this.receive(event);
    const parent = conversationParent(options.accept);
    this.nonce = (parent == null ? void 0 : parent.nonce) ?? null;
    this.parentOrigin = (parent == null ? void 0 : parent.origin) ?? null;
    if (!this.parentOrigin)
      return;
    window.addEventListener("message", this.listener);
    const hello = () => window.parent.postMessage(embedEnvelope("embed.hello", { nonce: this.nonce }, CONVERSATION_EMBED), this.parentOrigin);
    hello();
    this.hello = setInterval(() => {
      if (!this.ready)
        hello();
    }, 250);
  }
  /** Call before redirecting to root-domain login. No handshake or message listener starts here. */
  static loginRequired(accept) {
    const parent = conversationParent(accept);
    if (parent)
      window.parent.postMessage(embedEnvelope("embed.login_required", { nonce: parent.nonce }, CONVERSATION_EMBED), parent.origin);
  }
  receive(event) {
    var _a, _b, _c, _d;
    if (event.source !== window.parent || event.origin !== this.parentOrigin || !isEmbedMessage(event.data, CONVERSATION_EMBED))
      return;
    const { type, payload: p } = event.data;
    if (type === "embed.init") {
      if (this.ready || p.nonce !== this.nonce || typeof p.locale !== "string")
        return;
      this.ready = true;
      clearInterval(this.hello);
      this.options.onInit({
        nonce: String(p.nonce),
        target: p.target,
        theme: p.theme === "dark" ? "dark" : "light",
        locale: p.locale,
        ...typeof p.placeholder === "string" ? { placeholder: p.placeholder.slice(0, 200) } : {}
      });
      return;
    }
    if (!this.ready)
      return;
    if (type === "embed.update") {
      const patch = {};
      if (p.theme === "dark" || p.theme === "light")
        patch.theme = p.theme;
      if (typeof p.locale === "string")
        patch.locale = p.locale;
      (_b = (_a = this.options).onUpdate) == null ? void 0 : _b.call(_a, patch);
    }
    if (type === "embed.send") {
      const message = readEmbedSend(p);
      if (message)
        (_d = (_c = this.options).onSend) == null ? void 0 : _d.call(_c, message);
      else
        this.error("invalid_params");
    }
    if (type === "embed.request" || type === "embed.query")
      void this.answer(type, p);
  }
  async answer(type, p) {
    var _a;
    const callId = p.callId;
    if (!embedId(callId, 128))
      return this.error("invalid_params");
    const requestId = readRequestId(p.requestId);
    const refuse = (error) => this.post("embed.receipt", { callId, requestId: requestId ?? "", status: "failed", error, retryable: false });
    if (!requestId)
      return refuse("invalid_params");
    let receipt;
    try {
      if (type === "embed.query") {
        if (!this.options.onQuery)
          return refuse("unsupported");
        receipt = readReceipt(await this.options.onQuery(requestId), requestId);
      } else {
        const message = readEmbedSend(p);
        if (!message || !message.text.trim() && !((_a = message.attachments) == null ? void 0 : _a.length))
          return refuse("invalid_params");
        if (!this.options.onRequest)
          return refuse("unsupported");
        receipt = readReceipt(await this.options.onRequest({ requestId, ...message }), requestId);
      }
    } catch {
    }
    this.post("embed.receipt", { callId, ...receipt ?? { requestId, status: "unknown", error: "unavailable", retryable: true } });
  }
  post(type, payload) {
    if (this.ready && this.parentOrigin)
      window.parent.postMessage(embedEnvelope(type, payload, CONVERSATION_EMBED), this.parentOrigin);
  }
  state({ status, sessionId, created, error }) {
    this.post("embed.state", { status, sessionId, created, error });
  }
  turn(mode) {
    this.post("embed.turn", { mode });
  }
  error(code) {
    this.post("embed.error", { code });
  }
  dispose() {
    this.ready = false;
    clearInterval(this.hello);
    window.removeEventListener("message", this.listener);
  }
}
export {
  APP_INSTALLER_DIALOG_PATH,
  APP_INSTALLER_EMBED_PATH,
  AppFrameClient,
  AppFrameHost,
  CONVERSATION_EMBED_ERROR_CODES,
  CONVERSATION_EMBED_PATH,
  CONVERSATION_EMBED_RECEIPT_ERRORS,
  CONVERSATION_EMBED_RECEIPT_STATUSES,
  ConversationEmbed,
  ConversationEmbedHost,
  HEADER_V2_CAPABILITY,
  HEADER_V3_CAPABILITY,
  PREVIEW_EMBED_PATH,
  PreviewEmbed,
  PreviewEmbedHost,
  SELECT_EMBED_PATH,
  SHARE_CAPABILITY,
  SHARE_EMBED_PATH,
  SelectEmbedHost,
  TRANSFER_CAPABILITY,
  TRANSFER_ERROR_CODES,
  TransferError,
  appFrameName,
  embedderOrigin,
  openAppInstallerEmbed,
  openSelectEmbed,
  openShareEmbed,
  originInZone,
  readAppInstallerResult,
  readTransferDelivery,
  readTransferDeliveryResult,
  readTransferOffer,
  readTransferProbe,
  readTransferProbeAnswer,
  readTransferReadRequest,
  readTransferValue
};
//# sourceMappingURL=app-frame.mjs.map
