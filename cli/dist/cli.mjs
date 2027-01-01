import process, { stderr, stdin } from "node:process";
import { fileURLToPath } from "node:url";
import * as nodePath from "node:path";
import { resolve as resolve$5, dirname as dirname$3 } from "node:path";
import { BuckyOSSDK, RuntimeType, buckyos, namelib, VerifyHubClient, parseSessionTokenClaims, pikg, controlSkeleton, aiwsContentDigest, AIWS_MANIFEST_VERSION, AIWS_MANIFEST_FILE, taskMgrTaskEventPath, ndm_proxy, ndn, objectUrl as objectUrl$1, ExecutorCommandStream, resolveBindings, noUiDialogs, createOps, orderKeyBetween, bindingsPayload, AIWS_PROTOCOL_VERSION, BindFailure, aiwsTarget, commitOps, watchControl, buildControl, NfspError, pullControl, exportBundle, AiwsFailure, tableDelete, tableView, tableConfig, tableBaseDate, fieldNamed, tableTree, optionAdd, fieldAdd, tableSet, tableInsert, textAppend, textDeleteBlocks, textReplaceAll, textReplaceBlock, move, rename, setProps, folderCreate, canvasCreate, blockCreate, NfspClient, AiwsSourceError, packBuildFiles, schemaMatches, SceneValidator, formatSceneProblems, aiwsPageUrl, templateDir, isSourcePath } from "buckyos/node";
import * as provisionSdk from "buckyos/provision";
import { providerErrorFromRpc, AiccLlmClient, LLMComputeException } from "buckyos/xllm";
import { createHash } from "node:crypto";
import { readFile, writeFile, readdir, stat, lstat, realpath, mkdtemp, rename as rename$1, rm, mkdir, chmod, symlink, copyFile, open } from "node:fs/promises";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip, constants } from "node:zlib";
const EXIT_SUCCESS = 0;
const EXIT_USAGE = 2;
const EXIT_AUTH = 3;
const EXIT_PERMISSION = 4;
const EXIT_UNAVAILABLE = 5;
const EXIT_OPERATION = 6;
const EXIT_PARTIAL = 7;
const EXIT_TIMEOUT = 8;
const EXIT_INTERNAL = 9;
class ToolError extends Error {
  constructor(code, message2, exitCode = EXIT_OPERATION, retryable = false, details = {}) {
    super(message2);
    this.name = "ToolError";
    this.code = code;
    this.exitCode = exitCode;
    this.retryable = retryable;
    this.details = details;
  }
}
class UsageError extends ToolError {
  constructor(code, message2, details = {}) {
    super(code, message2, EXIT_USAGE, false, details);
  }
}
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const URL_CREDENTIAL_PATTERN = /(\w+:\/\/)[^\s/@:]+:[^\s/@]+@/g;
const DATABASE_URI_PATTERN = /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|sqlite):\/\/[^\s,;]+/gi;
function sanitizeMessage(message2) {
  return message2.replaceAll(JWT_PATTERN, "[REDACTED_TOKEN]").replaceAll(URL_CREDENTIAL_PATTERN, "$1[REDACTED]@").replaceAll(DATABASE_URI_PATTERN, "[REDACTED_DATABASE_URI]").replace(
    /(session[_-]?token|refresh[_-]?token|access[_-]?token|private[_-]?key|password|passwd|api[_-]?key|client[_-]?secret|secret)\s*[=:]\s*[^\s,;]+/gi,
    "$1=[REDACTED]"
  );
}
function normalizeError(error) {
  if (error instanceof ToolError) {
    return new ToolError(
      error.code,
      sanitizeMessage(error.message),
      error.exitCode,
      error.retryable,
      error.details
    );
  }
  const raw = error instanceof Error ? error.message : String(error);
  const message2 = sanitizeMessage(raw);
  const lower = message2.toLowerCase();
  if (typeof error === "object" && error !== null && error.code === "policy_denied") {
    return new ToolError("PERMISSION_DENIED", message2, EXIT_PERMISSION);
  }
  if (lower.includes("abort") || lower.includes("cancel")) {
    return new ToolError("CANCELED", "operation canceled", EXIT_TIMEOUT);
  }
  if (lower.includes("timeout") || lower.includes("timed out")) {
    return new ToolError("TIMEOUT", "operation timed out", EXIT_TIMEOUT, true);
  }
  if (lower.includes("permission denied") || lower.includes("no permission") || lower.includes("rpc call error: 403")) {
    return new ToolError("PERMISSION_DENIED", message2, EXIT_PERMISSION);
  }
  if (lower.includes("rpc call error: 401") || lower.includes("unauthorized") || lower.includes("token expired") || lower.includes("session expired") || lower.includes("invalid token")) {
    return new ToolError(
      lower.includes("expired") ? "SESSION_EXPIRED" : "INVALID_SESSION",
      lower.includes("expired") ? "the session token has expired" : message2,
      EXIT_AUTH
    );
  }
  if (lower.includes("fetch failed") || lower.includes("connection refused") || lower.includes("rpc call error: 502") || lower.includes("rpc call error: 503") || lower.includes("rpc call error: 504")) {
    return new ToolError("SERVICE_UNAVAILABLE", message2, EXIT_UNAVAILABLE, true);
  }
  if (lower.includes("not found") || lower.includes("key not exist")) {
    return new ToolError("RESOURCE_NOT_FOUND", message2, EXIT_OPERATION);
  }
  if (lower.includes("rpc call error:")) {
    return new ToolError("OPERATION_FAILED", message2, EXIT_OPERATION);
  }
  return new ToolError("INTERNAL_ERROR", message2 || "internal error", EXIT_INTERNAL);
}
class CommandArgsError extends Error {
  constructor(code, message2) {
    super(message2);
    this.name = "CommandArgsError";
    this.code = code;
  }
}
function hasOwn(o, key) {
  return Object.prototype.hasOwnProperty.call(o, key);
}
function optionProperty(option) {
  return option.property ?? option.name.split("-").join("_");
}
function splitLongOption(token) {
  const content = token.slice(2);
  const equalIndex = content.indexOf("=");
  return equalIndex < 0 ? { name: content } : { name: content.slice(0, equalIndex), inlineValue: content.slice(equalIndex + 1) };
}
function readOptionValue$1(argv, index, option) {
  if (option.inlineValue !== void 0) {
    if (!option.inlineValue)
      throw new CommandArgsError("MISSING_ARGUMENT", `--${option.name} requires a value`);
    return { value: option.inlineValue, consumed: 1 };
  }
  const value = argv[index + 1];
  if (value === void 0 || value.startsWith("--"))
    throw new CommandArgsError("MISSING_ARGUMENT", `--${option.name} requires a value`);
  return { value, consumed: 2 };
}
function parseOptionValue(type, value, name) {
  if (type === "string")
    return value;
  const number = Number(value);
  if (!Number.isFinite(number) || type === "integer" && !Number.isInteger(number)) {
    throw new CommandArgsError("INVALID_ARGUMENT", `--${name} requires a ${type}`);
  }
  return number;
}
function assignPositional(input, positionals, index, value) {
  const positional = positionals[index];
  if (!positional)
    throw new CommandArgsError("TOO_MANY_ARGUMENTS", `unexpected positional argument: ${value}`);
  input[positional.name] = value;
  return index + 1;
}
function parseArgv(spec, argv, beforeOption) {
  const input = {};
  const positionals = spec.positionals ?? [];
  const optionByName = new Map((spec.options ?? []).map((o) => [o.name, o]));
  let positionalIndex = 0;
  let help = false;
  for (let index = 0; index < argv.length; ) {
    const token = argv[index];
    if (token === "--help" || token === "-h") {
      help = true;
      index += 1;
      continue;
    }
    if (token === "--") {
      for (const value2 of argv.slice(index + 1))
        positionalIndex = assignPositional(input, positionals, positionalIndex, value2);
      break;
    }
    if (!token.startsWith("--")) {
      positionalIndex = assignPositional(input, positionals, positionalIndex, token);
      index += 1;
      continue;
    }
    const parsed = splitLongOption(token);
    const handled = beforeOption?.(parsed, argv, index);
    if (handled !== void 0) {
      index += handled;
      continue;
    }
    const option = optionByName.get(parsed.name);
    if (!option)
      throw new CommandArgsError("UNKNOWN_OPTION", `unknown option: --${parsed.name}`);
    const property = optionProperty(option);
    if (hasOwn(input, property))
      throw new CommandArgsError("DUPLICATE_ARGUMENT", `argument provided more than once: ${property}`);
    if (option.type === "boolean") {
      if (parsed.inlineValue !== void 0)
        throw new CommandArgsError("INVALID_ARGUMENT", `--${parsed.name} does not accept a value`);
      input[property] = true;
      index += 1;
      continue;
    }
    const { value, consumed } = readOptionValue$1(argv, index, parsed);
    input[property] = parseOptionValue(option.type, value, parsed.name);
    index += consumed;
  }
  return { input, help, positionalCount: positionalIndex };
}
function checkRequiredPositionals(positionals, positionalCount, inputObject) {
  for (let index = positionalCount; index < positionals.length; index++) {
    if (positionals[index].required !== false && !hasOwn(inputObject ?? {}, positionals[index].name)) {
      throw new CommandArgsError("MISSING_ARGUMENT", `missing positional argument: ${positionals[index].name}`);
    }
  }
}
function mergeCommandInput(inputObject, cliInput) {
  const result = { ...inputObject ?? {} };
  for (const [key, value] of Object.entries(cliInput)) {
    if (hasOwn(result, key))
      throw new CommandArgsError("ARGUMENT_CONFLICT", `${key} is present in both --input and argv`);
    result[key] = value;
  }
  return result;
}
function parseShellLine$1(line) {
  const tokens = [];
  let current = "";
  let quote = null;
  let escaped = false;
  let started = false;
  for (const character of line) {
    if (escaped) {
      current += character;
      escaped = false;
      started = true;
      continue;
    }
    if (character === "\\" && quote !== "single") {
      escaped = true;
      started = true;
      continue;
    }
    if (quote === "single") {
      if (character === "'")
        quote = null;
      else
        current += character;
      continue;
    }
    if (quote === "double") {
      if (character === '"')
        quote = null;
      else
        current += character;
      continue;
    }
    if (character === "'") {
      quote = "single";
      started = true;
      continue;
    }
    if (character === '"') {
      quote = "double";
      started = true;
      continue;
    }
    if (/\s/.test(character)) {
      if (started) {
        tokens.push(current);
        current = "";
        started = false;
      }
      continue;
    }
    current += character;
    started = true;
  }
  if (escaped)
    throw new CommandArgsError("INVALID_COMMAND_LINE", "unfinished escape sequence");
  if (quote)
    throw new CommandArgsError("INVALID_COMMAND_LINE", `unterminated ${quote} quote`);
  if (started)
    tokens.push(current);
  return tokens;
}
function validateSchema$1(value, schema, path) {
  if (schema.enum && !schema.enum.some((candidate) => Object.is(candidate, value))) {
    throw new CommandArgsError("SCHEMA_VALIDATION_FAILED", `${path} must be one of ${schema.enum.join(", ")}`);
  }
  if (schema.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new CommandArgsError("SCHEMA_VALIDATION_FAILED", `${path} must be an object`);
    const object2 = value;
    for (const required of schema.required ?? []) {
      if (!hasOwn(object2, required))
        throw new CommandArgsError("SCHEMA_VALIDATION_FAILED", `${path}.${required} is required`);
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(object2)) {
        if (!hasOwn(schema.properties ?? {}, key))
          throw new CommandArgsError("SCHEMA_VALIDATION_FAILED", `${path}.${key} is not allowed`);
      }
    }
    for (const [key, propertyValue] of Object.entries(object2)) {
      const propertySchema = schema.properties?.[key];
      if (propertySchema)
        validateSchema$1(propertyValue, propertySchema, `${path}.${key}`);
    }
    return;
  }
  if (schema.type === "array") {
    if (!Array.isArray(value))
      throw new CommandArgsError("SCHEMA_VALIDATION_FAILED", `${path} must be an array`);
    if (schema.maxItems !== void 0 && value.length > schema.maxItems)
      throw new CommandArgsError("SCHEMA_VALIDATION_FAILED", `${path} has too many items`);
    const items = schema.items;
    if (items)
      value.forEach((item, index) => validateSchema$1(item, items, `${path}[${index}]`));
    return;
  }
  if (schema.type === "string") {
    if (typeof value !== "string")
      throw new CommandArgsError("SCHEMA_VALIDATION_FAILED", `${path} must be a string`);
    if (schema.maxLength !== void 0 && value.length > schema.maxLength)
      throw new CommandArgsError("SCHEMA_VALIDATION_FAILED", `${path} is too long`);
    if (schema.minLength !== void 0 && value.length < schema.minLength)
      throw new CommandArgsError("SCHEMA_VALIDATION_FAILED", `${path} is too short`);
    return;
  }
  if (schema.type === "boolean" && typeof value !== "boolean")
    throw new CommandArgsError("SCHEMA_VALIDATION_FAILED", `${path} must be a boolean`);
  if (schema.type === "integer" && (!Number.isInteger(value) || typeof value !== "number")) {
    throw new CommandArgsError("SCHEMA_VALIDATION_FAILED", `${path} must be an integer`);
  }
  if (typeof value === "number" && (!Number.isFinite(value) || schema.minimum !== void 0 && value < schema.minimum || schema.maximum !== void 0 && value > schema.maximum)) {
    throw new CommandArgsError("SCHEMA_VALIDATION_FAILED", `${path} is out of range`);
  }
  if (schema.type === "number" && typeof value !== "number")
    throw new CommandArgsError("SCHEMA_VALIDATION_FAILED", `${path} must be a number`);
}
const OUTPUT_FORMATS = ["json", "jsonl", "table", "text", "raw"];
const STRING_GLOBALS = /* @__PURE__ */ new Map([
  ["config-dir", "configDir"],
  ["profile", "profile"],
  ["zone", "zone"],
  ["endpoint", "endpoint"],
  ["identity", "identity"],
  ["session-token", "sessionToken"],
  ["session-token-file", "sessionTokenFile"],
  ["output", "output"],
  ["input", "input"],
  ["timeout", "timeout"],
  ["trace-id", "traceId"],
  ["idempotency-key", "idempotencyKey"]
]);
const REPEATABLE_STRING_GLOBALS = /* @__PURE__ */ new Map([
  ["allow-read", "allowRead"]
]);
const BOOLEAN_GLOBALS = /* @__PURE__ */ new Map([
  ["cli", "cli"],
  ["wait", "wait"],
  ["non-interactive", "nonInteractive"],
  ["yes", "yes"],
  ["no-color", "noColor"],
  ["verbose", "verbose"],
  ["help", "help"],
  ["version", "version"]
]);
const REPL_SCOPED_STRING_GLOBALS = /* @__PURE__ */ new Set([
  "input",
  "timeout",
  "trace-id",
  "idempotency-key",
  "output"
]);
const REPL_SCOPED_BOOLEAN_GLOBALS = /* @__PURE__ */ new Set(["wait", "yes"]);
function parseInvocation(argv) {
  const global = {};
  let index = 0;
  while (index < argv.length) {
    const token = argv[index];
    if (token === "-h") {
      setGlobal(global, "help", true);
      index += 1;
      continue;
    }
    if (token === "--") {
      index += 1;
      break;
    }
    if (!token.startsWith("--"))
      break;
    const parsed = splitLongOption(token);
    const booleanProperty = BOOLEAN_GLOBALS.get(parsed.name);
    if (booleanProperty) {
      if (parsed.inlineValue !== void 0) {
        throw new UsageError("INVALID_ARGUMENT", `--${parsed.name} does not accept a value`);
      }
      setGlobal(global, booleanProperty, true);
      index += 1;
      continue;
    }
    const stringProperty = STRING_GLOBALS.get(parsed.name);
    const repeatableStringProperty = REPEATABLE_STRING_GLOBALS.get(parsed.name);
    if (!stringProperty && !repeatableStringProperty) {
      throw new UsageError("UNKNOWN_OPTION", `unknown global option: --${parsed.name}`);
    }
    const { value, consumed } = readOptionValue(argv, index, parsed);
    if (repeatableStringProperty === "allowRead") {
      global.allowRead = [...global.allowRead ?? [], value];
    } else {
      setGlobal(global, stringProperty, normalizeGlobalValue(parsed.name, value));
    }
    index += consumed;
  }
  const module = argv[index];
  const verb = argv[index + 1];
  const actionArgv = module ? argv.slice(index + (verb ? 2 : 1)) : [];
  if (module?.startsWith("-")) {
    throw new UsageError(
      "INVALID_ARGUMENT",
      `global options must appear before the module: ${module}`
    );
  }
  return { global, module, verb, actionArgv };
}
function parseCommandArgs(command2, argv, inputObject, allowReplScopedGlobals = false, deferValidation = false) {
  const scoped = {};
  if (command2.module === "obj" && command2.verb === "call") {
    if (inputObject)
      throw new UsageError("INVALID_ARGUMENT", "pass xcall arguments directly");
    return { input: { argv }, scoped, help: false };
  }
  const replScoped = (parsed, args, index) => {
    if (!allowReplScopedGlobals)
      return void 0;
    if (REPL_SCOPED_BOOLEAN_GLOBALS.has(parsed.name)) {
      if (parsed.inlineValue !== void 0) {
        throw new UsageError("INVALID_ARGUMENT", `--${parsed.name} does not accept a value`);
      }
      setGlobal(scoped, BOOLEAN_GLOBALS.get(parsed.name), true);
      return 1;
    }
    if (REPL_SCOPED_STRING_GLOBALS.has(parsed.name)) {
      const property = STRING_GLOBALS.get(parsed.name);
      const { value, consumed } = readOptionValue(args, index, parsed);
      setGlobal(scoped, property, normalizeGlobalValue(parsed.name, value));
      return consumed;
    }
    if (STRING_GLOBALS.has(parsed.name) || REPEATABLE_STRING_GLOBALS.has(parsed.name) || BOOLEAN_GLOBALS.has(parsed.name)) {
      throw new UsageError(
        "SESSION_OPTION_FROZEN",
        `--${parsed.name} is frozen for the interactive session`
      );
    }
    return void 0;
  };
  return usage(() => {
    const parsed = parseArgv(command2, argv, replScoped);
    if (!deferValidation) {
      checkRequiredPositionals(command2.positionals ?? [], parsed.positionalCount, inputObject);
    }
    const input = mergeCommandInput(inputObject, parsed.input);
    if (!deferValidation)
      validateSchema$1(input, command2.inputSchema, "input");
    return { input, scoped, help: parsed.help };
  });
}
function parseDuration(value) {
  const match = /^(\d+)(ms|s|m|h)$/.exec(value.trim());
  if (!match) {
    throw new UsageError("INVALID_DURATION", `invalid duration: ${value}`);
  }
  const amount = Number(match[1]);
  const scale = match[2] === "ms" ? 1 : match[2] === "s" ? 1e3 : match[2] === "m" ? 6e4 : 36e5;
  const result = amount * scale;
  if (!Number.isSafeInteger(result) || result <= 0) {
    throw new UsageError("INVALID_DURATION", `invalid duration: ${value}`);
  }
  return result;
}
function parseShellLine(line) {
  return usage(() => parseShellLine$1(line));
}
function validateSchema(value, schema, path) {
  usage(() => validateSchema$1(value, schema, path));
}
function usage(f) {
  try {
    return f();
  } catch (error) {
    if (error instanceof CommandArgsError)
      throw new UsageError(error.code, error.message);
    throw error;
  }
}
function readOptionValue(argv, index, option) {
  return usage(() => readOptionValue$1(argv, index, option));
}
function normalizeGlobalValue(name, value) {
  if (name === "output") {
    if (!OUTPUT_FORMATS.includes(value)) {
      throw new UsageError("INVALID_OUTPUT_FORMAT", `invalid output format: ${value}`);
    }
    return value;
  }
  return value;
}
function setGlobal(target, property, value) {
  if (target[property] !== void 0) {
    throw new UsageError("DUPLICATE_ARGUMENT", `option provided more than once: ${property}`);
  }
  target[property] = value;
}
class HostError extends Error {
  constructor(code, message2, path, cause) {
    super(message2, { cause });
    this.name = "HostError";
    this.code = code;
    this.path = path;
  }
}
function isHostError(error, code) {
  return error instanceof HostError && error.code === code;
}
let activeHost;
function installHost(host2) {
  if (activeHost && activeHost !== host2)
    throw new Error("CLI host is already installed");
  activeHost = host2;
}
function getHost() {
  if (!activeHost)
    throw new Error("CLI host was not injected by a launcher");
  return activeHost;
}
const TOOL_ENVIRONMENT_NAMES = [
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "BUCKYOS_TOOL_CONFIG_DIR",
  "BUCKYOS_TOOL_PROFILE",
  "BUCKYOS_TOOL_ZONE",
  "BUCKYOS_TOOL_ENDPOINT",
  "BUCKYOS_TOOL_IDENTITY",
  "BUCKYOS_TOOL_OUTPUT",
  "BUCKYOS_APPCLIENT_SESSION_TOKEN",
  "BUCKYOS_ROOT",
  "SOURCE_DATE_EPOCH",
  // `ext-tools ensure`: the tools directory of an app container, and the device document naming this node.
  "BUCKYOS_EXTTOOL_DIR",
  "BUCKYOS_THIS_DEVICE"
];
function buildDistributionPolicy(options) {
  const { argv, cwd, packageRoot: packageRoot2, homeDir, environment: environment2, path } = options;
  const buckyosRoot = path.resolve(
    options.buckyosRoot ?? environment2.BUCKYOS_ROOT ?? defaultBuckyosRoot(options)
  );
  const configRoot = path.resolve(
    environment2.BUCKYOS_TOOL_CONFIG_DIR ?? path.join(homeDir, ".buckyos_tool")
  );
  const readPaths = /* @__PURE__ */ new Set([
    path.resolve(packageRoot2),
    path.resolve(cwd),
    configRoot,
    path.resolve(path.join(homeDir, ".buckyos")),
    path.resolve(path.join(homeDir, ".buckycli"))
  ]);
  const writePaths = /* @__PURE__ */ new Set([path.resolve(cwd), configRoot]);
  if (options.distribution === "system")
    readPaths.add(buckyosRoot);
  const parsed = collectArgumentPaths(argv);
  if (options.distribution === "system" && parsed.module === "app" && ["fetch", "install"].includes(parsed.verb ?? "")) {
    writePaths.add(path.join(buckyosRoot, "cache", "control_panel", "pikg_staging", "incoming"));
  }
  if (parsed.module === "ext-tools" && parsed.verb === "ensure" && environment2.BUCKYOS_EXTTOOL_DIR) {
    readPaths.add(resolveInputPath(environment2.BUCKYOS_EXTTOOL_DIR, cwd, path));
  }
  for (const candidate of parsed.read)
    readPaths.add(resolveInputPath(candidate, cwd, path));
  for (const candidate of parsed.readParents) {
    readPaths.add(path.dirname(resolveInputPath(candidate, cwd, path)));
  }
  for (const candidate of parsed.write)
    writePaths.add(resolveInputPath(candidate, cwd, path));
  for (const candidate of parsed.writeParents) {
    writePaths.add(path.dirname(resolveInputPath(candidate, cwd, path)));
  }
  const subprocesses = parsed.module === "pikg" && ["init", "build"].includes(parsed.verb ?? "") ? ["docker"] : parsed.module === "pikg" && parsed.verb === "doctor" ? [path.join(buckyosRoot, "bin", "opendan", path.sep === "\\" ? "opendan.exe" : "opendan")] : parsed.module === "aiws" && ["run-exec", "run-program"].includes(parsed.verb ?? "") && options.runtimeExecutable ? [options.runtimeExecutable] : options.distribution === "system" && parsed.module === "obj" && parsed.verb === "call" ? [path.join(buckyosRoot, "bin", "opendan", path.sep === "\\" ? "agent_tool.exe" : "agent_tool")] : [];
  const network = parsed.module === void 0 ? argv.includes("--cli") && !argv.includes("--version") && !argv.includes("--non-interactive") : !["pikg", "command", "completion", "config", "provision"].includes(parsed.module) || parsed.module === "pikg" && parsed.verb === "sign";
  const allowedEnvironment = options.distribution === "developer" ? TOOL_ENVIRONMENT_NAMES.filter((name) => name !== "BUCKYOS_ROOT") : TOOL_ENVIRONMENT_NAMES;
  return Object.freeze({
    name: options.distribution === "system" ? "system-default" : "developer-default",
    distribution: options.distribution,
    packageRoot: path.resolve(packageRoot2),
    readPaths: Object.freeze([...readPaths]),
    writePaths: Object.freeze([...writePaths]),
    environment: Object.freeze(allowedEnvironment),
    subprocesses: Object.freeze(subprocesses),
    network,
    ...options.distribution === "system" ? { buckyosRoot } : {}
  });
}
function defaultBuckyosRoot(options) {
  if (options.path.sep === "\\") {
    return options.environment.APPDATA ? options.path.join(options.environment.APPDATA, "buckyos") : options.path.join(options.homeDir, "AppData", "Roaming", "buckyos");
  }
  return "/opt/buckyos";
}
function resolveInputPath(value, cwd, path) {
  return path.isAbsolute(value) ? path.resolve(value) : path.resolve(cwd, value);
}
function collectArgumentPaths(argv) {
  const read2 = [];
  const readParents = [];
  const write = [];
  const writeParents = [];
  let module;
  let verb;
  let positional = 0;
  const valueOptions = /* @__PURE__ */ new Set([
    "profile",
    "zone",
    "endpoint",
    "identity",
    "session-token",
    "output",
    "timeout",
    "trace-id",
    "idempotency-key",
    "from",
    "app-class",
    "owner",
    "policy",
    "data",
    "strategy",
    "kind",
    "source",
    "version",
    "name"
  ]);
  const booleanOptions = /* @__PURE__ */ new Set([
    "replace",
    "cli",
    "wait",
    "non-interactive",
    "yes",
    "no-color",
    "verbose",
    "help",
    "version",
    "as-agent"
  ]);
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (!module && !token.startsWith("-")) {
      module = token;
      continue;
    }
    if (module && !verb && !token.startsWith("-")) {
      verb = token;
      continue;
    }
    if (token.startsWith("--")) {
      const equal = token.indexOf("=");
      const name = token.slice(2, equal < 0 ? void 0 : equal);
      if (booleanOptions.has(name))
        continue;
      const inline = equal < 0 ? void 0 : token.slice(equal + 1);
      const value = inline ?? argv[index + 1];
      if (inline === void 0 && value !== void 0 && !value.startsWith("--"))
        index++;
      if (value === void 0)
        continue;
      if (name === "config-dir") {
        read2.push(value);
        write.push(value);
      } else if (name === "allow-read") {
        read2.push(value);
      } else if (["input", "session-token-file", "pikg"].includes(name)) {
        if (value !== "-")
          read2.push(value);
      } else if (name === "catalog" && module === "pikg") {
        read2.push(value);
      } else if (["source", "content-dir"].includes(name) && module === "pikg") {
        read2.push(value);
      } else if (name === "key" && module === "pikg" && verb === "sign") {
        read2.push(value);
      } else if (name === "out" && module === "pikg" && verb === "sign") {
        writeParents.push(value);
      } else if (name === "plan") {
        read2.push(value);
        if (module === "app" && verb === "fetch")
          write.push(value);
      } else if (name === "path")
        write.push(value);
      else if (name === "app-doc" && module === "app" && verb === "publish")
        read2.push(value);
      else if (name === "file" && module === "system-config" && verb === "set-file") {
        read2.push(value);
      } else if (name === "root" && module === "ext-tools" && verb === "ensure") {
        read2.push(value);
      } else if (name === "root" && module === "provision") {
        read2.push(value);
        if (verb === "activate")
          write.push(value);
      } else if (name === "owner-key-backup" && module === "provision") {
        readParents.push(value);
        if (verb === "activate")
          writeParents.push(value);
      } else if (!valueOptions.has(name))
        continue;
      continue;
    }
    if (module === "app" && ["fetch", "install"].includes(verb ?? "") && positional++ === 0) {
      if (!/^https?:\/\//i.test(token))
        read2.push(token);
    } else if (module === "skill" && verb === "install" && positional++ === 0) {
      read2.push(token);
    } else if (module === "pikg" && positional++ === 0) {
      read2.push(token);
      if (verb === "init" || verb === "pack")
        write.push(token);
      else if (verb === "build" || verb === "clean" || verb === "sign")
        writeParents.push(token);
    }
  }
  return { read: read2, readParents, write, writeParents, module, verb };
}
function policyView(host2) {
  return {
    executable: host2.executable,
    runtime_executable: host2.runtimeExecutable,
    distribution: host2.policy.distribution,
    policy: host2.policy.name,
    host: host2.kind,
    runtime: host2.runtimeName,
    runtime_version: host2.runtimeVersion,
    platform: host2.platform,
    arch: host2.arch,
    package_root: host2.policy.packageRoot,
    read_paths: [...host2.policy.readPaths],
    write_paths: [...host2.policy.writePaths],
    environment: [...host2.policy.environment],
    subprocesses: [...host2.policy.subprocesses],
    network: host2.policy.network
  };
}
async function readDistributionManifest(host2 = getHost()) {
  const path = host2.path.join(host2.policy.packageRoot, "distribution.json");
  try {
    const value = JSON.parse(await host2.readTextFile(path));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch (error) {
    if (isHostError(error, "NotFound"))
      return null;
    throw error;
  }
}
function distributionManifestView(manifest) {
  if (!manifest)
    return null;
  const { npm_files: files, ...summary2 } = manifest;
  return {
    ...summary2,
    npm_file_count: Array.isArray(files) ? files.length : null
  };
}
const dirname$2 = (path) => getHost().path.dirname(path);
const isAbsolute$2 = (path) => getHost().path.isAbsolute(path);
const join$3 = (...parts) => getHost().path.join(...parts);
const resolve$4 = (...parts) => getHost().path.resolve(...parts);
const ENVIRONMENT_NAMES = [
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "BUCKYOS_TOOL_CONFIG_DIR",
  "BUCKYOS_TOOL_PROFILE",
  "BUCKYOS_TOOL_ZONE",
  "BUCKYOS_TOOL_ENDPOINT",
  "BUCKYOS_TOOL_IDENTITY",
  "BUCKYOS_TOOL_OUTPUT",
  "BUCKYOS_APPCLIENT_SESSION_TOKEN",
  "BUCKYOS_ROOT"
];
const PROFILE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const DEFAULT_TIMEOUT_MS = 3e4;
class ConfigStore {
  constructor(root) {
    this.root = resolve$4(root);
  }
  async readConfig() {
    return await this.#readJson(join$3(this.root, "config.json"), {
      schema_version: 1
    });
  }
  async readProfile(name) {
    validateProfileName(name);
    return await this.#readJson(this.profilePath(name), void 0);
  }
  async listProfiles() {
    const directory = join$3(this.root, "profiles");
    try {
      const names2 = [];
      for (const entry of await getHost().readDir(directory)) {
        if (entry.isFile && entry.name.endsWith(".json")) {
          const name = entry.name.slice(0, -5);
          if (PROFILE_NAME.test(name))
            names2.push(name);
        }
      }
      return names2.sort();
    } catch (error) {
      if (isHostError(error, "NotFound"))
        return [];
      throw error;
    }
  }
  async writeConfig(config) {
    validateToolConfig(config, "config.json");
    await this.#atomicWrite(join$3(this.root, "config.json"), config);
  }
  async writeProfile(name, profile) {
    validateProfileName(name);
    validateProfileConfig(profile, `profiles/${name}.json`);
    await this.#atomicWrite(this.profilePath(name), profile);
  }
  profilePath(name) {
    validateProfileName(name);
    return join$3(this.root, "profiles", `${name}.json`);
  }
  historyPath() {
    return join$3(this.root, "state", "repl_history");
  }
  async #readJson(path, missing) {
    try {
      const parsed = JSON.parse(await getHost().readTextFile(path));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new UsageError("INVALID_CONFIG", `${path} must contain a JSON object`);
      }
      if (parsed.schema_version !== 1) {
        throw new UsageError(
          "UNSUPPORTED_CONFIG_VERSION",
          `${path} has an unsupported schema_version`
        );
      }
      if (path.endsWith("config.json") && !path.includes("/profiles/")) {
        validateToolConfig(parsed, path);
      } else {
        validateProfileConfig(parsed, path);
      }
      return parsed;
    } catch (error) {
      if (isHostError(error, "NotFound") && missing !== void 0)
        return missing;
      if (error instanceof SyntaxError) {
        throw new UsageError("INVALID_CONFIG", `${path} is not valid JSON`);
      }
      throw error;
    }
  }
  async #atomicWrite(path, value) {
    const host2 = getHost();
    await host2.mkdir(dirname$2(path), { recursive: true, mode: 448 });
    const temporary = `${path}.tmp-${host2.pid}-${crypto.randomUUID()}`;
    const body = `${JSON.stringify(value, null, 2)}
`;
    try {
      await host2.writeTextFile(temporary, body, { mode: 384, createNew: true });
      await host2.rename(temporary, path);
      if (host2.platform !== "windows")
        await host2.chmod(path, 384);
    } catch (error) {
      try {
        await host2.remove(temporary);
      } catch (cleanupError) {
      }
      throw error;
    }
  }
}
async function resolveConfig(explicit, environment2 = readEnvironment(), options = {}) {
  const cwd = options.cwd ?? getHost().cwd();
  const homeDir = options.homeDir ?? environment2.HOME ?? environment2.USERPROFILE ?? getHost().homeDir();
  const configDir = resolveConfigRoot(explicit, environment2, cwd, homeDir);
  const store = new ConfigStore(configDir);
  const config = await store.readConfig();
  const profileName = explicit.profile ?? environment2.BUCKYOS_TOOL_PROFILE ?? config.default_profile;
  const profile = profileName ? await store.readProfile(profileName) : void 0;
  if (profileName && !profile) {
    throw new UsageError("PROFILE_NOT_FOUND", `profile not found: ${profileName}`);
  }
  const sources = {
    config_dir: sourceOf(
      explicit.configDir,
      environment2.BUCKYOS_TOOL_CONFIG_DIR,
      void 0,
      "default"
    )
  };
  const zone = select(
    "zone",
    explicit.zone,
    environment2.BUCKYOS_TOOL_ZONE,
    profile?.zone,
    void 0,
    sources
  );
  const endpoint = select(
    "endpoint",
    explicit.endpoint,
    environment2.BUCKYOS_TOOL_ENDPOINT,
    profile?.endpoint,
    void 0,
    sources
  );
  const identity = select(
    "identity",
    explicit.identity,
    environment2.BUCKYOS_TOOL_IDENTITY,
    profile?.identity,
    void 0,
    sources
  );
  let output;
  if (options.interactive && explicit.output === void 0) {
    output = "table";
    sources.output = "interactive-default";
  } else {
    output = select(
      "output",
      explicit.output,
      asOutput(environment2.BUCKYOS_TOOL_OUTPUT),
      profile?.output,
      config.output ?? "json",
      sources
    );
  }
  const defaultProtocol = profile?.default_protocol ?? inferProtocol(endpoint) ?? "https://";
  const timeoutMs = explicit.timeout ? parseDuration(explicit.timeout) : DEFAULT_TIMEOUT_MS;
  if (endpoint)
    validateEndpoint(endpoint);
  const sessionToken2 = explicit.sessionToken ?? environment2.BUCKYOS_APPCLIENT_SESSION_TOKEN;
  if (sessionToken2)
    sources.session_token = explicit.sessionToken ? "argument" : "environment";
  if (profileName) {
    sources.profile = explicit.profile ? "argument" : environment2.BUCKYOS_TOOL_PROFILE ? "environment" : "config";
  }
  return {
    store,
    resolved: {
      configDir,
      profileName,
      zone,
      endpoint,
      identity,
      sessionToken: sessionToken2,
      sessionTokenFile: explicit.sessionTokenFile,
      output,
      defaultProtocol,
      timeoutMs,
      traceId: explicit.traceId,
      idempotencyKey: explicit.idempotencyKey,
      wait: explicit.wait ?? false,
      nonInteractive: explicit.nonInteractive ?? false,
      yes: explicit.yes ?? false,
      noColor: explicit.noColor ?? false,
      verbose: explicit.verbose ?? false,
      sources
    }
  };
}
function resolveConfigRoot(explicit, environment2, cwd = getHost().cwd(), homeDir = environment2.HOME ?? environment2.USERPROFILE ?? getHost().homeDir()) {
  const value = explicit.configDir ?? environment2.BUCKYOS_TOOL_CONFIG_DIR ?? join$3(homeDir, ".buckyos_tool");
  return isAbsolute$2(value) ? value : resolve$4(cwd, value);
}
function localResolvedConfig(explicit, environment2 = readEnvironment(), options = {}) {
  const cwd = options.cwd ?? getHost().cwd();
  const homeDir = options.homeDir ?? environment2.HOME ?? environment2.USERPROFILE ?? getHost().homeDir();
  const configDir = resolveConfigRoot(explicit, environment2, cwd, homeDir);
  const output = options.interactive && explicit.output === void 0 ? "table" : explicit.output ?? asOutput(environment2.BUCKYOS_TOOL_OUTPUT) ?? "json";
  return {
    store: new ConfigStore(configDir),
    resolved: {
      configDir,
      profileName: explicit.profile ?? environment2.BUCKYOS_TOOL_PROFILE,
      zone: explicit.zone ?? environment2.BUCKYOS_TOOL_ZONE,
      endpoint: explicit.endpoint ?? environment2.BUCKYOS_TOOL_ENDPOINT,
      identity: explicit.identity ?? environment2.BUCKYOS_TOOL_IDENTITY,
      sessionToken: explicit.sessionToken ?? environment2.BUCKYOS_APPCLIENT_SESSION_TOKEN,
      sessionTokenFile: explicit.sessionTokenFile,
      output,
      defaultProtocol: inferProtocol(explicit.endpoint ?? environment2.BUCKYOS_TOOL_ENDPOINT) ?? "https://",
      timeoutMs: explicit.timeout ? parseDuration(explicit.timeout) : DEFAULT_TIMEOUT_MS,
      traceId: explicit.traceId,
      idempotencyKey: explicit.idempotencyKey,
      wait: explicit.wait ?? false,
      nonInteractive: explicit.nonInteractive ?? false,
      yes: explicit.yes ?? false,
      noColor: explicit.noColor ?? false,
      verbose: explicit.verbose ?? false,
      sources: {
        config_dir: sourceOf(
          explicit.configDir,
          environment2.BUCKYOS_TOOL_CONFIG_DIR,
          void 0,
          "default"
        ),
        output: explicit.output ? "argument" : environment2.BUCKYOS_TOOL_OUTPUT ? "environment" : "default"
      }
    }
  };
}
function readEnvironment() {
  const allowed = getHost().policy.environment;
  return Object.fromEntries(
    ENVIRONMENT_NAMES.map((name) => [name, allowed.includes(name) ? getHost().env(name) : void 0])
  );
}
function effectiveConfigView(config) {
  return {
    schema_version: 1,
    config_dir: config.configDir,
    profile: config.profileName ?? null,
    zone: config.zone ?? null,
    endpoint: redactUrl(config.endpoint),
    identity: config.identity ?? null,
    identity_root: config.identityRoot ?? null,
    security_root: config.securityRoot ? "[CONFIGURED]" : null,
    output: config.output,
    default_protocol: config.defaultProtocol,
    timeout_ms: config.timeoutMs,
    session_token: config.sessionToken || config.sessionTokenFile ? {
      present: true,
      source: config.sources.session_token ?? (config.sessionTokenFile ? "file" : "unknown"),
      summary: "[REDACTED]"
    } : { present: false },
    sources: config.sources
  };
}
function validateProfileName(name) {
  if (!PROFILE_NAME.test(name)) {
    throw new UsageError("INVALID_PROFILE_NAME", `invalid profile name: ${name}`);
  }
}
function validateToolConfig(config, source) {
  if (config.schema_version !== 1) {
    throw new UsageError(
      "UNSUPPORTED_CONFIG_VERSION",
      `${source} has an unsupported schema_version`
    );
  }
  if (config.default_profile !== void 0)
    validateProfileName(config.default_profile);
  if (config.output !== void 0)
    asOutput(config.output, source);
  rejectUnknownKeys(config, [
    "schema_version",
    "default_profile",
    "output"
  ], source);
}
function validateProfileConfig(profile, source) {
  if (profile.schema_version !== 1) {
    throw new UsageError(
      "UNSUPPORTED_CONFIG_VERSION",
      `${source} has an unsupported schema_version`
    );
  }
  if (profile.output !== void 0)
    asOutput(profile.output, source);
  if (profile.default_protocol !== void 0 && !["http://", "https://"].includes(profile.default_protocol)) {
    throw new UsageError("INVALID_CONFIG", `${source}.default_protocol must be http:// or https://`);
  }
  if (profile.endpoint)
    validateEndpoint(profile.endpoint);
  rejectUnknownKeys(
    profile,
    ["schema_version", "zone", "endpoint", "identity", "default_protocol", "output"],
    source
  );
}
function rejectUnknownKeys(value, allowed, source) {
  const allowedSet = new Set(allowed);
  const unknown = Object.keys(value).filter((key) => !allowedSet.has(key));
  if (unknown.length > 0) {
    throw new UsageError(
      "INVALID_CONFIG",
      `${source} contains unsupported fields: ${unknown.join(", ")}`
    );
  }
}
function asOutput(value, source = "BUCKYOS_TOOL_OUTPUT") {
  if (value === void 0)
    return void 0;
  if (!["json", "jsonl", "table", "text", "raw"].includes(value)) {
    throw new UsageError("INVALID_OUTPUT_FORMAT", `${source} has invalid output format: ${value}`);
  }
  return value;
}
function select(name, explicit, environment2, profile, fallback, sources) {
  if (explicit !== void 0) {
    sources[name] = "argument";
    return explicit;
  }
  if (environment2 !== void 0) {
    sources[name] = "environment";
    return environment2;
  }
  if (profile !== void 0) {
    sources[name] = "profile";
    return profile;
  }
  if (fallback !== void 0)
    sources[name] = "default";
  return fallback;
}
function sourceOf(explicit, environment2, profile, fallback) {
  return explicit !== void 0 ? "argument" : environment2 !== void 0 ? "environment" : profile !== void 0 ? "profile" : fallback;
}
function validateEndpoint(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new UsageError("INVALID_ENDPOINT", `invalid endpoint URL: ${value}`);
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new UsageError("INVALID_ENDPOINT", "endpoint must use http or https");
  }
}
function inferProtocol(endpoint) {
  if (!endpoint)
    return void 0;
  return endpoint.startsWith("http://") ? "http://" : endpoint.startsWith("https://") ? "https://" : void 0;
}
function redactUrl(value) {
  if (!value)
    return null;
  try {
    const url = new URL(value);
    if (url.username || url.password) {
      url.username = "[REDACTED]";
      url.password = "[REDACTED]";
    }
    return url.toString();
  } catch {
    return "[INVALID_URL]";
  }
}
function configValueError(message2) {
  return new ToolError("INVALID_CONFIG_VALUE", message2, 2);
}
class BuckyOSRuntimeAdapter {
  #sdk = new BuckyOSSDK("node");
  async initialize(config, session) {
    const authenticated = session.current();
    const zoneHost = resolveZoneHost(config);
    const initialize = this.#sdk.initBuckyOS;
    await initialize.call(this.#sdk, authenticated.principal.appId, {
      appId: authenticated.principal.appId,
      ownerUserId: authenticated.principal.id,
      authTarget: sessionAuthTarget(authenticated.principal),
      runtimeType: RuntimeType.AppClient,
      zoneHost,
      defaultProtocol: config.defaultProtocol,
      sessionToken: authenticated.token,
      privateKeySearchPaths: [],
      autoRenew: false,
      verifyHubServiceUrl: resolveServiceUrl(config, "verify-hub")
    });
    return {
      zone: config.zone ?? zoneHost,
      endpoint: config.endpoint ?? `${config.defaultProtocol}${zoneHost}`,
      defaultProtocol: config.defaultProtocol
    };
  }
}
class BuckyOSServiceClientRegistry {
  #config;
  #session;
  #clients = /* @__PURE__ */ new Map();
  constructor(config, session) {
    this.#config = config;
    this.#session = session;
  }
  async call(service, method, params, options) {
    let client = this.#clients.get(service);
    if (!client) {
      const RpcClient = buckyos.kRPCClient;
      client = new RpcClient(resolveServiceUrl(this.#config, service), null, null, {
        sessionTokenProvider: async () => (await this.#session.ensureValid()).token
      });
      this.#clients.set(service, client);
    }
    const request = client.call(method, params, { traceId: options.traceId });
    return await withDeadline(request, options.timeoutMs, options.signal);
  }
  async callWithToken(token, service, method, params, options) {
    const RpcClient = buckyos.kRPCClient;
    const client = new RpcClient(resolveServiceUrl(this.#config, service), token);
    const request = client.call(method, params, { traceId: options.traceId });
    return await withDeadline(request, options.timeoutMs, options.signal);
  }
  async createEventReader(pattern, signal) {
    return await buckyos.createEventReader(pattern, { keepaliveMs: 5e3, signal });
  }
}
function sessionAuthTarget(principal) {
  if (principal.targetKind === "system")
    return { kind: "system", service_id: principal.appId };
  if (principal.appInstanceId)
    return { kind: "app", app_instance_id: principal.appInstanceId };
  return void 0;
}
class InteractiveSession {
  constructor(authentication, clients, connection) {
    this.authentication = authentication;
    this.clients = clients;
    this.connection = connection;
    this.startedAt = Date.now();
  }
  static async create(config, authentication, runtime = new BuckyOSRuntimeAdapter(), clients) {
    await authentication.connect();
    const connection = await runtime.initialize(config, authentication);
    return new InteractiveSession(
      authentication,
      clients ?? new BuckyOSServiceClientRegistry(config, authentication),
      connection
    );
  }
  async reconnect() {
    await this.authentication.reconnect();
  }
}
function resolveServiceUrl(config, service) {
  if (config.endpoint) {
    const endpoint = new URL(config.endpoint);
    const marker = endpoint.pathname.indexOf("/kapi/");
    if (marker >= 0)
      endpoint.pathname = `${endpoint.pathname.slice(0, marker)}/kapi/${service}`;
    else if (endpoint.pathname.endsWith("/kapi")) {
      endpoint.pathname = `${endpoint.pathname}/${service}`;
    } else
      endpoint.pathname = `${endpoint.pathname.replace(/\/$/, "")}/kapi/${service}`;
    endpoint.search = "";
    endpoint.hash = "";
    return endpoint.toString().replace(/\/$/, "");
  }
  const host2 = resolveZoneHost(config);
  return `${config.defaultProtocol}${host2}/kapi/${service}`;
}
function resolveZoneHost(config) {
  if (config.zone) {
    try {
      return namelib.DID.fromStr(config.zone).toRawHostName();
    } catch {
      throw new UsageError("INVALID_ZONE", `invalid zone host or DID: ${config.zone}`);
    }
  }
  if (config.endpoint)
    return new URL(config.endpoint).host;
  throw new UsageError("CONNECTION_REQUIRED", "an endpoint or zone is required for online commands");
}
async function withDeadline(promise, timeoutMs, signal) {
  if (signal?.aborted)
    throw new ToolError("CANCELED", "operation canceled", 8);
  let timer;
  let abortHandler;
  const guards = [
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new ToolError("TIMEOUT", "operation timed out", 8, true)),
        timeoutMs
      );
    })
  ];
  if (signal) {
    guards.push(
      new Promise((_, reject) => {
        abortHandler = () => reject(new ToolError("CANCELED", "operation canceled", 8));
        signal.addEventListener("abort", abortHandler, { once: true });
      })
    );
  }
  try {
    return await Promise.race([promise, ...guards]);
  } finally {
    if (timer !== void 0)
      clearTimeout(timer);
    if (signal && abortHandler)
      signal.removeEventListener("abort", abortHandler);
  }
}
const BUCKYOS_DEV_CONFIG_SCHEMA_VERSION = 1;
async function readTargetDevelopmentMode(config) {
  try {
    const url = resolveServiceUrl(config, "control-panel");
    const client = new buckyos.kRPCClient(url);
    const value = await withTimeout(
      client.call("system.dev_mode.get", {}),
      config.timeoutMs
    );
    const parsed = parseBuckyOSDevConfig(value);
    return parsed.enabled ? { state: "enabled", config: parsed } : { state: "disabled", config: parsed };
  } catch (error) {
    return {
      state: "unavailable",
      reason: error instanceof Error ? error.message : String(error)
    };
  }
}
function parseBuckyOSDevConfig(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("BuckyOSDevConfig must be an object");
  }
  const config = value;
  const keys = Object.keys(config).sort();
  const expectedKeys = ["enabled", "enabled_at", "enabled_by", "schema_version"];
  if (JSON.stringify(keys) !== JSON.stringify(expectedKeys)) {
    throw new Error("BuckyOSDevConfig contains missing or unsupported fields");
  }
  if (config.schema_version !== BUCKYOS_DEV_CONFIG_SCHEMA_VERSION) {
    throw new Error(`unsupported BuckyOSDevConfig schema_version ${String(config.schema_version)}`);
  }
  if (typeof config.enabled !== "boolean") {
    throw new Error("BuckyOSDevConfig enabled must be a boolean");
  }
  const enabledAt = config.enabled_at;
  const enabledBy = config.enabled_by;
  const hasAuditFields = Number.isSafeInteger(enabledAt) && enabledAt > 0 && typeof enabledBy === "string" && enabledBy.trim().length > 0;
  const hasNoAuditFields = enabledAt === null && enabledBy === null;
  if (!hasAuditFields && !hasNoAuditFields) {
    throw new Error("BuckyOSDevConfig enabled_at and enabled_by must be valid and present together");
  }
  if (config.enabled && !hasAuditFields) {
    throw new Error("enabled BuckyOSDevConfig requires enable audit fields");
  }
  return {
    schema_version: 1,
    enabled: config.enabled,
    enabled_at: enabledAt,
    enabled_by: enabledBy
  };
}
async function withTimeout(promise, timeoutMs) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("developer-mode lookup timed out")), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== void 0)
      clearTimeout(timer);
  }
}
const join$2 = (...parts) => getHost().path.join(...parts);
const LOCAL_NODE_GATEWAY_ENDPOINT = "http://127.0.0.1:3180";
const IDENTITY_CANDIDATE_LIMIT = 8;
const IDENTITY_REJECTION_CODES = Object.freeze([
  "IDENTITY_KIND_NOT_ACCEPTED",
  "AUTHENTICATION_REJECTED"
]);
const SKIPPED_IDENTITIES = {
  IDENTITY_KEYREF_UNSUPPORTED: "key-reference-unsupported",
  IDENTITY_NAME_MISSING: "name-missing"
};
async function applyImplicitDeviceIdentity(config, environment2 = readEnvironment()) {
  if (config.sessionToken || config.sessionTokenFile || config.identity || config.zone || config.endpoint) {
    return config;
  }
  const device = await readCurrentDeviceIdentity(environment2);
  if (!device)
    return config;
  return {
    ...config,
    identity: device.did,
    zone: device.zoneDid,
    endpoint: LOCAL_NODE_GATEWAY_ENDPOINT,
    identityRoot: device.publicRoot,
    securityRoot: device.securityRoot,
    defaultProtocol: "http://",
    implicitDeviceIdentity: device,
    sources: {
      ...config.sources,
      identity: "current-device",
      zone: "current-device",
      endpoint: "local-node-gateway",
      identity_root: "current-device",
      security_root: "current-device"
    }
  };
}
async function readCurrentDeviceIdentity(environment2 = readEnvironment()) {
  if (getHost().policy.distribution === "developer" && environment2.BUCKYOS_ROOT === void 0)
    return void 0;
  const buckyosRoot = environment2.BUCKYOS_ROOT ?? defaultBuckyOSRoot(environment2);
  const nodeIdentityPath = join$2(buckyosRoot, "etc", "node_identity.json");
  let value;
  try {
    value = JSON.parse(await getHost().readTextFile(nodeIdentityPath));
  } catch (error) {
    if (isHostError(error, "NotFound"))
      return void 0;
    if (isHostError(error, "PermissionDenied")) {
      throw new ToolError(
        "DEVICE_IDENTITY_READ_FAILED",
        `permission denied reading current device identity: ${nodeIdentityPath}`,
        EXIT_PERMISSION
      );
    }
    throw new ToolError(
      "DEVICE_IDENTITY_READ_FAILED",
      `failed to read current device identity: ${nodeIdentityPath}`,
      EXIT_AUTH
    );
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw invalidDeviceIdentity(nodeIdentityPath);
  }
  const document = value;
  const did = nonEmptyString(document.device_did);
  const name = nonEmptyString(document.device_name);
  const zoneDid = nonEmptyString(document.zone_did);
  if (document.schema !== "buckyos.node_identity.v2" || !did || !name || !zoneDid) {
    throw invalidDeviceIdentity(nodeIdentityPath);
  }
  try {
    namelib.DID.fromStr(did);
    namelib.DID.fromStr(zoneDid);
  } catch {
    throw invalidDeviceIdentity(nodeIdentityPath);
  }
  return {
    did,
    name,
    zoneDid,
    buckyosRoot,
    nodeIdentityPath,
    publicRoot: join$2(buckyosRoot, "local", "identity"),
    securityRoot: join$2(buckyosRoot, "security")
  };
}
function identityRootPairs(config, environment2 = readEnvironment(), options = {}) {
  const device = config.implicitDeviceIdentity;
  if (device) {
    return [{
      publicRoot: device.publicRoot,
      securityRoot: device.securityRoot,
      source: "current-device"
    }];
  }
  const home = environment2.HOME ?? environment2.USERPROFILE ?? getHost().homeDir();
  const pairs = [];
  if (options.includeOperations ?? true) {
    pairs.push({
      publicRoot: join$2(home, ".buckyos", "local", "identity"),
      securityRoot: join$2(home, ".buckyos", "security"),
      source: "buckyos-home"
    });
  }
  if (options.includeDeveloper ?? false) {
    pairs.push({
      publicRoot: join$2(home, ".buckycli", "local", "identity"),
      securityRoot: join$2(home, ".buckycli", "security"),
      source: "buckycli-home"
    });
  }
  return deduplicatePairs(pairs);
}
async function resolveIdentityMaterial(selectedIdentity, config, environment2 = readEnvironment(), options = {}) {
  const selected = selectedIdentity.trim();
  if (!selected)
    throw new UsageError("IDENTITY_REQUIRED", "identity is empty");
  for (const roots of identityRootPairs(config, environment2, options)) {
    for (const directory of await candidateDirectories(roots.publicRoot, selected)) {
      const material = await loadIdentityMaterial(roots, directory, selected);
      if (material)
        return material;
    }
  }
  throw new ToolError(
    "IDENTITY_NOT_FOUND",
    `no usable authentication material found for identity ${selected}`,
    EXIT_AUTH
  );
}
async function scanIdentityCandidates(config, environment2 = readEnvironment(), options = {}) {
  const candidates = [];
  const skipped = [];
  const seen = /* @__PURE__ */ new Set();
  const roots = identityRootPairs(config, environment2, options);
  for (const pair of roots) {
    let directories;
    try {
      directories = await candidateDirectories(pair.publicRoot, "");
    } catch (error) {
      if (isHostError(error, "PermissionDenied")) {
        skipped.push({ source: pair.source, path: pair.publicRoot, reason: "policy-denied" });
        continue;
      }
      throw error;
    }
    for (const directory of directories) {
      if (candidates.length >= IDENTITY_CANDIDATE_LIMIT)
        break;
      const documentPath = join$2(pair.publicRoot, directory, "did.json");
      try {
        const material = await loadIdentityMaterial(pair, directory);
        if (!material) {
          skipped.push({ source: pair.source, path: documentPath, reason: "not-usable" });
          continue;
        }
        if (seen.has(material.did)) {
          skipped.push({
            source: pair.source,
            identity: material.did,
            path: documentPath,
            reason: "duplicate"
          });
          continue;
        }
        seen.add(material.did);
        candidates.push({ material, source: pair.source, directory });
      } catch (error) {
        if (isHostError(error, "PermissionDenied")) {
          skipped.push({ source: pair.source, path: documentPath, reason: "policy-denied" });
          continue;
        }
        const skip = error instanceof ToolError ? SKIPPED_IDENTITIES[error.code] : void 0;
        if (error instanceof ToolError && skip) {
          skipped.push({
            source: pair.source,
            identity: typeof error.details.identity === "string" ? error.details.identity : void 0,
            path: documentPath,
            reason: skip
          });
          continue;
        }
        throw error;
      }
    }
    if (candidates.length >= IDENTITY_CANDIDATE_LIMIT)
      break;
  }
  return {
    order: Object.freeze(roots.map((pair) => pair.source)),
    limit: IDENTITY_CANDIDATE_LIMIT,
    candidates,
    skipped
  };
}
async function identityCandidateView(config, environment2 = readEnvironment(), developerModeEnabled = false) {
  if (config.identity) {
    try {
      const material = await resolveIdentityMaterial(config.identity, config, environment2, {
        includeDeveloper: developerModeEnabled
      });
      return {
        mode: "explicit",
        order: [material.did],
        limit: 1,
        candidates: [{
          identity: material.did,
          source: config.sources.identity ?? "explicit",
          document_path: material.documentPath
        }],
        skipped: []
      };
    } catch (error) {
      return {
        mode: "explicit",
        order: [config.identity],
        limit: 1,
        candidates: [],
        skipped: [{
          identity: config.identity,
          reason: error instanceof ToolError ? error.code : "unavailable"
        }]
      };
    }
  }
  const scan = await scanIdentityCandidates(config, environment2, {
    includeDeveloper: developerModeEnabled
  });
  return {
    mode: "search",
    order: scan.order,
    limit: scan.limit,
    candidates: scan.candidates.map((candidate) => ({
      identity: candidate.material.did,
      source: candidate.source,
      document_path: candidate.material.documentPath
    })),
    skipped: scan.skipped
  };
}
async function loadIdentityMaterial(roots, directory, selected) {
  const documentPath = join$2(roots.publicRoot, directory, "did.json");
  const document = await readIdentityDocument(documentPath);
  if (!document || selected && !identityMatches(document, selected))
    return void 0;
  const did = typeof document.id === "string" ? document.id : "";
  if (!did)
    return void 0;
  const principalKind = typeof document.device_type === "string" ? "device" : "user";
  const name = nonEmptyString(document.name);
  if (!name && principalKind === "user") {
    throw new ToolError(
      "IDENTITY_NAME_MISSING",
      `the identity document has no \`name\`, the Zone account this key signs in as: ${documentPath}`,
      EXIT_AUTH,
      false,
      { identity: did, document_path: documentPath }
    );
  }
  const subject = name ?? did;
  const privateKeyPath = join$2(roots.securityRoot, directory, "authentication.private.pem");
  try {
    const privateKeyPem = (await getHost().readTextFile(privateKeyPath)).trim();
    if (!privateKeyPem)
      return void 0;
    return {
      did,
      subject,
      issuer: subject,
      principalKind,
      publicRoot: roots.publicRoot,
      securityRoot: roots.securityRoot,
      documentPath,
      privateKeyPath,
      privateKeyPem,
      source: roots.source
    };
  } catch (error) {
    if (!isHostError(error, "NotFound"))
      throw error;
  }
  const keyrefPath = join$2(roots.securityRoot, directory, "authentication.keyref.json");
  try {
    await getHost().stat(keyrefPath);
    throw new ToolError(
      "IDENTITY_KEYREF_UNSUPPORTED",
      "the selected identity uses a key reference unsupported by this runtime",
      EXIT_AUTH,
      false,
      { identity: did, keyref_path: keyrefPath }
    );
  } catch (error) {
    if (!isHostError(error, "NotFound"))
      throw error;
  }
  return void 0;
}
async function candidateDirectories(publicRoot, identity) {
  if (identity.startsWith("did:")) {
    try {
      return [namelib.DID.fromStr(identity).toFilename()];
    } catch {
      throw new UsageError("INVALID_IDENTITY", `invalid DID: ${identity}`);
    }
  }
  const directories = [];
  try {
    for (const entry of await getHost().readDir(publicRoot)) {
      if (entry.isDirectory)
        directories.push(entry.name);
    }
  } catch (error) {
    if (isHostError(error, "NotFound"))
      return [];
    throw error;
  }
  return directories.sort();
}
async function readIdentityDocument(path) {
  try {
    const value = JSON.parse(await getHost().readTextFile(path));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch (error) {
    if (isHostError(error, "NotFound") || error instanceof SyntaxError)
      return null;
    throw error;
  }
}
function identityMatches(document, selected) {
  if (typeof document.id === "string" && document.id === selected)
    return true;
  return typeof document.name === "string" && document.name === selected;
}
function defaultBuckyOSRoot(environment2 = readEnvironment()) {
  if (getHost().platform === "windows") {
    const appData = environment2.APPDATA;
    return appData ? join$2(appData, "buckyos") : "C:\\BuckyOS";
  }
  return "/opt/buckyos";
}
function invalidDeviceIdentity(path) {
  return new ToolError(
    "INVALID_DEVICE_IDENTITY",
    `current device identity is invalid: ${path}`,
    EXIT_AUTH
  );
}
function nonEmptyString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : void 0;
}
function deduplicatePairs(pairs) {
  const seen = /* @__PURE__ */ new Set();
  return pairs.filter((pair) => {
    const key = `${pair.publicRoot}\0${pair.securityRoot}`;
    if (seen.has(key))
      return false;
    seen.add(key);
    return true;
  });
}
const LOGIN_APP_ID = "buckycli";
const KEY_LOGIN_TARGET = { kind: "system", service_id: LOGIN_APP_ID };
const PASSWORD_LOGIN_TARGET = { kind: "system", service_id: "control-panel" };
const USER_ASSERTION_TTL_SECONDS = 60;
const DEVICE_ASSERTION_TTL_SECONDS = 10 * 60;
const SUDO_SESSION_SECONDS = 180;
const CLOCK_SKEW_SECONDS = 60;
const RENEWALS = {
  identity: "new-assertion",
  password: "ask-password"
};
class AuthenticationSession {
  constructor(config, environment2 = readEnvironment(), dependencies = {}) {
    this.#identityAttempts = [];
    this.config = config;
    this.#environment = environment2;
    this.#transport = dependencies.transport ?? new SdkAuthenticationTransport();
    this.#readPassword = dependencies.readPassword ?? readSecret;
    this.#readUsername = dependencies.readUsername ?? readVisible;
    this.#readDevelopmentMode = dependencies.readDevelopmentMode ?? readTargetDevelopmentMode;
    this.#now = dependencies.now ?? Date.now;
  }
  #environment;
  #transport;
  #readPassword;
  #readUsername;
  #readDevelopmentMode;
  #now;
  #session;
  #acceptedIdentity;
  #developmentMode;
  #identityAttempts;
  async connect() {
    if (this.#session)
      return this.#session;
    this.#session = await this.#authenticate(false);
    return this.#session;
  }
  async ensureValid() {
    const session = await this.connect();
    const exp = numberClaim(session.claims.exp);
    const nowSeconds = Math.floor(this.#now() / 1e3);
    if (exp === void 0 || exp > nowSeconds + 15)
      return session;
    if (!session.renewable) {
      throw new ToolError(
        "SESSION_EXPIRED",
        "the externally supplied session token has expired",
        EXIT_AUTH
      );
    }
    this.#session = await this.#authenticate(true);
    return this.#session;
  }
  async reconnect() {
    this.#session = await this.#authenticate(true);
    return this.#session;
  }
  current() {
    if (!this.#session) {
      throw new ToolError("AUTH_REQUIRED", "session is not initialized", EXIT_AUTH);
    }
    return this.#session;
  }
  status() {
    const session = this.current();
    const exp = numberClaim(session.claims.exp);
    const remainingSeconds = exp === void 0 ? null : Math.max(0, exp - Math.floor(this.#now() / 1e3));
    return {
      authenticated: true,
      ...principalView(session.principal),
      renewable: session.renewable,
      renewal: RENEWALS[session.principal.authentication] ?? null,
      remaining_seconds: remainingSeconds,
      developer_mode: this.#developmentMode?.state ?? null,
      // an empty list would be all a table shows
      identity_attempts: this.#identityAttempts.length > 0 ? this.#identityAttempts : null
    };
  }
  async sudo(remaining) {
    const { principal } = this.current();
    if (principal.authentication !== "password" || !isPasswordSession(principal))
      return void 0;
    const password = await this.#readPassword(
      `Password for ${principal.id}, to confirm this operation: `
    );
    const { timeoutMs, signal } = remaining();
    if (signal?.aborted)
      throw new ToolError("CANCELED", "operation canceled", EXIT_TIMEOUT);
    const token = await withDeadline(
      this.#transport.sudoByPassword(
        resolveServiceUrl(this.config, "verify-hub"),
        principal.id,
        password,
        PASSWORD_LOGIN_TARGET,
        SUDO_SESSION_SECONDS
      ),
      timeoutMs,
      signal
    );
    const confirmed = authenticatedSession(token, "password", false, this.#now());
    const exp = numberClaim(confirmed.claims.exp);
    const latest = Math.floor(this.#now() / 1e3) + SUDO_SESSION_SECONDS + CLOCK_SKEW_SECONDS;
    if (confirmed.principal.id !== principal.id || !confirmed.principal.sudo || !isPasswordSession(confirmed.principal) || exp === void 0 || exp > latest) {
      throw new ToolError(
        "INVALID_SUDO_SESSION",
        "verify-hub answered the confirmation with a session that is not a short sudo session of this user",
        EXIT_AUTH
      );
    }
    return token;
  }
  async #authenticate(reconnect) {
    if (this.config.sessionToken) {
      const source = this.config.sources.session_token === "environment" ? "environment" : "session-token";
      return externalSession(this.config.sessionToken, source, this.#now());
    }
    if (this.config.sessionTokenFile) {
      let token2;
      try {
        token2 = (await getHost().readTextFile(this.config.sessionTokenFile)).trim();
      } catch (error) {
        throw new ToolError(
          "SESSION_TOKEN_FILE_ERROR",
          `failed to read session token file: ${error instanceof Error ? error.message : String(error)}`,
          EXIT_AUTH
        );
      }
      if (!token2) {
        throw new ToolError("INVALID_SESSION_TOKEN", "session token file is empty", EXIT_AUTH);
      }
      return externalSession(token2, "session-token-file", this.#now());
    }
    const injected = this.#environment.BUCKYOS_APPCLIENT_SESSION_TOKEN?.trim();
    if (injected)
      return externalSession(injected, "environment", this.#now());
    if (this.#acceptedIdentity) {
      if (this.#acceptedIdentity.source === "buckycli-home") {
        await this.#requireDeveloperIdentityAccess();
      }
      return await this.#loginWithIdentity(this.#acceptedIdentity);
    }
    if (this.config.identity) {
      const material = await this.#resolveExplicitIdentity(this.config.identity);
      const session = await this.#loginWithIdentity(material);
      this.#acceptedIdentity = material;
      return session;
    }
    this.#identityAttempts = [];
    const operations = await scanIdentityCandidates(this.config, this.#environment);
    const operationsSession = await this.#tryIdentityCandidates(operations.candidates);
    if (operationsSession)
      return operationsSession;
    const developmentMode = await this.#checkDevelopmentMode();
    if (developmentMode.state === "enabled" && operations.candidates.length < IDENTITY_CANDIDATE_LIMIT) {
      const operationsDids = new Set(
        operations.candidates.map((candidate) => candidate.material.did)
      );
      const developer = await scanIdentityCandidates(this.config, this.#environment, {
        includeOperations: false,
        includeDeveloper: true
      });
      const remaining = IDENTITY_CANDIDATE_LIMIT - operations.candidates.length;
      const candidates = developer.candidates.filter(
        (candidate) => !operationsDids.has(candidate.material.did)
      ).slice(0, remaining);
      const developerSession = await this.#tryIdentityCandidates(candidates);
      if (developerSession)
        return developerSession;
    }
    if (this.#identityAttempts.length > 0) {
      throw new ToolError(
        "IDENTITY_CANDIDATES_REJECTED",
        `all ${this.#identityAttempts.length} identity candidates were rejected`,
        EXIT_AUTH,
        false,
        { attempts: this.#identityAttempts }
      );
    }
    if (this.config.nonInteractive) {
      throw new ToolError(
        "AUTH_REQUIRED",
        "no session token or usable identity is available in non-interactive mode",
        EXIT_AUTH
      );
    }
    const username = this.config.identity?.startsWith("did:") ? await this.#readUsername("Username: ") : this.config.identity ?? await this.#readUsername("Username: ");
    if (!username.trim())
      throw new ToolError("AUTH_REQUIRED", "username is required", EXIT_AUTH);
    const password = await this.#readPassword(reconnect ? "Password (reconnect): " : "Password: ");
    const token = await this.#transport.loginByPassword(
      resolveServiceUrl(this.config, "verify-hub"),
      username.trim(),
      password,
      PASSWORD_LOGIN_TARGET,
      this.config.timeoutMs
    );
    return authenticatedSession(token, "password", true, this.#now());
  }
  async #resolveExplicitIdentity(selectedIdentity) {
    if (this.config.implicitDeviceIdentity) {
      return await resolveIdentityMaterial(selectedIdentity, this.config, this.#environment);
    }
    try {
      return await resolveIdentityMaterial(selectedIdentity, this.config, this.#environment);
    } catch (error) {
      if (!(error instanceof ToolError) || error.code !== "IDENTITY_NOT_FOUND")
        throw error;
    }
    await this.#requireDeveloperIdentityAccess();
    return await resolveIdentityMaterial(selectedIdentity, this.config, this.#environment, {
      includeOperations: false,
      includeDeveloper: true
    });
  }
  async #tryIdentityCandidates(candidates) {
    for (const candidate of candidates) {
      try {
        const session = await this.#loginWithIdentity(candidate.material);
        this.#acceptedIdentity = candidate.material;
        return session;
      } catch (error) {
        if (!isIdentityRejection(error))
          throw error;
        this.#identityAttempts.push({
          identity: candidate.material.did,
          code: error.code,
          message: sanitizeMessage(error.message)
        });
      }
    }
    return void 0;
  }
  async #loginWithIdentity(material) {
    const loginJwt = await createLoginJwt(
      material.subject,
      material.issuer,
      material.privateKeyPem,
      this.#now(),
      material.principalKind === "device" ? DEVICE_ASSERTION_TTL_SECONDS : USER_ASSERTION_TTL_SECONDS
    );
    const token = await this.#transport.loginByJwt(
      resolveServiceUrl(this.config, "verify-hub"),
      loginJwt,
      KEY_LOGIN_TARGET,
      this.config.timeoutMs
    );
    return authenticatedSession(token, "identity", true, this.#now());
  }
  async #checkDevelopmentMode() {
    this.#developmentMode = await this.#readDevelopmentMode(this.config);
    return this.#developmentMode;
  }
  async #requireDeveloperIdentityAccess() {
    const decision = await this.#checkDevelopmentMode();
    if (decision.state === "enabled")
      return;
    this.#acceptedIdentity = void 0;
    if (decision.state === "disabled") {
      throw new ToolError(
        "DEVELOPER_IDENTITY_DISABLED",
        "the target Zone has developer mode disabled; local developer identities are unavailable",
        EXIT_AUTH
      );
    }
    throw new ToolError(
      "DEVELOPER_MODE_UNAVAILABLE",
      "the target Zone developer-mode configuration could not be verified",
      EXIT_AUTH,
      true,
      { reason: sanitizeMessage(decision.reason) }
    );
  }
}
function isIdentityRejection(error) {
  return error instanceof ToolError && IDENTITY_REJECTION_CODES.includes(error.code);
}
class SdkAuthenticationTransport {
  async loginByJwt(url, jwt, target, timeoutMs) {
    const client = new buckyos.kRPCClient(url);
    const response = await withLocalTimeout(
      new VerifyHubClient(client).loginByJwt({ jwt, target }),
      timeoutMs
    );
    if (!response.session_token)
      throw new Error("verify-hub returned no session token");
    return response.session_token;
  }
  async loginByPassword(url, username, password, target, timeoutMs) {
    const { verifyHub, ...proof } = passwordProof(url, username, password);
    const response = await withLocalTimeout(
      verifyHub.loginByPassword({ ...proof, target }),
      timeoutMs
    );
    if (!response.session_token)
      throw new Error("verify-hub returned no session token");
    return response.session_token;
  }
  async sudoByPassword(url, username, password, target, expiresInSecs) {
    const { verifyHub, ...proof } = passwordProof(url, username, password);
    const response = await verifyHub.sudoByPassword({
      ...proof,
      target,
      expires_in_secs: expiresInSecs
    });
    if (!response.session_token)
      throw new Error("verify-hub returned no sudo session token");
    return response.session_token;
  }
}
function passwordProof(url, username, password) {
  const verifyHub = new VerifyHubClient(new buckyos.kRPCClient(url));
  const nonce = Date.now();
  verifyHub.setSeq(nonce);
  const hash = buckyos.hashPassword;
  return { verifyHub, username, password: hash(username, password, nonce), login_nonce: nonce };
}
function isPasswordSession(principal) {
  return principal.principalKind === "user" && principal.targetKind === "system" && principal.appId === PASSWORD_LOGIN_TARGET.service_id;
}
function principalView(principal) {
  return {
    principal: principal.id,
    principal_kind: principal.principalKind ?? null,
    appid: principal.appId,
    target_kind: principal.targetKind ?? null,
    app_instance_id: principal.appInstanceId ?? null,
    auth_method: principal.authMethod ?? null,
    sudo: principal.sudo === true,
    authentication: principal.authentication,
    expires_at: principal.tokenExpiresAt ?? null
  };
}
function authenticatedSession(token, authentication, renewable, nowMs = Date.now()) {
  const claims = parseClaims(token);
  const exp = numberClaim(claims.exp);
  const nowSeconds = Math.floor(nowMs / 1e3);
  if (exp !== void 0 && exp <= nowSeconds) {
    throw new ToolError("SESSION_EXPIRED", "the session token has expired", EXIT_AUTH);
  }
  const id = stringClaim(claims.sub) ?? stringClaim(claims.userid);
  const appId = stringClaim(claims.appid) ?? stringClaim(claims.aud);
  if (!id || !appId) {
    throw new ToolError(
      "INVALID_SESSION_TOKEN",
      "session token is missing principal or appid claims",
      EXIT_AUTH
    );
  }
  const appInstanceId = stringClaim(claims.app_instance_id) ?? stringClaim(claims.extra?.app_instance_id);
  return {
    token,
    claims,
    renewable,
    principal: {
      id,
      appId,
      appInstanceId,
      principalKind: stringClaim(claims.principal_kind),
      targetKind: stringClaim(claims.target_kind),
      authMethod: stringClaim(claims.auth_method),
      sudo: claims.sudo === true,
      authentication,
      tokenExpiresAt: exp === void 0 ? void 0 : new Date(exp * 1e3).toISOString()
    }
  };
}
function externalSession(token, authentication, nowMs) {
  return authenticatedSession(token, authentication, false, nowMs);
}
function parseClaims(token) {
  const claims = parseSessionTokenClaims(token);
  if (!claims) {
    throw new ToolError("INVALID_SESSION_TOKEN", "session token is not a valid JWT", EXIT_AUTH);
  }
  return claims;
}
async function createLoginJwt(subject, issuer, privateKeyPem, nowMs, ttlSeconds) {
  const now = Math.floor(nowMs / 1e3);
  const header = { alg: "EdDSA", kid: issuer, typ: "JWT" };
  const payload = {
    token_type: "Normal",
    appid: LOGIN_APP_ID,
    jti: crypto.randomUUID(),
    session: now,
    sub: subject,
    userid: subject,
    iss: issuer,
    exp: now + ttlSeconds,
    sudo: false,
    extra: {}
  };
  const signingInput = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(payload))}`;
  const keyBytes = pemBytes(privateKeyPem);
  let key;
  try {
    key = await crypto.subtle.importKey(
      "pkcs8",
      keyBytes.slice().buffer,
      { name: "Ed25519" },
      false,
      ["sign"]
    );
  } catch {
    throw new ToolError(
      "INVALID_PRIVATE_KEY",
      "identity authentication key is not a valid Ed25519 PKCS8 key",
      EXIT_AUTH
    );
  }
  const signature = await crypto.subtle.sign("Ed25519", key, new TextEncoder().encode(signingInput));
  return `${signingInput}.${base64Url(new Uint8Array(signature))}`;
}
function pemBytes(pem) {
  const encoded = pem.replace(/-----[^-]+-----/g, "").replaceAll(/\s/g, "");
  const binary = atob(encoded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}
function base64Url(value) {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  let binary = "";
  for (const byte of bytes)
    binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
function stringClaim(value) {
  return typeof value === "string" && value.trim() ? value.trim() : void 0;
}
function numberClaim(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
async function withLocalTimeout(promise, timeoutMs) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new ToolError("TIMEOUT", "authentication timed out", 8, true)),
      timeoutMs
    );
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== void 0)
      clearTimeout(timer);
  }
}
async function readVisible(prompt) {
  return (await getHost().readLine(prompt))?.trim() ?? "";
}
async function readSecret(prompt) {
  if (!getHost().inputIsTerminal()) {
    throw new ToolError(
      "INTERACTIVE_AUTH_UNAVAILABLE",
      "password input requires a terminal",
      EXIT_AUTH
    );
  }
  try {
    return await getHost().readSecret(prompt);
  } catch (error) {
    throw new ToolError(
      "INTERACTIVE_AUTH_UNAVAILABLE",
      error instanceof Error ? error.message : String(error),
      EXIT_AUTH
    );
  }
}
function successEnvelope(data, meta) {
  return { schema_version: 1, ok: true, data, meta };
}
function errorEnvelope(error, meta) {
  return {
    schema_version: 1,
    ok: false,
    error: {
      code: error.code,
      message: error.message,
      retryable: error.retryable,
      details: error.details
    },
    meta
  };
}
function renderSuccess(envelope, format) {
  if (format === "json" || format === "jsonl")
    return JSON.stringify(envelope);
  if (format === "raw") {
    if (typeof envelope.data !== "string")
      throw new Error("raw output requires a string result");
    return envelope.data;
  }
  if (format === "text")
    return renderText(envelope.data);
  return renderTable(envelope.data);
}
function renderError(envelope, format) {
  if (format === "json" || format === "jsonl" || format === "raw")
    return JSON.stringify(envelope);
  const retryable = envelope.error.retryable ? " (retryable)" : "";
  return `${envelope.error.code}${retryable}: ${envelope.error.message}`;
}
function renderText(data) {
  if (typeof data === "string")
    return data;
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const object2 = data;
    if (typeof object2.script === "string")
      return object2.script;
    if (typeof object2.text === "string")
      return object2.text;
  }
  return JSON.stringify(data, null, 2);
}
function renderTable(data) {
  if (Array.isArray(data))
    return renderRows(data);
  if (data && typeof data === "object") {
    const object2 = data;
    const arrayEntry = Object.entries(object2).find(([, value]) => Array.isArray(value));
    if (arrayEntry)
      return renderRows(arrayEntry[1]);
    const rows = Object.entries(object2).map(([key, value]) => ({ key, value: displayValue(value) }));
    return renderRows(rows);
  }
  return String(data ?? "");
}
function renderRows(rows) {
  if (rows.length === 0)
    return "(empty)";
  const objects2 = rows.map(
    (row) => row && typeof row === "object" && !Array.isArray(row) ? row : { value: row }
  );
  const columns = [...new Set(objects2.flatMap((row) => Object.keys(row)))];
  const rendered = objects2.map((row) => columns.map((column) => displayValue(row[column])));
  const widths = columns.map(
    (column, index) => Math.max(column.length, ...rendered.map((row) => row[index].length))
  );
  const header = columns.map((column, index) => column.padEnd(widths[index])).join("  ");
  const separator = widths.map((width) => "-".repeat(width)).join("  ");
  const body = rendered.map(
    (row) => row.map((value, index) => value.padEnd(widths[index])).join("  ")
  );
  return [header, separator, ...body].join("\n");
}
function displayValue(value) {
  if (value === null || value === void 0)
    return "";
  if (typeof value === "string")
    return value;
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  return JSON.stringify(value);
}
const policy$1 = new Map([
  ["system.info@1", {
    kind: "krpc",
    resource: "zone",
    rpc: "control-panel/system.buckyos_info.get"
  }],
  ["bucket.ls@1", { kind: "krpc", resource: "bucket", rpc: "nfs-server/bucket.list_objects" }],
  ["task.get@1", { kind: "krpc", resource: "task", rpc: "task-manager/get_task" }],
  ["external.run@1", { kind: "external", resource: "external" }],
  ["file.copy@1", { kind: "transfer", resource: "transfer" }],
  ...[
    "github.status",
    "github.issues",
    "github.pulls",
    "github.pull",
    "github.snapshot",
    "github.prepare",
    "github.bundle",
    "github.accept",
    "github.push",
    "github.issue",
    "github.propose",
    "github.review",
    "github.candidate",
    "coding.analyze",
    "coding.project",
    "coding.worktree",
    "coding.develop",
    "coding.verify",
    "coding.test"
  ].map((id) => [`${id}@1`, { kind: "job", resource: id.split(".")[0] }])
]);
function admitted(command2) {
  const a = command2.aiws;
  if (!a || command2.module === "executor" || command2.access.mode !== "fixed" || !command2.requiresSession || command2.execution === "local" || command2.asyncMode === "stream")
    return false;
  const rule = policy$1.get(`${command2.module}.${command2.verb}@${a.version}`);
  if (!rule || rule.kind !== "krpc" !== !!a.device || a.resource_kind !== rule.resource) {
    return false;
  }
  if (rule.kind !== "job") {
    const expected = rule.kind === "krpc" ? "read" : rule.kind === "external" ? "execute" : "write";
    if (a.effect !== expected)
      return false;
  }
  return Number.isSafeInteger(a.version) && [a.max_calls, a.timeout_ms, a.max_result_bytes].every(
    (n) => Number.isSafeInteger(n) && n > 0
  ) && (a.effect === "read" || !a.triggers.includes("schedule"));
}
function aiwsContract(command2) {
  const a = command2.aiws;
  return {
    id: `${command2.module}.${command2.verb}`,
    version: a.version,
    summary: command2.summary,
    resource_kind: a.resource_kind,
    resource_schema: a.resource_schema,
    input_schema: a.input_schema ?? command2.inputSchema,
    output_schema: a.output_schema ?? command2.outputSchema,
    effect: a.effect,
    triggers: a.triggers,
    async_mode: command2.asyncMode,
    recovery: a.recovery,
    device: !!a.device,
    max_calls: a.max_calls,
    timeout_ms: a.timeout_ms,
    max_result_bytes: a.max_result_bytes
  };
}
function objectSchema(properties, required = []) {
  return { type: "object", properties, required, additionalProperties: false };
}
function zoneRead(resourceKind, schema, bind) {
  return {
    version: 1,
    resource_kind: resourceKind,
    resource_schema: schema,
    effect: "read",
    triggers: ["manual", "schedule"],
    max_calls: 32,
    timeout_ms: 15e3,
    max_result_bytes: 128 * 1024,
    recovery: "retry",
    bind
  };
}
const KEBAB_CASE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const GLOBAL_OPTIONS = [
  { name: "config-dir", property: "configDir", type: "string", scope: "process" },
  {
    name: "allow-read",
    property: "allowRead",
    type: "string",
    scope: "process",
    repeatable: true
  },
  { name: "profile", property: "profile", type: "string", scope: "session" },
  { name: "zone", property: "zone", type: "string", scope: "session" },
  { name: "endpoint", property: "endpoint", type: "string", scope: "session" },
  { name: "identity", property: "identity", type: "string", scope: "session" },
  {
    name: "session-token",
    property: "sessionToken",
    type: "string",
    scope: "session",
    secret: true
  },
  {
    name: "session-token-file",
    property: "sessionTokenFile",
    type: "string",
    scope: "session",
    secret: true
  },
  { name: "cli", property: "cli", type: "boolean", scope: "process" },
  {
    name: "output",
    property: "output",
    type: "string",
    scope: "command",
    enum: ["json", "jsonl", "table", "text", "raw"]
  },
  { name: "input", property: "input", type: "string", scope: "command" },
  { name: "timeout", property: "timeout", type: "duration", scope: "command" },
  { name: "trace-id", property: "traceId", type: "string", scope: "command" },
  {
    name: "idempotency-key",
    property: "idempotencyKey",
    type: "string",
    scope: "command"
  },
  { name: "wait", property: "wait", type: "boolean", scope: "command" },
  {
    name: "non-interactive",
    property: "nonInteractive",
    type: "boolean",
    scope: "process"
  },
  { name: "yes", property: "yes", type: "boolean", scope: "command" },
  { name: "no-color", property: "noColor", type: "boolean", scope: "process" },
  { name: "verbose", property: "verbose", type: "boolean", scope: "process" },
  { name: "help", property: "help", type: "boolean", scope: "process" },
  { name: "version", property: "version", type: "boolean", scope: "process" }
];
const REPL_COMMAND_OPTION_NAMES = /* @__PURE__ */ new Set([
  "output",
  "input",
  "timeout",
  "trace-id",
  "idempotency-key",
  "wait",
  "yes"
]);
class CommandRegistry {
  #modules = /* @__PURE__ */ new Map();
  #commands = /* @__PURE__ */ new Map();
  register(module) {
    if (!KEBAB_CASE.test(module.name)) {
      throw new Error(`invalid module name: ${module.name}`);
    }
    if (this.#modules.has(module.name)) {
      throw new Error(`duplicate module: ${module.name}`);
    }
    for (const definition of module.commands) {
      this.#validateDefinition(module.name, definition);
      const key = `${module.name}.${definition.verb}`;
      if (this.#commands.has(key))
        throw new Error(`duplicate command: ${key}`);
      this.#commands.set(key, {
        ...definition,
        module: module.name,
        moduleSummary: module.summary
      });
    }
    this.#modules.set(module.name, module);
  }
  get(module, verb) {
    const command2 = this.#commands.get(`${module}.${verb}`);
    if (!command2) {
      if (!this.#modules.has(module)) {
        throw new UsageError("UNKNOWN_MODULE", `unknown module: ${module}`);
      }
      throw new UsageError("UNKNOWN_COMMAND", `unknown command: ${module} ${verb}`);
    }
    return command2;
  }
  modules() {
    return [...this.#modules.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  commands() {
    return [...this.#commands.values()].sort(
      (a, b) => `${a.module}.${a.verb}`.localeCompare(`${b.module}.${b.verb}`)
    );
  }
  aiwsCatalog() {
    return this.commands().filter(admitted).map(aiwsContract);
  }
  aiwsCommand(id, version) {
    const command2 = this.#commands.get(id);
    if (!command2 || !admitted(command2)) {
      throw new UsageError("COMMAND_DENIED", "command is unavailable to AIWS");
    }
    if (version !== command2.aiws.version) {
      throw new UsageError("COMMAND_VERSION", "AIWS contract version mismatch");
    }
    return command2;
  }
  describe(module, verb) {
    const command2 = this.get(module, verb);
    return {
      schema_version: 1,
      module: command2.module,
      verb: command2.verb,
      summary: command2.summary,
      description: command2.description ?? command2.summary,
      syntax: this.syntax(command2),
      ...admitted(command2) ? { aiws: aiwsContract(command2) } : {},
      global_options: GLOBAL_OPTIONS,
      repl_command_options: GLOBAL_OPTIONS.filter(
        (option) => REPL_COMMAND_OPTION_NAMES.has(option.name)
      ),
      positionals: command2.positionals ?? [],
      options: (command2.options ?? []).map((option) => ({
        ...option,
        property: optionProperty(option)
      })),
      input_schema: command2.inputSchema,
      output_schema: command2.outputSchema,
      result_schema_version: command2.resultSchemaVersion,
      access: command2.access,
      async_mode: command2.asyncMode,
      requires_session: command2.requiresSession,
      execution: command2.execution ?? (command2.requiresSession ? "service" : "local"),
      network_access: command2.networkAccess ?? command2.requiresSession,
      examples: command2.examples ?? []
    };
  }
  syntax(command2) {
    const positionals = (command2.positionals ?? []).map(
      (position) => position.required === false ? `[${position.name}]` : `<${position.name}>`
    );
    const options = (command2.options ?? []).map(
      (option) => option.type === "boolean" ? `[--${option.name}]` : `[--${option.name} <${option.property ?? option.name}>]`
    );
    return ["buckyos", command2.module, command2.verb, ...positionals, ...options].join(" ");
  }
  completionCandidates(tokens) {
    if (tokens.length <= 1)
      return this.modules().map((module2) => module2.name);
    const module = this.#modules.get(tokens[0]);
    if (!module)
      return this.modules().map((candidate) => candidate.name);
    if (tokens.length === 2 && !tokens[1].startsWith("--")) {
      return module.commands.map((command22) => command22.verb).sort();
    }
    const verb = tokens[1];
    const command2 = this.#commands.get(`${module.name}.${verb}`);
    if (!command2)
      return module.commands.map((candidate) => candidate.verb).sort();
    return [
      ...(command2.options ?? []).map((option) => `--${option.name}`),
      "--input",
      "--timeout",
      "--trace-id",
      "--idempotency-key",
      "--output",
      "--wait",
      "--yes",
      "--help"
    ].sort();
  }
  #validateDefinition(module, definition) {
    if (!KEBAB_CASE.test(definition.verb)) {
      throw new Error(`invalid verb name: ${module} ${definition.verb}`);
    }
    const positionals = definition.positionals ?? [];
    const positionalNames = /* @__PURE__ */ new Set();
    for (const positional of positionals) {
      if (positionalNames.has(positional.name)) {
        throw new Error(`duplicate positional ${positional.name} in ${module}.${definition.verb}`);
      }
      positionalNames.add(positional.name);
    }
    const optionNames = /* @__PURE__ */ new Set();
    for (const option of definition.options ?? []) {
      if (!KEBAB_CASE.test(option.name) || optionNames.has(option.name)) {
        throw new Error(
          `invalid or duplicate option --${option.name} in ${module}.${definition.verb}`
        );
      }
      optionNames.add(option.name);
    }
    this.#assertObjectSchema(definition.inputSchema, `${module}.${definition.verb} input`);
    this.#assertObjectSchema(definition.outputSchema, `${module}.${definition.verb} output`);
  }
  #assertObjectSchema(schema, label) {
    if (schema.type !== "object")
      throw new Error(`${label} schema must be an object`);
  }
}
const SECRET_WORDS$1 = /(?:session[-_]?token|refresh[-_]?token|password|private[-_]?key|sudo[-_]?token)/i;
class ReplHistory {
  constructor(path, limit = 500) {
    this.#entries = [];
    this.path = path;
    this.limit = limit;
  }
  #entries;
  async load() {
    try {
      this.#entries = (await getHost().readTextFile(this.path)).split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(-this.limit);
    } catch (error) {
      if (!isHostError(error, "NotFound"))
        throw error;
      this.#entries = [];
    }
    return [...this.#entries];
  }
  entries() {
    return [...this.#entries];
  }
  async add(line, command2) {
    if (!shouldPersistHistory(line, command2))
      return;
    if (this.#entries.at(-1) !== line)
      this.#entries.push(line);
    this.#entries = this.#entries.slice(-this.limit);
    const host2 = getHost();
    await host2.mkdir(host2.path.dirname(this.path), { recursive: true, mode: 448 });
    await host2.writeTextFile(this.path, `${this.#entries.join("\n")}
`, { mode: 384 });
    if (host2.platform !== "windows")
      await host2.chmod(this.path, 384);
  }
}
function shouldPersistHistory(line, command2) {
  if (SECRET_WORDS$1.test(line))
    return false;
  if (!command2)
    return true;
  if (Object.values(command2.inputSchema.properties ?? {}).some((schema) => schema.secret)) {
    return false;
  }
  let tokens;
  try {
    tokens = parseShellLine(line);
  } catch {
    return false;
  }
  const secretOptions = new Set(
    (command2.options ?? []).filter((option) => option.secret).flatMap((option) => [
      `--${option.name}`,
      optionProperty(option)
    ])
  );
  return !tokens.some((token) => secretOptions.has(token.split("=", 1)[0]));
}
async function runRepl(options) {
  const history = new ReplHistory(options.configStore.historyPath());
  const savedHistory = await history.load();
  const completer = (line) => {
    const fragment = line.match(/[^\s]*$/)?.[0] ?? "";
    const prefix = line.slice(0, line.length - fragment.length);
    let tokens;
    try {
      tokens = parseShellLine(prefix);
    } catch {
      tokens = prefix.trim().split(/\s+/).filter(Boolean);
    }
    tokens.push(fragment);
    const candidates = options.registry.completionCandidates(tokens);
    return [candidates.filter((candidate) => candidate.startsWith(fragment)), fragment];
  };
  let running;
  const readline = getHost().createLineReader({
    history: [...savedHistory].reverse(),
    historySize: history.limit,
    completer,
    onSigint: () => {
      if (running)
        running.abort();
      else {
        readline.write("^C\n");
        readline.prompt();
      }
    }
  });
  const prompt = replPrompt(options.config);
  readline.write("BuckyOS interactive session. Use :help for commands and :exit to quit.\n");
  readline.setPrompt(prompt);
  readline.prompt();
  try {
    for await (const rawLine of readline) {
      const line = rawLine.trim();
      if (!line) {
        readline.prompt();
        continue;
      }
      if (line.startsWith(":")) {
        const shouldExit = await handleBuiltin(line, options, history);
        if (shouldExit)
          break;
        readline.prompt();
        continue;
      }
      let tokens;
      try {
        tokens = parseShellLine(line);
      } catch (error) {
        const normalized = normalizeError(error);
        readline.write(`${normalized.code}: ${normalized.message}
`);
        readline.prompt();
        continue;
      }
      let command2;
      try {
        if (tokens.length >= 2)
          command2 = options.registry.get(tokens[0], tokens[1]);
      } catch {
        command2 = void 0;
      }
      await history.add(line, command2);
      running = new AbortController();
      try {
        await options.execute(tokens, running.signal);
      } catch (error) {
        const normalized = normalizeError(error);
        readline.write(`${normalized.code}: ${normalized.message}
`);
      } finally {
        running = void 0;
      }
      readline.prompt();
    }
  } finally {
    readline.close();
  }
}
async function handleBuiltin(line, options, history) {
  const command2 = line.split(/\s+/, 1)[0];
  switch (command2) {
    case ":exit":
    case ":quit":
      return true;
    case ":help":
      await getHost().stderr(
        [
          "Enter: <module> <verb> [primary-selector] [action-options]",
          "Built-ins: :help :context :session :history :reconnect :exit :quit",
          `Modules: ${options.registry.modules().map((module) => module.name).join(", ")}`,
          ""
        ].join("\n")
      );
      break;
    case ":context":
      await getHost().stderr(`${JSON.stringify(effectiveConfigView(options.config), null, 2)}
`);
      break;
    case ":session":
      await getHost().stderr(
        `${JSON.stringify(options.session.authentication.status(), null, 2)}
`
      );
      break;
    case ":history":
      await getHost().stderr(
        `${history.entries().map((entry, index) => `${index + 1}  ${entry}`).join("\n")}
`
      );
      break;
    case ":reconnect":
      try {
        await options.session.reconnect();
        await getHost().stderr("session reconnected\n");
      } catch (error) {
        const normalized = normalizeError(error);
        await getHost().stderr(`${normalized.code}: ${normalized.message}
`);
      }
      break;
    default:
      await getHost().stderr(`unknown REPL command: ${command2}
`);
  }
  return false;
}
function replPrompt(config) {
  const profile = config.profileName ?? "default";
  const zone = config.zone ?? (config.endpoint ? new URL(config.endpoint).host : "unresolved");
  const identity = config.identity ?? "external-session";
  return `buckyos[${profile}|${zone}|${identity}]> `;
}
const EMPTY_INPUT$3 = { type: "object", properties: {}, additionalProperties: false };
const OBJECT_OUTPUT$j = { type: "object", additionalProperties: true };
function createAuthModule() {
  return {
    name: "auth",
    summary: "Inspect the current authenticated session",
    commands: [
      {
        verb: "whoami",
        summary: "Show the effective principal and application identity",
        inputSchema: EMPTY_INPUT$3,
        outputSchema: OBJECT_OUTPUT$j,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "read" },
        asyncMode: "sync",
        requiresSession: true,
        examples: ["buckyos --profile production auth whoami"],
        handler: (ctx) => Promise.resolve({
          ...principalView(ctx.principal),
          zone: ctx.connection.zone
        })
      },
      {
        verb: "session-status",
        summary: "Show the in-memory session state without exposing credentials",
        description: "A private key session lasts 180 seconds and cannot be refreshed: the command line signs a new assertion with the same key before it expires (`renewal` new-assertion). A password session asks for the password again (ask-password). A token given from outside is used as it is until it expires (`renewal` null).",
        inputSchema: EMPTY_INPUT$3,
        outputSchema: OBJECT_OUTPUT$j,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "read" },
        asyncMode: "sync",
        requiresSession: true,
        examples: ["buckyos --profile production auth session-status"],
        handler: (ctx) => {
          if (!ctx.session) {
            throw new ToolError("INTERNAL_ERROR", "authenticated session is unavailable", 9);
          }
          return Promise.resolve(ctx.session.status());
        }
      }
    ]
  };
}
const EMPTY_INPUT$2 = {
  type: "object",
  properties: {},
  additionalProperties: false
};
const OBJECT_OUTPUT$i = { type: "object", additionalProperties: true };
function createCoreModules(registry) {
  return [createCommandModule(registry), createConfigModule(), createCompletionModule(registry)];
}
function createCommandModule(registry) {
  return {
    name: "command",
    summary: "Discover the machine-readable command registry",
    commands: [
      {
        verb: "list",
        summary: "List registered modules and commands",
        inputSchema: EMPTY_INPUT$2,
        outputSchema: OBJECT_OUTPUT$i,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "read" },
        asyncMode: "sync",
        requiresSession: false,
        examples: ["buckyos command list"],
        handler: () => Promise.resolve({
          modules: registry.modules().map((module) => ({
            name: module.name,
            summary: module.summary,
            commands: module.commands.map((command2) => ({
              verb: command2.verb,
              summary: command2.summary
            }))
          }))
        })
      },
      {
        verb: "describe",
        summary: "Describe one command and its complete schemas",
        positionals: [
          { name: "target_module", description: "Module name" },
          { name: "target_verb", description: "Verb name" }
        ],
        inputSchema: {
          type: "object",
          properties: {
            target_module: { type: "string", minLength: 1 },
            target_verb: { type: "string", minLength: 1 }
          },
          required: ["target_module", "target_verb"],
          additionalProperties: false
        },
        outputSchema: OBJECT_OUTPUT$i,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "read" },
        asyncMode: "sync",
        requiresSession: false,
        examples: ["buckyos command describe system status"],
        handler: (_ctx, input) => Promise.resolve(
          registry.describe(String(input.target_module), String(input.target_verb))
        )
      }
    ]
  };
}
function createConfigModule() {
  return {
    name: "config",
    summary: "Manage local non-secret tool configuration",
    commands: [
      {
        verb: "list",
        summary: "List the global configuration and available profiles",
        inputSchema: EMPTY_INPUT$2,
        outputSchema: OBJECT_OUTPUT$i,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "read" },
        asyncMode: "sync",
        requiresSession: false,
        examples: ["buckyos config list"],
        handler: async (ctx) => ({
          config: await ctx.configStore.readConfig(),
          profiles: await ctx.configStore.listProfiles()
        })
      },
      {
        verb: "get",
        summary: "Read a global or profile configuration value",
        positionals: [{ name: "key", description: "Configuration key", required: false }],
        options: [
          {
            name: "profile-name",
            property: "profile_name",
            description: "Read a profile",
            type: "string"
          }
        ],
        inputSchema: {
          type: "object",
          properties: {
            key: { type: "string", minLength: 1 },
            profile_name: { type: "string", minLength: 1 }
          },
          additionalProperties: false
        },
        outputSchema: OBJECT_OUTPUT$i,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "read" },
        asyncMode: "sync",
        requiresSession: false,
        examples: [
          "buckyos config get output",
          "buckyos config get zone --profile-name production"
        ],
        handler: async (ctx, input) => {
          const profileName = optionalString$3(input.profile_name);
          const value = profileName ? await ctx.configStore.readProfile(profileName) : await ctx.configStore.readConfig();
          if (!value)
            throw new UsageError("PROFILE_NOT_FOUND", `profile not found: ${profileName}`);
          const key = optionalString$3(input.key);
          if (!key)
            return { value };
          if (!Object.hasOwn(value, key)) {
            throw new UsageError("CONFIG_KEY_NOT_FOUND", `configuration key not found: ${key}`);
          }
          return { key, value: value[key] };
        }
      },
      {
        verb: "set",
        summary: "Atomically set a global or profile configuration value",
        positionals: [{ name: "key", description: "Configuration key" }],
        options: [
          { name: "value", description: "Configuration value", type: "string", required: true },
          {
            name: "profile-name",
            property: "profile_name",
            description: "Write a profile",
            type: "string"
          }
        ],
        inputSchema: {
          type: "object",
          properties: {
            key: { type: "string", minLength: 1 },
            value: { type: "string" },
            profile_name: { type: "string", minLength: 1 }
          },
          required: ["key", "value"],
          additionalProperties: false
        },
        outputSchema: OBJECT_OUTPUT$i,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "write" },
        asyncMode: "sync",
        requiresSession: false,
        examples: [
          "buckyos config set output --value json",
          "buckyos config set zone --value corp.example.com --profile-name production"
        ],
        handler: async (ctx, input) => {
          const key = String(input.key);
          const rawValue = String(input.value);
          const profileName = optionalString$3(input.profile_name);
          if (profileName) {
            validateProfileName(profileName);
            const profile = await ctx.configStore.readProfile(profileName) ?? { schema_version: 1 };
            setProfileValue(profile, key, rawValue);
            await ctx.configStore.writeProfile(profileName, profile);
            return {
              profile: profileName,
              key,
              value: profile[key]
            };
          }
          const config = await ctx.configStore.readConfig();
          setGlobalValue(config, key, rawValue);
          await ctx.configStore.writeConfig(config);
          return { profile: null, key, value: config[key] };
        }
      },
      {
        verb: "use",
        summary: "Select the default profile",
        positionals: [{ name: "profile_name", description: "Profile name" }],
        inputSchema: {
          type: "object",
          properties: { profile_name: { type: "string", minLength: 1 } },
          required: ["profile_name"],
          additionalProperties: false
        },
        outputSchema: OBJECT_OUTPUT$i,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "write" },
        asyncMode: "sync",
        requiresSession: false,
        examples: ["buckyos config use production"],
        handler: async (ctx, input) => {
          const profileName = String(input.profile_name);
          if (!await ctx.configStore.readProfile(profileName)) {
            throw new UsageError("PROFILE_NOT_FOUND", `profile not found: ${profileName}`);
          }
          const config = await ctx.configStore.readConfig();
          config.default_profile = profileName;
          await ctx.configStore.writeConfig(config);
          return { default_profile: profileName };
        }
      },
      {
        verb: "check",
        summary: "Validate configuration and show a redacted effective view",
        options: [
          {
            name: "effective",
            description: "Include the effective merged configuration",
            type: "boolean"
          }
        ],
        inputSchema: {
          type: "object",
          properties: { effective: { type: "boolean" } },
          additionalProperties: false
        },
        outputSchema: OBJECT_OUTPUT$i,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "read" },
        asyncMode: "sync",
        requiresSession: false,
        examples: ["buckyos --profile production config check --effective"],
        handler: async (ctx, input) => ({
          valid: true,
          profile_count: (await ctx.configStore.listProfiles()).length,
          ...input.effective ? { effective: effectiveConfigView(ctx.config) } : {}
        })
      }
    ]
  };
}
function createCompletionModule(registry) {
  return {
    name: "completion",
    summary: "Generate shell completion scripts from the command registry",
    commands: [
      {
        verb: "generate",
        summary: "Generate completion for bash, zsh, or fish",
        options: [
          {
            name: "shell",
            description: "Target shell",
            type: "string",
            required: true,
            enum: ["bash", "zsh", "fish"]
          }
        ],
        inputSchema: {
          type: "object",
          properties: { shell: { type: "string", enum: ["bash", "zsh", "fish"] } },
          required: ["shell"],
          additionalProperties: false
        },
        outputSchema: {
          type: "object",
          properties: { shell: { type: "string" }, script: { type: "string" } },
          required: ["shell", "script"],
          additionalProperties: false
        },
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "read" },
        asyncMode: "sync",
        requiresSession: false,
        examples: ["buckyos --output text completion generate --shell bash"],
        handler: (_ctx, input) => {
          const shell = String(input.shell);
          return Promise.resolve({ shell, script: completionScript(registry, shell) });
        }
      }
    ]
  };
}
function setGlobalValue(config, key, value) {
  if (key === "default_profile") {
    validateProfileName(value);
    config.default_profile = value;
  } else if (key === "output") {
    config.output = outputValue(value);
  } else {
    throw configValueError(`unsupported global configuration key: ${key}`);
  }
}
function setProfileValue(profile, key, value) {
  if (key === "zone" || key === "endpoint" || key === "identity")
    profile[key] = value;
  else if (key === "default_protocol") {
    if (value !== "http://" && value !== "https://") {
      throw configValueError("default_protocol must be http:// or https://");
    }
    profile.default_protocol = value;
  } else if (key === "output")
    profile.output = outputValue(value);
  else
    throw configValueError(`unsupported profile configuration key: ${key}`);
}
function outputValue(value) {
  if (!["json", "jsonl", "table", "text", "raw"].includes(value)) {
    throw configValueError(`invalid output format: ${value}`);
  }
  return value;
}
function optionalString$3(value) {
  return typeof value === "string" && value ? value : void 0;
}
function completionScript(registry, shell) {
  const modules = registry.modules().map((module) => module.name).join(" ");
  const commands = registry.commands().map((command2) => `${command2.module}:${command2.verb}`).join(
    " "
  );
  if (shell === "fish") {
    return `complete -c buckyos -f
complete -c buckyos -n '__fish_use_subcommand' -a '${modules}'
# ${commands}
`;
  }
  if (shell === "zsh") {
    return `#compdef buckyos
_arguments '1:module:(${modules})' '*::argument:->args'
# ${commands}
`;
  }
  return `_buckyos_complete() {
  if [ "${"${COMP_CWORD}"}" -eq 1 ]; then
    COMPREPLY=( $(compgen -W '${modules}' -- "${"${COMP_WORDS[COMP_CWORD]}"}") )
  fi
}
complete -F _buckyos_complete buckyos
# ${commands}
`;
}
function rpcOptions$2(ctx) {
  return {
    traceId: ctx.traceId,
    timeoutMs: Math.max(1, (ctx.deadline ?? Date.now()) - Date.now()),
    signal: ctx.signal
  };
}
async function callService(ctx, service, method, params) {
  try {
    return await ctx.clients.call(service, method, params, rpcOptions$2(ctx));
  } catch (error) {
    if (ctx.aiws && error instanceof Error && error.name === "RPCError")
      throw error;
    const message2 = error instanceof Error ? error.message : String(error);
    const stable = message2.match(/\b((?:TASK|AUDIT|DIAGNOSTIC|LOG)_[A-Z0-9_]+):/);
    if (stable)
      throw new ToolError(stable[1], message2);
    throw error;
  }
}
function expectObject$4(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ToolError("INVALID_SERVICE_RESPONSE", `${label} must be an object`, EXIT_INTERNAL);
  }
  return value;
}
function expectString$2(value, label) {
  if (typeof value !== "string" || !value.trim()) {
    throw new ToolError("INVALID_SERVICE_RESPONSE", `${label} must be a string`, EXIT_INTERNAL);
  }
  return value;
}
function inputString(input, key) {
  const value = input[key];
  return typeof value === "string" && value.trim() ? value.trim() : void 0;
}
function requiredInputString(input, key) {
  const value = inputString(input, key);
  if (!value)
    throw new UsageError("INVALID_ARGUMENT", `${key} is required`);
  return value;
}
function parseTimestamp(value, key) {
  if (value === void 0)
    return void 0;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
    return value;
  if (typeof value !== "string" || !value.trim()) {
    throw new UsageError("INVALID_ARGUMENT", `${key} must be RFC 3339 or Unix milliseconds`);
  }
  if (/^\d+$/.test(value)) {
    const milliseconds2 = Number(value);
    if (Number.isSafeInteger(milliseconds2))
      return milliseconds2;
  }
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) {
    throw new UsageError("INVALID_ARGUMENT", `${key} must be RFC 3339 or Unix milliseconds`);
  }
  return milliseconds;
}
function splitServices(value) {
  const items = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  return [...new Set(items.map((item) => String(item).trim()).filter(Boolean))];
}
const CONTROL_PANEL$5 = "control-panel";
const EMPTY_INPUT$1 = { type: "object", properties: {}, additionalProperties: false };
const BUCKYOS_INFO = {
  type: "object",
  properties: {
    version: { type: "string" },
    build_version: { type: "string" },
    release_channel: { type: "string" },
    target: { type: "string" }
  },
  additionalProperties: true
};
function createSystemModule() {
  return {
    name: "system",
    summary: "Inspect BuckyOS Zone health and version state",
    commands: [
      {
        verb: "status",
        summary: "Get host resource state, configured service keys, and the BuckyOS version",
        description: "state and warnings come from CPU/memory/disk/swap of the Control Panel host; services lists the keys under services/ with status unknown (not a per-service health check); buckyos is the system.buckyos_info.get record.",
        inputSchema: EMPTY_INPUT$1,
        outputSchema: {
          type: "object",
          properties: { buckyos: BUCKYOS_INFO },
          required: ["buckyos"],
          additionalProperties: true
        },
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "read" },
        asyncMode: "sync",
        requiresSession: true,
        examples: ["buckyos --profile production system status"],
        handler: async (ctx) => {
          const [status, buckyos2] = await Promise.all([
            callService(ctx, CONTROL_PANEL$5, "system.status", {}),
            buckyosInfo(ctx)
          ]);
          return { ...expectObject$4(status, "system.status"), buckyos: buckyos2 };
        }
      },
      {
        verb: "info",
        aiws: {
          ...zoneRead("zone", EMPTY_INPUT$1, () => ({})),
          output_schema: { ...BUCKYOS_INFO, required: ["version"], additionalProperties: false }
        },
        summary: "Get the installed BuckyOS version, build version, and release channel",
        description: "build_version is build<YYMMDD>.<branch>.<commit12>[.dirty]; any authenticated identity may read it.",
        inputSchema: EMPTY_INPUT$1,
        outputSchema: BUCKYOS_INFO,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "read" },
        asyncMode: "sync",
        requiresSession: true,
        examples: ["buckyos system info"],
        handler: async (ctx) => await buckyosInfo(ctx)
      }
    ]
  };
}
async function buckyosInfo(ctx) {
  return expectObject$4(
    await callService(ctx, CONTROL_PANEL$5, "system.buckyos_info.get", {}),
    "system.buckyos_info.get"
  );
}
const SERVICE_NAME = "system_config";
const OBJECT_OUTPUT$h = { type: "object", additionalProperties: false };
const KEY_INPUT = {
  type: "object",
  properties: { key: { type: "string", minLength: 1 } },
  required: ["key"],
  additionalProperties: false
};
function createSystemConfigModule() {
  return {
    name: "system-config",
    summary: "Read and modify the Zone system-config key-value store",
    commands: [
      {
        verb: "get",
        summary: "Get one system-config value",
        positionals: [{ name: "key", description: "System-config key" }],
        inputSchema: KEY_INPUT,
        outputSchema: {
          ...OBJECT_OUTPUT$h,
          properties: {
            key: { type: "string" },
            value: { type: "string" },
            version: { type: "integer" },
            text: { type: "string" }
          },
          required: ["key", "value", "version", "text"]
        },
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "read" },
        asyncMode: "sync",
        requiresSession: true,
        examples: [
          "buckyos --profile production system-config get boot/config",
          "buckyos --output text system-config get services/example/config"
        ],
        handler: async (ctx, input) => {
          const key = String(input.key);
          const result = await callSystemConfig(ctx, "sys_config_get", { key });
          if (result === null) {
            throw new ToolError(
              "RESOURCE_NOT_FOUND",
              `system-config key not found: ${key}`
            );
          }
          if (!isConfigValue(result))
            invalidResponse$3("sys_config_get");
          return { key, value: result.value, version: result.version, text: result.value };
        }
      },
      {
        verb: "list",
        summary: "List direct child keys under a system-config key",
        positionals: [
          { name: "key", description: "Parent key; omit to list the root", required: false }
        ],
        inputSchema: {
          type: "object",
          properties: { key: { type: "string" } },
          additionalProperties: false
        },
        outputSchema: {
          ...OBJECT_OUTPUT$h,
          properties: {
            key: { type: "string" },
            items: { type: "array", items: { type: "string" } }
          },
          required: ["key", "items"]
        },
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "read" },
        asyncMode: "sync",
        requiresSession: true,
        examples: [
          "buckyos system-config list",
          "buckyos system-config list services"
        ],
        handler: async (ctx, input) => {
          const key = typeof input.key === "string" ? input.key : "";
          const result = await callSystemConfig(ctx, "sys_config_list", { key });
          if (!Array.isArray(result) || !result.every((item) => typeof item === "string")) {
            invalidResponse$3("sys_config_list");
          }
          return { key, items: result };
        }
      },
      setCommand(),
      setFileCommand(),
      mutationCommand({
        verb: "append",
        summary: "Append text to an existing system-config value",
        method: "sys_config_append",
        valueProperty: "append_value",
        resultProperty: "appended"
      })
    ]
  };
}
function setCommand() {
  return {
    verb: "set",
    summary: "Set one system-config value",
    positionals: [{ name: "key", description: "System-config key" }],
    options: [
      { name: "value", description: "Value to store", type: "string", required: true }
    ],
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", minLength: 1 },
        value: { type: "string", minLength: 1 }
      },
      required: ["key", "value"],
      additionalProperties: false
    },
    outputSchema: {
      ...OBJECT_OUTPUT$h,
      properties: { key: { type: "string" }, updated: { type: "boolean" } },
      required: ["key", "updated"]
    },
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos system-config set services/example/config --value enabled"],
    handler: async (ctx, input) => {
      const key = String(input.key);
      await callSystemConfig(ctx, "sys_config_set", { key, value: String(input.value) });
      return { key, updated: true };
    }
  };
}
function setFileCommand() {
  return {
    verb: "set-file",
    summary: "Set one system-config value from a file",
    positionals: [{ name: "key", description: "System-config key" }],
    options: [
      {
        name: "file",
        description: "File whose content will be stored",
        type: "string",
        required: true
      }
    ],
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", minLength: 1 },
        file: { type: "string", minLength: 1 }
      },
      required: ["key", "file"],
      additionalProperties: false
    },
    outputSchema: {
      ...OBJECT_OUTPUT$h,
      properties: { key: { type: "string" }, updated: { type: "boolean" } },
      required: ["key", "updated"]
    },
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos system-config set-file services/example/config --file ./config.json"],
    handler: async (ctx, input) => {
      const key = String(input.key);
      const value = await readValueFile(String(input.file));
      if (!value)
        throw new UsageError("INVALID_ARGUMENT", "system-config value must not be empty");
      await callSystemConfig(ctx, "sys_config_set", { key, value });
      return { key, updated: true };
    }
  };
}
function mutationCommand(options) {
  return {
    verb: options.verb,
    summary: options.summary,
    positionals: [{ name: "key", description: "System-config key" }],
    options: [
      { name: "value", description: "Value to append", type: "string", required: true }
    ],
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", minLength: 1 },
        value: { type: "string", minLength: 1 }
      },
      required: ["key", "value"],
      additionalProperties: false
    },
    outputSchema: {
      ...OBJECT_OUTPUT$h,
      properties: {
        key: { type: "string" },
        [options.resultProperty]: { type: "boolean" }
      },
      required: ["key", options.resultProperty]
    },
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "sync",
    requiresSession: true,
    examples: [`buckyos system-config ${options.verb} system/rbac/policy --value 'p,...'`],
    handler: async (ctx, input) => {
      const key = String(input.key);
      await callSystemConfig(ctx, options.method, {
        key,
        [options.valueProperty]: String(input.value)
      });
      return { key, [options.resultProperty]: true };
    }
  };
}
async function callSystemConfig(ctx, method, params) {
  return await ctx.clients.call(SERVICE_NAME, method, params, {
    traceId: ctx.traceId,
    timeoutMs: Math.max(1, (ctx.deadline ?? Date.now()) - Date.now()),
    signal: ctx.signal
  });
}
async function readValueFile(path) {
  try {
    return await getHost().readTextFile(path);
  } catch (error) {
    throw new UsageError(
      "INPUT_READ_FAILED",
      `failed to read value file: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}
function isConfigValue(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return false;
  const object2 = value;
  return typeof object2.value === "string" && Number.isSafeInteger(object2.version) && Number(object2.version) >= 0;
}
function invalidResponse$3(method) {
  throw new ToolError(
    "INVALID_SERVICE_RESPONSE",
    `system-config returned an invalid response for ${method}`,
    EXIT_INTERNAL
  );
}
const dirname$1 = (path) => getHost().path.dirname(path);
const relative$1 = (from, to) => getHost().path.relative(from, to);
const resolve$3 = (...parts) => getHost().path.resolve(...parts);
const BLOCK_SIZE = 512;
const ZIP_LOCAL_SIGNATURE = 67324752;
const ZIP_CENTRAL_SIGNATURE = 33639248;
const ZIP_EOCD_SIGNATURE = 101010256;
const ZIP64_EOCD_SIGNATURE = 101075792;
const ZIP64_LOCATOR_SIGNATURE = 117853008;
const MAX_PIKG_ENTRIES = pikg.MAX_PIKG_ENTRIES;
const MAX_PIKG_DIR_ENTRIES = pikg.MAX_PIKG_DIR_ENTRIES;
const NOT_SERVED_NAMES = /* @__PURE__ */ new Set([
  "dirobj.meta",
  "object.template",
  "__MACOSX",
  "Thumbs.db",
  "ehthumbs.db",
  "desktop.ini",
  "$RECYCLE.BIN",
  "System Volume Information"
]);
function toolError(error) {
  if (!(error instanceof Error) || error.name !== "PikgError")
    return error;
  const failure2 = error;
  if (failure2.code === "INVALID_PACKAGE") {
    return new ToolError("INVALID_PACKAGE", failure2.message, 6, false, {
      stage: failure2.stage,
      ...failure2.entry ? { entry: failure2.entry } : {}
    });
  }
  return new UsageError(failure2.code, failure2.message);
}
function mapErrors(run) {
  return (...args) => {
    let result;
    try {
      result = run(...args);
    } catch (error) {
      throw toolError(error);
    }
    if (result instanceof Promise) {
      return result.catch((error) => {
        throw toolError(error);
      });
    }
    return result;
  };
}
const hostHash = () => getHost().createHash("sha256");
async function hostFileSource(path) {
  const stat2 = await getHost().stat(path);
  if (!stat2.isFile)
    throw new ToolError("INVALID_PACKAGE", "PIKG is not a ZIP file", 6, false, { stage: "container" });
  let file;
  let queue = Promise.resolve();
  const read2 = async (offset, length) => {
    file ??= await getHost().open(path, { read: true });
    await file.seek(offset);
    const output = new Uint8Array(length);
    let position = 0;
    while (position < length) {
      const count2 = await file.read(output.subarray(position));
      if (count2 === null)
        throw new ToolError("INVALID_PACKAGE", "ZIP file is truncated", 6, false, { stage: "container" });
      position += count2;
    }
    return output;
  };
  return {
    size: stat2.size,
    read(offset, length) {
      const next = queue.then(() => read2(offset, length));
      queue = next.catch(() => void 0);
      return next;
    },
    async close() {
      await queue;
      await file?.close();
      file = void 0;
    }
  };
}
async function digestFile(path, range) {
  const file = await getHost().open(path, { read: true });
  const sha = getHost().createHash("sha256");
  let crc = 4294967295;
  let size = 0;
  try {
    if (range)
      await file.seek(range.offset);
    const buffer = new Uint8Array(256 * 1024);
    while (!range || size < range.length) {
      const read2 = await file.read(range ? buffer.subarray(0, Math.min(buffer.length, range.length - size)) : buffer);
      if (read2 === null) {
        if (range)
          throw new ToolError("SOURCE_CHANGED", `file is shorter than expected: ${path}`);
        break;
      }
      const chunk = buffer.subarray(0, read2);
      sha.update(chunk);
      crc = pikg.updateCrc32(crc, chunk);
      size += read2;
      if (!Number.isSafeInteger(size))
        throw new UsageError("FILE_TOO_LARGE", "file is too large");
    }
  } finally {
    await file.close();
  }
  return { size, sha256: sha.digestHex(), crc32: (crc ^ 4294967295) >>> 0 };
}
function sha256Bytes(bytes) {
  const sha = getHost().createHash("sha256");
  sha.update(bytes);
  return sha.digestHex();
}
const readTarGz = mapErrors(pikg.readTarGz);
const listTarGzStream = mapErrors(pikg.listTarGzStream);
function fileReadableStream(path) {
  let file;
  return new ReadableStream({
    async pull(controller) {
      file ??= await getHost().open(path, { read: true });
      const buffer = new Uint8Array(256 * 1024);
      const read2 = await file.read(buffer);
      if (read2 === null) {
        await file.close();
        controller.close();
        return;
      }
      controller.enqueue(buffer.subarray(0, read2));
    },
    async cancel() {
      await file?.close();
    }
  });
}
async function openZip(path, maxEntries = MAX_PIKG_ENTRIES) {
  const source = await hostFileSource(path);
  try {
    const archive = await mapErrors(pikg.openZipSource)(pikg.cachedSource(source), maxEntries);
    return { path: resolve$3(path), size: archive.size, entries: archive.entries, byName: archive.byName };
  } finally {
    await source.close();
  }
}
function zipEntryStream(path, entry) {
  let reader;
  let source;
  return new ReadableStream({
    async start() {
      source = await hostFileSource(path);
      reader = pikg.zipEntryStream({ source, size: source.size, entries: [], byName: /* @__PURE__ */ new Map() }, entry).getReader();
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          await source?.close();
          controller.close();
        } else
          controller.enqueue(value);
      } catch (error) {
        await source?.close();
        controller.error(toolError(error));
      }
    },
    async cancel() {
      await reader?.cancel();
      await source?.close();
    }
  });
}
async function createDirSnapshot(sourceDir, rootName, jsonPath, chunksPath) {
  const placed = /* @__PURE__ */ new Map();
  let offset = 0;
  const output = await getHost().open(chunksPath, { createNew: true, write: true, mode: 384 });
  let closure;
  try {
    closure = await chunkTree(sourceDir, rootName, { digest: true, served: false }, async (id, piece) => {
      if (placed.has(id))
        return;
      await writeAll(output, piece);
      placed.set(id, [offset, piece.length]);
      offset += piece.length;
    });
    await output.sync();
  } finally {
    await output.close();
  }
  const snapshot = {
    root: closure.root,
    objects: Object.fromEntries([...closure.objects].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)),
    chunks: [...placed].map(([id, [at, length]]) => [id, at, length])
  };
  await getHost().writeTextFile(jsonPath, `${JSON.stringify(snapshot, null, 2)}
`, { createNew: true, mode: 384 });
  return { root: closure.root, totalSize: closure.totalSize, objects: closure.objects.size, chunks: placed.size };
}
async function dirClosureInPlace(sourceDir, rootName) {
  return await chunkTree(sourceDir, rootName, { digest: false, served: true });
}
async function chunkTree(sourceDir, rootName, options, piece) {
  const before = await snapshotTree(sourceDir, options);
  const files = [];
  const directories = [];
  const sha256 = /* @__PURE__ */ new Map();
  for (const source of before.sources) {
    if (source.kind === "directory") {
      directories.push(source.path);
      continue;
    }
    const chunks = [];
    const whole = getHost().createHash("sha256");
    const input = await getHost().open(source.physicalPath, { read: true });
    try {
      let remaining = source.size;
      while (remaining > 0) {
        const bytes = new Uint8Array(Math.min(pikg.DIR_CHUNK_SIZE, remaining));
        let filled = 0;
        while (filled < bytes.length) {
          const read2 = await input.read(bytes.subarray(filled));
          if (read2 === null)
            throw new ToolError("SOURCE_CHANGED", `subpackage source changed while it was read: ${source.path}`);
          filled += read2;
        }
        whole.update(bytes);
        const id = pikg.mixChunkId(bytes.length, sha256Bytes(bytes));
        if (piece)
          await piece(id, bytes);
        chunks.push(id);
        remaining -= bytes.length;
      }
    } finally {
      await input.close();
    }
    files.push({ path: source.path, size: source.size, chunks });
    sha256.set(source.path, whole.digestHex());
  }
  const after = await snapshotTree(sourceDir, options);
  if (after.identity !== before.identity)
    throw new ToolError("SOURCE_CHANGED", "subpackage source changed while it was read");
  const closure = mapErrors(pikg.buildDirClosure)(rootName, files, directories);
  return { ...closure, sha256 };
}
async function copyZipEntryToWriter(archive, entry, output) {
  const reader = zipEntryStream(archive.path, entry).getReader();
  const crc = { value: 4294967295, size: 0 };
  while (true) {
    const { done, value } = await reader.read();
    if (done)
      break;
    crc.value = pikg.updateCrc32(crc.value, value);
    crc.size += value.length;
    await writeAll(output, value);
  }
  if (crc.size !== entry.size || (crc.value ^ 4294967295) >>> 0 !== entry.crc32) {
    throw new ToolError("INVALID_PACKAGE", `entry changed while copied: ${entry.name}`, 6, false, { stage: "content" });
  }
}
async function snapshotTree(root, options = {}) {
  const sources = await collectTarSources(await getHost().realPath(root), options);
  return {
    sources: sources.map((source) => ({
      path: source.archivePath.replace(/\/$/, ""),
      physicalPath: source.physicalPath,
      kind: source.kind,
      size: source.size
    })),
    identity: JSON.stringify(sources.map(sourceIdentity))
  };
}
async function createDeterministicTarGz(sourceDir, destination) {
  const root = await getHost().realPath(sourceDir);
  const before = await collectTarSources(root);
  const tarPath = `${destination}.tar-${crypto.randomUUID()}`;
  const tar = await getHost().open(tarPath, { createNew: true, write: true, mode: 384 });
  try {
    for (const source of before) {
      const header = tarHeader(source);
      await writeAll(tar, header);
      if (source.kind === "file") {
        await copyFileToWriter(source.physicalPath, tar);
        const padding = (BLOCK_SIZE - source.size % BLOCK_SIZE) % BLOCK_SIZE;
        if (padding)
          await writeAll(tar, new Uint8Array(padding));
      }
    }
    await writeAll(tar, new Uint8Array(BLOCK_SIZE * 2));
    await tar.sync();
  } finally {
    await tar.close();
  }
  try {
    const after = await collectTarSources(root);
    if (JSON.stringify(before.map(sourceIdentity)) !== JSON.stringify(after.map(sourceIdentity))) {
      throw new ToolError("SOURCE_CHANGED", "subpackage source changed while it was archived");
    }
    await gzipFile(tarPath, destination);
  } finally {
    await removeIfExists(tarPath);
  }
}
async function gzipFile(source, destination) {
  await getHost().gzipFile(source, destination);
}
async function writeStoredZip(destination, sources, maxEntries = MAX_PIKG_ENTRIES) {
  if (sources.length > maxEntries) {
    throw new UsageError("TOO_MANY_ENTRIES", "PIKG contains too many entries");
  }
  const names2 = /* @__PURE__ */ new Set();
  const prepared = [];
  for (const source of sources) {
    validateZipEntryName(source.name);
    if (names2.has(source.name))
      throw invalidZip("structure", `duplicate entry: ${source.name}`);
    names2.add(source.name);
    if ([source.bytes, source.path, source.zip].filter((body) => body !== void 0).length !== 1) {
      throw new Error(`zip source ${source.name} must provide exactly one body`);
    }
    const digest = source.bytes ? { size: source.bytes.byteLength, sha256: "", crc32: pikg.crc32(source.bytes) } : source.zip ? { size: source.zip.entry.size, sha256: "", crc32: source.zip.entry.crc32 } : await digestFile(source.path, source.range);
    prepared.push({
      ...source,
      nameBytes: new TextEncoder().encode(source.name),
      digest,
      offset: 0,
      zip64: digest.size > 4294967295
    });
  }
  await getHost().mkdir(dirname$1(destination), { recursive: true });
  const output = await getHost().open(destination, { createNew: true, write: true, mode: 384 });
  let offset = 0;
  const centralRecords = [];
  try {
    for (const source of prepared) {
      source.offset = offset;
      source.zip64 ||= offset > 4294967295;
      const localExtra = source.zip64 ? zip64Extra([source.digest.size, source.digest.size]) : EMPTY;
      const local = new Uint8Array(30 + source.nameBytes.length + localExtra.length);
      const view2 = new DataView(local.buffer);
      view2.setUint32(0, ZIP_LOCAL_SIGNATURE, true);
      view2.setUint16(4, source.zip64 ? 45 : 20, true);
      view2.setUint16(6, 2048, true);
      view2.setUint16(8, 0, true);
      view2.setUint32(14, source.digest.crc32, true);
      view2.setUint32(18, source.zip64 ? 4294967295 : source.digest.size, true);
      view2.setUint32(22, source.zip64 ? 4294967295 : source.digest.size, true);
      view2.setUint16(26, source.nameBytes.length, true);
      view2.setUint16(28, localExtra.length, true);
      local.set(source.nameBytes, 30);
      local.set(localExtra, 30 + source.nameBytes.length);
      await writeAll(output, local);
      offset += local.length;
      if (source.bytes) {
        await writeAll(output, source.bytes);
      } else if (source.zip) {
        await copyZipEntryToWriter(source.zip.archive, source.zip.entry, output);
      } else {
        await copyFileToWriter(source.path, output, source.range);
      }
      offset += source.digest.size;
      const centralExtra = source.zip64 ? zip64Extra([source.digest.size, source.digest.size, source.offset]) : EMPTY;
      const central = new Uint8Array(46 + source.nameBytes.length + centralExtra.length);
      const centralView = new DataView(central.buffer);
      centralView.setUint32(0, ZIP_CENTRAL_SIGNATURE, true);
      centralView.setUint16(4, 3 << 8 | 45, true);
      centralView.setUint16(6, source.zip64 ? 45 : 20, true);
      centralView.setUint16(8, 2048, true);
      centralView.setUint16(10, 0, true);
      centralView.setUint32(16, source.digest.crc32, true);
      centralView.setUint32(20, source.zip64 ? 4294967295 : source.digest.size, true);
      centralView.setUint32(24, source.zip64 ? 4294967295 : source.digest.size, true);
      centralView.setUint16(28, source.nameBytes.length, true);
      centralView.setUint16(30, centralExtra.length, true);
      centralView.setUint32(38, 33188 << 16, true);
      centralView.setUint32(42, source.zip64 ? 4294967295 : source.offset, true);
      central.set(source.nameBytes, 46);
      central.set(centralExtra, 46 + source.nameBytes.length);
      centralRecords.push(central);
    }
    const centralOffset = offset;
    for (const record of centralRecords) {
      await writeAll(output, record);
      offset += record.length;
    }
    const centralSize = offset - centralOffset;
    const needsZip64 = prepared.some((source) => source.zip64) || centralOffset > 4294967295 || centralSize > 4294967295;
    if (needsZip64) {
      const zip64Offset = offset;
      const eocd64 = new Uint8Array(56);
      const view64 = new DataView(eocd64.buffer);
      view64.setUint32(0, ZIP64_EOCD_SIGNATURE, true);
      setUint64(view64, 4, 44);
      view64.setUint16(12, 3 << 8 | 45, true);
      view64.setUint16(14, 45, true);
      setUint64(view64, 24, prepared.length);
      setUint64(view64, 32, prepared.length);
      setUint64(view64, 40, centralSize);
      setUint64(view64, 48, centralOffset);
      await writeAll(output, eocd64);
      offset += eocd64.length;
      const locator = new Uint8Array(20);
      const locatorView = new DataView(locator.buffer);
      locatorView.setUint32(0, ZIP64_LOCATOR_SIGNATURE, true);
      setUint64(locatorView, 8, zip64Offset);
      locatorView.setUint32(16, 1, true);
      await writeAll(output, locator);
      offset += locator.length;
    }
    const eocd = new Uint8Array(22);
    const view = new DataView(eocd.buffer);
    view.setUint32(0, ZIP_EOCD_SIGNATURE, true);
    view.setUint16(8, needsZip64 ? 65535 : prepared.length, true);
    view.setUint16(10, needsZip64 ? 65535 : prepared.length, true);
    view.setUint32(12, needsZip64 ? 4294967295 : centralSize, true);
    view.setUint32(16, needsZip64 ? 4294967295 : centralOffset, true);
    await writeAll(output, eocd);
    await output.sync();
  } finally {
    await output.close();
  }
}
function notServed(name) {
  return name.startsWith(".") || name.endsWith(".cyobj") || NOT_SERVED_NAMES.has(name);
}
async function collectTarSources(root, { digest = true, served = false } = {}) {
  const output = [];
  const activeDirectories = /* @__PURE__ */ new Set();
  async function walk(physicalDirectory, archivePrefix) {
    const realDirectory2 = await getHost().realPath(physicalDirectory);
    assertWithin(root, realDirectory2, archivePrefix || ".");
    if (activeDirectories.has(realDirectory2)) {
      throw new UsageError("INVALID_SOURCE", `symlink cycle in source: ${archivePrefix}`);
    }
    activeDirectories.add(realDirectory2);
    try {
      const children = [];
      for (const child of await getHost().readDir(realDirectory2))
        children.push(child);
      children.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
      for (const child of children) {
        if (served && notServed(child.name))
          continue;
        if (child.name.includes("\0") || child.name.includes("/") || child.name.includes("\\")) {
          throw new UsageError("INVALID_SOURCE", "source contains an unsafe file name");
        }
        const archivePath = archivePrefix ? `${archivePrefix}/${child.name}` : child.name;
        const unresolved = resolve$3(realDirectory2, child.name);
        const info = await getHost().lstat(unresolved);
        const physical = info.isSymlink ? await linkTarget(unresolved, archivePath) : unresolved;
        assertWithin(root, physical, archivePath);
        const target = info.isSymlink ? await getHost().stat(physical) : info;
        if (target.isDirectory) {
          if (served && info.isSymlink) {
            throw new UsageError("INVALID_SOURCE", `symlink to a folder, which the download service does not follow: ${archivePath}`);
          }
          output.push({
            archivePath: `${archivePath}/`,
            physicalPath: physical,
            kind: "directory",
            size: 0,
            executable: true,
            identity: fileIdentity(info, physical, target)
          });
          await walk(physical, archivePath);
        } else if (target.isFile) {
          output.push({
            archivePath,
            physicalPath: physical,
            kind: "file",
            size: target.size,
            executable: ((target.mode ?? 0) & 73) !== 0,
            identity: fileIdentity(info, physical, target),
            ...digest ? { contentDigest: (await digestFile(physical)).sha256 } : {}
          });
        } else {
          throw new UsageError("INVALID_SOURCE", `unsupported special file: ${archivePath}`);
        }
      }
    } finally {
      activeDirectories.delete(realDirectory2);
    }
  }
  await walk(root, "");
  return output;
}
async function linkTarget(link, archivePath) {
  try {
    return await getHost().realPath(link);
  } catch (error) {
    if (isHostError(error, "NotFound"))
      throw new UsageError("INVALID_SOURCE", `dangling symlink: ${archivePath}`);
    throw error;
  }
}
function fileIdentity(link, realPath, target) {
  return JSON.stringify({
    realPath,
    linkMtime: link.mtime?.getTime() ?? null,
    mtime: target.mtime?.getTime() ?? null,
    size: target.size,
    dev: target.dev,
    ino: target.ino,
    mode: target.mode
  });
}
function sourceIdentity(source) {
  return [
    source.archivePath,
    source.kind,
    source.size,
    source.executable,
    source.identity,
    source.contentDigest ?? null
  ];
}
function assertWithin(root, candidate, label) {
  const path = relative$1(root, candidate);
  if (path === ".." || path.startsWith(`..${getHost().path.sep}`) || resolve$3(candidate) === resolve$3(root) && label !== ".") {
    throw new UsageError("INVALID_SOURCE", `symlink escapes source root: ${label}`);
  }
}
function tarHeader(source) {
  const header = new Uint8Array(BLOCK_SIZE);
  const { name, prefix } = splitUstarPath(source.archivePath);
  writeString(header, 0, 100, name);
  writeOctal(
    header,
    100,
    8,
    source.kind === "directory" ? 493 : source.executable ? 493 : 420
  );
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, source.size);
  writeOctal(header, 136, 12, 0);
  header.fill(32, 148, 156);
  header[156] = source.kind === "directory" ? 53 : 48;
  writeString(header, 257, 6, "ustar\0");
  writeString(header, 263, 2, "00");
  writeString(header, 345, 155, prefix);
  let checksum = 0;
  for (const byte of header)
    checksum += byte;
  writeChecksum(header, checksum);
  return header;
}
function splitUstarPath(path) {
  const encoder = new TextEncoder();
  if (encoder.encode(path).length <= 100)
    return { name: path, prefix: "" };
  const directory = path.endsWith("/");
  const core = directory ? path.slice(0, -1) : path;
  const parts = core.split("/");
  for (let index = parts.length - 1; index > 0; index--) {
    const prefix = parts.slice(0, index).join("/");
    const name = `${parts.slice(index).join("/")}${directory ? "/" : ""}`;
    if (encoder.encode(prefix).length <= 155 && encoder.encode(name).length <= 100) {
      return { name, prefix };
    }
  }
  throw new UsageError("INVALID_SOURCE", `source path is too long for a portable tar: ${path}`);
}
function writeString(target, offset, length, value) {
  const bytes = new TextEncoder().encode(value);
  if (bytes.length > length)
    throw new UsageError("INVALID_SOURCE", "tar field is too long");
  target.set(bytes, offset);
}
function writeOctal(target, offset, length, value) {
  const text2 = value.toString(8).padStart(length - 1, "0");
  if (text2.length >= length)
    throw new UsageError("FILE_TOO_LARGE", "tar field overflows");
  writeString(target, offset, length, `${text2}\0`);
}
function writeChecksum(target, value) {
  const text2 = value.toString(8).padStart(6, "0");
  writeString(target, 148, 8, `${text2}\0 `);
}
function invalidZip(stage, message2, entry) {
  return new ToolError("INVALID_PACKAGE", message2, 6, false, {
    stage,
    ...entry ? { entry } : {}
  });
}
function validateZipEntryName(name) {
  try {
    pikg.validateZipEntryName(name);
  } catch (error) {
    throw toolError(error);
  }
}
async function writeAll(file, bytes) {
  let offset = 0;
  while (offset < bytes.length)
    offset += await file.write(bytes.subarray(offset));
}
async function copyFileToWriter(path, output, range) {
  const input = await getHost().open(path, { read: true });
  try {
    if (range)
      await input.seek(range.offset);
    const buffer = new Uint8Array(256 * 1024);
    let copied = 0;
    while (!range || copied < range.length) {
      const read2 = await input.read(range ? buffer.subarray(0, Math.min(buffer.length, range.length - copied)) : buffer);
      if (read2 === null)
        break;
      await writeAll(output, buffer.subarray(0, read2));
      copied += read2;
    }
  } finally {
    await input.close();
  }
}
function zip64Extra(values) {
  const output = new Uint8Array(4 + values.length * 8);
  const view = new DataView(output.buffer);
  view.setUint16(0, 1, true);
  view.setUint16(2, values.length * 8, true);
  values.forEach((value, index) => setUint64(view, 4 + index * 8, value));
  return output;
}
function setUint64(view, offset, value) {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new Error("uint64 value is unsafe");
  view.setBigUint64(offset, BigInt(value), true);
}
async function removeIfExists(path) {
  try {
    await getHost().remove(path);
  } catch (error) {
    if (!isHostError(error, "NotFound"))
      throw error;
  }
}
const EMPTY = new Uint8Array();
const join$1 = (...parts) => getHost().path.join(...parts);
const resolve$2 = (...parts) => getHost().path.resolve(...parts);
const PACKAGE_META_SCHEMA = pikg.PACKAGE_META_SCHEMA;
const DIST_MANIFEST_NAME = pikg.DIST_MANIFEST_NAME;
const APPDOC_ENTRY = pikg.APPDOC_ENTRY;
const APPDOC_JWT_ENTRY = pikg.APPDOC_JWT_ENTRY;
const PACKAGE_META_ENTRY = pikg.PACKAGE_META_ENTRY;
pikg.MAX_APPDOC_BYTES;
pikg.MAX_METADATA_ENTRY_BYTES;
pikg.MAX_METADATA_TOTAL_BYTES;
pikg.AIWS_SUB_PACKAGE;
const EXT_TOOLS_APP_TYPE = pikg.EXT_TOOLS_APP_TYPE;
const EXT_TOOLS_MANIFEST_FILE = pikg.EXT_TOOLS_MANIFEST_FILE;
const EXT_TOOLS_MANIFEST_SCHEMA = pikg.EXT_TOOLS_MANIFEST_SCHEMA;
const EXT_TOOLS_RESERVED_COMMANDS = pikg.EXT_TOOLS_RESERVED_COMMANDS;
pikg.EXT_TOOLS_ONLINE_FORMATS;
const EXT_TOOLS_PLATFORMS = pikg.EXT_TOOLS_PLATFORMS;
const DIR_SNAPSHOT_SUFFIX = ".dir.json";
const DIR_CHUNKS_SUFFIX = ".dir.chunks";
const validateSubpackageName = mapErrors(pikg.validateSubpackageName);
const normalizeArch$1 = pikg.normalizeArch;
pikg.normalizeOs;
const derivedSelector = pikg.derivedSelector;
const canonicalSelector = mapErrors(pikg.canonicalSelector);
const assertSelectorCompatible = mapErrors(
  pikg.assertSelectorCompatible
);
const deriveAppNamespace = mapErrors(pikg.deriveAppNamespace);
mapErrors(pikg.appIdFromDid);
const createPackageMeta = mapErrors(pikg.createPackageMeta);
const MODEL_APP_TYPE = pikg.MODEL_APP_TYPE;
const MODEL_SUB_PACKAGE = pikg.MODEL_SUB_PACKAGE;
const MODEL_PACKAGE_SCHEMA = pikg.MODEL_PACKAGE_SCHEMA;
const MODEL_APP_FEED_SUFFIX = pikg.MODEL_APP_FEED_SUFFIX;
const validateModelApp = mapErrors(pikg.validateModelApp);
const modelAppFeedItem = mapErrors(
  pikg.modelAppFeedItem
);
const modelPackageInfoErrors = pikg.modelPackageInfoErrors;
const modelAppName = pikg.modelAppName;
const packageMetaCyobj = pikg.packageMetaCyobj;
const validatePermissions = mapErrors(pikg.validatePermissions);
const validateServiceConfigTips = mapErrors(
  pikg.validateServiceConfigTips
);
const appDocObjectId = mapErrors(pikg.appDocObjectId);
const parsePackageMeta = mapErrors(pikg.parsePackageMeta);
const validateAppPresentation = mapErrors(pikg.validateAppPresentation);
mapErrors(pikg.validateAppDocShape);
const validateAppWindow = mapErrors(pikg.validateAppWindow);
const validateContentHandlers = mapErrors(pikg.validateContentHandlers);
const expectObject$3 = mapErrors(pikg.expectObject);
const expectNonEmptyString = mapErrors(pikg.expectNonEmptyString);
const rejectUnknown = mapErrors(pikg.rejectUnknown);
const stableJsonDigest = pikg.stableJsonDigest;
const extToolsPlatformOfKey = pikg.extToolsPlatformOfKey;
const extToolsManifestErrors = pikg.extToolsManifestErrors;
mapErrors(pikg.parseExtToolsManifest);
const extToolsPayloadErrors = pikg.extToolsPayloadErrors;
const verifyAiwsPayload = mapErrors(pikg.verifyAiwsTarGz);
const signAppDoc = mapErrors(
  pikg.signAppDoc
);
const validateObjectGraph = mapErrors(pikg.validateObjectGraph);
const verifyExtToolsPayload = mapErrors(pikg.verifyExtToolsPayload);
async function validateSnapshot(distDir, appDoc, packageMeta) {
  const payloads = /* @__PURE__ */ new Map();
  const objects2 = /* @__PURE__ */ new Map();
  const chunkPlaces = /* @__PURE__ */ new Map();
  for (const raw of Object.values(packageMeta.content_index)) {
    const entry = raw;
    if (entry?.format === "dir") {
      const snapshot = await readDirSnapshot(distDir, entry.sub_pkg_name);
      if (snapshot.root !== entry.digest)
        throw invalidSnapshot(`${entry.sub_pkg_name}${DIR_SNAPSHOT_SUFFIX} is not the indexed DirObject`);
      for (const [id, value] of Object.entries(snapshot.objects)) {
        if (mapErrors(pikg.namedObjectId)(String(id.split(":")[0]), value) !== id) {
          throw invalidSnapshot(`${entry.sub_pkg_name}${DIR_SNAPSHOT_SUFFIX}: object ${id} does not match its id`);
        }
        objects2.set(id, value);
      }
      const chunkFile = join$1(distDir, `${entry.sub_pkg_name}${DIR_CHUNKS_SUFFIX}`);
      for (const [id, offset, length] of snapshot.chunks) {
        const digest = await digestFile(chunkFile, { offset, length });
        if (pikg.mixChunkId(length, digest.sha256) !== id)
          throw invalidSnapshot(`${chunkFile}: chunk ${id} does not match its bytes`);
        chunkPlaces.set(id, { path: chunkFile, offset, length });
      }
    } else if (typeof entry?.path === "string" && /^[A-Za-z0-9._-]+\.tar\.gz$/.test(entry.path)) {
      payloads.set(entry.path, await digestFile(join$1(distDir, entry.path)));
    }
  }
  const validated = validateObjectGraph(appDoc, packageMeta, { payload: (path) => payloads.get(path), objects: objects2 });
  const reached = /* @__PURE__ */ new Set();
  for (const sub of validated.subpackages) {
    for (const chunk of sub.dir?.chunks.keys() ?? []) {
      if (!chunkPlaces.has(chunk))
        throw invalidSnapshot(`chunk ${chunk} of ${sub.key} is not in the snapshot`);
      reached.add(chunk);
    }
  }
  const stray = [...chunkPlaces.keys()].find((chunk) => !reached.has(chunk));
  if (stray)
    throw invalidSnapshot(`chunk ${stray} belongs to no dir sub package`);
  if (appDoc.app_type === "aiws") {
    for (const sub of validated.subpackages) {
      if (sub.dir)
        await mapErrors(pikg.verifyAiwsFiles)(await dirSnapshotFiles(sub.dir, chunkPlaces));
      else
        await verifyAiwsPayload(await getHost().readFile(join$1(distDir, sub.payload_path)));
    }
  }
  if (appDoc.app_type === EXT_TOOLS_APP_TYPE) {
    for (const sub of validated.subpackages) {
      await verifyExtToolsPayload(fileReadableStream(join$1(distDir, sub.payload_path)), sub.key, appDoc);
    }
  }
  return validated;
}
async function readDirSnapshot(distDir, key) {
  let value;
  try {
    value = JSON.parse(await getHost().readTextFile(join$1(distDir, `${key}${DIR_SNAPSHOT_SUFFIX}`)));
  } catch {
    throw invalidSnapshot(`${key}${DIR_SNAPSHOT_SUFFIX} is missing or not JSON`);
  }
  const snapshot = value;
  if (!snapshot || typeof snapshot.root !== "string" || !snapshot.objects || typeof snapshot.objects !== "object" || !Array.isArray(snapshot.chunks) || snapshot.chunks.some((item) => !Array.isArray(item) || typeof item[0] !== "string" || !Number.isSafeInteger(item[1]) || !Number.isSafeInteger(item[2]))) {
    throw invalidSnapshot(`${key}${DIR_SNAPSHOT_SUFFIX} is malformed`);
  }
  return snapshot;
}
async function dirSnapshotFiles(walk, places) {
  const files = /* @__PURE__ */ new Map();
  for (const file of walk.files) {
    const bytes = new Uint8Array(file.size);
    let offset = 0;
    for (const chunk of file.chunks) {
      const place2 = places.get(chunk);
      const handle = await getHost().open(place2.path, { read: true });
      try {
        await handle.seek(place2.offset);
        let read2 = 0;
        while (read2 < place2.length) {
          const count2 = await handle.read(bytes.subarray(offset + read2, offset + place2.length));
          if (count2 === null)
            throw invalidSnapshot(`${place2.path} is truncated`);
          read2 += count2;
        }
      } finally {
        await handle.close();
      }
      offset += place2.length;
    }
    files.set(file.path, bytes);
  }
  return files;
}
async function packSnapshot(distDir, destination, appDoc, packageMeta) {
  const validated = await validateSnapshot(distDir, appDoc, packageMeta);
  const encoder = new TextEncoder();
  const sources = [
    { name: APPDOC_ENTRY, bytes: encoder.encode(`${JSON.stringify(appDoc, null, 2)}
`) },
    { name: PACKAGE_META_ENTRY, bytes: encoder.encode(`${JSON.stringify(packageMeta, null, 2)}
`) }
  ];
  let usesDir = false;
  for (const sub of validated.subpackages) {
    if (!sub.dir) {
      sources.push({ name: sub.payload_path, path: join$1(distDir, sub.payload_path) });
      continue;
    }
    usesDir = true;
    const snapshot = await readDirSnapshot(distDir, sub.key);
    for (const id of [...sub.dir.objects].sort()) {
      sources.push({ name: pikg.objectEntryName(id), bytes: encoder.encode(pikg.canonicalObjectJson(snapshot.objects[id])) });
    }
    const places = new Map(snapshot.chunks.map(([id, offset, length]) => [id, { offset, length }]));
    for (const chunk of [...sub.dir.chunks.keys()].sort()) {
      sources.push({ name: pikg.chunkEntryName(chunk), path: join$1(distDir, `${sub.key}${DIR_CHUNKS_SUFFIX}`), range: places.get(chunk) });
    }
  }
  const unique = new Map(sources.map((source) => [source.name, source]));
  await writeStoredZip(destination, [...unique.values()], usesDir ? MAX_PIKG_DIR_ENTRIES : MAX_PIKG_ENTRIES);
}
async function inspectPikg(path, options = {}) {
  const source = await hostFileSource(path);
  try {
    const inspection = await mapErrors(pikg.inspectPikgSource)(source, { hash: hostHash, contents: options.contents });
    return { ...inspection, pikg_path: resolve$2(path) };
  } finally {
    await source.close();
  }
}
async function writeSignedPikg(path, destination, jwt) {
  const archive = await openZip(path, MAX_PIKG_DIR_ENTRIES);
  const sources = [];
  const order = [APPDOC_ENTRY, APPDOC_JWT_ENTRY, PACKAGE_META_ENTRY];
  const entries = archive.entries.filter((entry) => !entry.isDirectory && entry.name !== APPDOC_JWT_ENTRY);
  entries.sort((left, right) => rank(left.name) - rank(right.name));
  function rank(name) {
    const index = order.indexOf(name);
    return index < 0 ? order.length : index;
  }
  for (const entry of entries) {
    if (entry.name === PACKAGE_META_ENTRY)
      sources.push({ name: APPDOC_JWT_ENTRY, bytes: new TextEncoder().encode(jwt) });
    sources.push({ name: entry.name, zip: { archive, entry } });
  }
  await writeStoredZip(destination, sources, archive.entries.length > MAX_PIKG_ENTRIES ? MAX_PIKG_DIR_ENTRIES : MAX_PIKG_ENTRIES);
}
function invalidSnapshot(message2) {
  return new ToolError("INVALID_PACKAGE", message2, 6, false, { stage: "snapshot" });
}
const SKILL_KINDS = ["work", "plan", "goal"];
const SKILL_KIND_DIRS = {
  work: "cmd_skills",
  plan: "plan_skills",
  goal: "goal_skills"
};
const TOOLS_DIR = "tools";
const SKILL_DIRS = [...SKILL_KINDS.map((kind) => SKILL_KIND_DIRS[kind]), TOOLS_DIR];
const SKILL_MANUAL = "SKILL.md";
const SKILL_REFERENCES = "references";
const SKILL_REVISIONS = "revisions";
const SKILL_PLATFORMS = ["linux", "macos", "windows"];
const UI_MANUAL_WARN_BYTES = 16 * 1024;
const PLAN_MANUAL_WARN_BYTES = 3 * 1024;
const MAX_NAME_LEN = 200;
const STANDARD_COMMANDS = EXT_TOOLS_RESERVED_COMMANDS;
const SHELL_WORDS = /* @__PURE__ */ new Set([
  "if",
  "then",
  "else",
  "elif",
  "fi",
  "for",
  "while",
  "until",
  "do",
  "done",
  "case",
  "esac",
  "in",
  "function",
  "select",
  "time",
  "cd",
  "echo",
  "printf",
  "export",
  "set",
  "unset",
  "read",
  "exit",
  "return",
  "source",
  "eval",
  "exec",
  "test",
  "true",
  "false",
  "local",
  "declare",
  "trap",
  "wait",
  "shift",
  "alias",
  "type",
  "command",
  "pwd",
  "kill",
  "umask",
  "ulimit",
  "break",
  "continue",
  "let",
  "readonly",
  "ls",
  "cat",
  "cp",
  "mv",
  "rm",
  "mkdir",
  "rmdir",
  "touch",
  "ln",
  "chmod",
  "chown",
  "head",
  "tail",
  "grep",
  "sed",
  "awk",
  "sort",
  "uniq",
  "wc",
  "cut",
  "tr",
  "tee",
  "find",
  "xargs",
  "basename",
  "dirname",
  "date",
  "sleep",
  "env",
  "which",
  "diff",
  "du",
  "df",
  "stat",
  "mktemp",
  "sh",
  "bash",
  "id",
  "whoami",
  "uname",
  "realpath",
  "readlink",
  "seq",
  "yes",
  "nohup",
  "timeout",
  "tar",
  "gzip",
  "gunzip",
  "sha256sum",
  "base64",
  "cmp",
  "file",
  "ps",
  "less",
  "more",
  "printenv",
  "hostname",
  "expr",
  "od",
  "paste",
  "comm",
  "nl",
  "tac",
  "rev",
  "fold",
  "column",
  "read",
  "shell"
]);
const SHELL_LANGS = /* @__PURE__ */ new Set(["", "sh", "bash", "shell", "zsh", "console"]);
const ASSIGNMENT_KEY = /^[A-Za-z0-9_]+$/;
const PLAIN_WORD = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
function asciiLower(text2) {
  return text2.replace(/[A-Z]/g, (c) => c.toLowerCase());
}
function commandsInManual(text2) {
  const out = /* @__PURE__ */ new Set();
  let inBlock = false;
  let shell = false;
  let heredoc;
  let continued = false;
  for (const raw of text2.split("\n")) {
    let line = raw.trim();
    if (line.startsWith("```")) {
      inBlock = !inBlock;
      shell = inBlock && SHELL_LANGS.has(asciiLower(line.slice(3).trim()));
      heredoc = void 0;
      continued = false;
      continue;
    }
    if (!inBlock || !shell)
      continue;
    if (heredoc !== void 0) {
      if (line === heredoc)
        heredoc = void 0;
      continue;
    }
    const wasContinued = continued;
    continued = line.endsWith("\\");
    const at = line.indexOf("<<");
    if (at >= 0) {
      const tag = line.slice(at + 2).replace(/^-+/, "").trim().split(/\s/)[0].replace(/^['"]+|['"]+$/g, "");
      if (tag && /^[A-Za-z0-9_]+$/.test(tag))
        heredoc = tag;
    }
    if (wasContinued || !line || line.startsWith("#"))
      continue;
    if (line.startsWith("$ "))
      line = line.slice(2);
    let quote;
    const segments = [""];
    const chars = Array.from(line);
    for (let i = 0; i < chars.length; i += 1) {
      const c = chars[i];
      if (quote !== void 0) {
        if (c === quote)
          quote = void 0;
      } else if (c === "'" || c === '"') {
        quote = c;
      } else if (c === "#" && (i === 0 || /\s/.test(chars[i - 1]))) {
        break;
      } else if (
        // `a|b|c` without spaces is a list of alternatives in a usage line, not a pipe (as in skills.rs).
        c === "|" && (chars[i + 1] === void 0 || /\s/.test(chars[i + 1]) || chars[i + 1] === "|" || i > 0 && /\s/.test(chars[i - 1])) || c === ";" || c === "&" && chars[i + 1] === "&"
      ) {
        if (chars[i + 1] === c)
          i += 1;
        segments.push("");
        continue;
      } else if (c === "$" && chars[i + 1] === "(") {
        segments.push("");
        i += 1;
        continue;
      }
      segments[segments.length - 1] += c;
    }
    for (const segment of segments) {
      const first = segment.split(/\s+/).filter(Boolean).find((w) => {
        const eq = w.indexOf("=");
        if (eq >= 0 && ASSIGNMENT_KEY.test(w.slice(0, eq)))
          return false;
        return w !== "sudo" && w !== "(" && w !== "{" && w !== "!";
      });
      if (first === void 0)
        continue;
      const word = first.replace(/^\(+/, "");
      if (PLAIN_WORD.test(word) && /[a-z]/.test(word) && !SHELL_WORDS.has(word))
        out.add(word);
    }
  }
  return out;
}
function splitFrontMatter(text2) {
  const trimmed = text2.replace(/^﻿+/, "");
  const rest = trimmed.startsWith("---\n") ? trimmed.slice(4) : trimmed.startsWith("---\r\n") ? trimmed.slice(5) : void 0;
  if (rest === void 0)
    return { fields: /* @__PURE__ */ new Map(), body: text2.trim() };
  const fields = /* @__PURE__ */ new Map();
  let offset = 0;
  while (offset < rest.length) {
    const end = rest.indexOf("\n", offset);
    const next = end < 0 ? rest.length : end + 1;
    const line = rest.slice(offset, next).trim();
    offset = next;
    if (line === "---")
      return { fields, body: rest.slice(offset).trim() };
    const colon = line.indexOf(":");
    if (colon < 0)
      continue;
    let value = line.slice(colon + 1).trim();
    for (const q of ['"', "'"]) {
      if (value.length >= 2 && value.startsWith(q) && value.endsWith(q)) {
        value = value.slice(1, -1);
        break;
      }
    }
    fields.set(line.slice(0, colon).trim(), value);
  }
  return { fields: /* @__PURE__ */ new Map(), body: text2.trim() };
}
function skillPlatforms(fields) {
  const platforms = [];
  for (const part of (fields.get("platforms") ?? "").split(",")) {
    const p = part.trim();
    if (p && !platforms.includes(p))
      platforms.push(p);
  }
  const unknown = platforms.find((p) => !SKILL_PLATFORMS.includes(p));
  if (unknown !== void 0)
    throw new Error(`platform \`${unknown}\` is not one of ${SKILL_PLATFORMS.join(", ")}`);
  return platforms;
}
function skillScope(fields) {
  let ui = false;
  let work = false;
  for (const part of (fields.get("scope") ?? "").split(",")) {
    const word = part.trim();
    if (word === "ui")
      ui = true;
    else if (word === "work")
      work = true;
    else if (word)
      throw new Error(`scope \`${word}\` is not ui | work`);
  }
  return ui ? work ? "ui,work" : "ui" : "work";
}
function skillCommandsOf(fields) {
  const commands = (fields.get("commands") ?? "").split(",").map((c) => c.trim()).filter((c) => c && !c.startsWith(".") && /^[A-Za-z0-9._+-]+$/.test(c));
  return commands.filter((c, index) => index === 0 || commands[index - 1] !== c);
}
function textOf(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return void 0;
  }
}
function byteLength(text2) {
  return new TextEncoder().encode(text2).length;
}
function place(path) {
  const bad = (hint = "") => {
    throw new Error(
      `\`${path}\` is not a skill file: a skill package holds <cmd_skills|plan_skills|goal_skills>/<name>/${SKILL_MANUAL} and their ${SKILL_REFERENCES}/…${hint}`
    );
  };
  const parts = path.split("/");
  if (parts.some((p) => p === "" || p === "." || p === ".."))
    bad();
  if (parts[0] === TOOLS_DIR) {
    throw new Error(
      `\`${path}\`: a skill is text only and brings no command or install script; publish the commands as an extension package and name them in the manual's \`commands\``
    );
  }
  const kind = SKILL_KINDS.find((k) => SKILL_KIND_DIRS[k] === parts[0]);
  if (!kind || parts.length < 2)
    return bad();
  if (parts.length === 2) {
    return bad(parts[1].endsWith(".md") ? ` (a flat ${parts[0]}/<name>.md is no skill: move it to ${parts[0]}/${parts[1].slice(0, -3)}/${SKILL_MANUAL})` : "");
  }
  const manual = parts.length === 3 && parts[2] === SKILL_MANUAL;
  const reference = parts.length >= 4 && parts[2] === SKILL_REFERENCES;
  if (!manual && !reference)
    bad();
  const name = parts[1];
  if (name.length > MAX_NAME_LEN || name.startsWith(".") || !/^[A-Za-z0-9_.-]+$/.test(name))
    bad();
  return { kind, name };
}
function packageSkills(packageName, files, findings) {
  const paths = [...files.keys()].sort();
  const grouped = /* @__PURE__ */ new Map();
  for (const path of paths) {
    const { kind, name } = place(path);
    const key = `${SKILL_KINDS.indexOf(kind)}:${name}`;
    if (!grouped.has(key))
      grouped.set(key, { kind, name, paths: [] });
    grouped.get(key).paths.push(path);
  }
  const binary = paths.find((path) => textOf(files.get(path).bytes) === void 0);
  if (binary)
    throw new Error(`${binary} is not UTF-8 text: a skill is text only`);
  if (grouped.size === 0) {
    throw new Error(`package ${packageName} holds no skill (<cmd_skills|plan_skills|goal_skills>/<name>/${SKILL_MANUAL})`);
  }
  const out = [];
  const groups = [...grouped.values()].sort(
    (a, b) => SKILL_KINDS.indexOf(a.kind) - SKILL_KINDS.indexOf(b.kind) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  );
  for (const { kind, name, paths: own } of groups) {
    const dir = SKILL_KIND_DIRS[kind];
    const manual = `${dir}/${name}/${SKILL_MANUAL}`;
    const file = files.get(manual);
    if (!file)
      throw new Error(`${dir}/${name}/ has no ${SKILL_MANUAL}`);
    const text2 = textOf(file.bytes);
    if (text2 === void 0)
      throw new Error(`${manual} is not UTF-8 text`);
    const { fields, body } = splitFrontMatter(text2);
    let platforms;
    let scope;
    try {
      platforms = skillPlatforms(fields);
      scope = skillScope(fields);
      if (kind !== "work") {
        for (const key of ["scope", "commands"]) {
          if ((fields.get(key) ?? "").trim()) {
            throw new Error(`a ${kind} skill declares no \`${key}\`: it names no commands and is read, not frozen`);
          }
        }
      }
    } catch (error) {
      throw new Error(`${manual}: ${error.message}`);
    }
    if (fields.has("name") && fields.get("name") !== name) {
      throw new Error(`${manual}: front matter name \`${fields.get("name")}\` differs from its directory`);
    }
    const refPrefix = `${dir}/${name}/${SKILL_REFERENCES}/`;
    const skill = {
      kind,
      name,
      scope: kind === "work" ? scope : "work",
      description: fields.get("description") ?? "",
      requires: fields.get("requires") ?? "",
      platforms,
      commands: skillCommandsOf(fields),
      size: byteLength(body),
      references: own.filter((p) => p.startsWith(refPrefix)).map((p) => p.slice(refPrefix.length))
    };
    const add = (code, level, note) => findings.push({ code, level, where: manual, note });
    if (!skill.description.trim())
      add("no_description", "medium", "no `description`: whoever chooses manuals only sees the name");
    const texts = [body];
    for (const path of own) {
      if (!path.includes(`/${SKILL_REFERENCES}/`) || !path.endsWith(".md"))
        continue;
      const reference = textOf(files.get(path).bytes);
      if (reference !== void 0)
        texts.push(reference);
    }
    const used = [...new Set(texts.flatMap((t) => [...commandsInManual(t)]))].sort();
    if (kind === "work") {
      if (skill.scope !== "work" && skill.size > UI_MANUAL_WARN_BYTES) {
        add("ui_manual_large", "low", `${skill.size} bytes: every conversation that takes it carries them (advised: at most ${UI_MANUAL_WARN_BYTES})`);
      }
      const undeclared = used.filter((c) => !skill.commands.includes(c) && !STANDARD_COMMANDS.includes(c));
      if (undeclared.length)
        add("undeclared_commands", "low", `the manual runs ${undeclared.join(", ")} without naming them in \`commands\``);
      const lower = texts.map((t) => t.toLowerCase());
      const unused = skill.commands.filter((c) => !lower.some((t) => t.includes(c.toLowerCase())));
      if (unused.length)
        add("unused_commands", "low", `\`commands\` names ${unused.join(", ")} but the manual never mentions them`);
    } else if (kind === "plan") {
      if (skill.size > PLAN_MANUAL_WARN_BYTES) {
        add("plan_manual_large", "low", `${skill.size} bytes (advised: at most ${PLAN_MANUAL_WARN_BYTES}): a plan reads it whole`);
      }
      const hard = texts.some(
        (t) => t.includes("create-worksession") || t.includes("--cmd-skill") || t.split("\n").some((l) => l.includes("--skill ") && !l.includes("--skill <"))
      );
      if (hard || used.length) {
        add(
          "plan_depends_on_commands",
          "medium",
          'a plan skill says how to split, order and check work, not which commands or manuals to use: move commands into a work skill and write "give this step a manual for X"'
        );
      }
    }
    out.push(skill);
  }
  return out;
}
const PACKAGE_MANAGERS = [
  "apt-get ",
  "apt install",
  "brew install",
  "npm install -g",
  "npm i -g",
  "pip install",
  "pip3 install",
  "winget install",
  "choco install",
  "dnf install",
  "yum install",
  "apk add"
];
const SECRET_WORDS = ["TOKEN", "SECRET", "PASSWORD", "API_KEY", "APIKEY", "PRIVATE_KEY"];
function riskFindings(skills, files, findings) {
  const paths = [...files.keys()].sort();
  for (const skill of skills) {
    const dir = SKILL_KIND_DIRS[skill.kind];
    const key = `${skill.kind}:${skill.name}`;
    if (skill.scope !== "work") {
      findings.push({ code: "ui_scope", level: "medium", where: key, note: "its scope includes `ui`: once the owner adds it to the UI set it goes into the prompt of every conversation" });
    }
    for (const path of paths) {
      if (!path.startsWith(`${dir}/${skill.name}/`))
        continue;
      const text2 = textOf(files.get(path).bytes);
      if (text2 === void 0)
        continue;
      const lower = asciiLower(text2);
      const piped = lower.split("\n").some(
        (l) => (l.includes("curl ") || l.includes("wget ")) && (l.includes("| sh") || l.includes("|sh") || l.includes("| bash") || l.includes("|bash"))
      );
      if (piped) {
        findings.push({ code: "network_script", level: "high", where: path, note: "tells the agent to download a script and run it (`curl … | sh`)" });
      }
      const managers = PACKAGE_MANAGERS.filter((m) => lower.includes(m));
      if (managers.length) {
        findings.push({ code: "package_manager", level: "medium", where: path, note: `uses a package manager (${managers.join(", ").replaceAll("  ", " ")})` });
      }
      if (lower.split("\n").some((l) => l.split(/\s+/).includes("sudo"))) {
        findings.push({ code: "privilege", level: "high", where: path, note: "asks for root (`sudo`)" });
      }
      const secrets = [...new Set(
        text2.split(/[^A-Za-z0-9_]/).filter((w) => w.length > 5 && /^[A-Z0-9_]+$/.test(w) && SECRET_WORDS.some((s) => w.includes(s)))
      )].sort();
      if (secrets.length) {
        findings.push({ code: "secrets", level: "medium", where: path, note: `reads secrets from the environment (${secrets.join(", ")})` });
      }
    }
  }
}
function skillContentDigest(files) {
  const lines = [...files.keys()].sort().map((path) => `${path}|${sha256Bytes(files.get(path).bytes)}
`);
  return `sha256:${sha256Bytes(new TextEncoder().encode(lines.join("")))}`;
}
function lintSkillPackage(packageName, files) {
  const findings = [];
  try {
    const skills = packageSkills(packageName, files, findings);
    riskFindings(skills, files, findings);
    return { skills, findings };
  } catch (error) {
    findings.unshift({ code: "invalid_package", level: "error", where: packageName, note: error.message });
    return { skills: [], findings };
  }
}
async function readSkillDirectory(root, limit) {
  const host2 = getHost();
  const realRoot = await host2.realPath(root);
  const files = /* @__PURE__ */ new Map();
  const ignored = [];
  let total = 0;
  const walk = async (directory, prefix) => {
    const children = (await host2.readDir(directory)).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const child of children) {
      const rel = prefix ? `${prefix}/${child.name}` : child.name;
      const parts = rel.split("/");
      if (parts.length > 32)
        throw new Error(`${rel}: nested too deep`);
      if (!prefix && !SKILL_DIRS.includes(child.name)) {
        ignored.push(rel);
        continue;
      }
      if (parts[0] !== TOOLS_DIR && parts.length === 3 && parts[2] === SKILL_REVISIONS)
        continue;
      let path = host2.path.join(directory, child.name);
      if ((await host2.lstat(path)).isSymlink) {
        path = await host2.realPath(path);
        const inside = host2.path.relative(realRoot, path);
        if (inside === ".." || inside.startsWith(`..${host2.path.sep}`) || host2.path.isAbsolute(inside)) {
          throw new Error(`${rel}: a link out of the skill directory`);
        }
      }
      const info = await host2.stat(path);
      if (info.isDirectory) {
        await walk(path, rel);
      } else if (info.isFile) {
        total += info.size;
        if (total > limit)
          throw new Error(`the skill directory holds more than ${limit} bytes`);
        files.set(rel, { bytes: await host2.readFile(path) });
      } else {
        throw new Error(`${rel}: not a regular file`);
      }
    }
  };
  await walk(realRoot, "");
  return { files, ignored };
}
const PACKAGE_VERSION = "0.7.239";
const TOOL_VERSION = PACKAGE_VERSION;
const SDK_VERSION = PACKAGE_VERSION;
const PROTOCOL_VERSION = "1";
const basename = (path) => getHost().path.basename(path);
const dirname = (path) => getHost().path.dirname(path);
const isAbsolute$1 = (path) => getHost().path.isAbsolute(path);
const join = (...parts) => getHost().path.join(...parts);
const relative = (from, to) => getHost().path.relative(from, to);
const resolve$1 = (...parts) => getHost().path.resolve(...parts);
const APP_DOCUMENT_LIFETIME_SECONDS = 5 * 365 * 24 * 60 * 60;
const SAFE_PIKG_FILE = /^[A-Za-z0-9._-]+\.pikg$/;
const APP_NAME = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const VERSION$1 = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const SHA256_ID = /^sha256:[0-9a-f]{64}$/;
const OBJECT_ID = /^(?:appdoc|pkg):[0-9a-f]{64}$/;
const SAFE_GENERATED_FILE = /^[A-Za-z0-9._-]+$/;
const CYOBJ_FILE = /^pkg:[0-9a-f]{64}\.cyobj$/;
const MODEL_PACKAGE_META_FILE = "model.package_meta.json";
const MODEL_CLOSURE_FILE = "model.closure.json";
const OBJECT_OUTPUT$g = { type: "object", additionalProperties: true };
const APP_KINDS = ["static-web", "script", "docker", "agent", "agent-skills", "aiws-controls", "ext-tools", "model"];
const PATH_KINDS = {
  "static-web": { key: "web", category: "web", selectorType: "static" },
  script: { key: "script", category: "dapp", selectorType: "single" },
  // Agent template: the Agent package (agent.toml, role.md, behaviors/, skills) every Agent made from it runs
  agent: { key: "agent", category: "agent", selectorType: "single" },
  "agent-skills": { key: "agent_skills", category: "agent_skills", selectorType: "single" },
  // AI Workspace controls: one bundle (aiws-manifest.json + controls/<dir>/), installed into the AI Workspace library
  "aiws-controls": { key: "aiws", category: "aiws", selectorType: "single" },
  // Extension tools: ext-manifest.json + payload/<platform>/, one sub package per platform, enabled for the Zone
  "ext-tools": { key: "ext_tools", category: "ext_tools", selectorType: "single" },
  // A weight model (buckyos local_models): no .pikg; the weights are a dir on a download server, given by reference
  model: { key: MODEL_SUB_PACKAGE, category: MODEL_APP_TYPE, selectorType: "single" }
};
const EXT_TOOLS_LAUNCHER_LIMIT = 1024 * 1024;
function packageEnvironmentQualifier(key, selector) {
  const effective = selector ?? derivedSelector(key);
  const os = effective?.os;
  const arch = effective?.arch;
  if (!os || !arch)
    return "all";
  const environmentOs = os === "macos" ? "apple" : os;
  const environmentArch = arch === "x86_64" ? "amd64" : arch;
  const qualifier = `nightly-${environmentOs}-${environmentArch}`;
  return (/* @__PURE__ */ new Set([
    "nightly-linux-amd64",
    "nightly-linux-aarch64",
    "nightly-windows-amd64",
    "nightly-windows-aarch64",
    "nightly-apple-amd64",
    "nightly-apple-aarch64"
  ])).has(qualifier) ? qualifier : "all";
}
function createPikgModule(dependencies = {}) {
  const docker = dependencies.docker ?? new LocalDockerClient();
  const now = dependencies.now ?? reproducibleBuildTimestamp;
  return {
    name: "pikg",
    summary: "Build and verify local PIKG release candidates",
    commands: [
      {
        verb: "doctor",
        summary: "Inspect the local SDK, Tool, host policy, metadata, and target profile",
        positionals: [
          { name: "meta_dir", description: "dapp_meta directory", required: false }
        ],
        options: [
          {
            name: "catalog",
            description: "ext-tools: a directory of other packages (<id>/ext-manifest.json) to check requires and same-named commands against",
            type: "string"
          }
        ],
        inputSchema: {
          type: "object",
          properties: {
            meta_dir: { type: "string", minLength: 1 },
            catalog: { type: "string", minLength: 1 }
          },
          additionalProperties: false
        },
        outputSchema: OBJECT_OUTPUT$g,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "read" },
        asyncMode: "sync",
        requiresSession: false,
        execution: "local",
        networkAccess: false,
        examples: [
          "buckyos pikg doctor",
          "buckyos pikg doctor ./dapp_meta",
          "buckyos pikg doctor ./dapp_meta --catalog ../publish/exttool"
        ],
        handler: async (ctx, input) => await doctorCommand(ctx, input)
      },
      {
        verb: "init",
        summary: "Create local PIKG development metadata",
        description: "Creates only dapp_meta/app.json and dapp_meta/pikg.json. --kind model starts a weight model App: --source is the download prefix the weights are served under, and pikg.json gets a `model` section (buckyos.model/1: catalog {driver, id}, variant, format, mode, files [{role, name}], mem_mb, defaults, license, upstream [{name, url, sha256, size}], origin) to fill in before build; doctor lists what is missing. An official model App is named <catalog id>-<variant> with `.` and `_` turned into `-` (did:bns:<name>.buckyos), owner and author did:bns:buckyos.",
        positionals: [
          { name: "project_dir", description: "Existing App project directory", required: false }
        ],
        options: [
          { name: "name", description: "App name", type: "string" },
          { name: "owner", description: "Owner DID", type: "string" },
          {
            name: "kind",
            description: "Initial App kind",
            type: "string",
            enum: APP_KINDS
          },
          {
            name: "source",
            description: "Build output path, local Docker image, or (model) the download prefix of the weights",
            type: "string"
          },
          { name: "version", description: "Initial App version", type: "string" },
          { name: "app-did", property: "app_did", description: "Explicit App DID", type: "string" },
          {
            name: "composite",
            description: "aiws-controls: start the package with a composite control (a panel of Blocks) instead of a declarative one",
            type: "boolean"
          }
        ],
        inputSchema: {
          type: "object",
          properties: {
            project_dir: { type: "string", minLength: 1 },
            name: { type: "string", minLength: 1 },
            owner: { type: "string", minLength: 1 },
            kind: { type: "string", enum: APP_KINDS },
            source: { type: "string", minLength: 1 },
            version: { type: "string", minLength: 1 },
            app_did: { type: "string", minLength: 1 },
            composite: { type: "boolean" }
          },
          additionalProperties: false
        },
        outputSchema: OBJECT_OUTPUT$g,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "write" },
        asyncMode: "sync",
        requiresSession: false,
        execution: "local",
        networkAccess: false,
        examples: [
          "buckyos pikg init .",
          "buckyos --non-interactive pikg init . --owner did:bns:root --kind static-web --source ./web/dist",
          "buckyos --non-interactive pikg init . --owner did:bns:root --kind agent-skills --source ./skills",
          "buckyos --non-interactive pikg init . --owner did:bns:alice --kind aiws-controls --source ./aiws",
          "buckyos --non-interactive pikg init . --owner did:bns:alice --kind aiws-controls --source ./aiws --composite",
          "buckyos --non-interactive pikg init . --name ext-media --owner did:bns:root --kind ext-tools --source ./ext-media",
          "buckyos --non-interactive pikg init . --name helper --owner did:bns:alice --kind agent --source ./agent",
          "buckyos --non-interactive pikg init . --name qwen3-5-4b-q4-k-m --owner did:bns:buckyos --kind model --source https://dl.example.org/ndn/models"
        ],
        handler: async (ctx, input) => await initCommand(ctx, input, docker)
      },
      {
        verb: "build",
        summary: "Build a managed dapp_dist snapshot",
        description: `A model App (categories ["model"]) has no .pikg: build takes its weights as --content-dir <dir> (the cydir is computed where the files are, PIKG dir form, root name \`model\`, without what the download service leaves out: hidden names, *.cyobj, dirobj.meta, object.template, __MACOSX, Thumbs.db, ehthumbs.db, desktop.ini, $RECYCLE.BIN, System Volume Information; a symlink to a folder or a special file is refused; the upstream files that are in it are checked against their sha256 values, the others are the sources of converted weights) or as --content cydir:<hex> --size <bytes>, and writes APPDOC.json, ${MODEL_PACKAGE_META_FILE} (the weight PackageMeta, its \`model\` section included), pkg:<id>.cyobj (that PackageMeta for the download server, served at <prefix>/<id>), <name>${MODEL_APP_FEED_SUFFIX} (the local-models config_feed item) and, with --content-dir, ${MODEL_CLOSURE_FILE} (the cydir closure). Set SOURCE_DATE_EPOCH for the same object ids on every run.`,
        positionals: [
          { name: "meta_dir", description: "dapp_meta directory", required: false }
        ],
        options: [
          {
            name: "content-dir",
            property: "content_dir",
            description: "model: the weight directory (the files `model.files` names; the whole directory for a directory format such as mlx)",
            type: "string"
          },
          { name: "content", description: "model: the cydir of weights already objectified, with --size", type: "string" },
          { name: "size", description: "model: total bytes of the weights given with --content", type: "integer" }
        ],
        inputSchema: {
          type: "object",
          properties: {
            meta_dir: { type: "string", minLength: 1 },
            content_dir: { type: "string", minLength: 1 },
            content: { type: "string", minLength: 1 },
            size: { type: "integer", minimum: 1 }
          },
          additionalProperties: false
        },
        outputSchema: OBJECT_OUTPUT$g,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "write" },
        asyncMode: "sync",
        requiresSession: false,
        execution: "local",
        networkAccess: false,
        examples: [
          "buckyos pikg build ./dapp_meta",
          "SOURCE_DATE_EPOCH=1800000000 buckyos pikg build ./dapp_meta --content-dir /srv/ndn/models/qwen3.5-4b-q4_k_m",
          `buckyos pikg build ./dapp_meta --content cydir:${"0".repeat(64)} --size 2740000000`
        ],
        handler: async (ctx, input) => await buildCommand$1(ctx, input, docker, now)
      },
      {
        verb: "pack",
        summary: "Pack and verify a complete PIKG",
        positionals: [
          { name: "dist_dir", description: "Managed dapp_dist directory", required: false }
        ],
        inputSchema: {
          type: "object",
          properties: { dist_dir: { type: "string", minLength: 1 } },
          additionalProperties: false
        },
        outputSchema: OBJECT_OUTPUT$g,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "write" },
        asyncMode: "sync",
        requiresSession: false,
        execution: "local",
        networkAccess: false,
        examples: ["buckyos pikg pack ./dapp_dist"],
        handler: async (ctx, input) => await packCommand(ctx, input)
      },
      {
        verb: "info",
        summary: "Strictly verify and inspect a local PIKG",
        positionals: [{ name: "pikg_path", description: "Local .pikg file" }],
        inputSchema: {
          type: "object",
          properties: { pikg_path: { type: "string", minLength: 1 } },
          required: ["pikg_path"],
          additionalProperties: false
        },
        outputSchema: OBJECT_OUTPUT$g,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "read" },
        asyncMode: "sync",
        requiresSession: false,
        execution: "local",
        networkAccess: false,
        examples: ["buckyos pikg info ./dapp_dist/demo-0.1.0.pikg"],
        handler: async (ctx, input) => await inspectPikg(resolveFromCwd$1(ctx, expectInputString(input, "pikg_path")))
      },
      {
        verb: "sign",
        summary: "Sign the App Document of a local PIKG (APPDOC.jwt)",
        description: "Checks the package, signs its App Document with the private key of the selected identity (or --key with --did) and writes APPDOC.jwt next to APPDOC.json. The AppDoc Object ID stays; the pikg digest changes. Inside an Agent (--as-agent, or when no identity is found and the environment carries a session) the Zone signs it with the calling Agent's own key: the package is then self-signed for this Zone, and an Agent installs it without its owner's password unless it carries code that runs on a node from a stranger.",
        positionals: [{ name: "pikg_path", description: "Local .pikg file" }],
        options: [
          { name: "out", description: "Write the signed package here instead of replacing the input", type: "string" },
          { name: "key", description: "Ed25519 private key (PKCS#8 PEM) to sign with instead of an identity", type: "string" },
          { name: "did", description: "Signer DID for --key", type: "string" },
          {
            name: "as-agent",
            description: "Sign as the calling Agent: the Zone signs with the Agent's key (a read-write Agent's session; the key never leaves the Zone)",
            type: "boolean"
          }
        ],
        inputSchema: {
          type: "object",
          properties: {
            pikg_path: { type: "string", minLength: 1 },
            out: { type: "string", minLength: 1 },
            key: { type: "string", minLength: 1 },
            did: { type: "string", minLength: 1 },
            as_agent: { type: "boolean" }
          },
          required: ["pikg_path"],
          additionalProperties: false
        },
        outputSchema: OBJECT_OUTPUT$g,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "write" },
        asyncMode: "sync",
        requiresSession: false,
        execution: "local",
        networkAccess: true,
        examples: [
          "buckyos pikg sign ./dapp_dist/demo-0.1.0.pikg",
          "buckyos --identity did:bns:alice pikg sign ./demo-0.1.0.pikg --out ./demo-0.1.0.signed.pikg",
          "buckyos pikg sign ./demo-0.1.0.pikg --key ./publisher.pem --did did:bns:alice",
          "buckyos pikg sign ./dapp_dist/garden-0.1.0.pikg --as-agent"
        ],
        handler: async (ctx, input) => await signCommand(ctx, input)
      },
      {
        verb: "clean",
        summary: "Safely delete a managed dapp_dist",
        positionals: [
          { name: "meta_dir", description: "dapp_meta directory", required: false }
        ],
        inputSchema: {
          type: "object",
          properties: { meta_dir: { type: "string", minLength: 1 } },
          additionalProperties: false
        },
        outputSchema: OBJECT_OUTPUT$g,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "destructive" },
        asyncMode: "sync",
        requiresSession: false,
        execution: "local",
        networkAccess: false,
        examples: ["buckyos --non-interactive --yes pikg clean ./dapp_meta"],
        handler: async (ctx, input) => await cleanCommand(ctx, input)
      }
    ]
  };
}
function reproducibleBuildTimestamp() {
  const configured = getHost().env("SOURCE_DATE_EPOCH");
  if (configured === void 0)
    return Math.floor(Date.now() / 1e3);
  if (!/^\d+$/.test(configured)) {
    throw new UsageError(
      "INVALID_SOURCE_DATE_EPOCH",
      "SOURCE_DATE_EPOCH must be a non-negative integer number of seconds"
    );
  }
  const seconds = Number(configured);
  if (!Number.isSafeInteger(seconds)) {
    throw new UsageError(
      "INVALID_SOURCE_DATE_EPOCH",
      "SOURCE_DATE_EPOCH is outside the supported integer range"
    );
  }
  return seconds;
}
async function doctorCommand(ctx, input) {
  const metaInput = optionalInputString(input, "meta_dir") ?? "./dapp_meta";
  const metaDir = resolveFromCwd$1(ctx, metaInput);
  const checks = [];
  let appMeta;
  let pikgMeta;
  for (const [name, path] of [
    ["app_metadata", join(metaDir, "app.json")],
    ["pikg_metadata", join(metaDir, "pikg.json")]
  ]) {
    try {
      const value = await readJson(path, name);
      if (name === "app_metadata")
        appMeta = value;
      else
        pikgMeta = value;
      checks.push({ name, status: "ok", path });
    } catch (error) {
      checks.push({
        name,
        status: isHostError(error, "NotFound") ? "missing" : "error",
        path,
        detail: error instanceof Error ? error.message : String(error)
      });
    }
  }
  if (appMeta && pikgMeta) {
    try {
      const app = parseAppMeta(appMeta);
      const pikg2 = parsePikgMeta(pikgMeta, app);
      const instances = app.service_config_tips.rdb_instances;
      if (instances && Object.keys(instances).length) {
        checks.push({
          name: "rdb_backend",
          status: "skipped",
          backends: [...new Set(Object.values(instances).map((instance) => instance.backend))],
          detail: "Offline validation checks the declaration only. Check backend support on the target node."
        });
      }
      const missingSources = [];
      for (const subpackage of Object.values(pikg2.sub_pkgs)) {
        if (subpackage.source.type !== "path")
          continue;
        const source = resolve$1(metaDir, subpackage.source.path);
        try {
          await getHost().lstat(source);
        } catch (error) {
          if (isHostError(error, "NotFound"))
            missingSources.push(source);
          else
            throw error;
        }
      }
      checks.push({
        name: "build_outputs",
        status: missingSources.length === 0 ? "ok" : "missing",
        missing: missingSources
      });
      const skills = pikg2.sub_pkgs[PATH_KINDS["agent-skills"].key];
      if (skills?.source.type === "path" && !missingSources.includes(resolve$1(metaDir, skills.source.path))) {
        checks.push(await skillLintCheck(app.name, resolve$1(metaDir, skills.source.path)));
      }
      const agent = pikg2.sub_pkgs[PATH_KINDS.agent.key];
      if (agent?.source.type === "path" && !missingSources.includes(resolve$1(metaDir, agent.source.path))) {
        checks.push(await agentPackageCheck(ctx, resolve$1(metaDir, agent.source.path)));
      }
      if (app.categories[0] === MODEL_APP_TYPE)
        checks.push(modelMetadataCheck(app, pikg2));
      if (app.categories[0] === PATH_KINDS["ext-tools"].category) {
        const catalog2 = optionalInputString(input, "catalog");
        checks.push(
          ...await extToolsChecks(
            app,
            pikg2,
            metaDir,
            catalog2 ? resolveFromCwd$1(ctx, catalog2) : void 0
          )
        );
      }
    } catch (error) {
      checks.push({
        name: "metadata_schema",
        status: "error",
        detail: error instanceof Error ? error.message : String(error)
      });
    }
  }
  const globalConfig = await ctx.configStore.readConfig();
  const profileName = ctx.config.profileName ?? globalConfig.default_profile;
  const profile = profileName ? await ctx.configStore.readProfile(profileName) : void 0;
  const host2 = getHost();
  return {
    healthy: checks.every((check) => check.status === "ok" || check.status === "skipped"),
    tool_version: TOOL_VERSION,
    sdk_version: SDK_VERSION,
    protocol_version: PROTOCOL_VERSION,
    ...policyView(host2),
    distribution_manifest: distributionManifestView(await readDistributionManifest(host2)),
    target: {
      profile: profileName ?? null,
      zone: ctx.config.zone ?? profile?.zone ?? null,
      endpoint: ctx.config.endpoint ?? profile?.endpoint ?? null,
      compatibility: "not-checked"
    },
    identity_candidates: await identityCandidateView(ctx.config),
    checks
  };
}
async function initCommand(ctx, input, docker) {
  const projectInput = optionalInputString(input, "project_dir") ?? ".";
  const projectDir = await realDirectory(resolveFromCwd$1(ctx, projectInput), "project directory");
  let name = optionalInputString(input, "name") ?? normalizeAppName(basename(projectDir));
  const canPrompt = !ctx.config.nonInteractive && !ctx.interactive && ctx.io.inputIsTerminal;
  if (!name)
    name = await requiredPrompt(ctx, canPrompt, "App name: ", "name");
  let owner = optionalInputString(input, "owner");
  if (!owner)
    owner = await requiredPrompt(ctx, canPrompt, "Owner DID: ", "owner");
  let kind = optionalInputString(input, "kind");
  if (!kind) {
    kind = await requiredPrompt(
      ctx,
      canPrompt,
      `App kind (${APP_KINDS.join("/")}): `,
      "kind"
    );
  }
  if (!APP_KINDS.includes(kind)) {
    throw new UsageError("INVALID_APP_KIND", `invalid App kind: ${kind}`);
  }
  let source = optionalInputString(input, "source");
  if (!source)
    source = await requiredPrompt(ctx, canPrompt, "Source: ", "source");
  const version = optionalInputString(input, "version") ?? "0.1.0";
  validateAppName(name);
  validateVersion(version);
  const derivedDid = deriveAppDid(name, owner);
  const appDid = optionalInputString(input, "app_did") ?? derivedDid;
  deriveAppNamespace(appDid);
  let subpackageKey;
  let sourceValue;
  let selector;
  let sourceSummary2;
  if (kind === "ext-tools") {
    const platform = hostExtToolsPlatform();
    const absoluteSource = resolve$1(projectDir, source);
    subpackageKey = platform.key;
    selector = platform.selector;
    sourceValue = {
      type: "path",
      path: toPortablePath(
        relative(join(projectDir, "dapp_meta"), join(absoluteSource, "payload", platform.name))
      )
    };
    sourceSummary2 = {
      type: "path",
      path: displaySource(projectDir, absoluteSource),
      platform: platform.name
    };
    try {
      await getHost().lstat(join(absoluteSource, EXT_TOOLS_MANIFEST_FILE));
    } catch (error) {
      if (!isHostError(error, "NotFound"))
        throw error;
      await writeExtToolsSkeleton(absoluteSource, name, version, platform.name);
      sourceSummary2.skeleton = true;
    }
  } else if (kind === "model") {
    subpackageKey = MODEL_SUB_PACKAGE;
    selector = {};
    sourceValue = { type: "ndn", base_url: downloadPrefix(source, "--source") };
    sourceSummary2 = { ...sourceValue };
  } else if (kind === "docker") {
    const image = await docker.inspect(source);
    const arch = normalizeArch$1(image.architecture);
    subpackageKey = arch === "x86_64" ? "amd64_docker_image" : arch === "aarch64" ? "aarch64_docker_image" : (() => {
      throw new UsageError("UNSUPPORTED_ARCHITECTURE", `unsupported Docker architecture: ${arch}`);
    })();
    selector = { os: "linux", arch };
    sourceValue = { type: "docker-image", image: source };
    sourceSummary2 = { type: "docker-image", image: image.canonicalName, image_id: image.id };
  } else {
    subpackageKey = PATH_KINDS[kind].key;
    const absoluteSource = resolve$1(projectDir, source);
    const persistedSource = isAbsolute$1(source) ? resolve$1(source) : toPortablePath(relative(join(projectDir, "dapp_meta"), absoluteSource));
    sourceValue = { type: "path", path: persistedSource };
    sourceSummary2 = { type: "path", path: displaySource(projectDir, absoluteSource) };
    try {
      await getHost().lstat(absoluteSource);
    } catch (error) {
      if (!isHostError(error, "NotFound"))
        throw error;
      if (kind === "aiws-controls") {
        await writeAiwsSkeleton(absoluteSource, owner, name, input.composite === true);
        sourceSummary2.skeleton = true;
      } else if (kind === "agent-skills") {
        await writeSkillsSkeleton(absoluteSource, name);
        sourceSummary2.skeleton = true;
      } else if (kind === "agent") {
        await writeAgentSkeleton(absoluteSource, name);
        sourceSummary2.skeleton = true;
      } else {
        await ctx.io.stderr(`warning: source does not exist yet: ${sourceSummary2.path}
`);
      }
    }
  }
  const appMeta = {
    schema_version: 1,
    did: appDid,
    name,
    version,
    owner,
    author: owner,
    show_name: name,
    categories: [PATH_KINDS[kind]?.category ?? "dapp"],
    permissions: [],
    selector_type: PATH_KINDS[kind]?.selectorType ?? "single",
    service_config_tips: kind === "agent" ? AGENT_SERVICE_CONFIG : {}
  };
  const model = kind === "model";
  const pikgMeta = {
    schema_version: 1,
    output_dir: "../dapp_dist",
    ...model ? {} : { pikg_file: `${name}-${version}.pikg` },
    sub_pkgs: {
      [subpackageKey]: {
        ...selector ? { selector } : {},
        required: true,
        ...model ? { format: "dir" } : {},
        source: sourceValue,
        ...model ? { model: MODEL_SECTION_SKELETON } : {}
      }
    }
  };
  parsePikgMeta(pikgMeta, parseAppMeta({ ...appMeta }));
  const metaDir = join(projectDir, "dapp_meta");
  await initializeMetaDirectory(projectDir, metaDir, appMeta, pikgMeta);
  return {
    project_dir: projectDir,
    meta_dir: metaDir,
    generated_files: [join(metaDir, "app.json"), join(metaDir, "pikg.json")],
    app: {
      did: appDid,
      name,
      version,
      owner,
      author: owner,
      show_name: name,
      categories: appMeta.categories,
      permissions: [],
      selector_type: appMeta.selector_type,
      service_config_tips: appMeta.service_config_tips
    },
    subpackage: {
      key: subpackageKey,
      kind,
      source: sourceSummary2,
      required: true,
      ...selector ? { selector } : {}
    },
    output_dir: join(projectDir, "dapp_dist"),
    ...model ? {} : { pikg_file: pikgMeta.pikg_file },
    // a model App's `model` section is filled in first; doctor names what is missing
    next_command: model ? `buckyos pikg doctor ${metaDir}` : `buckyos pikg build ${metaDir}`
  };
}
const MODEL_SECTION_SKELETON = {
  schema: MODEL_PACKAGE_SCHEMA,
  catalog: { driver: "", id: "" },
  variant: "",
  format: "gguf",
  mode: "chat",
  files: [{ role: "model", name: "" }],
  defaults: { ctx_size: 16384, parallel: 1 },
  license: { name: "", url: "" },
  upstream: [],
  origin: ""
};
function modelMetadataCheck(app, pikg2) {
  const model = pikg2.sub_pkgs[MODEL_SUB_PACKAGE]?.model;
  const errors = modelPackageInfoErrors(model);
  const catalog2 = model?.catalog ?? {};
  const official = typeof catalog2.id === "string" && typeof model?.variant === "string" && catalog2.id && model.variant ? modelAppName(catalog2.id, model.variant) : void 0;
  return {
    name: "model_metadata",
    status: errors.length === 0 ? "ok" : "error",
    ...errors.length > 0 ? { errors } : {},
    ...official && official !== app.name ? { official_name: official } : {}
  };
}
function downloadPrefix(value, label) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new UsageError("INVALID_SOURCE", `${label} must be the http(s) download prefix of the weights`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:" || url.search || url.hash) {
    throw new UsageError("INVALID_SOURCE", `${label} must be the http(s) download prefix of the weights, without query or fragment`);
  }
  return value.replace(/\/+$/, "");
}
const MAX_SKILL_SOURCE_BYTES = 64 * 1024 * 1024;
const MAX_AGENT_PAYLOAD_BYTES = 1024 * 1024 * 1024;
const AGENT_SKILL_DIRS = ["cmd_skills", "plan_skills", "goal_skills"];
const AGENT_SERVICE_CONFIG = {
  service_endpoints: {
    www: {
      protocol: "http",
      inner_port: 4060,
      required: true,
      expose: { route: { type: "web" }, scope: "", allow_guest: false }
    }
  }
};
async function writeAgentSkeleton(dir, name) {
  const host2 = getHost();
  await host2.mkdir(join(dir, "behaviors"), { recursive: true });
  await host2.mkdir(join(dir, "cmd_skills"), { recursive: true });
  await host2.writeTextFile(
    join(dir, "agent.toml"),
    [
      `# Agent template ${name}, loaded by the OpenDAN Agent Loader. Every section and its defaults: buckyos`,
      "# doc/sdk/OpenDAN_Agent_Dev_Guide.md and the built-in template src/apps/jarvis_agent/agent/agent.toml.",
      "",
      "[runtime]",
      'language = "en"',
      "",
      "[llm_context]",
      'model = "llm.chat"',
      "max_tokens = 8192",
      "",
      "[llm_context.provider]",
      'type = "buckyos"',
      "",
      "[llm_context.tools]",
      "enabled = true",
      "",
      "[loader]",
      "agent_state_service = true",
      "webui = true",
      "",
      "[[loader.ui]]",
      'on = "msg.chat"',
      'session_class = "ui"',
      'sid_strategy = "per_peer"',
      "",
      "[session.ui]",
      'default_behavior = "chat"',
      "default_cmd_skills = []",
      ""
    ].join("\n")
  );
  await host2.writeTextFile(join(dir, "role.md"), `You are ${name}, a personal Agent running on BuckyOS. Say here what you are for and how you work.
`);
  await host2.writeTextFile(
    join(dir, "behaviors", "chat.toml"),
    [
      "[meta]",
      'name = "chat"',
      'objective = "Talk with the owner: answer directly, and use the shell for what needs a command."',
      "",
      "[prompt]",
      'mode = "function_call"',
      'system = """',
      "Answer in the user's language. When a question needs a command, run it and report what it showed.",
      '"""',
      "",
      "[capabilities]",
      'tool_whitelist = ["group:bash_core"]',
      "",
      "[budget]",
      "max_tool_iterations = 16",
      "max_consecutive_errors = 4",
      "",
      "[model]",
      'preferred = "llm.chat"',
      ""
    ].join("\n")
  );
}
async function agentPackageCheck(ctx, source) {
  const check = { name: "agent_package", path: source };
  const host2 = getHost();
  const loader = host2.policy.subprocesses.find((command2) => /[\\/]opendan(?:\.exe)?$/.test(command2));
  if (!loader)
    return { ...check, status: "skipped", detail: "no Agent Loader is allowed to run here" };
  let directory = source;
  let temporary;
  try {
    if (!(await host2.stat(source)).isDirectory) {
      await host2.mkdir(ctx.configStore.root, { recursive: true });
      temporary = await host2.makeTempDir({ dir: ctx.configStore.root, prefix: ".pikg-agent-" });
      for (const entry of await readTarGz(await host2.readFile(source), MAX_AGENT_PAYLOAD_BYTES)) {
        await host2.mkdir(dirname(join(temporary, entry.path)), { recursive: true });
        await host2.writeFile(join(temporary, entry.path), entry.bytes, entry.executable ? { mode: 493 } : {});
      }
      directory = temporary;
    }
    let result;
    try {
      result = await host2.run(loader, ["check-package", directory]);
    } catch (error) {
      if (isHostError(error, "NotFound")) {
        return { ...check, status: "skipped", detail: `${loader} is not installed: the Agent Loader checks did not run` };
      }
      throw error;
    }
    let report;
    try {
      report = JSON.parse(new TextDecoder().decode(result.stdout));
    } catch {
      report = void 0;
    }
    const problems = Array.isArray(report?.problems) ? report.problems.map(
      (problem) => `${String(problem.file ?? "")}: ${String(problem.message ?? "")}`
    ) : [];
    if (result.code === 0 && report?.ok === true)
      return { ...check, status: "ok", loader };
    if (result.code === 1 && report)
      return { ...check, status: "error", loader, errors: problems };
    return {
      ...check,
      status: "error",
      loader,
      detail: `check-package exited ${result.code}: ${new TextDecoder().decode(result.stderr).trim().slice(0, 500)}`
    };
  } finally {
    if (temporary)
      await removeTreeIfExists(temporary);
  }
}
async function lintPackagedSkills(appName, distDir, validated) {
  for (const sub of validated.subpackages) {
    if (sub.key !== PATH_KINDS["agent-skills"].key && sub.key !== PATH_KINDS.agent.key || sub.format !== "tar.gz")
      continue;
    const agent = sub.key === PATH_KINDS.agent.key;
    const skillPath = (path) => {
      const parts = path.split("/");
      if (!(agent ? AGENT_SKILL_DIRS : SKILL_DIRS).includes(parts[0]))
        return false;
      return !(parts.length >= 3 && parts[2] === "revisions" && parts[0] !== "tools");
    };
    const listing = await listTarGzStream(
      fileReadableStream(join(distDir, sub.payload_path)),
      agent ? MAX_AGENT_PAYLOAD_BYTES : MAX_SKILL_SOURCE_BYTES,
      skillPath
    );
    const files = /* @__PURE__ */ new Map();
    for (const [path, bytes] of listing.captured)
      files.set(path, { bytes });
    if (agent && files.size === 0)
      continue;
    const errors = lintSkillPackage(appName, files).findings.filter((finding) => finding.level === "error");
    if (errors.length > 0) {
      throw new ToolError(
        "SKILL_LINT_FAILED",
        `${sub.key}: ${errors.map((finding) => finding.note).join("; ")}`,
        EXIT_OPERATION,
        false,
        { sub_package: sub.key, errors }
      );
    }
  }
}
async function skillLintCheck(packageName, source) {
  const check = { name: "skill_lint", path: source };
  let files;
  let ignored = [];
  try {
    if ((await getHost().stat(source)).isDirectory) {
      ;
      ({ files, ignored } = await readSkillDirectory(source, MAX_SKILL_SOURCE_BYTES));
    } else {
      files = /* @__PURE__ */ new Map();
      for (const entry of await readTarGz(await getHost().readFile(source), MAX_SKILL_SOURCE_BYTES)) {
        if (SKILL_DIRS.includes(entry.path.split("/")[0])) {
          files.set(entry.path, { bytes: entry.bytes });
        } else
          ignored.push(entry.path);
      }
    }
  } catch (error) {
    return {
      ...check,
      status: "error",
      detail: error instanceof Error ? error.message : String(error)
    };
  }
  const { skills, findings } = lintSkillPackage(packageName, files);
  const errors = findings.filter((finding) => finding.level === "error");
  return {
    ...check,
    status: errors.length ? "error" : "ok",
    ...errors.length ? { detail: errors.map((finding) => finding.note).join("; "), errors } : {},
    ...errors.length ? {} : { digest: skillContentDigest(files) },
    skills: skills.map(({ kind, name, scope, size, commands }) => ({
      kind,
      name,
      scope,
      size,
      commands
    })),
    warnings: findings.filter((finding) => finding.level !== "error"),
    ...ignored.length ? { ignored_files: ignored } : {}
  };
}
async function writeSkillsSkeleton(dir, name) {
  const skill = name.replaceAll("-", "_");
  const manual = join(dir, "cmd_skills", skill);
  await getHost().mkdir(manual, { recursive: true });
  await getHost().writeTextFile(
    join(manual, "SKILL.md"),
    [
      "---",
      `name: ${skill}`,
      "description: One line: what this manual is for, so whoever picks manuals can choose it",
      "requires: What it needs beyond the commands below, in words",
      "scope: work",
      "---",
      `# ${skill}`,
      "",
      "What to do, step by step. Commands this manual runs that are not part of every runtime go into a front matter line",
      "`commands: name, name`; long material goes into `references/` next to this file and is read on demand.",
      "",
      "A package holds `cmd_skills/<name>/SKILL.md` (work and ui skills), `plan_skills/<name>/SKILL.md` and",
      "`goal_skills/<name>/SKILL.md`, each with an optional `references/`. A skill is text only: it brings no command and no",
      "install script. Commands come from the standard layer or from extension packages (`buckyos ext-tools`).",
      ""
    ].join("\n")
  );
}
async function writeAiwsSkeleton(dir, ownerDid, name, composite) {
  const kind = composite ? "composite" : "declarative";
  const files = controlSkeleton({ authorDid: ownerDid, name, title: name, kind });
  const encoder = new TextEncoder();
  const host2 = getHost();
  await host2.mkdir(join(dir, "controls", name), { recursive: true });
  for (const [file, text2] of Object.entries(files)) {
    await host2.writeTextFile(join(dir, "controls", name, file), text2);
  }
  const digest = await aiwsContentDigest(
    Object.entries(files).map(
      ([file, text2]) => [file, encoder.encode(text2)]
    )
  );
  const manifest = {
    manifest_version: AIWS_MANIFEST_VERSION,
    purpose: "aiws",
    host_api: composite ? {} : { declarative: 1 },
    controls: [{
      ident: `${ownerDid}#${name}`,
      name,
      kind,
      version: 1,
      digest,
      dir: `controls/${name}/`,
      title: name
    }],
    workspace_templates: []
  };
  await host2.writeTextFile(join(dir, AIWS_MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}
`);
}
function hostExtToolsPlatform() {
  const host2 = getHost();
  const os = host2.platform === "darwin" ? "macos" : host2.platform === "win32" ? "windows" : host2.platform;
  const arch = normalizeArch$1(host2.arch);
  const platform = EXT_TOOLS_PLATFORMS.find(
    (known) => known.selector.os === os && known.selector.arch === arch
  );
  if (!platform) {
    throw new UsageError(
      "UNSUPPORTED_PLATFORM",
      `extension packages have no payload for ${os}/${arch}`
    );
  }
  return platform;
}
async function writeExtToolsSkeleton(dir, id, version, platform) {
  const host2 = getHost();
  const manifest = {
    schema: EXT_TOOLS_MANIFEST_SCHEMA,
    id,
    version,
    requires: [],
    conflicts: [],
    provides: [{ command: id, version_probe: `${id} --version`, smoke: `smoke/${id}.sh` }],
    platforms: [platform],
    license: "",
    desc: ""
  };
  const text2 = `${JSON.stringify(manifest, null, 2)}
`;
  const payload = join(dir, "payload", platform);
  for (const sub of ["bin", "smoke", join("store", id)]) {
    await host2.mkdir(join(payload, sub), { recursive: true });
  }
  await host2.writeTextFile(join(dir, EXT_TOOLS_MANIFEST_FILE), text2);
  await host2.writeTextFile(join(payload, EXT_TOOLS_MANIFEST_FILE), text2);
  const windows = platform.startsWith("windows-");
  await host2.writeTextFile(
    join(payload, "bin", windows ? `${id}.cmd` : id),
    windows ? `@echo off\r
echo ${id} ${version}\r
` : `#!/bin/sh
echo "${id} ${version}"
`,
    { mode: 493 }
  );
  await host2.writeTextFile(
    join(payload, "smoke", windows ? `${id}.ps1` : `${id}.sh`),
    windows ? `$ErrorActionPreference = 'Continue'
& ${id} --version | Out-Null
if ($LASTEXITCODE -ne 0) { exit 1 }
` : `#!/bin/sh
set -eu
${id} --version >/dev/null
`,
    { mode: 493 }
  );
}
async function readExtToolsManifestFile(path) {
  let text2;
  try {
    text2 = await getHost().readTextFile(path);
  } catch (error) {
    if (isHostError(error, "NotFound"))
      return { text: "", errors: ["not found"] };
    throw error;
  }
  let value;
  try {
    value = JSON.parse(text2);
  } catch {
    return { text: text2, errors: ["not valid JSON"] };
  }
  const errors = extToolsManifestErrors(value);
  if (errors.length > 0)
    return { text: text2, errors };
  const manifest = value;
  manifest.requires ??= [];
  manifest.conflicts ??= [];
  manifest.provides ??= [];
  return { text: text2, manifest, errors };
}
async function readExtToolsPayloadTree(root) {
  const host2 = getHost();
  const tree = {
    files: /* @__PURE__ */ new Map(),
    directories: /* @__PURE__ */ new Set(),
    launchers: /* @__PURE__ */ new Map()
  };
  const errors = [];
  const realRoot = await host2.realPath(root);
  const walk = async (directory, prefix) => {
    const children = await host2.readDir(directory);
    for (const child of children) {
      const archivePath = prefix ? `${prefix}/${child.name}` : child.name;
      const path = join(directory, child.name);
      const link = await host2.lstat(path);
      let physical = path;
      if (link.isSymlink) {
        try {
          physical = await host2.realPath(path);
        } catch (error) {
          errors.push(
            `${archivePath}: ${isHostError(error, "NotFound") ? "a dangling symlink" : "a symlink out of the payload"}`
          );
          continue;
        }
        const inside = relative(realRoot, physical);
        if (inside === ".." || inside.startsWith(`..${host2.path.sep}`) || isAbsolute$1(inside)) {
          errors.push(`${archivePath}: a symlink out of the payload`);
          continue;
        }
      }
      const info = link.isSymlink ? await host2.stat(physical) : link;
      if (info.isDirectory) {
        tree.directories.add(archivePath);
        await walk(physical, archivePath);
      } else if (info.isFile) {
        tree.files.set(archivePath, { executable: ((info.mode ?? 0) & 73) !== 0 });
        if (archivePath.startsWith("bin/") && info.size <= EXT_TOOLS_LAUNCHER_LIMIT) {
          tree.launchers.set(archivePath, await host2.readFile(physical));
        }
      } else {
        errors.push(`${archivePath}: not a regular file`);
      }
    }
  };
  await walk(realRoot, "");
  return { tree, errors };
}
async function extToolsChecks(app, pikg2, metaDir, catalogDir) {
  const checks = [];
  const platforms = /* @__PURE__ */ new Map();
  const stray = [];
  for (const [key, subpackage] of Object.entries(pikg2.sub_pkgs)) {
    const platform = extToolsPlatformOfKey(key);
    if (!platform || subpackage.source.type !== "path") {
      stray.push(key);
      continue;
    }
    platforms.set(platform.name, resolve$1(metaDir, subpackage.source.path));
  }
  const sources = [...platforms.values()];
  const source = sources.length > 0 ? dirname(dirname(sources[0])) : dirname(metaDir);
  const master = await readExtToolsManifestFile(join(source, EXT_TOOLS_MANIFEST_FILE));
  const manifestErrors = [...master.errors];
  if (stray.length > 0) {
    manifestErrors.push(
      `sub packages must be ext_tools_<os>_<arch> from a directory: ${stray.join(", ")}`
    );
  }
  const manifest = master.manifest;
  if (manifest) {
    if (manifest.id !== app.name) {
      manifestErrors.push(`id ${manifest.id} is not the App name ${app.name}`);
    }
    if (manifest.version !== app.version) {
      manifestErrors.push(`version ${manifest.version} is not the App version ${app.version}`);
    }
    const without = manifest.platforms.filter((name) => !platforms.has(name));
    if (without.length > 0) {
      manifestErrors.push(`platforms without a sub package: ${without.join(", ")}`);
    }
    const unlisted = [...platforms.keys()].filter((name) => !manifest.platforms.includes(name));
    if (unlisted.length > 0) {
      manifestErrors.push(`sub packages of platforms it does not list: ${unlisted.join(", ")}`);
    }
  }
  checks.push({
    name: "ext_tools_manifest",
    status: manifestErrors.length === 0 ? "ok" : "error",
    path: join(source, EXT_TOOLS_MANIFEST_FILE),
    ...manifestErrors.length > 0 ? { errors: manifestErrors } : {}
  });
  if (!manifest)
    return checks;
  for (const [platform, dir] of platforms) {
    const errors = [];
    try {
      const { tree, errors: walkErrors } = await readExtToolsPayloadTree(dir);
      errors.push(...walkErrors);
      const copy = await readExtToolsManifestFile(join(dir, EXT_TOOLS_MANIFEST_FILE));
      if (copy.errors.length > 0) {
        errors.push(`${EXT_TOOLS_MANIFEST_FILE}: ${copy.errors.join("; ")}`);
      } else if (copy.text !== master.text) {
        errors.push(`${EXT_TOOLS_MANIFEST_FILE}: differs from the package's manifest`);
      }
      errors.push(...extToolsPayloadErrors(manifest, platform, tree, [source, metaDir]));
    } catch (error) {
      if (!isHostError(error, "NotFound"))
        throw error;
      errors.push(`${dir}: not found`);
    }
    checks.push({
      name: "ext_tools_payload",
      platform,
      status: errors.length === 0 ? "ok" : "error",
      path: dir,
      ...errors.length > 0 ? { errors } : {}
    });
  }
  if (!catalogDir) {
    checks.push({
      name: "ext_tools_catalog",
      status: "skipped",
      detail: "no --catalog: requires and commands other packages also provide are not checked"
    });
    return checks;
  }
  const others = /* @__PURE__ */ new Map();
  const catalogErrors = [];
  for (const entry of await getHost().readDir(catalogDir)) {
    if (entry.isFile)
      continue;
    const candidate = await readExtToolsManifestFile(
      join(catalogDir, entry.name, EXT_TOOLS_MANIFEST_FILE)
    );
    if (candidate.errors.includes("not found"))
      continue;
    if (!candidate.manifest)
      catalogErrors.push(`${entry.name}: ${candidate.errors.join("; ")}`);
    else if (candidate.manifest.id !== manifest.id) {
      others.set(candidate.manifest.id, candidate.manifest);
    }
  }
  for (const required of manifest.requires) {
    if (!others.has(required.id))
      catalogErrors.push(`requires ${required.id}: not in the catalog`);
  }
  const commands = new Set(manifest.provides.map((provided) => provided.command));
  for (const other of others.values()) {
    if (manifest.conflicts.includes(other.id) || other.conflicts.includes(manifest.id))
      continue;
    const shared = other.provides.map((provided) => provided.command).filter(
      (command2) => commands.has(command2)
    );
    if (shared.length > 0) {
      catalogErrors.push(
        `${other.id} also provides ${shared.join(", ")}: one of the two must list the other in conflicts`
      );
    }
  }
  checks.push({
    name: "ext_tools_catalog",
    status: catalogErrors.length === 0 ? "ok" : "error",
    path: catalogDir,
    packages: [...others.keys()],
    ...catalogErrors.length > 0 ? { errors: catalogErrors } : {}
  });
  return checks;
}
async function buildCommand$1(ctx, input, docker, now) {
  const metaInput = optionalInputString(input, "meta_dir") ?? "./dapp_meta";
  const metaDir = await realDirectory(resolveFromCwd$1(ctx, metaInput), "dapp_meta");
  const appMeta = parseAppMeta(await readJson(join(metaDir, "app.json"), "app.json"));
  const pikgMeta = parsePikgMeta(await readJson(join(metaDir, "pikg.json"), "pikg.json"), appMeta);
  if (appMeta.categories[0] === MODEL_APP_TYPE)
    return await buildModelCommand(ctx, input, metaDir, appMeta, pikgMeta, now);
  const modelOption = ["content_dir", "content", "size"].find((key) => input[key] !== void 0);
  if (modelOption) {
    throw new UsageError("ARGUMENT_CONFLICT", `--${modelOption.replace("_", "-")} is for a model App only`);
  }
  const configuredDist = resolve$1(metaDir, pikgMeta.output_dir);
  await rejectLeafSymlink(configuredDist, "UNSAFE_OUTPUT_DIR");
  const distDir = await canonicalTarget(configuredDist);
  const projectDir = dirname(metaDir);
  const sourcePaths = [];
  for (const subpackage of Object.values(pikgMeta.sub_pkgs)) {
    if (subpackage.source.type === "path") {
      sourcePaths.push(await getHost().realPath(resolve$1(metaDir, subpackage.source.path)));
    }
  }
  assertBuildPaths(metaDir, distDir, sourcePaths);
  await validateReplaceableDist(distDir, metaRootId(metaDir));
  await getHost().mkdir(dirname(distDir), { recursive: true });
  const temporary = await getHost().makeTempDir({
    dir: dirname(distDir),
    prefix: ".buckyos-pikg-build-"
  });
  try {
    const prepared = [];
    for (const [key, subpackage] of Object.entries(pikgMeta.sub_pkgs).sort(
      ([a], [b]) => a.localeCompare(b)
    )) {
      const payloadPath = join(temporary, `${key}.tar.gz`);
      let dockerInfo;
      if (subpackage.format === "dir" && subpackage.source.type === "path") {
        const sourcePath = await getHost().realPath(resolve$1(metaDir, subpackage.source.path));
        if (!(await getHost().stat(sourcePath)).isDirectory) {
          throw new UsageError("INVALID_SOURCE", `${key} source of a dir sub package must be a directory`);
        }
        const files = [`${key}${DIR_SNAPSHOT_SUFFIX}`, `${key}${DIR_CHUNKS_SUFFIX}`];
        const snapshot = await createDirSnapshot(sourcePath, key, join(temporary, files[0]), join(temporary, files[1]));
        prepared.push({
          key,
          input: subpackage,
          payloadPath: join(temporary, files[0]),
          digest: { size: snapshot.totalSize, digest: snapshot.root },
          dir: { root: snapshot.root, totalSize: snapshot.totalSize, files }
        });
        continue;
      } else if (subpackage.source.type === "path") {
        const sourcePath = await getHost().realPath(resolve$1(metaDir, subpackage.source.path));
        const info = await getHost().stat(sourcePath);
        if (info.isDirectory) {
          await createDeterministicTarGz(sourcePath, payloadPath);
        } else if (info.isFile && sourcePath.toLowerCase().endsWith(".tar.gz")) {
          const before = await digestFile(sourcePath);
          const beforeStat = statIdentity(await getHost().stat(sourcePath));
          await getHost().copyFile(sourcePath, payloadPath);
          const after = await digestFile(sourcePath);
          const afterStat = statIdentity(await getHost().stat(sourcePath));
          const copied = await digestFile(payloadPath);
          if (beforeStat !== afterStat || before.size !== after.size || before.sha256 !== after.sha256 || copied.size !== before.size || copied.sha256 !== before.sha256) {
            throw new ToolError("SOURCE_CHANGED", `source changed while copied: ${key}`);
          }
        } else {
          throw new UsageError(
            "INVALID_SOURCE",
            `${key} source must be a directory or .tar.gz file`
          );
        }
      } else {
        dockerInfo = await docker.inspect(subpackage.source.image);
        if (!SHA256_ID.test(dockerInfo.id)) {
          throw new ToolError(
            "DOCKER_IDENTITY_INVALID",
            `Docker image ${key} has no immutable image ID`
          );
        }
        await docker.save(dockerInfo.id, payloadPath);
        const after = await docker.inspect(dockerInfo.id);
        if (after.id !== dockerInfo.id) {
          throw new ToolError(
            "SOURCE_CHANGED",
            `Docker image identity changed while exporting: ${key}`
          );
        }
      }
      const digest = await digestFile(payloadPath);
      prepared.push({
        key,
        input: subpackage,
        payloadPath,
        digest: { size: digest.size, digest: `sha256:${digest.sha256}` },
        ...dockerInfo ? { docker: dockerInfo } : {}
      });
    }
    const timestamp = now();
    if (!Number.isSafeInteger(timestamp) || timestamp < 0)
      throw new Error("invalid clock value");
    const namespace = deriveAppNamespace(appMeta.did);
    const packageObjects = {};
    const contentIndex = {};
    const pkgList = {};
    const generatedSubpackages = {};
    const packageNames = /* @__PURE__ */ new Set();
    for (const item of prepared) {
      const packageName = `${packageEnvironmentQualifier(item.key, item.input.selector)}.${packageSuffix(item.key)}.${namespace}`;
      if (packageNames.has(packageName)) {
        throw new UsageError("PACKAGE_NAME_COLLISION", `subpackage names collide at ${packageName}`);
      }
      packageNames.add(packageName);
      const packageMeta2 = createPackageMeta(
        packageName,
        appMeta.version,
        appMeta.author,
        appMeta.owner,
        item.dir ? { size: item.dir.totalSize, content: item.dir.root } : { size: item.digest.size, sha256: item.digest.digest.slice("sha256:".length) },
        timestamp
      );
      packageObjects[packageMeta2.objectId] = packageMeta2.value;
      if (contentIndex[item.digest.digest]) {
        throw new UsageError(
          "DUPLICATE_PAYLOAD_DIGEST",
          `subpackages cannot share the same payload digest: ${item.key}`
        );
      }
      contentIndex[item.digest.digest] = {
        sub_pkg_name: item.key,
        path: item.dir ? `objects/${item.dir.root}.json` : `${item.key}.tar.gz`,
        format: item.dir ? "dir" : "tar.gz",
        size: item.digest.size,
        digest: item.digest.digest
      };
      const selector = item.input.selector;
      pkgList[item.key] = {
        pkg_id: `${packageName}#${appMeta.version}`,
        pkg_objid: packageMeta2.objectId,
        ...item.docker ? {
          docker_image_name: item.docker.canonicalName,
          docker_image_digest: item.docker.id
        } : {},
        ...selector ? { selector } : {},
        required: item.input.required
      };
      generatedSubpackages[item.key] = {
        source_kind: item.input.source.type,
        ...item.dir ? { format: "dir" } : {},
        size: item.digest.size,
        digest: item.digest.digest,
        pkg_objid: packageMeta2.objectId
      };
    }
    const appDoc = buildAppDoc(appMeta, timestamp, pkgList);
    const appObjectId = appDocObjectId(appDoc);
    const packageMeta = {
      "@schema": PACKAGE_META_SCHEMA,
      app_doc_id: appObjectId,
      package_objects: packageObjects,
      content_index: contentIndex
    };
    await writeJson(join(temporary, APPDOC_ENTRY), appDoc);
    await writeJson(join(temporary, PACKAGE_META_ENTRY), packageMeta);
    const validated = await validateSnapshot(temporary, appDoc, packageMeta);
    await lintPackagedSkills(appMeta.name, temporary, validated);
    const generatedFiles = {};
    for (const name of [
      APPDOC_ENTRY,
      PACKAGE_META_ENTRY,
      ...prepared.flatMap((item) => item.dir ? item.dir.files : [`${item.key}.tar.gz`])
    ]) {
      const digest = await digestFile(join(temporary, name));
      generatedFiles[name] = { size: digest.size, digest: `sha256:${digest.sha256}` };
    }
    const manifest = {
      schema_version: 1,
      tool_version: TOOL_VERSION,
      meta_root_id: metaRootId(metaDir),
      source_fingerprint: `sha256:${stableJsonDigest({
        app: appMeta,
        pikg: pikgMeta,
        payloads: generatedSubpackages
      })}`,
      app_doc_object_id: appObjectId,
      pikg_file: pikgMeta.pikg_file,
      generated_files: generatedFiles,
      subpackages: generatedSubpackages
    };
    await writeJson(join(temporary, DIST_MANIFEST_NAME), manifest);
    await replaceDirectory(temporary, distDir);
    return {
      meta_dir: metaDir,
      dist_dir: distDir,
      app_did: appMeta.did,
      app_doc_object_id: appObjectId,
      subpackage_count: validated.subpackages.length,
      subpackages: validated.subpackages.map((item) => ({
        key: item.key,
        source_kind: pikgMeta.sub_pkgs[item.key].source.type,
        format: item.format,
        size: item.payload_size,
        digest: item.payload_digest,
        pkg_objid: item.pkg_objid
      })),
      ready_for_pack: true,
      next_command: `buckyos pikg pack ${distDir}`,
      project_dir: projectDir
    };
  } catch (error) {
    await removeTreeIfExists(temporary);
    throw error;
  }
}
function buildAppDoc(appMeta, timestamp, pkgList) {
  return {
    schema_version: appMeta.service_config_tips.rdb_upgrade === void 0 ? 1 : 2,
    doc_type: "app",
    did: appMeta.did,
    name: appMeta.name,
    version: appMeta.version,
    app_type: appMeta.categories[0],
    author: appMeta.author,
    owner: appMeta.owner,
    controller: appMeta.owner,
    create_time: timestamp,
    last_update_time: timestamp,
    exp: timestamp + APP_DOCUMENT_LIFETIME_SECONDS,
    categories: appMeta.categories,
    pkg_list: pkgList,
    show_name: appMeta.show_name,
    ...appMeta.presentation ? { presentation: appMeta.presentation } : {},
    ...appMeta.permissions.length ? { permissions: appMeta.permissions } : {},
    ...appMeta.content_handlers?.length ? { content_handlers: appMeta.content_handlers } : {},
    ...appMeta.window ? { window: appMeta.window } : {},
    selector_type: appMeta.selector_type,
    service_config_tips: appMeta.service_config_tips
  };
}
async function buildModelCommand(ctx, input, metaDir, appMeta, pikgMeta, now) {
  const contentDirInput = optionalInputString(input, "content_dir");
  const contentInput = optionalInputString(input, "content");
  const sizeInput = input.size;
  if (contentDirInput ? contentInput !== void 0 || sizeInput !== void 0 : contentInput === void 0 || sizeInput === void 0) {
    throw new UsageError(
      "MISSING_REQUIRED_INPUT",
      "a model App takes its weights as --content-dir <dir>, or as --content cydir:<hex> --size <bytes>"
    );
  }
  if (getHost().platform === "windows") {
    throw new UsageError("UNSUPPORTED_PLATFORM", "a model App is built on Linux or macOS: its pkg:<id>.cyobj file name has a colon");
  }
  const subpackage = pikgMeta.sub_pkgs[MODEL_SUB_PACKAGE];
  const source = subpackage.source;
  const modelErrors = modelPackageInfoErrors(subpackage.model);
  if (modelErrors.length > 0) {
    throw new UsageError("SCHEMA_VALIDATION_FAILED", `pikg.json.sub_pkgs.model.model: ${modelErrors.join("; ")}`);
  }
  const configuredDist = resolve$1(metaDir, pikgMeta.output_dir);
  await rejectLeafSymlink(configuredDist, "UNSAFE_OUTPUT_DIR");
  const distDir = await canonicalTarget(configuredDist);
  const contentDir = contentDirInput ? await realDirectory(resolveFromCwd$1(ctx, contentDirInput), "content directory") : void 0;
  assertBuildPaths(metaDir, distDir, contentDir ? [contentDir] : []);
  await validateReplaceableDist(distDir, metaRootId(metaDir));
  let closure;
  let content;
  let size;
  if (contentDir) {
    closure = await dirClosureInPlace(contentDir, MODEL_SUB_PACKAGE);
    content = closure.root;
    size = closure.totalSize;
  } else {
    content = contentInput;
    size = sizeInput;
  }
  const timestamp = now();
  if (!Number.isSafeInteger(timestamp) || timestamp < 0)
    throw new Error("invalid clock value");
  const packageName = `${packageEnvironmentQualifier(MODEL_SUB_PACKAGE, {})}.${packageSuffix(MODEL_SUB_PACKAGE)}.${deriveAppNamespace(appMeta.did)}`;
  const packageMeta = createPackageMeta(
    packageName,
    appMeta.version,
    appMeta.author,
    appMeta.owner,
    { size, content },
    timestamp,
    { model: subpackage.model }
  );
  const appDoc = buildAppDoc(appMeta, timestamp, {
    [MODEL_SUB_PACKAGE]: {
      pkg_id: `${packageName}#${appMeta.version}`,
      pkg_objid: packageMeta.objectId,
      source_url: `${source.base_url}/${packageMeta.objectId}`,
      selector: {},
      required: true
    }
  });
  const validated = validateModelApp(appDoc, packageMeta.value, closure?.objects);
  for (const upstream of validated.model.upstream ?? []) {
    const file = validated.dir?.files.find((item) => item.path === upstream.name);
    if (!file || !closure)
      continue;
    const sha256 = closure.sha256.get(file.path);
    if (sha256 !== upstream.sha256 || upstream.size !== void 0 && upstream.size !== file.size) {
      throw new ToolError(
        "UPSTREAM_MISMATCH",
        `${upstream.name} is not the upstream file the model section names (sha256 ${sha256}, ${file.size} bytes)`,
        EXIT_OPERATION
      );
    }
  }
  const cyobj = packageMetaCyobj(packageMeta.value);
  const feedFile = `${appMeta.name}${MODEL_APP_FEED_SUFFIX}`;
  const outputs = [
    [APPDOC_ENTRY, appDoc],
    [MODEL_PACKAGE_META_FILE, packageMeta.value],
    [`${cyobj.obj_id}.cyobj`, cyobj],
    [feedFile, modelAppFeedItem(appDoc, packageMeta.value)]
  ];
  if (closure) {
    const objects2 = [...closure.objects].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
    outputs.push([MODEL_CLOSURE_FILE, { root: closure.root, total_size: closure.totalSize, objects: Object.fromEntries(objects2) }]);
  }
  await getHost().mkdir(dirname(distDir), { recursive: true });
  const temporary = await getHost().makeTempDir({ dir: dirname(distDir), prefix: ".buckyos-pikg-build-" });
  try {
    const generatedFiles = {};
    for (const [name, value] of outputs) {
      await writeJson(join(temporary, name), value);
      const digest = await digestFile(join(temporary, name));
      generatedFiles[name] = { size: digest.size, digest: `sha256:${digest.sha256}` };
    }
    const generatedSubpackages = {
      [MODEL_SUB_PACKAGE]: { source_kind: source.type, format: "dir", size, digest: content, pkg_objid: packageMeta.objectId }
    };
    const manifest = {
      schema_version: 1,
      tool_version: TOOL_VERSION,
      meta_root_id: metaRootId(metaDir),
      source_fingerprint: `sha256:${stableJsonDigest({ app: appMeta, pikg: pikgMeta, payloads: generatedSubpackages })}`,
      app_doc_object_id: validated.app_doc_object_id,
      generated_files: generatedFiles,
      subpackages: generatedSubpackages
    };
    await writeJson(join(temporary, DIST_MANIFEST_NAME), manifest);
    await replaceDirectory(temporary, distDir);
  } catch (error) {
    await removeTreeIfExists(temporary);
    throw error;
  }
  return {
    meta_dir: metaDir,
    dist_dir: distDir,
    app_did: validated.app_did,
    app_id: validated.app_id,
    app_doc_object_id: validated.app_doc_object_id,
    package_meta_id: validated.package_meta_id,
    content: validated.content,
    size: validated.size,
    source_url: validated.source_url,
    ...validated.dir ? { files: validated.dir.files.length, objects: validated.dir.objects.size, chunks: validated.dir.chunks.size } : {},
    generated_files: outputs.map(([name]) => join(distDir, name)),
    feed_item: join(distDir, feedFile)
  };
}
async function packCommand(ctx, input) {
  const distInput = optionalInputString(input, "dist_dir") ?? "./dapp_dist";
  const distDir = await safeExistingDirectory(resolveFromCwd$1(ctx, distInput), "dapp_dist");
  const manifest = await validateManagedDist(distDir, void 0, true);
  if (manifest.pikg_file === void 0) {
    throw new UsageError(
      "MODEL_APP_HAS_NO_PIKG",
      `a model App has no .pikg: publish its ${MODEL_APP_FEED_SUFFIX} item and put the .cyobj next to the weights on the download server`
    );
  }
  const pikgFile = manifest.pikg_file;
  const appDoc = await readJson(join(distDir, APPDOC_ENTRY), APPDOC_ENTRY);
  const packageMeta = parsePackageMeta(
    await readJson(join(distDir, PACKAGE_META_ENTRY), PACKAGE_META_ENTRY)
  );
  const validated = await validateSnapshot(distDir, appDoc, packageMeta);
  await lintPackagedSkills(String(appDoc.name ?? ""), distDir, validated);
  if (validated.appDocObjectId !== manifest.app_doc_object_id) {
    throw new ToolError(
      "INVALID_PACKAGE",
      "snapshot AppDoc Object ID differs from ownership manifest"
    );
  }
  const temporary = join(distDir, `.${pikgFile}.tmp-${crypto.randomUUID()}`);
  const finalPath = join(distDir, pikgFile);
  try {
    await packSnapshot(distDir, temporary, appDoc, packageMeta);
    const inspection = await inspectPikg(temporary);
    if (inspection.app.app_doc_object_id !== manifest.app_doc_object_id) {
      throw new ToolError(
        "INVALID_PACKAGE",
        "PIKG self-check returned a different AppDoc Object ID"
      );
    }
    await replaceFile(temporary, finalPath);
    const digest = await digestFile(finalPath);
    return {
      dist_dir: distDir,
      pikg_path: finalPath,
      size: digest.size,
      pikg_digest: `sha256:${digest.sha256}`,
      app_doc_object_id: inspection.app.app_doc_object_id,
      validation: "passed"
    };
  } catch (error) {
    await removeFileIfExists(temporary);
    throw error;
  }
}
async function signCommand(ctx, input) {
  const path = resolveFromCwd$1(ctx, expectInputString(input, "pikg_path"));
  const outInput = optionalInputString(input, "out");
  const destination = outInput ? resolveFromCwd$1(ctx, outInput) : path;
  const signer = await signingKey(ctx, input);
  const before = await inspectPikg(path);
  const signed = signer.kind === "agent" ? await signAsAgent(ctx, before.app_doc) : { jwt: await signAppDoc(before.app_doc, signer.privateKeyPem, signer.did), did: signer.did, publicKey: void 0 };
  const temporary = join(dirname(destination), `.${basename(destination)}.sign-${crypto.randomUUID()}`);
  try {
    await writeSignedPikg(path, temporary, signed.jwt);
    const after = await inspectPikg(temporary);
    if (after.app.app_doc_object_id !== before.app.app_doc_object_id || after.signature?.signer_did !== signed.did || signed.publicKey !== void 0 && after.signature?.public_key !== signed.publicKey) {
      throw new ToolError("INVALID_PACKAGE", "the signed package does not read back as signed", EXIT_OPERATION);
    }
    await replaceFile(temporary, destination);
    return {
      pikg_path: destination,
      size: after.size,
      pikg_digest: after.pikg_digest,
      previous_pikg_digest: before.pikg_digest,
      app_doc_object_id: after.app.app_doc_object_id,
      app_doc_form: after.app_doc_form,
      signature: after.signature,
      signer_source: signer.source
    };
  } catch (error) {
    await removeFileIfExists(temporary);
    throw error;
  }
}
async function signingKey(ctx, input) {
  const keyPath = optionalInputString(input, "key");
  const did = optionalInputString(input, "did");
  if (input.as_agent === true) {
    if (keyPath || did)
      throw new UsageError("ARGUMENT_CONFLICT", "--as-agent signs with the Agent's own key: leave out --key and --did");
    return { kind: "agent", source: "agent" };
  }
  if (keyPath) {
    const signerDid = did ?? (ctx.config.identity?.startsWith("did:") ? ctx.config.identity : void 0);
    if (!signerDid)
      throw new UsageError("MISSING_REQUIRED_INPUT", "--key needs --did <signer DID>");
    const privateKeyPem = (await getHost().readTextFile(resolveFromCwd$1(ctx, keyPath))).trim();
    return { kind: "key", did: signerDid, privateKeyPem, source: "key-file" };
  }
  if (did)
    throw new UsageError("ARGUMENT_CONFLICT", "--did goes with --key; select an identity with --identity");
  if (ctx.config.identity) {
    const material = await resolveIdentityMaterial(ctx.config.identity, ctx.config);
    return { kind: "key", did: material.did, privateKeyPem: material.privateKeyPem, source: material.source };
  }
  const scan = await scanIdentityCandidates(ctx.config);
  if (scan.candidates.length === 1) {
    const material = scan.candidates[0].material;
    return { kind: "key", did: material.did, privateKeyPem: material.privateKeyPem, source: material.source };
  }
  if (scan.candidates.length > 1) {
    throw new UsageError(
      "IDENTITY_AMBIGUOUS",
      `several identities can sign (${scan.candidates.map((candidate) => candidate.material.did).join(", ")}): select one with --identity`
    );
  }
  if (ctx.config.sessionToken && (ctx.connect || ctx.session))
    return { kind: "agent", source: "agent" };
  throw new ToolError(
    "IDENTITY_NOT_FOUND",
    "no identity with a private key is available to sign with: give one with --identity, or a key with --key and --did (a key that only lives in a wallet app cannot sign here); an Agent signs with --as-agent",
    EXIT_AUTH
  );
}
const AGENT_SIGN_METHOD = "agent.sign_app_doc";
const AGENT_SIGN_TIMEOUT_MS = 3e4;
async function signAsAgent(ctx, appDoc) {
  const remote = ctx.connect ? await ctx.connect() : { clients: ctx.clients };
  const answer = await remote.clients.call(
    "control-panel",
    AGENT_SIGN_METHOD,
    { app_doc: appDoc },
    { traceId: ctx.traceId, timeoutMs: AGENT_SIGN_TIMEOUT_MS, signal: ctx.signal }
  );
  const field = (name) => {
    const value = answer?.[name];
    if (typeof value !== "string" || value.length === 0) {
      throw new ToolError("INVALID_RESPONSE", `${AGENT_SIGN_METHOD} answered without ${name}`, EXIT_UNAVAILABLE);
    }
    return value;
  };
  return { jwt: field("jwt"), did: field("signer_did"), publicKey: field("public_key") };
}
async function cleanCommand(ctx, input) {
  const metaInput = optionalInputString(input, "meta_dir") ?? "./dapp_meta";
  const metaDir = await realDirectory(resolveFromCwd$1(ctx, metaInput), "dapp_meta");
  const appMeta = parseAppMeta(await readJson(join(metaDir, "app.json"), "app.json"));
  const pikgMeta = parsePikgMeta(
    await readJson(join(metaDir, "pikg.json"), "pikg.json"),
    appMeta
  );
  const configuredDist = resolve$1(metaDir, pikgMeta.output_dir);
  assertSafeCleanTarget(ctx, metaDir, configuredDist, []);
  await rejectLeafSymlink(configuredDist, "UNSAFE_CLEAN_TARGET");
  const distDir = await canonicalTarget(configuredDist);
  try {
    await getHost().lstat(distDir);
  } catch (error) {
    if (isHostError(error, "NotFound")) {
      return { meta_dir: metaDir, dist_dir: distDir, removed: false };
    }
    throw error;
  }
  const sourcePaths = [];
  for (const subpackage of Object.values(pikgMeta.sub_pkgs)) {
    if (subpackage.source.type === "path") {
      try {
        sourcePaths.push(await getHost().realPath(resolve$1(metaDir, subpackage.source.path)));
      } catch (error) {
        if (!isHostError(error, "NotFound"))
          throw error;
      }
    }
  }
  assertSafeCleanTarget(ctx, metaDir, distDir, sourcePaths);
  await validateManagedDist(distDir, metaRootId(metaDir), true, "UNSAFE_CLEAN_TARGET");
  if (!ctx.confirmed) {
    if (ctx.config.nonInteractive || ctx.interactive || !ctx.io.inputIsTerminal) {
      throw new ToolError(
        "CONFIRMATION_REQUIRED",
        "pikg clean requires --yes in non-interactive mode",
        EXIT_PERMISSION
      );
    }
    const answer = await ctx.io.prompt(`Delete managed PIKG output ${distDir}? [y/N] `);
    if (!answer || !["y", "yes"].includes(answer.trim().toLowerCase())) {
      throw new ToolError("CONFIRMATION_DECLINED", "PIKG clean was declined", EXIT_PERMISSION);
    }
  }
  await getHost().remove(distDir, { recursive: true });
  return { meta_dir: metaDir, dist_dir: distDir, removed: true };
}
function parseAppMeta(value) {
  rejectUnknown(
    value,
    [
      "schema_version",
      "did",
      "name",
      "version",
      "owner",
      "author",
      "show_name",
      "presentation",
      "categories",
      "permissions",
      "content_handlers",
      "window",
      "selector_type",
      "service_config_tips"
    ],
    "app.json"
  );
  if (value.schema_version !== 1) {
    throw new UsageError("UNSUPPORTED_SCHEMA_VERSION", "app.json.schema_version must be 1");
  }
  const name = developmentString(value.name, "app.json.name");
  validateAppName(name);
  const version = developmentString(value.version, "app.json.version");
  validateVersion(version);
  const did = developmentString(value.did, "app.json.did");
  const owner = developmentString(value.owner, "app.json.owner");
  deriveAppNamespace(did);
  const categories = value.categories;
  if (!Array.isArray(categories) || !categories.length || categories.some((item) => typeof item !== "string")) {
    throw new UsageError(
      "SCHEMA_VALIDATION_FAILED",
      "app.json.categories must be a non-empty string array"
    );
  }
  const permissions = developmentValidation(
    () => validatePermissions(value.permissions ?? [], "app.json.permissions")
  );
  const serviceConfig = developmentValidation(
    () => validateServiceConfigTips(
      value.service_config_tips ?? {},
      "app.json.service_config_tips",
      categories[0]
    )
  );
  return {
    schema_version: 1,
    did,
    name,
    version,
    owner,
    author: developmentString(value.author, "app.json.author"),
    show_name: developmentString(value.show_name, "app.json.show_name"),
    ...value.presentation === void 0 ? {} : {
      presentation: developmentValidation(
        () => validateAppPresentation(value.presentation, "app.json.presentation")
      )
    },
    categories,
    permissions,
    ...value.content_handlers === void 0 ? {} : {
      content_handlers: developmentValidation(
        () => validateContentHandlers(value.content_handlers, permissions)
      )
    },
    ...value.window === void 0 ? {} : {
      window: developmentValidation(() => validateAppWindow(value.window, "app.json.window"))
    },
    selector_type: developmentString(value.selector_type, "app.json.selector_type"),
    service_config_tips: serviceConfig
  };
}
function parsePikgMeta(value, app) {
  rejectUnknown(value, ["schema_version", "output_dir", "pikg_file", "sub_pkgs"], "pikg.json");
  if (value.schema_version !== 1) {
    throw new UsageError("UNSUPPORTED_SCHEMA_VERSION", "pikg.json.schema_version must be 1");
  }
  const outputDir = value.output_dir === void 0 ? "../dapp_dist" : developmentString(value.output_dir, "pikg.json.output_dir");
  const modelApp = app?.categories[0] === MODEL_APP_TYPE;
  if (modelApp && value.pikg_file !== void 0) {
    throw new UsageError("SCHEMA_VALIDATION_FAILED", "pikg.json.pikg_file: a model App has no .pikg");
  }
  const defaultPikgFile = app ? `${app.name}-${app.version}.pikg` : void 0;
  const pikgFile = value.pikg_file === void 0 ? defaultPikgFile ?? (() => {
    throw new UsageError("SCHEMA_VALIDATION_FAILED", "pikg.json.pikg_file is required");
  })() : developmentString(value.pikg_file, "pikg.json.pikg_file");
  if (!SAFE_PIKG_FILE.test(pikgFile) || pikgFile.includes("..") || basename(pikgFile) !== pikgFile) {
    throw new UsageError("INVALID_PIKG_FILE", "pikg_file must be a safe .pikg file name");
  }
  const rawSubpackages = developmentObject(value.sub_pkgs, "pikg.json.sub_pkgs");
  if (!Object.keys(rawSubpackages).length) {
    throw new UsageError("SCHEMA_VALIDATION_FAILED", "pikg.json.sub_pkgs must not be empty");
  }
  const subpackages = {};
  if (modelApp && Object.keys(rawSubpackages).join() !== MODEL_SUB_PACKAGE) {
    throw new UsageError("SCHEMA_VALIDATION_FAILED", "pikg.json.sub_pkgs: a model App has only the model sub package");
  }
  for (const [key, raw] of Object.entries(rawSubpackages)) {
    validateSubpackageName(key);
    const subpackage = developmentObject(raw, `pikg.json.sub_pkgs.${key}`);
    rejectUnknown(subpackage, ["selector", "required", "format", "source", "model"], `pikg.json.sub_pkgs.${key}`);
    if (subpackage.format !== void 0 && subpackage.format !== "tar.gz" && subpackage.format !== "dir") {
      throw new UsageError("SCHEMA_VALIDATION_FAILED", `pikg.json.sub_pkgs.${key}.format must be tar.gz or dir`);
    }
    const dir = subpackage.format === "dir";
    if (dir && app && app.categories[0] !== PATH_KINDS["aiws-controls"].category && !modelApp) {
      throw new UsageError("DIR_FORMAT_NOT_ALLOWED", `${key}: a dir sub package is only accepted in an aiws package or a model App`);
    }
    const sourceType = developmentObject(subpackage.source, `pikg.json.sub_pkgs.${key}.source`).type;
    if (sourceType === "ndn" !== (subpackage.model !== void 0) || modelApp && sourceType !== "ndn") {
      throw new UsageError(
        "SCHEMA_VALIDATION_FAILED",
        `pikg.json.sub_pkgs.${key}: a model App's weights have source {type: "ndn", base_url} and a model section; nothing else has either`
      );
    }
    const selector = developmentValidation(
      () => canonicalSelector(subpackage.selector, `pikg.json.sub_pkgs.${key}.selector`)
    );
    assertSelectorCompatible(key, selector, `pikg.json.sub_pkgs.${key}.selector`);
    if (subpackage.required !== void 0 && typeof subpackage.required !== "boolean") {
      throw new UsageError("SCHEMA_VALIDATION_FAILED", `${key}.required must be boolean`);
    }
    const source = developmentObject(subpackage.source, `pikg.json.sub_pkgs.${key}.source`);
    if (source.type === "path") {
      rejectUnknown(source, ["type", "path"], `pikg.json.sub_pkgs.${key}.source`);
      subpackages[key] = {
        ...selector ? { selector } : {},
        required: subpackage.required === void 0 ? true : subpackage.required,
        ...dir ? { format: "dir" } : {},
        source: { type: "path", path: developmentString(source.path, `${key}.source.path`) }
      };
    } else if (source.type === "ndn") {
      rejectUnknown(source, ["type", "base_url"], `pikg.json.sub_pkgs.${key}.source`);
      if (key !== MODEL_SUB_PACKAGE || subpackage.format === "tar.gz" || subpackage.required === false) {
        throw new UsageError("SCHEMA_VALIDATION_FAILED", `${key}: weights by reference are the required dir sub package model`);
      }
      if (selector && Object.keys(selector).length > 0) {
        throw new UsageError("SELECTOR_CONFLICT", `${key}: a model runs on any platform, its selector is {}`);
      }
      subpackages[key] = {
        selector: {},
        required: true,
        format: "dir",
        source: { type: "ndn", base_url: downloadPrefix(developmentString(source.base_url, `${key}.source.base_url`), `${key}.source.base_url`) },
        model: developmentObject(subpackage.model, `pikg.json.sub_pkgs.${key}.model`)
      };
    } else if (source.type === "docker-image") {
      rejectUnknown(source, ["type", "image"], `pikg.json.sub_pkgs.${key}.source`);
      if (dir)
        throw new UsageError("INVALID_SOURCE", `${key}: a dir sub package comes from a directory`);
      subpackages[key] = {
        ...selector ? { selector } : {},
        required: subpackage.required === void 0 ? true : subpackage.required,
        source: {
          type: "docker-image",
          image: developmentString(source.image, `${key}.source.image`)
        }
      };
    } else {
      throw new UsageError("INVALID_SOURCE", `${key}.source.type must be path, docker-image or ndn`);
    }
  }
  if (app?.service_config_tips.rdb_upgrade !== void 0 && (app.selector_type !== "single" || !subpackages.script)) {
    throw new UsageError("SCHEMA_VALIDATION_FAILED", "rdb_upgrade requires a single-instance script App");
  }
  return {
    schema_version: 1,
    output_dir: outputDir,
    pikg_file: pikgFile,
    sub_pkgs: subpackages
  };
}
async function initializeMetaDirectory(projectDir, metaDir, appMeta, pikgMeta) {
  let existedEmpty = false;
  try {
    const stat2 = await getHost().lstat(metaDir);
    if (!stat2.isDirectory || stat2.isSymlink) {
      throw new UsageError(
        "ALREADY_EXISTS",
        "dapp_meta already exists and is not an empty directory"
      );
    }
    for (const _entry of await getHost().readDir(metaDir)) {
      throw new UsageError("ALREADY_EXISTS", "dapp_meta already contains files");
    }
    existedEmpty = true;
  } catch (error) {
    if (!isHostError(error, "NotFound"))
      throw error;
  }
  const temporary = await getHost().makeTempDir({ dir: projectDir, prefix: ".buckyos-pikg-init-" });
  try {
    await writeJson(join(temporary, "app.json"), appMeta);
    await writeJson(join(temporary, "pikg.json"), pikgMeta);
    parseAppMeta(await readJson(join(temporary, "app.json"), "app.json"));
    parsePikgMeta(await readJson(join(temporary, "pikg.json"), "pikg.json"), appMeta);
    if (existedEmpty)
      await getHost().remove(metaDir);
    try {
      await getHost().rename(temporary, metaDir);
    } catch (error) {
      if (existedEmpty)
        await getHost().mkdir(metaDir);
      throw error;
    }
  } catch (error) {
    await removeTreeIfExists(temporary);
    throw error;
  }
}
async function validateReplaceableDist(distDir, expectedMetaRootId) {
  try {
    await getHost().lstat(distDir);
  } catch (error) {
    if (isHostError(error, "NotFound"))
      return;
    throw error;
  }
  await validateManagedDist(distDir, expectedMetaRootId, true);
}
async function validateManagedDist(distDir, expectedMetaRootId, verifyFiles = true, unsafeCode = "UNSAFE_DIST_TARGET") {
  try {
    const info = await getHost().lstat(distDir);
    if (!info.isDirectory || info.isSymlink)
      throw new Error("target is not a real directory");
    const manifest = parseDistManifest(
      await readJson(join(distDir, DIST_MANIFEST_NAME), DIST_MANIFEST_NAME)
    );
    if (expectedMetaRootId && manifest.meta_root_id !== expectedMetaRootId) {
      throw new Error("ownership manifest belongs to another dapp_meta");
    }
    const allowed = /* @__PURE__ */ new Set([
      DIST_MANIFEST_NAME,
      ...manifest.pikg_file === void 0 ? [] : [manifest.pikg_file],
      ...Object.keys(manifest.generated_files)
    ]);
    for (const entry of await getHost().readDir(distDir)) {
      if (!entry.isFile || entry.isSymlink || !allowed.has(entry.name)) {
        throw new Error(`unmanaged entry exists: ${entry.name}`);
      }
    }
    for (const name of Object.keys(manifest.generated_files)) {
      const info2 = await getHost().lstat(join(distDir, name));
      if (!info2.isFile || info2.isSymlink)
        throw new Error(`generated file is unsafe: ${name}`);
      if (verifyFiles) {
        const expected = manifest.generated_files[name];
        const actual = await digestFile(join(distDir, name));
        if (actual.size !== expected.size || `sha256:${actual.sha256}` !== expected.digest) {
          throw new Error(`generated file was modified: ${name}`);
        }
      }
    }
    return manifest;
  } catch (error) {
    if (error instanceof ToolError && error.code === unsafeCode)
      throw error;
    throw new ToolError(
      unsafeCode,
      `managed dist validation failed: ${error instanceof Error ? error.message : String(error)}`,
      6
    );
  }
}
function parseDistManifest(value) {
  rejectUnknown(
    value,
    [
      "schema_version",
      "tool_version",
      "meta_root_id",
      "source_fingerprint",
      "app_doc_object_id",
      "pikg_file",
      "generated_files",
      "subpackages"
    ],
    DIST_MANIFEST_NAME
  );
  if (value.schema_version !== 1)
    throw new Error("unsupported ownership manifest version");
  const pikgFile = value.pikg_file === void 0 ? void 0 : String(value.pikg_file);
  if (pikgFile !== void 0 && (!SAFE_PIKG_FILE.test(pikgFile) || pikgFile.includes("..") || basename(pikgFile) !== pikgFile)) {
    throw new Error("ownership manifest has an unsafe pikg_file");
  }
  const generatedRaw = expectObject$3(value.generated_files, `${DIST_MANIFEST_NAME}.generated_files`);
  const generated = {};
  for (const [name, raw] of Object.entries(generatedRaw)) {
    if (!(SAFE_GENERATED_FILE.test(name) || pikgFile === void 0 && CYOBJ_FILE.test(name)) || name === "." || name === ".." || name.includes("\\") || basename(name) !== name || name === DIST_MANIFEST_NAME || name === pikgFile) {
      throw new Error(`ownership manifest has an unsafe generated file: ${name}`);
    }
    const record = expectObject$3(raw, `generated_files.${name}`);
    rejectUnknown(record, ["size", "digest"], `generated_files.${name}`);
    if (typeof record.size !== "number" || !Number.isSafeInteger(record.size) || record.size < 0) {
      throw new Error(`generated_files.${name}.size is invalid`);
    }
    if (typeof record.digest !== "string" || !SHA256_ID.test(record.digest)) {
      throw new Error(`generated_files.${name}.digest is invalid`);
    }
    generated[name] = { size: record.size, digest: record.digest };
  }
  if (!generated[APPDOC_ENTRY] || pikgFile !== void 0 && !generated[PACKAGE_META_ENTRY]) {
    throw new Error("ownership manifest is missing required metadata files");
  }
  return {
    schema_version: 1,
    tool_version: String(value.tool_version ?? ""),
    meta_root_id: validateDigestString(value.meta_root_id, "meta_root_id"),
    source_fingerprint: validateDigestString(value.source_fingerprint, "source_fingerprint"),
    app_doc_object_id: validateObjectId(value.app_doc_object_id, "app_doc_object_id"),
    ...pikgFile === void 0 ? {} : { pikg_file: pikgFile },
    generated_files: generated,
    subpackages: expectObject$3(value.subpackages, "subpackages")
  };
}
function assertBuildPaths(metaDir, distDir, sourcePaths) {
  if (pathsOverlap(metaDir, distDir)) {
    throw new UsageError("UNSAFE_OUTPUT_DIR", "output_dir overlaps dapp_meta");
  }
  for (const source of sourcePaths) {
    if (pathsOverlap(source, distDir)) {
      throw new UsageError("UNSAFE_OUTPUT_DIR", "output_dir overlaps a subpackage source");
    }
  }
}
function assertSafeCleanTarget(ctx, metaDir, distDir, sourcePaths) {
  const projectDir = dirname(metaDir);
  const exactProtected = [resolve$1(ctx.cwd), projectDir];
  const home = getHost().env("HOME") ?? getHost().env("USERPROFILE");
  if (home)
    exactProtected.push(resolve$1(home));
  if (dirname(distDir) === distDir || exactProtected.some((path) => resolve$1(path) === resolve$1(distDir)) || pathsOverlap(metaDir, distDir) || sourcePaths.some((path) => pathsOverlap(path, distDir))) {
    throw new ToolError("UNSAFE_CLEAN_TARGET", "refusing to clean an unsafe output directory");
  }
}
async function pathExists(path) {
  try {
    await getHost().lstat(path);
    return true;
  } catch (error) {
    if (isHostError(error, "NotFound"))
      return false;
    throw error;
  }
}
async function replaceDirectory(temporary, destination) {
  if (!await pathExists(destination)) {
    try {
      await getHost().rename(temporary, destination);
      return;
    } catch (error) {
      if (getHost().platform !== "windows" || !isHostError(error, "PermissionDenied") || !await pathExists(destination)) {
        throw error;
      }
    }
  }
  const backup = `${destination}.previous-${crypto.randomUUID()}`;
  await getHost().rename(destination, backup);
  try {
    await getHost().rename(temporary, destination);
  } catch (error) {
    await getHost().rename(backup, destination);
    throw error;
  }
  await getHost().remove(backup, { recursive: true });
}
async function replaceFile(temporary, destination) {
  let exists = false;
  try {
    await getHost().lstat(destination);
    exists = true;
  } catch (error) {
    if (!isHostError(error, "NotFound"))
      throw error;
  }
  if (!exists) {
    await getHost().rename(temporary, destination);
    return;
  }
  const backup = `${destination}.previous-${crypto.randomUUID()}`;
  await getHost().rename(destination, backup);
  try {
    await getHost().rename(temporary, destination);
  } catch (error) {
    await getHost().rename(backup, destination);
    throw error;
  }
  await removeFileIfExists(backup);
}
class LocalDockerClient {
  async inspect(reference) {
    let result;
    try {
      result = await getHost().run("docker", ["image", "inspect", reference]);
    } catch (error) {
      throw new ToolError(
        "DOCKER_UNAVAILABLE",
        `Docker inspect is unavailable: ${error instanceof Error ? error.message : String(error)}`,
        EXIT_UNAVAILABLE,
        true
      );
    }
    if (!result.success) {
      throw new ToolError(
        "DOCKER_IMAGE_NOT_FOUND",
        `local Docker image is unavailable: ${safeDockerError(result.stderr)}`,
        EXIT_UNAVAILABLE
      );
    }
    let values;
    try {
      values = JSON.parse(new TextDecoder().decode(result.stdout));
    } catch {
      throw new ToolError("DOCKER_INSPECT_INVALID", "Docker inspect returned invalid JSON");
    }
    if (!Array.isArray(values) || values.length !== 1) {
      throw new ToolError("DOCKER_INSPECT_INVALID", "Docker inspect returned an unexpected result");
    }
    const value = developmentObject(values[0], "Docker inspect");
    const id = developmentString(value.Id, "Docker image ID").toLowerCase();
    if (!SHA256_ID.test(id)) {
      throw new ToolError("DOCKER_IDENTITY_INVALID", "Docker image ID is not immutable sha256");
    }
    const architecture = developmentString(value.Architecture, "Docker architecture");
    const tags = Array.isArray(value.RepoTags) ? value.RepoTags.filter(
      (tag) => typeof tag === "string" && tag !== "<none>:<none>"
    ) : [];
    return {
      id,
      architecture,
      canonicalName: tags.includes(reference) ? reference : tags[0] ?? reference
    };
  }
  async save(imageId, destinationTarGz) {
    try {
      const result = await getHost().runGzip(
        "docker",
        ["image", "save", imageId],
        destinationTarGz
      );
      if (!result.success) {
        await removeFileIfExists(destinationTarGz);
        throw new ToolError(
          "DOCKER_EXPORT_FAILED",
          `Docker image save failed: ${safeDockerError(result.stderr)}`,
          EXIT_UNAVAILABLE
        );
      }
    } catch (error) {
      if (error instanceof ToolError)
        throw error;
      throw new ToolError(
        "DOCKER_UNAVAILABLE",
        `Docker save is unavailable: ${error instanceof Error ? error.message : String(error)}`,
        EXIT_UNAVAILABLE,
        true
      );
    }
  }
}
function resolveFromCwd$1(ctx, value) {
  return isAbsolute$1(value) ? resolve$1(value) : resolve$1(ctx.cwd, value);
}
async function realDirectory(path, label) {
  const real = await getHost().realPath(path);
  const stat2 = await getHost().stat(real);
  if (!stat2.isDirectory)
    throw new UsageError("INVALID_PATH", `${label} must be a directory`);
  return real;
}
async function safeExistingDirectory(path, label) {
  const info = await getHost().lstat(path);
  if (!info.isDirectory || info.isSymlink) {
    throw new UsageError("INVALID_PATH", `${label} must be a real directory`);
  }
  return await getHost().realPath(path);
}
async function canonicalTarget(path) {
  const absolute = resolve$1(path);
  try {
    return await getHost().realPath(absolute);
  } catch (error) {
    if (!isHostError(error, "NotFound"))
      throw error;
    const parent = dirname(absolute);
    if (parent === absolute)
      return absolute;
    return join(await canonicalTarget(parent), basename(absolute));
  }
}
async function rejectLeafSymlink(path, code) {
  try {
    if ((await getHost().lstat(path)).isSymlink) {
      throw new ToolError(code, "configured output_dir must not be a symlink");
    }
  } catch (error) {
    if (isHostError(error, "NotFound"))
      return;
    throw error;
  }
}
function pathsOverlap(left, right) {
  const leftToRight = relative(resolve$1(left), resolve$1(right));
  const rightToLeft = relative(resolve$1(right), resolve$1(left));
  const separator = getHost().path.sep;
  return leftToRight === "" || !leftToRight.startsWith(`..${separator}`) && leftToRight !== ".." || !rightToLeft.startsWith(`..${separator}`) && rightToLeft !== "..";
}
function metaRootId(metaDir) {
  return `sha256:${sha256Bytes(new TextEncoder().encode(resolve$1(metaDir)))}`;
}
function packageSuffix(key) {
  const suffix = key.toLowerCase().replaceAll(/[^a-z0-9_-]+/g, "-").replaceAll(/^-+|-+$/g, "");
  if (!suffix) {
    throw new UsageError("INVALID_SUBPACKAGE_NAME", `cannot derive package name from ${key}`);
  }
  return suffix;
}
function normalizeAppName(value) {
  return value.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replaceAll(/^-+|-+$/g, "");
}
function validateAppName(value) {
  if (!APP_NAME.test(value))
    throw new UsageError("INVALID_APP_NAME", `invalid App name: ${value}`);
}
function validateVersion(value) {
  if (!VERSION$1.test(value))
    throw new UsageError("INVALID_VERSION", `invalid App version: ${value}`);
}
function deriveAppDid(name, owner) {
  const match = /^did:bns:([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)$/.exec(owner);
  if (!match) {
    throw new UsageError(
      "INVALID_OWNER_DID",
      "Owner DID must be a standard single-label did:bns DID for an ordinary App"
    );
  }
  return `did:bns:${name}.${match[1]}`;
}
async function requiredPrompt(ctx, canPrompt, message2, field) {
  if (!canPrompt) {
    throw new UsageError("MISSING_REQUIRED_INPUT", `${field} is required`);
  }
  const answer = await ctx.io.prompt(message2);
  if (!answer?.trim())
    throw new UsageError("MISSING_REQUIRED_INPUT", `${field} is required`);
  return answer.trim();
}
function optionalInputString(input, key) {
  return input[key] === void 0 ? void 0 : expectInputString(input, key);
}
function expectInputString(input, key) {
  const value = input[key];
  if (typeof value !== "string" || !value) {
    throw new UsageError("MISSING_REQUIRED_INPUT", `${key} is required`);
  }
  return value;
}
function developmentString(value, label) {
  try {
    return expectNonEmptyString(value, label);
  } catch (error) {
    if (error instanceof ToolError)
      throw new UsageError("SCHEMA_VALIDATION_FAILED", error.message);
    throw error;
  }
}
function developmentObject(value, label) {
  try {
    return expectObject$3(value, label);
  } catch (error) {
    if (error instanceof ToolError)
      throw new UsageError("SCHEMA_VALIDATION_FAILED", error.message);
    throw error;
  }
}
function developmentValidation(validate) {
  try {
    return validate();
  } catch (error) {
    if (error instanceof ToolError)
      throw new UsageError("SCHEMA_VALIDATION_FAILED", error.message);
    throw error;
  }
}
async function readJson(path, label) {
  try {
    const parsed = JSON.parse(await getHost().readTextFile(path));
    return developmentObject(parsed, label);
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new UsageError("INVALID_JSON", `${label} is not valid JSON`);
    }
    throw error;
  }
}
async function writeJson(path, value) {
  await getHost().writeTextFile(path, `${JSON.stringify(value, null, 2)}
`, {
    createNew: true,
    mode: 384
  });
}
function validateDigestString(value, label) {
  if (typeof value !== "string" || !SHA256_ID.test(value))
    throw new Error(`${label} is invalid`);
  return value;
}
function validateObjectId(value, label) {
  if (typeof value !== "string" || !OBJECT_ID.test(value))
    throw new Error(`${label} is invalid`);
  return value;
}
function statIdentity(value) {
  return JSON.stringify({
    size: value.size,
    mtime: value.mtime?.getTime() ?? null,
    dev: value.dev,
    ino: value.ino,
    mode: value.mode
  });
}
function displaySource(projectDir, source) {
  const display = relative(projectDir, source);
  return display && !display.startsWith(`..${getHost().path.sep}`) && display !== ".." ? toPortablePath(display) : "[external path]";
}
function toPortablePath(path) {
  return path.split(getHost().path.sep).join("/") || ".";
}
function safeDockerError(bytes) {
  const text2 = new TextDecoder().decode(bytes).trim().replaceAll(/[\r\n]+/g, " ");
  return text2.slice(0, 500) || "unknown Docker error";
}
async function removeTreeIfExists(path) {
  try {
    await getHost().remove(path, { recursive: true });
  } catch (error) {
    if (!isHostError(error, "NotFound"))
      throw error;
  }
}
async function removeFileIfExists(path) {
  try {
    await getHost().remove(path);
  } catch (error) {
    if (!isHostError(error, "NotFound"))
      throw error;
  }
}
const TASK_MANAGER_SERVICE = "task-manager";
const DEFAULT_POLL_INTERVAL_MS = 500;
async function waitForTask(ctx, taskId, options = {}) {
  const observe = options.observe ?? observeTask;
  const sleep = options.sleep ?? abortableSleep$2;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const failOnTaskFailure = options.failOnTaskFailure ?? true;
  let lastProgress = "";
  let lastRevision;
  let reader;
  try {
    const remaining = Math.max(1, (ctx.deadline ?? Date.now()) - Date.now());
    const eventSignal = AbortSignal.any([ctx.signal, AbortSignal.timeout(remaining)]);
    reader = await ctx.clients.createEventReader?.(taskMgrTaskEventPath(taskId), eventSignal);
  } catch {
    reader = void 0;
  }
  try {
    while (true) {
      const observation = await observe(ctx, taskId);
      const progress = JSON.stringify({
        task_id: taskId,
        revision: observation.revision,
        phase: observation.phase,
        outcome: observation.outcome,
        progress: observation.progress,
        message: observation.message
      });
      const changed = observation.revision === void 0 ? progress !== lastProgress : observation.revision !== lastRevision;
      if (changed) {
        if (options.onObservation)
          await options.onObservation(observation);
        else
          await ctx.io.stderr(`${progress}
`);
        lastProgress = progress;
        lastRevision = observation.revision;
      }
      if (observation.phase === "Terminal") {
        if (failOnTaskFailure && observation.outcome !== "Succeeded") {
          const error = observation.error;
          throw new ToolError(
            normalizeTaskErrorCode(error?.code, observation.outcome),
            error?.message ?? `task ${taskId} ended with ${observation.outcome ?? "no outcome"}`,
            observation.outcome === "Canceled" ? EXIT_TIMEOUT : EXIT_OPERATION,
            error?.retryable ?? false,
            { task_id: taskId }
          );
        }
        return observation.data;
      }
      const remaining = (ctx.deadline ?? Date.now()) - Date.now();
      if (remaining <= 0) {
        throw new ToolError(
          "TIMEOUT",
          `timed out waiting for task ${taskId}`,
          EXIT_TIMEOUT,
          true,
          { task_id: taskId }
        );
      }
      const interval = Math.min(pollIntervalMs, remaining);
      if (reader)
        await reader.pullEvent(interval);
      else
        await sleep(interval, ctx.signal);
    }
  } finally {
    await reader?.close().catch(() => void 0);
  }
}
async function observeTask(ctx, taskId) {
  const response = await ctx.clients.call(
    TASK_MANAGER_SERVICE,
    "get_task",
    { task_id: taskId },
    rpcOptions$1(ctx)
  );
  const envelope = expectObject$2(response, "TaskManager get_task response");
  const task = expectObject$2(envelope.task ?? envelope, "TaskManager task");
  const phase = expectString$1(task.phase, "task.phase");
  const outcome = optionalString$2(task.outcome);
  const taskError = isObject$1(task.error) ? task.error : void 0;
  return {
    revision: typeof task.revision === "number" ? task.revision : void 0,
    phase,
    outcome,
    message: optionalString$2(task.message),
    error: taskError ? {
      code: optionalString$2(taskError.code),
      message: optionalString$2(taskError.message),
      retryable: typeof taskError.retryable === "boolean" ? taskError.retryable : void 0,
      details: isObject$1(taskError.detail) ? taskError.detail : void 0
    } : void 0,
    progress: task.progress,
    data: task
  };
}
function rpcOptions$1(ctx) {
  return {
    traceId: ctx.traceId,
    timeoutMs: Math.max(1, (ctx.deadline ?? Date.now()) - Date.now()),
    signal: ctx.signal
  };
}
function normalizeTaskErrorCode(code, outcome) {
  if (code)
    return code.trim().replaceAll(/[^A-Za-z0-9]+/g, "_").toUpperCase();
  return outcome === "Canceled" ? "CANCELED" : "TASK_FAILED";
}
function optionalString$2(value) {
  return typeof value === "string" ? value : void 0;
}
function expectString$1(value, label) {
  if (typeof value !== "string" || !value) {
    throw new ToolError("INVALID_SERVICE_RESPONSE", `${label} must be a string`, 9);
  }
  return value;
}
function isObject$1(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function expectObject$2(value, label) {
  if (!isObject$1(value)) {
    throw new ToolError("INVALID_SERVICE_RESPONSE", `${label} must be an object`, 9);
  }
  return value;
}
function abortableSleep$2(milliseconds, signal) {
  if (signal.aborted) {
    return Promise.reject(new ToolError("CANCELED", "operation canceled", EXIT_TIMEOUT));
  }
  return new Promise((resolve2, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve2();
    }, milliseconds);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ToolError("CANCELED", "operation canceled", EXIT_TIMEOUT));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
const isAbsolute = (path) => getHost().path.isAbsolute(path);
const resolve = (...parts) => getHost().path.resolve(...parts);
const CONTROL_PANEL_SERVICE = "control-panel";
const PLAN_SCHEMA_VERSION = 4;
const STAGING_RELEASE_TIMEOUT_MS = 5e3;
const ZIP_LOCAL_MAGIC = [80, 75, 3, 4];
const OBJECT_OUTPUT$f = { type: "object", additionalProperties: true };
const INSTALL_POLICIES = [
  "strict-public",
  "normal",
  "trusted-share",
  "local-developer",
  "system-internal"
];
const INSPECTION_CORE_KEYS = ["schema_version", "plan", "resolution_status", "status"];
function createAppModule(dependencies = {}) {
  const commands = [
    fetchCommand(dependencies),
    listCommand$4(),
    getCommand$3(),
    installCommand$1(dependencies),
    upgradeCommand(dependencies),
    uninstallCommand(dependencies),
    cancelCommand$1(),
    lifecycleCommand("start", "Start an installed App"),
    lifecycleCommand("stop", "Stop an installed App"),
    restartCommand(),
    statusCommand$1(),
    rollbackCommand(dependencies),
    reconfigureCommand(dependencies),
    publishCommand(dependencies),
    publishedCommand(),
    unpublishCommand()
  ];
  return {
    name: "app",
    summary: "Inspect, install, upgrade, and control Apps",
    commands: commands.map((command2) => {
      const handler = command2.handler;
      return {
        ...command2,
        handler: async (ctx, input) => sanitizeAppOutput(await handler(ctx, input))
      };
    })
  };
}
function cancelCommand$1() {
  return {
    verb: "cancel",
    summary: "Cancel an installation or upgrade task and release its App mutation",
    positionals: [{ name: "task_id", description: "Installation Task ID", required: true }],
    options: [{
      name: "force",
      description: "Defer staging cleanup after cancellation",
      type: "boolean"
    }],
    inputSchema: {
      type: "object",
      properties: { task_id: { type: "string", minLength: 1 }, force: { type: "boolean" } },
      required: ["task_id"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$f,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos app cancel t-0123456789abcdef0123456789abcdef --force"],
    handler: async (ctx, input) => await callControl(ctx, "apps.install.cancel", {
      task_id: expectString(input, "task_id"),
      force: input.force === true
    })
  };
}
function fetchCommand(dependencies) {
  return {
    verb: "fetch",
    summary: "Inspect an App source and optionally write a fresh-install plan",
    positionals: [
      {
        name: "source",
        description: "Catalog name/DID, local PIKG path, or HTTP(S) URL",
        required: false
      }
    ],
    options: sourceOptions([
      { name: "plan", description: "Write the v4 InstallPlan to this JSON file", type: "string" },
      ownerOption(),
      policyOption()
    ]),
    inputSchema: sourceInputSchema({
      plan: { type: "string", minLength: 1 },
      owner_user_id: { type: "string", minLength: 1 },
      policy: { type: "string", enum: [...INSTALL_POLICIES] },
      target: { type: "object", additionalProperties: true },
      install_params: { type: "object", additionalProperties: true }
    }),
    outputSchema: OBJECT_OUTPUT$f,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: [
      "buckyos app fetch did:bns:app1.alice",
      "buckyos app fetch ./demo-0.1.0.pikg --plan ./demo.install-plan.json"
    ],
    handler: async (ctx, input) => await fetchApp(ctx, input, dependencies)
  };
}
function listCommand$4() {
  return {
    verb: "list",
    summary: "List visible installed Apps",
    inputSchema: emptyInputSchema(),
    outputSchema: OBJECT_OUTPUT$f,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos app list"],
    handler: async (ctx) => await callControl(ctx, "apps.list", {})
  };
}
function getCommand$3() {
  return selectorCommand({
    verb: "get",
    summary: "Get installation and runtime details for one App",
    access: "read",
    asyncMode: "sync",
    handler: async (ctx, input) => {
      const selector = normalizeAppSelector(expectString(input, "app_name"));
      const [details, status] = await Promise.all([
        callControl(ctx, "apps.details", { selector }),
        callControl(ctx, "apps.status", { selector })
      ]);
      return { details, status };
    }
  });
}
function installCommand$1(dependencies) {
  return {
    verb: "install",
    summary: "Install from a v4 plan or upgrade an existing App from a source",
    positionals: [
      {
        name: "source",
        description: "Catalog name/DID, local PIKG path, or HTTP(S) URL",
        required: false
      }
    ],
    options: sourceOptions([
      { name: "plan", description: "Fresh-install v4 InstallPlan JSON file", type: "string" },
      {
        name: "dry-run",
        property: "dry_run",
        description: "Preflight and print without submitting",
        type: "boolean"
      },
      {
        name: "no-wait",
        property: "no_wait",
        description: "Return immediately after task creation",
        type: "boolean"
      },
      grantNewPermissionsOption(),
      policyOption()
    ]),
    inputSchema: sourceInputSchema({
      plan: { type: "string", minLength: 1 },
      dry_run: { type: "boolean" },
      no_wait: { type: "boolean" },
      grant_new_permissions: { type: "boolean" },
      install_params: { type: "object", additionalProperties: true },
      policy: { type: "string", enum: [...INSTALL_POLICIES] }
    }),
    outputSchema: OBJECT_OUTPUT$f,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "either",
    requiresSession: true,
    examples: [
      "buckyos app install did:bns:app1.alice --plan ./app1.install-plan.json",
      "buckyos --yes app install https://example.com/app1-1.2.0.pikg",
      "buckyos app install ./controls-1.0.0.pikg",
      "buckyos app install ./app1-1.3.0.pikg --grant-new-permissions"
    ],
    handler: async (ctx, input) => await installApp(ctx, input, dependencies)
  };
}
function upgradeCommand(dependencies) {
  return {
    verb: "upgrade",
    summary: "Check and apply Catalog upgrades",
    positionals: [
      { name: "app_name", description: "Installed App name or DID; omit for all", required: false }
    ],
    options: [
      {
        name: "dry-run",
        property: "dry_run",
        description: "Only show the upgrade preflight",
        type: "boolean"
      },
      {
        name: "no-wait",
        property: "no_wait",
        description: "Return immediately after task creation",
        type: "boolean"
      },
      grantNewPermissionsOption(),
      policyOption()
    ],
    inputSchema: {
      type: "object",
      properties: {
        app_name: { type: "string", minLength: 1 },
        dry_run: { type: "boolean" },
        no_wait: { type: "boolean" },
        grant_new_permissions: { type: "boolean" },
        install_params: { type: "object", additionalProperties: true },
        policy: { type: "string", enum: [...INSTALL_POLICIES] }
      },
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$f,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "either",
    requiresSession: true,
    examples: ["buckyos app upgrade", "buckyos --yes app upgrade did:bns:app1.alice"],
    handler: async (ctx, input) => await upgradeApps(ctx, input, dependencies)
  };
}
function uninstallCommand(dependencies) {
  return {
    ...selectorCommand({
      verb: "uninstall",
      summary: "Uninstall an App and explicitly retain or delete its managed data",
      access: "destructive",
      asyncMode: "task",
      handler: async (ctx, input) => await uninstallApp(ctx, input, dependencies)
    }),
    options: [
      {
        name: "data",
        description: "Managed data disposition",
        type: "string",
        required: true,
        enum: ["retain", "delete"]
      },
      {
        name: "dry-run",
        property: "dry_run",
        description: "Only show the uninstall preflight",
        type: "boolean"
      },
      {
        name: "no-wait",
        property: "no_wait",
        description: "Return immediately after task creation",
        type: "boolean"
      }
    ],
    inputSchema: {
      type: "object",
      properties: {
        app_name: { type: "string", minLength: 1 },
        data: { type: "string", enum: ["retain", "delete"] },
        dry_run: { type: "boolean" },
        no_wait: { type: "boolean" }
      },
      required: ["app_name", "data"],
      additionalProperties: false
    },
    examples: ["buckyos app uninstall app1 --data retain"]
  };
}
function lifecycleCommand(verb, summary2) {
  return {
    ...selectorCommand({
      verb,
      summary: summary2,
      access: "write",
      asyncMode: verb === "start" ? "task" : "either",
      handler: async (ctx, input) => await mutateLifecycle(ctx, input, verb)
    }),
    options: [
      {
        name: "no-wait",
        property: "no_wait",
        description: "Return immediately after task creation",
        type: "boolean"
      }
    ],
    inputSchema: {
      type: "object",
      properties: {
        app_name: { type: "string", minLength: 1 },
        no_wait: { type: "boolean" }
      },
      required: ["app_name"],
      additionalProperties: false
    }
  };
}
function restartCommand() {
  return {
    ...selectorCommand({
      verb: "restart",
      summary: "Recreate the runtime instances for an installed App",
      access: "write",
      asyncMode: "task",
      handler: async (ctx, input) => await mutateLifecycle(ctx, input, "restart")
    }),
    options: [
      {
        name: "strategy",
        description: "Restart strategy; rolling is currently unsupported",
        type: "string",
        enum: ["recreate", "rolling"]
      },
      {
        name: "no-wait",
        property: "no_wait",
        description: "Return immediately after task creation",
        type: "boolean"
      }
    ],
    inputSchema: {
      type: "object",
      properties: {
        app_name: { type: "string", minLength: 1 },
        strategy: { type: "string", enum: ["recreate", "rolling"] },
        no_wait: { type: "boolean" }
      },
      required: ["app_name"],
      additionalProperties: false
    },
    examples: ["buckyos app restart app1"]
  };
}
function appStatus(status, webHosts, table) {
  const result = expectObject$1(status, "apps.status response");
  const upgrade = isObject(result.rdb_upgrade) ? result.rdb_upgrade : void 0;
  const migrating = upgrade?.phase === "serving" && Array.isArray(upgrade.sources) && upgrade.sources.length > 0;
  if (upgrade && table) {
    return {
      app_instance_id: result.app_instance_id,
      target_version: result.app_version ?? upgrade.targetVersion,
      active_version: upgrade.activeVersion ?? null,
      serving_version: result.serving_version ?? null,
      phase: migrating ? result.serving_version ? "serving (migrating)" : "migration pending" : upgrade.phase,
      progress: Array.isArray(upgrade.progress) ? JSON.stringify(upgrade.progress) : upgrade.progress,
      retained_bytes: upgrade.retainedBytes,
      readiness: result.readiness,
      config_published: isObject(result.deployment) ? result.deployment.config_published : void 0,
      actions: Array.isArray(result.available_actions) ? result.available_actions.join(", ") : void 0,
      error: upgrade.error
    };
  }
  return {
    ...result,
    ...upgrade ? { migrating } : {},
    web_hosts: Array.isArray(webHosts) ? webHosts : []
  };
}
function statusCommand$1() {
  return {
    verb: "status",
    summary: "Show published and active versions, readiness, RDB migration progress and retained bytes",
    positionals: [
      { name: "app_name", description: "Installed App name or DID; omit for all", required: false }
    ],
    inputSchema: {
      type: "object",
      properties: { app_name: { type: "string", minLength: 1 } },
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$f,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos app status", "buckyos app status did:bns:app1.alice"],
    handler: async (ctx, input) => {
      if (typeof input.app_name === "string") {
        const selector = normalizeAppSelector(input.app_name);
        const [status, details] = await Promise.all([
          callControl(ctx, "apps.status", { selector }),
          callControl(ctx, "apps.details", { selector })
        ]);
        const detailObject = expectObject$1(details, "apps.details response");
        const summary2 = expectObject$1(detailObject.summary, "apps.details summary");
        return appStatus(status, summary2.web_hosts, ctx.output.format === "table");
      }
      const listed = expectObject$1(await callControl(ctx, "apps.list", {}), "apps.list response");
      const apps = Array.isArray(listed.apps) ? listed.apps : [];
      const items = await Promise.all(apps.map(async (item) => {
        const app = expectObject$1(item, "apps.list item");
        const selector = expectString(app, "app_instance_id");
        return appStatus(
          await callControl(ctx, "apps.status", { selector }),
          app.web_hosts,
          ctx.output.format === "table"
        );
      }));
      return { total: items.length, items };
    }
  };
}
function publishCommand(dependencies) {
  return {
    verb: "publish",
    summary: "Put a .pikg of yours on this Zone's shelf (its Repo) and publish its App DID",
    description: "Uploads the package to staging and calls control-panel apps.shelf.publish: the Repo stores it as your own (local) content, with you as the publisher. Any package type. Needs a Zone administrator. When the App DID is a child name of this Zone (did:bns:<app>.<zone>) and the AppDoc's owner is the Zone, the App DID is published as well, signed by this Zone's OOD: other Zones can then check who published a copy of the package they are given. `did` in the result says whether it was published and, if not, why (not_in_zone, owner_mismatch, older_than_published, conflicts_with_published, exp_not_standard: rebuild with `buckyos pikg build`, signer_unavailable, write_failed: publish again). The App DID only moves to a later version; other Zones see a change within about a minute. It does not offer the package's content to other Zones.",
    positionals: [{ name: "pikg", description: "Local .pikg file" }],
    inputSchema: {
      type: "object",
      properties: { pikg: { type: "string", minLength: 1 } },
      required: ["pikg"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$f,
    resultSchemaVersion: 2,
    access: { mode: "fixed", level: "write" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos app publish ./demo-web-1.0.0.pikg"],
    handler: async (ctx, input) => {
      const source = await prepareSource(
        ctx,
        { pikg: expectString(input, "pikg") },
        "inspect",
        dependencies
      );
      if (source.kind === "catalog")
        throw new UsageError("INVALID_PIKG_SOURCE", "not a local PIKG");
      try {
        const result = expectObject$1(
          await callControl(ctx, "apps.shelf.publish", { staging_handle: source.staging.handle }),
          "apps.shelf.publish response"
        );
        const { ok: _ok, ...published } = result;
        return published;
      } finally {
        await releaseStaging(ctx, source);
      }
    }
  };
}
function publishedCommand() {
  return {
    verb: "published",
    summary: "List the packages on this Zone's shelf (`did_current`: the version the published App DID names)",
    options: [
      {
        name: "all",
        description: "Every publisher's packages, not only yours",
        type: "boolean"
      }
    ],
    inputSchema: {
      type: "object",
      properties: { all: { type: "boolean" } },
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$f,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos app published", "buckyos app published --all"],
    handler: async (ctx, input) => expectObject$1(
      await callControl(ctx, "apps.shelf.list", { mine: input.all !== true }),
      "apps.shelf.list response"
    )
  };
}
function unpublishCommand() {
  return {
    verb: "unpublish",
    summary: "Take a package off this Zone's shelf (installed copies are not affected)",
    positionals: [
      {
        name: "package",
        description: "Content id from `app published`, or <app_id>@<version>"
      }
    ],
    inputSchema: {
      type: "object",
      properties: { package: { type: "string", minLength: 1 } },
      required: ["package"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$f,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "sync",
    requiresSession: true,
    examples: [
      "buckyos app unpublish demo-web.alice.bns.did@1.0.0",
      "buckyos app unpublish cyfile:1220…"
    ],
    handler: async (ctx, input) => {
      const target = expectString(input, "package");
      const at = target.lastIndexOf("@");
      const params = target.includes(":") || at <= 0 ? { content_id: target } : { app_id: target.slice(0, at), version: target.slice(at + 1) };
      await confirmChange(ctx, "unpublish", params);
      return expectObject$1(
        await callControl(ctx, "apps.shelf.unpublish", params),
        "apps.shelf.unpublish response"
      );
    }
  };
}
function rollbackCommand(dependencies) {
  return {
    verb: "rollback",
    summary: "Go back to the version the last upgrade replaced (data is not rolled back)",
    positionals: [{ name: "app_name", description: "Installed App name, DID or AppInstanceId" }],
    options: [
      {
        name: "dry-run",
        property: "dry_run",
        description: "Only show the rollback plan",
        type: "boolean"
      },
      {
        name: "no-wait",
        property: "no_wait",
        description: "Return immediately after task creation",
        type: "boolean"
      }
    ],
    inputSchema: {
      type: "object",
      properties: {
        app_name: { type: "string", minLength: 1 },
        dry_run: { type: "boolean" },
        no_wait: { type: "boolean" }
      },
      required: ["app_name"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$f,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "either",
    requiresSession: true,
    examples: ["buckyos app rollback demo-web"],
    handler: async (ctx, input) => await planThenSubmit(ctx, input, "apps.rollback", "rollback", {}, dependencies)
  };
}
function reconfigureCommand(dependencies) {
  return {
    verb: "reconfigure",
    summary: "Change the parameters an installed App was installed with (same version)",
    description: "Calls apps.reconfigure: the installed AppDoc with new install_params becomes a new spec generation, inspected and confirmed like an upgrade. Give the complete install_params (start from `app get` / `app fetch`), e.g. with --input.",
    positionals: [{ name: "app_name", description: "Installed App name, DID or AppInstanceId" }],
    options: [
      {
        name: "dry-run",
        property: "dry_run",
        description: "Only show the new plan",
        type: "boolean"
      },
      {
        name: "no-wait",
        property: "no_wait",
        description: "Return immediately after task creation",
        type: "boolean"
      }
    ],
    inputSchema: {
      type: "object",
      properties: {
        app_name: { type: "string", minLength: 1 },
        install_params: { type: "object", additionalProperties: true },
        dry_run: { type: "boolean" },
        no_wait: { type: "boolean" }
      },
      required: ["app_name", "install_params"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$f,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "either",
    requiresSession: true,
    examples: [
      `buckyos app reconfigure demo-web --input '{"install_params":{"auto_start":false}}'`
    ],
    handler: async (ctx, input) => await planThenSubmit(
      ctx,
      input,
      "apps.reconfigure",
      "reconfigure",
      { install_params: expectObject$1(input.install_params, "install_params") },
      dependencies
    )
  };
}
async function planThenSubmit(ctx, input, method, action, extra, dependencies) {
  rejectDryRunNoWait(input);
  const selector = normalizeAppSelector(expectString(input, "app_name"));
  const planned = expectObject$1(
    await callControl(ctx, method, { selector, ...extra }),
    `${method} response`
  );
  const inspection = expectInspection(planned);
  const summary2 = {
    ...confirmationSummary(inspection),
    ...isObject(planned.rollback) ? { rollback: planned.rollback } : {}
  };
  if (input.dry_run === true)
    return { action: "dry_run", preflight: summary2 };
  assertNotBlocked(inspection);
  await confirmChange(ctx, action, summary2);
  const submitted = expectObject$1(
    await callControl(ctx, method, {
      selector,
      ...extra,
      plan: inspection.plan,
      approved_plan_fingerprint: expectString(inspection.plan, "plan_fingerprint"),
      idempotency_key: idempotencyKey(ctx)
    }),
    `${method} response`
  );
  if (submitted.task_id === null || submitted.action === "satisfied")
    return submitted;
  const taskId = expectString(submitted, "task_id");
  if (input.no_wait === true)
    return submitted;
  const status = await waitForTask(ctx, taskId, {
    observe: observeInstallTask,
    sleep: dependencies.sleep
  });
  return { ...submitted, status };
}
async function fetchApp(ctx, input, dependencies) {
  const source = await prepareSource(ctx, input, "inspect", dependencies);
  try {
    let inspection = await inspectSource(ctx, source, input);
    const planPathInput = optionalString$1(input.plan);
    let planPath;
    if (planPathInput) {
      inspection = await finalizePlanChoices(ctx, source, input, inspection);
      const plan = inspection.plan;
      assertPortablePlan(plan);
      planPath = resolveFromCwd(ctx, planPathInput);
      await writePlanFile(ctx, planPath, plan);
    }
    return {
      source: sourceSummary(source),
      app: inspection.plan.app,
      source_identity: inspection.plan.source_identity,
      resolution: inspection.resolution_status,
      status: inspection.status,
      preflight: preflightOf(inspection),
      plan_path: planPath ?? null,
      plan_fingerprint: planPath ? inspection.plan.plan_fingerprint : null
    };
  } finally {
    await releaseStaging(ctx, source);
  }
}
async function installApp(ctx, input, dependencies) {
  rejectDryRunNoWait(input);
  const submittedPlan = optionalString$1(input.plan) ? await readPlanFile(resolveFromCwd(ctx, String(input.plan))) : void 0;
  const source = await prepareSource(ctx, input, "install", dependencies);
  let keepStaging = false;
  try {
    let inspection = submittedPlan ? await recomputePlan(ctx, source, input, submittedPlan) : await inspectSource(ctx, source, input);
    verifyPikgBinding(source, submittedPlan ?? inspection.plan);
    const kind = landingKind(inspection);
    if (kind === "ext_tools") {
      throw new ToolError(
        "EXT_TOOLS_NOT_AN_APP",
        "an extension tool package is not installed as an App: import it with `buckyos ext-tools import <pikg>`, then enable it"
      );
    }
    if (kind === "agent_skills") {
      throw new ToolError(
        "SKILLS_NOT_AN_APP",
        "a skill package is installed on one Agent: use `buckyos skill install <pikg> --agent <agent_id>`"
      );
    }
    const library = kind === "agent_template" || kind === "aiws";
    const app = expectObject$1(inspection.plan.app, "inspection.plan.app");
    const appDid = expectString(app, "did");
    const plannedOwner = submittedPlan ? expectString(submittedPlan, "owner_user_id") : void 0;
    const installed = library ? void 0 : await findInstalled(ctx, appDid, plannedOwner);
    if (submittedPlan && installed) {
      throw new ToolError(
        "PLAN_NOT_APPLICABLE",
        "a fresh-install plan cannot be applied over an installed App"
      );
    }
    if (!submittedPlan && !installed && !library) {
      throw new ToolError(
        "PLAN_REQUIRED",
        `App is not installed; run app fetch ${source.display} --plan <path> first`
      );
    }
    if (submittedPlan) {
      assertPlanMatchesInspection(submittedPlan, inspection);
    } else if (installed) {
      const scope = installedScope(installed);
      inspection = await inspectSource(ctx, source, input, { ...scope, action: "upgrade" });
      verifyPikgBinding(source, inspection.plan);
      if (input.grant_new_permissions === true) {
        inspection = await grantNewPermissions(ctx, source, input, inspection);
      }
    }
    if (input.dry_run === true) {
      return {
        action: "dry_run",
        source: sourceSummary(source),
        plan: inspection.plan,
        status: inspection.status,
        preflight: preflightOf(inspection)
      };
    }
    if (planUse(inspection.plan) === "SATISFIED") {
      return satisfiedResult(inspection);
    }
    assertNotBlocked(inspection);
    await confirmChange(ctx, "install", confirmationSummary(inspection));
    const params = {
      ...sourceRpcParams(source),
      ...planScopeAndOptions(inspection.plan),
      options: installOptions(input),
      plan: submittedPlan ?? inspection.plan,
      approved_plan_fingerprint: expectString(inspection.plan, "plan_fingerprint"),
      idempotency_key: idempotencyKey(ctx)
    };
    const submitted = expectObject$1(
      await callControl(ctx, "apps.submit", params),
      "apps.submit response"
    );
    if (submitted.action === "satisfied" || submitted.task_id === null) {
      return submitted;
    }
    const taskId = expectString(submitted, "task_id");
    keepStaging = true;
    if (input.no_wait === true)
      return submitted;
    try {
      const status = await waitForTask(ctx, taskId, {
        observe: observeInstallTask,
        sleep: dependencies.sleep
      });
      return { ...submitted, status };
    } finally {
      keepStaging = false;
    }
  } finally {
    if (!keepStaging)
      await releaseStaging(ctx, source);
  }
}
async function upgradeApps(ctx, input, dependencies) {
  rejectDryRunNoWait(input);
  const selector = typeof input.app_name === "string" ? normalizeAppSelector(input.app_name) : void 0;
  const check = expectObject$1(
    await callControl(ctx, "apps.upgrade.check", selector ? { selector } : {}),
    "apps.upgrade.check response"
  );
  const items = Array.isArray(check.items) ? check.items : [];
  const actionable = items.filter((value) => {
    const item = isObject(value) ? value : {};
    return item.state === "UPDATE_AVAILABLE" || item.state === "PERMISSION_RECONFIRM_REQUIRED";
  });
  if (input.dry_run === true)
    return { action: "dry_run", check };
  if (actionable.length === 0)
    return { action: "satisfied", total: items.length, items };
  await confirmChange(ctx, "upgrade", {
    total: items.length,
    update_count: actionable.length,
    items
  });
  let submitted;
  let installTask = false;
  if (selector) {
    const item = expectObject$1(actionable[0], "upgrade item");
    const appDid = expectString(item, "app_did");
    const details = await findInstalled(ctx, appDid);
    if (!details)
      throw new ToolError("RESOURCE_NOT_FOUND", `App is not installed: ${appDid}`);
    const source = {
      kind: "catalog",
      display: appDid,
      serviceSource: { kind: "identifier", identifier: appDid }
    };
    let inspection = await inspectSource(ctx, source, input, {
      ...installedScope(details),
      action: "upgrade"
    });
    if (input.grant_new_permissions === true) {
      inspection = await grantNewPermissions(ctx, source, input, inspection);
    }
    assertNotBlocked(inspection);
    submitted = expectObject$1(
      await callControl(ctx, "apps.submit", {
        ...sourceRpcParams(source),
        ...planScopeAndOptions(inspection.plan),
        options: installOptions(input),
        plan: inspection.plan,
        approved_plan_fingerprint: expectString(inspection.plan, "plan_fingerprint"),
        idempotency_key: idempotencyKey(ctx)
      }),
      "apps.submit response"
    );
    installTask = submitted.task_id !== null;
  } else {
    submitted = expectObject$1(
      await callControl(ctx, "apps.upgrade", { idempotency_key: idempotencyKey(ctx) }),
      "apps.upgrade response"
    );
  }
  if (submitted.task_id === null || submitted.action === "satisfied")
    return submitted;
  const taskId = expectString(submitted, "task_id");
  if (input.no_wait === true)
    return submitted;
  const status = await waitForTask(ctx, taskId, {
    observe: installTask ? observeInstallTask : void 0,
    sleep: dependencies.sleep
  });
  return { ...submitted, status };
}
async function uninstallApp(ctx, input, dependencies) {
  rejectDryRunNoWait(input);
  const selector = normalizeAppSelector(expectString(input, "app_name"));
  const status = await callControl(ctx, "apps.status", { selector });
  const preflight = { action: "uninstall", data_disposition: input.data, status };
  if (input.dry_run === true)
    return { action: "dry_run", preflight };
  await confirmChange(ctx, "uninstall", preflight);
  const submitted = expectObject$1(
    await callControl(ctx, "apps.uninstall", {
      selector,
      data_disposition: input.data,
      idempotency_key: idempotencyKey(ctx)
    }),
    "apps.uninstall response"
  );
  const taskId = expectString(submitted, "task_id");
  if (input.no_wait === true)
    return submitted;
  const task = await waitForTask(ctx, taskId, { sleep: dependencies.sleep });
  return { ...submitted, status: task };
}
async function mutateLifecycle(ctx, input, verb) {
  if (input.strategy === "rolling") {
    throw new ToolError(
      "UNSUPPORTED_STRATEGY",
      "rolling restart is not supported by the current deployment strategy"
    );
  }
  const selector = normalizeAppSelector(expectString(input, "app_name"));
  const submitted = expectObject$1(
    await callControl(ctx, `apps.${verb}`, {
      selector,
      idempotency_key: idempotencyKey(ctx),
      ...verb === "restart" ? { restart_strategy: input.strategy ?? "recreate" } : {}
    }),
    `apps.${verb} response`
  );
  const taskId = expectString(submitted, "task_id");
  if (input.no_wait === true)
    return submitted;
  const task = await waitForTask(ctx, taskId);
  return { ...submitted, status: task };
}
async function stageLocalPikg(ctx, path) {
  const prepared = await prepareSource(ctx, { pikg: path }, "inspect", {});
  if (prepared.kind === "catalog")
    throw new UsageError("INVALID_PIKG_SOURCE", "not a local PIKG");
  return prepared.staging;
}
async function prepareSource(ctx, input, purpose, dependencies) {
  const classified = await classifySource(ctx, input);
  if (classified.kind === "catalog")
    return classified;
  const host2 = getHost();
  const localDirectory = localPikgDirectory(ctx);
  let directory;
  let localFileId;
  if (localDirectory) {
    try {
      await host2.mkdir(localDirectory, { recursive: true, mode: 448 });
      directory = localDirectory;
      localFileId = crypto.randomUUID().replaceAll("-", "");
    } catch (error) {
      if (!isHostError(error, "PermissionDenied") && !isHostError(error, "NotFound"))
        throw error;
    }
  }
  if (!localFileId) {
    await host2.mkdir(ctx.configStore.root, { recursive: true, mode: 448 });
    directory = await host2.makeTempDir({ dir: ctx.configStore.root, prefix: ".pikg-" });
  }
  let path = host2.path.join(directory, `${localFileId ?? "source"}.pikg`);
  const snapshotAt = (destination) => classified.kind === "url" ? downloadPikg(classified.url, destination, dependencies.download, ctx.signal) : readPikg(classified.path, destination, ctx.signal);
  try {
    let snapshot;
    try {
      snapshot = await snapshotAt(path);
    } catch (error) {
      if (!localFileId || !isHostError(error, "PermissionDenied"))
        throw error;
      await host2.remove(path).catch(() => {
      });
      localFileId = void 0;
      await host2.mkdir(ctx.configStore.root, { recursive: true, mode: 448 });
      directory = await host2.makeTempDir({ dir: ctx.configStore.root, prefix: ".pikg-" });
      path = host2.path.join(directory, "source.pikg");
      snapshot = await snapshotAt(path);
    }
    snapshot.localFileId = localFileId;
    const stage = dependencies.stagePikg ?? stagePikg;
    const metadata = await stage(ctx, snapshot, purpose);
    if (metadata.schema_version !== PLAN_SCHEMA_VERSION) {
      throw new ToolError("UNSUPPORTED_SCHEMA_VERSION", "staging returned a non-v4 schema");
    }
    if (metadata.pikg_digest !== snapshot.digest || metadata.size !== snapshot.size) {
      throw new ToolError(
        "PIKG_DIGEST_MISMATCH",
        "the staged PIKG does not match the client byte snapshot",
        EXIT_OPERATION,
        false,
        {
          expected_digest: snapshot.digest,
          staged_digest: metadata.pikg_digest,
          expected_size: snapshot.size,
          staged_size: metadata.size
        }
      );
    }
    if (metadata.purpose !== purpose) {
      throw new ToolError(
        "INVALID_SERVICE_RESPONSE",
        "staging purpose does not match the request",
        9
      );
    }
    return {
      kind: snapshot.kind,
      display: snapshot.display,
      snapshot,
      staging: metadata,
      serviceSource: { kind: "local_pikg", staging_handle: metadata.handle }
    };
  } finally {
    await host2.remove(localFileId ? path : directory, { recursive: !localFileId }).catch(() => {
    });
  }
}
async function classifySource(ctx, input) {
  const positional = optionalString$1(input.source);
  const pikg2 = optionalString$1(input.pikg);
  if (positional && pikg2) {
    throw new UsageError("ARGUMENT_CONFLICT", "<source> and --pikg are mutually exclusive");
  }
  const raw = pikg2 ?? positional;
  if (!raw)
    throw new UsageError("MISSING_ARGUMENT", "source or --pikg is required");
  const forced = pikg2 ? "pikg" : optionalString$1(input.from);
  if (pikg2 && forced && forced !== "pikg") {
    throw new UsageError("ARGUMENT_CONFLICT", "--pikg conflicts with --from");
  }
  if (forced === "url")
    return { kind: "url", url: parsePikgUrl(raw) };
  if (forced === "pikg")
    return { kind: "pikg", path: resolveFromCwd(ctx, raw) };
  if (forced === "catalog") {
    return {
      kind: "catalog",
      display: normalizeCatalogIdentifier(raw),
      serviceSource: { kind: "identifier", identifier: normalizeCatalogIdentifier(raw) }
    };
  }
  if (forced)
    throw new UsageError("INVALID_ARGUMENT", `invalid --from value: ${forced}`);
  if (/^https?:\/\//i.test(raw))
    return { kind: "url", url: parsePikgUrl(raw) };
  if (isDidSource(raw)) {
    const identifier2 = normalizeCatalogIdentifier(raw);
    return {
      kind: "catalog",
      display: identifier2,
      serviceSource: { kind: "identifier", identifier: identifier2 }
    };
  }
  const candidatePath = resolveFromCwd(ctx, raw);
  const stat2 = await tryLstat(candidatePath);
  if (stat2) {
    if (!stat2.isFile) {
      throw new UsageError("INVALID_PIKG_SOURCE", `PIKG source is not a regular file: ${raw}`);
    }
    return { kind: "pikg", path: candidatePath };
  }
  if (looksLikeLocalPath(raw)) {
    throw new UsageError("PIKG_NOT_FOUND", `PIKG source does not exist: ${raw}`);
  }
  const identifier = normalizeCatalogIdentifier(raw);
  return {
    kind: "catalog",
    display: identifier,
    serviceSource: { kind: "identifier", identifier }
  };
}
function localPikgDirectory(ctx) {
  const root = getHost().policy.buckyosRoot;
  const hostname = new URL(ctx.connection.endpoint).hostname;
  if (!root || !["localhost", "127.0.0.1", "[::1]"].includes(hostname))
    return void 0;
  return getHost().path.join(root, "cache", "control_panel", "pikg_staging", "incoming");
}
async function* fileChunks(file, size) {
  const buffer = new Uint8Array(size);
  while (true) {
    let used = 0;
    while (used < buffer.length) {
      const read2 = await file.read(buffer.subarray(used));
      if (read2 === null)
        break;
      if (read2 === 0)
        throw new UsageError("PIKG_READ_FAILED", "PIKG read made no progress");
      used += read2;
    }
    if (used === 0)
      break;
    yield buffer.subarray(0, used);
  }
}
async function writePikgSnapshot(path, chunks, signal) {
  const output = await getHost().open(path, { write: true, createNew: true, mode: 384 });
  const hash = getHost().createHash("sha256");
  const magic = new Uint8Array(ZIP_LOCAL_MAGIC.length);
  let size = 0;
  try {
    for await (const chunk of chunks) {
      signal.throwIfAborted();
      if (size < magic.length)
        magic.set(chunk.subarray(0, magic.length - size), size);
      hash.update(chunk);
      size += chunk.length;
      if (!Number.isSafeInteger(size))
        throw new UsageError("PIKG_TOO_LARGE", "PIKG is too large");
      let offset = 0;
      while (offset < chunk.length) {
        const written = await output.write(chunk.subarray(offset));
        if (written === 0)
          throw new UsageError("PIKG_WRITE_FAILED", "PIKG write made no progress");
        offset += written;
      }
    }
    validatePikgSnapshot(magic.subarray(0, Math.min(size, magic.length)));
    await output.sync();
    return { path, size, digest: hash.digestHex() };
  } finally {
    await output.close();
  }
}
async function readPikg(source, destination, signal) {
  let file;
  try {
    file = await getHost().open(source, { read: true });
  } catch (error) {
    throw new UsageError("PIKG_READ_FAILED", `failed to open PIKG: ${errorMessage(error)}`);
  }
  try {
    const before = await file.stat();
    if (!before.isFile)
      throw new UsageError("INVALID_PIKG_SOURCE", "PIKG source is not a file");
    const snapshot = await writePikgSnapshot(destination, fileChunks(file, 256 * 1024), signal);
    const after = await file.stat();
    if (snapshot.size !== before.size || before.size !== after.size || before.mtime?.getTime() !== after.mtime?.getTime()) {
      throw new UsageError("PIKG_READ_FAILED", "PIKG changed while being read");
    }
    return { kind: "pikg", display: source, ...snapshot };
  } finally {
    await file.close();
  }
}
async function downloadPikg(url, destination, downloader, signal) {
  let chunks;
  try {
    chunks = downloader ? [await downloader(url, signal)] : await defaultDownload(url, signal);
    const snapshot = await writePikgSnapshot(destination, chunks, signal);
    return { kind: "url", display: safeUrl(url), ...snapshot };
  } catch (error) {
    if (error instanceof ToolError || isHostError(error, "PermissionDenied"))
      throw error;
    signal.throwIfAborted();
    throw new ToolError(
      "PIKG_DOWNLOAD_FAILED",
      `failed to download PIKG: ${errorMessage(error)}`,
      5,
      true
    );
  } finally {
    if (chunks instanceof ReadableStream && !chunks.locked)
      await chunks.cancel().catch(() => {
      });
  }
}
async function defaultDownload(url, signal) {
  const response = await fetch(url, { method: "GET", redirect: "follow", signal });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new ToolError(
      "PIKG_DOWNLOAD_FAILED",
      `PIKG download returned HTTP ${response.status}`,
      5,
      response.status >= 500
    );
  }
  return response.body;
}
async function stagePikg(ctx, snapshot, purpose) {
  const identity = {
    pikg_digest: snapshot.digest,
    size: snapshot.size,
    purpose,
    source: { kind: "cli" }
  };
  if (snapshot.localFileId) {
    try {
      const value2 = expectObject$1(
        await callControl(ctx, "apps.staging.finalize", {
          ...identity,
          local_file_id: snapshot.localFileId
        }),
        "apps.staging.finalize response"
      );
      return parseStagingMetadata(value2);
    } catch (error) {
      if (!errorMessage(error).includes("LOCAL_PIKG_UNAVAILABLE"))
        throw error;
    }
  }
  const session = ctx.session;
  if (!session)
    throw new ToolError("AUTH_REQUIRED", "authenticated session is required", 3);
  const proxy = ndm_proxy.createNdmProxyClient({
    endpoint: gatewayOrigin$3(ctx.connection.endpoint),
    sessionToken: null,
    // an upload outlives a short session: every request takes the token of its time
    fetcher: async (request, init) => {
      const headers = new Headers(init?.headers);
      headers.set("Authorization", `Bearer ${(await session.ensureValid()).token}`);
      return await fetch(normalizeNdmRequestUrl(request), { ...init, headers, signal: ctx.signal });
    }
  });
  let fileObjectId;
  try {
    const file = await getHost().open(snapshot.path, { read: true });
    const chunks = new ndn.SimpleChunkList();
    const hash = getHost().createHash("sha256");
    try {
      for await (const bytes of fileChunks(file, 32 * 1024 * 1024)) {
        ctx.signal.throwIfAborted();
        hash.update(bytes);
        const chunk = ndn.ChunkId.fromMix256Result(bytes.length, ndn.sha256Bytes(bytes));
        await proxy.putChunk(chunk.toString(), bytes);
        chunks.appendChunk(chunk);
      }
    } finally {
      await file.close();
    }
    if (chunks.total_size !== snapshot.size || hash.digestHex() !== snapshot.digest) {
      throw new ToolError("PIKG_DIGEST_MISMATCH", "PIKG snapshot changed during upload");
    }
    let content = chunks.body[0].toString();
    if (chunks.body.length > 1) {
      const [id2, body2] = chunks.genObjId();
      await proxy.putObject({ obj_id: id2.toString(), obj_data: body2 });
      content = id2.toString();
    }
    const fileObject = new ndn.FileObject(`${snapshot.digest}.pikg`, snapshot.size, content);
    const [id, body] = fileObject.genObjId();
    await proxy.putObject({ obj_id: id.toString(), obj_data: body });
    fileObjectId = id.toString();
  } catch (error) {
    if (error instanceof ToolError)
      throw error;
    ctx.signal.throwIfAborted();
    throw new ToolError(
      "PIKG_UPLOAD_FAILED",
      `failed to upload PIKG: ${errorMessage(error)}`,
      5,
      true
    );
  }
  const value = expectObject$1(
    await callControl(ctx, "apps.staging.finalize", {
      ...identity,
      source_obj_id: fileObjectId
    }),
    "apps.staging.finalize response"
  );
  return parseStagingMetadata(value);
}
function parseStagingMetadata(value) {
  const metadata = {
    schema_version: expectNumber(value, "schema_version"),
    handle: expectString(value, "handle"),
    pikg_digest: expectString(value, "pikg_digest"),
    size: expectNumber(value, "size"),
    purpose: expectString(value, "purpose"),
    expires_at: optionalNumber(value.expires_at)
  };
  if (value.content_obj_id !== void 0 && value.content_obj_id !== null) {
    metadata.content_obj_id = expectString(value, "content_obj_id");
  }
  return metadata;
}
function normalizeNdmRequestUrl(request) {
  if (typeof request === "string") {
    return request.replaceAll("%3A", ":").replaceAll("%3a", ":");
  }
  if (request instanceof URL) {
    return new URL(request.toString().replaceAll("%3A", ":").replaceAll("%3a", ":"));
  }
  return request;
}
async function inspectSource(ctx, source, input, overrides = {}) {
  const result = await callControl(ctx, "apps.inspect", {
    ...sourceRpcParams(source),
    ...scopeAndChoiceParams(input),
    ...overrides,
    options: installOptions(input)
  });
  return expectInspection(result);
}
async function recomputePlan(ctx, source, input, plan, overrides = {}) {
  return expectInspection(
    await callControl(ctx, "apps.plan.recompute", {
      ...sourceRpcParams(source),
      ...planScopeAndOptions(plan),
      ...overrides,
      plan,
      options: installOptions(input)
    })
  );
}
async function finalizePlanChoices(ctx, source, input, initial) {
  let inspection = initial;
  const configReady = readinessValue(inspection, "config") === "READY";
  if (ctx.config.nonInteractive) {
    if (!configReady && input.target === void 0 && input.install_params === void 0) {
      throw new ToolError(
        "PLAN_INPUT_REQUIRED",
        "Installer defaults do not form a complete install plan; provide target/install_params with --input"
      );
    }
    return inspection;
  }
  await ctx.io.stderr(`${JSON.stringify(confirmationSummary(inspection), null, 2)}
`);
  if (!ctx.io.inputIsTerminal || ctx.confirmed)
    return inspection;
  const answer = (await ctx.io.prompt("Accept default install plan? [Y/e/n] "))?.trim().toLowerCase();
  if (answer === "n" || answer === "no") {
    throw new ToolError(
      "CONFIRMATION_DECLINED",
      "install plan creation was declined",
      EXIT_PERMISSION
    );
  }
  if (answer === "e" || answer === "edit") {
    const raw = await ctx.io.prompt('Plan choices JSON ({"target":...,"install_params":...}): ');
    const choices = parsePlanChoices(raw);
    inspection = await recomputePlan(ctx, source, input, initial.plan, choices);
  }
  if (readinessValue(inspection, "config") !== "READY") {
    throw new ToolError(
      "PLAN_INPUT_REQUIRED",
      "the selected plan still has unresolved configuration requirements"
    );
  }
  return inspection;
}
async function findInstalled(ctx, appDid, ownerUserId) {
  try {
    return expectObject$1(
      await callControl(ctx, "apps.details", {
        selector: appDid,
        ...ownerUserId ? { owner_user_id: ownerUserId } : {}
      }),
      "apps.details response"
    );
  } catch (error) {
    if (error instanceof ToolError && error.code === "RESOURCE_NOT_FOUND")
      return void 0;
    throw error;
  }
}
async function observeInstallTask(ctx, taskId) {
  const status = expectObject$1(
    await callControl(ctx, "apps.install.status", { task_id: taskId }),
    "apps.install.status response"
  );
  const error = isObject(status.error) ? status.error : void 0;
  const sanitizedDetails = error && isObject(error.details) ? sanitizeAppOutput(error.details) : void 0;
  return {
    phase: expectString(status, "task_phase"),
    outcome: optionalString$1(status.task_outcome),
    message: installProgressMessage(status),
    error: error ? {
      code: optionalString$1(error.code),
      message: optionalString$1(error.message),
      retryable: typeof error.retryable === "boolean" ? error.retryable : void 0,
      details: isObject(sanitizedDetails) ? sanitizedDetails : void 0
    } : void 0,
    data: status
  };
}
async function confirmChange(ctx, action, summary2) {
  await ctx.io.stderr(`${JSON.stringify({ action, preflight: summary2 }, null, 2)}
`);
  if (ctx.confirmed)
    return;
  if (ctx.config.nonInteractive || !ctx.io.inputIsTerminal) {
    throw new ToolError(
      "CONFIRMATION_REQUIRED",
      `${action} requires --yes in non-interactive execution`,
      EXIT_PERMISSION
    );
  }
  const answer = (await ctx.io.prompt(`Proceed with app ${action}? [y/N] `))?.trim().toLowerCase();
  if (answer !== "y" && answer !== "yes") {
    throw new ToolError("CONFIRMATION_DECLINED", `${action} was declined`, EXIT_PERMISSION);
  }
}
async function callControl(ctx, method, params) {
  try {
    return await ctx.clients.call(CONTROL_PANEL_SERVICE, method, params, rpcOptions(ctx));
  } catch (error) {
    const refusal = normalizeAppServiceError(error);
    if (refusal.code !== "SUDO_REQUIRED")
      throw refusal;
    return await callWithSudo(ctx, method, params, refusal);
  }
}
async function callWithSudo(ctx, method, params, refusal) {
  if (ctx.config.nonInteractive || !ctx.io.inputIsTerminal || !ctx.clients.callWithToken) {
    throw refusal;
  }
  try {
    const token = await ctx.session?.sudo?.(() => rpcOptions(ctx));
    if (!token)
      throw refusal;
    return await ctx.clients.callWithToken(
      token,
      CONTROL_PANEL_SERVICE,
      method,
      params,
      rpcOptions(ctx)
    );
  } catch (error) {
    throw normalizeAppServiceError(error);
  }
}
function handOverText(owner) {
  return `This needs ${owner}'s password, and an Agent does not have it: hand the install over to ${owner} — say which package and why — and ask them to install it in the installer dialog (open the .pikg in Files) or with \`buckyos app install\` on their own command line. Do not retry it yourself.`;
}
function signOrHandOverText(owner) {
  return `Nobody this Zone knows signed this package, so an Agent installing it counts it as coming from outside. If you built it, sign it with your own key (\`buckyos pikg sign <pikg> --as-agent\`) and install the signed file. If you did not build it, do not sign it: ${handOverText(owner)}`;
}
function countedAsOutside(trust, text2 = "") {
  return trust.counted_as_outside === true || text2.includes("buckyos pikg sign");
}
function installRefusal$1(message2) {
  const at = message2.indexOf("[install:");
  if (at < 0)
    return void 0;
  const text2 = message2.slice(at);
  const reason = /^\[install:([a-z_]+)\]/.exec(text2)?.[1];
  switch (reason) {
    case "password_required": {
      const owner = /ask (\S+) to confirm/.exec(text2)?.[1] ?? "your owner";
      return new ToolError(
        "PASSWORD_REQUIRED",
        `${text2}
${countedAsOutside({}, text2) ? signOrHandOverText(owner) : handOverText(owner)}`,
        EXIT_PERMISSION,
        false,
        { reason }
      );
    }
    case "sudo_required":
      return new ToolError("SUDO_REQUIRED", text2, EXIT_PERMISSION, false, { reason });
    case "policy_not_allowed":
      return new ToolError(
        "POLICY_NOT_ALLOWED",
        `${text2}
Run it again without --policy to install under the policy of the package, or sign in with the private key of a Zone administrator (--identity <user>).`,
        EXIT_PERMISSION,
        false,
        { reason }
      );
    case "admin_required":
    case "session_not_allowed":
      return new ToolError("PERMISSION_DENIED", text2, EXIT_PERMISSION, false, { reason });
    default:
      return void 0;
  }
}
function normalizeAppServiceError(error) {
  if (error instanceof ToolError)
    return error;
  const message2 = errorMessage(error);
  const refusal = installRefusal$1(message2);
  if (refusal)
    return refusal;
  const structured = parseEmbeddedJson(message2);
  if (structured && typeof structured.code === "string") {
    const rawDetails = isObject(structured.details) ? structured.details : structured;
    const details = sanitizeAppOutput(rawDetails);
    return new ToolError(
      structured.code,
      typeof structured.message === "string" ? structured.message : message2,
      structured.code === "AMBIGUOUS_APP_TARGET" ? EXIT_OPERATION : EXIT_OPERATION,
      structured.retryable === true,
      isObject(details) ? details : {}
    );
  }
  const lower = message2.toLowerCase();
  if (lower.includes("invalid token") || lower.includes("unauthorized") || lower.includes("rpc call error: 401") || lower.includes("session expired") || lower.includes("token expired")) {
    return new ToolError(
      lower.includes("expired") ? "SESSION_EXPIRED" : "INVALID_SESSION",
      lower.includes("expired") ? "the session token has expired" : message2,
      EXIT_AUTH
    );
  }
  if (lower.includes("abort") || lower.includes("cancel")) {
    return new ToolError("CANCELED", "operation canceled", EXIT_TIMEOUT);
  }
  if (lower.includes("timeout") || lower.includes("timed out")) {
    return new ToolError("TIMEOUT", "operation timed out", EXIT_TIMEOUT, true);
  }
  if (lower.includes("fetch failed") || lower.includes("connection refused") || lower.includes("rpc call error: 502") || lower.includes("rpc call error: 503") || lower.includes("rpc call error: 504")) {
    return new ToolError("SERVICE_UNAVAILABLE", message2, EXIT_UNAVAILABLE, true);
  }
  if (message2.includes("APP_NOT_INSTALLED") || /not found/i.test(message2)) {
    return new ToolError("RESOURCE_NOT_FOUND", message2);
  }
  if (/permission|forbidden/i.test(message2)) {
    return new ToolError("PERMISSION_DENIED", message2, EXIT_PERMISSION);
  }
  if (/rolling restart is not supported/i.test(message2)) {
    return new ToolError("UNSUPPORTED_STRATEGY", message2);
  }
  return new ToolError("OPERATION_FAILED", message2, EXIT_OPERATION);
}
function sourceRpcParams(source) {
  return { source: source.serviceSource };
}
function scopeAndChoiceParams(input) {
  return {
    ...typeof input.owner_user_id === "string" ? { owner_user_id: input.owner_user_id } : {},
    ...isObject(input.target) ? { target: input.target } : {},
    ...isObject(input.install_params) ? { install_params: input.install_params } : {}
  };
}
function planScopeAndOptions(plan) {
  return {
    owner_user_id: expectString(plan, "owner_user_id"),
    target: expectObject$1(plan.target, "plan.target"),
    install_params: expectObject$1(plan.install_params, "plan.install_params")
  };
}
function installedScope(details) {
  return {
    owner_user_id: expectString(details, "owner_user_id")
  };
}
function installOptions(input) {
  const policy2 = optionalString$1(input.policy);
  return policy2 ? { policy: policy2.replaceAll("-", "_").toUpperCase() } : {};
}
function landingKind(inspection) {
  const landing = isObject(inspection.summary.landing) ? inspection.summary.landing : void 0;
  if (landing && typeof landing.kind === "string")
    return landing.kind;
  const appType = inspection.plan.app_doc?.app_type;
  switch (appType) {
    case "agent":
      return "agent_template";
    case "aiws":
    case "ext_tools":
    case "agent_skills":
      return appType;
    default:
      return "app";
  }
}
function blockersOf(inspection) {
  return Array.isArray(inspection.summary.blockers) ? inspection.summary.blockers.filter((value) => typeof value === "string") : [];
}
function preflightOf(inspection) {
  const spec = inspection.plan.service_spec_config;
  const upgrade = isObject(spec) && isObject(spec.rdb_upgrade) ? spec.rdb_upgrade : void 0;
  const declaration = upgrade && isObject(upgrade.declaration) ? upgrade.declaration : void 0;
  return {
    actor: inspection.summary.actor ?? null,
    blockers: blockersOf(inspection),
    ...upgrade ? {
      rdb_upgrade: {
        reason: upgrade.reason,
        mode: declaration?.mode,
        previous_version: upgrade.previous_version,
        target_version: upgrade.target_version,
        inherited_task: upgrade.inherited_task,
        resources: Array.isArray(upgrade.resources) ? upgrade.resources.filter(isObject).map(({ name, partition, target, current, sources, steps }) => ({ name, partition, target, current, sources, steps })) : [],
        required_bytes: upgrade.required_bytes,
        available_bytes: upgrade.available_bytes,
        writes: declaration?.mode === "offline" ? "paused through verification" : "paused until ready",
        rollback: "requires a compatible writer or a verified reverse migration after activation"
      }
    } : {}
  };
}
function assertNotBlocked(inspection) {
  const blockers = blockersOf(inspection);
  if (blockers.length === 0)
    return;
  const landing = isObject(inspection.summary.landing) ? inspection.summary.landing : {};
  const rejection = isObject(landing.version_rejection) ? landing.version_rejection : void 0;
  if (blockers.includes("admin_required")) {
    throw new ToolError(
      "ADMIN_REQUIRED",
      "only a Zone administrator, or an administrator's Agent, installs packages",
      EXIT_PERMISSION
    );
  }
  if (blockers.includes("session_not_allowed")) {
    throw new ToolError(
      "PERMISSION_DENIED",
      "this session cannot install packages: sign in as a Zone administrator, with the private key (--identity <user>) or the password. A device has no password to confirm with.",
      EXIT_PERMISSION,
      false,
      { reason: "session_not_allowed", actor: inspection.summary.actor ?? null }
    );
  }
  if (blockers.includes("password_required")) {
    const actor = isObject(inspection.summary.actor) ? inspection.summary.actor : {};
    const trust = isObject(inspection.summary.trust) ? inspection.summary.trust : {};
    const owner = typeof actor.owner_user_id === "string" ? actor.owner_user_id : "your owner";
    throw new ToolError(
      "PASSWORD_REQUIRED",
      `[install:password_required] this package is high risk (${String(trust.content_class ?? "unknown content")}, ${String(trust.security_level ?? "unknown signature")}), so it needs ${owner}'s password.
${countedAsOutside(trust) ? signOrHandOverText(owner) : handOverText(owner)}`,
      EXIT_PERMISSION,
      false,
      { reason: "password_required", actor, trust }
    );
  }
  if (rejection) {
    throw new ToolError(
      "VERSION_REJECTED",
      rejection.code === "same_version_different_content" ? `version ${String(rejection.version)} is already installed with different content; publish a new version (while developing, a Zone administrator signed in with their private key overwrites it with --policy local-developer)` : rejection.code === "downgrade" ? `version ${String(rejection.offered)} is lower than the installed ${String(rejection.installed)}; only \`app rollback\` goes back` : `invalid version: ${JSON.stringify(rejection)}`,
      EXIT_OPERATION,
      false,
      { version_rejection: rejection }
    );
  }
  throw new ToolError(
    "INSTALL_BLOCKED",
    `cannot install: ${blockers.join(", ")}`,
    EXIT_OPERATION,
    false,
    {
      blockers,
      size: inspection.summary.size,
      package_check: inspection.summary.package_check
    }
  );
}
async function grantNewPermissions(ctx, source, input, inspection) {
  const added = Array.isArray(inspection.status.new_permissions) ? inspection.status.new_permissions.filter(isObject) : [];
  if (added.length === 0)
    return inspection;
  const params = expectObject$1(inspection.plan.install_params, "plan.install_params");
  const current = Array.isArray(params.permissions) ? params.permissions.filter(isObject) : [];
  const permissions = [
    ...current,
    ...added.filter((item) => !current.some((existing) => existing.scope_path === item.scope_path))
  ];
  return await recomputePlan(ctx, source, input, inspection.plan, {
    install_params: { ...params, permissions }
  });
}
function sourceSummary(source) {
  if (source.kind === "catalog")
    return { kind: source.kind, identifier: source.display };
  return {
    kind: source.kind,
    source: source.display,
    pikg_digest: source.snapshot.digest,
    size: source.snapshot.size
  };
}
function confirmationSummary(inspection) {
  const plan = inspection.plan;
  const summary2 = inspection.summary;
  const trust = isObject(summary2.trust) ? summary2.trust : {};
  const signer = isObject(trust.signer) ? trust.signer : void 0;
  const highRisk = isObject(summary2.high_risk_params) ? summary2.high_risk_params : {};
  const landing = isObject(summary2.landing) ? summary2.landing : {};
  return {
    plan_fingerprint: plan.plan_fingerprint,
    plan_use: plan.plan_use,
    app: plan.app,
    landing: landing.kind ?? null,
    installed: landing.installed ?? null,
    version_decision: landing.version_decision ?? null,
    security_level: trust.security_level ?? null,
    signer: signer?.signer_did ?? null,
    trusted_by: trust.trusted_by ?? null,
    risk_level: trust.risk_level ?? null,
    counted_as_outside: trust.counted_as_outside === true,
    risk_items: trust.risk_items ?? [],
    high_risk_params: Object.keys(highRisk).length > 0 ? highRisk : null,
    standards: summary2.standards ?? [],
    upgrade_from: inspection.status.upgrade_from ?? null,
    new_permissions: inspection.status.new_permissions ?? [],
    app_instance_id: plan.app_instance_id,
    owner_user_id: plan.owner_user_id,
    target: plan.target,
    selected_packages: plan.selected_packages,
    install_params: plan.install_params,
    readiness: inspection.status.readiness,
    ...preflightOf(inspection),
    package_check: summary2.package_check ?? null,
    warnings: inspection.status.warnings ?? []
  };
}
function satisfiedResult(inspection) {
  return {
    action: "satisfied",
    task_id: null,
    app_instance_id: inspection.plan.app_instance_id,
    app_doc_object_id: expectObject$1(inspection.plan.app, "plan.app").object_id
  };
}
function assertPlanMatchesInspection(plan, inspection) {
  const fingerprint = expectString(plan, "plan_fingerprint");
  if (fingerprint !== inspection.plan.plan_fingerprint) {
    throw new ToolError(
      "PLAN_STALE",
      "the plan no longer matches the authoritative source, scope, target, or configuration",
      EXIT_OPERATION,
      false,
      {
        plan_fingerprint: fingerprint,
        current_fingerprint: inspection.plan.plan_fingerprint
      }
    );
  }
}
function verifyPikgBinding(source, plan) {
  if (source.kind === "catalog")
    return;
  const identity = expectObject$1(plan.source_identity, "plan.source_identity");
  const digest = expectString(identity, "pikg_digest");
  if (digest !== source.snapshot.digest) {
    throw new ToolError(
      "PLAN_STALE",
      "the PIKG byte snapshot does not match the plan source digest",
      EXIT_OPERATION,
      false,
      { plan_digest: digest, source_digest: source.snapshot.digest }
    );
  }
}
function assertPortablePlan(plan) {
  if (plan.schema_version !== PLAN_SCHEMA_VERSION) {
    throw new ToolError(
      "UNSUPPORTED_SCHEMA_VERSION",
      `InstallPlan schema must be v${PLAN_SCHEMA_VERSION}`
    );
  }
  expectString(plan, "plan_fingerprint");
  expectString(plan, "task_id");
  const allowed = /* @__PURE__ */ new Set([
    "schema_version",
    "plan_use",
    "task_id",
    "app_instance_id",
    "owner_user_id",
    "source_identity",
    "app",
    "app_doc",
    "resolution",
    "target",
    "selected_packages",
    "required_contents",
    "install_params",
    "service_spec_config",
    "plan_fingerprint",
    "created_at"
  ]);
  for (const key of Object.keys(plan)) {
    if (!allowed.has(key)) {
      throw new ToolError("PLAN_STALE", `InstallPlan contains an unknown field: ${key}`);
    }
  }
  assertNoPlanSecrets(plan, "plan");
}
function assertNoPlanSecrets(value, path) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoPlanSecrets(item, `${path}[${index}]`));
    return;
  }
  if (!isObject(value))
    return;
  for (const [key, child] of Object.entries(value)) {
    const normalized = key.toLowerCase();
    const disallowed = normalized === "staging_handle" || normalized === "staging_path" || normalized === "session_token" || normalized === "refresh_token" || normalized === "private_key" || normalized === "password" || normalized.endsWith("_token") || normalized.endsWith("_password") || normalized.endsWith("_private_key") || normalized.endsWith("secret") && normalized !== "secret_ref";
    if (disallowed) {
      throw new ToolError("INVALID_PLAN_SECRET", `${path}.${key} is forbidden in InstallPlan`);
    }
    if (typeof child === "string" && (/^[a-z][a-z0-9+.-]*:\/\/[^\s/@:]+:[^\s/@]+@/i.test(child) || /^(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\//i.test(child))) {
      throw new ToolError(
        "INVALID_PLAN_SECRET",
        `${path}.${key} contains a connection string; use SecretRef`
      );
    }
    assertNoPlanSecrets(child, `${path}.${key}`);
  }
}
async function readPlanFile(path) {
  let raw;
  try {
    raw = await getHost().readTextFile(path);
  } catch (error) {
    throw new UsageError("PLAN_READ_FAILED", `failed to read InstallPlan: ${errorMessage(error)}`);
  }
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new UsageError("INVALID_PLAN_JSON", "InstallPlan is not valid JSON");
  }
  const plan = expectObject$1(value, "InstallPlan");
  assertPortablePlan(plan);
  return plan;
}
async function writePlanFile(ctx, path, plan) {
  const exists = await tryLstat(path);
  if (exists) {
    if (!exists.isFile) {
      throw new UsageError("INVALID_PLAN_PATH", "InstallPlan destination is not a regular file");
    }
    if (!ctx.confirmed) {
      if (ctx.config.nonInteractive || !ctx.io.inputIsTerminal) {
        throw new ToolError(
          "CONFIRMATION_REQUIRED",
          `InstallPlan already exists: ${path}; use --yes to overwrite it`,
          EXIT_PERMISSION
        );
      }
      const answer = (await ctx.io.prompt(`Overwrite existing InstallPlan ${path}? [y/N] `))?.trim().toLowerCase();
      if (answer !== "y" && answer !== "yes") {
        throw new ToolError(
          "CONFIRMATION_DECLINED",
          "InstallPlan overwrite was declined",
          EXIT_PERMISSION
        );
      }
    }
  }
  const content = `${JSON.stringify(plan, null, 2)}
`;
  try {
    await getHost().writeTextFile(
      path,
      content,
      exists ? { mode: 384 } : { createNew: true, mode: 384 }
    );
    if (getHost().platform !== "windows")
      await getHost().chmod(path, 384);
  } catch (error) {
    throw new UsageError("PLAN_WRITE_FAILED", `failed to write InstallPlan: ${errorMessage(error)}`);
  }
}
async function releaseStaging(ctx, source) {
  if (source.kind === "catalog")
    return;
  await releaseStagingHandle(ctx, source.staging.handle);
}
async function releaseStagingHandle(ctx, handle) {
  try {
    await ctx.clients.call(
      CONTROL_PANEL_SERVICE,
      "apps.staging.release",
      { staging_handle: handle },
      {
        traceId: ctx.traceId,
        timeoutMs: STAGING_RELEASE_TIMEOUT_MS,
        signal: new AbortController().signal
      }
    );
  } catch (error) {
    await ctx.io.stderr(`warning: failed to release PIKG staging lease: ${errorMessage(error)}
`);
  }
}
function expectInspection(value) {
  const object2 = expectObject$1(value, "apps.inspect response");
  const schemaVersion = expectNumber(object2, "schema_version");
  if (schemaVersion !== PLAN_SCHEMA_VERSION) {
    throw new ToolError(
      "UNSUPPORTED_SCHEMA_VERSION",
      `Installer returned schema v${schemaVersion}; v${PLAN_SCHEMA_VERSION} is required`
    );
  }
  const inspection = {
    schema_version: schemaVersion,
    plan: expectObject$1(object2.plan, "inspection.plan"),
    resolution_status: expectObject$1(object2.resolution_status, "inspection.resolution_status"),
    status: expectObject$1(object2.status, "inspection.status"),
    summary: Object.fromEntries(
      Object.entries(object2).filter(([key]) => !INSPECTION_CORE_KEYS.includes(key))
    )
  };
  assertPortablePlan(inspection.plan);
  if (inspection.status.plan_fingerprint !== inspection.plan.plan_fingerprint) {
    throw new ToolError("INVALID_SERVICE_RESPONSE", "inspection fingerprint fields disagree", 9);
  }
  return inspection;
}
function parsePlanChoices(raw) {
  if (!raw)
    throw new ToolError("PLAN_INPUT_REQUIRED", "plan choices JSON is required");
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new UsageError("INVALID_INPUT_JSON", "plan choices are not valid JSON");
  }
  const choices = expectObject$1(value, "plan choices");
  for (const key of Object.keys(choices)) {
    if (key !== "target" && key !== "install_params") {
      throw new UsageError("INVALID_ARGUMENT", `unknown plan choice: ${key}`);
    }
  }
  return choices;
}
function normalizeCatalogIdentifier(value) {
  const raw = value.trim();
  if (!raw || /^https?:\/\//i.test(raw) || raw.includes("/") || raw.includes("\\") || /\s/.test(raw)) {
    throw new UsageError("INVALID_APP_NAME", `invalid Catalog App identifier: ${value}`);
  }
  if (raw.startsWith("did:")) {
    return parseAppDid(raw);
  }
  return raw.includes(".") ? raw.toLowerCase() : parseAppDid(`did:bns:${raw}`);
}
function normalizeAppSelector(value) {
  return normalizeCatalogIdentifier(value);
}
function parseAppDid(raw) {
  let did;
  try {
    did = namelib.DID.fromStr(raw);
  } catch (error) {
    throw new UsageError("INVALID_APP_DID", `invalid App DID: ${errorMessage(error)}`);
  }
  if (did.method === "key" || did.method === "dev") {
    throw new UsageError("INVALID_APP_DID", "key-class DIDs cannot identify an App");
  }
  return did.toString();
}
function parsePikgUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new UsageError("INVALID_PIKG_URL", `invalid PIKG URL: ${value}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UsageError("INVALID_PIKG_URL", "PIKG URL must use HTTP or HTTPS");
  }
  if (url.username || url.password) {
    throw new UsageError("INVALID_PIKG_URL", "PIKG URL must not contain credentials");
  }
  return url;
}
function validatePikgSnapshot(bytes) {
  if (bytes.length < ZIP_LOCAL_MAGIC.length) {
    throw new UsageError("INVALID_PIKG", "PIKG is too small to be a ZIP container");
  }
  if (!ZIP_LOCAL_MAGIC.every((byte, index) => bytes[index] === byte)) {
    throw new UsageError("INVALID_PIKG", "PIKG magic mismatch: expected a ZIP container");
  }
}
function gatewayOrigin$3(endpoint) {
  const url = new URL(endpoint);
  const marker = url.pathname.indexOf("/kapi");
  url.pathname = marker >= 0 ? url.pathname.slice(0, marker) || "/" : "/";
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}
function safeUrl(url) {
  const safe = new URL(url);
  safe.search = "";
  safe.hash = "";
  return safe.toString();
}
function isDidSource(value) {
  return value.trim().startsWith("did:");
}
function looksLikeLocalPath(value) {
  return value.includes("/") || value.includes("\\") || value.startsWith(".") || value.toLowerCase().endsWith(".pikg");
}
async function tryLstat(path) {
  try {
    return await getHost().lstat(path);
  } catch (error) {
    if (isHostError(error, "NotFound"))
      return void 0;
    throw new UsageError("FILE_ACCESS_FAILED", `failed to inspect ${path}: ${errorMessage(error)}`);
  }
}
function resolveFromCwd(ctx, path) {
  return isAbsolute(path) ? resolve(path) : resolve(ctx.cwd, path);
}
function parseEmbeddedJson(message2) {
  for (let index = message2.indexOf("{"); index >= 0; index = message2.indexOf("{", index + 1)) {
    try {
      const value = JSON.parse(message2.slice(index));
      if (isObject(value))
        return value;
    } catch {
    }
  }
  return void 0;
}
function readinessValue(inspection, field) {
  const readiness = isObject(inspection.status.readiness) ? inspection.status.readiness : void 0;
  return readiness ? optionalString$1(readiness[field]) : void 0;
}
function planUse(plan) {
  return optionalString$1(plan.plan_use);
}
function installProgressMessage(status) {
  const stage = optionalString$1(status.stage);
  const progress = isObject(status.progress) ? status.progress : void 0;
  const percent = progress && typeof progress.percent === "number" ? `${progress.percent}%` : void 0;
  return [stage, percent].filter(Boolean).join(" ") || void 0;
}
function idempotencyKey(ctx) {
  return ctx.idempotencyKey ?? crypto.randomUUID();
}
function rejectDryRunNoWait(input) {
  if (input.dry_run === true && input.no_wait === true) {
    throw new UsageError("ARGUMENT_CONFLICT", "--dry-run and --no-wait are mutually exclusive");
  }
}
function selectorCommand(options) {
  return {
    verb: options.verb,
    summary: options.summary,
    positionals: [{ name: "app_name", description: "Installed App name or DID" }],
    inputSchema: {
      type: "object",
      properties: { app_name: { type: "string", minLength: 1 } },
      required: ["app_name"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$f,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: options.access },
    asyncMode: options.asyncMode,
    requiresSession: true,
    examples: [`buckyos app ${options.verb} app1`],
    handler: options.handler
  };
}
function sourceOptions(extra) {
  return [
    {
      name: "from",
      description: "Force source type",
      type: "string",
      enum: ["catalog", "pikg", "url"]
    },
    { name: "pikg", description: "Explicit local PIKG path", type: "string" },
    ...extra
  ];
}
function sourceInputSchema(extra) {
  return {
    type: "object",
    properties: {
      source: { type: "string", minLength: 1 },
      from: { type: "string", enum: ["catalog", "pikg", "url"] },
      pikg: { type: "string", minLength: 1 },
      ...extra
    },
    additionalProperties: false
  };
}
function emptyInputSchema() {
  return { type: "object", properties: {}, additionalProperties: false };
}
function ownerOption() {
  return {
    name: "owner",
    property: "owner_user_id",
    description: "Installation owner user",
    type: "string"
  };
}
function policyOption() {
  return {
    name: "policy",
    description: "Debugging override of the install policy (by default it follows the package's security level), for a Zone administrator signed in with their private key; local-developer also lets the same version overwrite different content",
    type: "string",
    enum: [...INSTALL_POLICIES]
  };
}
function grantNewPermissionsOption() {
  return {
    name: "grant-new-permissions",
    property: "grant_new_permissions",
    description: "On an upgrade, also grant the permissions the new version declares (listed as new_permissions)",
    type: "boolean"
  };
}
function rpcOptions(ctx) {
  return {
    traceId: ctx.traceId,
    timeoutMs: Math.max(1, (ctx.deadline ?? Date.now()) - Date.now()),
    signal: ctx.signal
  };
}
function expectObject$1(value, label) {
  if (!isObject(value)) {
    throw new ToolError("INVALID_SERVICE_RESPONSE", `${label} must be an object`, EXIT_INTERNAL);
  }
  return value;
}
function isObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function expectString(value, property) {
  const candidate = isObject(value) ? value[property] : value;
  if (typeof candidate !== "string" || !candidate.trim()) {
    throw new ToolError("INVALID_SERVICE_RESPONSE", `${property} must be a non-empty string`, 9);
  }
  return candidate;
}
function expectNumber(object2, property) {
  const value = object2[property];
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new ToolError("INVALID_SERVICE_RESPONSE", `${property} must be a non-negative integer`, 9);
  }
  return value;
}
function optionalString$1(value) {
  return typeof value === "string" && value.trim() ? value : void 0;
}
function optionalNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}
function sanitizeAppOutput(value) {
  if (Array.isArray(value))
    return value.map(sanitizeAppOutput);
  if (!isObject(value))
    return value;
  const result = {};
  const forbidden = /* @__PURE__ */ new Set([
    "spec_path",
    "staging_handle",
    "staging_path",
    "source_url",
    "session_token",
    "refresh_token",
    "private_key",
    "password",
    "connection_string",
    "database_url"
  ]);
  for (const [key, child] of Object.entries(value)) {
    if (!forbidden.has(key.toLowerCase()))
      result[key] = sanitizeAppOutput(child);
  }
  return result;
}
async function downloadArtifact(ctx, service, rawUrl, rawPath, fetcher = defaultArtifactFetcher) {
  const path = getHost().path.isAbsolute(rawPath) ? rawPath : getHost().path.resolve(ctx.cwd, rawPath);
  const base = new URL(resolveServiceUrl(ctx.config, service));
  const url = new URL(rawUrl, `${base.protocol}//${base.host}`);
  if (url.origin !== base.origin || url.username || url.password) {
    throw new ToolError("INVALID_DOWNLOAD_URL", "artifact URL must use the configured Zone origin");
  }
  const bytes = await fetcher(url, ctx);
  try {
    const file = await getHost().open(path, { createNew: true, write: true });
    try {
      let offset = 0;
      while (offset < bytes.length)
        offset += await file.write(bytes.subarray(offset));
      await file.sync();
    } finally {
      await file.close();
    }
  } catch (error) {
    if (isHostError(error, "AlreadyExists")) {
      throw new UsageError("OUTPUT_EXISTS", `output path already exists: ${path}`);
    }
    try {
      await getHost().remove(path);
    } catch {
    }
    throw error;
  }
  const digest = await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes).buffer);
  return { path, size: bytes.byteLength, sha256: toHex(new Uint8Array(digest)) };
}
async function defaultArtifactFetcher(url, ctx) {
  const token = ctx.session ? (await ctx.session.ensureValid()).token : void 0;
  const response = await fetch(url, {
    headers: token ? { authorization: `Bearer ${token}` } : void 0,
    signal: ctx.signal
  });
  if (!response.ok) {
    throw new ToolError(
      "DOWNLOAD_FAILED",
      `artifact download failed with HTTP ${response.status}`
    );
  }
  return new Uint8Array(await response.arrayBuffer());
}
function toHex(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
const CONTROL_PANEL$4 = "control-panel";
const OBJECT_OUTPUT$e = { type: "object", additionalProperties: true };
function createDiagnosticModule(dependencies = {}) {
  return {
    name: "diagnostic",
    summary: "Collect and export privileged redacted diagnostic bundles",
    commands: [collectCommand(), exportCommand$2(dependencies)]
  };
}
function collectCommand() {
  return {
    verb: "collect",
    summary: "Create a redacted diagnostic bundle Task",
    options: [
      {
        name: "services",
        description: "Comma-separated service IDs",
        type: "string",
        required: true
      },
      { name: "since", description: "RFC 3339 lower time boundary", type: "string" },
      { name: "until", description: "RFC 3339 upper time boundary", type: "string" },
      {
        name: "no-wait",
        property: "no_wait",
        description: "Return after Task creation",
        type: "boolean"
      }
    ],
    inputSchema: {
      type: "object",
      properties: {
        services: {},
        since: { type: "string", minLength: 1 },
        until: { type: "string", minLength: 1 },
        no_wait: { type: "boolean" }
      },
      required: ["services"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$e,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "privileged" },
    asyncMode: "task",
    requiresSession: true,
    examples: [
      "buckyos --idempotency-key diag-42 diagnostic collect --services scheduler,node_daemon --since 2026-08-25T00:00:00Z"
    ],
    handler: async (ctx, input) => {
      const services = splitServices(input.services);
      if (services.length === 0) {
        throw new UsageError("INVALID_ARGUMENT", "at least one diagnostic service is required");
      }
      const response = expectObject$4(
        await callService(
          ctx,
          CONTROL_PANEL$4,
          "diagnostic.collect",
          compact$2({
            services,
            since: inputString(input, "since"),
            until: inputString(input, "until"),
            idempotency_key: ctx.idempotencyKey ?? `diagnostic-${crypto.randomUUID()}`
          })
        ),
        "Control Panel diagnostic.collect response"
      );
      const taskId = expectString$2(response.task_id, "diagnostic.collect.task_id");
      if (input.no_wait === true)
        return { task_id: taskId };
      return await waitForTask(ctx, taskId);
    }
  };
}
function exportCommand$2(dependencies) {
  return {
    verb: "export",
    summary: "Export one diagnostic bundle to a new file",
    positionals: [{ name: "bundle_id", description: "Opaque bundle ID", required: true }],
    options: [{
      name: "path",
      description: "New destination file",
      type: "string",
      required: true
    }],
    inputSchema: {
      type: "object",
      properties: {
        bundle_id: { type: "string", minLength: 1 },
        path: { type: "string", minLength: 1 }
      },
      required: ["bundle_id", "path"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$e,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "privileged" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos diagnostic export diag-opaque --path ./diagnostic.zip"],
    handler: async (ctx, input) => await exportDiagnostic(ctx, input, dependencies)
  };
}
async function exportDiagnostic(ctx, input, dependencies) {
  const response = expectObject$4(
    await callService(ctx, CONTROL_PANEL$4, "diagnostic.export", {
      bundle_id: requiredInputString(input, "bundle_id")
    }),
    "Control Panel diagnostic.export response"
  );
  const downloaded = await downloadArtifact(
    ctx,
    CONTROL_PANEL$4,
    expectString$2(response.url, "diagnostic.export.url"),
    requiredInputString(input, "path"),
    dependencies.download
  );
  const expected = typeof response.artifact_sha256 === "string" ? response.artifact_sha256 : void 0;
  if (expected && downloaded.sha256 !== expected) {
    try {
      await getHost().remove(downloaded.path);
    } catch {
    }
    throw new ToolError("ARTIFACT_HASH_MISMATCH", "diagnostic archive SHA-256 mismatch");
  }
  return {
    ...downloaded,
    bundle_id: response.bundle_id ?? input.bundle_id,
    content_sha256: response.sha256 ?? null,
    expires_at: response.expires_at ?? null
  };
}
function compact$2(value) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== void 0));
}
const CONTROL_PANEL$3 = "control-panel";
const OBJECT_OUTPUT$d = { type: "object", additionalProperties: true };
const LOG_LEVELS = ["error", "warning", "info", "debug", "trace"];
function createLogModule(dependencies = {}) {
  return {
    name: "log",
    summary: "List services, query, follow, and export redacted system logs",
    commands: [
      servicesCommand(),
      queryCommand(),
      tailCommand(dependencies),
      exportCommand$1(dependencies)
    ]
  };
}
function servicesCommand() {
  return {
    verb: "services",
    summary: "List the service IDs that have system logs",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    outputSchema: {
      type: "object",
      properties: { services: { type: "array", items: OBJECT_OUTPUT$d } },
      required: ["services"],
      additionalProperties: false
    },
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos log services"],
    handler: async (ctx) => {
      const response = expectObject$4(
        await callService(ctx, CONTROL_PANEL$3, "system.logs.list", {}),
        "Control Panel log service list"
      );
      if (!Array.isArray(response.services))
        invalidResponse$2("log service list");
      return { services: response.services };
    }
  };
}
function queryCommand() {
  return {
    verb: "query",
    summary: "Query structured redacted log entries",
    options: [
      ...filterOptions(false),
      {
        name: "direction",
        description: "Page direction",
        type: "string",
        enum: ["forward", "backward"]
      },
      { name: "cursor", description: "Opaque page cursor", type: "string" },
      { name: "limit", description: "Page size, at most 500", type: "integer" }
    ],
    inputSchema: filterSchema({
      direction: { type: "string", enum: ["forward", "backward"] },
      cursor: { type: "string", minLength: 1 },
      limit: { type: "integer", minimum: 1 }
    }),
    outputSchema: pageSchema$1(),
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos log query --service scheduler --level error --limit 100"],
    handler: async (ctx, input) => {
      const params = normalizeFilter(input, true);
      const response = expectObject$4(
        await callService(ctx, CONTROL_PANEL$3, "system.logs.query", params),
        "Control Panel log query response"
      );
      if (!Array.isArray(response.entries))
        invalidResponse$2("log query entries");
      return { items: response.entries, next_cursor: response.nextCursor ?? null };
    }
  };
}
function tailCommand(dependencies) {
  const sleep = dependencies.sleep ?? abortableSleep$1;
  return {
    verb: "tail",
    summary: "Continuously stream structured redacted log entries",
    options: [
      ...filterOptions(false),
      {
        name: "from",
        description: "Initial read position",
        type: "string",
        enum: ["start", "end"]
      }
    ],
    inputSchema: filterSchema({ from: { type: "string", enum: ["start", "end"] } }),
    outputSchema: OBJECT_OUTPUT$d,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "stream",
    requiresSession: true,
    examples: ["buckyos --timeout 10m log tail --service scheduler --from end"],
    handler: async (ctx, input) => {
      const params = normalizeFilter(input, false);
      if (params.services.length !== 1) {
        throw new UsageError("INVALID_ARGUMENT", "log tail requires exactly one service");
      }
      let cursor;
      while (true) {
        const remaining = (ctx.deadline ?? Date.now()) - Date.now();
        if (remaining <= 0)
          throw timeoutError();
        const response = expectObject$4(
          await callService(ctx, CONTROL_PANEL$3, "system.logs.tail", {
            ...params,
            cursor,
            from: inputString(input, "from") ?? "end",
            limit: 500
          }),
          "Control Panel log tail response"
        );
        if (!Array.isArray(response.entries))
          invalidResponse$2("log tail entries");
        for (const entry of response.entries) {
          await ctx.io.stdout(`${JSON.stringify({
            schema_version: 1,
            type: "log-entry",
            entry
          })}
`);
        }
        cursor = expectString$2(response.nextCursor, "log tail nextCursor");
        await sleep(
          Math.min(500, Math.max(1, (ctx.deadline ?? Date.now()) - Date.now())),
          ctx.signal
        );
      }
    }
  };
}
function exportCommand$1(dependencies) {
  return {
    verb: "export",
    summary: "Export a bounded redacted log archive to a new file",
    options: [
      ...filterOptions(true),
      { name: "path", description: "New destination file", type: "string", required: true }
    ],
    inputSchema: {
      ...filterSchema({ path: { type: "string", minLength: 1 } }),
      required: ["path"]
    },
    outputSchema: OBJECT_OUTPUT$d,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: [
      "buckyos log export --services scheduler,node_daemon --since 2026-08-25T00:00:00Z --path ./logs.zip"
    ],
    handler: async (ctx, input) => {
      const params = normalizeFilter(input, false);
      if (params.services.length === 0) {
        throw new UsageError("INVALID_ARGUMENT", "log export requires at least one service");
      }
      if (!params.since && !params.until) {
        throw new UsageError(
          "INVALID_ARGUMENT",
          "log export requires a since or until time boundary"
        );
      }
      const response = expectObject$4(
        await callService(ctx, CONTROL_PANEL$3, "system.logs.download", {
          ...params,
          mode: "filtered"
        }),
        "Control Panel log export response"
      );
      const downloaded = await downloadArtifact(
        ctx,
        CONTROL_PANEL$3,
        expectString$2(response.url, "log export url"),
        requiredInputString(input, "path"),
        dependencies.download
      );
      return downloaded;
    }
  };
}
function filterOptions(plural) {
  return [
    {
      name: plural ? "services" : "service",
      property: plural ? "services" : "service",
      description: plural ? "Comma-separated service IDs (buckyos log services)" : "Service ID (buckyos log services)",
      type: "string",
      required: true
    },
    {
      name: "file",
      description: "Exact filename in the service log directory",
      type: "string"
    },
    {
      name: "level",
      description: `Log level: ${LOG_LEVELS.join(", ")} (warn = warning)`,
      type: "string"
    },
    { name: "keyword", description: "Case-insensitive content filter", type: "string" },
    { name: "since", description: "RFC 3339 lower time boundary", type: "string" },
    { name: "until", description: "RFC 3339 upper time boundary", type: "string" }
  ];
}
function filterSchema(extra) {
  return {
    type: "object",
    properties: {
      service: { type: "string", minLength: 1 },
      services: {},
      file: { type: "string", minLength: 1 },
      level: { type: "string", minLength: 1 },
      keyword: { type: "string", minLength: 1 },
      since: { type: "string", minLength: 1 },
      until: { type: "string", minLength: 1 },
      ...extra
    },
    additionalProperties: false
  };
}
function normalizeFilter(input, withPage) {
  const services = splitServices(input.services ?? input.service);
  if (services.length === 0)
    throw new UsageError("INVALID_ARGUMENT", "service is required");
  const limit = input.limit === void 0 ? void 0 : Number(input.limit);
  if (limit !== void 0 && (!Number.isSafeInteger(limit) || limit < 1 || limit > 500)) {
    throw new UsageError("INVALID_ARGUMENT", "limit must be an integer between 1 and 500");
  }
  return compact$1({
    services,
    file: inputString(input, "file"),
    level: normalizeLevel(inputString(input, "level")),
    keyword: inputString(input, "keyword"),
    since: normalizeLogTime(input, "since"),
    until: normalizeLogTime(input, "until"),
    direction: withPage ? inputString(input, "direction") ?? "forward" : void 0,
    cursor: withPage ? inputString(input, "cursor") : void 0,
    limit: withPage ? limit : void 0
  });
}
function normalizeLevel(value) {
  if (!value)
    return void 0;
  const level = value.toLowerCase() === "warn" ? "warning" : value.toLowerCase();
  if (!LOG_LEVELS.includes(level)) {
    throw new UsageError(
      "INVALID_ARGUMENT",
      `level must be one of ${LOG_LEVELS.join(", ")} (warn = warning)`
    );
  }
  return level;
}
function normalizeLogTime(input, key) {
  const value = inputString(input, key);
  if (!value)
    return void 0;
  if (!Number.isFinite(Date.parse(value))) {
    throw new UsageError("INVALID_ARGUMENT", `${key} must be RFC 3339`);
  }
  return value;
}
function pageSchema$1() {
  return {
    type: "object",
    properties: { items: { type: "array", items: {} }, next_cursor: {} },
    required: ["items", "next_cursor"],
    additionalProperties: false
  };
}
function compact$1(value) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== void 0));
}
function invalidResponse$2(label) {
  throw new ToolError("INVALID_SERVICE_RESPONSE", `${label} is invalid`);
}
function timeoutError() {
  return new ToolError("TIMEOUT", "timed out following logs", EXIT_TIMEOUT, true);
}
function abortableSleep$1(milliseconds, signal) {
  if (signal.aborted)
    return Promise.reject(new ToolError("CANCELED", "operation canceled"));
  return new Promise((resolve2, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ToolError("CANCELED", "operation canceled"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve2();
    }, milliseconds);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
const TASK_MANAGER = "task-manager";
const CONTROL_PANEL$2 = "control-panel";
const OBJECT_OUTPUT$c = { type: "object", additionalProperties: true };
function createTaskModule() {
  return {
    name: "task",
    summary: "Inspect, wait for, cancel, and retry durable Tasks",
    commands: [listCommand$3(), getCommand$2(), waitCommand(), cancelCommand(), retryCommand()]
  };
}
function listCommand$3() {
  return {
    verb: "list",
    summary: "List visible Tasks",
    options: [
      { name: "owner", description: "Creator user ID", type: "string" },
      { name: "type", description: "Task schema ID", type: "string" },
      { name: "state", description: "Task phase", type: "string" },
      { name: "since", description: "Created at or after this time", type: "string" },
      { name: "until", description: "Created at or before this time", type: "string" },
      { name: "cursor", description: "Opaque page cursor", type: "string" },
      { name: "limit", description: "Page size, at most 500", type: "integer" },
      {
        name: "include-archived",
        property: "include_archived",
        description: "Include archived Tasks",
        type: "boolean"
      }
    ],
    inputSchema: {
      type: "object",
      properties: {
        owner: { type: "string", minLength: 1 },
        type: { type: "string", minLength: 1 },
        state: { type: "string", minLength: 1 },
        since: {},
        until: {},
        cursor: { type: "string", minLength: 1 },
        limit: { type: "integer", minimum: 1 },
        include_archived: { type: "boolean" }
      },
      additionalProperties: false
    },
    outputSchema: pageSchema(),
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos task list --state running --limit 50"],
    handler: async (ctx, input) => {
      const limit = normalizeLimit(input.limit);
      const response = expectObject$4(
        await callService(
          ctx,
          TASK_MANAGER,
          "list_tasks",
          compact({
            creator_user_id: inputString(input, "owner"),
            schema_id: inputString(input, "type"),
            phase: input.state === void 0 ? void 0 : normalizePhase(String(input.state)),
            created_after: parseTimestamp(input.since, "since"),
            created_before: parseTimestamp(input.until, "until"),
            cursor: inputString(input, "cursor"),
            limit,
            include_archived: input.include_archived === true
          })
        ),
        "TaskManager list_tasks response"
      );
      const items = response.tasks;
      if (!Array.isArray(items))
        invalidResponse$1("list_tasks.tasks");
      return { items, next_cursor: response.next_cursor ?? null };
    }
  };
}
const taskRef = { type: "string", minLength: 1, maxLength: 256 };
const counter = objectSchema({ completed: { type: "number" }, total: { type: "number" } });
function getCommand$2() {
  return {
    verb: "get",
    aiws: {
      ...zoneRead("task", objectSchema({
        task_id: taskRef,
        children: { type: "array", items: taskRef, maxItems: 100, default: [] }
      }, ["task_id"]), ({ task_id, children }) => {
        const approved = children;
        if ([task_id, ...approved].some((id) => id.trim() !== id) || approved.includes(task_id)) {
          throw new UsageError("RESOURCE_SCOPE", "invalid task binding");
        }
        return { task_id, children: [...new Set(approved)].sort() };
      }),
      input_schema: objectSchema({ child: taskRef }),
      output_schema: objectSchema({
        task: objectSchema({
          task_id: taskRef,
          parent_id: taskRef,
          phase: { type: "string" },
          outcome: { type: "string" },
          progress: objectSchema({ percent: { type: "number" }, items: counter, bytes: counter }),
          updated_at: { type: "integer" }
        }, ["task_id", "phase"])
      }, ["task"]),
      resolve: ({ task_id, children }, { child }) => {
        if (child !== void 0 && !children.includes(child)) {
          throw new UsageError("RESOURCE_SCOPE", "this child task was not granted");
        }
        return { task_id: child ?? task_id };
      },
      project: (result, binding, input) => {
        const task = expectObject$4(result.task, "task");
        if (task.task_id !== input.task_id || input.task_id !== binding.task_id && task.parent_id !== binding.task_id) {
          throw new ToolError("RESOURCE_SCOPE", "service returned an unrelated task");
        }
        const projected = { ...task };
        if (task.task_id === binding.task_id)
          delete projected.parent_id;
        if (typeof task.progress === "number")
          projected.progress = { percent: task.progress };
        return { task: projected };
      }
    },
    summary: "Get one Task snapshot and its direct children",
    positionals: [{ name: "task_id", description: "Opaque Task ID", required: true }],
    options: [
      {
        name: "children-cursor",
        property: "children_cursor",
        description: "Child page cursor",
        type: "string"
      },
      {
        name: "children-limit",
        property: "children_limit",
        description: "Child page size",
        type: "integer"
      }
    ],
    inputSchema: {
      type: "object",
      properties: {
        task_id: { type: "string", minLength: 1 },
        children_cursor: { type: "string", minLength: 1 },
        children_limit: { type: "integer", minimum: 1 }
      },
      required: ["task_id"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$c,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos task get t-0123456789abcdef0123456789abcdef"],
    handler: async (ctx, input) => {
      const taskId = requiredInputString(input, "task_id");
      const snapshot = callService(ctx, TASK_MANAGER, "get_task", { task_id: taskId });
      if (ctx.aiws) {
        const envelope = expectObject$4(await snapshot, "TaskManager get_task response");
        return { task: expectObject$4(envelope.task ?? envelope, "TaskManager task") };
      }
      const [taskResponse, childrenResponse] = await Promise.all([
        snapshot,
        callService(
          ctx,
          TASK_MANAGER,
          "get_subtasks",
          compact({
            task_id: taskId,
            cursor: inputString(input, "children_cursor"),
            limit: normalizeLimit(input.children_limit)
          })
        )
      ]);
      const taskEnvelope = expectObject$4(taskResponse, "TaskManager get_task response");
      const childrenEnvelope = expectObject$4(childrenResponse, "TaskManager get_subtasks response");
      if (!Array.isArray(childrenEnvelope.tasks))
        invalidResponse$1("get_subtasks.tasks");
      return {
        task: expectObject$4(taskEnvelope.task ?? taskEnvelope, "TaskManager task"),
        children: {
          items: childrenEnvelope.tasks,
          next_cursor: childrenEnvelope.next_cursor ?? null
        }
      };
    }
  };
}
function waitCommand() {
  return {
    verb: "wait",
    summary: "Stream changes until a Task becomes terminal",
    positionals: [{ name: "task_id", description: "Opaque Task ID", required: true }],
    inputSchema: taskIdSchema(),
    outputSchema: OBJECT_OUTPUT$c,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "stream",
    requiresSession: true,
    examples: ["buckyos --timeout 10m task wait t-0123456789abcdef0123456789abcdef"],
    handler: async (ctx, input) => {
      const taskId = requiredInputString(input, "task_id");
      return await waitForTask(ctx, taskId, {
        failOnTaskFailure: false,
        onObservation: async (observation) => {
          await ctx.io.stdout(`${JSON.stringify({
            schema_version: 1,
            type: "task-progress",
            task_id: taskId,
            revision: observation.revision ?? null,
            phase: observation.phase,
            outcome: observation.outcome ?? null,
            progress: observation.progress ?? null,
            message: observation.message ?? null
          })}
`);
        }
      });
    }
  };
}
function cancelCommand() {
  return {
    verb: "cancel",
    summary: "Request Task cancellation",
    positionals: [{ name: "task_id", description: "Opaque Task ID", required: true }],
    options: [
      { name: "recursive", description: "Request cancellation for descendants", type: "boolean" },
      {
        name: "expected-revision",
        property: "expected_revision",
        description: "Optimistic revision fence",
        type: "integer"
      }
    ],
    inputSchema: {
      type: "object",
      properties: {
        task_id: { type: "string", minLength: 1 },
        recursive: { type: "boolean" },
        expected_revision: { type: "integer", minimum: 0 }
      },
      required: ["task_id"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$c,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos task cancel t-0123456789abcdef0123456789abcdef --recursive"],
    handler: async (ctx, input) => {
      const taskId = requiredInputString(input, "task_id");
      return await callService(
        ctx,
        TASK_MANAGER,
        "request_control",
        compact({
          task_id: taskId,
          action: "Cancel",
          request_id: ctx.idempotencyKey ?? `ctl-${crypto.randomUUID().replaceAll("-", "")}`,
          recursive: input.recursive === true,
          expected_revision: input.expected_revision
        })
      );
    }
  };
}
function retryCommand() {
  return {
    verb: "retry",
    summary: "Create a new Task through the owning domain retry handler",
    positionals: [{ name: "task_id", description: "Failed terminal Task ID", required: true }],
    options: [{
      name: "no-wait",
      property: "no_wait",
      description: "Return after creation",
      type: "boolean"
    }],
    inputSchema: {
      type: "object",
      properties: {
        task_id: { type: "string", minLength: 1 },
        no_wait: { type: "boolean" }
      },
      required: ["task_id"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$c,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "either",
    requiresSession: true,
    examples: ["buckyos --idempotency-key retry-42 task retry t-0123456789abcdef0123456789abcdef"],
    handler: async (ctx, input) => {
      const taskId = requiredInputString(input, "task_id");
      const oldEnvelope = expectObject$4(
        await callService(ctx, TASK_MANAGER, "get_task", { task_id: taskId }),
        "TaskManager get_task response"
      );
      const oldTask = expectObject$4(oldEnvelope.task ?? oldEnvelope, "TaskManager task");
      if (oldTask.phase !== "Terminal" || oldTask.outcome !== "Failed") {
        throw new UsageError("TASK_NOT_RETRYABLE", "only a terminal failed Task can be retried");
      }
      const response = expectObject$4(
        await callService(ctx, CONTROL_PANEL$2, "task.retry", {
          task_id: taskId,
          idempotency_key: ctx.idempotencyKey ?? `retry-${crypto.randomUUID()}`
        }),
        "Control Panel task.retry response"
      );
      const retryTaskId = expectString$2(response.task_id, "task.retry.task_id");
      if (retryTaskId === taskId || response.retry_of !== taskId) {
        invalidResponse$1("task.retry identity");
      }
      if (input.no_wait === true)
        return response;
      return await waitForTask(ctx, retryTaskId);
    }
  };
}
function taskIdSchema() {
  return {
    type: "object",
    properties: { task_id: { type: "string", minLength: 1 } },
    required: ["task_id"],
    additionalProperties: false
  };
}
function pageSchema() {
  return {
    type: "object",
    properties: {
      items: { type: "array", items: {} },
      next_cursor: {}
    },
    required: ["items", "next_cursor"],
    additionalProperties: false
  };
}
function normalizePhase(value) {
  const normalized = value.trim().toLowerCase();
  const phase = ["promised", "accepted", "running", "waiting", "paused", "terminal"].find((candidate) => candidate === normalized);
  if (!phase)
    throw new UsageError("INVALID_ARGUMENT", `unknown Task phase: ${value}`);
  return phase[0].toUpperCase() + phase.slice(1);
}
function normalizeLimit(value) {
  if (value === void 0)
    return void 0;
  if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > 500) {
    throw new UsageError("INVALID_ARGUMENT", "limit must be an integer between 1 and 500");
  }
  return Number(value);
}
function compact(value) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== void 0));
}
function invalidResponse$1(label) {
  throw new ToolError("INVALID_SERVICE_RESPONSE", `${label} is invalid`, EXIT_INTERNAL);
}
const sdk = provisionSdk;
const OBJECT_OUTPUT$b = { type: "object", additionalProperties: true };
const ROOT_OPTION = {
  name: "root",
  description: "Installed BuckyOS root on this machine (BUCKYOS_ROOT); read by status/check, written by activate",
  type: "string",
  required: true
};
const TARGET_OPTIONS = [
  ROOT_OPTION,
  {
    name: "domain",
    description: "Fixed public host name; Owner DID and Zone DID become did:web:<domain>",
    type: "string",
    required: true
  },
  {
    name: "owner-name",
    property: "owner_name",
    description: "Local administrator / OwnerDocument name (lowercase DNS label)",
    type: "string",
    required: true
  },
  {
    name: "owner-key-backup",
    property: "owner_key_backup",
    description: "New file for the Owner private-key recovery copy; its directory must exist and the file must not",
    type: "string",
    required: true
  },
  {
    name: "public-ip",
    property: "public_ip",
    description: "Fixed public IP used only for the A/AAAA record instructions",
    type: "string"
  },
  {
    name: "rtcp-port",
    property: "rtcp_port",
    description: "RTCP port, default 2980",
    type: "integer"
  },
  {
    name: "guest-access",
    property: "guest_access",
    description: "Enable guest access in the first-boot configuration",
    type: "boolean"
  }
];
const TARGET_INPUT_PROPERTIES = {
  root: { type: "string", minLength: 1 },
  domain: { type: "string", minLength: 1 },
  owner_name: { type: "string", minLength: 1 },
  owner_key_backup: { type: "string", minLength: 1 },
  public_ip: { type: "string" },
  rtcp_port: { type: "integer", minimum: 1 },
  guest_access: { type: "boolean" }
};
const TARGET_REQUIRED = ["root", "domain", "owner_name", "owner_key_backup"];
const POLICY_NOTE = "Paths are read from argv by the launcher to grant the minimal filesystem permissions; root and owner_key_backup given only inside --input are limited to the policy roots (cwd, and the paired BUCKYOS_ROOT of the system distribution).";
function createProvisionModule(dependencies = {}) {
  const deps = {
    inspect: dependencies.inspect ?? sdk.inspectActivationRoot,
    check: dependencies.check ?? sdk.checkOfflineActivation,
    activate: dependencies.activate ?? sdk.activateOfflineZone
  };
  return {
    name: "provision",
    summary: "Activate an installed BuckyOS root on this machine (first Zone, Owner, and OOD)",
    commands: [statusCommand(deps), checkCommand(deps), activateCommand(deps)]
  };
}
function statusCommand(deps) {
  return {
    verb: "status",
    summary: "Inspect the local activation material of an installed BuckyOS root",
    description: "Read-only. Reports not_installed, unactivated, partial, configured, or invalid from the files under the root; configured only means the first-boot material is complete and internally consistent (startup_required=true). Service health, DNS, TLS, and public DID discovery are not checked. " + POLICY_NOTE,
    options: [ROOT_OPTION],
    inputSchema: {
      type: "object",
      properties: { root: { type: "string", minLength: 1 } },
      required: ["root"],
      additionalProperties: false
    },
    outputSchema: {
      ...OBJECT_OUTPUT$b,
      properties: {
        root: { type: "string" },
        state: {
          type: "string",
          enum: ["not_installed", "unactivated", "partial", "configured", "invalid"]
        },
        startup_required: { type: "boolean" }
      },
      required: ["root", "state", "startup_required"]
    },
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: false,
    execution: "local",
    networkAccess: false,
    examples: ["buckyos provision status --root /opt/buckyos"],
    handler: async (ctx, input) => {
      const root = resolvePath(ctx, requiredString(input, "root"));
      await assertHostAccess(root, "read");
      return statusView(await runSdk(() => deps.inspect(root)));
    }
  };
}
function checkCommand(deps) {
  return {
    verb: "check",
    summary: "Validate activation parameters and the target root without writing anything",
    description: "Read-only precheck shared with activate: parameters, target state, and the owner key backup location. No keys are generated, no backup is written, and no operation is produced; activate re-validates the target itself. Fails with the first problem code when the target is not ready. " + POLICY_NOTE,
    options: TARGET_OPTIONS,
    inputSchema: {
      type: "object",
      properties: TARGET_INPUT_PROPERTIES,
      required: TARGET_REQUIRED,
      additionalProperties: false
    },
    outputSchema: {
      ...OBJECT_OUTPUT$b,
      properties: {
        ready: { type: "boolean" },
        root: { type: "string" },
        state: { type: "string" }
      },
      required: ["ready", "root", "state"]
    },
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: false,
    execution: "local",
    networkAccess: false,
    examples: [
      "buckyos provision check --root /opt/buckyos --domain corp.example.com --owner-name admin --owner-key-backup /secure-backup/corp-owner.pem"
    ],
    handler: async (ctx, input) => {
      const options = activationOptions(ctx, input);
      await assertHostAccess(options.rootDir, "read");
      await assertHostAccess(getHost().path.dirname(options.ownerKeyBackupPath), "read");
      const precheck = await runSdk(() => deps.check(options));
      if (!precheck.ready)
        throw precheckError(precheck);
      return precheckView(precheck);
    }
  };
}
function activateCommand(deps) {
  return {
    verb: "activate",
    summary: "Activate the root: create the first Zone, Owner, and OOD identity and the first-boot configuration",
    description: "Privileged local write. Generates random Ed25519 Owner/device keys and current-time documents, saves the Owner private-key backup, then commits the identity, Zone, and start_config files; etc/node_identity.json is written last because node-daemon treats it as the activation switch. The administrator password is read from the secret admin_password field of --input JSON or from a hidden terminal prompt; there is no --admin-password option. Non-interactive runs require --yes. Repeated, partial, and invalid targets are rejected; there is no --force. After success restart BuckyOS through the installer or node control entry; this command never reports the Zone as online. " + POLICY_NOTE,
    options: TARGET_OPTIONS,
    inputSchema: {
      type: "object",
      properties: {
        ...TARGET_INPUT_PROPERTIES,
        admin_password: {
          type: "string",
          secret: true,
          description: "Administrator password (secret; --input JSON or hidden prompt only)"
        }
      },
      required: TARGET_REQUIRED,
      additionalProperties: false
    },
    outputSchema: {
      ...OBJECT_OUTPUT$b,
      properties: {
        root: { type: "string" },
        state: { type: "string", enum: ["configured"] },
        startup_required: { type: "boolean" }
      },
      required: ["root", "state", "startup_required"]
    },
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "privileged" },
    asyncMode: "sync",
    requiresSession: false,
    execution: "local",
    networkAccess: false,
    examples: [
      "buckyos provision activate --root /opt/buckyos --domain corp.example.com --owner-name admin --owner-key-backup /secure-backup/corp-owner.pem",
      "buckyos --non-interactive --yes --input activation.json provision activate --root /opt/buckyos --owner-key-backup /secure-backup/corp-owner.pem"
    ],
    handler: async (ctx, input) => {
      const options = activationOptions(ctx, input);
      const backupDirectory = getHost().path.dirname(options.ownerKeyBackupPath);
      await assertHostAccess(options.rootDir, "read");
      await assertHostAccess(options.rootDir, "write");
      await assertHostAccess(backupDirectory, "read");
      await assertHostAccess(backupDirectory, "write");
      const precheck = await runSdk(() => deps.check(options));
      if (!precheck.ready)
        throw precheckError(precheck);
      const adminPassword = await obtainAdminPassword(ctx, input);
      await confirmActivation(ctx, precheck);
      const result = await runSdk(
        () => deps.activate({ ...options, adminPassword, traceId: ctx.traceId })
      );
      return resultView(ctx, input, result);
    }
  };
}
function activationOptions(ctx, input) {
  return {
    rootDir: resolvePath(ctx, requiredString(input, "root")),
    domain: requiredString(input, "domain"),
    ownerName: requiredString(input, "owner_name"),
    ownerKeyBackupPath: resolvePath(ctx, requiredString(input, "owner_key_backup")),
    publicIp: optionalString(input, "public_ip"),
    rtcpPort: typeof input.rtcp_port === "number" ? input.rtcp_port : void 0,
    guestAccess: input.guest_access === true
  };
}
function requiredString(input, key) {
  const value = optionalString(input, key);
  if (!value)
    throw new UsageError("INVALID_ARGUMENT", `${key} is required`);
  return value;
}
function optionalString(input, key) {
  const value = input[key];
  return typeof value === "string" && value.trim() ? value.trim() : void 0;
}
function resolvePath(ctx, value) {
  const path = getHost().path;
  return path.isAbsolute(value) ? path.resolve(value) : path.resolve(ctx.cwd, value);
}
async function assertHostAccess(path, operation2) {
  try {
    await getHost().assertAccess(path, operation2);
  } catch (error) {
    if (isHostError(error, "PermissionDenied")) {
      throw new ToolError(
        "HOST_ACCESS_DENIED",
        `${error.message}; pass the path on the command line (--root / --owner-key-backup) so the launcher can grant it`,
        EXIT_PERMISSION,
        false,
        { path, operation: operation2 }
      );
    }
    throw error;
  }
}
async function obtainAdminPassword(ctx, input) {
  if (typeof input.admin_password === "string")
    return input.admin_password;
  if (ctx.config.nonInteractive) {
    throw new UsageError(
      "SECRET_REQUIRED",
      "admin_password must be provided through --input JSON in non-interactive mode"
    );
  }
  if (!ctx.io.inputIsTerminal) {
    throw new UsageError(
      "SECRET_INPUT_UNAVAILABLE",
      "the administrator password requires an interactive terminal or --input JSON"
    );
  }
  const host2 = getHost();
  let password;
  let confirmation;
  try {
    password = await host2.readSecret("Administrator password: ");
    confirmation = await host2.readSecret("Confirm administrator password: ");
  } catch (error) {
    if (isHostError(error, "PermissionDenied")) {
      throw new UsageError("SECRET_INPUT_UNAVAILABLE", error.message);
    }
    throw error;
  }
  if (password !== confirmation) {
    throw new UsageError("PASSWORD_MISMATCH", "the administrator passwords do not match");
  }
  return password;
}
async function confirmActivation(ctx, precheck) {
  if (ctx.confirmed)
    return;
  if (ctx.config.nonInteractive) {
    throw new ToolError(
      "CONFIRMATION_REQUIRED",
      "provision activate requires --yes in non-interactive mode",
      EXIT_PERMISSION
    );
  }
  if (!ctx.io.inputIsTerminal) {
    throw new ToolError(
      "CONFIRMATION_REQUIRED",
      "provision activate requires an interactive terminal or --yes",
      EXIT_PERMISSION
    );
  }
  await ctx.io.stderr(
    [
      "Activation summary",
      `  BUCKYOS_ROOT : ${precheck.rootDir}`,
      `  Owner/Zone   : ${precheck.zoneDid}`,
      `  Device       : ${precheck.deviceDid}`,
      `  Admin        : ${precheck.ownerName}`,
      `  Network      : ${"wan"} (no SN, no BNS)`,
      `  RTCP port    : ${precheck.rtcpPort}`,
      `  Guest access : ${precheck.guestAccess}`,
      `  Owner backup : ${precheck.ownerKeyBackup.path}`,
      ""
    ].join("\n")
  );
  const answer = (await ctx.io.prompt("Write this activation to disk? [y/N] "))?.trim().toLowerCase();
  if (answer !== "y" && answer !== "yes") {
    throw new ToolError("CONFIRMATION_DECLINED", "activation was declined", EXIT_PERMISSION);
  }
}
function isSdkError(error) {
  return error instanceof Error && error.name === "ActivationError" && typeof error.code === "string";
}
async function runSdk(run) {
  try {
    return await run();
  } catch (error) {
    if (isSdkError(error)) {
      const exitCode = error.code === "INVALID_ARGUMENT" ? EXIT_USAGE : error.code === "ACTIVATION_COMMIT_FAILED" ? EXIT_PARTIAL : EXIT_OPERATION;
      throw new ToolError(error.code, error.message, exitCode, false, error.details ?? {});
    }
    throw error;
  }
}
function precheckError(precheck) {
  const [first] = precheck.problems;
  const single = precheck.problems.length === 1;
  return new ToolError(
    single ? first.code : "ACTIVATION_PRECHECK_FAILED",
    single ? first.message : `activation precheck failed: ${precheck.problems.map((p) => p.message).join("; ")}`,
    EXIT_OPERATION,
    false,
    precheckView(precheck)
  );
}
function statusView(status) {
  return {
    root: status.rootDir,
    state: status.state,
    startup_required: status.startupRequired,
    observed_at: status.observedAt,
    zone_did: status.zoneDid,
    owner_did: status.ownerDid,
    device_did: status.deviceDid,
    device_name: status.deviceName,
    access_hostname: status.accessHostname,
    files: status.files.map((file) => ({
      path: file.path,
      role: file.role,
      required: file.required,
      secret: file.secret,
      present: file.present
    })),
    problems: status.problems,
    warnings: status.warnings,
    lock: status.lock ? {
      path: status.lock.path,
      stage: status.lock.stage,
      trace_id: status.lock.traceId,
      started_at: status.lock.startedAt,
      domain: status.lock.domain,
      committed_files: status.lock.committedFiles,
      owner_key_backup: status.lock.ownerKeyBackupPath,
      corrupt: status.lock.corrupt
    } : null
  };
}
function precheckView(precheck) {
  return {
    ready: precheck.ready,
    root: precheck.rootDir,
    state: precheck.state,
    domain: precheck.domain,
    owner_name: precheck.ownerName,
    owner_did: precheck.ownerDid,
    zone_did: precheck.zoneDid,
    device_did: precheck.deviceDid,
    device_name: precheck.deviceName,
    access_hostname: precheck.accessHostname,
    rtcp_port: precheck.rtcpPort,
    guest_access: precheck.guestAccess,
    public_ip: precheck.publicIp,
    dns_records: precheck.dnsRecords,
    owner_key_backup: {
      path: precheck.ownerKeyBackup.path,
      directory_exists: precheck.ownerKeyBackup.directoryExists,
      exists: precheck.ownerKeyBackup.exists
    },
    planned_files: precheck.plannedFiles,
    problems: precheck.problems,
    target: statusView(precheck.status)
  };
}
function resultView(ctx, input, result) {
  const dnsNotes = [
    ...result.dnsRecords.map((record) => `${record.type} ${record.name} ${record.value}`),
    ...result.publicIp ? [] : [`A/AAAA ${result.domain} <this node's fixed public IP>`],
    `The address record is also saved in etc/zone_dns_records.json under ${result.rootDir}.`,
    `Local boot uses etc/${result.domain}.zone.json; no DNS BOOT/PKX/DEV records are required.`,
    "TLS/ACME is not provided by SN in this mode; configure it on the public gateway."
  ];
  return {
    root: result.rootDir,
    state: result.state,
    startup_required: result.startupRequired,
    domain: result.domain,
    owner_name: result.ownerName,
    owner_did: result.ownerDid,
    zone_did: result.zoneDid,
    device_did: result.deviceDid,
    device_name: result.deviceName,
    access_hostname: result.accessHostname,
    rtcp_port: result.rtcpPort,
    guest_access: result.guestAccess,
    public_ip: result.publicIp,
    document_iat: result.documentIat,
    document_exp: result.documentExp,
    owner_key_backup: result.ownerKeyBackup,
    dns_records: result.dnsRecords,
    dns_notes: dnsNotes,
    committed_files: result.committedFiles,
    warnings: result.warnings,
    next_steps: [
      "Restart BuckyOS through the installer or the node control entry to leave activation mode and boot the new Zone.",
      "Check the running Zone afterwards with system status; activation does not verify service health, DNS, or TLS.",
      `Keep the Owner private-key backup ${result.ownerKeyBackup.path} offline; it is the only recovery copy.`
    ],
    audit: {
      module: ctx.command.module,
      verb: ctx.command.verb,
      trace_id: ctx.traceId,
      tool_version: TOOL_VERSION,
      input_fingerprint: inputFingerprint(input)
    }
  };
}
function inputFingerprint(input) {
  const material = {};
  for (const key of Object.keys(TARGET_INPUT_PROPERTIES).sort()) {
    if (input[key] !== void 0)
      material[key] = input[key];
  }
  const hash = getHost().createHash("sha256");
  hash.update(new TextEncoder().encode(JSON.stringify(material)));
  return hash.digestHex();
}
const OBJECT_OUTPUT$a = { type: "object", additionalProperties: true };
const SKILLS_SUB_PKG = "agent_skills";
const SKILL_SCOPES = ["ui", "work"];
const IMPORT_SCOPES = ["work", "ui", "plan"];
const SOURCE_KINDS = ["pikg", "dir", "url", "did"];
const MAX_SKILL_PAYLOAD_BYTES = 64 * 1024 * 1024;
const SELF_IMPROVE_DUTIES = ["memory", "manuals", "tools"];
const MAX_IMPORT_TEXT_BYTES = 512 * 1024;
const AGENT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const AGENT_OPTION$1 = {
  name: "agent",
  property: "agent_id",
  description: "Agent ID; the Agent serves kRPC at /kapi/<agent_id>",
  type: "string",
  required: true
};
const KIND_OPTION = {
  name: "kind",
  description: "Skill kind",
  type: "string",
  enum: [...SKILL_KINDS]
};
const RUNTIME_OPTION = {
  name: "runtime",
  property: "runtime_id",
  description: "Runtime id (default: the private runtime)",
  type: "string"
};
const AGENT_PROPERTY = { type: "string", minLength: 1 };
const NAME_PROPERTY = { type: "string", minLength: 1 };
const KIND_PROPERTY = { type: "string", enum: [...SKILL_KINDS] };
function command$1(definition) {
  const { level, properties, required, ...rest } = definition;
  return {
    options: [AGENT_OPTION$1],
    inputSchema: {
      type: "object",
      properties: { agent_id: AGENT_PROPERTY, ...properties },
      required: ["agent_id", ...required ?? []],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$a,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level },
    asyncMode: "sync",
    requiresSession: true,
    ...rest
  };
}
function createSkillModule(dependencies = {}) {
  return {
    name: "skill",
    summary: "List, install, enable, and remove the work/plan/goal skills of an Agent",
    commands: [
      command$1({
        verb: "list",
        summary: "List the skills of an Agent",
        description: "Skills that no new session takes (disabled by the owner) are left out unless --all, which also lists the drafts waiting for the owner. --scope selects work skills by scope. --stats adds how often each manual was frozen, and the count of work created without any manual.",
        options: [
          AGENT_OPTION$1,
          KIND_OPTION,
          { name: "scope", description: "Work skills whose scope includes this", type: "string", enum: SKILL_SCOPES },
          { name: "all", description: "Include skills that are not enabled, and drafts", type: "boolean" },
          { name: "stats", description: "Include usage", type: "boolean" }
        ],
        level: "read",
        properties: {
          kind: KIND_PROPERTY,
          scope: { type: "string", enum: SKILL_SCOPES },
          all: { type: "boolean" },
          stats: { type: "boolean" }
        },
        examples: [
          "buckyos skill list --agent jarvis.example.zone",
          "buckyos skill list --agent jarvis.example.zone --kind work --scope ui",
          "buckyos skill list --agent jarvis.example.zone --all --stats"
        ],
        handler: async (ctx, input) => await listCommand$2(ctx, input)
      }),
      command$1({
        verb: "status",
        summary: "The work skills of an Agent as the owner sees them: scope, whether each is off, the platforms it declares, and the extension package each of its commands comes from",
        description: 'Nothing is checked on any machine: whether a command is there is found out when it runs, and an online item of an extension package (such as the browser of ext-core) is downloaded the first time it is used. Platforms are shown only when the manual declares them. Each command of a manual is shown with the extension package it comes from ("not installed": the Zone does not have that package) or as one no extension package provides; the commands of the standard layer are not listed. --json gives the whole skills.status answer.',
        options: [AGENT_OPTION$1, { name: "json", description: "The whole skills.status answer instead of one row per skill", type: "boolean" }],
        level: "read",
        properties: { json: { type: "boolean" } },
        examples: [
          "buckyos --output table skill status --agent jarvis.example.zone",
          "buckyos skill status --agent jarvis.example.zone --json"
        ],
        handler: async (ctx, input) => {
          const agentId = agentIdFrom(input);
          const answer = expectObject(await callService(ctx, agentId, "skills.status", {}), "skills.status");
          if (input.json === true)
            return answer;
          const skills = Array.isArray(answer.skills) ? answer.skills.filter((item) => item && typeof item === "object") : [];
          return { agent_id: agentId, skills: skillStatusRows(skills) };
        }
      }),
      command$1({
        verb: "install",
        summary: "Install skills into an Agent: plan, confirm, install",
        description: "The source is a skill PIKG (local file or HTTP(S) URL, app_type agent_skills, at most 64 MiB), a directory laid out like its agent_skills sub package (cmd_skills/, plan_skills/, goal_skills/; the package is named after the directory), or --draft <slug> for a draft in the AgentRoot. A PIKG is checked here, put into the Zone through the Control Panel (apps.staging.finalize) and read by the Agent itself, which checks it again and assesses its security and risk level (a URL is a link source); its identity is its AppId, the same version with other content and a lower version are refused, and a newer version removes the skills it no longer has. A PIKG goes onto an Agent whose owner is a Zone administrator: the owner installs it, or a read-write Agent of the owner does, on itself or on another Agent of the same owner, when the risk level of the package is not high. A high one, a directory and a draft are for the owner: run by an Agent, the command stops with PASSWORD_REQUIRED and the command for the owner to run; a read-only Agent installs nothing (PERMISSION_DENIED). A skill is text only: a package with tools/ (commands, install scripts) or a file that is not UTF-8 text is refused; commands come from the standard layer or from extension packages (buckyos ext-tools) and a manual only names them in `commands`. The Agent plans the installation first (nothing is written): the plan, its levels and risk findings are shown and must be confirmed; --yes accepts every risk level. Installing is checking and copying: nothing runs. Sessions created before keep their frozen manuals.",
        positionals: [{ name: "source", description: "Skill .pikg file, skill directory, or HTTP(S) URL", required: false }],
        options: [
          AGENT_OPTION$1,
          { name: "from", description: "Force source type", type: "string", enum: SOURCE_KINDS },
          { name: "draft", description: "Install this draft of the AgentRoot (skills_drafts/<slug>) instead of a source", type: "string" },
          { name: "replace", description: "Replace skills of the same names from another package (another AppId)", type: "boolean" }
        ],
        level: "write",
        properties: {
          source: { type: "string", minLength: 1 },
          from: { type: "string", enum: SOURCE_KINDS },
          draft: { type: "string", minLength: 1 },
          replace: { type: "boolean" }
        },
        examples: [
          "buckyos skill install ./dapp_dist/hello-skills-0.1.0.pikg --agent jarvis.example.zone",
          "buckyos --yes skill install ./skills --agent jarvis.example.zone --replace",
          "buckyos skill install https://example.com/hello-skills-0.1.0.pikg --agent jarvis.example.zone",
          "buckyos skill install --draft notes-to-slides --agent jarvis.example.zone"
        ],
        handler: async (ctx, input) => await installCommand(ctx, input, dependencies)
      }),
      command$1({
        verb: "remove",
        summary: "Remove an installed skill from an Agent",
        description: "Only installed and imported skills can be removed. Without --kind the kind is looked up by name. An Agent removes only skills a skill PIKG installed whose recorded risk level is not high; anything else stops with PASSWORD_REQUIRED and the command for the owner to run.",
        positionals: [{ name: "name", description: "Skill name" }],
        options: [AGENT_OPTION$1, KIND_OPTION],
        level: "destructive",
        properties: { name: NAME_PROPERTY, kind: KIND_PROPERTY },
        required: ["name"],
        examples: ["buckyos --yes skill remove hello --agent jarvis.example.zone --kind work"],
        handler: async (ctx, input) => {
          const agentId = agentIdFrom(input);
          const name = requiredInputString(input, "name");
          const kind = await kindOf(ctx, agentId, name, input);
          await confirm$2(ctx, "skill remove", `Remove ${kind} skill ${name} from ${agentId}?`);
          const ownerCommand = `buckyos skill remove ${name} --kind ${kind} --agent ${agentId}`;
          const removed = await callPackageMethod(ctx, agentId, "skills.remove", { kind, name }, ownerCommand);
          return { agent_id: agentId, removed: expectObject(removed, "skills.remove") };
        }
      }),
      command$1({
        verb: "uninstall",
        summary: "Remove every skill a package installed into an Agent",
        description: "The package is named by its AppId (install.pikg.app_id in skill list --json); a directory or draft install by its package name. A skill of the Agent package one of them had replaced comes back. An Agent uninstalls a skill PIKG whose recorded risk level is not high; anything else stops with PASSWORD_REQUIRED and the command for the owner to run.",
        positionals: [{ name: "app_id", description: "AppId of the skill package" }],
        level: "destructive",
        properties: { app_id: NAME_PROPERTY },
        required: ["app_id"],
        examples: ["buckyos --yes skill uninstall hello-skills.devtest.bns.did --agent jarvis.example.zone"],
        handler: async (ctx, input) => {
          const agentId = agentIdFrom(input);
          const appId = requiredInputString(input, "app_id");
          await confirm$2(ctx, "skill uninstall", `Remove every skill of ${appId} from ${agentId}?`);
          const ownerCommand = `buckyos skill uninstall ${appId} --agent ${agentId}`;
          const removed = expectObject(await callPackageMethod(ctx, agentId, "skills.remove", { app_id: appId }, ownerCommand), "skills.remove");
          return { agent_id: agentId, ...removed };
        }
      }),
      command$1({
        verb: "disable",
        summary: "Disable a skill of an Agent: no new session takes it",
        description: "Any skill can be disabled, package ones included. Running sessions keep what they froze. Without --kind the kind is looked up by name.",
        positionals: [{ name: "name", description: "Skill name" }],
        options: [AGENT_OPTION$1, KIND_OPTION, { name: "reason", description: "Why, for the record", type: "string" }],
        level: "write",
        properties: { name: NAME_PROPERTY, kind: KIND_PROPERTY, reason: { type: "string" } },
        required: ["name"],
        examples: ['buckyos skill disable aigc_video --agent jarvis.example.zone --reason "no provider"'],
        handler: async (ctx, input) => await setEnabled(ctx, input, false)
      }),
      command$1({
        verb: "enable",
        summary: "Enable a disabled skill of an Agent",
        positionals: [{ name: "name", description: "Skill name" }],
        options: [AGENT_OPTION$1, KIND_OPTION],
        level: "write",
        properties: { name: NAME_PROPERTY, kind: KIND_PROPERTY },
        required: ["name"],
        examples: ["buckyos skill enable aigc_video --agent jarvis.example.zone"],
        handler: async (ctx, input) => await setEnabled(ctx, input, true)
      }),
      command$1({
        verb: "ui-list",
        summary: "The work skills every new conversation (UI session) of the Agent takes",
        level: "read",
        properties: {},
        examples: ["buckyos skill ui-list --agent jarvis.example.zone"],
        handler: async (ctx, input) => {
          const agentId = agentIdFrom(input);
          return { agent_id: agentId, ...await uiGet(ctx, agentId) };
        }
      }),
      command$1({
        verb: "ui-add",
        summary: "Add a skill whose scope includes ui to the conversations of the Agent",
        description: "Takes effect in conversations created afterwards. The result gives total_bytes: every conversation carries that much manual text.",
        positionals: [{ name: "name", description: "Skill name" }],
        level: "write",
        properties: { name: NAME_PROPERTY },
        required: ["name"],
        examples: ["buckyos skill ui-add share --agent jarvis.example.zone"],
        handler: async (ctx, input) => await uiChange(ctx, input, true)
      }),
      command$1({
        verb: "ui-remove",
        summary: "Take a skill out of the conversations of the Agent",
        positionals: [{ name: "name", description: "Skill name" }],
        level: "write",
        properties: { name: NAME_PROPERTY },
        required: ["name"],
        examples: ["buckyos skill ui-remove share --agent jarvis.example.zone"],
        handler: async (ctx, input) => await uiChange(ctx, input, false)
      }),
      command$1({
        verb: "ui-reset",
        summary: "Put the conversations of the Agent back on the skills its template names",
        description: "Takes effect in conversations created afterwards; the template is agent.toml [session.ui] default_cmd_skills.",
        level: "write",
        properties: {},
        examples: ["buckyos skill ui-reset --agent jarvis.example.zone"],
        handler: async (ctx, input) => {
          const agentId = agentIdFrom(input);
          const ui = expectObject(await callService(ctx, agentId, "skills.ui_set", { names: null }), "skills.ui_set");
          return { agent_id: agentId, ...ui };
        }
      }),
      command$1({
        verb: "self-improve",
        summary: "Show or switch the duties of the Agent's self improvement Goal",
        description: `Without arguments, shows each duty (${SELF_IMPROVE_DUTIES.join(", ")}) and whether it is on. With <duty> on|off, switches it: memory consolidates Memory, manuals revises the Agent's own manuals and drafts new ones, tools lets it make tools.`,
        positionals: [
          { name: "duty", description: `One of ${SELF_IMPROVE_DUTIES.join(", ")}`, required: false },
          { name: "switch", description: "on or off", required: false }
        ],
        level: "write",
        properties: { duty: { type: "string", enum: SELF_IMPROVE_DUTIES }, switch: { type: "string", enum: ["on", "off"] } },
        examples: ["buckyos skill self-improve --agent jarvis.example.zone", "buckyos skill self-improve tools off --agent jarvis.example.zone"],
        handler: async (ctx, input) => await selfImprove(ctx, input)
      }),
      command$1({
        verb: "import",
        summary: "Hand a text to the Agent to turn into a skill draft",
        description: "Reads the text from a file, an HTTP(S) URL, or stdin (-). The Agent starts a work session that writes a draft under skills_drafts/; nothing is installed. The owner reads the draft (skill drafts, skill draft-show) and installs it with skill install --draft <slug>.",
        positionals: [{ name: "source", description: "Text file, HTTP(S) URL, or - for stdin" }],
        options: [
          AGENT_OPTION$1,
          { name: "name", description: "Slug of the draft", type: "string" },
          { name: "scope", description: "What to make of it", type: "string", enum: IMPORT_SCOPES },
          { ...RUNTIME_OPTION, description: "Runtime the commands the text names are checked on (default: the private runtime)" }
        ],
        level: "write",
        properties: {
          source: { type: "string", minLength: 1 },
          name: { type: "string", minLength: 1 },
          scope: { type: "string", enum: IMPORT_SCOPES },
          runtime_id: { type: "string", minLength: 1 }
        },
        required: ["source"],
        examples: [
          "buckyos skill import ./notes/release-checklist.md --agent jarvis.example.zone --name release_checklist",
          "cat howto.md | buckyos skill import - --agent jarvis.example.zone --scope plan"
        ],
        handler: async (ctx, input) => await importCommand$1(ctx, input, dependencies)
      }),
      command$1({
        verb: "drafts",
        summary: "List the skill drafts of an Agent that wait for the owner",
        level: "read",
        properties: {},
        examples: ["buckyos skill drafts --agent jarvis.example.zone"],
        handler: async (ctx, input) => {
          const agentId = agentIdFrom(input);
          const drafts = await listDrafts(ctx, agentId);
          return { agent_id: agentId, total: drafts.length, drafts };
        }
      }),
      command$1({
        verb: "draft-show",
        summary: "Show a skill draft, or one of its files",
        positionals: [{ name: "slug", description: "Draft slug" }],
        options: [AGENT_OPTION$1, { name: "file", description: "Draft-relative path of a file to print", type: "string" }],
        level: "read",
        properties: { slug: NAME_PROPERTY, file: { type: "string", minLength: 1 } },
        required: ["slug"],
        examples: [
          "buckyos skill draft-show release_checklist --agent jarvis.example.zone",
          "buckyos skill draft-show release_checklist --file cmd_skills/release_checklist/SKILL.md --agent jarvis.example.zone"
        ],
        handler: async (ctx, input) => {
          const agentId = agentIdFrom(input);
          const slug = requiredInputString(input, "slug");
          const file = inputString(input, "file");
          if (file) {
            const shown = expectObject(await callService(ctx, agentId, "skills.draft_file", { slug, file }), "skills.draft_file");
            return { agent_id: agentId, slug, file, text: shown.text };
          }
          const draft = (await listDrafts(ctx, agentId)).find((item) => item.slug === slug);
          if (!draft)
            throw new ToolError("RESOURCE_NOT_FOUND", `Agent ${agentId} has no skill draft ${slug}`);
          return { agent_id: agentId, ...draft, install_command: `buckyos skill install --draft ${slug} --agent ${agentId}` };
        }
      }),
      command$1({
        verb: "draft-discard",
        summary: "Delete a skill draft",
        positionals: [{ name: "slug", description: "Draft slug" }],
        level: "destructive",
        properties: { slug: NAME_PROPERTY },
        required: ["slug"],
        examples: ["buckyos --yes skill draft-discard release_checklist --agent jarvis.example.zone"],
        handler: async (ctx, input) => {
          const agentId = agentIdFrom(input);
          const slug = requiredInputString(input, "slug");
          await confirm$2(ctx, "skill draft-discard", `Discard skill draft ${slug} of ${agentId}?`);
          await callService(ctx, agentId, "skills.draft_discard", { slug });
          return { agent_id: agentId, discarded: slug };
        }
      })
    ]
  };
}
async function listCommand$2(ctx, input) {
  const agentId = agentIdFrom(input);
  const scope = inputString(input, "scope");
  let kind = inputString(input, "kind");
  if (scope) {
    if (kind && kind !== "work")
      throw new UsageError("ARGUMENT_CONFLICT", `--scope selects work skills; a ${kind} skill has no scope`);
    kind = "work";
  }
  const listed = (await listSkills(ctx, agentId, kind)).filter((skill) => {
    if (!scope)
      return true;
    const own = typeof skill.scope === "string" ? skill.scope.split(",").map((word) => word.trim()) : ["work"];
    return own.includes(scope);
  });
  const shown = input.all === true ? listed : listed.filter((skill) => skill.enabled !== false);
  const stats = input.stats === true;
  const skills = stats ? shown : shown.map(({ usage: _usage, ...skill }) => skill);
  const result = {
    agent_id: agentId,
    ...kind ? { kind } : {},
    ...scope ? { scope } : {},
    total: skills.length,
    not_enabled: listed.length - listed.filter((skill) => skill.enabled !== false).length,
    skills
  };
  if (stats) {
    const state = expectObject(await callService(ctx, agentId, "skills.state", {}), "skills.state");
    const usage2 = state.usage && typeof state.usage === "object" ? state.usage : {};
    result.usage_none = usage2.none ?? { frozen: 0, last_ms: 0 };
  }
  if (input.all === true)
    result.drafts = await listDrafts(ctx, agentId);
  return result;
}
async function setEnabled(ctx, input, enabled) {
  const agentId = agentIdFrom(input);
  const name = requiredInputString(input, "name");
  const kind = await kindOf(ctx, agentId, name, input);
  const reason = inputString(input, "reason");
  const skill = await callService(ctx, agentId, "skills.set_enabled", {
    kind,
    name,
    enabled,
    ...reason ? { reason } : {}
  });
  return { agent_id: agentId, skill: expectObject(skill, "skills.set_enabled") };
}
async function uiGet(ctx, agentId) {
  const ui = expectObject(await callService(ctx, agentId, "skills.ui_get", {}), "skills.ui_get");
  if (!Array.isArray(ui.names))
    invalidResponse("skills.ui_get");
  return { ...ui, names: ui.names.map(String) };
}
async function uiChange(ctx, input, add) {
  const agentId = agentIdFrom(input);
  const name = requiredInputString(input, "name");
  const current = await uiGet(ctx, agentId);
  const has = current.names.includes(name);
  if (!add && !has) {
    throw new ToolError("RESOURCE_NOT_FOUND", `${name} is not among the UI skills of ${agentId} (${current.names.join(", ") || "none"})`);
  }
  if (add && has)
    return { agent_id: agentId, changed: false, ...current };
  const names2 = add ? [...current.names, name] : current.names.filter((item) => item !== name);
  const ui = expectObject(await callService(ctx, agentId, "skills.ui_set", { names: names2 }), "skills.ui_set");
  return { agent_id: agentId, changed: true, ...ui };
}
const INSTALL_REFUSALS = {
  password_required: "PASSWORD_REQUIRED",
  session_not_allowed: "PERMISSION_DENIED",
  admin_required: "PERMISSION_DENIED"
};
function installRefusal(reason, message2, ownerCommand, details = {}) {
  const handOver = `Hand it to your owner: tell them what it is and why it needs them, and ask them to confirm it with their password (in Files or on the Agent's Skills page, or by running \`${ownerCommand}\` signed in as themselves).`;
  const text2 = reason !== "password_required" ? message2 : message2.includes("buckyos pikg sign") ? `${message2}
If you wrote this package, sign it with your own key (\`buckyos pikg sign <pikg> --as-agent\`) and install the signed file. If you did not, do not sign it: ${handOver}` : `${message2}
${handOver} Do not look for another way to do it.`;
  return new ToolError(INSTALL_REFUSALS[reason] ?? "PERMISSION_DENIED", text2, EXIT_PERMISSION, false, { reason, owner_command: ownerCommand, ...details });
}
async function callPackageMethod(ctx, agentId, method, params, ownerCommand) {
  try {
    return await callService(ctx, agentId, method, params);
  } catch (error) {
    const message2 = error instanceof Error ? error.message : String(error);
    const refused = /\[install:([a-z_]+)\][^"]*/.exec(message2);
    if (refused && refused[1] in INSTALL_REFUSALS)
      throw installRefusal(refused[1], refused[0], ownerCommand);
    throw error;
  }
}
async function selfImprove(ctx, input) {
  const agentId = agentIdFrom(input);
  const duty = inputString(input, "duty");
  const turn = inputString(input, "switch");
  if (duty && !turn)
    throw new UsageError("MISSING_ARGUMENT", `say on or off: buckyos skill self-improve ${duty} on|off`);
  if (turn && !duty)
    throw new UsageError("MISSING_ARGUMENT", "name the duty to switch");
  if (duty && turn) {
    const state2 = expectObject(
      await callService(ctx, agentId, "skills.self_improve_set", { duty, enabled: turn === "on" }),
      "skills.self_improve_set"
    );
    return { agent_id: agentId, changed: duty, duties: dutiesOf(state2) };
  }
  const state = expectObject(await callService(ctx, agentId, "skills.state", {}), "skills.state");
  return { agent_id: agentId, duties: dutiesOf(state) };
}
function dutiesOf(state) {
  const set = state.self_improve && typeof state.self_improve === "object" ? state.self_improve : {};
  return Object.fromEntries(SELF_IMPROVE_DUTIES.map((duty) => [duty, set[duty] !== false]));
}
async function installCommand(ctx, input, dependencies) {
  const agentId = agentIdFrom(input);
  const source = await skillSource(ctx, input, dependencies);
  try {
    return await installFrom(ctx, input, agentId, source);
  } finally {
    if (source.stagingHandle)
      await releaseStagingHandle(ctx, source.stagingHandle);
  }
}
async function installFrom(ctx, input, agentId, source) {
  const draft = inputString(input, "draft");
  const shown = source.summary.url ?? source.summary.path ?? inputString(input, "source");
  const ownerCommand = draft ? `buckyos skill install --draft ${draft} --agent ${agentId}` : `buckyos skill install ${shown} --agent ${agentId}`;
  const plan = expectObject(
    await callPackageMethod(ctx, agentId, "skills.install_plan", source.params, ownerCommand),
    "skills.install_plan"
  );
  const planDigest = plan.plan_digest;
  if (typeof planDigest !== "string" || !planDigest)
    invalidResponse("skills.install_plan");
  const blockers = Array.isArray(plan.blockers) ? plan.blockers : [];
  const refusal = blockers.find((blocker) => String(blocker.code) in INSTALL_REFUSALS);
  if (refusal)
    throw installRefusal(String(refusal.code), `[install:${refusal.code}] ${refusal.note}`, ownerCommand, { plan });
  if (blockers.length) {
    throw new ToolError("SKILL_PACKAGE_REFUSED", blockers.map((blocker) => String(blocker.note)).join("; "), 2, false, { plan });
  }
  if (!ctx.confirmed) {
    if (ctx.config.nonInteractive || !ctx.io.inputIsTerminal) {
      throw new ToolError(
        "CONFIRMATION_REQUIRED",
        `skill install requires --yes in non-interactive execution (risk: ${riskLevel(plan)})`,
        EXIT_PERMISSION,
        false,
        { plan }
      );
    }
    await ctx.io.stderr(planText(plan));
    await confirm$2(ctx, "skill install", `Install into ${agentId} (risk: ${riskLevel(plan)})?`);
  }
  const report = expectObject(
    await callPackageMethod(ctx, agentId, "skills.install", {
      ...source.params,
      plan_digest: planDigest,
      replace: input.replace === true
    }, ownerCommand),
    "skills.install"
  );
  return { agent_id: agentId, source: source.summary, ...source.extra, plan, ...report };
}
function riskLevel(plan) {
  const trust = plan.pikg && typeof plan.pikg === "object" ? plan.pikg.trust : void 0;
  if (typeof trust?.risk_level === "string")
    return trust.risk_level;
  const risk = plan.risk && typeof plan.risk === "object" ? plan.risk : {};
  return typeof risk.level === "string" ? risk.level : "unknown";
}
function trustedByText(trustedBy) {
  if (trustedBy.via === "publisher_table") {
    const origin = trustedBy.origin === "system" ? "added by an administrator" : "built in";
    return `publisher trust table of this Zone: ${trustedBy.publisher} (${origin}), key ${trustedBy.kid}, trust ${trustedBy.trust} for ${trustedBy.domain}`;
  }
  return `${trustedBy.publisher} resolves with authoritative evidence to the signing key`;
}
function planText(plan) {
  const lines = [`Install plan: ${plan.package}${plan.version ? ` ${plan.version}` : ""} (${plan.digest})`];
  const pikg2 = plan.pikg && typeof plan.pikg === "object" ? plan.pikg : void 0;
  if (pikg2) {
    const trust = pikg2.trust && typeof pikg2.trust === "object" ? pikg2.trust : {};
    const signer = trust.signer && typeof trust.signer === "object" ? trust.signer.signer_did : void 0;
    lines.push(`  AppId ${pikg2.app_id}; security: ${trust.security_level}${signer ? ` (signed by ${signer})` : ""}; risk: ${trust.risk_level}`);
    const trustedBy = trust.trusted_by && typeof trust.trusted_by === "object" ? trust.trusted_by : void 0;
    if (trustedBy)
      lines.push(`  Trusted because: ${trustedByText(trustedBy)}`);
    if (trust.counted_as_outside === true) {
      lines.push("  Risk counted as from outside: an Agent installs it and nobody this Zone knows signed it (an Agent signs what it built: buckyos pikg sign <pikg> --as-agent)");
    }
    const landing = plan.landing && typeof plan.landing === "object" ? plan.landing : {};
    const installed = landing.installed && typeof landing.installed === "object" ? landing.installed : void 0;
    if (installed)
      lines.push(`  Installed: ${installed.version} -> ${plan.version} (${landing.version_decision})`);
  }
  for (const item of Array.isArray(plan.skills) ? plan.skills : []) {
    const skill = item;
    const scope = typeof skill.scope === "string" ? ` [${skill.scope}]` : "";
    const replaces = skill.replaces ? `; replaces the ${skill.replaces} skill` : "";
    const commands = Array.isArray(skill.commands) && skill.commands.length ? `; commands: ${skill.commands.join(", ")}` : "";
    lines.push(`  ${skill.kind} ${skill.name}${scope}: ${skill.description ?? ""}${commands}${replaces}`);
  }
  for (const removed of Array.isArray(plan.removes) ? plan.removes : []) {
    lines.push(`  removes ${removed}: the new version no longer has it`);
  }
  const lacking = (Array.isArray(plan.command_sources) ? plan.command_sources : []).flatMap((item) => {
    const entry = item;
    const commands = Array.isArray(entry.commands) ? entry.commands : [];
    const short = commands.filter((command2) => !(typeof command2.package === "string" && command2.package && command2.installed === true));
    if (!short.length)
      return [];
    const packages = [...new Set(short.map((command2) => command2.package).filter((pkg) => typeof pkg === "string" && pkg))];
    return [
      `  ${entry.name}: ${short.map(commandSourceText).join(", ")}` + (packages.length ? `; extension packages that bring them: ${packages.join(", ")} (buckyos ext-tools enable)` : "")
    ];
  });
  if (lacking.length)
    lines.push("Commands no installed extension package brings:", ...lacking);
  const risk = plan.risk && typeof plan.risk === "object" ? plan.risk : {};
  lines.push(`Risk: ${riskLevel(plan)}`);
  for (const item of Array.isArray(risk.findings) ? risk.findings : []) {
    const finding = item;
    lines.push(`  [${finding.level}] ${finding.code} ${finding.where}: ${finding.note}`);
  }
  return `${lines.join("\n")}
`;
}
async function skillSource(ctx, input, dependencies) {
  const host2 = getHost();
  const draft = inputString(input, "draft");
  const raw = inputString(input, "source");
  const forced = inputString(input, "from");
  if (draft) {
    if (raw || forced)
      throw new UsageError("ARGUMENT_CONFLICT", "--draft takes no <source> and no --from: the Agent reads the draft itself");
    return { summary: { kind: "draft", draft }, params: { draft }, extra: {} };
  }
  if (!raw)
    throw new UsageError("MISSING_ARGUMENT", "a <source> or --draft <slug> is required");
  const local = host2.path.isAbsolute(raw) ? host2.path.resolve(raw) : host2.path.resolve(ctx.cwd, raw);
  let directory = forced === "dir";
  if (!forced && !/^https?:\/\//i.test(raw) && !isDidSource(raw)) {
    try {
      directory = (await host2.stat(local)).isDirectory;
    } catch (error) {
      if (!isHostError(error, "NotFound"))
        throw error;
    }
  }
  if (directory)
    return await directorySource(local);
  const classified = await classifySource(ctx, { source: raw, ...forced ? { from: forced === "did" ? "catalog" : forced } : {} });
  if (classified.kind === "catalog") {
    throw new ToolError(
      "SKILL_SOURCE_UNSUPPORTED",
      `${classified.display} names a Catalog App, and the Catalog cannot hand a skill PIKG to this tool yet: install from the .pikg file or its URL`,
      EXIT_UNAVAILABLE
    );
  }
  if (classified.kind === "pikg")
    return await pikgSource(ctx, classified.path, { kind: "pikg", path: classified.path }, dependencies, { kind: "cli" });
  await host2.mkdir(ctx.configStore.root, { recursive: true, mode: 448 });
  const temporary = await host2.makeTempDir({ dir: ctx.configStore.root, prefix: ".skill-pikg-" });
  try {
    const snapshot = await downloadPikg(classified.url, host2.path.join(temporary, "source.pikg"), dependencies.download, ctx.signal);
    return await pikgSource(ctx, snapshot.path, { kind: "url", url: snapshot.display }, dependencies, { kind: "link", note: snapshot.display });
  } finally {
    await host2.remove(temporary, { recursive: true }).catch(() => {
    });
  }
}
async function pikgSource(ctx, path, summary2, dependencies, origin) {
  const inspection = await inspectPikg(path);
  if (inspection.app.app_type !== SKILLS_SUB_PKG) {
    throw new UsageError(
      "NOT_A_SKILL_PACKAGE",
      `PIKG app_type is ${inspection.app.app_type}; a skill package has app_type ${SKILLS_SUB_PKG} (buckyos pikg init --kind agent-skills)`
    );
  }
  if ((await getHost().stat(path)).size > MAX_SKILL_PAYLOAD_BYTES) {
    throw new UsageError("SKILL_PACKAGE_TOO_LARGE", `a skill package is at most ${MAX_SKILL_PAYLOAD_BYTES} bytes`);
  }
  const staged = await (dependencies.stage ?? stageSkillPikg)(ctx, path);
  if (staged.pikg_digest.replace(/^sha256:/, "") !== inspection.pikg_digest.replace(/^sha256:/, "")) {
    if (staged.handle)
      await releaseStagingHandle(ctx, staged.handle);
    throw new ToolError("PIKG_DIGEST_MISMATCH", "the staged PIKG is not the file that was checked");
  }
  const pikg2 = { content_obj_id: staged.content_obj_id, pikg_digest: staged.pikg_digest };
  return {
    summary: summary2,
    params: { pikg: pikg2, source: origin },
    extra: { pikg_digest: inspection.pikg_digest, content_obj_id: staged.content_obj_id },
    stagingHandle: staged.handle
  };
}
async function stageSkillPikg(ctx, path) {
  const staging = await stageLocalPikg(ctx, path);
  if (!staging.content_obj_id) {
    await releaseStagingHandle(ctx, staging.handle);
    throw new ToolError(
      "INVALID_SERVICE_RESPONSE",
      "apps.staging.finalize returned no content_obj_id: the Control Panel cannot hand the package to the Agent",
      EXIT_INTERNAL
    );
  }
  return { content_obj_id: staging.content_obj_id, pikg_digest: staging.pikg_digest, handle: staging.handle };
}
async function directorySource(path) {
  const host2 = getHost();
  let root;
  let read2;
  try {
    root = await host2.realPath(path);
    if (!(await host2.stat(root)).isDirectory)
      throw new Error("not a directory");
    read2 = await readSkillDirectory(root, MAX_SKILL_PAYLOAD_BYTES);
  } catch (error) {
    throw new UsageError("INVALID_SKILL_SOURCE", `${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const name = host2.path.basename(root);
  const invalid = lintSkillPackage(name, read2.files).findings.find((finding) => finding.level === "error");
  if (invalid)
    throw new UsageError("INVALID_SKILL_PACKAGE", invalid.note);
  return {
    summary: { kind: "dir", path: root },
    params: { package: { package: name, version: "", files: packageFiles(read2.files) } },
    extra: read2.ignored.length ? { ignored_files: read2.ignored } : {}
  };
}
function packageFiles(files) {
  const out = {};
  for (const path of [...files.keys()].sort())
    out[path] = { content: base64(files.get(path).bytes) };
  return out;
}
async function importCommand$1(ctx, input, dependencies) {
  const host2 = getHost();
  const agentId = agentIdFrom(input);
  const raw = requiredInputString(input, "source");
  let text2;
  let source;
  if (raw === "-") {
    text2 = await (dependencies.readStdin ?? (() => host2.readStdin()))();
    source = "stdin";
  } else if (/^https?:\/\//i.test(raw)) {
    let url;
    try {
      url = new URL(raw);
    } catch {
      throw new UsageError("INVALID_ARGUMENT", `invalid URL: ${raw}`);
    }
    if (url.username || url.password)
      throw new UsageError("INVALID_ARGUMENT", "the URL must not contain credentials");
    try {
      text2 = await (dependencies.fetchText ?? fetchText)(url, ctx.signal);
    } catch (error) {
      if (error instanceof ToolError)
        throw error;
      ctx.signal.throwIfAborted();
      throw new ToolError("SKILL_IMPORT_FETCH_FAILED", `failed to fetch ${url.origin}${url.pathname}: ${error instanceof Error ? error.message : String(error)}`, EXIT_UNAVAILABLE, true);
    }
    source = `${url.origin}${url.pathname}`;
  } else {
    const path = host2.path.isAbsolute(raw) ? host2.path.resolve(raw) : host2.path.resolve(ctx.cwd, raw);
    try {
      text2 = new TextDecoder("utf-8", { fatal: true }).decode(await host2.readFile(path));
    } catch (error) {
      throw new UsageError("FILE_ACCESS_FAILED", `failed to read ${raw} as UTF-8 text: ${error instanceof Error ? error.message : String(error)}`);
    }
    source = host2.path.basename(path);
  }
  if (!text2.trim())
    throw new UsageError("INVALID_ARGUMENT", "the text to import is empty");
  if (new TextEncoder().encode(text2).length > MAX_IMPORT_TEXT_BYTES) {
    throw new UsageError("INVALID_ARGUMENT", `the text to import is larger than ${MAX_IMPORT_TEXT_BYTES} bytes`);
  }
  const name = inputString(input, "name");
  const scope = inputString(input, "scope");
  const runtimeId = inputString(input, "runtime_id");
  const started = expectObject(
    await callService(ctx, agentId, "skills.import", {
      text: text2,
      ...name ? { name } : {},
      ...scope ? { scope } : {},
      source,
      ...runtimeId ? { runtime_id: runtimeId } : {}
    }),
    "skills.import"
  );
  return {
    agent_id: agentId,
    source,
    ...started,
    installed: false,
    note: "The Agent writes a draft in that work session; nothing is installed. When it reports, the draft is listed by the drafts command; read it, then install it.",
    drafts_command: `buckyos skill drafts --agent ${agentId}`,
    install_command: `buckyos skill install --draft ${name ?? "<slug>"} --agent ${agentId}`
  };
}
async function fetchText(url, signal) {
  const response = await fetch(url, { method: "GET", redirect: "follow", signal });
  if (!response.ok) {
    await response.body?.cancel();
    throw new ToolError("SKILL_IMPORT_FETCH_FAILED", `the URL returned HTTP ${response.status}`, EXIT_UNAVAILABLE, response.status >= 500);
  }
  return await response.text();
}
async function confirm$2(ctx, verb, question) {
  if (ctx.confirmed)
    return;
  if (ctx.config.nonInteractive || !ctx.io.inputIsTerminal) {
    throw new ToolError("CONFIRMATION_REQUIRED", `${verb} requires --yes in non-interactive execution`, EXIT_PERMISSION);
  }
  const answer = (await ctx.io.prompt(`${question} [y/N] `))?.trim().toLowerCase();
  if (answer !== "y" && answer !== "yes") {
    throw new ToolError("CONFIRMATION_DECLINED", `${verb} was declined`, EXIT_PERMISSION);
  }
}
async function kindOf(ctx, agentId, name, input) {
  const given2 = inputString(input, "kind");
  if (given2)
    return given2;
  const kinds = (await listSkills(ctx, agentId)).filter((skill) => skill.name === name).map((skill) => String(skill.kind));
  if (kinds.length === 0)
    throw new ToolError("RESOURCE_NOT_FOUND", `Agent ${agentId} has no skill named ${name}`);
  if (kinds.length > 1)
    throw new UsageError("AMBIGUOUS_SKILL", `${name} is a ${kinds.join(" and a ")} skill; use --kind`);
  return kinds[0];
}
async function listSkills(ctx, agentId, kind) {
  const skills = await callService(ctx, agentId, "skills.list", kind ? { kind } : {});
  if (!Array.isArray(skills))
    invalidResponse("skills.list");
  return skills.map((skill) => expectObject(skill, "skills.list"));
}
async function listDrafts(ctx, agentId) {
  const drafts = await callService(ctx, agentId, "skills.drafts", {});
  if (!Array.isArray(drafts))
    invalidResponse("skills.drafts");
  return drafts.map((draft) => expectObject(draft, "skills.drafts"));
}
function commandSourceText(item) {
  const entry = item && typeof item === "object" ? item : {};
  const command2 = String(entry.command ?? "");
  const pkg = typeof entry.package === "string" && entry.package ? entry.package : void 0;
  if (!pkg)
    return `${command2} (no extension package provides it)`;
  return entry.installed === true ? `${command2} (${pkg})` : `${command2} (${pkg}, not installed)`;
}
function skillStatusRows(skills) {
  const rows = skills.map((skill) => {
    const platforms = Array.isArray(skill.platforms) ? skill.platforms.map(String).filter(Boolean) : [];
    const off = typeof skill.off === "string" && skill.off ? skill.off : skill.enabled === false ? "disabled by owner" : "";
    return {
      name: String(skill.name ?? ""),
      scope: typeof skill.scope === "string" && skill.scope ? skill.scope : "work",
      platforms: platforms.join(", "),
      off,
      commands: (Array.isArray(skill.commands) ? skill.commands : []).map(commandSourceText).join(", ")
    };
  });
  const shown = (column) => rows.some((row) => row[column] !== "");
  return rows.map(({ platforms, off, ...row }) => ({
    name: row.name,
    scope: row.scope,
    ...shown("platforms") ? { platforms } : {},
    ...shown("off") ? { off } : {},
    commands: row.commands
  }));
}
function agentIdFrom(input) {
  const agentId = requiredInputString(input, "agent_id");
  if (!AGENT_ID.test(agentId)) {
    throw new UsageError("INVALID_AGENT_ID", `invalid Agent ID: ${agentId}`);
  }
  return agentId;
}
function expectObject(value, method) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    invalidResponse(method);
  return value;
}
function invalidResponse(method) {
  throw new ToolError(
    "INVALID_SERVICE_RESPONSE",
    `Agent returned an invalid response for ${method}`,
    EXIT_INTERNAL
  );
}
function base64(bytes) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 32768) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 32768));
  }
  return btoa(binary);
}
const CONTROL_PANEL$1 = "control-panel";
const OBJECT_OUTPUT$9 = { type: "object", additionalProperties: true };
const ID$2 = { type: "string", minLength: 1 };
const DEVICE_PREFIX = "exec-";
const AGENT_RUNTIME_ACTIONS = ["list", "enable", "disable", "default"];
const AGENT_OPTION = {
  name: "agent",
  property: "agent_id",
  description: "Agent ID as `agent list` prints it",
  type: "string",
  required: true
};
function objects(value) {
  return Array.isArray(value) ? value.filter((item) => item && typeof item === "object" && !Array.isArray(item)) : [];
}
function strings(value) {
  return Array.isArray(value) ? value.map(String) : [];
}
function time(value) {
  return typeof value === "number" && value > 0 ? new Date(value).toISOString() : "";
}
function allows(roots, mode, computer) {
  return [
    strings(roots).join(",") || "-",
    mode,
    ...computer && computer !== "none" ? [`computer=${computer}`] : []
  ].join(" ");
}
function catalogRows(runtimes) {
  return runtimes.map((runtime) => ({
    id: String(runtime.runtime_id ?? ""),
    kind: runtime.kind === "executor" ? "device" : String(runtime.kind ?? ""),
    name: String(runtime.name ?? ""),
    state: runtime.closed === true ? "closed" : "open",
    online: runtime.online === true ? "yes" : runtime.online === false ? "no" : "",
    expires: time(runtime.expires_at_ms),
    allows: allows(runtime.workdir_roots, runtime.read_only === true ? "ro" : "rw", runtime.computer),
    agents: objects(runtime.assigned_to).map((agent) => `${agent.enabled === true ? "*" : ""}${agent.agent_id}${agent.default === true ? " (default)" : ""}`).join(", ")
  }));
}
function splitAgentRuntimes(records) {
  const current = records.filter((record) => record.lifecycle !== "retired");
  return {
    current: [...current.filter((record) => record.runtime_id === "private"), ...current.filter((record) => record.runtime_id !== "private")],
    history: records.filter((record) => record.lifecycle === "retired")
  };
}
function agentRuntimeRows(records, settings) {
  const { current, history } = splitAgentRuntimes(records);
  return [...current, ...history].map((record) => {
    const caps2 = record.caps ?? {};
    const grant = record.grant ?? {};
    const usage2 = record.usage ?? {};
    const connector = record.connector ?? {};
    const retired = record.lifecycle === "retired";
    return {
      id: String(record.runtime_id ?? ""),
      name: String(record.name ?? ""),
      type: String(connector.type ?? ""),
      state: retired ? "retired" : record.enabled === false ? "off" : String(record.availability ?? "on"),
      default: !retired && (record.default === true || record.runtime_id === settings.default_runtime_id) ? "*" : "",
      os: String(caps2.os ?? ""),
      allows: allows(grant.roots, strings(grant.ops).join(",") || "-", grant.computer),
      expires: time(grant.expires_at_ms),
      sessions: String(usage2.sessions_total ?? 0),
      workspaces: String(usage2.workspaces ?? 0),
      last_used: time(usage2.last_used_at_ms)
    };
  });
}
function directoryRows(runtimes, directory) {
  return runtimes.map((runtime) => ({
    id: String(runtime.runtime_id ?? ""),
    name: String(runtime.name ?? ""),
    type: runtime.kind === "executor" ? "device" : String(runtime.kind ?? ""),
    state: runtime.withdrawn === true ? "withdrawn" : runtime.enabled === true ? runtime.closed === true ? "closed" : "on" : "off",
    default: runtime.runtime_id === directory.default_runtime_id ? "*" : "",
    os: String(runtime.os ?? ""),
    allows: allows(runtime.workdir_roots, runtime.read_only === true ? "ro" : "rw", runtime.computer),
    expires: time(runtime.expires_at_ms)
  }));
}
function impactText(agentId, impact) {
  const sessions = objects(impact.active_sessions);
  const todos = objects(impact.pending_todos);
  const workspaces = objects(impact.workspaces);
  const lines = [
    `Runtime ${impact.runtime_id} of ${agentId}: ${sessions.length} session(s) in progress, ${todos.length} Todo(s) waiting, ${workspaces.length} workspace(s)` + (impact.owner_default === true ? "; it is the default runtime" : "")
  ];
  for (const session of sessions) {
    lines.push(`  session ${session.session_id} [${session.kind}${session.class ? `/${session.class}` : ""}, ${session.run_state}] ${session.title ?? ""}`);
  }
  for (const todo of todos)
    lines.push(`  todo ${todo.session_id}/${todo.todo_id} [${todo.status}] ${todo.title ?? ""}`);
  for (const workspace of workspaces) {
    lines.push(`  workspace ${workspace.workspace_id} ${workspace.name ?? ""} ${workspace.directory ?? ""} [${workspace.lifecycle ?? ""}]`);
  }
  if (sessions.length > 0)
    lines.push("  It cannot be switched off or taken away while these sessions run.");
  return `${lines.join("\n")}
`;
}
function deviceOf(given2, runtimes) {
  const runtime = runtimes.find((item) => item.runtime_id === given2 || item.executor_id && item.executor_id === given2);
  if (runtime ? runtime.kind !== "executor" : given2 === "host" || given2 === "private" || given2.startsWith("node-")) {
    throw new UsageError("INVALID_ARGUMENT", `${given2} is not a device: only device runtimes (${DEVICE_PREFIX}<executor_id>) are revoked; a node runtime is closed on its node`);
  }
  const executorId = runtime?.executor_id ? String(runtime.executor_id) : given2.startsWith(DEVICE_PREFIX) ? given2.slice(DEVICE_PREFIX.length) : given2;
  return { runtime_id: runtime ? String(runtime.runtime_id) : `${DEVICE_PREFIX}${executorId}`, executor_id: executorId, ...runtime ? { runtime } : {} };
}
function reasonText(error) {
  const message2 = error instanceof Error ? error.message : String(error);
  const brace = message2.indexOf("{");
  if (brace < 0)
    return message2;
  try {
    const parsed = JSON.parse(message2.slice(brace));
    return typeof parsed.message === "string" ? parsed.message : message2;
  } catch {
    return message2;
  }
}
function serviceReason(error, prefix) {
  const message2 = reasonText(error);
  const at = message2.indexOf(`${prefix}:`);
  return at < 0 ? void 0 : message2.slice(at + prefix.length + 1).trim();
}
function unreachable(error) {
  const normalized = normalizeError(error);
  return normalized.code === "SERVICE_UNAVAILABLE" || normalized.code === "TIMEOUT" || normalized.message.toLowerCase().includes("rpc call error: 404");
}
function message(error) {
  return normalizeError(error).message;
}
async function confirm$1(ctx, verb, shown, question, details) {
  if (ctx.confirmed)
    return;
  if (ctx.config.nonInteractive || !ctx.io.inputIsTerminal) {
    throw new ToolError("CONFIRMATION_REQUIRED", `${verb} requires --yes in non-interactive execution`, EXIT_PERMISSION, false, details);
  }
  await ctx.io.stderr(shown);
  const answer = (await ctx.io.prompt(`${question} [y/N] `))?.trim().toLowerCase();
  if (answer !== "y" && answer !== "yes")
    throw new ToolError("CONFIRMATION_DECLINED", `${verb} was declined`, EXIT_PERMISSION);
}
function inProgress(verb, shown, details) {
  return new ToolError("SESSIONS_IN_PROGRESS", `${verb}: sessions still run on it; stop them or let them finish first
${shown}`, EXIT_OPERATION, false, details);
}
async function controlPanel(ctx, method, params) {
  try {
    return expectObject$4(await callService(ctx, CONTROL_PANEL$1, method, params), method);
  } catch (error) {
    if (message(error).includes("agent_not_found")) {
      throw new ToolError("RESOURCE_NOT_FOUND", `Agent not found or not yours: ${params.agent_id}`);
    }
    for (const [prefix, code] of [["runtime_not_offered", "RUNTIME_NOT_OFFERED"], ["invalid_runtimes", "INVALID_RUNTIMES"]]) {
      const reason = serviceReason(error, prefix);
      if (reason !== void 0)
        throw new ToolError(code, reason, EXIT_OPERATION);
    }
    throw error;
  }
}
async function catalog(ctx) {
  const response = await controlPanel(ctx, "agent.runtime_catalog", {});
  return { response, runtimes: objects(response.runtimes) };
}
async function impactOf(ctx, agentId, runtimeId) {
  return expectObject$4(await callService(ctx, agentId, "runtimes.impact", { runtime_id: runtimeId }), "runtimes.impact");
}
function command(definition) {
  const { level, properties, required, ...rest } = definition;
  return {
    inputSchema: { type: "object", properties, required: required ?? [], additionalProperties: false },
    outputSchema: OBJECT_OUTPUT$9,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level },
    asyncMode: "sync",
    requiresSession: true,
    ...rest
  };
}
function createRuntimeModule() {
  return {
    name: "runtime",
    summary: "List the runtimes of your directory, assign them to Agents, and revoke devices",
    commands: [
      command({
        verb: "list",
        summary: "List the runtimes of your directory and the Agents each is assigned to",
        description: "Node runtimes (host, node-*) and devices (exec-<executor_id>). What a runtime allows (directories, ro|rw, computer use, expiry) is its own configuration. In the agents column `*` marks an Agent that has the runtime switched on and (default) the Agent whose default it is. A device is used by one Agent at a time.",
        level: "read",
        properties: {},
        examples: ["buckyos runtime list", "buckyos --output table runtime list"],
        handler: async (ctx) => {
          const { response, runtimes } = await catalog(ctx);
          return { ...response, runtimes: ctx.output.format === "table" ? catalogRows(runtimes) : runtimes };
        }
      }),
      command({
        verb: "assign",
        summary: "Assign a runtime of your directory to an Agent",
        description: "Records that the Agent may use the runtime, switched on unless --disabled. Nothing about what the runtime allows is set per Agent. A device another Agent has switched on is refused (RUNTIME_IN_USE): switch it off there first; this command never does that for you.",
        positionals: [{ name: "runtime_id", description: "Runtime id as `runtime list` prints it" }],
        options: [AGENT_OPTION, { name: "disabled", description: "Assign it switched off", type: "boolean" }],
        level: "write",
        properties: { runtime_id: ID$2, agent_id: ID$2, disabled: { type: "boolean" } },
        required: ["runtime_id", "agent_id"],
        examples: [
          "buckyos runtime assign host --agent jarvis.example.zone",
          "buckyos runtime assign exec-laptop --agent jarvis.example.zone --disabled"
        ],
        handler: async (ctx, input) => await assign(ctx, input)
      }),
      command({
        verb: "unassign",
        summary: "Take a runtime away from an Agent",
        description: "Refused while sessions of the Agent run on the runtime (SESSIONS_IN_PROGRESS): stop them or let them finish first. The Agent keeps the record as history; the runtime stays in your directory. When the service of the Agent cannot be reached what runs there is unknown and only --yes removes the assignment, through the control panel.",
        positionals: [{ name: "runtime_id", description: "Runtime id" }],
        options: [AGENT_OPTION],
        level: "destructive",
        properties: { runtime_id: ID$2, agent_id: ID$2 },
        required: ["runtime_id", "agent_id"],
        examples: ["buckyos runtime unassign host --agent jarvis.example.zone"],
        handler: async (ctx, input) => await unassign(ctx, input)
      }),
      command({
        verb: "revoke",
        summary: "Revoke a device: it stops serving and is taken away from its Agents",
        description: "Devices only (exec-<executor_id>, or the executor id). Refused while sessions of the Agent using it run there (SESSIONS_IN_PROGRESS); otherwise shows the Agents the device is assigned to and asks; --yes skips the question.",
        positionals: [{ name: "runtime_id", description: "Device runtime id (exec-<executor_id>) or executor id" }],
        level: "destructive",
        properties: { runtime_id: ID$2 },
        required: ["runtime_id"],
        examples: ["buckyos runtime revoke exec-laptop", "buckyos --yes runtime revoke laptop"],
        handler: async (ctx, input) => await revoke(ctx, input)
      })
    ]
  };
}
function agentRuntimeCommand() {
  return {
    verb: "runtime",
    summary: "The runtimes of one Agent: list them, switch one on or off, choose the default",
    description: 'list: the runtimes the Agent has now (its private one first), then the retired ones with their usage; from the control panel when the service of the Agent cannot be reached. enable / disable <runtime_id>: whether the Agent uses a runtime it was assigned; disable is refused while sessions run on it (SESSIONS_IN_PROGRESS). default <runtime_id|private>: the owner default runtime, the machine "my computer" means to the Agent (work it starts on its own runs on its private runtime). Runtimes are assigned with `buckyos runtime assign`.',
    positionals: [
      { name: "action", description: AGENT_RUNTIME_ACTIONS.join(" | ") },
      { name: "runtime_id", description: "Runtime id (enable, disable, default); `private` is the own runtime of the Agent", required: false }
    ],
    options: [AGENT_OPTION],
    inputSchema: {
      type: "object",
      properties: { action: { type: "string", enum: AGENT_RUNTIME_ACTIONS }, runtime_id: ID$2, agent_id: ID$2 },
      required: ["action", "agent_id"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$9,
    resultSchemaVersion: 1,
    access: { mode: "operation", operationIdField: "action", possibleLevels: ["read", "write"] },
    asyncMode: "sync",
    requiresSession: true,
    examples: [
      "buckyos agent runtime list --agent jarvis.example.zone",
      "buckyos agent runtime enable host --agent jarvis.example.zone",
      "buckyos agent runtime disable exec-laptop --agent jarvis.example.zone",
      "buckyos agent runtime default private --agent jarvis.example.zone"
    ],
    handler: async (ctx, input) => {
      const agentId = agentIdFrom(input);
      const action = requiredInputString(input, "action");
      const runtimeId = inputString(input, "runtime_id");
      if (action === "list") {
        if (runtimeId)
          throw new UsageError("ARGUMENT_CONFLICT", "agent runtime list takes no runtime id");
        return await agentRuntimeList(ctx, agentId);
      }
      if (!runtimeId)
        throw new UsageError("MISSING_ARGUMENT", `agent runtime ${action} needs a runtime id`);
      if (action === "default") {
        const settings2 = await settingsSet(ctx, agentId, { runtime_id: runtimeId, default: true });
        return { agent_id: agentId, runtime_id: runtimeId, default: true, settings: settings2 };
      }
      if (action === "enable") {
        const settings2 = await settingsSet(ctx, agentId, { runtime_id: runtimeId, enabled: true });
        return { agent_id: agentId, runtime_id: runtimeId, enabled: true, settings: settings2 };
      }
      const settings = await settingsSet(ctx, agentId, { runtime_id: runtimeId, enabled: false });
      return { agent_id: agentId, runtime_id: runtimeId, enabled: false, settings };
    }
  };
}
async function settingsSet(ctx, agentId, params) {
  try {
    return expectObject$4(await callService(ctx, agentId, "runtimes.settings_set", params), "runtimes.settings_set");
  } catch (error) {
    throw runtimeError(error, agentId, String(params.runtime_id)) ?? error;
  }
}
function runtimeError(error, agentId, runtimeId) {
  const busy = serviceReason(error, "sessions_in_progress");
  if (busy !== void 0) {
    return new ToolError("SESSIONS_IN_PROGRESS", `${busy} (buckyos agent runtime list --agent ${agentId})`, EXIT_OPERATION);
  }
  const inUse = serviceReason(error, "runtime_in_use");
  if (inUse !== void 0) {
    const user = /in use by Agent `([^`]+)`/.exec(inUse)?.[1];
    return new ToolError(
      "RUNTIME_IN_USE",
      `${inUse}${user ? ` (buckyos agent runtime disable ${runtimeId} --agent ${user})` : ""}`,
      EXIT_OPERATION,
      false,
      user ? { in_use_by: user, disable_command: `buckyos agent runtime disable ${runtimeId} --agent ${user}` } : {}
    );
  }
  return void 0;
}
async function agentRuntimeList(ctx, agentId) {
  let records;
  let settings;
  try {
    const listed = await callService(ctx, agentId, "runtimes.list", {});
    if (!Array.isArray(listed))
      throw new ToolError("INVALID_SERVICE_RESPONSE", "runtimes.list must be an array");
    records = objects(listed);
    settings = expectObject$4(await callService(ctx, agentId, "runtimes.settings", {}), "runtimes.settings");
  } catch (error) {
    if (!unreachable(error))
      throw error;
    const directory = await controlPanel(ctx, "agent.runtime_directory", { agent_id: agentId });
    const assigned = objects(directory.runtimes).filter((runtime) => runtime.assigned === true);
    const { runtimes: _all, ...rest } = directory;
    return {
      agent_id: agentId,
      source: CONTROL_PANEL$1,
      note: `the service of ${agentId} cannot be reached (${message(error)}): these are its assignments in the control panel; availability, usage and retired runtimes are not known`,
      runtimes: ctx.output.format === "table" ? directoryRows(assigned, directory) : assigned,
      ...rest
    };
  }
  const { current, history } = splitAgentRuntimes(records);
  return {
    agent_id: agentId,
    source: "agent",
    ...ctx.output.format === "table" ? { runtimes: agentRuntimeRows(records, settings) } : { runtimes: current, history },
    default_runtime_id: settings.default_runtime_id ?? null,
    configured_default_runtime_id: settings.configured_default_runtime_id ?? null,
    settings: settings.runtimes ?? {}
  };
}
async function assign(ctx, input) {
  const agentId = agentIdFrom(input);
  const runtimeId = requiredInputString(input, "runtime_id");
  const enabled = input.disabled !== true;
  try {
    await controlPanel(ctx, "agent.update", { agent_id: agentId, runtimes: { [runtimeId]: { enabled } } });
  } catch (error) {
    const inUse = serviceReason(error, "runtime_in_use");
    if (inUse === void 0)
      throw error;
    let user = /in use by Agent `([^`]+)`/.exec(inUse)?.[1];
    let theirs = runtimeId;
    try {
      const device = deviceOf(runtimeId, (await catalog(ctx)).runtimes).runtime;
      const using = objects(device?.assigned_to).find((agent) => agent.enabled === true && agent.agent_id !== agentId);
      if (using) {
        user = String(using.agent_id);
        theirs = String(using.runtime_id ?? runtimeId);
      }
    } catch {
    }
    const disable = user ? `buckyos agent runtime disable ${theirs} --agent ${user}` : void 0;
    throw new ToolError(
      "RUNTIME_IN_USE",
      `${inUse}${disable ? `: ${disable}` : ""}`,
      EXIT_OPERATION,
      false,
      user ? { in_use_by: user, disable_command: disable } : {}
    );
  }
  return { agent_id: agentId, runtime_id: runtimeId, assigned: true, enabled };
}
async function unassign(ctx, input) {
  const agentId = agentIdFrom(input);
  const runtimeId = requiredInputString(input, "runtime_id");
  let impact;
  try {
    impact = await impactOf(ctx, agentId, runtimeId);
  } catch (error) {
    if (!unreachable(error))
      throw error;
    const why = `the service of ${agentId} cannot be reached (${message(error)}): what it has in progress on ${runtimeId} is unknown`;
    if (!ctx.confirmed) {
      throw new ToolError(
        "AGENT_SERVICE_UNAVAILABLE",
        `${why}. Nothing was changed; --yes removes the assignment through the control panel anyway`,
        EXIT_UNAVAILABLE,
        true
      );
    }
    await controlPanel(ctx, "agent.update", { agent_id: agentId, runtimes: { [runtimeId]: null } });
    return { agent_id: agentId, runtime_id: runtimeId, removed: true, via: CONTROL_PANEL$1, impact: null, warning: why };
  }
  if (impact.blocking === true)
    throw inProgress("runtime unassign", impactText(agentId, impact), { impact });
  let settings;
  try {
    settings = expectObject$4(await callService(ctx, agentId, "runtimes.remove", { runtime_id: runtimeId }), "runtimes.remove");
  } catch (error) {
    throw runtimeError(error, agentId, runtimeId) ?? error;
  }
  return { agent_id: agentId, runtime_id: runtimeId, removed: true, via: "agent", impact, settings };
}
async function revoke(ctx, input) {
  const given2 = requiredInputString(input, "runtime_id");
  const device = deviceOf(given2, (await catalog(ctx)).runtimes);
  const assigned = objects(device.runtime?.assigned_to);
  const lines = [
    device.runtime ? `Device ${device.runtime_id} (${device.runtime.name ?? device.executor_id}) is assigned to ${assigned.length} Agent(s)` : `Device ${device.runtime_id} is not in your runtime directory: nothing is known about its Agents`,
    ...assigned.map((agent) => `  ${agent.enabled === true ? "*" : " "} ${agent.agent_id}${agent.default === true ? " (default)" : ""}`)
  ];
  const impacts = [];
  for (const agent of assigned.filter((item) => item.enabled === true)) {
    const agentId = String(agent.agent_id);
    try {
      const impact = await impactOf(ctx, agentId, String(agent.runtime_id ?? device.runtime_id));
      impacts.push({ agent_id: agentId, impact });
      lines.push(impactText(agentId, impact).trimEnd());
    } catch (error) {
      impacts.push({ agent_id: agentId, impact: null, error: message(error) });
      lines.push(`  what ${agentId} has in progress on it is unknown: ${message(error)}`);
    }
  }
  if (impacts.some((item) => item.impact?.blocking === true)) {
    throw inProgress("runtime revoke", `${lines.join("\n")}
`, { assigned_to: assigned, impacts });
  }
  await confirm$1(ctx, "runtime revoke", `${lines.join("\n")}
`, `Revoke ${device.runtime_id} and take it away from its Agents?`, {
    assigned_to: assigned,
    impacts
  });
  const revoked = await controlPanel(ctx, "executor.device.revoke", { executor_id: device.executor_id });
  return { runtime_id: device.runtime_id, executor_id: device.executor_id, revoked: true, assigned_to: assigned, impacts, ...revoked };
}
const CONTROL_PANEL = "control-panel";
const OBJECT_OUTPUT$8 = { type: "object", additionalProperties: true };
const AGENT_POSITIONAL = {
  name: "agent_id",
  description: "Agent ID as `agent list` prints it (raw host name, e.g. jarvis.example.zone)"
};
const AGENT_INPUT = {
  type: "object",
  properties: { agent_id: { type: "string", minLength: 1 } },
  required: ["agent_id"],
  additionalProperties: false
};
const PROFILE_FIELDS = ["display_name", "bio"];
const ID$1 = { type: "string", minLength: 1 };
const TEMPLATE_OPTION = {
  name: "template",
  property: "template_id",
  description: "Another template to move the Agent to (`installed:<app_id>` or `bundled:<app_id>`, as `agent templates` lists it)",
  type: "string"
};
function createAgentModule() {
  return {
    name: "agent",
    summary: "List Agents, read or change their profiles, and manage the runtimes each one uses",
    commands: [
      {
        verb: "list",
        summary: "List the Agents visible to the caller",
        description: "Owners see their own Agents; admins see every Agent in the Zone.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        outputSchema: {
          type: "object",
          properties: { agents: { type: "array", items: OBJECT_OUTPUT$8 } },
          required: ["agents"],
          additionalProperties: false
        },
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "read" },
        asyncMode: "sync",
        requiresSession: true,
        examples: ["buckyos agent list"],
        handler: async (ctx) => {
          const response = await callAgent(ctx, "agent.list", {});
          if (!Array.isArray(response.agents)) {
            throw new ToolError(
              "INVALID_SERVICE_RESPONSE",
              "agent.list agents must be an array",
              EXIT_INTERNAL
            );
          }
          return { agents: response.agents };
        }
      },
      {
        verb: "get",
        summary: "Get one Agent: profile, settings, install state, template, and runtime",
        positionals: [AGENT_POSITIONAL],
        inputSchema: AGENT_INPUT,
        outputSchema: OBJECT_OUTPUT$8,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "read" },
        asyncMode: "sync",
        requiresSession: true,
        examples: ["buckyos agent get jarvis.example.zone"],
        handler: async (ctx, input) => await callAgent(ctx, "agent.get", { agent_id: requiredInputString(input, "agent_id") })
      },
      {
        verb: "profile-get",
        summary: "Get the public profile (display name, bio, avatar) of an Agent",
        positionals: [AGENT_POSITIONAL],
        inputSchema: AGENT_INPUT,
        outputSchema: OBJECT_OUTPUT$8,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "read" },
        asyncMode: "sync",
        requiresSession: true,
        examples: ["buckyos agent profile-get jarvis.example.zone"],
        handler: async (ctx, input) => {
          const agentId = requiredInputString(input, "agent_id");
          return {
            agent_id: agentId,
            ...await callAgent(ctx, "agent.profile.get", { agent_id: agentId })
          };
        }
      },
      {
        verb: "profile-set",
        summary: "Change the display name or bio of an Agent",
        description: "Only the given fields change; an empty value clears the field. Returns the profile before and after the change, and Message Center reloads the new name.",
        positionals: [AGENT_POSITIONAL],
        options: [
          {
            name: "display-name",
            description: "New display name; empty clears it",
            type: "string"
          },
          { name: "bio", description: "New bio; empty clears it", type: "string" }
        ],
        inputSchema: {
          type: "object",
          properties: {
            agent_id: { type: "string", minLength: 1 },
            display_name: { type: "string" },
            bio: { type: "string" }
          },
          required: ["agent_id"],
          additionalProperties: false
        },
        outputSchema: {
          type: "object",
          properties: {
            agent_id: { type: "string" },
            before: OBJECT_OUTPUT$8,
            profile: OBJECT_OUTPUT$8
          },
          required: ["agent_id", "before", "profile"],
          additionalProperties: false
        },
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "write" },
        asyncMode: "sync",
        requiresSession: true,
        examples: [
          "buckyos agent profile-set jarvis.example.zone --display-name 'Jarvis'",
          "buckyos agent profile-set jarvis.example.zone --bio ''"
        ],
        handler: async (ctx, input) => {
          const agentId = requiredInputString(input, "agent_id");
          const changes = Object.fromEntries(
            PROFILE_FIELDS.filter((field) => typeof input[field] === "string").map((field) => [field, input[field]])
          );
          if (Object.keys(changes).length === 0) {
            throw new UsageError("INVALID_ARGUMENT", "give --display-name or --bio");
          }
          const before = await callAgent(ctx, "agent.profile.get", { agent_id: agentId });
          const after = await callAgent(ctx, "agent.profile.set", { agent_id: agentId, ...changes });
          return {
            agent_id: agentId,
            before: expectObject$4(before.profile, "agent.profile.get profile"),
            profile: expectObject$4(after.profile, "agent.profile.set profile")
          };
        }
      },
      {
        verb: "set",
        summary: "Change how an Agent is set up: permission mode, template updates, role supplement",
        description: "Only the given fields change. --permission-mode rebuilds the Agent's App (it is part of the App); a pinned Agent whose template has a newer version is refused (TEMPLATE_UPDATE_REQUIRED): run `agent template-update` first. --template-updates follow rebuilds the Agent from the current template version at once when it is behind. --role replaces the owner's supplement to the role (empty clears it); new sessions take it.",
        positionals: [AGENT_POSITIONAL],
        options: [
          {
            name: "permission-mode",
            property: "permission_mode",
            description: "read_write or read_only",
            type: "string",
            enum: ["read_write", "read_only"]
          },
          {
            name: "template-updates",
            property: "template_updates",
            description: "follow: the Agent follows its template; pin: it stays on its version until updated by hand",
            type: "string",
            enum: ["follow", "pin"]
          },
          {
            name: "role",
            property: "role_supplement",
            description: "Supplement to the role; empty clears it",
            type: "string"
          }
        ],
        inputSchema: {
          type: "object",
          properties: {
            agent_id: ID$1,
            permission_mode: { type: "string", enum: ["read_write", "read_only"] },
            template_updates: { type: "string", enum: ["follow", "pin"] },
            role_supplement: { type: "string" }
          },
          required: ["agent_id"],
          additionalProperties: false
        },
        outputSchema: OBJECT_OUTPUT$8,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "write" },
        asyncMode: "sync",
        requiresSession: true,
        examples: [
          "buckyos agent set jarvis.example.zone --permission-mode read_only",
          "buckyos agent set jarvis.example.zone --template-updates pin",
          "buckyos agent set jarvis.example.zone --role 'Answer in Japanese by default.'"
        ],
        handler: async (ctx, input) => {
          const agentId = requiredInputString(input, "agent_id");
          const params = { agent_id: agentId };
          if (typeof input.permission_mode === "string") {
            params.permission_mode = input.permission_mode;
          }
          if (typeof input.template_updates === "string") {
            params.template_auto_update = input.template_updates === "follow";
          }
          if (typeof input.role_supplement === "string") {
            params.role_supplement = input.role_supplement;
          }
          if (Object.keys(params).length === 1) {
            throw new UsageError(
              "INVALID_ARGUMENT",
              "give --permission-mode, --template-updates or --role"
            );
          }
          return await callAgent(ctx, "agent.update", params);
        }
      },
      {
        verb: "templates",
        summary: "List the Agent templates: built-in ones and the ones installed into your library",
        description: "Each template with its source, version and the Agents built from it (`used_by`: their version, whether they follow the template, whether an update is waiting). Templates are installed from a PIKG (`buckyos app install <pikg>`, or the installer dialog).",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        outputSchema: {
          type: "object",
          properties: { templates: { type: "array", items: OBJECT_OUTPUT$8 } },
          required: ["templates"],
          additionalProperties: false
        },
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "read" },
        asyncMode: "sync",
        requiresSession: true,
        examples: ["buckyos agent templates"],
        handler: async (ctx) => {
          const response = await callAgent(ctx, "agent.list_templates", {});
          if (!Array.isArray(response.templates)) {
            throw new ToolError(
              "INVALID_SERVICE_RESPONSE",
              "agent.list_templates templates must be an array",
              EXIT_INTERNAL
            );
          }
          return { templates: response.templates };
        }
      },
      templateDeleteCommand(),
      templateUpdateCommand(),
      agentRuntimeCommand()
    ]
  };
}
function templateDeleteCommand() {
  return {
    verb: "template-delete",
    summary: "Delete an installed Agent template from a library",
    description: "Refused while an Agent is built from it (TEMPLATE_IN_USE names them); built-in templates cannot be deleted. Administrators only (a Control Panel sudo session, or this command line signed in with their private key); --owner names another user's library. Asks first; --yes skips the question.",
    positionals: [{
      name: "template_id",
      description: "Template id as `agent templates` lists it (installed:<app_id>)"
    }],
    options: [{
      name: "owner",
      property: "owner_user_id",
      description: "Whose library (default: yours)",
      type: "string"
    }],
    inputSchema: {
      type: "object",
      properties: { template_id: ID$1, owner_user_id: ID$1 },
      required: ["template_id"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$8,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "destructive" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos --yes agent template-delete installed:helper.alice.bns.did"],
    handler: async (ctx, input) => {
      const templateId = requiredInputString(input, "template_id");
      const owner = inputString(input, "owner_user_id");
      await confirm(ctx, "agent template-delete", `Delete the Agent template ${templateId}?`);
      return await callAgent(ctx, "agent.template.delete", {
        template_id: templateId,
        ...owner ? { owner_user_id: owner } : {}
      });
    }
  };
}
function templateUpdateCommand() {
  return {
    verb: "template-update",
    summary: "Move an Agent to its template's current version, or to another template",
    description: "Shows the change summary of the Agent's files first: added, updated, kept because the Agent changed them, removed (agent.toml is merged by key: the Agent's own values stay). Pinned Agents are updated this way; Agents following their template get updates by themselves. Asks before the update; --yes skips the question. The Agent restarts with the new template.",
    positionals: [AGENT_POSITIONAL],
    options: [TEMPLATE_OPTION, {
      name: "plan-only",
      property: "plan_only",
      description: "Only show the summary",
      type: "boolean"
    }],
    inputSchema: {
      type: "object",
      properties: { agent_id: ID$1, template_id: ID$1, plan_only: { type: "boolean" } },
      required: ["agent_id"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$8,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "sync",
    requiresSession: true,
    examples: [
      "buckyos agent template-update jarvis.example.zone --plan-only",
      "buckyos --yes agent template-update jarvis.example.zone",
      "buckyos agent template-update jarvis.example.zone --template installed:helper.alice.bns.did"
    ],
    handler: async (ctx, input) => {
      const agentId = requiredInputString(input, "agent_id");
      const templateId = inputString(input, "template_id");
      const params = {
        agent_id: agentId,
        ...templateId ? { template_id: templateId } : {}
      };
      const plan = await callAgent(ctx, "agent.template.update_plan", params);
      if (input.plan_only === true || plan.satisfied === true)
        return { plan };
      await ctx.io.stderr(`${JSON.stringify(planSummary(plan), null, 2)}
`);
      await confirm(ctx, "agent template-update", `Update ${agentId} to ${describe$1(plan.to)}?`);
      const result = await callAgent(ctx, "agent.template.update", {
        ...params,
        plan_digest: plan.plan_digest
      });
      return { plan, result };
    }
  };
}
function describe$1(side) {
  const value = side ?? {};
  return `${value.template_id ?? "?"} ${value.version ?? ""}`.trim();
}
function planSummary(plan) {
  const changes = plan.changes ?? {};
  const paths = (group) => Array.isArray(changes[group]) ? changes[group].map((item) => {
    const keys = Array.isArray(item.kept_keys) && item.kept_keys.length > 0 ? ` (kept: ${item.kept_keys.join(", ")})` : "";
    return `${item.path}${keys}`;
  }) : [];
  return {
    from: describe$1(plan.from),
    to: describe$1(plan.to),
    ...changes.available === false ? { changes: `not available here (${changes.reason})` } : {
      added: paths("added"),
      updated: paths("updated"),
      kept: paths("kept"),
      removed: paths("removed")
    }
  };
}
async function confirm(ctx, verb, question) {
  if (ctx.confirmed)
    return;
  if (ctx.config.nonInteractive || !ctx.io.inputIsTerminal) {
    throw new ToolError(
      "CONFIRMATION_REQUIRED",
      `${verb} requires --yes in non-interactive execution`,
      EXIT_PERMISSION
    );
  }
  const answer = (await ctx.io.prompt(`${question} [y/N] `))?.trim().toLowerCase();
  if (answer !== "y" && answer !== "yes") {
    throw new ToolError("CONFIRMATION_DECLINED", `${verb} was declined`, EXIT_PERMISSION);
  }
}
const AGENT_ERRORS = [
  ["template_not_found", "RESOURCE_NOT_FOUND"],
  ["template_in_use", "TEMPLATE_IN_USE"],
  ["template_bundled", "TEMPLATE_BUNDLED"],
  ["template_update_required", "TEMPLATE_UPDATE_REQUIRED"],
  ["plan_changed", "PLAN_CHANGED"],
  ["agent_busy", "AGENT_BUSY"],
  ["[install:admin_required]", "PERMISSION_DENIED"],
  ["[install:session_not_allowed]", "PERMISSION_DENIED"],
  ["[install:sudo_required]", "SUDO_REQUIRED"],
  ["[install:password_required]", "PASSWORD_REQUIRED"]
];
async function callAgent(ctx, method, params) {
  try {
    return expectObject$4(await callService(ctx, CONTROL_PANEL, method, params), method);
  } catch (error) {
    const message2 = error instanceof Error ? error.message : String(error);
    if (message2.includes("agent_not_found")) {
      throw new ToolError("RESOURCE_NOT_FOUND", `Agent not found or not yours: ${params.agent_id}`);
    }
    for (const [reason, code] of AGENT_ERRORS) {
      const at = message2.indexOf(reason.startsWith("[") ? reason : `${reason}:`);
      if (at >= 0) {
        throw new ToolError(
          code,
          message2.slice(at),
          code === "PERMISSION_DENIED" || code === "SUDO_REQUIRED" || code === "PASSWORD_REQUIRED" ? EXIT_PERMISSION : void 0
        );
      }
    }
    throw error;
  }
}
const OBJECT_OUTPUT$7 = { type: "object", additionalProperties: true };
const DAY_MS$1 = 864e5;
const EXPIRES_HELP = "1d, 7d (default), 30d, none, or an RFC 3339 time";
function createShareModule() {
  return {
    name: "share",
    summary: "Share files and folders as links, and manage what you have shared",
    commands: [
      createCommand(),
      listCommand$1(),
      getCommand$1(),
      updateCommand(),
      stopCommand(),
      statsCommand()
    ]
  };
}
async function openNfsp(ctx) {
  const session = ctx.session;
  if (!session)
    throw new ToolError("AUTH_REQUIRED", "authenticated session is required", 3);
  const base = gatewayOrigin$2(ctx.connection.endpoint);
  let seq = 0;
  const post = async (method, body) => {
    const { token } = await session.ensureValid();
    const response = await fetch(`${base}/nfs/v1/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: ctx.signal
    });
    let parsed;
    try {
      parsed = await response.json();
    } catch {
      throw new ToolError("INVALID_SERVICE_RESPONSE", `file service answered HTTP ${response.status}`, EXIT_INTERNAL);
    }
    if (parsed.ok !== true) {
      const error = parsed.error ?? {};
      const reason = typeof error.reason === "string" ? error.reason.toUpperCase() : String(error.code ?? "INTERNAL");
      throw new ToolError(`SHARE_${reason}`, String(error.message ?? "share request failed"));
    }
    return expectObject$4(parsed.result, `${method} result`);
  };
  const hello = await post("hello", { args: { versions: ["nfsp/0"] } });
  const sessionId = String(hello.session ?? "");
  if (!Array.isArray(hello.features) || !hello.features.includes("share")) {
    throw new ToolError("SHARE_UNSUPPORTED", "the file service of this Zone does not support sharing");
  }
  return {
    call: (method, args, write = false) => post(method, { session: sessionId, args: { ...args, source_hint: "cli" }, ...write ? { seq: ++seq } : {} })
  };
}
function gatewayOrigin$2(endpoint) {
  const url = new URL(endpoint);
  const marker = url.pathname.indexOf("/kapi");
  url.pathname = marker >= 0 ? url.pathname.slice(0, marker) || "/" : "/";
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}
function parseExpires(value) {
  if (value === void 0)
    return void 0;
  const text2 = String(value).trim().toLowerCase();
  if (text2 === "none" || text2 === "never")
    return null;
  const days = text2.match(/^(\d+)d$/);
  if (days)
    return Math.floor((Date.now() + Number(days[1]) * DAY_MS$1) / 1e3);
  const at = parseTimestamp(value, "expires");
  if (at === void 0)
    return void 0;
  if (at <= Date.now())
    throw new UsageError("INVALID_ARGUMENT", "expires must be in the future");
  return Math.floor(at / 1e3);
}
function sourceLocator(path) {
  if (path.startsWith("cyfs://"))
    return { uri: path };
  return { path: path.startsWith("/") ? path : `/${path}` };
}
function summary(share) {
  const keep = ["share_id", "kind", "title", "status", "access", "expires_at", "url", "target_app", "delivery_state", "source_path", "revision", "created_at", "stats"];
  return Object.fromEntries(keep.filter((key) => share[key] !== void 0).map((key) => [key, share[key]]));
}
function createCommand() {
  return {
    verb: "create",
    summary: "Share a file or folder as a link (a snapshot of its current content)",
    positionals: [{ name: "path", description: "File or folder, e.g. /home/alice/report.pdf or cyfs:///home/alice/report.pdf", required: true }],
    options: [
      { name: "expires", description: `Link expiry: ${EXPIRES_HELP}`, type: "string" },
      { name: "password", description: "Require this password to open the link", type: "string" },
      { name: "title", description: "Title shown to visitors", type: "string" },
      { name: "no-download", property: "no_download", description: "Preview only, no download button", type: "boolean" },
      { name: "wait", description: "Wait for a large snapshot to finish", type: "boolean" }
    ],
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", minLength: 1 },
        expires: { type: "string", minLength: 1 },
        password: { type: "string", minLength: 1 },
        title: { type: "string", minLength: 1 },
        no_download: { type: "boolean" },
        wait: { type: "boolean" }
      },
      required: ["path"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$7,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "either",
    requiresSession: true,
    examples: [
      "buckyos share create /home/alice/report.pdf",
      "buckyos share create /home/alice/photos --expires 30d --password s3cret"
    ],
    handler: async (ctx, input) => {
      const nfsp = await openNfsp(ctx);
      const expires = parseExpires(input.expires);
      const password = inputString(input, "password");
      const policy2 = {
        access: password ? "password" : "holder",
        allow_download: input.no_download !== true,
        ...password ? { password } : {},
        ...expires !== void 0 ? { expires_at: expires } : {}
      };
      let op = await nfsp.call("share.create", {
        source: sourceLocator(requiredInputString(input, "path")),
        policy: policy2,
        title: inputString(input, "title"),
        idempotency_key: ctx.idempotencyKey ?? crypto.randomUUID()
      }, true);
      while (input.wait === true && (op.state === "running" || op.state === "preparing")) {
        await new Promise((resolve2) => setTimeout(resolve2, 1e3));
        ctx.signal.throwIfAborted();
        op = await nfsp.call("share.operation", { operation_id: op.operation_id });
      }
      if (op.state === "failed" || op.state === "canceled") {
        const error = op.error ?? {};
        throw new ToolError(`SHARE_${String(error.reason ?? op.state).toUpperCase()}`, String(error.message ?? `share ${op.state}`));
      }
      return {
        operation_id: op.operation_id,
        state: op.state,
        share_id: op.share_id ?? null,
        url: op.url ?? null,
        source_changed: op.source_changed ?? false,
        ...op.share ? { share: summary(op.share) } : {}
      };
    }
  };
}
function listCommand$1() {
  return {
    verb: "list",
    summary: "List your shares",
    options: [
      { name: "kind", description: "link or app_delivery", type: "string", enum: ["link", "app_delivery"] },
      { name: "status", description: "active, stopped, expired, ...", type: "string" },
      { name: "q", description: "Search title and path", type: "string" },
      { name: "include-hidden", property: "include_hidden", description: "Include hidden shares", type: "boolean" },
      { name: "cursor", description: "Page cursor", type: "string" },
      { name: "limit", description: "Page size, at most 200", type: "integer" }
    ],
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["link", "app_delivery"] },
        status: { type: "string", minLength: 1 },
        q: { type: "string", minLength: 1 },
        include_hidden: { type: "boolean" },
        cursor: { type: "string", minLength: 1 },
        limit: { type: "integer", minimum: 1 }
      },
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$7,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos share list --kind link --status active"],
    handler: async (ctx, input) => {
      const nfsp = await openNfsp(ctx);
      const page = await nfsp.call("share.list", {
        kind: input.kind,
        status: input.status,
        q: input.q,
        include_hidden: input.include_hidden === true,
        cursor: input.cursor,
        limit: input.limit
      });
      const items = Array.isArray(page.items) ? page.items : [];
      return { items: items.map(summary), next_cursor: page.next_cursor ?? null };
    }
  };
}
function getCommand$1() {
  return {
    verb: "get",
    summary: "Show one share: link, policy, snapshot, delivery, statistics and history",
    positionals: [{ name: "share_id", description: "Share ID (sh_…)", required: true }],
    inputSchema: {
      type: "object",
      properties: { share_id: { type: "string", minLength: 1 } },
      required: ["share_id"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$7,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos share get sh_0123456789abcdef"],
    handler: async (ctx, input) => {
      const nfsp = await openNfsp(ctx);
      return await nfsp.call("share.get", { share_id: requiredInputString(input, "share_id") });
    }
  };
}
function updateCommand() {
  return {
    verb: "update",
    summary: "Change a link's expiry, password, title or download setting",
    positionals: [{ name: "share_id", description: "Share ID (sh_…)", required: true }],
    options: [
      { name: "expires", description: `New expiry: ${EXPIRES_HELP}`, type: "string" },
      { name: "password", description: "Set or change the password", type: "string" },
      { name: "no-password", property: "no_password", description: "Remove the password", type: "boolean" },
      { name: "title", description: "New title", type: "string" },
      { name: "download", description: "Allow (true) or forbid (false) downloading", type: "boolean" }
    ],
    inputSchema: {
      type: "object",
      properties: {
        share_id: { type: "string", minLength: 1 },
        expires: { type: "string", minLength: 1 },
        password: { type: "string", minLength: 1 },
        no_password: { type: "boolean" },
        title: { type: "string", minLength: 1 },
        download: { type: "boolean" }
      },
      required: ["share_id"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$7,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos share update sh_0123456789abcdef --expires none", "buckyos share update sh_0123456789abcdef --password n3w"],
    handler: async (ctx, input) => {
      if (input.password !== void 0 && input.no_password === true) {
        throw new UsageError("INVALID_ARGUMENT", "use either --password or --no-password");
      }
      const changes = {};
      const expires = parseExpires(input.expires);
      if (expires !== void 0)
        changes.expires_at = expires;
      if (input.password !== void 0)
        changes.password = String(input.password);
      if (input.no_password === true)
        changes.password = null;
      if (input.title !== void 0)
        changes.title = String(input.title);
      if (input.download !== void 0)
        changes.allow_download = input.download === true;
      if (!Object.keys(changes).length)
        throw new UsageError("INVALID_ARGUMENT", "nothing to change");
      const nfsp = await openNfsp(ctx);
      const shareId = requiredInputString(input, "share_id");
      const current = await nfsp.call("share.get", { share_id: shareId });
      const result = await nfsp.call("share.update", { share_id: shareId, revision: current.revision, changes }, true);
      return { revision: result.revision, share: summary(expectObject$4(result.share, "share.update share")) };
    }
  };
}
function stopCommand() {
  return {
    verb: "stop",
    summary: "Stop a share: the link stops working and the kept snapshot is released",
    positionals: [{ name: "share_id", description: "Share ID (sh_…)", required: true }],
    options: [{ name: "reason", description: "Recorded in the share history", type: "string" }],
    inputSchema: {
      type: "object",
      properties: { share_id: { type: "string", minLength: 1 }, reason: { type: "string", minLength: 1 } },
      required: ["share_id"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$7,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "destructive" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ['buckyos share stop sh_0123456789abcdef --reason "sent by mistake"'],
    handler: async (ctx, input) => {
      const nfsp = await openNfsp(ctx);
      const shareId = requiredInputString(input, "share_id");
      const current = await nfsp.call("share.get", { share_id: shareId });
      return await nfsp.call("share.stop", { share_id: shareId, revision: current.revision, reason: inputString(input, "reason") }, true);
    }
  };
}
function statsCommand() {
  return {
    verb: "stats",
    summary: "Views, downloads, traffic and visitors of one share or all of yours",
    options: [
      { name: "share-id", property: "share_id", description: "One share instead of all", type: "string" },
      { name: "days", description: "How many days back (default 30)", type: "integer" },
      { name: "granularity", description: "day or hour", type: "string", enum: ["day", "hour"] }
    ],
    inputSchema: {
      type: "object",
      properties: {
        share_id: { type: "string", minLength: 1 },
        days: { type: "integer", minimum: 1 },
        granularity: { type: "string", enum: ["day", "hour"] }
      },
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$7,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos share stats --days 7", "buckyos share stats --share-id sh_0123456789abcdef --granularity hour --days 2"],
    handler: async (ctx, input) => {
      const nfsp = await openNfsp(ctx);
      const to = Math.floor(Date.now() / 1e3) + 1;
      const days = typeof input.days === "number" ? input.days : 30;
      return await nfsp.call("share.stats", {
        share_id: inputString(input, "share_id"),
        from: to - days * 86400,
        to,
        granularity: input.granularity ?? "day"
      });
    }
  };
}
const AICC = "aicc";
const OBJECT_OUTPUT$6 = { type: "object", additionalProperties: true };
const EMPTY_INPUT = { type: "object", properties: {}, additionalProperties: false };
const RANGES = ["last1d", "last7d", "last30d"];
const GROUPS = [
  "provider_instance_name",
  "provider_model",
  "request_model",
  "method",
  "capability",
  "caller_app_id",
  "user_id",
  "tenant_id",
  "user_group"
];
const ON_UNAVAILABLE = ["none", "same_model", "not_pricier", "next_model"];
const USECASE_FIELDS = ["model", "on_unavailable", "profile"];
const SCHEDULER_PROFILES = ["latency_first", "quality_first", "balanced", "local_first", "strict_local"];
const GROUP_ACTIONS = ["list", "create", "delete", "bind", "unbind"];
const TOKEN_ACTIONS = ["create", "list", "revoke"];
const DURATION_MS = { h: 36e5, d: 864e5, w: 7 * 864e5 };
function createAiModule() {
  return {
    name: "ai",
    summary: "Read AI providers, usecase routing and usage; set usecase models and routing groups; read AI policies and Credit; recharge Credit; issue API Tokens",
    commands: [
      readCommand$2({
        verb: "providers",
        summary: "List configured AI provider instances with auth, health, and model inventory",
        method: "provider.list",
        description: "Credentials are reported only as configured/kind; secrets are never returned."
      }),
      routingCommand(),
      usecaseCommand(),
      routingGroupCommand(),
      usageCommand(),
      ...policyCommands(),
      tokenCommand()
    ]
  };
}
function aiccCommand(command2) {
  const options = command2.options ?? [];
  return {
    verb: command2.verb,
    summary: command2.summary,
    description: command2.description,
    options: options.map(({ key: _key, required: _required, json: _json, ...option }) => option),
    inputSchema: {
      type: "object",
      properties: Object.fromEntries(options.map((option) => [
        option.name.replaceAll("-", "_"),
        option.type === "integer" ? { type: "integer", minimum: 1 } : option.type === "boolean" ? { type: "boolean" } : { type: "string", minLength: 1 }
      ])),
      required: options.filter((option) => option.required).map((option) => option.name.replaceAll("-", "_")),
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$6,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: command2.level },
    asyncMode: "sync",
    requiresSession: true,
    examples: command2.examples,
    handler: async (ctx, input) => {
      const params = {};
      for (const option of options) {
        const name = option.name.replaceAll("-", "_");
        if (option.type === "boolean" || option.type === "integer") {
          if (input[name] !== void 0)
            params[option.key] = input[name];
          continue;
        }
        const value = option.required ? requiredInputString(input, name) : inputString(input, name);
        if (value === void 0)
          continue;
        if (option.json) {
          try {
            params[option.key] = JSON.parse(value);
          } catch {
            throw new UsageError("INVALID_ARGUMENT", `--${option.name} must be JSON`);
          }
        } else {
          params[option.key] = value;
        }
      }
      if (params.scope !== void 0)
        params.scope = params.scope ? "manage" : "mine";
      return expectObject$4(await callService(ctx, AICC, command2.method, params), command2.method);
    }
  };
}
const USER_OPTION = { name: "user", key: "user_id", description: "Another user (administrators only); defaults to the caller", type: "string" };
const APP_OPTION = { name: "app", key: "app_id", description: "Calls through this App or Agent (its App policies apply)", type: "string" };
function policyCommands() {
  return [
    aiccCommand({
      verb: "policy",
      summary: "Show the caller's AI Credit balance and the usage limits that apply, with their windows",
      description: 'A refused call returns quota_exhausted (a limit is used up), credit_insufficient (the Credit balance is used up) or resource_not_permitted (hidden, or unpriced for a caller who pays: details.reason = "unpriced").',
      method: "policy.status",
      level: "read",
      options: [APP_OPTION],
      examples: ["buckyos ai policy", "buckyos ai policy --app aiworkspace"]
    }),
    aiccCommand({
      verb: "policy-effective",
      summary: "Show every model a user can see with its Credit price and source, and every limit that applies",
      description: "Without --user it is the caller. Each model says which policy makes it visible and whether it is free, priced or unpriced (not usable for a caller who pays).",
      method: "policy.effective",
      level: "read",
      options: [USER_OPTION, APP_OPTION],
      examples: ["buckyos ai policy-effective", "buckyos ai policy-effective --user bob --app writer.example.zone"]
    }),
    aiccCommand({
      verb: "policies",
      summary: "List the AI policies that apply to the caller, or with --manage every policy of the Zone",
      description: "Subjects: type:admin|user|limited, group:<id>, user:<id> (more specific overrides), app:<id>, user_app:<user>/<app> (only narrows). Change them in Desktop AI Center › Policies or with policy.upsert.",
      method: "policy.list",
      level: "read",
      options: [{ name: "manage", key: "scope", description: "Every policy of the Zone (administrators only)", type: "boolean" }],
      examples: ["buckyos ai policies", "buckyos ai policies --manage"]
    }),
    aiccCommand({
      verb: "prices",
      summary: "Show the Credit price list (token rates per million tokens) and, for administrators, Credit rates and unpriced models",
      description: "Keys: model:<model_driver_id>:<origin_model_id> (every Provider of the model) and exact:<model>@<provider> (one channel).",
      method: "price.get",
      level: "read",
      examples: ["buckyos ai prices"]
    }),
    aiccCommand({
      verb: "credit",
      summary: "Show the AI Credit balance of the caller (or of a user, for administrators)",
      description: "Credit is the Zone's unit for AI use, unrelated to a Provider account balance; it may be negative after a large call.",
      method: "credit.account.get",
      level: "read",
      options: [USER_OPTION],
      examples: ["buckyos ai credit", "buckyos ai credit --user bob"]
    }),
    aiccCommand({
      verb: "credit-ledger",
      summary: "List recharges, adjustments and charges of a Credit account, newest first",
      description: "Charges with status unpriced or unknown_usage were not charged; an administrator can charge them with credit-adjust.",
      method: "credit.ledger.list",
      level: "read",
      options: [
        USER_OPTION,
        { name: "limit", key: "limit", description: "Page size", type: "integer" },
        { name: "cursor", key: "cursor", description: "Opaque page cursor", type: "string" }
      ],
      examples: ["buckyos ai credit-ledger", "buckyos ai credit-ledger --user bob --limit 20"]
    }),
    aiccCommand({
      verb: "credit-recharge",
      summary: "Recharge a user's AI Credit once per id (administrators and granted payment gateways)",
      description: "Needs write on obj://aicc/credit/recharge. The same --id with the same amount is credited once and returns the original entry; with different parameters it fails. Use the payment order id as --id.",
      method: "credit.recharge",
      level: "privileged",
      options: [
        { name: "user", key: "user_id", description: "User to recharge", type: "string", required: true },
        { name: "amount", key: "amount", description: "Positive Credit amount, up to six decimals", type: "string", required: true },
        { name: "id", key: "recharge_id", description: "Idempotency id (payment order id)", type: "string", required: true },
        { name: "note", key: "note", description: "Note kept with the entry", type: "string" },
        { name: "external-ref", key: "external_ref", description: "JSON a payment gateway keeps with the entry", type: "string", json: true }
      ],
      examples: [`buckyos ai credit-recharge --user bob --amount 100 --id order-1001 --external-ref '{"gateway":"stripe"}'`]
    }),
    aiccCommand({
      verb: "credit-recharge-get",
      summary: "Look up a recharge or adjustment by its id (after a timeout, before retrying)",
      description: "Needs write on obj://aicc/credit/recharge.",
      method: "credit.recharge.get",
      level: "read",
      options: [{ name: "id", key: "recharge_id", description: "Recharge or adjustment id", type: "string", required: true }],
      examples: ["buckyos ai credit-recharge-get --id order-1001"]
    }),
    aiccCommand({
      verb: "credit-adjust",
      summary: "Add or remove AI Credit with a note: refunds, corrections, charging unpriced usage",
      description: "Needs write on obj://aicc/credit/recharge. A negative amount removes Credit; the same --id is applied once.",
      method: "credit.adjust",
      level: "privileged",
      options: [
        { name: "user", key: "user_id", description: "User whose balance changes", type: "string", required: true },
        { name: "amount", key: "amount", description: "Signed Credit amount, not zero", type: "string", required: true },
        { name: "id", key: "adjust_id", description: "Idempotency id", type: "string", required: true },
        { name: "note", key: "note", description: "Why (required)", type: "string", required: true }
      ],
      examples: ["buckyos ai credit-adjust --user bob --amount=-2.5 --id refund-1001 --note 'refund order 1001'"]
    })
  ];
}
function tokenCommand() {
  return {
    verb: "token",
    summary: "Issue, list and revoke AICC API Tokens (bkai_… keys) for other software or another Zone's AICC",
    description: `create --name <name> issues a token and prints its key once: save it, it is never shown again. Without --group it is a sub-account token of yours (or of --user, administrators): it charges that account and needs "Allow use from outside" (provider_access) in the account's policy. --group <id> issues a group token (administrators): an independent user that follows the group's policy and has its own AI Credit account token:<id> (recharge it with credit-recharge --user token:<id>). --expires takes 30d, 12h, 2w, an RFC 3339 time or Unix milliseconds. Other software uses base_url (OpenAI compatible, non-streaming, exact model names only); another BuckyOS AICC adds aicc_endpoint as a "BuckyOS AICC" Provider. list shows yours, or with administrators every token (--group, --user filter; --include-revoked); revoke <token_id> stops it at once. Narrow a token with a policy on subject token:<id> (Desktop AI Center › Policies).`,
    positionals: [
      { name: "action", description: TOKEN_ACTIONS.join(" | "), required: true },
      { name: "token_id", description: "revoke: the token id (16 hex digits)", required: false }
    ],
    options: [
      { name: "name", description: "create: what the token is for, such as the other Zone or the software", type: "string" },
      { name: "group", description: "create: a group token for this user group (administrators); list: only its tokens", type: "string" },
      { name: "user", description: "create: a sub-account token of this user (administrators; default: you); list: only this user's", type: "string" },
      { name: "expires", description: "create: 30d, 12h, 2w, RFC 3339 or Unix ms (default: never)", type: "string" },
      { name: "include-revoked", description: "list: also revoked tokens", type: "boolean" }
    ],
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: TOKEN_ACTIONS },
        token_id: { type: "string", minLength: 1 },
        name: { type: "string", minLength: 1 },
        group: { type: "string", minLength: 1 },
        user: { type: "string", minLength: 1 },
        expires: { type: "string", minLength: 1 },
        include_revoked: { type: "boolean" }
      },
      required: ["action"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$6,
    resultSchemaVersion: 1,
    access: { mode: "operation", operationIdField: "action", possibleLevels: ["read", "write", "destructive"] },
    asyncMode: "sync",
    requiresSession: true,
    examples: [
      "buckyos ai token create --name 'my scripts' --expires 90d",
      "buckyos ai token create --group peers --name zone-a",
      "buckyos --output table ai token list",
      "buckyos ai token revoke 0123456789abcdef"
    ],
    handler: async (ctx, input) => {
      const call2 = async (method, params) => expectObject$4(await callService(ctx, AICC, method, params), method);
      const group = inputString(input, "group");
      const user = inputString(input, "user");
      if (input.action === "list") {
        const listed = await call2("api_token.list", {
          ...group ? { group_id: group } : {},
          ...user ? { user_id: user } : {},
          ...input.include_revoked === true ? { include_revoked: true } : {}
        });
        const tokens = Array.isArray(listed.tokens) ? listed.tokens : [];
        return { tokens: tokens.map(tokenRow) };
      }
      if (input.action === "revoke") {
        const tokenId = inputString(input, "token_id");
        if (!tokenId)
          throw new UsageError("MISSING_ARGUMENT", "revoke requires a token id");
        return call2("api_token.revoke", { token_id: tokenId });
      }
      if (group && user)
        throw new UsageError("ARGUMENT_CONFLICT", "--group cannot be combined with --user");
      const name = inputString(input, "name");
      if (!name)
        throw new UsageError("MISSING_ARGUMENT", "create requires --name");
      const expires = expiresAt(inputString(input, "expires"));
      const created = await call2("api_token.create", {
        name,
        ...expires !== void 0 ? { expires_at_ms: expires } : {},
        ...group ? { group_id: group } : {},
        ...user ? { user_id: user } : {}
      });
      const warning = "Save this API key now: it is shown only this once and cannot be retrieved later.";
      await ctx.io.stderr(`warning: ${warning}
`);
      const origin = gatewayOrigin$2(ctx.connection.endpoint);
      return {
        api_key: created.api_key,
        warning,
        base_url: `${origin}/kapi/aicc/openai/v1`,
        aicc_endpoint: `${origin}/kapi/aicc`,
        token: created.token
      };
    }
  };
}
function tokenRow(token) {
  const time2 = (value) => typeof value === "number" ? new Date(value).toISOString() : "";
  return {
    token_id: token.token_id,
    name: token.name,
    kind: token.kind,
    for: token.kind === "group" ? `group:${token.group_id ?? ""}` : `user:${token.owner_user_id ?? ""}`,
    state: token.state,
    balance: token.balance ?? "",
    last_used: time2(token.last_used_at_ms),
    expires: time2(token.expires_at_ms),
    created: time2(token.created_at_ms)
  };
}
function expiresAt(text2) {
  if (!text2)
    return void 0;
  const duration = text2.match(/^(\d+)([hdw])$/);
  const at = duration ? Date.now() + Number(duration[1]) * DURATION_MS[duration[2]] : parseTimestamp(text2, "expires");
  if (at === void 0 || at <= Date.now())
    throw new UsageError("INVALID_ARGUMENT", "--expires must be in the future");
  return at;
}
function readCommand$2(options) {
  return {
    verb: options.verb,
    summary: options.summary,
    description: options.description,
    inputSchema: EMPTY_INPUT,
    outputSchema: OBJECT_OUTPUT$6,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: [`buckyos ai ${options.verb}`],
    handler: async (ctx) => expectObject$4(await callService(ctx, AICC, options.method, {}), options.method)
  };
}
function routingCommand() {
  return {
    verb: "routing",
    summary: "Show the usecase table: the model each usecase routes to, who set it, and what happens when it is unavailable",
    description: `Without --view it is the caller's own table. source is the layer that chose the model: default, zone (administrator), user, group:<id> or fallback_llm; "locked" means an administrator fixed it. on_unavailable is none (return the real error), same_model, not_pricier or next_model, with the layer that set it when not the default; profile is the scheduler profile of the usecase's default route (used only when no layer chose a model), with zone when the administrator set it; would_switch_to is what that policy would use if the model's Provider were unavailable. coverage is covered, fallback_llm (served by the fallback LLM) or uncovered, with the reason. The row llm.fallback is the fallback LLM (enabled: whether it is on; off by default). --json returns the whole routing.usecases response: every layer with its value, lock and model state, and the revision a change passes.`,
    options: [
      { name: "view", description: "zone (administrators), group:<id> or app:<app_id>; defaults to the caller", type: "string" },
      { name: "json", description: "The whole routing.usecases response instead of one line per usecase", type: "boolean" }
    ],
    inputSchema: {
      type: "object",
      properties: { view: { type: "string", minLength: 1 }, json: { type: "boolean" } },
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$6,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos --output table ai routing", "buckyos ai routing --view zone", "buckyos ai routing --view app:writer --json"],
    handler: async (ctx, input) => {
      const view = inputString(input, "view");
      const table = expectObject$4(await callService(ctx, AICC, "routing.usecases", view ? { view } : {}), "routing.usecases");
      if (input.json === true)
        return table;
      const rows = Array.isArray(table.rows) ? table.rows : [];
      return {
        view: table.view,
        revision: table.revision,
        can_edit: table.can_edit,
        usecases: rows.map((row) => {
          const lock = (locked) => locked === true ? ", locked" : "";
          const policySource = row.on_unavailable_source === "default" && row.on_unavailable_locked !== true ? "" : ` (${row.on_unavailable_source}${lock(row.on_unavailable_locked)})`;
          const profileSource = row.profile_source === "default" && row.profile_locked !== true ? "" : ` (${row.profile_source}${lock(row.profile_locked)})`;
          return {
            usecase: row.usecase,
            model: row.model ?? "",
            source: row.model_source ? `${row.model_source}${lock(row.model_locked)}` : "",
            on_unavailable: `${row.on_unavailable}${policySource}`,
            profile: `${row.profile}${profileSource}`,
            would_switch_to: row.fallback_to ?? (row.fallback_note ? `(${row.fallback_note})` : ""),
            coverage: row.coverage_reason ? `${row.coverage} (${row.coverage_reason})` : row.coverage,
            ...row.enabled !== void 0 ? { enabled: row.enabled } : {}
          };
        })
      };
    }
  };
}
function usecaseCommand() {
  return {
    verb: "usecase",
    summary: "Set the model of a usecase, what it does when that model is unavailable, or (Zone default) its scheduler profile, in your layer, a routing group or the Zone",
    description: "set <usecase> changes one usecase of a layer: your own by default, one of your routing groups with --group <id>, the administrator layer (the Zone default) with --zone-default (administrators; --lock keeps users and groups from changing what it sets). --model is an exact model <model>@<provider> with the usecase's API type that meets its requirements. --on-unavailable: none (return the real error), same_model (the same model on another Provider), not_pricier (route again without that Provider, only to a model known not to cost more), next_model (route again without that Provider). --profile (with --zone-default only) sets the scheduler profile of the usecase's default route, which only matters when no layer chose a model: latency_first, quality_first, balanced, local_first (prefer models on the Zone's own nodes) or strict_local (only those; a chosen model elsewhere is skipped too); with --lock requests cannot pick another profile. --clear model,on_unavailable,profile makes them follow the layer below (for profile: the logical tree) again. The layer's revision is read first; when it changed in between the call fails with settings_revision_conflict: run it again.",
    positionals: [
      { name: "action", description: "set", required: true },
      { name: "usecase", description: "A usecase such as llm.code or image.txt2img (buckyos ai routing lists them)", required: true }
    ],
    options: [
      { name: "model", description: "Exact model <model>@<provider>", type: "string" },
      { name: "on-unavailable", description: ON_UNAVAILABLE.join(" | "), type: "string", enum: ON_UNAVAILABLE },
      { name: "profile", description: `With --zone-default: ${SCHEDULER_PROFILES.join(" | ")}`, type: "string", enum: SCHEDULER_PROFILES },
      { name: "clear", description: `Comma-separated: ${USECASE_FIELDS.join(", ")}`, type: "string" },
      { name: "zone-default", description: "The administrator layer, the Zone default (administrators)", type: "boolean" },
      { name: "group", description: "One of your routing groups, by id", type: "string" },
      { name: "lock", description: "With --zone-default: users and groups cannot change the model or policy this sets, and requests cannot pick another profile", type: "boolean" }
    ],
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["set"] },
        usecase: { type: "string", minLength: 1 },
        model: { type: "string", minLength: 1 },
        on_unavailable: { type: "string", enum: ON_UNAVAILABLE },
        profile: { type: "string", enum: SCHEDULER_PROFILES },
        clear: { type: "string", minLength: 1 },
        zone_default: { type: "boolean" },
        group: { type: "string", minLength: 1 },
        lock: { type: "boolean" }
      },
      required: ["action", "usecase"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$6,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "sync",
    requiresSession: true,
    examples: [
      "buckyos ai usecase set llm.code --model gpt-6@openai-main --on-unavailable same_model",
      "buckyos ai usecase set llm.chat --group rg_1 --clear model",
      "buckyos ai usecase set image.txt2img --zone-default --model gpt-image-2@openai-main --lock",
      "buckyos ai usecase set llm.code --zone-default --profile local_first"
    ],
    handler: async (ctx, input) => {
      const group = inputString(input, "group");
      if (group && input.zone_default === true)
        throw new UsageError("ARGUMENT_CONFLICT", "--zone-default cannot be combined with --group");
      if (input.lock === true && input.zone_default !== true)
        throw new UsageError("INVALID_ARGUMENT", "--lock requires --zone-default");
      const model = inputString(input, "model");
      const onUnavailable = inputString(input, "on_unavailable");
      const profile = inputString(input, "profile");
      const clear = splitServices(input.clear);
      const unknown = clear.filter((field) => !USECASE_FIELDS.includes(field));
      if (unknown.length > 0) {
        throw new UsageError("INVALID_ARGUMENT", `unknown --clear ${unknown.join(", ")}; use ${USECASE_FIELDS.join(", ")}`);
      }
      if ((profile || clear.includes("profile")) && input.zone_default !== true) {
        throw new UsageError("INVALID_ARGUMENT", "the profile is set only with --zone-default");
      }
      if (!model && !onUnavailable && !profile && clear.length === 0) {
        throw new UsageError("MISSING_ARGUMENT", "give --model, --on-unavailable, --profile or --clear");
      }
      const target = input.zone_default === true ? "zone" : group ? `group:${group}` : "user";
      const current = expectObject$4(
        await callService(ctx, AICC, "routing.usecases", { view: target === "user" ? "self" : target }),
        "routing.usecases"
      );
      const value = (v) => input.lock === true ? { value: v, locked: true } : v;
      return expectObject$4(
        await callService(ctx, AICC, "routing.usecase.set", {
          target,
          usecase: requiredInputString(input, "usecase"),
          ...model ? { model: value(model) } : {},
          ...onUnavailable ? { on_unavailable: value(onUnavailable) } : {},
          ...profile ? { profile: value(profile) } : {},
          ...clear.length > 0 ? { clear } : {},
          revision: current.revision
        }),
        "routing.usecase.set"
      );
    }
  };
}
function routingGroupCommand() {
  return {
    verb: "routing-group",
    summary: "List, create and delete your routing groups, and bind Apps to them",
    description: "A routing group is a set of usecase settings of your own (change them with buckyos ai usecase set --group <id>); calls through an App bound to it use them over your own layer. list shows each group with its usecases, version and bound Apps; create <name> returns the new group with its id; delete <group_id> also removes its App bindings; bind <group_id> --app <app_id> binds an App or Agent (one group per App); unbind --app <app_id> removes its binding.",
    positionals: [
      { name: "action", description: GROUP_ACTIONS.join(" | "), required: true },
      { name: "target", description: "create: the name; delete, bind: the group id", required: false }
    ],
    options: [{ name: "app", description: "bind, unbind: the App or Agent id", type: "string" }],
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: GROUP_ACTIONS },
        target: { type: "string", minLength: 1 },
        app: { type: "string", minLength: 1 }
      },
      required: ["action"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$6,
    resultSchemaVersion: 1,
    access: { mode: "operation", operationIdField: "action", possibleLevels: ["read", "write", "destructive"] },
    asyncMode: "sync",
    requiresSession: true,
    examples: [
      "buckyos ai routing-group list",
      "buckyos ai routing-group create 'Cheap drafts'",
      "buckyos ai routing-group bind rg_1 --app writer",
      "buckyos ai routing-group unbind --app writer",
      "buckyos ai routing-group delete rg_1"
    ],
    handler: async (ctx, input) => {
      const call2 = async (method, params) => expectObject$4(await callService(ctx, AICC, method, params), method);
      const action = input.action;
      const target = inputString(input, "target");
      const app = inputString(input, "app");
      if (action === "list")
        return call2("routing.groups.list", {});
      if ((action === "bind" || action === "unbind") && !app) {
        throw new UsageError("MISSING_ARGUMENT", `${action} requires --app`);
      }
      if (action === "unbind")
        return call2("routing.bindings.remove", { app_id: app });
      if (!target) {
        throw new UsageError("MISSING_ARGUMENT", `${action} requires ${action === "create" ? "a name" : "a group id"}`);
      }
      if (action === "create")
        return call2("routing.groups.create", { name: target });
      if (action === "bind")
        return call2("routing.bindings.set", { app_id: app, group_id: target });
      const groups = (await call2("routing.groups.list", {})).groups;
      const group = Array.isArray(groups) ? groups.find((item) => item.group_id === target) : void 0;
      if (!group)
        throw new ToolError("RESOURCE_NOT_FOUND", `no routing group ${target} of yours`);
      return call2("routing.groups.delete", { group_id: target, version: group.version });
    }
  };
}
function usageCommand() {
  return {
    verb: "usage",
    summary: "Aggregate the caller's AI usage: requests, tokens, and cost",
    description: "Scoped to the caller's own user (a device identity sees only its own calls, not the Zone total). Without --since the range defaults to last7d; --until defaults to now.",
    options: [
      {
        name: "range",
        description: "last1d, last7d (default), or last30d",
        type: "string",
        enum: RANGES
      },
      { name: "since", description: "RFC 3339 or Unix ms lower bound", type: "string" },
      { name: "until", description: "RFC 3339 or Unix ms upper bound", type: "string" },
      {
        name: "group-by",
        description: `Comma-separated: ${GROUPS.join(", ")}`,
        type: "string"
      },
      {
        name: "bucket",
        description: "Time buckets: hour or day",
        type: "string",
        enum: ["hour", "day"]
      },
      { name: "events", description: "Also return the individual usage events", type: "boolean" },
      { name: "limit", description: "Event page size", type: "integer" },
      { name: "cursor", description: "Opaque event page cursor", type: "string" }
    ],
    inputSchema: {
      type: "object",
      properties: {
        range: { type: "string", enum: RANGES },
        since: { type: "string", minLength: 1 },
        until: { type: "string", minLength: 1 },
        group_by: { type: "string", minLength: 1 },
        bucket: { type: "string", enum: ["hour", "day"] },
        events: { type: "boolean" },
        limit: { type: "integer", minimum: 1 },
        cursor: { type: "string", minLength: 1 }
      },
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$6,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: [
      "buckyos ai usage --range last1d --group-by provider_instance_name,provider_model",
      "buckyos ai usage --since 2026-10-01T00:00:00Z --bucket day"
    ],
    handler: async (ctx, input) => {
      const groupBy = splitServices(input.group_by);
      const unknown = groupBy.filter((group) => !GROUPS.includes(group));
      if (unknown.length > 0) {
        throw new UsageError(
          "INVALID_ARGUMENT",
          `unknown group-by ${unknown.join(", ")}; use ${GROUPS.join(", ")}`
        );
      }
      return expectObject$4(
        await callService(ctx, AICC, "usage.query", {
          time_range: timeRange(input),
          ...groupBy.length > 0 ? { group_by: groupBy } : {},
          ...input.bucket ? { time_bucket: input.bucket } : {},
          output_mode: input.events === true ? "summary_and_events" : "summary",
          ...input.limit !== void 0 ? { limit: input.limit } : {},
          ...inputString(input, "cursor") ? { cursor: inputString(input, "cursor") } : {}
        }),
        "usage.query"
      );
    }
  };
}
function timeRange(input) {
  const since = parseTimestamp(input.since, "since");
  const until = parseTimestamp(input.until, "until");
  if (since === void 0) {
    if (until !== void 0)
      throw new UsageError("INVALID_ARGUMENT", "--until requires --since");
    return { kind: inputString(input, "range") ?? "last7d" };
  }
  if (input.range !== void 0) {
    throw new UsageError("ARGUMENT_CONFLICT", "--range cannot be combined with --since");
  }
  return { kind: "explicit", start_time_ms: since, end_time_ms: until ?? Date.now() };
}
const MSG_CENTER = "msg-center";
const OBJECT_OUTPUT$5 = { type: "object", additionalProperties: true };
const ITEMS_OUTPUT = {
  type: "object",
  properties: { items: { type: "array", items: OBJECT_OUTPUT$5 } },
  required: ["items"],
  additionalProperties: true
};
function createGroupModule() {
  return {
    name: "group",
    summary: "List the groups you are in and who is in a group",
    commands: [listCommand(), membersCommand()]
  };
}
async function call$4(ctx, method, params) {
  const result = expectObject$4(await callService(ctx, MSG_CENTER, method, params), method);
  if (!Array.isArray(result.items)) {
    throw new ToolError("INVALID_SERVICE_RESPONSE", `${method} items must be an array`, EXIT_INTERNAL);
  }
  return result;
}
function text$1(value) {
  return typeof value === "string" && value.trim() ? value : void 0;
}
function listCommand() {
  return {
    verb: "list",
    summary: "List the groups the caller is a member of",
    description: "One line per group: its DID, its name and the caller's role there. An Agent sees the groups it was invited into.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    outputSchema: ITEMS_OUTPUT,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos group list"],
    handler: async (ctx) => {
      const result = await call$4(ctx, "group.list_by_member", {});
      const items = result.items.map((group) => {
        const doc = group.doc ?? {};
        const profile = doc.profile ?? {};
        const member = group.member ?? {};
        return {
          group_did: doc.id ?? group.group_did ?? null,
          name: text$1(profile.name) ?? null,
          role: member.role ?? null,
          state: member.state ?? null
        };
      });
      return { items, joined: Array.isArray(result.joined) ? result.joined : [] };
    }
  };
}
function membersCommand() {
  return {
    verb: "members",
    summary: "List the members of a group",
    description: "Every member record the caller may see: DID, role (owner, admin, member) and state (joined, invited, …). Members of other Zones are listed by their DID too; a group that hides its member list from ordinary members refuses it (member-list-hidden).",
    positionals: [{ name: "group_did", description: "The group's DID, as `group list` shows it", required: true }],
    inputSchema: {
      type: "object",
      properties: { group_did: { type: "string", minLength: 5 } },
      required: ["group_did"],
      additionalProperties: false
    },
    outputSchema: ITEMS_OUTPUT,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos group members did:bns:kyoto-trip.alice"],
    handler: async (ctx, input) => {
      const groupDid = requiredInputString(input, "group_did");
      const result = await call$4(ctx, "group.list_members", { group_did: groupDid });
      const items = result.items.map((member) => ({
        did: member.member_did,
        role: member.role ?? null,
        state: member.state ?? null,
        kind: member.entity_kind ?? null
      }));
      return { group_did: groupDid, items };
    }
  };
}
const OBJECT_OUTPUT$4 = { type: "object", additionalProperties: true };
const SERVICE$2 = "nfs-server";
const MAX_PUT_BYTES = 32 * 1024 * 1024;
const DAY_MS = 864e5;
const BUCKET_ERROR_CODES = [
  "bucket_not_found",
  "no_such_key",
  "invalid_key",
  "invalid_argument",
  "precondition_failed",
  "permission_denied",
  "quota_exceeded",
  "object_too_large",
  "content_not_available",
  "content_evicted",
  "origin_unavailable",
  "kind_mismatch",
  "policy_violation",
  "origin_required",
  "not_held",
  "token_invalid",
  "conflict",
  "store_error",
  "db_error",
  "internal_error"
];
function createBucketModule() {
  return {
    name: "bucket",
    summary: "Read and write application object buckets (key -> object, retained by the Zone)",
    commands: [lsCommand$1(), statCommand$1(), putCommand(), getCommand(), rmCommand$1(), linkCommand(), s3KeysCommand(), s3KeyCreateCommand(), s3KeyRevokeCommand()]
  };
}
function parseBucketTarget(value, keyRequired) {
  const path = value.startsWith("obj://bucket/") ? value.slice("obj://bucket/".length) : value;
  const parts = path.split("/");
  if (parts.length < 4 || !["user", "zone"].includes(parts[0]) || parts.slice(0, 4).some((p) => !p)) {
    throw new UsageError("INVALID_ARGUMENT", `'${value}' is not obj://bucket/<scope>/<appid>/<owner>/<name>[/<key>]`);
  }
  const key = parts.slice(4).join("/");
  if (keyRequired && !key)
    throw new UsageError("INVALID_ARGUMENT", `'${value}' names no key`);
  return { bucketId: parts.slice(0, 4).join("/"), key };
}
async function call$3(ctx, method, params) {
  try {
    return await callService(ctx, SERVICE$2, method, params);
  } catch (error) {
    const message2 = error instanceof Error ? error.message : String(error);
    if (ctx.aiws && error instanceof Error && error.name === "RPCError")
      throw error;
    const code = BUCKET_ERROR_CODES.find((c) => message2.includes(`${c}: `));
    if (code)
      throw new ToolError(`BUCKET_${code.toUpperCase()}`, message2);
    throw error;
  }
}
function gatewayOrigin$1(endpoint) {
  const url = new URL(endpoint);
  const marker = url.pathname.indexOf("/kapi");
  url.pathname = marker >= 0 ? url.pathname.slice(0, marker) || "/" : "/";
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}
function objectUrl(ctx, target, query = {}) {
  const qs = new URLSearchParams(query).toString();
  const key = target.key.split("/").map(encodeURIComponent).join("/");
  return `${gatewayOrigin$1(ctx.connection.endpoint)}/bucket/v1/${target.bucketId}/${key}${qs ? `?${qs}` : ""}`;
}
async function bearer(ctx) {
  if (!ctx.session)
    throw new ToolError("AUTH_REQUIRED", "authenticated session is required", 3);
  return { Authorization: `Bearer ${(await ctx.session.ensureValid()).token}` };
}
async function failure(response) {
  let body = {};
  try {
    body = await response.json();
  } catch {
    throw new ToolError("INVALID_SERVICE_RESPONSE", `bucket data plane answered HTTP ${response.status}`, EXIT_INTERNAL);
  }
  throw new ToolError(`BUCKET_${String(body.error ?? response.status).toUpperCase()}`, String(body.message ?? `HTTP ${response.status}`));
}
const TARGET = { name: "target", description: "obj://bucket/<scope>/<appid>/<owner>/<name>[/<key>]", required: true };
function bucketPath(value, prefix) {
  const path = prefix && !value.endsWith("/") ? value + "/" : value;
  if (value.trim() !== value || /[\\%?#\p{Cc}]/u.test(value) || path.replace(/\/$/, "").split("/").some((part) => !part || part === "." || part === "..") || new TextEncoder().encode(path).length > 1024) {
    throw new UsageError("RESOURCE_SCOPE", "invalid bucket key or prefix");
  }
  return path;
}
function boundBucket(raw) {
  const { bucketId, key } = parseBucketTarget(raw, false);
  const parts = bucketId.split("/");
  if (parts.some((p) => !/^[a-zA-Z0-9_.-]{1,128}$/.test(p) || p === "." || p === "..") || parts[0] === "zone" !== (parts[2] === "_")) {
    throw new UsageError("RESOURCE_SCOPE", "invalid bucket ID or owner");
  }
  return { target: bucketId + "/" + (key ? bucketPath(key, true) : "") };
}
const pageKey = { type: "string", minLength: 1, maxLength: 1024 };
function lsCommand$1() {
  return {
    verb: "ls",
    aiws: {
      ...zoneRead("bucket", objectSchema({
        target: { type: "string", minLength: 1, description: "obj://bucket/<scope>/<appid>/<owner>/<name>[/prefix/]" }
      }, ["target"]), ({ target }) => boundBucket(target)),
      input_schema: objectSchema({
        limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
        prefix: { ...pageKey, description: "Path from the bucket root under the granted prefix" },
        delimiter: { type: "string", enum: ["/"] },
        start_after: pageKey
      }),
      output_schema: objectSchema({
        items: { type: "array", items: objectSchema({
          key: pageKey,
          version: { type: "integer" },
          size: { type: "integer" },
          content_type: { type: "string" },
          created_at: { type: "integer" }
        }, ["key"]) },
        common_prefixes: { type: "array", items: pageKey },
        next_start_after: pageKey
      }, ["items"]),
      resolve: ({ target }, { prefix, start_after, ...args }) => {
        const bucket = parseBucketTarget(target, false);
        const key = prefix === void 0 ? bucket.key : bucketPath(prefix, true);
        if (!key.startsWith(bucket.key) || start_after !== void 0 && !bucketPath(start_after, false).startsWith(key)) {
          throw new UsageError("RESOURCE_SCOPE", "the key is outside the granted bucket prefix");
        }
        return { ...args, target: bucket.bucketId + "/" + key, ...start_after ? { start_after } : {} };
      },
      project: (page, _, input) => {
        const bucket = parseBucketTarget(input.target, false);
        const inScope = (key) => typeof key === "string" && key.startsWith(bucket.key);
        if (!Array.isArray(page.items) || page.items.length > Number(input.limit) || !page.items.every((item) => {
          const { key, bucket_id } = expectObject$4(item, "object");
          return inScope(key) && (bucket_id === void 0 || bucket_id === bucket.bucketId);
        }) || page.common_prefixes !== void 0 && (!Array.isArray(page.common_prefixes) || !page.common_prefixes.every(inScope)) || page.next_start_after !== void 0 && !inScope(page.next_start_after)) {
          throw new ToolError("INVALID_SERVICE_RESPONSE", "unexpected bucket page");
        }
        return page;
      }
    },
    summary: "List your buckets, or the keys of one bucket",
    positionals: [{ ...TARGET, required: false }],
    options: [
      { name: "delimiter", description: "Fold keys at this delimiter (e.g. /)", type: "string" },
      { name: "start-after", property: "start_after", description: "Continue after this key", type: "string" },
      { name: "limit", description: "Page size, at most 1000", type: "integer" },
      { name: "appid", description: "Only buckets of this app (no target)", type: "string" }
    ],
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", minLength: 1 },
        delimiter: { type: "string", minLength: 1 },
        start_after: { type: "string", minLength: 1 },
        limit: { type: "integer", minimum: 1 },
        appid: { type: "string", minLength: 1 }
      },
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$4,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos bucket ls", "buckyos bucket ls obj://bucket/user/photos/alice/library/2026/ --delimiter /"],
    handler: async (ctx, input) => {
      const raw = inputString(input, "target");
      if (!raw)
        return { buckets: await call$3(ctx, "bucket.list", { appid: inputString(input, "appid") }) };
      const target = parseBucketTarget(raw, false);
      return await call$3(ctx, "bucket.list_objects", {
        bucket_id: target.bucketId,
        prefix: target.key,
        delimiter: inputString(input, "delimiter"),
        start_after: inputString(input, "start_after"),
        limit: input.limit
      });
    }
  };
}
function statCommand$1() {
  return {
    verb: "stat",
    summary: "Show a bucket (usage, quota) or a key (binding and where its content is)",
    positionals: [TARGET],
    options: [{ name: "version", description: "A specific version of the key", type: "integer" }],
    inputSchema: {
      type: "object",
      properties: { target: { type: "string", minLength: 1 }, version: { type: "integer", minimum: 1 } },
      required: ["target"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$4,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos bucket stat obj://bucket/user/photos/alice/library", "buckyos bucket stat obj://bucket/user/photos/alice/library/a.jpg"],
    handler: async (ctx, input) => {
      const target = parseBucketTarget(requiredInputString(input, "target"), false);
      if (!target.key) {
        const [bucket, quota] = await Promise.all([
          call$3(ctx, "bucket.stat", { bucket_id: target.bucketId }),
          call$3(ctx, "bucket.get_quota", { bucket_id: target.bucketId })
        ]);
        return { bucket, quota };
      }
      return await call$3(ctx, "bucket.head", { bucket_id: target.bucketId, key: target.key, version: input.version });
    }
  };
}
function putCommand() {
  return {
    verb: "put",
    summary: "Store a local file (up to 32 MiB) under a key; success means the Zone retains it",
    positionals: [TARGET, { name: "file", description: "Local file to upload", required: true }],
    options: [
      { name: "content-type", property: "content_type", description: "Content-Type of the object", type: "string" },
      { name: "if-absent", property: "if_absent", description: "Fail if the key already exists", type: "boolean" },
      { name: "expires", description: "Unbind after: 1d, 7d, or an RFC 3339 time (temp/cache/app_data buckets)", type: "string" }
    ],
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", minLength: 1 },
        file: { type: "string", minLength: 1 },
        content_type: { type: "string", minLength: 1 },
        if_absent: { type: "boolean" },
        expires: { type: "string", minLength: 1 }
      },
      required: ["target", "file"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$4,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "sync",
    requiresSession: true,
    networkAccess: true,
    examples: ["buckyos bucket put obj://bucket/user/photos/alice/library/2026/a.jpg ./a.jpg --content-type image/jpeg"],
    handler: async (ctx, input) => {
      const target = parseBucketTarget(requiredInputString(input, "target"), true);
      const bytes = await getHost().readFile(requiredInputString(input, "file"));
      if (bytes.byteLength > MAX_PUT_BYTES) {
        throw new UsageError("FILE_TOO_LARGE", "files over 32 MiB go through the SDK upload (ndm.startUpload with bind)");
      }
      const headers = { ...await bearer(ctx) };
      const contentType = inputString(input, "content_type");
      if (contentType)
        headers["Content-Type"] = contentType;
      if (input.if_absent === true)
        headers["If-None-Match"] = "*";
      const expires = inputString(input, "expires");
      if (expires) {
        const days = expires.match(/^(\d+)d$/);
        const at = days ? Date.now() + Number(days[1]) * DAY_MS : parseTimestamp(expires, "expires");
        if (at !== void 0)
          headers["x-bucky-expires-at"] = String(at);
      }
      const response = await fetch(objectUrl(ctx, target), { method: "PUT", headers, body: new Blob([bytes]), signal: ctx.signal });
      if (!response.ok)
        await failure(response);
      return await response.json();
    }
  };
}
function getCommand() {
  return {
    verb: "get",
    summary: "Download a key to a local file",
    positionals: [TARGET, { name: "output", description: "Local file to write", required: true }],
    options: [{ name: "version", description: "A specific version of the key", type: "integer" }],
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", minLength: 1 },
        output: { type: "string", minLength: 1 },
        version: { type: "integer", minimum: 1 }
      },
      required: ["target", "output"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$4,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    networkAccess: true,
    examples: ["buckyos bucket get obj://bucket/user/photos/alice/library/2026/a.jpg ./a.jpg"],
    handler: async (ctx, input) => {
      const target = parseBucketTarget(requiredInputString(input, "target"), true);
      const query = input.version !== void 0 ? { version: String(input.version) } : {};
      const response = await fetch(objectUrl(ctx, target, query), { headers: await bearer(ctx), signal: ctx.signal });
      if (!response.ok)
        await failure(response);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const output = requiredInputString(input, "output");
      await getHost().writeFile(output, bytes);
      return {
        output,
        size: bytes.byteLength,
        obj_id: response.headers.get("x-bucky-obj-id"),
        version: Number(response.headers.get("x-bucky-version")),
        content_type: response.headers.get("content-type")
      };
    }
  };
}
function rmCommand$1() {
  return {
    verb: "rm",
    summary: "Unbind a key (the bucket stops retaining its content)",
    positionals: [TARGET],
    options: [{ name: "version", description: "Remove only this version", type: "integer" }],
    inputSchema: {
      type: "object",
      properties: { target: { type: "string", minLength: 1 }, version: { type: "integer", minimum: 1 } },
      required: ["target"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$4,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos bucket rm obj://bucket/user/photos/alice/library/2026/a.jpg"],
    handler: async (ctx, input) => {
      const target = parseBucketTarget(requiredInputString(input, "target"), true);
      return await call$3(ctx, "bucket.delete", { bucket_id: target.bucketId, key: target.key, version: input.version });
    }
  };
}
function linkCommand() {
  return {
    verb: "link",
    summary: "Create a revocable read link to one key (up to 7 days, no Zone account needed)",
    positionals: [TARGET],
    options: [
      { name: "expires", description: "1d (default) to 7d, or an RFC 3339 time", type: "string" },
      { name: "max-uses", property: "max_uses", description: "Stop after this many reads", type: "integer" }
    ],
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", minLength: 1 },
        expires: { type: "string", minLength: 1 },
        max_uses: { type: "integer", minimum: 1 }
      },
      required: ["target"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$4,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos bucket link obj://bucket/user/photos/alice/library/2026/a.jpg --expires 3d"],
    handler: async (ctx, input) => {
      const target = parseBucketTarget(requiredInputString(input, "target"), true);
      const text2 = inputString(input, "expires") ?? "1d";
      const days = text2.match(/^(\d+)d$/);
      const expiresAt2 = days ? Date.now() + Number(days[1]) * DAY_MS : parseTimestamp(text2, "expires");
      if (expiresAt2 === void 0)
        throw new UsageError("INVALID_ARGUMENT", "expires is required");
      const issued = await call$3(ctx, "bucket.create_access_token", {
        bucket_id: target.bucketId,
        key: target.key,
        actions: ["read"],
        expires_at: expiresAt2,
        max_uses: input.max_uses
      });
      return { ...issued, url: `${gatewayOrigin$1(ctx.connection.endpoint)}${String(issued.path)}` };
    }
  };
}
function s3KeysCommand() {
  return {
    verb: "s3-keys",
    summary: "List your S3 access keys (secrets are shown only when created)",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    outputSchema: OBJECT_OUTPUT$4,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos bucket s3-keys"],
    handler: async (ctx) => ({ keys: await call$3(ctx, "bucket.list_s3_keys", {}) })
  };
}
function s3KeyCreateCommand() {
  return {
    verb: "s3-key-create",
    summary: "Issue an S3 access key for one of your apps (endpoint https://<zone>/s3 or https://s3.<zone>)",
    options: [
      { name: "app", description: "App id whose buckets the key reaches", type: "string" },
      { name: "prefix", description: "Only keys under this prefix", type: "string" },
      { name: "expires", description: "Expiry: 30d, or an RFC 3339 time (default: none)", type: "string" }
    ],
    inputSchema: {
      type: "object",
      properties: { app: { type: "string", minLength: 1 }, prefix: { type: "string", minLength: 1 }, expires: { type: "string", minLength: 1 } },
      required: ["app"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$4,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos bucket s3-key-create --app photos.app.bns.did --expires 30d"],
    handler: async (ctx, input) => {
      const text2 = inputString(input, "expires");
      const days = text2?.match(/^(\d+)d$/);
      const expiresAt2 = !text2 ? void 0 : days ? Date.now() + Number(days[1]) * DAY_MS : parseTimestamp(text2, "expires");
      const prefix = inputString(input, "prefix");
      const key = await call$3(ctx, "bucket.create_s3_key", {
        appid: requiredInputString(input, "app"),
        scope: prefix ? { prefix } : void 0,
        expires_at: expiresAt2
      });
      return { ...key, endpoint: `${gatewayOrigin$1(ctx.connection.endpoint)}/s3`, region: "us-east-1", path_style: true };
    }
  };
}
function s3KeyRevokeCommand() {
  return {
    verb: "s3-key-revoke",
    summary: "Revoke an S3 access key (its presigned URLs stop working too)",
    positionals: [{ name: "access_key_id", description: "Access key id (BK…)", required: true }],
    inputSchema: {
      type: "object",
      properties: { access_key_id: { type: "string", minLength: 1 } },
      required: ["access_key_id"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$4,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos bucket s3-key-revoke BKABCDEFGHIJKLMNOPQR"],
    handler: async (ctx, input) => await call$3(ctx, "bucket.revoke_s3_key", { access_key_id: requiredInputString(input, "access_key_id") })
  };
}
const OBJECT_OUTPUT$3 = { type: "object", additionalProperties: true };
const URL_ARG = { name: "url", description: "obj:// cyfs:// file:// https:// url, or //<service>/... /abs/path shorthand", required: true };
function createObjModule() {
  return {
    name: "obj",
    summary: "Resolve system URLs and read DID Objects (obj://, cyfs://, file://, https://)",
    commands: [resolveCommand$1(), readCommand$1(), aliasCommand(), callCommand()]
  };
}
function gatewayOrigin(endpoint) {
  const url = new URL(endpoint);
  const marker = url.pathname.indexOf("/kapi");
  url.pathname = marker >= 0 ? url.pathname.slice(0, marker) || "/" : "/";
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}
function parse(raw) {
  try {
    return objectUrl$1.parseObjectUrl(objectUrl$1.expandInputShorthand(raw));
  } catch (error) {
    throw new UsageError("INVALID_ARGUMENT", error instanceof Error ? error.message : String(error));
  }
}
function endpointOf(ctx, url) {
  const origin = /^https?:\/\//.test(ctx.connection.endpoint) ? gatewayOrigin(ctx.connection.endpoint) : "";
  return objectUrl$1.objectEndpoint(url, origin, ctx.connection.zone);
}
function describe(ctx, url) {
  const out = {
    canonical: objectUrl$1.formatObjectUrl(url),
    kind: url.kind === "obj" ? `obj_${url.host.kind}` : url.kind,
    rbac_resource_key: objectUrl$1.rbacResourceKey(url, ctx.connection.zone),
    endpoint: endpointOf(ctx, url)
  };
  if (url.kind === "obj") {
    out.host = url.host.name;
    out.event_pattern = objectUrl$1.objectEventPattern(url);
  }
  if (url.kind === "file")
    out.device = url.deviceId ?? "(empty host: the source runtime, else the Zone default device)";
  if (url.kind === "cyfs_object")
    out.obj_id = url.objId.toString();
  return out;
}
function resolveCommand$1() {
  return {
    verb: "resolve",
    summary: "Normalize a URL and show its identity, RBAC key, events and endpoint (no access check)",
    positionals: [URL_ARG],
    inputSchema: { type: "object", properties: { url: { type: "string", minLength: 1 } }, required: ["url"], additionalProperties: false },
    outputSchema: OBJECT_OUTPUT$3,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: false,
    examples: ["buckyos obj resolve obj://msg-center/owners/did:bns:alice/sessions", "buckyos obj resolve //config/boot/config", "buckyos obj resolve cyfs:///home/alice/a.md"],
    handler: (ctx, input) => Promise.resolve(describe(ctx, parse(requiredInputString(input, "url"))))
  };
}
async function getJson(ctx, url) {
  const headers = { accept: "application/json" };
  if (ctx.session && new URL(url).origin === new URL(ctx.connection.endpoint).origin)
    headers.authorization = `Bearer ${(await ctx.session.ensureValid()).token}`;
  const response = await fetch(url, { headers, signal: ctx.signal });
  const text2 = await response.text();
  if (!response.ok) {
    const code = response.status === 403 || response.status === 401 ? "PERMISSION_DENIED" : response.status === 404 ? "NOT_FOUND" : "OBJECT_READ_FAILED";
    throw new ToolError(code, `${url}: HTTP ${response.status} ${text2.slice(0, 300)}`);
  }
  try {
    return JSON.parse(text2);
  } catch {
    throw new ToolError("INVALID_SERVICE_RESPONSE", `${url} did not answer JSON`, EXIT_INTERNAL);
  }
}
function readCommand$1() {
  return {
    verb: "read",
    summary: "Read a DID Object: its Card, Profile (properties, actions, events) and summary properties",
    positionals: [URL_ARG],
    options: [{ name: "property", description: "Read these properties instead of the summary ones (comma separated)", type: "string" }],
    inputSchema: {
      type: "object",
      properties: { url: { type: "string", minLength: 1 }, property: { type: "string", minLength: 1 } },
      required: ["url"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$3,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos obj read obj://aiworkspace/ws_1/entities/e_1", "buckyos obj read obj://xiaobai.test.buckyos.io/sessions/s-1 --property report"],
    handler: async (ctx, input) => {
      const url = parse(requiredInputString(input, "url"));
      const endpoint = endpointOf(ctx, url);
      if (!endpoint)
        throw new ToolError("UNSUPPORTED_OBJECT", `${objectUrl$1.formatObjectUrl(url)} has no DID Object endpoint; read it as a file or content object`);
      const card = await getJson(ctx, endpoint);
      const service = (card.service ?? []).find((s) => s.type === "DIDObjectService");
      if (!service)
        throw new ToolError("INVALID_SERVICE_RESPONSE", `${endpoint} answered no DID Object Card`, EXIT_INTERNAL);
      const serviceEndpoint = String(service.serviceEndpoint).replace(/\/$/, "");
      const profileUrl = new URL(String(service.profile), `${serviceEndpoint}/`).toString();
      const profile = await getJson(ctx, profileUrl);
      const wanted = typeof input.property === "string" ? input.property.split(",").map((p) => p.trim()).filter(Boolean) : profile["x-buckyos:summary_props"] ?? [];
      const properties = {};
      for (const name of wanted) {
        if (!profile.properties?.[name])
          throw new UsageError("INVALID_ARGUMENT", `property ${name} is not declared by the object`);
        properties[name] = await getJson(ctx, `${serviceEndpoint}/props/${encodeURIComponent(name)}`);
      }
      return {
        ...describe(ctx, url),
        object_did: card.id,
        also_known_as: card.alsoKnownAs ?? [],
        title: profile.title,
        description: profile.description,
        kind: service.kind ?? profile["x-buckyos:kind"],
        traits: profile["x-buckyos:traits"] ?? [],
        declared: {
          properties: Object.keys(profile.properties ?? {}),
          actions: Object.fromEntries(Object.entries(profile.actions ?? {}).map(([name, a]) => [name, { risk: a["x-buckyos:risk"], rbac: a["x-buckyos:rbac"] }])),
          events: Object.fromEntries(Object.entries(profile.events ?? {}).map(([name, e]) => [name, e["x-buckyos:kevent"]]))
        },
        properties
      };
    }
  };
}
function aliasCommand() {
  const names2 = ["list", "set", "rm"];
  return {
    verb: "alias",
    summary: "List, override or reset object aliases in your current Zone",
    positionals: [{ name: "action", description: "list | set | rm", required: true }, { name: "name", description: "Complete alias name (set, rm)", required: false }],
    options: [
      { name: "kind", description: "local | link | disabled", type: "string", enum: ["local", "link", "disabled"] },
      { name: "object", description: "Installed object ID for a local binding", type: "string" },
      { name: "url", description: "Fixed Object URL for a link", type: "string" },
      { name: "if-revision", property: "if_revision", description: "Expected override revision (0 if never configured)", type: "integer" }
    ],
    inputSchema: { type: "object", properties: {
      action: { type: "string", enum: names2 },
      name: { type: "string" },
      kind: { type: "string" },
      object: { type: "string" },
      url: { type: "string" },
      if_revision: { type: "integer", minimum: 0 }
    }, required: ["action"], additionalProperties: false },
    outputSchema: OBJECT_OUTPUT$3,
    resultSchemaVersion: 1,
    access: { mode: "operation", operationIdField: "action", possibleLevels: ["read", "write"] },
    asyncMode: "sync",
    requiresSession: true,
    examples: ["buckyos obj alias list", "buckyos obj alias set owner.cal --kind link --url obj://cal/calendars/alice --if-revision 0", "buckyos obj alias rm owner.cal --if-revision 1"],
    handler: async (ctx, input) => {
      const { action, ...params } = input;
      if (!names2.includes(String(action)))
        throw new UsageError("INVALID_ARGUMENT", "expected list, set or rm");
      if (action === "list" && Object.keys(params).length)
        throw new UsageError("INVALID_ARGUMENT", "list takes no arguments");
      if (action !== "list" && (!params.name || !Number.isSafeInteger(params.if_revision)))
        throw new UsageError("INVALID_ARGUMENT", "name and --if-revision are required");
      if (action === "set" && !params.kind)
        throw new UsageError("INVALID_ARGUMENT", "set requires --kind");
      const result = expectObject$4(await callService(ctx, "control-panel", "owner.alias." + action, params), "owner.alias." + action);
      if (result.ok === false) {
        const e = expectObject$4(result.error, "alias error");
        throw new ToolError(String(e.code), String(e.message), void 0, false, { detail: e.detail });
      }
      return result;
    }
  };
}
function callCommand() {
  return {
    verb: "call",
    summary: "Invoke xcall with your current Zone session",
    description: "Pass the object, action and xcall arguments verbatim. The installed agent_tool handles profiles, permissions, output and exit status.",
    examples: ["buckyos obj call owner who", "buckyos obj call owner.todo add title=Review"],
    inputSchema: { type: "object", properties: { argv: { type: "array", items: { type: "string" } } }, required: ["argv"] },
    outputSchema: { type: "object", properties: { exit_code: { type: "integer" } }, required: ["exit_code"] },
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "sync",
    requiresSession: true,
    handler: async (ctx, input) => {
      const host2 = getHost();
      const root = host2.policy.buckyosRoot;
      if (!root || host2.policy.distribution !== "system")
        throw new ToolError("EXTENSION_UNAVAILABLE", "xcall requires the BuckyOS system installation");
      if (!ctx.session)
        throw new ToolError("AUTH_REQUIRED", "xcall requires a signed-in Zone session");
      const { token } = await ctx.session.ensureValid();
      const exe = host2.path.join(root, "bin", "opendan", host2.platform === "win32" || host2.platform === "windows" ? "agent_tool.exe" : "agent_tool");
      const env = { BUCKYOS_ROOT: root, BUCKYOS_TOOL_ENDPOINT: ctx.connection.endpoint, BUCKYOS_APPCLIENT_SESSION_TOKEN: token };
      const child = host2.spawn(exe, ["xcall", ...input.argv], { cwd: ctx.cwd, env });
      const cancel = () => child.kill();
      ctx.signal.addEventListener("abort", cancel, { once: true });
      try {
        await child.closeInput();
        for await (const line of child.lines())
          await ctx.io.stdout(line + "\n");
        const stderr2 = await child.stderr;
        if (stderr2)
          await ctx.io.stderr(stderr2);
        return { exit_code: await child.status };
      } finally {
        ctx.signal.removeEventListener("abort", cancel);
      }
    }
  };
}
const text = { type: "string", minLength: 1 };
const object$1 = { type: "object", additionalProperties: true };
const targetProperties = {
  executor_id: text,
  generation: { type: "integer", minimum: 1 },
  profile_id: text,
  store_id: text,
  locator: text
};
function call$2(ctx, method, params) {
  return ctx.clients.call("control-panel", method, params, {
    traceId: ctx.traceId,
    signal: ctx.signal,
    timeoutMs: Math.max(1, (ctx.deadline ?? Date.now() + 3e4) - Date.now())
  });
}
function management(verb, method, properties, required, write = false) {
  return {
    verb,
    summary: `Executor ${verb}`,
    inputSchema: { ...object$1, properties, required, additionalProperties: false },
    outputSchema: object$1,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: write ? "write" : "read" },
    asyncMode: "sync",
    requiresSession: true,
    options: Object.entries(properties).filter(([, schema]) => schema.type !== "object").map(([name, schema]) => ({
      name: name.replaceAll("_", "-"),
      property: name,
      description: name,
      type: schema.type === "integer" ? "integer" : "string",
      required: required.includes(name)
    })),
    handler: (ctx, input) => call$2(ctx, method, input)
  };
}
function createExecutorModule() {
  return {
    name: "executor",
    summary: "Manage lightweight devices and explicitly target online command/file executors",
    commands: [
      management("create", "executor.device.create", { name: text, profiles: object$1, limits: object$1, expires_at_ms: { type: "integer" } }, ["name", "profiles"], true),
      management("list", "executor.device.list", {}, []),
      management("issue", "executor.device.issue", { executor_id: text, expires_at_ms: { type: "integer" } }, ["executor_id"], true),
      management("revoke", "executor.device.revoke", { executor_id: text }, ["executor_id"], true),
      management("delete", "executor.device.delete", { executor_id: text }, ["executor_id"], true),
      management("online", "executor.online.list", {}, []),
      operation("exec", { cmd: text, cwd: text, env: object$1, execution_timeout_ms: { type: "integer", minimum: 1 } }, ["cmd", "cwd"]),
      operation("read", { path: text }, ["path"]),
      operation("write", { path: text, content: { type: "string" }, mode: { type: "string", enum: ["replace", "append", "create_new"] } }, ["path", "content"]),
      operation("edit", { path: text, old_string: text, new_string: { type: "string" } }, ["path", "old_string", "new_string"]),
      operation("query", { channel: { type: "string", enum: ["stdout", "stderr", "content"] }, offset: { type: "integer", minimum: 0 }, wait_ms: { type: "integer", minimum: 0 } }, []),
      operation("cancel", {}, [])
    ]
  };
}
function operation(verb, extra, required) {
  const recovery = verb === "query" || verb === "cancel";
  const properties = { ...targetProperties, ...extra };
  return {
    verb,
    summary: `${verb} on an explicit executor; persist --locator before dispatch and query it after disconnection`,
    inputSchema: { ...object$1, properties, required: [...Object.keys(targetProperties), ...required], additionalProperties: false },
    outputSchema: object$1,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: ["read", "query"].includes(verb) ? "read" : "write" },
    asyncMode: "sync",
    requiresSession: true,
    options: Object.entries(properties).filter(([, schema]) => schema.type !== "object").map(([name, schema]) => ({
      name: name.replaceAll("_", "-"),
      property: name,
      description: name,
      type: schema.type === "integer" ? "integer" : "string",
      required: Object.keys(targetProperties).includes(name) || required.includes(name)
    })),
    handler: async (ctx, input) => {
      const target = { executor_id: String(input.executor_id), generation: Number(input.generation), profile_id: String(input.profile_id), store_id: String(input.store_id) };
      const path = String(input.locator);
      const host2 = getHost();
      let locator;
      if (recovery)
        locator = JSON.parse(await host2.readTextFile(path));
      else {
        locator = { ...target, op_id: crypto.randomUUID(), run_id: ctx.traceId, call_id: ctx.idempotencyKey ?? crypto.randomUUID() };
        await host2.writeTextFile(path, JSON.stringify(locator) + "\n", { createNew: true, mode: 384 });
      }
      if (!ctx.session)
        throw new ToolError("AUTH_REQUIRED", "An authenticated App session is required");
      const { token } = await ctx.session.ensureValid();
      const route = await call$2(ctx, "executor.stream.open", { executor_id: target.executor_id, generation: target.generation, profile_id: target.profile_id });
      const stream = await ExecutorCommandStream.connect(route, target, token, "buckyos-cli", locator.run_id);
      if (!stream)
        throw new ToolError("INVALID_SERVICE_RESPONSE", "Executor stream did not initialize");
      const abort = () => stream.close();
      ctx.signal.addEventListener("abort", abort, { once: true });
      try {
        let reply;
        if (verb === "exec")
          reply = await stream.exec(locator, String(input.cmd), String(input.cwd), input.env ?? {}, Number(input.execution_timeout_ms ?? 6e4));
        else if (verb === "read")
          reply = await stream.read(locator, String(input.path));
        else if (verb === "write")
          reply = await stream.write(locator, String(input.path), new TextEncoder().encode(String(input.content)), input.mode ?? "replace");
        else if (verb === "edit")
          reply = await stream.edit(locator, String(input.path), [{ old_string: String(input.old_string), new_string: String(input.new_string) }]);
        else if (verb === "cancel")
          reply = await stream.cancel(locator);
        else
          reply = await stream.query(locator, input.channel, Number(input.offset ?? 0), Number(input.wait_ms ?? 0));
        return { locator, reply };
      } finally {
        ctx.signal.removeEventListener("abort", abort);
        stream.close();
      }
    }
  };
}
const OBJECT_OUTPUT$2 = { type: "object", additionalProperties: true };
const ID = { type: "string", minLength: 1 };
async function call$1(ctx, method, params, timeoutMs = Math.max(1, (ctx.deadline ?? Date.now() + 6e4) - Date.now())) {
  try {
    return await ctx.clients.call("control-panel", method, params, { traceId: ctx.traceId, signal: ctx.signal, timeoutMs });
  } catch (error) {
    throw installRefusal$1(error instanceof Error ? error.message : String(error)) ?? error;
  }
}
function requestOf(input, enabled) {
  const id = typeof input.id === "string" ? input.id : "";
  if (!id)
    throw new UsageError("MISSING_ARGUMENT", "a package id is required");
  if (input.rollback === true && typeof input.version === "string") {
    throw new UsageError("INVALID_ARGUMENT", "--rollback goes to the previous version; it takes no --version");
  }
  return {
    id,
    enabled,
    ...typeof input.version === "string" ? { version: input.version } : {},
    ...typeof input.app_id === "string" ? { app_id: input.app_id } : {},
    ...input.rollback === true ? { rollback: true } : {},
    ...input.replace === true ? { replace: true } : {}
  };
}
function read(verb, summary2, method) {
  return {
    verb,
    summary: summary2,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    outputSchema: OBJECT_OUTPUT$2,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "read" },
    asyncMode: "sync",
    requiresSession: true,
    handler: (ctx) => call$1(ctx, method, {})
  };
}
function desired(verb, summary2, enabled) {
  const properties = {
    id: ID,
    ...enabled ? {
      version: { type: "string", minLength: 1 },
      app_id: { type: "string", minLength: 1 },
      rollback: { type: "boolean" },
      replace: { type: "boolean" }
    } : {},
    dry_run: { type: "boolean" }
  };
  return {
    verb,
    summary: summary2,
    positionals: [{ name: "id", description: "Package id, e.g. ext-core" }],
    options: [
      ...enabled ? [
        { name: "version", description: "A version in the Repo or the seed; the newest of the package's publisher without it. Lower than the enabled one only with --rollback", type: "string" },
        { name: "app-id", property: "app_id", description: "Whose package of that id (its AppId); needed when more than one publisher has one", type: "string" },
        { name: "rollback", description: "Go back to the version the enabled one replaced: the only way to a lower version", type: "boolean" },
        { name: "replace", description: "Let another publisher's package take the place of the enabled one of the same id", type: "boolean" }
      ] : [],
      { name: "dry-run", property: "dry_run", description: "Only show what would change", type: "boolean" }
    ],
    inputSchema: { type: "object", properties, required: ["id"], additionalProperties: false },
    outputSchema: OBJECT_OUTPUT$2,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "sync",
    requiresSession: true,
    handler: (ctx, input) => call$1(ctx, input.dry_run === true ? "ext_tools.plan" : "ext_tools.set_desired", requestOf(input, enabled))
  };
}
function download() {
  return {
    verb: "download",
    summary: "Ask the nodes to download an online item of a package again: after a failure, or to replace what is there",
    description: "Anyone signed in to the Zone may ask. Only an item a package installed on the node declares is downloaded. After downloads that failed several times in a row a node waits before it tries again (1, 2, 4 … minutes, at most 30): a request before then is answered with the last failure and the time it tries again. To ask and wait for the outcome, use `ensure`.",
    positionals: [
      { name: "id", description: "Package id, e.g. ext-core" },
      { name: "item", description: "Online item id, e.g. chromium (see `online` in ext-tools status)" }
    ],
    options: [{ name: "node", description: "Only this node; without it every node that has the item", type: "string" }],
    inputSchema: {
      type: "object",
      properties: { id: ID, item: ID, node: { type: "string", minLength: 1 } },
      required: ["id", "item"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$2,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "sync",
    requiresSession: true,
    handler: (ctx, input) => {
      for (const name of ["id", "item"]) {
        if (typeof input[name] !== "string" || !input[name])
          throw new UsageError("MISSING_ARGUMENT", `a package id and an online item id are required`);
      }
      return call$1(ctx, "ext_tools.download", { id: input.id, item: input.item, ...typeof input.node === "string" ? { node: input.node } : {} });
    }
  };
}
const ONLINE_POLL_MS = 2e3;
const ONLINE_UNANSWERED_MS = 3e5;
const ONLINE_PROGRESS_MS = 1e4;
const ONLINE_DIR = "online";
const ONLINE_STATES = ["missing", "downloading", "ready", "failed"];
function object(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : void 0;
}
function count(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}
function statusOf(value) {
  const state = typeof value.state === "string" && ONLINE_STATES.includes(value.state) ? value.state : void 0;
  if (!state)
    return void 0;
  const error = typeof value.error === "string" && value.error.trim() ? value.error.trim() : void 0;
  return {
    state,
    size_bytes: count(value.size_bytes),
    downloaded_bytes: count(value.downloaded_bytes),
    ...error ? { error } : {},
    updated_at_ms: count(value.updated_at_ms)
  };
}
function onlineRecordStatus(record) {
  const inPlace = statusOf(record);
  const next = object(record.next);
  const attempt = next ? statusOf(next) : void 0;
  if (!next || !attempt)
    return inPlace;
  const same = next.version === record.version && String(next.sha256 ?? "").toLowerCase() === String(record.sha256 ?? "").toLowerCase();
  if (attempt.state === "downloading" || !same)
    return attempt;
  if (!inPlace)
    return void 0;
  const { error: _kept, ...rest } = inPlace;
  return { ...rest, ...attempt.error ? { error: attempt.error } : {} };
}
async function readLocalOnlineRecord(root, item) {
  if (!root)
    return { kind: "unreadable", reason: "no tools directory is known on this machine" };
  const host2 = getHost();
  const path = host2.path.join(root, ONLINE_DIR, `${item}.json`);
  let text2;
  try {
    text2 = await host2.readTextFile(path);
  } catch (error) {
    if (isHostError(error, "NotFound")) {
      return await isDirectory(root) ? { kind: "none" } : { kind: "unreadable", reason: `no tools directory at ${root}` };
    }
    return { kind: "unreadable", reason: `${path}: ${error instanceof Error ? error.message : String(error)}` };
  }
  let record;
  try {
    record = object(JSON.parse(text2));
  } catch {
    record = void 0;
  }
  let status = record ? onlineRecordStatus(record) : void 0;
  if (!record || !status)
    return { kind: "unreadable", reason: `${path} is not an online item record` };
  if (status.state === "ready" && !await isDirectory(host2.path.join(root, ONLINE_DIR, item))) {
    status = { ...status, state: "missing", downloaded_bytes: 0 };
  }
  return { kind: "record", record, status, request_ms: count(record.request_ms) };
}
async function isDirectory(path) {
  try {
    return (await getHost().stat(path)).isDirectory;
  } catch {
    return false;
  }
}
const FURTHEST_FROM_READY = ["failed", "missing", "downloading", "ready"];
function reportedOnlineStatus(answer, pkg, item, nodes) {
  const packages = Array.isArray(object(answer)?.packages) ? object(answer).packages : [];
  const reports = object(packages.map(object).find((entry) => entry?.id === pkg)?.nodes) ?? {};
  const statuses = (nodes ?? Object.keys(reports)).map((node) => object(object(object(reports[node])?.online)?.[item])).map((entry) => entry ? statusOf(entry) : void 0).filter((status) => status !== void 0);
  if (!statuses.length)
    return void 0;
  const furthest = statuses.reduce((a, b) => {
    const rank = FURTHEST_FROM_READY.indexOf(a.state) - FURTHEST_FROM_READY.indexOf(b.state);
    return rank < 0 || rank === 0 && a.updated_at_ms >= b.updated_at_ms ? a : b;
  });
  return {
    ...furthest,
    size_bytes: statuses.reduce((sum, s) => sum + s.size_bytes, 0),
    downloaded_bytes: statuses.reduce((sum, s) => sum + (s.state === "ready" ? s.size_bytes : Math.min(s.downloaded_bytes, s.size_bytes || s.downloaded_bytes)), 0)
  };
}
function onlineItemStep(item, status, answered, asked, now) {
  if (status.state === "ready")
    return { step: "ready" };
  if (status.state === "downloading")
    return { step: "wait" };
  if (!asked)
    return { step: "ask" };
  if (answered(asked.request_ms)) {
    if (status.state === "missing")
      return { step: "failed", error: `${item} is still missing after its download request was answered` };
    return { step: "failed", error: status.error ? `downloading ${item} failed: ${status.error}` : `downloading ${item} failed` };
  }
  if (now - asked.at > ONLINE_UNANSWERED_MS) {
    return { step: "failed", error: `the node did not answer the download request of ${item} in ${ONLINE_UNANSWERED_MS / 1e3}s` };
  }
  return { step: "wait" };
}
function megabytes(bytes) {
  return `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`;
}
function onlineProgressLine(pkg, item, where, downloaded, size) {
  const head = `ext-tools: downloading ${item} (${pkg} online item) on ${where}`;
  if (size > 0)
    return `${head}, ${Math.floor(Math.min(downloaded, size) * 100 / size)}% of ${megabytes(size)}`;
  return downloaded > 0 ? `${head}, ${megabytes(downloaded)} so far` : head;
}
async function thisNodeName(env, dependencies) {
  try {
    const name = await (dependencies.nodeIdentityName ?? (async () => (await readCurrentDeviceIdentity(readEnvironment()))?.name))();
    if (name)
      return name;
  } catch {
  }
  try {
    const name = object(JSON.parse(env("BUCKYOS_THIS_DEVICE") ?? ""))?.name;
    if (typeof name === "string" && name.trim())
      return name.trim();
  } catch {
  }
  return void 0;
}
function abortableSleep(milliseconds, signal) {
  if (signal.aborted)
    return Promise.reject(new ToolError("CANCELED", "operation canceled", EXIT_TIMEOUT));
  return new Promise((resolve2, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve2();
    }, milliseconds);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ToolError("CANCELED", "operation canceled", EXIT_TIMEOUT));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
const EXIT_ONLINE_FAILED = 1;
async function ensureOnlineItem(ctx, input, dependencies) {
  const pkg = typeof input.package === "string" ? input.package : "";
  const item = typeof input.item === "string" ? input.item : "";
  if (!pkg || !item)
    throw new UsageError("MISSING_ARGUMENT", "a package id and an online item id are required");
  const host2 = getHost();
  const env = dependencies.env ?? ((name) => host2.policy.environment.includes(name) ? host2.env(name) : void 0);
  const now = dependencies.now ?? Date.now;
  const sleep = dependencies.sleep ?? abortableSleep;
  const given2 = typeof input.root === "string" && input.root ? input.root : env("BUCKYOS_EXTTOOL_DIR");
  const root = given2 ? host2.path.resolve(ctx.cwd, given2) : host2.policy.buckyosRoot ? host2.path.join(host2.policy.buckyosRoot, "tools") : void 0;
  const self = await thisNodeName(env, dependencies);
  const named = typeof input.node === "string" && input.node ? input.node : void 0;
  const node = named ?? self;
  const where = !node ? "the nodes that have it" : node === self ? "this node" : `node ${node}`;
  const elsewhere = named !== void 0 && named !== self && typeof input.root !== "string";
  const rpcTimeout = ctx.config.timeoutMs;
  const started = now();
  let asked;
  let askedNodes;
  let reportedBeforeAsk;
  let printedAt;
  let reportError;
  const report = async () => {
    try {
      const answer = await call$1(ctx, "ext_tools.status", {}, rpcTimeout);
      reportError = void 0;
      return reportedOnlineStatus(answer, pkg, item, node ? [node] : askedNodes);
    } catch (error) {
      reportError = error instanceof Error ? error.message : String(error);
      return void 0;
    }
  };
  while (true) {
    const local = elsewhere ? { kind: "unreadable", reason: `the tools directory here is not ${named}'s` } : await readLocalOnlineRecord(root, item);
    let reported;
    let looked = false;
    const nodeReport = async () => {
      if (!looked)
        [reported, looked] = [await report(), true];
      return reported;
    };
    let status;
    let answered;
    if (local.kind === "record") {
      status = local.status;
      answered = (requestMs) => local.request_ms >= requestMs;
    } else if (local.kind === "none") {
      status = { state: "missing", size_bytes: 0, downloaded_bytes: 0, updated_at_ms: 0 };
      answered = () => false;
    } else {
      const seen = await nodeReport();
      status = seen ?? { state: "missing", size_bytes: 0, downloaded_bytes: 0, updated_at_ms: 0 };
      answered = (requestMs) => seen !== void 0 && seen.state === "failed" && seen.updated_at_ms >= requestMs && seen.updated_at_ms !== reportedBeforeAsk;
    }
    const step = onlineItemStep(item, status, answered, asked, now());
    if (step.step === "ready") {
      if (printedAt !== void 0)
        await ctx.io.stderr(`ext-tools: ${item} (${pkg} online item) is ready on ${where}
`);
      return {
        id: pkg,
        item,
        node: node ?? null,
        root: root ?? null,
        state: "ready",
        requested: asked !== void 0,
        request_ms: asked?.request_ms ?? null,
        ...askedNodes ? { nodes: askedNodes } : {},
        waited_ms: now() - started,
        source: local.kind === "unreadable" ? "node report" : "record",
        status,
        record: local.kind === "record" ? local.record : null
      };
    }
    if (step.step === "failed") {
      throw new ToolError("EXT_TOOLS_ONLINE_FAILED", step.error, EXIT_ONLINE_FAILED, false, {
        id: pkg,
        item,
        node: node ?? null,
        ...asked ? { request_ms: asked.request_ms } : {},
        status,
        ...local.kind === "record" ? { record: local.record } : local.kind === "unreadable" ? { local: local.reason } : {},
        ...reportError ? { report_error: reportError } : {}
      });
    }
    if (step.step === "ask") {
      const answer = object(await call$1(ctx, "ext_tools.download", { id: pkg, item, ...node ? { node } : {} }, rpcTimeout)) ?? {};
      asked = { request_ms: count(answer.request_ms) || now(), at: now() };
      if (local.kind === "unreadable")
        reportedBeforeAsk = status.updated_at_ms;
      askedNodes = Array.isArray(answer.nodes) ? answer.nodes.map(String) : void 0;
      continue;
    }
    if (printedAt === void 0 || now() - printedAt >= ONLINE_PROGRESS_MS) {
      let { downloaded_bytes: downloaded, size_bytes: size } = status;
      if (local.kind !== "unreadable" && (size === 0 || status.state === "downloading" && downloaded === 0)) {
        const seen = await nodeReport();
        if (seen && size === 0)
          size = seen.size_bytes;
        if (seen?.state === "downloading" && downloaded === 0)
          downloaded = seen.downloaded_bytes;
      }
      await ctx.io.stderr(`${onlineProgressLine(pkg, item, where, downloaded, size)}
`);
      printedAt = now();
    }
    await sleep(ONLINE_POLL_MS, ctx.signal);
  }
}
function ensure(dependencies) {
  return {
    verb: "ensure",
    summary: "Have an online item of a package on a node: ask for the download when it is not there and wait for it",
    description: `What a command that needs an online item (such as the browser of ext-core) runs when it does not find it. The item's record in the tools directory (--root, else $BUCKYOS_EXTTOOL_DIR, else $BUCKYOS_ROOT/tools) says where it stands: ready ends at once; a download under way is waited for; missing or failed asks the node once (as \`download\` does) and waits for the answer to that request. Every 2 s it looks again; about every 10 s it prints how far the download got on stderr. When the record cannot be read here, or tells no progress, the nodes' report (ext_tools.status) does. It fails (exit ${EXIT_ONLINE_FAILED}) with the node's reason when the download that answers the request failed (after failures in a row the node says when it tries again), or when no node answered the request in ${ONLINE_UNANSWERED_MS / 1e3}s. stdout stays empty unless --json; an error is one line on stderr. Anyone signed in to the Zone may ask; --timeout bounds each call to control-panel, not the wait.`,
    positionals: [
      { name: "package", description: "Package id, e.g. ext-core" },
      { name: "item", description: "Online item id, e.g. chromium (see `online` in ext-tools status)" }
    ],
    options: [
      {
        name: "node",
        description: "The node to have it on; without it this node (its node identity, or $BUCKYOS_THIS_DEVICE), else every node that has the item",
        type: "string"
      },
      { name: "root", description: "Tools directory whose record is read (default: $BUCKYOS_EXTTOOL_DIR, else $BUCKYOS_ROOT/tools)", type: "string" },
      { name: "json", description: "Print the outcome (and the item's record) as JSON on stdout", type: "boolean" }
    ],
    inputSchema: {
      type: "object",
      properties: { package: ID, item: ID, node: { type: "string", minLength: 1 }, root: { type: "string", minLength: 1 }, json: { type: "boolean" } },
      required: ["package", "item"],
      additionalProperties: false
    },
    outputSchema: OBJECT_OUTPUT$2,
    resultSchemaVersion: 1,
    access: { mode: "fixed", level: "write" },
    asyncMode: "sync",
    requiresSession: true,
    examples: [
      "buckyos ext-tools ensure ext-core chromium",
      "buckyos ext-tools ensure ext-core chromium --node ood1 --json"
    ],
    printsResult: (input) => input.json === true,
    handler: (ctx, input) => ensureOnlineItem(ctx, input, dependencies)
  };
}
function createExtToolsModule(dependencies = {}) {
  return {
    name: "ext-tools",
    summary: "Manage the extension tool packages every Agent of the Zone shares",
    commands: [
      read("list", "The packages that can be enabled, by publisher (AppId): the Repo's versions and the one this BuckyOS came with (seed), and what each provides", "ext_tools.catalog"),
      read("status", "Package by node: what is asked for, where each node got to, the online items it downloaded or still waits for, and the upgrade there is (from the Repo or the seed)", "ext_tools.status"),
      read("skills", "Command by command, the skills of your Agents that rely on it (each Agent's own skill list)", "ext_tools.skills"),
      desired("enable", "Enable or upgrade a package, with the packages it requires (installed first); --rollback goes back one version", true),
      desired("disable", "Disable a package; refused while an enabled package requires it", false),
      download(),
      ensure(dependencies),
      {
        verb: "import",
        summary: "Put an already built .pikg (an official release asset, or an integrator's package) into the Repo unchanged; enabling it is `enable`",
        description: "Administrators only. The same version of the same package (AppId) with other content is refused; the same version with the same content is already there. A package whose id another publisher's package has needs --confirm-conflict. --dry-run shows the security and risk level, what is in the Repo, the conflicts and what enabling it would do, without importing.",
        positionals: [{ name: "pikg", description: "Local .pikg file" }],
        options: [
          { name: "dry-run", property: "dry_run", description: "Only show what importing (and enabling) it would do", type: "boolean" },
          { name: "confirm-conflict", property: "confirm_conflict", description: "Import although another publisher's package has the same id", type: "boolean" }
        ],
        inputSchema: {
          type: "object",
          properties: { pikg: { type: "string", minLength: 1 }, dry_run: { type: "boolean" }, confirm_conflict: { type: "boolean" } },
          required: ["pikg"],
          additionalProperties: false
        },
        outputSchema: OBJECT_OUTPUT$2,
        resultSchemaVersion: 1,
        access: { mode: "fixed", level: "write" },
        asyncMode: "sync",
        requiresSession: true,
        handler: async (ctx, input) => {
          const staging = await stageLocalPikg(ctx, String(input.pikg));
          return await call$1(ctx, "ext_tools.import", {
            staging_handle: staging.handle,
            source: { kind: "cli" },
            ...input.dry_run === true ? { dry_run: true } : {},
            ...input.confirm_conflict === true ? { confirm_conflict: true } : {}
          });
        }
      }
    ]
  };
}
const OBJECT_OUTPUT$1 = { type: "object", additionalProperties: true };
const SERVICE$1 = "aiworkspace";
const NOT_DATA = /* @__PURE__ */ new Set([
  "buckyos.cell",
  "buckyos.container",
  "buckyos.block-def",
  "buckyos.viewport",
  "buckyos.show-path"
]);
const BUILTIN_SIZE = {
  todo: { w: 420, h: 520 },
  calendar: { w: 860, h: 620 },
  map: { w: 720, h: 520 }
};
function givenOnly(title) {
  return (ctx) => {
    const missing = Object.entries(ctx.decls).filter(
      ([name, d]) => d.required && ctx.given[name] === void 0
    ).map(([name]) => name);
    if (missing.length > 0) {
      throw new BindFailure(
        `${title} decides its data in its own script, which runs in a person's browser only: give ${missing.join(", ")} with --bind`,
        "NEEDS_UI",
        ctx.node,
        missing[0]
      );
    }
    return Promise.resolve({ bindings: ctx.given, create: [] });
  };
}
async function call(ctx, method, params) {
  const result = expectObject$4(await callService(ctx, SERVICE$1, method, params), method);
  if (result.ok === false) {
    const error = expectObject$4(result.error, `${method}.error`);
    const code = typeof error.code === "string" ? error.code : "AIWS_ERROR";
    throw new ToolError(code, `${code}: ${String(error.detail ?? code)}`, void 0, false, {
      ...error.sub_code ? { sub_code: error.sub_code } : {},
      ...error.data !== void 0 ? { data: error.data } : {}
    });
  }
  return result;
}
function parseBind(text2) {
  const out = {};
  for (const part of (text2 ?? "").split(";").map((s) => s.trim()).filter(Boolean)) {
    const at = part.indexOf("=");
    if (at <= 0)
      throw new UsageError("AIWS_USAGE", `--bind ${part}: name=id[,id]`);
    const ids2 = part.slice(at + 1).split(",").map((s) => s.trim()).filter(Boolean);
    out[part.slice(0, at).trim()] = ids2.length === 1 ? ids2[0] : ids2;
  }
  return out;
}
function freeName(taken, base) {
  let name = base;
  for (let n = 2; taken.has(name); n++)
    name = `${base} (${n})`;
  taken.add(name);
  return name;
}
const placeCommand = {
  verb: "place",
  summary: "Place a control on a canvas the way a person inserts it: its on_bind settles its data (none → created, one → bound); give a binding where it would ask",
  description: "CONTROL is `todo`, `calendar`, `map` or a definition of the workspace (its entity id, or its identity <author_did>#<name>). Bindings you give (--bind \"photos=d1;votes=t1,t2\", a list for a `many` binding) are taken; the rest follow the control's on_bind with no dialogs: a choice a person would make fails with NEEDS_UI naming the binding to give. Data it creates (a standard table, a composite's declared table or folder) goes into the canvas's content folder, owned by the control. A composite's on_init_control actions (e.g. preparing a ballot) are listed in `then`: run them yourself (the Desktop runs them for a person). An HTML control whose own script decides its data (on_bind \"script\", see its AGENT.md) is not run here: give its bindings with --bind; a required one missing fails with NEEDS_UI.",
  positionals: [{
    name: "control",
    description: "todo | calendar | map | a definition id | <author_did>#<name>",
    required: true
  }],
  options: [
    {
      name: "workspace",
      property: "workspace_id",
      description: "Workspace id (ws_…)",
      type: "string",
      required: true
    },
    {
      name: "surface",
      property: "surface",
      description: "Canvas (Surface) id",
      type: "string",
      required: true
    },
    {
      name: "bind",
      property: "bind",
      description: 'Bindings you give: "name=id[,id];name=id"',
      type: "string"
    },
    { name: "viewport", property: "viewport", description: "Pin to the canvas viewport with JSON {anchor, w, h, dx?, dy?, role?, device?, fill?, phone?} (protocol 1.3)", type: "string" },
    { name: "title", property: "title", description: "Title of the control", type: "string" },
    {
      name: "at",
      property: "at",
      description: "Position x,y on a free canvas (default: right of what is on it)",
      type: "string"
    },
    {
      name: "config",
      property: "config",
      description: "Instance properties, a JSON object",
      type: "string"
    }
  ],
  inputSchema: {
    type: "object",
    properties: {
      control: { type: "string", minLength: 1 },
      workspace_id: { type: "string", minLength: 1 },
      surface: { type: "string", minLength: 1 },
      bind: { type: "string" },
      title: { type: "string" },
      at: { type: "string" },
      viewport: { type: "string" },
      config: { type: "string" }
    },
    required: ["control", "workspace_id", "surface"],
    additionalProperties: false
  },
  outputSchema: OBJECT_OUTPUT$1,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "write" },
  asyncMode: "sync",
  requiresSession: true,
  examples: [
    "buckyos aiws place todo --workspace ws_… --surface sf_…",
    'buckyos aiws place calendar --workspace ws_… --surface sf_… --bind "events=t_cal"',
    "buckyos aiws place map --workspace ws_… --surface sf_…",
    'buckyos aiws place did:bns:buckyos#photo-vote --workspace ws_… --surface sf_… --bind "photos=d_trip"'
  ],
  handler: async (ctx, input) => {
    const ws = requiredInputString(input, "workspace_id");
    const surfaceId = requiredInputString(input, "surface");
    const control = requiredInputString(input, "control");
    const info = await call(ctx, "ws.get_info", { workspace_id: ws });
    const viewport = inputString(input, "viewport");
    const [major, minor] = String(info.protocol_version).split(".").map(Number);
    if (viewport && !(major === 1 && minor >= 3)) {
      throw new UsageError("UNSUPPORTED_VERSION", "--viewport requires protocol 1.3");
    }
    const entities = (await call(ctx, "doc.outline", { workspace_id: ws })).entities;
    const byId = new Map(entities.map((e) => [e.entity_id, e]));
    const surface = byId.get(surfaceId);
    if (!surface || surface.kind !== "surface" || surface.path_only) {
      throw new UsageError("AIWS_USAGE", `${surfaceId} is not a canvas of this workspace`);
    }
    const folderId = String(surface.content_folder_id ?? "");
    const config = inputString(input, "config") ? JSON.parse(inputString(input, "config")) : void 0;
    const right = entities.filter((e) => e.parent_id === surfaceId && !e.deleted).reduce(
      (max, e) => {
        const p = e.placement;
        return (!p?.viewport || p.viewport.device === "phone") && typeof p?.x === "number" ? Math.max(max, p.x + (typeof p.w === "number" ? p.w : 320)) : max;
      },
      0
    );
    const at = inputString(input, "at") ? inputString(input, "at").split(",").map(Number) : [right > 0 ? right + 40 : 40, 40];
    let decls;
    let node = {};
    let op;
    let title = inputString(input, "title") ?? void 0;
    const id = `c${Math.random().toString(36).slice(2, 14)}`;
    if (Object.hasOwn(BUILTIN_SIZE, control)) {
      const contract = expectObject$4(
        (await call(ctx, "control.describe", { kind: control })).control,
        "control"
      ).contract;
      decls = contract.bindings ?? {};
      title ??= String(contract.title ?? control);
      const size = BUILTIN_SIZE[control];
      op = {
        op: "entity.create",
        entity_id: id,
        type_id: "buckyos.container",
        parent_id: surfaceId,
        placement: { x: at[0] || 40, y: at[1] || 40, ...size },
        payload: { kind: control, layout: { mode: "data" }, title }
      };
    } else {
      const def = entities.find(
        (e) => e.type_id === "buckyos.block-def" && !e.deleted && (e.entity_id === control || e.ident === control)
      );
      if (!def) {
        throw new UsageError(
          "AIWS_USAGE",
          `no control ${control} in this workspace (build or import it first)`
        );
      }
      const payload = (await call(ctx, "doc.read", { workspace_id: ws, entity_id: def.entity_id })).content.payload;
      decls = payload.bindings ?? {};
      title ??= String(payload.title ?? def.entity_id);
      node = payload.on_bind === "script" ? { onBind: givenOnly(title) } : payload.kind === "composite" ? { onBind: payload.on_bind, onInit: payload.on_init_control } : {};
      const size = payload.default_size ?? { w: 320, h: 240 };
      op = payload.kind === "composite" ? {
        op: "entity.create",
        entity_id: id,
        type_id: "buckyos.container",
        parent_id: surfaceId,
        placement: { x: at[0] || 40, y: at[1] || 40, w: "auto", h: "auto" },
        payload: {
          kind: "composite",
          def_ref: { entity_id: def.entity_id },
          ...config ? { config } : {}
        }
      } : {
        op: "entity.create",
        entity_id: id,
        type_id: "buckyos.cell",
        parent_id: surfaceId,
        placement: { x: at[0] || 40, y: at[1] || 40, ...size },
        payload: {
          view: { type: String(payload.kind) },
          def_ref: { entity_id: def.entity_id },
          ...config ? { config } : {}
        }
      };
    }
    const data = entities.filter((e) => !e.deleted && !NOT_DATA.has(e.type_id)).map((e) => ({
      entity_id: e.entity_id,
      type_id: e.type_id,
      schema_id: e.schema_id ?? null,
      title: e.title ?? e.name ?? null
    }));
    const outcome = await resolveBindings(
      {
        id,
        title,
        decls,
        given: parseBind(inputString(input, "bind") ?? void 0),
        children: [],
        ...node
      },
      {
        reason: "insert",
        no_ui: true,
        dialogs: noUiDialogs(),
        find: (q) => data.filter(
          (d) => (!q.accepts?.length || q.accepts.includes(d.type_id)) && (!q.schema_id || d.schema_id === q.schema_id) && (!q.ids || q.ids.includes(d.entity_id))
        )
      }
    );
    if (!outcome.ok) {
      throw new ToolError(
        outcome.error.code,
        `${outcome.error.code}: ${outcome.error.message}`,
        void 0,
        false,
        { ...outcome.error.binding ? { binding: outcome.error.binding } : {} }
      );
    }
    const children = entities.filter((e) => e.parent_id === folderId && !e.deleted);
    const taken = new Set(children.map((e) => String(e.name ?? "")).filter(Boolean));
    let last = children.map((e) => e.order_key ?? "").filter(Boolean).sort().at(-1) ?? null;
    const made = createOps(outcome.results, {
      folderId,
      newId: () => `d${Math.random().toString(36).slice(2, 14)}`,
      orderKey: () => {
        last = orderKeyBetween(last, null);
        return last;
      },
      freeName: (name) => freeName(taken, name),
      locale: /^zh/i.test(Intl.DateTimeFormat().resolvedOptions().locale) ? "zh" : "en"
    });
    const bindings = bindingsPayload(outcome.results.get(id).bindings, decls, made.ids);
    const lastOnCanvas = entities.filter((e) => e.parent_id === surfaceId && !e.deleted).map((e) => e.order_key ?? "").filter(Boolean).sort().at(-1) ?? null;
    if (viewport) {
      op.placement = { ...op.placement, viewport: expectObject$4(JSON.parse(viewport), "viewport") };
    }
    op.order_key = orderKeyBetween(lastOnCanvas, null);
    if (Object.keys(bindings).length > 0) {
      op.payload.bindings = bindings;
    }
    const commit2 = await call(ctx, "doc.commit", {
      protocol_version: AIWS_PROTOCOL_VERSION,
      workspace_id: ws,
      epoch: info.epoch,
      idempotency_key: `place-${id}`,
      origin: "agent",
      message: `place ${title}`,
      operations: [...made.ops, op]
    });
    if (commit2.status !== "accepted") {
      throw new ToolError(
        "AIWS_COMMIT_REFUSED",
        `the placement was not accepted: ${JSON.stringify(commit2).slice(0, 500)}`
      );
    }
    return {
      entity_id: id,
      bindings,
      created: Object.values(made.ids),
      then: outcome.then.map((t) => t.action),
      commit_seq: commit2.seq ?? null
    };
  }
};
const SERVICE = "aiworkspace";
const OBJECT_OUTPUT = { type: "object", additionalProperties: true };
const WORKSPACE_OPTION = { name: "workspace", property: "workspace_id", description: "Workspace id (ws_…)", type: "string", required: true };
const RUN_OPTION = { name: "run", property: "run_id", description: "Run id (run_…)", type: "string", required: true };
const ATTEMPT_OPTION = { name: "attempt", property: "attempt", description: "The attempt number `run-claim` answered", type: "integer", required: true };
function workspaceInput(extra, required = []) {
  return { type: "object", properties: { workspace_id: { type: "string", minLength: 1 }, ...extra }, required: ["workspace_id", ...required], additionalProperties: false };
}
async function aiws(ctx, method, params) {
  const result = expectObject$4(await callService(ctx, SERVICE, method, params), method);
  if (result.ok === false) {
    const error = expectObject$4(result.error, `${method}.error`);
    const code = typeof error.code === "string" ? error.code : "AIWS_ERROR";
    const detail = typeof error.detail === "string" ? error.detail : code;
    const details = {};
    if (typeof error.sub_code === "string")
      details.sub_code = error.sub_code;
    if (error.data !== void 0)
      details.data = error.data;
    throw new ToolError(code, `${code}${typeof error.sub_code === "string" ? `/${error.sub_code}` : ""}: ${detail}`, void 0, false, details);
  }
  return result;
}
async function jsonInput(input, textKey, fileKey, label) {
  const text2 = inputString(input, textKey);
  const file = inputString(input, fileKey);
  if (text2 && file)
    throw new UsageError("AIWS_USAGE", `${textKey} and ${fileKey} are exclusive`);
  if (file)
    return JSON.parse(await getHost().readTextFile(file));
  if (text2)
    return JSON.parse(text2);
  throw new UsageError("AIWS_USAGE", `${label}: pass --${textKey.replace(/_/g, "-")} or --${fileKey.replace(/_/g, "-")}`);
}
const PATH_HELP = "Path (/data/销售, ~<entity_id>/…) or entity id";
const TYPE_OPTIONS = [
  { name: "type", property: "type", description: "Only these types, comma-separated: table, richtext, record, annotation, block, container (container:<kind>), asset, dir, wish, def, …", type: "string" },
  { name: "not-type", property: "not_type", description: "Leave these types out, comma-separated", type: "string" }
];
const CURSOR_OPTION = { name: "cursor", property: "cursor", description: "Continue from the next_cursor of a previous page", type: "string" };
const TEMPLATE_CATEGORIES = ["workspace", "canvas", "paper"];
const READ_ACCESS = { mode: "fixed", level: "read" };
const WRITE_ACCESS = { mode: "fixed", level: "write" };
function given(input, names2) {
  const out = {};
  for (const [key, param] of Object.entries(names2)) {
    const v = input[key];
    if (typeof v === "string" ? v.trim() !== "" : v !== void 0 && v !== false)
      out[param] = typeof v === "string" ? v.trim() : v;
  }
  return out;
}
function jsonArg(text2, label) {
  try {
    return JSON.parse(text2);
  } catch (error) {
    throw new UsageError("AIWS_USAGE", `${label}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
const viewOptions = [
  { name: "view", property: "view", description: "A table Block id. For sql, refer to the filtered rows as v", type: "string" },
  { name: "param", property: "param", description: 'Override Surface parameters for this read, e.g. day=2 or {"day":2,"group":"A"}. null means all', type: "string" }
];
function viewParams(raw) {
  const checked = (params) => {
    for (const value of Object.values(params)) {
      if (value !== null && typeof value !== "string" && !Number.isFinite(value))
        throw new UsageError("AIWS_USAGE", "--param values must be strings, finite numbers or null");
    }
    return params;
  };
  if (raw.trim().startsWith("{")) {
    const params = jsonArg(raw, "--param");
    if (!params || typeof params !== "object" || Array.isArray(params))
      throw new UsageError("AIWS_USAGE", "--param expects an object or id=value");
    return checked(params);
  }
  const out = {};
  for (const pair of raw.split(",")) {
    const cut = pair.indexOf("=");
    const id = pair.slice(0, cut).trim();
    if (cut < 1 || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) || Object.hasOwn(out, id))
      throw new UsageError("AIWS_USAGE", "--param expects unique id=value pairs");
    const value = pair.slice(cut + 1);
    out[id] = value === "" ? null : value === "null" || value.startsWith('"') || /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value) ? jsonArg(value, "--param") : value;
  }
  return checked(out);
}
const readCommand = {
  verb: "read",
  summary: "Read one entity of a workspace: envelope and native content",
  positionals: [{ name: "entity_id", description: PATH_HELP, required: true }],
  options: [WORKSPACE_OPTION, ...viewOptions, { name: "selector", property: "selector", description: 'Selector JSON, e.g. {"kind":"table_record","record_id":"r1"}', type: "string" }],
  inputSchema: workspaceInput({ entity_id: { type: "string", minLength: 1 }, selector: { type: "string" }, view: { type: "string" }, param: { type: "string" } }, ["entity_id"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: READ_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws read orders --workspace ws_abc", `buckyos aiws read /data/订单 --workspace ws_abc --selector '{"kind":"table_record","record_id":"r1"}'`],
  handler: (ctx, input) => {
    const raw = inputString(input, "selector");
    const view = inputString(input, "view");
    const param = inputString(input, "param");
    if (raw && view)
      throw new UsageError("AIWS_USAGE", "choose one of --selector and --view");
    const selector = view ? { kind: "table_view", cell_id: view } : raw ? jsonArg(raw, "--selector") : void 0;
    if (param) {
      if (!selector || !["table_view", "table_query"].includes(String(selector.kind)))
        throw new UsageError("AIWS_USAGE", "--param requires a table view or query");
      selector.params = { ...selector.params, ...viewParams(param) };
    }
    return aiws(ctx, "doc.read", { workspace_id: requiredInputString(input, "workspace_id"), ...aiwsTarget(requiredInputString(input, "entity_id")), ...selector ? { selector } : {} });
  }
};
const lsCommand = {
  verb: "ls",
  summary: "The direct children of a path (default /), in tree order: name, path, type, title, children, body state",
  positionals: [{ name: "path", description: `${PATH_HELP} (default /)`, required: false }],
  options: [WORKSPACE_OPTION, ...TYPE_OPTIONS, { name: "schema", property: "schema", description: "Only entities of this schema id, e.g. buckyos.todo@1", type: "string" }, { name: "limit", property: "limit", description: "Items per page (≤ 1000, default 100)", type: "integer" }, CURSOR_OPTION],
  inputSchema: workspaceInput({ path: { type: "string" }, type: { type: "string" }, not_type: { type: "string" }, schema: { type: "string" }, limit: { type: "integer", minimum: 1 }, cursor: { type: "string" } }),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: READ_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws ls --workspace ws_abc", "buckyos aiws ls /data --workspace ws_abc --type table"],
  handler: (ctx, input) => aiws(ctx, "doc.list", { workspace_id: requiredInputString(input, "workspace_id"), ...given(input, { path: "at", type: "type", not_type: "not_type", schema: "schema", limit: "limit", cursor: "cursor" }) })
};
const findCommand = {
  verb: "find",
  summary: "Entities whose name or title holds a literal (case-insensitive), by type and schema, walking down from a path",
  description: "A pre-order walk of at most 20 000 entities per call: when `complete` is false, continue with --cursor. Without text it finds by --type / --schema only.",
  positionals: [{ name: "text", description: "Literal looked for in names and titles", required: false }],
  options: [WORKSPACE_OPTION, { name: "at", property: "at", description: `Where to start: ${PATH_HELP} (default /)`, type: "string" }, { name: "depth", property: "depth", description: "Levels below --at (≤ 16)", type: "integer" }, ...TYPE_OPTIONS, { name: "schema", property: "schema", description: "Only entities of this schema id", type: "string" }, { name: "limit", property: "limit", description: "Items per page (≤ 200, default 50)", type: "integer" }, CURSOR_OPTION],
  inputSchema: workspaceInput({ text: { type: "string" }, at: { type: "string" }, depth: { type: "integer", minimum: 1 }, type: { type: "string" }, not_type: { type: "string" }, schema: { type: "string" }, limit: { type: "integer", minimum: 1 }, cursor: { type: "string" } }),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: READ_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws find 销售 --workspace ws_abc", "buckyos aiws find --workspace ws_abc --type table --at /data"],
  handler: (ctx, input) => aiws(ctx, "doc.find", { workspace_id: requiredInputString(input, "workspace_id"), ...given(input, { text: "name", at: "at", depth: "depth", type: "type", not_type: "not_type", schema: "schema", limit: "limit", cursor: "cursor" }) })
};
const grepCommand = {
  verb: "grep",
  summary: "A literal (1–256 characters) in names, titles and bodies (the plain-text rendering of each entity): hits with a snippet and the selector of the part",
  description: "Literal match, case-insensitive unless --case; no regex. An empty result means “none” only when coverage.complete is true; otherwise continue with --cursor. Annotations, viewports, paths, tasks, responses and results are searched only when named in --type.",
  positionals: [{ name: "text", description: "Literal to look for", required: true }],
  options: [WORKSPACE_OPTION, { name: "at", property: "at", description: `Where to search: ${PATH_HELP} (default /)`, type: "string" }, { name: "depth", property: "depth", description: "Levels below --at", type: "integer" }, { name: "case", property: "case", description: "Compare case-sensitively", type: "boolean" }, ...TYPE_OPTIONS, { name: "limit", property: "limit", description: "Hits per page (≤ 100, default 20)", type: "integer" }, CURSOR_OPTION],
  inputSchema: workspaceInput({ text: { type: "string", minLength: 1 }, at: { type: "string" }, depth: { type: "integer", minimum: 1 }, case: { type: "boolean" }, type: { type: "string" }, not_type: { type: "string" }, limit: { type: "integer", minimum: 1 }, cursor: { type: "string" } }, ["text"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: READ_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws grep 华东 --workspace ws_abc", 'buckyos aiws grep "Q4 plan" --workspace ws_abc --at /docs --type richtext'],
  handler: (ctx, input) => aiws(ctx, "doc.query", { workspace_id: requiredInputString(input, "workspace_id"), text: requiredInputString(input, "text"), ...given(input, { at: "at", depth: "depth", case: "case", type: "type", not_type: "not_type", limit: "limit", cursor: "cursor" }) })
};
const SUBJECT_HELP = "A principal (user id, DID), @<group>, @all, @guest or @creator";
const caps = (text2) => text2 ? ids(text2) : [];
const aclCommand = {
  verb: "acl",
  summary: "Read permissions: `ls` (every entry, or your own), `show <path>` (who holds what on it and from where), `who [subject]` (a subject's entries; a principal's groups), `explain <path> [--principal]` (why each capability is allowed or refused), `groups`, `entries` (share links), `audit` (the operation record)",
  description: "Entries are decided by the nearest layer (the entity, its ancestors, then /) that mentions a capability, then by the most specific tier (a single caller, then groups and @creator, then @guest and @all); a deny wins within a tier. Anyone may ask about themselves (who, explain); the rest needs manage.",
  positionals: [
    { name: "action", description: "ls | show | who | explain | groups | entries | audit", required: true },
    { name: "target", description: `show / explain: ${PATH_HELP} (default /); who: ${SUBJECT_HELP}`, required: false }
  ],
  options: [
    WORKSPACE_OPTION,
    { name: "principal", property: "principal", description: "explain: whose permissions (default: yours; another's needs manage)", type: "string" },
    { name: "expand", property: "expand", description: "show: list the members of each group", type: "boolean" },
    { name: "after", property: "after", description: "audit: records after this sequence number", type: "integer" },
    { name: "limit", property: "limit", description: "audit: at most this many records (≤ 1000)", type: "integer" }
  ],
  inputSchema: workspaceInput({
    action: { type: "string", enum: ["ls", "show", "who", "explain", "groups", "entries", "audit"] },
    target: { type: "string" },
    principal: { type: "string" },
    expand: { type: "boolean" },
    after: { type: "integer" },
    limit: { type: "integer", minimum: 1 }
  }, ["action"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: READ_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: [
    "buckyos aiws acl show /data/成绩 --workspace ws_abc",
    "buckyos aiws acl explain /data/成绩 --principal bob --workspace ws_abc",
    "buckyos aiws acl who @teachers --workspace ws_abc",
    "buckyos aiws acl groups --workspace ws_abc"
  ],
  handler: (ctx, input) => {
    const workspace_id = requiredInputString(input, "workspace_id");
    const target = inputString(input, "target");
    switch (requiredInputString(input, "action")) {
      case "ls":
        return aiws(ctx, "acl.query", { workspace_id, by: "all" });
      case "show":
        return aiws(ctx, "acl.query", { workspace_id, by: "entity", resource: target ?? "/", ...given(input, { expand: "expand" }) });
      case "who":
        return aiws(ctx, "acl.query", { workspace_id, by: "subject", ...target ? { subject: target } : {} });
      case "explain":
        return aiws(ctx, "acl.query", { workspace_id, by: "explain", resource: target ?? "/", ...given(input, { principal: "principal" }) });
      case "groups":
        return aiws(ctx, "acl.groups", { workspace_id });
      case "entries":
        return aiws(ctx, "ws.list_entries", { workspace_id });
      case "audit":
        return aiws(ctx, "acl.audit", { workspace_id, ...given(input, { after: "after", limit: "limit" }) });
      default:
        throw new UsageError("AIWS_USAGE", "acl: ls, show, who, explain, groups, entries or audit");
    }
  }
};
const aclEditCommand = {
  verb: "acl-edit",
  summary: "Change permissions: `set <subject> <path> --allow … --deny …` (replaces that entry; both empty removes it), `rm <subject> <path>`, `group-add <id> [--title]`, `group-rm <id>`, `member-add <group> <members>`, `member-rm <group> <members>`, `anonymous on|off`, `bind <wish> <group|none> [--mode]`, `entry-add <group> --methods …`, `entry-close <entry_id> [--remove-members]`, `publish <path> [--name]`, `unpublish <path>`",
  description: "Needs manage (giving or taking manage, or changing the members of a group holding it, is the owner's). Members: a principal (a user id of this Zone, or the DID of a person of another Zone: named in a group with capabilities and neither manage nor run, they open the Workspace link and sign in with that DID, no invitation needed), group:<system group>, contact:<your did>#<tag>, * (every unrestricted account of the Zone); a group is never a member of a group. @all and @guest never get manage or run; @guest exists only while anonymous access is on. A share entry leads into a group holding neither manage nor run. A canvas's data lives in its content folder, outside the canvas: set / rm on a canvas write the same entry on its content folder too, and on a canvas folder (or /surfaces) on the content folder of every canvas under it, all in one acl.set (as the Desktop's rule editor pairs a canvas with its content folder); `linked` in the answer lists them. Canvases made later are not covered: run the same set again (it is idempotent). One acl.set takes at most 500 entries: past 499 canvases, set the sub-folders one by one.",
  positionals: [
    { name: "action", description: "set | rm | group-add | group-rm | member-add | member-rm | anonymous | bind | entry-add | entry-close | publish | unpublish", required: true },
    { name: "target", description: `set / rm: ${SUBJECT_HELP}; group-*, member-*, entry-add: group id; anonymous: on | off; bind, publish, unpublish: ${PATH_HELP}; entry-close: entry id`, required: false },
    { name: "arg", description: `set / rm: ${PATH_HELP} (default /); member-*: members, comma-separated; bind: group id or none`, required: false }
  ],
  options: [
    WORKSPACE_OPTION,
    { name: "allow", property: "allow", description: "set: capabilities, comma-separated (read, append, update, delete, structure, comment, export, manage, run)", type: "string" },
    { name: "deny", property: "deny", description: "set: capabilities refused, comma-separated", type: "string" },
    { name: "title", property: "title", description: "group-add: the group's title", type: "string" },
    { name: "description", property: "description", description: "group-add: what the group is for", type: "string" },
    { name: "mode", property: "mode", description: "bind: union (default) or intersection with the triggerer's permissions", type: "string", enum: ["union", "intersection"] },
    { name: "methods", property: "methods", description: "entry-add: guest (an anonymous visitor link; an invitation to sign in is made by the owner in the share panel)", type: "string" },
    { name: "expires-at", property: "expires_at", description: "entry-add: unix seconds", type: "integer" },
    { name: "max-joins", property: "max_joins", description: "entry-add: how many may join at most", type: "integer" },
    { name: "remove-members", property: "remove_members", description: "entry-close: those who joined through it leave the group too", type: "boolean" },
    { name: "name", property: "name", description: "publish: the last segment of the link", type: "string" }
  ],
  inputSchema: workspaceInput({
    action: { type: "string", enum: ["set", "rm", "group-add", "group-rm", "member-add", "member-rm", "anonymous", "bind", "entry-add", "entry-close", "publish", "unpublish"] },
    target: { type: "string" },
    arg: { type: "string" },
    allow: { type: "string" },
    deny: { type: "string" },
    title: { type: "string" },
    description: { type: "string" },
    mode: { type: "string", enum: ["union", "intersection"] },
    methods: { type: "string" },
    expires_at: { type: "integer" },
    max_joins: { type: "integer", minimum: 1 },
    remove_members: { type: "boolean" },
    name: { type: "string" }
  }, ["action"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: [
    "buckyos aiws acl-edit group-add teachers --title 老师 --workspace ws_abc",
    "buckyos aiws acl-edit member-add teachers group:staff,bob --workspace ws_abc",
    "buckyos aiws acl-edit set @teachers /data/成绩 --allow read,update --workspace ws_abc",
    "buckyos aiws acl-edit set @all /data/工资 --deny read --workspace ws_abc",
    "buckyos aiws acl-edit set @topic-a-friends /surfaces/topic-a --allow read,comment,update --workspace ws_abc",
    "buckyos aiws acl-edit anonymous on --workspace ws_abc",
    "buckyos aiws acl-edit entry-add visitors --methods guest --workspace ws_abc"
  ],
  handler: async (ctx, input) => {
    const workspace_id = requiredInputString(input, "workspace_id");
    const target = () => requiredInputString(input, "target");
    const arg = inputString(input, "arg");
    switch (requiredInputString(input, "action")) {
      case "set":
        return setEntry(ctx, workspace_id, target(), arg ?? "/", { allow: caps(inputString(input, "allow")), deny: caps(inputString(input, "deny")) });
      case "rm":
        return setEntry(ctx, workspace_id, target(), arg ?? "/", {});
      case "group-add":
        return aiws(ctx, "acl.set_group", { workspace_id, group_id: target(), ...given(input, { title: "title", description: "description" }) });
      case "group-rm":
        return aiws(ctx, "acl.delete_group", { workspace_id, group_id: target() });
      case "member-add":
        return aiws(ctx, "acl.members", { workspace_id, group_id: target(), add: ids(arg ?? "") });
      case "member-rm":
        return aiws(ctx, "acl.members", { workspace_id, group_id: target(), remove: ids(arg ?? "") });
      case "anonymous": {
        const on = target();
        if (on !== "on" && on !== "off")
          throw new UsageError("AIWS_USAGE", "anonymous on | off");
        return aiws(ctx, "acl.set_anonymous", { workspace_id, enabled: on === "on" });
      }
      case "bind":
        return aiws(ctx, "acl.bind_macro", { workspace_id, wish: target(), group_id: !arg || arg === "none" ? null : arg, ...given(input, { mode: "mode" }) });
      case "entry-add": {
        const methods = Object.fromEntries(ids(requiredInputString(input, "methods")).map((m) => [m, true]));
        return aiws(ctx, "ws.create_entry", { workspace_id, group_id: target(), methods, ...given(input, { expires_at: "expires_at", max_joins: "max_joins" }) });
      }
      case "entry-close":
        return aiws(ctx, "ws.close_entry", { workspace_id, entry_id: target(), ...given(input, { remove_members: "remove_members" }) });
      case "publish":
        return aiws(ctx, "ws.publish", { workspace_id, entity_id: await entityIdOf(ctx, workspace_id, target()), ...given(input, { name: "name" }) });
      case "unpublish":
        return aiws(ctx, "ws.unpublish", { workspace_id, entity_id: await entityIdOf(ctx, workspace_id, target()) });
      default:
        throw new UsageError("AIWS_USAGE", "acl-edit: set, rm, group-add, group-rm, member-add, member-rm, anonymous, bind, entry-add, entry-close, publish or unpublish");
    }
  }
};
async function setEntry(ctx, workspace_id, subject, resource, entry) {
  const paired = await contentFoldersOf(ctx, workspace_id, resource);
  const result = await aiws(ctx, "acl.set", { workspace_id, changes: [resource, ...paired.map((p) => p.folder)].map((r) => ({ subject, resource: r, ...entry })) });
  const changes = Array.isArray(result.changes) ? result.changes : [];
  return { ...result, linked: paired.map((p, i) => ({ canvas_id: p.canvas, ...changes[i + 1]?.resource })) };
}
async function contentFoldersOf(ctx, ws, resource) {
  if (resource === "/")
    return [];
  let id;
  try {
    id = await entityIdOf(ctx, ws, resource);
  } catch (error) {
    if (error instanceof ToolError && error.code === "NOT_FOUND")
      return [];
    throw error;
  }
  const tree = await outlineOf(ctx, ws);
  const entity = tree.byId.get(id);
  if (!entity)
    return [];
  const canvases = entity.kind === "surface" ? [entity] : entity.kind === "surfaces" || inCanvasTree(tree, entity) ? tree.descendants(id).filter((e) => e.kind === "surface") : [];
  return canvases.flatMap((c) => c.content_folder_id && tree.byId.has(c.content_folder_id) ? [{ canvas: c.entity_id, folder: c.content_folder_id }] : []);
}
const statCommand = {
  verb: "stat",
  summary: "What an entity is: path, name, title, type, schema, parent, versions, body state and size, children, your capabilities and the Commit operations its type takes",
  positionals: [{ name: "path", description: PATH_HELP, required: true }],
  options: [WORKSPACE_OPTION],
  inputSchema: workspaceInput({ path: { type: "string", minLength: 1 } }, ["path"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: READ_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws stat /data/销售 --workspace ws_abc"],
  handler: (ctx, input) => aiws(ctx, "doc.read", { workspace_id: requiredInputString(input, "workspace_id"), ...aiwsTarget(requiredInputString(input, "path")), as: "meta" })
};
const CAT_MAX_PAGES = 512;
const catCommand = {
  verb: "cat",
  summary: "The plain-text body of an entity (rich text as Markdown, a table as CSV, …), whole: the pages are followed unless --max-bytes or --cursor asks for one page",
  description: "With --output text only the text is printed. A table body is CSV of display values (select labels, reference paths); one part (a record, a block) is read with --selector.",
  positionals: [{ name: "path", description: PATH_HELP, required: true }],
  options: [
    WORKSPACE_OPTION,
    { name: "selector", property: "selector", description: 'Only this part, selector JSON, e.g. {"kind":"richtext_block","block_id":"b3"}', type: "string" },
    { name: "max-bytes", property: "max_bytes", description: "One page of at most this many bytes (64…262144)", type: "integer" },
    CURSOR_OPTION
  ],
  inputSchema: workspaceInput({ path: { type: "string", minLength: 1 }, selector: { type: "string" }, max_bytes: { type: "integer", minimum: 64 }, cursor: { type: "string" } }, ["path"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: READ_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws cat /docs/周报 --workspace ws_abc --output text", "buckyos aiws cat /data/销售 --workspace ws_abc --max-bytes 4096"],
  handler: async (ctx, input) => {
    const selector = inputString(input, "selector");
    const request = {
      workspace_id: requiredInputString(input, "workspace_id"),
      ...aiwsTarget(requiredInputString(input, "path")),
      as: "body",
      ...selector ? { selector: jsonArg(selector, "--selector") } : {},
      ...given(input, { max_bytes: "max_bytes" })
    };
    let page = await aiws(ctx, "doc.read", { ...request, ...given(input, { cursor: "cursor" }) });
    if (input.max_bytes !== void 0 || inputString(input, "cursor"))
      return page;
    let text2 = String(page.text ?? "");
    for (let n = 1; page.complete === false && typeof page.next_cursor === "string" && n < CAT_MAX_PAGES; n++) {
      page = await aiws(ctx, "doc.read", { ...request, cursor: page.next_cursor });
      text2 += String(page.text ?? "");
    }
    const { parts: _parts, ...last } = page;
    return { ...last, text: text2 };
  }
};
const resolveCommand = {
  verb: "resolve",
  summary: "A path (or entity id) as a reference: entity id, canonical reference, path and name",
  positionals: [{ name: "path", description: PATH_HELP, required: true }],
  options: [WORKSPACE_OPTION],
  inputSchema: workspaceInput({ path: { type: "string", minLength: 1 } }, ["path"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: READ_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws resolve /data/销售 --workspace ws_abc"],
  handler: (ctx, input) => {
    const target = aiwsTarget(requiredInputString(input, "path"));
    return aiws(ctx, "doc.resolve", { workspace_id: requiredInputString(input, "workspace_id"), ..."path" in target ? target : { reference: { entity_id: target.entity_id, mode: "live" } } });
  }
};
function tableAliases(text2) {
  const out = {};
  for (const pair of text2.split(/,(?=\s*[A-Za-z_][A-Za-z0-9_]*=)/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)=(.+?)\s*$/.exec(pair);
    if (!m)
      throw new UsageError("AIWS_USAGE", `--table ${pair}: <alias>=<path or entity id>`);
    out[m[1]] = m[2];
  }
  return out;
}
const dirCommand = {
  verb: "dir",
  summary: "Query files across readable directories, or set one member’s photo associations and time corrections",
  positionals: [
    { name: "action", description: "query or link", required: true },
    { name: "directories", description: "Directory id or path (comma separated for query)", required: true },
    { name: "member", description: "Member path for link", required: false }
  ],
  options: [
    WORKSPACE_OPTION,
    { name: "filter", property: "filter", description: "Table filter AST as JSON", type: "string" },
    { name: "sort", property: "sort", description: "JSON sort field or list of sort keys", type: "string" },
    { name: "params", property: "params", description: "Filter parameters as JSON", type: "string" },
    { name: "group-by", property: "group_by", description: "Grouping field", type: "string" },
    { name: "top-per-group", property: "top_per_group", description: "Maximum files per group", type: "integer" },
    { name: "limit", property: "limit", description: "Overall result limit", type: "integer" },
    { name: "places", property: "places", description: "Places table", type: "string" },
    { name: "items", property: "items", description: "Itinerary table", type: "string" },
    { name: "footprints", property: "footprints", description: "Footprints table", type: "string" },
    { name: "base-date", property: "base_date", description: "Day zero, YYYY-MM-DD", type: "string" },
    { name: "link", property: "link", description: "Replacement associations as JSON, or null to clear", type: "string" }
  ],
  inputSchema: workspaceInput({
    action: { type: "string", enum: ["query", "link"] },
    directories: { type: "string" },
    member: { type: "string" },
    filter: { type: "string" },
    sort: { type: "string" },
    params: { type: "string" },
    group_by: { type: "string" },
    top_per_group: { type: "integer", minimum: 1 },
    limit: { type: "integer", minimum: 1 },
    places: { type: "string" },
    items: { type: "string" },
    footprints: { type: "string" },
    base_date: { type: "string" },
    link: { type: "string" }
  }, ["action", "directories"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "operation", operationIdField: "action", possibleLevels: ["read", "write"] },
  asyncMode: "sync",
  requiresSession: true,
  examples: [
    "buckyos aiws dir query photos --group-by place --top-per-group 8 --workspace ws_abc",
    `buckyos aiws dir link photos a.jpg --link '{"shift_s":3600}' --workspace ws_abc`
  ],
  handler: async (ctx, input) => {
    const workspace_id = requiredInputString(input, "workspace_id");
    const target = requiredInputString(input, "directories");
    if (input.action === "link") {
      const name = requiredInputString(input, "member");
      const link = jsonArg(requiredInputString(input, "link"), "--link");
      const entity_id = await entityIdOf(ctx, workspace_id, target);
      const listed = await aiws(ctx, "dir.list", { workspace_id, entity_id, names: [name] });
      const member = expectObject$4(expectObject$4(listed.members, "dir.list.members")[name], name);
      return commit(ctx, workspace_id, [{ op: "dir.link", entity_id, name, link, expect: { rev: member.rev } }], "Edit photo associations");
    }
    if (input.action !== "query" || input.member || input.link)
      throw new UsageError("AIWS_USAGE", "expected query <directories> or link <directory> <member> --link <json>");
    const entity_ids = await Promise.all(ids(target).map((id) => entityIdOf(ctx, workspace_id, id)));
    const options = given(input, { group_by: "group_by", top_per_group: "top_per_group", limit: "limit", base_date: "base_date" });
    for (const key of ["params", "sort", "filter"])
      if (input[key] !== void 0)
        options[key] = jsonArg(requiredInputString(input, key), "--" + key);
    for (const key of ["places", "items", "footprints"])
      if (input[key] !== void 0)
        options[key] = await entityIdOf(ctx, workspace_id, requiredInputString(input, key));
    return aiws(ctx, "dir.query", { workspace_id, entity_ids, ...options });
  }
};
const sqlCommand = {
  verb: "sql",
  summary: 'One SQL SELECT over the tables of a workspace: a table is named by its path in double quotes (FROM "/data/销售"), "~<entity_id>", or an alias of --table',
  description: 'Columns: _id (record id), _rev, _body (path of the record body), _record (the record as doc.read gives it, JSON), and per field "<name>" (display value: select label, multi-select JSON array of labels, reference path, decimal / currency amount as a number, boolean 1/0) and "<name>#raw" (stored value: option ids, exact decimal, reference / currency JSON); currency also "<name>#currency". SELECT only (WITH, subqueries and window functions included); at most --max-rows rows (truncated tells), 4 MiB and 2 s. URL tables have no local rows (NOT_MATERIALIZED).',
  positionals: [{ name: "sql", description: "The SELECT statement", required: true }],
  options: [
    WORKSPACE_OPTION,
    ...viewOptions,
    { name: "table", property: "table", description: "Aliases: alias=<path or entity id>[,alias=…]; only these tables are visible then", type: "string" },
    { name: "params", property: "params", description: "Positional parameters (?) as a JSON array", type: "string" },
    { name: "max-rows", property: "max_rows", description: "Rows at most (≤ 5000, default 1000)", type: "integer" }
  ],
  inputSchema: workspaceInput({ sql: { type: "string", minLength: 1 }, table: { type: "string" }, view: { type: "string" }, param: { type: "string" }, params: { type: "string" }, max_rows: { type: "integer", minimum: 1 } }, ["sql"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: READ_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: [
    `buckyos aiws sql 'SELECT "客户", SUM("金额") AS total FROM "/data/销售" GROUP BY "客户" ORDER BY total DESC LIMIT 10' --workspace ws_abc`,
    `buckyos aiws sql 'SELECT "_id", "客户", "金额" FROM t WHERE "状态" = ? LIMIT 20' --table t=/data/销售 --params '["已完成"]' --workspace ws_abc`
  ],
  handler: (ctx, input) => {
    const table = inputString(input, "table");
    const params = inputString(input, "params");
    const view = inputString(input, "view");
    const param = inputString(input, "param");
    if (view && table)
      throw new UsageError("AIWS_USAGE", "choose one of --table and --view");
    if (param && !view)
      throw new UsageError("AIWS_USAGE", "--param requires --view");
    const tables = view ? { v: { cell_id: view, ...param ? { params: viewParams(param) } : {} } } : table ? tableAliases(table) : void 0;
    const values = params ? jsonArg(params, "--params") : void 0;
    if (values !== void 0 && !Array.isArray(values))
      throw new UsageError("AIWS_USAGE", "--params is a JSON array");
    return aiws(ctx, "doc.query", {
      workspace_id: requiredInputString(input, "workspace_id"),
      sql: requiredInputString(input, "sql"),
      ...tables ? { tables } : {},
      ...values ? { params: values } : {},
      ...given(input, { max_rows: "max_rows" })
    });
  }
};
function writeTransport(ctx) {
  return {
    call: async (method, params) => {
      const result = expectObject$4(await callService(ctx, SERVICE, method, params), method);
      if (result.ok === false) {
        const error = expectObject$4(result.error, `${method}.error`);
        throw new AiwsFailure({ code: String(error.code ?? "AIWS_ERROR"), retryable: Boolean(error.retryable), detail: String(error.detail ?? error.code ?? ""), sub_code: typeof error.sub_code === "string" ? error.sub_code : void 0, data: error.data });
      }
      return result;
    }
  };
}
async function writing(work) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AiwsFailure)
      throw new ToolError(error.code, error.message, void 0, false, { ...error.subCode ? { sub_code: error.subCode } : {}, ...error.data !== void 0 ? { data: error.data } : {} });
    throw error;
  }
}
async function commit(ctx, ws, ops, message2) {
  const result = await commitOps(writeTransport(ctx), ws, ops, { message: message2, ...ctx.idempotencyKey ? { idempotencyKey: ctx.idempotencyKey } : {} });
  return { ok: true, status: result.status, commit_id: result.commit_id, seq: result.seq };
}
function envelopeOf(ctx, ws, target) {
  return aiws(ctx, "doc.read", { workspace_id: ws, ...aiwsTarget(target), selector: { kind: "doc_key", key: "title" } });
}
const ids = (text2) => text2.split(",").map((s) => s.trim()).filter(Boolean);
async function markdownInput(input) {
  const text2 = typeof input.text === "string" ? input.text : void 0;
  const file = inputString(input, "file");
  if (text2 !== void 0 === (file !== void 0))
    throw new UsageError("AIWS_USAGE", "pass --file <md> or --text <markdown>");
  return file ? await getHost().readTextFile(file) : text2;
}
const tableCommand = {
  verb: "table",
  summary: "Write a table: `add <table> --values` (records), `set <table> <record_id> --values` (cells), `rm <table> <record_id>[,…]`, `field-add <table> --name --type`, `option-add <table> <field> <label>`, `tree <table> --parent <field>` (a tree of its records), `base-date <table> --date` (the day relative dates count from), `view <table> [--json]` (its view part: computed columns or the SELECT of a query table), `config <table> [--json]` (its forms, displays and card)",
  description: `--values is JSON keyed by field name with display values (a select takes its label, a multi-select labels, a reference an entity id, a record reference a record id, a person a principal id or several as an array; null clears a cell on set); add takes an object or an array of them, "_id" naming a record id. A date or datetime of a table with a base date also takes a day counted from it, written loosely: -3, -3d, D+2, "D0 9:15" are stored as D-3, D2, D0T09:15 (D0 is the base date itself). Each change is expected at the version just read: a concurrent change of the same cell is a REVISION_CONFLICT (read again). field-add --type: text, number, decimal, boolean, date, datetime, select, multi_select, object_ref, person, currency, json; --options gives a select its labels; --default is what new records get when they do not give the field (a display value, like --values: a select takes its label; not on object_ref); --record-of <table> makes an object_ref a record reference to that table's records ("." is this table: a parent field); --multiple lets a person field hold several people. tree declares the table a tree: --parent names the record reference to the table itself, --order a text field of order keys among siblings; --off removes the declaration. A tree table reads in tree order (cat indents its title column by level). base-date sets the day relative dates count from: --date YYYY-MM-DD (--date none: declared, not decided yet: relative values stay as written), or --ref-table / --ref-record / --ref-field to use a date cell kept in another table; --name says what the day is called, --tz (IANA) is the zone of relative times without an offset; --off removes it (refused while the table holds relative values). tree and base-date need the table's structure capability.`,
  positionals: [
    { name: "action", description: "add | set | rm | field-add | option-add | tree | base-date", required: true },
    { name: "table", description: `The table: ${PATH_HELP}`, required: true },
    { name: "target", description: "set: record id; rm: record ids, comma-separated; option-add: field name", required: false },
    { name: "label", description: "option-add: the new option label", required: false }
  ],
  options: [
    WORKSPACE_OPTION,
    { name: "values", property: "values", description: "add / set: JSON keyed by field name", type: "string" },
    { name: "name", property: "name", description: "field-add: the field name", type: "string" },
    { name: "type", property: "type", description: "field-add: the field type", type: "string", enum: ["text", "number", "decimal", "boolean", "date", "datetime", "select", "multi_select", "object_ref", "person", "currency", "json"] },
    { name: "options", property: "options", description: "field-add: option labels of a select, a JSON array or comma-separated", type: "string" },
    { name: "default", property: "default", description: "field-add: the value new records get when they do not give the field (display form)", type: "string" },
    { name: "record-of", property: "record_of", description: 'field-add --type object_ref: a record reference to the records of this table ("." is the table itself)', type: "string" },
    { name: "multiple", property: "multiple", description: "field-add --type person: the field holds several people", type: "boolean" },
    { name: "parent", property: "parent", description: "tree: the field that names a record's parent (a record reference to the table itself)", type: "string" },
    { name: "order", property: "order", description: "tree: the text field of order keys among siblings", type: "string" },
    { name: "date", property: "date", description: "base-date: YYYY-MM-DD, or none (declared, not decided yet)", type: "string" },
    { name: "ref-table", property: "ref_table", description: "base-date: the table that keeps the date", type: "string" },
    { name: "ref-record", property: "ref_record", description: "base-date: the record of --ref-table", type: "string" },
    { name: "ref-field", property: "ref_field", description: "base-date: the date field of --ref-table (name or id)", type: "string" },
    { name: "tz", property: "tz", description: "base-date: the IANA zone of relative times without an offset", type: "string" },
    { name: "off", property: "off", description: "tree / base-date / view / config: remove the declaration", type: "boolean" },
    { name: "json", property: "json", description: "view / config: the definition as JSON (without it the current one is printed)", type: "string" },
    { name: "json-file", property: "json_file", description: "view / config: the definition from a local JSON file", type: "string" }
  ],
  inputSchema: workspaceInput({
    action: { type: "string", enum: ["add", "set", "rm", "field-add", "option-add", "tree", "base-date", "view", "config"] },
    table: { type: "string", minLength: 1 },
    target: { type: "string" },
    label: { type: "string" },
    values: { type: "string" },
    name: { type: "string" },
    type: { type: "string" },
    options: { type: "string" },
    default: { type: "string" },
    record_of: { type: "string" },
    multiple: { type: "boolean" },
    parent: { type: "string" },
    order: { type: "string" },
    date: { type: "string" },
    ref_table: { type: "string" },
    ref_record: { type: "string" },
    ref_field: { type: "string" },
    tz: { type: "string" },
    off: { type: "boolean" },
    json: { type: "string" },
    json_file: { type: "string" }
  }, ["action", "table"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: [
    `buckyos aiws table add /data/销售 --values '{"客户":"ACME","金额":"1200.50","状态":"进行中"}' --workspace ws_abc`,
    `buckyos aiws table set /data/销售 r123 --values '{"状态":"已完成"}' --workspace ws_abc`,
    "buckyos aiws table rm /data/销售 r123,r124 --workspace ws_abc",
    "buckyos aiws table field-add /data/销售 --name 负责人 --type text --workspace ws_abc",
    "buckyos aiws table field-add /data/销售 --name 阶段 --type select --options 线索,成交 --default 线索 --workspace ws_abc",
    "buckyos aiws table option-add /data/销售 状态 已取消 --workspace ws_abc",
    "buckyos aiws table field-add /data/筹备 --name 上级 --type object_ref --record-of . --workspace ws_abc",
    "buckyos aiws table tree /data/筹备 --parent 上级 --order order --workspace ws_abc",
    "buckyos aiws table base-date /data/筹备 --date 2027-03-24 --name 出发日 --tz Asia/Tokyo --workspace ws_abc",
    `buckyos aiws table set /data/筹备 r123 --values '{"截止":"-3"}' --workspace ws_abc`,
    "buckyos aiws table view /data/行程 --workspace ws_abc",
    `buckyos aiws table view /data/行程 --json '{"tables":{"places":{"entity_id":"places"}},"columns":{"place_address":"(SELECT l.address FROM places AS l WHERE l._id = self.place)"}}' --workspace ws_abc`,
    "buckyos aiws table config /data/地点 --json-file ./places-config.json --workspace ws_abc"
  ],
  handler: (ctx, input) => writing(async () => {
    const ws = requiredInputString(input, "workspace_id");
    const action = requiredInputString(input, "action");
    const tablePath = requiredInputString(input, "table");
    const values = () => {
      const v = jsonArg(requiredInputString(input, "values"), "--values");
      if (!v || typeof v !== "object")
        throw new UsageError("AIWS_USAGE", "--values is a JSON object keyed by field name");
      return v;
    };
    if (action === "rm") {
      const records = ids(requiredInputString(input, "target"));
      const reads = await Promise.all(records.map((record_id) => aiws(ctx, "doc.read", { workspace_id: ws, ...aiwsTarget(tablePath), selector: { kind: "table_record", record_id } })));
      const table2 = String(reads[0].entity_id);
      return { ...await commit(ctx, ws, tableDelete(table2, records, reads), `delete ${records.length} record(s)`), table: table2, removed: records };
    }
    const table = await aiws(ctx, "doc.read", { workspace_id: ws, ...aiwsTarget(tablePath) });
    switch (action) {
      case "add": {
        const rows = values();
        const ops = tableInsert(table, Array.isArray(rows) ? rows : [rows]);
        const record_ids = (ops[0]?.records ?? []).map((r) => r.record_id);
        return { ...await commit(ctx, ws, ops, `add ${record_ids.length} record(s)`), table: table.entity_id, record_ids };
      }
      case "set": {
        const record_id = requiredInputString(input, "target");
        const v = values();
        if (Array.isArray(v))
          throw new UsageError("AIWS_USAGE", "set takes one --values object");
        const read2 = await aiws(ctx, "doc.read", { workspace_id: ws, entity_id: table.entity_id, selector: { kind: "table_record", record_id } });
        const ops = tableSet(table, record_id, v, read2);
        if (ops.length === 0)
          return { ok: true, status: "unchanged", table: table.entity_id, record_id };
        return { ...await commit(ctx, ws, ops, `update record ${record_id}`), table: table.entity_id, record_id };
      }
      case "field-add": {
        const options = inputString(input, "options");
        const labels = options === void 0 ? void 0 : options.startsWith("[") ? jsonArg(options, "--options") : ids(options);
        const fallback = inputString(input, "default");
        const recordOf = inputString(input, "record_of");
        const refTable = recordOf === void 0 ? void 0 : recordOf === "." ? table.entity_id : String((await aiws(ctx, "doc.read", { workspace_id: ws, ...aiwsTarget(recordOf), as: "meta" })).entity_id);
        const op = fieldAdd(table, {
          name: requiredInputString(input, "name"),
          type: requiredInputString(input, "type"),
          ...labels ? { options: labels } : {},
          ...fallback !== void 0 ? { default: fallback } : {},
          ...refTable ? { ref_purpose: "record", ref_table: refTable, nullable: true } : {},
          ...input.multiple === true ? { multiple: true } : {}
        });
        const field = op.field;
        return { ...await commit(ctx, ws, [op], `add field ${requiredInputString(input, "name")}`), table: table.entity_id, field_id: field.field_id, ...field.options ? { options: field.options } : {} };
      }
      case "option-add": {
        const op = optionAdd(table, requiredInputString(input, "target"), requiredInputString(input, "label"));
        return { ...await commit(ctx, ws, [op], `add option ${requiredInputString(input, "label")}`), table: table.entity_id, field_id: op.field_id, option: op.option };
      }
      case "tree": {
        if (input.off === true)
          return { ...await commit(ctx, ws, [tableTree(table, null)], "remove the tree declaration"), table: table.entity_id };
        const parent = fieldNamed(table, requiredInputString(input, "parent"));
        const orderName = inputString(input, "order");
        const tree = { parent_field: parent.field_id, ...orderName ? { order_field: fieldNamed(table, orderName).field_id } : {} };
        return { ...await commit(ctx, ws, [tableTree(table, tree)], "declare the table a tree"), table: table.entity_id, tree };
      }
      case "base-date": {
        if (input.off === true)
          return { ...await commit(ctx, ws, [tableBaseDate(table, null)], "remove the base date"), table: table.entity_id };
        const date = inputString(input, "date");
        const refPath = inputString(input, "ref_table");
        if (date === void 0 === (refPath === void 0))
          throw new UsageError("AIWS_USAGE", "base-date: --date YYYY-MM-DD (or none), or --ref-table with --ref-record and --ref-field; --off removes it");
        let base;
        if (refPath !== void 0) {
          const other = await aiws(ctx, "doc.read", { workspace_id: ws, ...aiwsTarget(refPath) });
          base = { ref: { entity_id: other.entity_id, selector: { kind: "table_cell", record_id: requiredInputString(input, "ref_record"), field_id: fieldNamed(other, requiredInputString(input, "ref_field")).field_id } } };
        } else {
          if (date !== "none" && !/^\d{4}-\d{2}-\d{2}$/.test(date))
            throw new UsageError("AIWS_USAGE", "--date is YYYY-MM-DD, or none");
          base = { date: date === "none" ? null : date };
        }
        const name = inputString(input, "name"), tz = inputString(input, "tz");
        const op = tableBaseDate(table, { ...base, ...name ? { name } : {}, ...tz ? { tz } : {} });
        return { ...await commit(ctx, ws, [op], "set the base date"), table: table.entity_id, base_date: op.keys[0].value };
      }
      case "view":
      case "config": {
        const payload = table.content?.payload ?? {};
        const shown = { table: table.entity_id, data_mode: payload.data_mode ?? "embedded", [action]: payload[action] ?? null };
        if (input.off === true)
          return { ...await commit(ctx, ws, [action === "view" ? tableView(table, null) : tableConfig(table, null)], `remove the table's ${action}`), table: table.entity_id };
        const text2 = inputString(input, "json"), file = inputString(input, "json_file");
        if (text2 !== void 0 && file !== void 0)
          throw new UsageError("AIWS_USAGE", "--json and --json-file are exclusive");
        if (text2 === void 0 && file === void 0) {
          const diagnostics = table.content?.diagnostics ?? [];
          const computed = new Set(Object.keys(payload.view?.columns ?? {}));
          const fields = table.content?.fields ?? [];
          return { ...shown, ...action === "view" ? { computed_fields: fields.filter((f) => computed.has(f.field_id)).map((f) => ({ field_id: f.field_id, name: f.name, type: f.type })), diagnostics } : {} };
        }
        const value = jsonArg(text2 ?? await getHost().readTextFile(file), text2 !== void 0 ? "--json" : "--json-file");
        if (!value || typeof value !== "object" || Array.isArray(value))
          throw new UsageError("AIWS_USAGE", `${action}: a JSON object`);
        const op = action === "view" ? tableView(table, value) : tableConfig(table, value);
        return { ...await commit(ctx, ws, [op], `set the table's ${action}`), table: table.entity_id, [action]: value };
      }
      default:
        throw new UsageError("AIWS_USAGE", `table: add, set, rm, field-add, option-add, tree, base-date, view or config, not ${action}`);
    }
  })
};
const textCommand = {
  verb: "text",
  summary: "Write a rich text by blocks from Markdown: `append <doc> --file <md>`, `replace <doc> <block_id> --file <md>`, `replace <doc> --all --file <md>`, `rm <doc> <block_id>[,…]`; <doc> may be a Block showing the rich text",
  description: 'Markdown: headings, paragraphs, bullet / ordered / task lists, fenced code, quotes, rules, pipe tables, inline code, strong, emphasis, strike and links ([label](entity:<id>) links an entity). A picture the workspace has (an asset-ref, readable by you) is a block between paragraphs: ![description](image:<asset id> "caption"){width=60%}, caption and width (percent of the text column) optional; an embedded Block is ![name](embed:<cell id>). `cat` writes both the same way. <doc> is the rich text or a Block (Cell) showing it: the ids `template create` answers (`ids["<role>"]`) fill their Blocks. Block ids are in the rich text as `doc.read` answers it (content.blocks) and in the selectors of `grep` hits; a replaced or removed block is expected at the version just read (REVISION_CONFLICT when it changed meanwhile). replace <block_id> keeps the block id for the first block of the Markdown and inserts the rest after it, so Markdown of several blocks (a blank line starts another) adds them again when run again. replace --all makes the whole rich text the Markdown in one Commit: its first block keeps its id (what is anchored there stays), the other blocks go; running it again gives the same text.',
  positionals: [
    { name: "action", description: "append | replace | rm", required: true },
    { name: "doc", description: `The rich text, or a Block showing it: ${PATH_HELP}`, required: true },
    { name: "block", description: "replace: block id (or --all); rm: block ids, comma-separated", required: false }
  ],
  options: [
    WORKSPACE_OPTION,
    { name: "file", property: "file", description: "append / replace: a local Markdown file", type: "string" },
    { name: "text", property: "text", description: "append / replace: the Markdown itself", type: "string" },
    { name: "all", property: "all", description: "replace: the whole rich text, instead of one block", type: "boolean" }
  ],
  inputSchema: workspaceInput({ action: { type: "string", enum: ["append", "replace", "rm"] }, doc: { type: "string", minLength: 1 }, block: { type: "string" }, file: { type: "string" }, text: { type: "string" }, all: { type: "boolean" } }, ["action", "doc"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: [
    "buckyos aiws text append /docs/周报 --file notes.md --workspace ws_abc",
    'buckyos aiws text replace /docs/周报 b12 --text "## 下周计划" --workspace ws_abc',
    "buckyos aiws text replace c7d1… --all --file story.md --workspace ws_abc",
    "buckyos aiws text rm /docs/周报 b12,b13 --workspace ws_abc"
  ],
  handler: (ctx, input) => writing(async () => {
    const ws = requiredInputString(input, "workspace_id");
    const action = requiredInputString(input, "action");
    const target = requiredInputString(input, "doc");
    if (action === "append") {
      const markdown2 = await markdownInput(input);
      const doc2 = String((await richTextOf(ctx, ws, target, true)).entity_id);
      const ops2 = textAppend(doc2, markdown2);
      const blocks = ops2[0].blocks.map((b) => b.attrs.block_id);
      return { ...await commit(ctx, ws, ops2, "append text"), doc: doc2, blocks };
    }
    if (action !== "replace" && action !== "rm")
      throw new UsageError("AIWS_USAGE", `text: append, replace or rm, not ${action}`);
    const all = action === "replace" && input.all === true;
    if (all && inputString(input, "block"))
      throw new UsageError("AIWS_USAGE", "text replace: a block id or --all, not both");
    const markdown = action === "replace" ? await markdownInput(input) : "";
    const doc = await richTextOf(ctx, ws, target);
    if (action === "rm") {
      const blocks = ids(requiredInputString(input, "block"));
      return { ...await commit(ctx, ws, textDeleteBlocks(doc, blocks), `delete ${blocks.length} block(s)`), doc: doc.entity_id, removed: blocks };
    }
    const block = all ? void 0 : requiredInputString(input, "block");
    const ops = all ? textReplaceAll(doc, markdown) : textReplaceBlock(doc, block, markdown);
    const written = ops.flatMap((op) => op.op === "richtext.replace_block" ? [String(op.block_id)] : op.op === "richtext.insert_blocks" ? op.blocks.map((b) => b.attrs.block_id) : []);
    return { ...await commit(ctx, ws, ops, all ? "replace the text" : `replace block ${block}`), doc: doc.entity_id, blocks: written };
  })
};
async function richTextOf(ctx, ws, target, meta = false) {
  const as = meta ? { as: "meta" } : {};
  const read2 = await aiws(ctx, "doc.read", { workspace_id: ws, ...aiwsTarget(target), ...as });
  if (read2.type_id !== "buckyos.cell")
    return read2;
  const cell = meta ? await aiws(ctx, "doc.read", { workspace_id: ws, entity_id: String(read2.entity_id) }) : read2;
  const source = cell.content?.payload?.source_ref?.entity_id;
  if (typeof source !== "string")
    throw new UsageError("AIWS_USAGE", `${target} is a Block showing no data`);
  return aiws(ctx, "doc.read", { workspace_id: ws, entity_id: source, ...as });
}
const mvCommand = {
  verb: "mv",
  summary: "Move an entity under another parent, after its last child (a following name moves aside if taken there)",
  positionals: [{ name: "path", description: PATH_HELP, required: true }, { name: "parent", description: `The new parent: ${PATH_HELP}`, required: true }],
  options: [WORKSPACE_OPTION],
  inputSchema: workspaceInput({ path: { type: "string", minLength: 1 }, parent: { type: "string", minLength: 1 } }, ["path", "parent"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws mv /data/草稿 /archive --workspace ws_abc"],
  handler: (ctx, input) => writing(async () => {
    const ws = requiredInputString(input, "workspace_id");
    const entity = await envelopeOf(ctx, ws, requiredInputString(input, "path"));
    const parent = String((await aiws(ctx, "doc.read", { workspace_id: ws, ...aiwsTarget(requiredInputString(input, "parent")), as: "meta" })).entity_id);
    let last;
    let cursor;
    for (let page = 0; page < 100; page++) {
      const listed = await aiws(ctx, "doc.list", { workspace_id: ws, at: parent, limit: 1e3, ...cursor ? { cursor } : {} });
      const items = Array.isArray(listed.items) ? listed.items : [];
      last = items.map((i) => i.entity_id).filter((id) => id !== entity.entity_id).at(-1) ?? last;
      if (typeof listed.next_cursor !== "string" || items.length === 0)
        break;
      cursor = listed.next_cursor;
    }
    const after = last ? (await envelopeOf(ctx, ws, last)).order_key : void 0;
    const op = move(entity, parent, typeof after === "string" ? after : null);
    return { ...await commit(ctx, ws, [op], `move ${entity.entity_id}`), entity_id: entity.entity_id, parent };
  })
};
const renameCommand = {
  verb: "rename",
  summary: "Give an entity a name of its own (its path segment), or --auto to let it follow its title again",
  positionals: [{ name: "path", description: PATH_HELP, required: true }, { name: "name", description: "The new name (1–128 characters, no /, not starting with ~)", required: false }],
  options: [WORKSPACE_OPTION, { name: "auto", property: "auto", description: "Name it after its title again (or a counter)", type: "boolean" }],
  inputSchema: workspaceInput({ path: { type: "string", minLength: 1 }, name: { type: "string" }, auto: { type: "boolean" } }, ["path"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws rename /data/销售 销售-2026 --workspace ws_abc", "buckyos aiws rename ~sales --auto --workspace ws_abc"],
  handler: (ctx, input) => writing(async () => {
    const ws = requiredInputString(input, "workspace_id");
    const name = inputString(input, "name");
    if (name === void 0 === (input.auto !== true))
      throw new UsageError("AIWS_USAGE", "rename: pass a new name or --auto");
    const entity = await envelopeOf(ctx, ws, requiredInputString(input, "path"));
    return { ...await commit(ctx, ws, [rename(entity, name ?? null)], `rename ${entity.entity_id}`), entity_id: entity.entity_id, ...name ? { name } : {} };
  })
};
const setPropCommand = {
  verb: "set-prop",
  summary: "Set properties of a Block or a container: `config`, `bindings` or `on`, as JSON { <name>: value | null } (null removes one), each expected at the version just read",
  positionals: [
    { name: "path", description: `The Block or container: ${PATH_HELP}`, required: true },
    { name: "key", description: "config | bindings | on", required: true },
    { name: "props", description: "JSON object { <name>: value | null }", required: true }
  ],
  options: [WORKSPACE_OPTION],
  inputSchema: workspaceInput({ path: { type: "string", minLength: 1 }, key: { type: "string", enum: ["config", "bindings", "on"] }, props: { type: "string", minLength: 1 } }, ["path", "key", "props"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: [`buckyos aiws set-prop /surfaces/看板/kpi config '{"label":"本月销售"}' --workspace ws_abc`],
  handler: (ctx, input) => writing(async () => {
    const ws = requiredInputString(input, "workspace_id");
    const key = requiredInputString(input, "key");
    if (key !== "config" && key !== "bindings" && key !== "on")
      throw new UsageError("AIWS_USAGE", "set-prop: the key is config, bindings or on");
    const props = jsonArg(requiredInputString(input, "props"), "props");
    if (!props || typeof props !== "object" || Array.isArray(props))
      throw new UsageError("AIWS_USAGE", "props is a JSON object { <name>: value | null }");
    const entity = await aiws(ctx, "doc.read", { workspace_id: ws, ...aiwsTarget(requiredInputString(input, "path")) });
    return { ...await commit(ctx, ws, [setProps(entity, key, props)], `set ${key} of ${entity.entity_id}`), entity_id: entity.entity_id };
  })
};
async function outlineOf(ctx, ws) {
  const answer = await aiws(ctx, "doc.outline", { workspace_id: ws });
  const live = (Array.isArray(answer.entities) ? answer.entities : []).filter((e) => !e.deleted);
  const kids = /* @__PURE__ */ new Map();
  for (const e of live) {
    if (!e.parent_id)
      continue;
    if (!kids.has(e.parent_id))
      kids.set(e.parent_id, []);
    kids.get(e.parent_id).push(e);
  }
  const children = (id) => kids.get(id) ?? [];
  const descendants = (id) => children(id).flatMap((e) => [e, ...descendants(e.entity_id)]);
  const lastKey = (id) => children(id).map((e) => e.order_key).filter((k) => typeof k === "string" && k !== "").at(-1) ?? null;
  return { byId: new Map(live.map((e) => [e.entity_id, e])), children, descendants, lastKey, epoch: String(answer.epoch ?? "") };
}
function inCanvasTree(tree, e) {
  const under = (x) => !!x?.parent_id && (x.parent_id === "surfaces" || under(tree.byId.get(x.parent_id)));
  return e.kind === "folder" && under(e);
}
async function entityIdOf(ctx, ws, target) {
  const t = aiwsTarget(target);
  if ("entity_id" in t)
    return t.entity_id;
  return String(expectObject$4((await aiws(ctx, "doc.resolve", { workspace_id: ws, path: t.path })).reference, "doc.resolve.reference").entity_id);
}
function chosenId(input, suffix) {
  const id = inputString(input, "id");
  if (id !== void 0 && !(/^[a-z0-9][a-z0-9_-]*$/.test(id) && id.length + suffix.length <= 64)) {
    throw new UsageError("AIWS_USAGE", `--id ${id}: [a-z0-9][a-z0-9_-], at most ${64 - suffix.length} characters`);
  }
  return id;
}
function madeBefore(found, parentId, same) {
  if (!found)
    return false;
  if (found.parent_id === parentId && same(found))
    return true;
  throw new ToolError("INVALID_OPERATION", `INVALID_OPERATION/ID_CONFLICT: entity_id ${found.entity_id} is already something else here`, void 0, false, { sub_code: "ID_CONFLICT" });
}
const pathOf = async (ctx, ws, id) => (await aiws(ctx, "doc.read", { workspace_id: ws, entity_id: id, as: "meta" })).path;
const newCommand = {
  verb: "new",
  summary: "Create a folder (--folder: in a data folder, or a canvas folder under /surfaces) or an empty canvas (--canvas: under /surfaces or a canvas folder, with its content folder) after the last child of a parent",
  description: "Its name (path segment) follows --title (`-2`, `-3`… when taken there). --id gives it a chosen entity id ([a-z0-9][a-z0-9_-]; a canvas's content folder is `<id>-content`): when that id already is such a folder or canvas under the same parent nothing is written and the answer says `created: false`, so a job can run it again; elsewhere it is ID_CONFLICT. A canvas is a flow page (Blocks one below the other, what `add` fills without coordinates) unless --layout free. Answers entity_id, path, kind (folder | surface), created and, for a canvas, content_folder_id.",
  positionals: [{ name: "parent", description: `The parent: ${PATH_HELP}`, required: true }],
  options: [
    WORKSPACE_OPTION,
    { name: "folder", property: "folder", description: "Create a folder", type: "boolean" },
    { name: "canvas", property: "canvas", description: "Create an empty canvas", type: "boolean" },
    { name: "layout", property: "layout", description: "canvas: flow (default) or free", type: "string", enum: ["flow", "free"] },
    { name: "title", property: "title", description: "Its title", type: "string", required: true },
    { name: "id", property: "id", description: "A chosen entity id: running again with it writes nothing", type: "string" }
  ],
  inputSchema: workspaceInput({ parent: { type: "string", minLength: 1 }, folder: { type: "boolean" }, canvas: { type: "boolean" }, layout: { type: "string", enum: ["flow", "free"] }, title: { type: "string", minLength: 1 }, id: { type: "string" } }, ["parent", "title"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: [
    'buckyos aiws new /surfaces --folder --title "AI 芯片" --workspace ws_abc',
    'buckyos aiws new "/surfaces/AI 芯片" --folder --title 2026-11 --id ai-chips-2611 --workspace ws_abc',
    'buckyos aiws new "/surfaces/AI 芯片" --canvas --title 赛季进展 --workspace ws_abc'
  ],
  handler: (ctx, input) => writing(async () => {
    const ws = requiredInputString(input, "workspace_id");
    if (input.folder === true === (input.canvas === true))
      throw new UsageError("AIWS_USAGE", "new: pass --folder or --canvas");
    if (input.layout !== void 0 && input.canvas !== true)
      throw new UsageError("AIWS_USAGE", "--layout goes with --canvas");
    const kind = input.canvas === true ? "surface" : "folder";
    const id = chosenId(input, kind === "surface" ? "-content" : "");
    const title = requiredInputString(input, "title");
    const tree = await outlineOf(ctx, ws);
    const parent = await entityIdOf(ctx, ws, requiredInputString(input, "parent"));
    const found = id ? tree.byId.get(id) : void 0;
    if (madeBefore(found, parent, (e) => e.type_id === "buckyos.container" && e.kind === kind)) {
      return { ok: true, created: false, entity_id: id, kind, path: await pathOf(ctx, ws, id), ...kind === "surface" ? { content_folder_id: found.content_folder_id } : {} };
    }
    const after = tree.lastKey(parent);
    const ops = kind === "folder" ? [folderCreate(parent, title, { id, after })] : canvasCreate(parent, title, { id, after, layout: input.layout === "free" ? "free" : "flow", contentAfter: tree.lastKey("canvas-content") });
    const entity_id = String(ops.at(-1).entity_id);
    const result = await commit(ctx, ws, ops, `new ${kind} ${title}`);
    return { ...result, created: true, entity_id, kind, path: await pathOf(ctx, ws, entity_id), ...kind === "surface" ? { content_folder_id: `${entity_id}-content` } : {} };
  })
};
const num = (v) => typeof v === "number" && Number.isFinite(v) ? v : void 0;
function pointOf(text2) {
  const [x, y] = text2.split(",").map((s) => s.trim() === "" ? NaN : Number(s));
  if (!Number.isFinite(x) || !Number.isFinite(y) || text2.split(",").length !== 2)
    throw new UsageError("AIWS_USAGE", `--at ${text2}: x,y`);
  return { x, y };
}
function blockSize(picture, image) {
  if (!image)
    return picture ? { w: 320, h: 240 } : { w: 420, h: 220 };
  const k = Math.min(1, 480 / Math.max(image.width, image.height, 1));
  return { w: Math.max(24, Math.round(image.width * k)), h: Math.max(24, Math.round(image.height * k)) };
}
function freeSpot(siblings, after, at) {
  if (at)
    return at;
  if (after && (!after.placement?.viewport || after.placement.viewport.device === "phone"))
    return { x: num(after.placement?.x) ?? 40, y: (num(after.placement?.y) ?? 0) + (num(after.placement?.h) ?? 0) + 24 };
  const bottom = Math.max(0, ...siblings.filter((e) => !e.placement?.viewport || e.placement.viewport.device === "phone").map((e) => (num(e.placement?.y) ?? 0) + (num(e.placement?.h) ?? 0)));
  return { x: 40, y: bottom > 0 ? bottom + 40 : 40 };
}
const addCommand = {
  verb: "add",
  summary: "Add a Block to a canvas (or a group on one) with data of its own: rich text from Markdown (--richtext <file.md> or --text), or a picture or file already in the Zone (--asset <ObjId>: referenced, not uploaded again)",
  description: "The data goes into the canvas's content folder and the Block owns it; one Commit. A flow page takes the Block at its end or right after --after <Block id>; a free canvas below what is on it, below --after, or at --at x,y. --asset stages a ready FileObject you may read (`asset.import_object { obj_id }`: a cyfile picture of the Spider library, a generated picture) without copying it. Markdown: as `text append`. --id gives the Block a chosen id (its data is `<id>-d`): when that Block already is on this canvas nothing is written and the answer says `created: false`. Give it a --title (an article's title): the data is named after it too (moved aside, `-2`, from a name the content folder holds). Change it later with `text replace|append <data_id>`, `set-prop`, `mv`, `rename`. Answers entity_id (the Block), data_id, created and, for an asset, object_id and media_type.",
  positionals: [{ name: "canvas", description: `The canvas, or a group on one: ${PATH_HELP}`, required: true }],
  options: [
    WORKSPACE_OPTION,
    { name: "richtext", property: "file", description: "A local Markdown file: a rich-text Block", type: "string" },
    { name: "text", property: "text", description: "The Markdown itself: a rich-text Block", type: "string" },
    { name: "asset", property: "asset", description: "An object id (cyfile:…): a picture or file Block", type: "string" },
    { name: "title", property: "title", description: "The Block's title and its data's name (an article's title): what comments on it, its context window and comments left after it is deleted call it", type: "string" },
    { name: "id", property: "id", description: "A chosen Block id: running again with it writes nothing", type: "string" },
    { name: "after", property: "after", description: "Right after this Block (id)", type: "string" },
    { name: "at", property: "at", description: "x,y on a free canvas", type: "string" }
  ],
  inputSchema: workspaceInput({ canvas: { type: "string", minLength: 1 }, file: { type: "string" }, text: { type: "string" }, asset: { type: "string" }, title: { type: "string" }, id: { type: "string" }, after: { type: "string" }, at: { type: "string" } }, ["canvas"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: [
    'buckyos aiws add "/surfaces/AI 芯片/2026-11/11-30" --richtext lead.md --after c3f2a… --workspace ws_abc',
    'buckyos aiws add "/surfaces/AI 芯片/赛季进展" --text "## 11 月 30 日" --id s-1130 --workspace ws_abc',
    'buckyos aiws add "/surfaces/AI 芯片/赛季进展" --asset cyfile:1a2b… --after s-1130 --workspace ws_abc',
    'buckyos aiws add /surfaces/看板 --text "**本周**" --at 40,600 --workspace ws_abc'
  ],
  handler: (ctx, input) => writing(async () => {
    const ws = requiredInputString(input, "workspace_id");
    if (["file", "text", "asset"].filter((k) => input[k] !== void 0).length !== 1)
      throw new UsageError("AIWS_USAGE", "add: pass one of --richtext <file.md>, --text <markdown> or --asset <ObjId>");
    const afterId = inputString(input, "after");
    const at = inputString(input, "at") ? pointOf(inputString(input, "at")) : void 0;
    if (afterId && at)
      throw new UsageError("AIWS_USAGE", "--after and --at are exclusive");
    const id = chosenId(input, "-d");
    const assetId = inputString(input, "asset");
    const markdown = assetId ? void 0 : await markdownInput(input);
    const canvas = requiredInputString(input, "canvas");
    const tree = await outlineOf(ctx, ws);
    const parentId = await entityIdOf(ctx, ws, canvas);
    const parent = tree.byId.get(parentId);
    let surface = parent;
    while (surface && surface.kind !== "surface")
      surface = surface.parent_id ? tree.byId.get(surface.parent_id) : void 0;
    if (!parent || parent.type_id !== "buckyos.container" || parent.kind !== "surface" && parent.kind !== "group" || !surface?.content_folder_id) {
      throw new UsageError("AIWS_USAGE", `${canvas} is not a canvas or a group on one`);
    }
    const found = id ? tree.byId.get(id) : void 0;
    if (madeBefore(found, parentId, (e) => e.type_id === "buckyos.cell"))
      return { ok: true, created: false, entity_id: id, data_id: found.source_id ?? null };
    const flow = parent.layout?.mode === "flow";
    if (flow && at)
      throw new UsageError("AIWS_USAGE", "--at places a Block on a free canvas; a flow page orders its Blocks (--after <Block id>)");
    const siblings = tree.children(parentId);
    const index = afterId ? siblings.findIndex((e) => e.entity_id === afterId) : -1;
    if (afterId && index < 0)
      throw new UsageError("AIWS_USAGE", `--after ${afterId} is not a Block of ${canvas}`);
    const staged = assetId ? await aiws(ctx, "asset.import_object", { workspace_id: ws, obj_id: assetId }) : void 0;
    const image = staged?.image;
    const spot = flow ? void 0 : freeSpot(siblings, afterId ? siblings[index] : void 0, at);
    const ops = blockCreate(parentId, surface.content_folder_id, staged ? { asset: { object_id: String(staged.object_id), ...image ? { image } : {} } } : { markdown }, {
      id,
      ...inputString(input, "title") ? { title: inputString(input, "title") } : {},
      takenNames: new Set(tree.children(surface.content_folder_id).map((e) => e.name).filter((n) => typeof n === "string")),
      after: afterId ? siblings[index].order_key ?? null : tree.lastKey(parentId),
      before: afterId ? siblings.slice(index + 1).map((e) => e.order_key).find((k) => typeof k === "string" && k !== "") ?? null : null,
      ...spot ? { placement: { ...spot, ...blockSize(Boolean(staged), image) } } : {},
      dataAfter: tree.lastKey(surface.content_folder_id)
    });
    const result = await commit(ctx, ws, ops, `add a ${staged ? "picture" : "text"} Block`);
    return { ...result, created: true, entity_id: ops[1].entity_id, data_id: ops[0].entity_id, ...staged ? { object_id: staged.object_id, media_type: staged.media_type } : {} };
  })
};
const rmCommand = {
  verb: "rm",
  summary: "Delete an entity with everything under it (`entity.delete` with its subtree), one Commit: a Block (its own data goes with it unless something else shows it), a canvas (and its content folder), a canvas folder (and the canvases in it), a data folder or entity",
  description: "What is under it is listed as it is read now: something added there meanwhile is REVISION_CONFLICT (run it again). Data another Block shows, a record or a rich text links, refuses with REFERENCE_BROKEN (`data.referrers`). Comments anchored on what goes stay, their anchor `target_deleted` (`notes`): take in what they say first. Nothing to delete — a path that resolves nothing, an id that is no live entity you read — answers `deleted: false` and writes nothing, so a job can run it again. Undo is the Desktop's (or `doc.undo` of the Commit). Answers entity_id, deleted and, when written, the Commit.",
  positionals: [{ name: "path", description: PATH_HELP, required: true }],
  options: [WORKSPACE_OPTION],
  inputSchema: workspaceInput({ path: { type: "string", minLength: 1 } }, ["path"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "destructive" },
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws rm c3f2a… --workspace ws_abc", 'buckyos aiws rm "/surfaces/AI 芯片/2026-10" --workspace ws_abc'],
  handler: (ctx, input) => writing(async () => {
    const ws = requiredInputString(input, "workspace_id");
    const path = requiredInputString(input, "path");
    const tree = await outlineOf(ctx, ws);
    let id;
    try {
      id = await entityIdOf(ctx, ws, path);
    } catch (error) {
      if (error instanceof ToolError && error.code === "NOT_FOUND")
        return { ok: true, deleted: false, path };
      throw error;
    }
    const entity = tree.byId.get(id);
    if (!entity)
      return { ok: true, deleted: false, entity_id: id };
    const ops = [];
    const remove = (e) => {
      const subtree = tree.descendants(e.entity_id).map((d) => d.entity_id);
      ops.push({ op: "entity.delete", entity_id: e.entity_id, ...subtree.length ? { subtree: { delete: subtree } } : {}, expect: { rev: e.life_rev } });
    };
    const visit = (e) => {
      if (inCanvasTree(tree, e)) {
        tree.children(e.entity_id).forEach(visit);
        ops.push({ op: "entity.delete", entity_id: e.entity_id, expect: { rev: e.life_rev } });
        return;
      }
      remove(e);
      const folder = e.kind === "surface" && e.content_folder_id ? tree.byId.get(e.content_folder_id) : void 0;
      if (folder)
        remove(folder);
    };
    visit(entity);
    return { ...await commit(ctx, ws, ops, `delete ${entity.title ?? entity.name ?? id}`), deleted: true, entity_id: id };
  })
};
async function commitTimes(ctx, ws, epoch, seqs) {
  const out = /* @__PURE__ */ new Map();
  const pending = [...new Set(seqs)].filter((s) => s > 0).sort((a, b) => a - b);
  while (pending.length > 0) {
    let changes;
    try {
      changes = (await aiws(ctx, "doc.get_changes", { workspace_id: ws, epoch, after_seq: pending[0] - 1, limit: 200, filter: { detail: "touched" } })).changes;
    } catch (error) {
      if (!(error instanceof ToolError && error.code === "BASE_TOO_OLD"))
        throw error;
      out.set(pending.shift(), null);
      continue;
    }
    for (const c of changes)
      if (typeof c.accepted_at === "string")
        out.set(c.seq, Date.parse(c.accepted_at));
    const last = changes.at(-1)?.seq ?? Infinity;
    while (pending.length > 0 && pending[0] <= last) {
      const seq = pending.shift();
      if (!out.has(seq))
        out.set(seq, null);
    }
  }
  return out;
}
const notesCommand = {
  verb: "notes",
  summary: "The comments and sticky notes on the canvases under a path (a canvas, a canvas folder, /surfaces) or on another entity: body, author, the Block each is on, and when it was written",
  description: "kind: comment (anchored: `block` is the Block it is on, `target` the reference, `quote` the text it marks, `anchor` resolved | degraded | target_deleted | unsupported — a deleted Block leaves target_deleted) or sticky_note (a note of its own on the canvas: `block` is the Block showing it). created_at / updated_at are unix ms of the Commits that made it and last changed it (null past the Workspace's history, 30 days); --since <ms> keeps those changed after it. Each includes reply_to, replies (text only), resolution (by, at), and poll with counts and current votes when present. Notes can include image_ref, checklist with current checks, and likes. Each like or check is a separate reaction, keyed by author or item id respectively. Oldest first, canvas by canvas.",
  positionals: [{ name: "path", description: PATH_HELP, required: true }],
  options: [WORKSPACE_OPTION, { name: "since", property: "since", description: "Only notes made or changed after this time (unix ms)", type: "integer" }],
  inputSchema: workspaceInput({ path: { type: "string", minLength: 1 }, since: { type: "integer", minimum: 0 } }, ["path"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: READ_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: ['buckyos aiws notes "/surfaces/AI 芯片" --workspace ws_abc', 'buckyos aiws notes "/surfaces/AI 芯片/赛季进展" --since 1764460800000 --workspace ws_abc'],
  handler: async (ctx, input) => {
    const ws = requiredInputString(input, "workspace_id");
    const path = requiredInputString(input, "path");
    const tree = await outlineOf(ctx, ws);
    const root = tree.byId.get(await entityIdOf(ctx, ws, path));
    if (!root)
      throw new ToolError("NOT_FOUND", `NOT_FOUND: ${path}`);
    const scopes = root.kind === "surface" ? [root] : tree.descendants(root.entity_id).filter((e) => e.kind === "surface");
    if (scopes.length === 0)
      scopes.push(root);
    const seen = /* @__PURE__ */ new Set();
    const found = [];
    const withReplies = new Set([...tree.byId.values()].filter((e) => e.type_id === "buckyos.annotation").map((e) => e.target_id));
    for (const scope of scopes) {
      const blocks = [scope, ...tree.descendants(scope.entity_id)];
      const folder = scope.kind === "surface" ? scope.content_folder_id ?? void 0 : void 0;
      const sources = (e) => [e.entity_id, e.source_id ?? "", ...Object.values(e.bindings ?? {}).flat()];
      const targets = [...new Set([...blocks.flatMap(sources), ...folder ? tree.descendants(folder).map((e) => e.entity_id) : []].filter(Boolean))];
      const shownBy = (id) => blocks.find((e) => e !== scope && sources(e).includes(id))?.entity_id ?? null;
      const annotations = [];
      for (let i = 0; i < targets.length; i += 1e3) {
        const listed = await aiws(ctx, "doc.list_annotations", { workspace_id: ws, target_ids: targets.slice(i, i + 1e3), ...i === 0 ? { parent_id: folder ?? scope.entity_id } : {} });
        if (Array.isArray(listed.annotations))
          annotations.push(...listed.annotations);
      }
      const present = new Set(annotations.map((a) => a.entity_id));
      const missing = targets.filter((id) => !seen.has(id) && !present.has(id) && tree.byId.get(id)?.type_id === "buckyos.annotation" && (id === scope.entity_id || shownBy(id)));
      for (let i = 0; i < missing.length; i += 100) {
        const batch = await aiws(ctx, "doc.read", { workspace_id: ws, targets: missing.slice(i, i + 100).map((entity_id) => ({ entity_id })) });
        if (Array.isArray(batch.results))
          annotations.push(...batch.results.filter((r) => r.type_id === "buckyos.annotation" && !r.error));
      }
      const requested = new Set(targets);
      const threads = [...new Set(annotations.map((a) => String(a.entity_id)).filter((id) => !requested.has(id) && withReplies.has(id)))];
      for (let i = 0; i < threads.length; i += 1e3) {
        const listed = await aiws(ctx, "doc.list_annotations", { workspace_id: ws, target_ids: threads.slice(i, i + 1e3) });
        if (Array.isArray(listed.annotations))
          annotations.push(...listed.annotations);
      }
      if (threads.length || missing.length || targets.length > 1e3) {
        annotations.sort((a, b) => Number(a.created_seq ?? a.life_rev) - Number(b.created_seq ?? b.life_rev));
      }
      for (const a of annotations) {
        const id = String(a.entity_id);
        if (seen.has(id))
          continue;
        seen.add(id);
        const content = a.content ?? {};
        const p = content.payload ?? {};
        const target = p.target;
        const quote = p.context?.quote?.exact;
        found.push({
          note: {
            entity_id: id,
            reply_to: target?.entity_id && tree.byId.get(target.entity_id)?.type_id === "buckyos.annotation" ? target.entity_id : null,
            replies: 0,
            kind: target ? "comment" : "sticky_note",
            canvas: scope.kind === "surface" ? scope.entity_id : null,
            ...p.resolution ? { resolution: { ...p.resolution, by: a.resolution_by, at: a.resolution_at } } : {},
            ...p.poll ? { poll: p.poll } : {},
            ...p.vote ? { vote: p.vote } : {},
            ...p.image_ref ? { image_ref: p.image_ref } : {},
            ...p.checklist ? { checklist: p.checklist } : {},
            ...typeof p.like === "boolean" ? { like: p.like } : {},
            ...p.check ? { check: p.check } : {},
            ...p.notify_all ? { notify_all: true } : {},
            ...p.reaction_order != null ? { reaction_order: p.reaction_order } : {},
            block: shownBy(target?.entity_id ?? id) ?? shownBy(id),
            body: p.body ?? "",
            author: p.author ?? a.created_by ?? null,
            ...p.author_name ? { author_name: p.author_name } : {},
            ...target ? { target } : {},
            ...quote ? { quote } : {},
            ...target && content.anchor?.state ? { anchor: content.anchor.state } : {},
            created_at: a.created_at
          },
          created: Number(a.created_seq ?? a.life_rev ?? 0),
          updated: Math.max(Number(a.life_rev ?? 0), Number(a.content_rev ?? 0))
        });
      }
    }
    const replies = /* @__PURE__ */ new Map();
    for (const item of found) {
      const target = item.note.target?.entity_id;
      if (target && seen.has(target))
        item.note.reply_to = target;
      const parent = item.note.reply_to;
      if (typeof parent !== "string")
        continue;
      const group = replies.get(parent) ?? [];
      group.push(item);
      replies.set(parent, group);
    }
    for (const { note } of found) {
      const group = replies.get(String(note.entity_id)) ?? [];
      note.replies = group.filter((r) => String(r.note.body ?? "").trim()).length;
      const likes = /* @__PURE__ */ new Map();
      const checks = /* @__PURE__ */ new Map();
      group.sort((a, b) => a.created - b.created || Number(a.note.reaction_order ?? 0) - Number(b.note.reaction_order ?? 0) || (String(a.note.entity_id) < String(b.note.entity_id) ? -1 : a.note.entity_id === b.note.entity_id ? 0 : 1));
      for (const { note: reply } of group) {
        if (typeof reply.like === "boolean")
          likes.set(String(reply.author), reply.like);
        const check = reply.check;
        if (check)
          checks.set(check.id, check.checked);
      }
      if (likes.size)
        note.likes = [...likes.values()].filter(Boolean).length;
      if (Array.isArray(note.checklist))
        note.checklist = note.checklist.map((item) => ({ ...item, checked: checks.get(item.id) ?? false }));
      const poll = note.poll;
      if (!poll)
        continue;
      const votes = /* @__PURE__ */ new Map();
      for (const { note: reply } of group) {
        if (!Array.isArray(reply.vote))
          continue;
        const ids2 = reply.vote.filter((id) => poll.options.some((o) => o.id === id));
        if (ids2.length)
          votes.set(String(reply.author), ids2);
        else
          votes.delete(String(reply.author));
      }
      note.poll = { ...poll, votes: Object.fromEntries(votes), options: poll.options.map((o) => ({ ...o, count: [...votes.values()].filter((ids2) => ids2.includes(o.id)).length })) };
    }
    const times = await commitTimes(ctx, ws, tree.epoch, found.flatMap((f) => [f.created, f.updated]));
    const since = typeof input.since === "number" ? input.since : void 0;
    const notes = found.map((f) => ({ ...f.note, created_at: f.note.created_at ?? times.get(f.created) ?? null, updated_at: times.get(f.updated) ?? null })).filter((n) => since === void 0 || n.updated_at !== null && n.updated_at > since);
    return { ok: true, notes };
  }
};
const infoCommand = {
  verb: "info",
  summary: "Workspace info: versions, capabilities of the caller, usage, where wish runs execute by default",
  options: [WORKSPACE_OPTION],
  inputSchema: workspaceInput({}),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "read" },
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws info --workspace ws_abc"],
  handler: (ctx, input) => aiws(ctx, "ws.get_info", { workspace_id: requiredInputString(input, "workspace_id") })
};
const wsEnsureCommand = {
  verb: "ws-ensure",
  summary: "Your workspace of a name, created when you have none: workspace_id, name, title, epoch, head_seq, created",
  description: "The name ([a-z0-9][a-z0-9._-], ≤ 64) is unique among your workspaces and fixed; the title (--title when it is created, else the name) stays editable. Concurrent calls create one. For a workspace a job keeps coming back to, e.g. one per kind of paper.",
  positionals: [{ name: "name", description: "The workspace name", required: true }],
  options: [{ name: "title", property: "title", description: "Its title when it is created (default: the name)", type: "string" }],
  inputSchema: { type: "object", properties: { name: { type: "string", minLength: 1 }, title: { type: "string" } }, required: ["name"], additionalProperties: false },
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws ws-ensure paper-reading --title 阅读画报"],
  handler: (ctx, input) => aiws(ctx, "ws.ensure", { name: requiredInputString(input, "name"), ...given(input, { title: "title" }) })
};
const runGetCommand = {
  verb: "run-get",
  summary: "A wish run: state, progress, execution context, the brief an executor starts from, what it wrote (applied) and the record it added to the wish's history (record)",
  options: [WORKSPACE_OPTION, RUN_OPTION],
  inputSchema: workspaceInput({ run_id: { type: "string", minLength: 1 } }, ["run_id"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "read" },
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws run-get --workspace ws_abc --run run_xyz"],
  handler: (ctx, input) => aiws(ctx, "proc.get", { workspace_id: requiredInputString(input, "workspace_id"), run_id: requiredInputString(input, "run_id") })
};
const runClaimCommand = {
  verb: "run-claim",
  summary: "Take a run as its executor: starts an attempt, answers the attempt number, a run token and the lease",
  options: [WORKSPACE_OPTION, RUN_OPTION, { name: "claim-token", property: "claim_token", description: "The claim token the run was dispatched with (ct_…)", type: "string", required: true, secret: true }],
  inputSchema: workspaceInput({ run_id: { type: "string", minLength: 1 }, claim_token: { type: "string", minLength: 1 } }, ["run_id", "claim_token"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "write" },
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws run-claim --workspace ws_abc --run run_xyz --claim-token ct_…"],
  handler: (ctx, input) => aiws(ctx, "proc.claim", {
    workspace_id: requiredInputString(input, "workspace_id"),
    run_id: requiredInputString(input, "run_id"),
    claim_token: requiredInputString(input, "claim_token"),
    executor: { kind: "agent", principal: ctx.principal.id }
  })
};
const runHeartbeatCommand = {
  verb: "run-heartbeat",
  summary: "Keep the lease of a claimed run alive (every minute while working); optionally report progress",
  options: [WORKSPACE_OPTION, RUN_OPTION, ATTEMPT_OPTION, { name: "phase", property: "phase", description: 'A short progress phase, e.g. "reading inputs"', type: "string" }],
  inputSchema: workspaceInput({ run_id: { type: "string", minLength: 1 }, attempt: { type: "integer", minimum: 1 }, phase: { type: "string" } }, ["run_id", "attempt"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "write" },
  asyncMode: "sync",
  requiresSession: true,
  examples: ['buckyos aiws run-heartbeat --workspace ws_abc --run run_xyz --attempt 1 --phase "reading inputs"'],
  handler: (ctx, input) => {
    const phase = inputString(input, "phase");
    return aiws(ctx, "proc.heartbeat", { workspace_id: requiredInputString(input, "workspace_id"), run_id: requiredInputString(input, "run_id"), attempt: input.attempt, ...phase ? { progress: { phase } } : {} });
  }
};
const runFilesCommand = {
  verb: "run-files",
  summary: "Write the stage of a claimed run into a directory: the snapshot (context/), request.json, the Renderer catalog, the program host (lib/, with the stage budget and manifest in lib/stage.json) and, when there is one, program/main.js",
  description: "Run the macro there with `run-exec` (or `run-program`, which also hands it in): it reads program/main.js and writes output/.aiws/results.json, exactly as every executor runs it.",
  options: [WORKSPACE_OPTION, RUN_OPTION, ATTEMPT_OPTION, { name: "dir", property: "dir", description: "Directory to write into (created)", type: "string", required: true }],
  inputSchema: workspaceInput({ run_id: { type: "string", minLength: 1 }, attempt: { type: "integer", minimum: 1 }, dir: { type: "string", minLength: 1 } }, ["run_id", "attempt", "dir"]),
  outputSchema: { type: "object", properties: { dir: { type: "string" }, files: { type: "array", items: { type: "string" } } }, required: ["dir", "files"], additionalProperties: true },
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "read" },
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws run-files --workspace ws_abc --run run_xyz --attempt 1 --dir work"],
  handler: async (ctx, input) => {
    const result = await aiws(ctx, "proc.files", { workspace_id: requiredInputString(input, "workspace_id"), run_id: requiredInputString(input, "run_id"), attempt: input.attempt });
    const dir = requiredInputString(input, "dir");
    const host2 = getHost();
    const written = [];
    for (const [path, file] of Object.entries(expectObject$4(result.files, "proc.files.files"))) {
      const f = expectObject$4(file, path);
      if (typeof f.text !== "string" && typeof f.base64 !== "string")
        continue;
      const target = `${dir}/${path}`;
      await host2.mkdir(target.slice(0, target.lastIndexOf("/")), { recursive: true });
      if (typeof f.text === "string")
        await host2.writeTextFile(target, f.text);
      else
        await host2.writeFile(target, Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0)));
      written.push(path);
    }
    await host2.mkdir(`${dir}/output`, { recursive: true });
    await host2.mkdir(`${dir}/program`, { recursive: true });
    await host2.mkdir(`${dir}/lib`, { recursive: true });
    await host2.writeTextFile(`${dir}/lib/stage.json`, JSON.stringify(result.stage ?? {}));
    return { dir, files: written };
  }
};
const runToolCommand = {
  verb: "run-tool",
  summary: "Call one stage tool of a claimed run (ws_profile, ws_read, ws_query, submit_analysis, check_results, finish, …): the service answers as it answers the model",
  options: [WORKSPACE_OPTION, RUN_OPTION, ATTEMPT_OPTION, { name: "name", property: "name", description: "Tool name (the claim answered the list, with their argument schemas)", type: "string", required: true }, { name: "args", property: "args", description: "Arguments JSON", type: "string" }, { name: "args-file", property: "args_file", description: "Path of a JSON file holding the arguments", type: "string" }],
  inputSchema: workspaceInput({ run_id: { type: "string", minLength: 1 }, attempt: { type: "integer", minimum: 1 }, name: { type: "string", minLength: 1 }, args: { type: "string" }, args_file: { type: "string" } }, ["run_id", "attempt", "name"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "write" },
  asyncMode: "sync",
  requiresSession: true,
  examples: [`buckyos aiws run-tool --workspace ws_abc --run run_xyz --attempt 1 --name ws_profile --args '{"target":"@B1"}'`, `buckyos aiws run-tool --workspace ws_abc --run run_xyz --attempt 1 --name finish --args '{"summary":"done"}'`],
  handler: async (ctx, input) => {
    const args = inputString(input, "args") || inputString(input, "args_file") ? await jsonInput(input, "args", "args_file", "arguments") : {};
    return aiws(ctx, "proc.tool", { workspace_id: requiredInputString(input, "workspace_id"), run_id: requiredInputString(input, "run_id"), attempt: input.attempt, name: requiredInputString(input, "name"), args });
  }
};
const BRIDGE_PREFIX = "aiws ";
const REFUSALS = {
  quota_exhausted: "AI_QUOTA_EXHAUSTED",
  credit_insufficient: "AI_CREDIT_INSUFFICIENT",
  resource_not_permitted: "AI_RESOURCE_NOT_PERMITTED",
  attribution_unavailable: "AI_ATTRIBUTION_UNAVAILABLE",
  no_candidate_model: "AI_NO_CANDIDATE_MODEL",
  unsupported_operation: "AI_UNSUPPORTED_OPERATION",
  policy_denied: "AI_POLICY_DENIED",
  credentials: "AI_UNAVAILABLE"
};
function refusalOf(error) {
  if (error instanceof LLMComputeException && error.error.kind === "provider" && typeof error.error.failure === "object" && "refused" in error.error.failure) {
    const e = new Error(error.message);
    e.code = REFUSALS[error.error.failure.refused.code] ?? "AI_UNAVAILABLE";
    return e;
  }
  return error;
}
function sessionAicc(ctx) {
  return async (method, params) => {
    try {
      return await ctx.clients.call("aicc", method, params, rpcOptions$2(ctx));
    } catch (error) {
      throw refusalOf(providerErrorFromRpc(`aicc ${method} failed`, error));
    }
  };
}
function sessionInfer(ctx) {
  const call2 = async (method, params) => {
    try {
      return await ctx.clients.call("aicc", method, params, rpcOptions$2(ctx));
    } catch (error) {
      throw providerErrorFromRpc(`aicc ${method} failed`, error);
    }
  };
  const client = new AiccLlmClient({ chatCompletionsCreate: (r) => call2("chat.completions.create", r), helperLlmChat: (r) => call2("helper.llm_chat", r) });
  return async (req) => {
    try {
      const r = await client.infer({
        messages: req.messages.map((m) => ({ role: m.role, content: [{ type: "text", text: m.text }] })),
        model_alias: req.model,
        fallbacks: [],
        temperature: 0,
        max_completion_tokens: req.max_tokens,
        force_json: req.schema !== null,
        ...req.schema !== null ? { json_schema: req.schema } : {},
        disable_capabilities: [],
        tool_specs: [],
        allow_tool_calls: false,
        signal: ctx.signal
      });
      const model = r.extra?.model;
      return {
        text: r.message.content.map((c) => c.type === "text" ? c.text ?? "" : "").join(""),
        tokens: r.usage?.output_tokens,
        input_tokens: r.usage?.input_tokens,
        ...typeof model === "string" && model ? { model } : {}
      };
    } catch (error) {
      throw refusalOf(error);
    }
  };
}
async function execMacro(ctx, input) {
  const host2 = getHost();
  const dir = await host2.realPath(host2.path.resolve(ctx.cwd, requiredInputString(input, "dir")));
  const ids2 = { workspace_id: requiredInputString(input, "workspace_id"), run_id: requiredInputString(input, "run_id"), attempt: input.attempt };
  const source = await host2.readTextFile(`${dir}/program/main.js`);
  let stage = {};
  try {
    stage = JSON.parse(await host2.readTextFile(`${dir}/lib/stage.json`));
  } catch {
    stage = {};
  }
  const budget = stage.budget ?? {};
  const manifest = stage.manifest && typeof stage.manifest === "object" ? stage.manifest : null;
  if (manifest && ("commands" in manifest || "targets" in manifest) || "delegation" in stage) {
    throw new ToolError("COMMAND_DENIED", "use aiws macro run for published background macros");
  }
  const { createBridgeHost } = await import(new URL(`file://${dir}/lib/host.js`).href);
  const origin = gatewayOrigin$2(ctx.connection.endpoint);
  const zoneHost = new URL(origin).hostname;
  const bridge = createBridgeHost({
    tool: async (name, args) => {
      try {
        return await aiws(ctx, "proc.tool", { ...ids2, name, args });
      } catch (error) {
        return { status: "error", text: error instanceof Error ? error.message : String(error) };
      }
    },
    infer: sessionInfer(ctx),
    zoneFetch: async (url, init) => {
      const res = await fetch(url, { method: init.method, headers: { ...init.headers, Authorization: `Bearer ${await sessionToken(ctx)}` }, body: init.body ?? void 0, signal: ctx.signal });
      const bytes = new Uint8Array(await res.arrayBuffer());
      const headers = {};
      res.headers.forEach((v, k) => {
        headers[k] = v;
      });
      try {
        return { status: res.status, headers, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
      } catch {
        return { status: res.status, headers, base64: btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join("")) };
      }
    },
    aicc: sessionAicc(ctx),
    task: (id) => ctx.clients.call("task-manager", "get_task", { task_id: id }, rpcOptions$2(ctx)),
    // a generated picture off the shape it was asked in comes back as its centred crop (`original` names it as it came)
    importAsset: (objId, options) => aiws(ctx, "asset.import_object", { workspace_id: ids2.workspace_id, obj_id: objId, ...options?.aspect ? { aspect: options.aspect } : {} }),
    zoneHosts: [zoneHost],
    zoneOrigin: origin,
    budget,
    manifest
  });
  await host2.remove(`${dir}/output/.aiws/results.json`).catch(() => void 0);
  await host2.mkdir(`${dir}/output`, { recursive: true });
  const child = host2.spawn(host2.kind === "deno" ? host2.runtimeExecutable : "deno", [
    "run",
    "--no-prompt",
    "--quiet",
    "--no-config",
    "--no-lock",
    "--no-remote",
    "--no-npm",
    `--allow-read=${dir}`,
    `--allow-write=${dir}/output`,
    "lib/run.js",
    "--bridge"
  ], { cwd: dir, env: { NO_COLOR: "1", DENO_NO_UPDATE_CHECK: "1", DENO_DIR: `${dir}/.deno` } });
  const cap = Number(budget.program_timeout_secs) || 120;
  const limit = Math.min(cap, Number(manifest?.resources?.timeout_secs) || cap);
  let timedOut = false;
  const started = Date.now();
  let media = 0;
  let mediaSince = 0;
  let mediaMs = 0;
  const timer = setInterval(() => {
    if (Date.now() - started - mediaMs - (media ? Date.now() - mediaSince : 0) > limit * 1e3) {
      timedOut = true;
      child.kill();
    }
  }, 1e3);
  const out = [];
  const pending = /* @__PURE__ */ new Set();
  try {
    for await (const line of child.lines()) {
      if (!line.startsWith(BRIDGE_PREFIX)) {
        out.push(line);
        continue;
      }
      const msg = JSON.parse(line.slice(BRIDGE_PREFIX.length));
      const waiting = msg.op === "ai.image" || msg.op === "ai.video";
      if (waiting && media++ === 0)
        mediaSince = Date.now();
      const answer = bridge.handle(msg.op, msg.req).then((body) => child.writeLine(JSON.stringify({ id: msg.id, body }))).finally(() => {
        if (waiting && --media === 0)
          mediaMs += Date.now() - mediaSince;
        pending.delete(answer);
      });
      pending.add(answer);
    }
    await Promise.allSettled([...pending]);
  } finally {
    clearInterval(timer);
    await child.closeInput();
  }
  const code = await child.status;
  const log = [...out, await child.stderr, ...timedOut ? [`The macro timed out (${limit} s)`] : []].filter(Boolean).join("\n");
  let results = null;
  try {
    results = JSON.parse(await host2.readTextFile(`${dir}/output/.aiws/results.json`));
  } catch {
    results = null;
  }
  if (timedOut)
    results = { error: `The macro timed out (${limit} s)` };
  return { source, results, log, code };
}
const RUN_EXEC_OPTIONS = [
  WORKSPACE_OPTION,
  RUN_OPTION,
  ATTEMPT_OPTION,
  { name: "dir", property: "dir", description: "The stage directory written by run-files (program/main.js, lib/, output/), under the current directory", type: "string", required: true }
];
const RUN_EXEC_INPUT = workspaceInput({ run_id: { type: "string", minLength: 1 }, attempt: { type: "integer", minimum: 1 }, dir: { type: "string", minLength: 1 } }, ["run_id", "attempt", "dir"]);
const runExecCommand = {
  verb: "run-exec",
  summary: "Debug an ordinary wish macro in a stage directory. Only the bridge can call the Zone. Use aiws macro trial or run for background commands.",
  description: "The macro gets no token and no environment. Use it to debug a macro; `run-program` runs it the same way and hands it in. API: the wish macro guide (src/frame/aiworkspace/aiws/README.md in buckyos).",
  options: RUN_EXEC_OPTIONS,
  inputSchema: RUN_EXEC_INPUT,
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "write" },
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws run-exec --workspace ws_abc --run run_xyz --attempt 1 --dir work"],
  handler: async (ctx, input) => {
    const run = await execMacro(ctx, input);
    const r = run.results ?? {};
    return { exit_code: run.code, error: r.error ?? null, error_code: r.error_code ?? null, ai: r.ai ?? null, declare: r.declare ?? null, log: run.log };
  }
};
const runProgramCommand = {
  verb: "run-program",
  summary: "Run the macro of a stage directory (as run-exec) and hand the run in: the source, its results, the files under output/ and its log; the service judges it against the contract",
  description: "While coding, the answer is what the model would read (previews, checks, manifest, problems); running a stored macro, a failure ends the run. Then `run-report --finished`.",
  options: RUN_EXEC_OPTIONS,
  inputSchema: RUN_EXEC_INPUT,
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "write" },
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws run-program --workspace ws_abc --run run_xyz --attempt 1 --dir work"],
  handler: async (ctx, input) => {
    const host2 = getHost();
    const dir = host2.path.resolve(ctx.cwd, requiredInputString(input, "dir"));
    const run = await execMacro(ctx, input);
    const files = {};
    const walk = async (rel) => {
      for (const entry of await host2.readDir(`${dir}/output${rel ? `/${rel}` : ""}`)) {
        const name = rel ? `${rel}/${entry.name}` : entry.name;
        if (name === ".aiws" || name.startsWith(".aiws/"))
          continue;
        if (entry.isDirectory)
          await walk(name);
        else {
          const bytes = await host2.readFile(`${dir}/output/${name}`);
          let text2 = null;
          try {
            text2 = bytes.includes(0) ? null : new TextDecoder("utf-8", { fatal: true }).decode(bytes);
          } catch {
            text2 = null;
          }
          files[`output/${name}`] = text2 ?? { base64: btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join("")) };
        }
      }
    };
    await walk("");
    return aiws(ctx, "proc.program", { workspace_id: requiredInputString(input, "workspace_id"), run_id: requiredInputString(input, "run_id"), attempt: input.attempt, source: run.source, results: run.results, log: run.log, files });
  }
};
const runStartCommand = {
  verb: "run-start",
  summary: "Start a wish run that you execute yourself (an analysis you work out in a conversation, coding, running): answers the run and its claim token; your AI resources pay",
  description: "Then `run-claim` with that token and work it like any run. An analysis is handed in with `run-tool --name submit_analysis` then `run-report --finished`, or `run-report --analysis-file`. Needs update on the wish.",
  options: [
    WORKSPACE_OPTION,
    { name: "wish", property: "wish_id", description: "The wish (its entity id)", type: "string", required: true },
    { name: "stage", property: "stage", description: "analyze | code | run (default analyze)", type: "string" }
  ],
  inputSchema: workspaceInput({ wish_id: { type: "string", minLength: 1 }, stage: { type: "string", enum: ["analyze", "code", "run"] } }, ["wish_id"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "write" },
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws run-start --workspace ws_abc --wish wish_q3 --stage analyze"],
  handler: (ctx, input) => aiws(ctx, "proc.start", {
    workspace_id: requiredInputString(input, "workspace_id"),
    program: "wish.xllm@1",
    idempotency_key: ctx.idempotencyKey ?? `cli-${ctx.traceId}`,
    params: { wish_id: requiredInputString(input, "wish_id"), stage: inputString(input, "stage") || "analyze", execution: { mode: "local" } }
  })
};
const runReportCommand = {
  verb: "run-report",
  summary: "End a claimed run: --finished after the stage is done (submit_analysis or finish accepted, or the stored macro handed in), an analysis made elsewhere, or a failure — with what your model loop used",
  description: "The service then checks the stage and writes it at once: an analysis its task contract, coding only the macro, a run its results; each stage adds a record to the wish's history, a failure too (and writes nothing else). Results always come from the macro (run-program). --model, --input-tokens, --output-tokens and --calls go into that record as they are: what the model turns of this stage used (leave them out when you called no model, as when you only ran the stored macro). A superseded attempt or a cancelled run gets RUN_REVOKED.",
  options: [
    WORKSPACE_OPTION,
    RUN_OPTION,
    ATTEMPT_OPTION,
    { name: "finished", property: "finished", description: "The stage is done: the service writes what it produced", type: "boolean" },
    { name: "analysis", property: "analysis", description: "Analysis JSON (analyze runs, wish.analysis.v3)", type: "string" },
    { name: "analysis-file", property: "analysis_file", description: "Path of a JSON file holding the analysis", type: "string" },
    { name: "summary", property: "summary", description: "One paragraph on what was done", type: "string" },
    { name: "warning", property: "warnings", description: "A warning for the user (repeatable)", type: "string" },
    { name: "error", property: "error", description: "Report a failure instead: its reason", type: "string" },
    { name: "model", property: "model", description: "The model that answered your last model turn (the stage's model when you cannot tell)", type: "string" },
    { name: "input-tokens", property: "input_tokens", description: "Input tokens of all your model turns in this stage", type: "integer" },
    { name: "output-tokens", property: "output_tokens", description: "Output tokens of all your model turns in this stage", type: "integer" },
    { name: "calls", property: "calls", description: "How many model turns this stage took", type: "integer" }
  ],
  inputSchema: workspaceInput({
    run_id: { type: "string", minLength: 1 },
    attempt: { type: "integer", minimum: 1 },
    finished: { type: "boolean" },
    analysis: { type: "string" },
    analysis_file: { type: "string" },
    summary: { type: "string" },
    warnings: { type: "string" },
    error: { type: "string" },
    model: { type: "string", minLength: 1 },
    input_tokens: { type: "integer", minimum: 0 },
    output_tokens: { type: "integer", minimum: 0 },
    calls: { type: "integer", minimum: 0 }
  }, ["run_id", "attempt"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "write" },
  asyncMode: "sync",
  requiresSession: true,
  examples: [
    "buckyos aiws run-report --workspace ws_abc --run run_xyz --attempt 1 --finished",
    "buckyos aiws run-report --workspace ws_abc --run run_xyz --attempt 1 --finished --model gpt-6-astra --input-tokens 12340 --output-tokens 1205 --calls 7",
    "buckyos aiws run-report --workspace ws_abc --run run_xyz --attempt 1 --analysis-file out/analysis.json",
    'buckyos aiws run-report --workspace ws_abc --run run_xyz --attempt 1 --error "the input table is empty"'
  ],
  handler: async (ctx, input) => {
    const params = { workspace_id: requiredInputString(input, "workspace_id"), run_id: requiredInputString(input, "run_id"), attempt: input.attempt };
    const error = inputString(input, "error");
    if (error) {
      params.error = { code: "EXECUTOR_FAILED", detail: error };
    } else if (input.finished === true) {
      params.finished = true;
    } else {
      params.analysis = await jsonInput(input, "analysis", "analysis_file", "an analysis");
    }
    const summary2 = inputString(input, "summary");
    if (summary2)
      params.summary = summary2;
    const warning = inputString(input, "warnings");
    if (warning)
      params.warnings = [warning];
    const usage2 = {};
    const model = inputString(input, "model");
    if (model)
      usage2.model = model;
    for (const key of ["input_tokens", "output_tokens", "calls"])
      if (typeof input[key] === "number")
        usage2[key] = input[key];
    if (Object.keys(usage2).length)
      params.usage = usage2;
    return aiws(ctx, "proc.report", params);
  }
};
const runRollbackCommand = {
  verb: "run-rollback",
  summary: "Roll a wish run back: what it wrote (its analysis, its macro or its results) returns to the stage's previous version; only the run whose record is current for its stage",
  description: "Results the run updated return to what they were before it (a person's edits it overwrote included), results it created go with their Blocks; a macro or an analysis returns to the one of the previous record. When what the run wrote was changed since, nothing is written: the answer is `status: needs_confirm` with what would be lost (`lost`, `hidden_lost`); run it again with --confirm to go ahead. Otherwise one Commit: `commit` and the `rollback` record added to the history. Another record than the current one: INVALID_OPERATION / NOT_CURRENT_RECORD. Needs update on the wish.",
  options: [WORKSPACE_OPTION, RUN_OPTION, { name: "confirm", property: "confirm", description: "Go ahead although the later changes listed by a first try are lost", type: "boolean" }],
  inputSchema: workspaceInput({ run_id: { type: "string", minLength: 1 }, confirm: { type: "boolean" } }, ["run_id"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "write" },
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws run-rollback --workspace ws_abc --run run_xyz", "buckyos aiws run-rollback --workspace ws_abc --run run_xyz --confirm"],
  handler: (ctx, input) => aiws(ctx, "proc.rollback", {
    workspace_id: requiredInputString(input, "workspace_id"),
    run_id: requiredInputString(input, "run_id"),
    ...input.confirm === true ? { confirm: true } : {}
  })
};
const MACRO_ACTIONS = ["list", "get", "commands", "grant", "publish", "open", "stop", "schedule", "trial", "run", "cancel", "resume", "retry-write"];
const RUN_ENDED = ["succeeded", "failed", "cancelled", "interrupted"];
const names = (text2) => (text2 ?? "").split(",").map((p) => p.trim()).filter(Boolean);
const macroCommand = {
  verb: "macro",
  summary: "Manage workspace command grants, publish a version of a background macro, preview and confirm runs, and inspect or recover operations",
  description: "commands lists the catalog, requests and grants. bucket.ls and task.get need only a service binding. external.run pins a device profile with Exec, program, argv, cwd, env and limits. file.copy separately binds both devices, paths and a byte limit. Legacy jobs cannot import files. The workspace owner uses grant to replace the complete list at a revision. publish freezes the source, Agent, resource bindings and limits. open allows members to run that version. trial previews the owner draft and run previews the published version. Review the response, then pass its --confirm-token and --yes without parameters to execute that exact preview. schedule requires an explicit owner grant and a command that allows background collection. Use resume to reconcile an interrupted operation or retry-write to apply its saved results.",
  positionals: [
    { name: "action", description: MACRO_ACTIONS.join(" | "), required: true },
    { name: "wish", description: `The wish holding the macro: ${PATH_HELP}`, required: false }
  ],
  options: [
    WORKSPACE_OPTION,
    { name: "grants", description: "grant: complete JSON array of command grants. [] revokes every grant", type: "string" },
    { name: "grants-file", property: "grants_file", description: "grant: file containing the complete grants array", type: "string" },
    { name: "revision", description: "Workspace revision from commands, required for grant and optional for publish or trial", type: "string" },
    { name: "draft-digest", property: "draft_digest", description: "publish, trial: reviewed source digest from get", type: "string" },
    { name: "limits", description: 'publish, trial: JSON limits such as {"max_concurrent":1}', type: "string" },
    { name: "agent", description: "publish, trial: the owner Agent matching the workspace grants", type: "string" },
    { name: "open-to", property: "open_to", description: "publish, open: everyone who may run it, comma-separated (a user id or @group), whoever is left out no longer may; nobody: only the owner", type: "string" },
    { name: "every", property: "every", description: "schedule: seconds between two runs, or off", type: "string" },
    { name: "params", property: "params", description: "run, trial, schedule: the macro's parameters as JSON", type: "string" },
    { name: "params-file", property: "params_file", description: "Path of a JSON file holding the parameters", type: "string" },
    { name: "confirm-token", property: "confirm_token", description: "run, trial: the exact confirm_token returned by the preview", type: "string", secret: true },
    { name: "yes", description: "run, trial: start the reviewed preview with --confirm-token", type: "boolean" },
    { name: "no-wait", property: "no_wait", description: "run: do not wait for the end", type: "boolean" },
    { name: "run", property: "run_id", description: "cancel, resume, retry-write: the run (run_…)", type: "string" },
    { name: "overwrite", property: "overwrite", description: "retry-write: replace rows that were changed since the run read them", type: "boolean" }
  ],
  inputSchema: workspaceInput({
    action: { type: "string", enum: MACRO_ACTIONS },
    wish: { type: "string" },
    grants: { type: "string" },
    grants_file: { type: "string" },
    revision: { type: "string" },
    draft_digest: { type: "string" },
    limits: { type: "string" },
    agent: { type: "string" },
    open_to: { type: "string" },
    every: { type: "string" },
    params: { type: "string" },
    params_file: { type: "string" },
    confirm_token: { type: "string", secret: true },
    yes: { type: "boolean" },
    no_wait: { type: "boolean" },
    run_id: { type: "string" },
    overwrite: { type: "boolean" }
  }, ["action"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: [
    "buckyos aiws macro commands --workspace ws_abc",
    "buckyos aiws macro grant --workspace ws_abc --revision rev_1 --grants-file grants.json",
    "buckyos aiws macro publish /surfaces/reports/list --open-to @developers --workspace ws_abc",
    "buckyos aiws macro run /surfaces/reports/list --workspace ws_abc",
    "buckyos aiws macro run /surfaces/reports/list --confirm-token cf_1 --yes --workspace ws_abc",
    "buckyos aiws macro schedule /surfaces/issues/sync --every 900 --workspace ws_abc"
  ],
  handler: async (ctx, input) => {
    const workspace_id = requiredInputString(input, "workspace_id");
    const action = requiredInputString(input, "action");
    if (action === "list" || action === "commands")
      return aiws(ctx, "macro." + action, { workspace_id });
    if (action === "grant") {
      const revision = requiredInputString(input, "revision");
      const grants = await jsonInput(input, "grants", "grants_file", "workspace command grants");
      if (!Array.isArray(grants))
        throw new UsageError("AIWS_USAGE", "grants must be a JSON array");
      return aiws(ctx, "macro.grant", { workspace_id, revision, grants });
    }
    if (action === "cancel" || action === "resume" || action === "retry-write") {
      const run = { workspace_id, run_id: requiredInputString(input, "run_id") };
      if (action === "cancel")
        return aiws(ctx, "proc.cancel", run);
      if (action === "resume")
        return aiws(ctx, "proc.resume", run);
      return aiws(ctx, "proc.retry_write", { ...run, ...input.overwrite === true ? { overwrite: true } : {} });
    }
    const wish_id = await entityIdOf(ctx, workspace_id, requiredInputString(input, "wish"));
    const base = { workspace_id, wish_id };
    if (action === "get")
      return aiws(ctx, "macro.get", base);
    if (action === "stop")
      return aiws(ctx, "macro.stop", base);
    const open_to = inputString(input, "open_to");
    const subjects = open_to === "nobody" ? [] : names(open_to);
    if (action === "open") {
      const [newest] = (await aiws(ctx, "macro.get", base)).versions ?? [];
      if (!newest?.release_id)
        throw new ToolError("AIWS_MACRO_NOT_PUBLISHED", "no version of this macro is published");
      return aiws(ctx, "macro.open", { workspace_id, release_id: newest.release_id, subjects });
    }
    const review = {
      ...given(input, { agent: "agent", revision: "revision", draft_digest: "draft_digest" }),
      ...input.limits ? { limits: jsonArg(requiredInputString(input, "limits"), "--limits") } : {}
    };
    if (action === "publish") {
      return aiws(ctx, "macro.publish", { ...base, ...review, ...open_to ? { open: true, subjects } : {} });
    }
    const confirm_token = inputString(input, "confirm_token");
    if (!confirm_token) {
      if (input.yes === true || ctx.confirmed)
        throw new UsageError("AIWS_USAGE", "preview first and pass --confirm-token with --yes");
      const asked = {
        ...base,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...input.params || input.params_file ? { params: await jsonInput(input, "params", "params_file", "parameters") } : {}
      };
      if (action === "schedule") {
        const every = requiredInputString(input, "every");
        if (every === "off")
          return aiws(ctx, "macro.schedule", base);
        if (!/^\d+$/.test(every))
          throw new UsageError("AIWS_USAGE", "--every: seconds, or off");
        return aiws(ctx, "macro.schedule", { ...asked, every_secs: Number(every) });
      }
      return aiws(ctx, "macro.prepare", { ...asked, ...action === "trial" ? { trial: review } : {} });
    }
    if (!["run", "trial"].includes(action) || !(input.yes === true || ctx.confirmed) || input.params !== void 0 || input.params_file !== void 0 || Object.keys(review).length) {
      throw new UsageError("AIWS_USAGE", "use run or trial with --confirm-token and --yes, without changing the preview");
    }
    const started = await aiws(ctx, "proc.start", {
      workspace_id,
      program: "wish.xllm@1",
      idempotency_key: ctx.idempotencyKey ?? `cli-${ctx.traceId}`,
      params: { wish_id, stage: "run", execution: { mode: "delegated", confirm_token } }
    });
    if (input.no_wait === true)
      return started;
    for (; ; ) {
      const run = await aiws(ctx, "proc.get", { workspace_id, run_id: started.run_id });
      if (RUN_ENDED.includes(String(run.state)))
        return run;
      await new Promise((resolve2) => setTimeout(resolve2, 2e3));
      ctx.signal?.throwIfAborted();
    }
  }
};
const controlsCommand = {
  verb: "controls",
  summary: "Block-controls a canvas offers: `list` (kind, what it is, when to use it), `describe <kind>` (the full self-description to follow)",
  positionals: [{ name: "action", description: "list | describe", required: true }, { name: "kind", description: "Control kind for describe, e.g. mindmap", required: false }],
  options: [],
  inputSchema: { type: "object", properties: { action: { type: "string", enum: ["list", "describe"] }, kind: { type: "string" } }, required: ["action"], additionalProperties: false },
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "read" },
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws controls list", "buckyos aiws controls describe mindmap"],
  handler: (ctx, input) => {
    const action = requiredInputString(input, "action");
    if (action === "list")
      return aiws(ctx, "control.list", {});
    if (action !== "describe")
      throw new UsageError("AIWS_USAGE", "controls: list or describe <kind>");
    return aiws(ctx, "control.describe", { kind: requiredInputString(input, "kind") });
  }
};
function exchangeFormat(explicit, file) {
  if (explicit)
    return explicit;
  return /\.(opml|xml)$/i.test(file) ? "opml" : "markdown";
}
const importCommand = {
  verb: "import",
  summary: "Create a Block-control from an exchange file: a mind map from a Markdown outline (nested list) or OPML",
  positionals: [{ name: "file", description: "Local file (.md / .opml)", required: true }],
  options: [
    WORKSPACE_OPTION,
    { name: "parent", property: "parent_id", description: "Surface (or group) id to put the control on", type: "string", required: true },
    { name: "kind", property: "kind", description: "Control kind (default mindmap)", type: "string" },
    { name: "format", property: "format", description: "markdown | opml (default: by the file extension)", type: "string", enum: ["markdown", "opml"] },
    { name: "at", property: "at", description: "x,y on a free canvas: where the first root goes", type: "string" },
    { name: "title", property: "title", description: "Title of the control (default: the single root, or the OPML title)", type: "string" }
  ],
  inputSchema: workspaceInput({ file: { type: "string", minLength: 1 }, parent_id: { type: "string", minLength: 1 }, kind: { type: "string" }, format: { type: "string" }, at: { type: "string" }, title: { type: "string" } }, ["file", "parent_id"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "write" },
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws import plan.md --workspace ws_abc --parent sf_main --at 100,80", "buckyos aiws import ideas.opml --workspace ws_abc --parent sf_main"],
  handler: async (ctx, input) => {
    const file = requiredInputString(input, "file");
    const params = {
      workspace_id: requiredInputString(input, "workspace_id"),
      parent_id: requiredInputString(input, "parent_id"),
      kind: inputString(input, "kind") ?? "mindmap",
      format: exchangeFormat(inputString(input, "format"), file),
      text: await getHost().readTextFile(file)
    };
    const at = inputString(input, "at");
    if (at) {
      const [x, y] = at.split(",").map(Number);
      if (!Number.isFinite(x) || !Number.isFinite(y))
        throw new UsageError("AIWS_USAGE", "--at is x,y");
      params.at = { x, y };
    }
    const title = inputString(input, "title");
    if (title)
      params.title = title;
    return aiws(ctx, "control.import", params);
  }
};
const exportCommand = {
  verb: "export",
  summary: "A Block-control in an exchange format: a mind map as a Markdown outline or OPML",
  positionals: [{ name: "entity_id", description: "The control (container) id", required: true }],
  options: [
    WORKSPACE_OPTION,
    { name: "format", property: "format", description: "markdown (default) | opml", type: "string", enum: ["markdown", "opml"] },
    { name: "out", property: "out", description: "Write the text to this file instead of answering it", type: "string" }
  ],
  inputSchema: workspaceInput({ entity_id: { type: "string", minLength: 1 }, format: { type: "string" }, out: { type: "string" } }, ["entity_id"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "read" },
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws export mm_plan --workspace ws_abc", "buckyos aiws export mm_plan --workspace ws_abc --format opml --out plan.opml"],
  handler: async (ctx, input) => {
    const result = await aiws(ctx, "control.export", { workspace_id: requiredInputString(input, "workspace_id"), entity_id: requiredInputString(input, "entity_id"), format: inputString(input, "format") ?? "markdown" });
    const out = inputString(input, "out");
    if (!out)
      return result;
    await getHost().writeTextFile(out, String(result.text ?? ""));
    return { ok: true, format: result.format, kind: result.kind, path: out };
  }
};
async function sessionToken(ctx) {
  const session = ctx.session;
  if (!session)
    throw new ToolError("AUTH_REQUIRED", "authenticated session is required", EXIT_AUTH);
  return (await session.ensureValid()).token;
}
async function openHome(ctx) {
  const session = ctx.session;
  if (!session)
    throw new ToolError("AUTH_REQUIRED", "authenticated session is required", EXIT_AUTH);
  const nfsp = new NfspClient({ baseUrl: gatewayOrigin$2(ctx.connection.endpoint), sessionToken: async () => (await session.ensureValid()).token });
  await nfsp.hello(["cli"]);
  return nfsp;
}
function extRpc(ctx) {
  return {
    extBuild: (workspace_id, params) => aiws(ctx, "ext.build", { workspace_id, ...params }),
    extExport: (workspace_id, entity_ids, purpose = "package") => aiws(ctx, "ext.export", { workspace_id, entity_ids, purpose })
  };
}
function assetFetcher(ctx) {
  return async (workspaceId, objId) => {
    const response = await fetch(`${gatewayOrigin$2(ctx.connection.endpoint)}/kapi/aiworkspace/asset/${encodeURIComponent(workspaceId)}/${encodeURIComponent(objId)}`, {
      headers: { Authorization: `Bearer ${await sessionToken(ctx)}` },
      signal: ctx.signal
    });
    if (!response.ok)
      throw new ToolError("AIWS_ASSET_UNAVAILABLE", `asset ${objId}: HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  };
}
async function sourceErrors(run) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AiwsSourceError)
      throw new ToolError("BUILD_FAILED", `BUILD_FAILED: ${error.message}`, void 0, false, { data: { diagnostics: error.diagnostics } });
    throw error;
  }
}
function list(input, key) {
  return requiredInputString(input, key).split(",").map((s) => s.trim()).filter(Boolean);
}
const IDENT = /^did:[a-z0-9]+:[^/#\s]+#[a-z0-9][a-z0-9._-]{0,63}$/;
async function jsonArgument(ctx, flag, text2) {
  try {
    return JSON.parse(text2.trim().startsWith("{") ? text2 : await getHost().readTextFile(getHost().path.resolve(ctx.cwd, text2)));
  } catch (error) {
    throw new UsageError("AIWS_USAGE", `--${flag} ${text2}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
async function migrationsFile(ctx, path, controls) {
  const value = await jsonArgument(ctx, "migrations", path);
  const shape = `--migrations ${path}: { "<author_did>#<name>": [{ from, to?, config?, bindings?, slots?, events? }] }`;
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new UsageError("AIWS_USAGE", shape);
  for (const [ident, steps] of Object.entries(value)) {
    const control = controls.find((c) => c.ident === ident);
    if (!control)
      throw new UsageError("AIWS_USAGE", `--migrations: ${ident} is not a control of this export`);
    if (!Array.isArray(steps) || steps.some((m) => !m || typeof m !== "object" || Array.isArray(m) || typeof m.from !== "number" || Object.keys(m).some((k) => !["from", "to", "config", "bindings", "slots", "events"].includes(k)))) {
      throw new UsageError("AIWS_USAGE", `${shape} (at ${ident})`);
    }
    control.migrations = steps.map((m) => ({ to: control.version, ...m }));
  }
}
async function migrationFile(ctx, path) {
  const host2 = getHost();
  let value;
  try {
    value = JSON.parse(await host2.readTextFile(host2.path.resolve(ctx.cwd, path)));
  } catch (error) {
    throw new UsageError("AIWS_USAGE", `--migration ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const shape = `--migration ${path}: { "<author_did>#<name>": { config?, bindings?, slots?, events? } }`;
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new UsageError("AIWS_USAGE", shape);
  for (const [ident, m] of Object.entries(value)) {
    if (!IDENT.test(ident) || !m || typeof m !== "object" || Array.isArray(m) || Object.keys(m).some((k) => !["config", "bindings", "slots", "events"].includes(k))) {
      throw new UsageError("AIWS_USAGE", `${shape} (at ${ident})`);
    }
  }
  return value;
}
const LOCAL_STATE = ".aiws-build.json";
async function isLocalDir(path) {
  try {
    return (await getHost().stat(path)).isDirectory;
  } catch {
    return false;
  }
}
async function localFiles(dir) {
  const host2 = getHost();
  const files = [];
  const problems = [];
  const walk = async (folder, prefix, depth) => {
    for (const entry of await host2.readDir(folder)) {
      if (entry.name.startsWith("."))
        continue;
      const name = `${prefix}${entry.name}`;
      if (entry.isDirectory) {
        if (depth >= 8)
          problems.push({ file: name, severity: "error", message: "sub-folders nest at most 8 levels" });
        else
          await walk(host2.path.join(folder, entry.name), `${name}/`, depth + 1);
      } else if (entry.isFile)
        files.push({ name, bytes: await host2.readFile(host2.path.join(folder, entry.name)) });
      else
        problems.push({ file: name, severity: "error", message: "only files and folders belong to a control source" });
    }
  };
  await walk(dir, "", 0);
  if (files.length === 0)
    problems.push({ file: "", severity: "error", message: `${dir} holds no files` });
  if (problems.length > 0)
    throw new ToolError("BUILD_FAILED", `BUILD_FAILED: ${problems.map((p) => `${p.file}: ${p.message}`).join("; ")}`, void 0, false, { data: { diagnostics: problems } });
  return files.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}
function sourceUploader(ctx) {
  return async (name, bytes) => {
    const bucket = `user/aiworkspace/${ctx.principal.id}/exports`;
    const key = `aiws-src/${Date.now()}-${name.replaceAll("/", "_")}`;
    const url = `${gatewayOrigin$2(ctx.connection.endpoint)}/bucket/v1/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;
    const response = await fetch(url, { method: "PUT", headers: { Authorization: `Bearer ${await sessionToken(ctx)}` }, body: new Blob([bytes]), signal: ctx.signal });
    if (!response.ok)
      throw new ToolError("AIWS_UPLOAD_FAILED", `upload of ${name}: HTTP ${response.status} ${await response.text().catch(() => "")}`);
    const put = await response.json();
    if (!put.obj_id)
      throw new ToolError("AIWS_UPLOAD_FAILED", `upload of ${name}: the bucket answered no obj_id`);
    return put.obj_id;
  };
}
async function localState(dir) {
  try {
    return JSON.parse(await getHost().readTextFile(getHost().path.join(dir, LOCAL_STATE)));
  } catch {
    return null;
  }
}
async function buildLocal(ctx, ws, dir, opts) {
  const state = await localState(dir);
  const result = await aiws(ctx, "ext.build", {
    workspace_id: ws,
    files: await sourceErrors(async () => packBuildFiles(await localFiles(dir), sourceUploader(ctx))),
    ...opts.folderId ? { folder_id: opts.folderId } : {},
    ...opts.idSeed ? { id_seed: opts.idSeed } : {},
    ...state && state.workspace_id === ws ? { expect: { def_rev: state.def_rev, dir_rev: state.dir_rev } } : {},
    ...opts.force ? { force: true } : {},
    ...opts.dryRun ? { dry_run: true } : {},
    ...opts.migration ? { migration: opts.migration } : {}
  });
  if (!opts.dryRun && typeof result.def_entity_id === "string" && typeof result.def_rev === "number") {
    await getHost().writeTextFile(getHost().path.join(dir, LOCAL_STATE), `${JSON.stringify({ workspace_id: ws, def_entity_id: result.def_entity_id, def_rev: result.def_rev, dir_rev: result.dir_rev ?? 0, ident: result.ident, at: (/* @__PURE__ */ new Date()).toISOString() }, null, 2)}
`);
  }
  return result;
}
const buildCommand = {
  verb: "build",
  summary: "Build a control from its source folder (local, or in the Zone; component.json + files) into a Workspace; instances update, a failure commits nothing",
  description: 'The folder is a local folder (when it exists here; its files are sent inline, and past 4 MiB per build the largest are uploaded to your exports bucket and sent by reference) or a Zone path (e.g. /home/alice/AI Workspace/Demo/controls/kpi-card; --zone-path forces it); sub-folders are part of the source (file names are relative paths). The base of the last build or pull is kept in its .aiws-build.json; building over a newer Workspace version is refused (pull first, or --force). --watch rebuilds on every change until interrupted, where the Zone reports changes of files; elsewhere it is refused with UNSUPPORTED and builds nothing: run the command again after each change. A build that narrows what instances rely on (a binding renamed, a slot moved, an event dropped) takes --migration, a JSON file { "<author_did>#<name>": Migration } (as ext-upgrade).',
  positionals: [{ name: "dir", description: "Local folder, or Zone path of the control source folder", required: true }],
  options: [
    WORKSPACE_OPTION,
    { name: "id-seed", property: "id_seed", description: "Stable identifier seed for reproducible package builds", type: "string" },
    { name: "folder", property: "folder_id", description: "Data folder for the definition (default: data/extensions)", type: "string" },
    { name: "watch", property: "watch", description: "Rebuild whenever the folder changes", type: "boolean" },
    { name: "dry-run", property: "dry_run", description: "Check only: diagnostics, nothing committed", type: "boolean" },
    { name: "force", property: "force", description: "Build over whatever the Workspace holds now", type: "boolean" },
    { name: "zone-path", property: "zone_path", description: "Treat the folder as a Zone path even if a local folder has that name", type: "boolean" },
    { name: "migration", property: "migration", description: 'JSON file { "<author_did>#<name>": Migration } rewriting the instances of a build that narrows the contract', type: "string" }
  ],
  inputSchema: workspaceInput({ dir: { type: "string", minLength: 1 }, folder_id: { type: "string" }, id_seed: { type: "string", minLength: 1 }, watch: { type: "boolean" }, dry_run: { type: "boolean" }, force: { type: "boolean" }, zone_path: { type: "boolean" }, migration: { type: "string" } }, ["dir"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "write" },
  asyncMode: "sync",
  requiresSession: true,
  examples: ['buckyos aiws build "/home/alice/AI Workspace/Demo/controls/kpi-card" --workspace ws_abc', 'buckyos aiws build "/home/alice/AI Workspace/Demo/controls/kpi-card" --workspace ws_abc --watch'],
  handler: async (ctx, input) => {
    const ws = requiredInputString(input, "workspace_id");
    const dir = requiredInputString(input, "dir");
    const migration = inputString(input, "migration");
    const opts = { folderId: inputString(input, "folder_id"), idSeed: inputString(input, "id_seed"), force: input.force === true, dryRun: input.dry_run === true, upload: sourceUploader(ctx), ...migration ? { migration: await migrationFile(ctx, migration) } : {} };
    if (input.zone_path !== true && await isLocalDir(getHost().path.resolve(ctx.cwd, dir))) {
      const local = getHost().path.resolve(ctx.cwd, dir);
      if (input.watch === true)
        throw new UsageError("AIWS_USAGE", "--watch follows a Zone folder; rebuild a local folder yourself");
      return buildLocal(ctx, ws, local, opts);
    }
    const nfsp = await openHome(ctx);
    if (input.watch !== true)
      return sourceErrors(() => buildControl(extRpc(ctx), nfsp, ws, dir, opts));
    let builds = 0;
    let failures = 0;
    await watchControl(nfsp, dir, async () => {
      try {
        const r = await sourceErrors(() => buildControl(extRpc(ctx), nfsp, ws, dir, opts));
        builds++;
        await ctx.io.stderr(`built ${r.ident} v${r.version ?? "?"} (${r.unchanged ? "unchanged" : r.status})
`);
      } catch (error) {
        failures++;
        const diagnostics = error instanceof ToolError ? error.details.data?.diagnostics : void 0;
        await ctx.io.stderr(`build failed: ${error instanceof Error ? error.message : String(error)}
${diagnostics ? `${JSON.stringify(diagnostics, null, 2)}
` : ""}`);
      }
    }, { signal: ctx.signal }).catch((error) => {
      if (!(error instanceof NfspError) || error.code !== "UNSUPPORTED")
        throw error;
      throw new ToolError("UNSUPPORTED", "this Zone does not report file changes, so --watch cannot rebuild on its own; run the same command without --watch after each change", void 0, false, { data: { builds, failures } });
    });
    return { ok: true, watched: dir, builds, failures };
  }
};
const pullCommand = {
  verb: "pull",
  summary: "Write a control definition’s Workspace snapshot into a folder — a Zone path (default) or a local one (--local) — as the base of the next build",
  positionals: [{ name: "def", description: "Definition (buckyos.block-def) id", required: true }],
  options: [WORKSPACE_OPTION, { name: "out", property: "out", description: "Folder to write (created)", type: "string", required: true }, { name: "local", property: "local", description: "Write into a local folder instead of the Zone", type: "boolean" }],
  inputSchema: workspaceInput({ def: { type: "string", minLength: 1 }, out: { type: "string", minLength: 1 }, local: { type: "boolean" } }, ["def", "out"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "write" },
  asyncMode: "sync",
  requiresSession: true,
  examples: ['buckyos aiws pull def_abc --workspace ws_abc --out "/home/alice/AI Workspace/Demo/controls/kpi-card"'],
  handler: async (ctx, input) => {
    if (input.local === true) {
      const ws = requiredInputString(input, "workspace_id");
      const host2 = getHost();
      const out = host2.path.resolve(ctx.cwd, requiredInputString(input, "out"));
      const r2 = await aiws(ctx, "ext.export", { workspace_id: ws, entity_ids: [requiredInputString(input, "def")], purpose: "pull" });
      const control = expectObject$4(r2.controls[0], "ext.export.controls[0]");
      await host2.mkdir(out, { recursive: true });
      const fetchAsset = assetFetcher(ctx);
      const files = [];
      for (const f of control.files) {
        const target = host2.path.join(out, ...f.name.split("/"));
        await host2.mkdir(host2.path.dirname(target), { recursive: true });
        if (f.text !== void 0)
          await host2.writeTextFile(target, f.text);
        else
          await host2.writeFile(target, await fetchAsset(ws, String(f.obj_id)));
        files.push(f.name);
      }
      await host2.writeTextFile(host2.path.join(out, LOCAL_STATE), `${JSON.stringify({ workspace_id: ws, def_entity_id: control.entity_id, def_rev: control.def_rev, dir_rev: control.dir_rev, ident: control.ident, at: (/* @__PURE__ */ new Date()).toISOString() }, null, 2)}
`);
      return { ok: true, out, files };
    }
    const nfsp = await openHome(ctx);
    const r = await pullControl(extRpc(ctx), nfsp, requiredInputString(input, "workspace_id"), requiredInputString(input, "def"), requiredInputString(input, "out"), assetFetcher(ctx));
    return { ok: true, out: requiredInputString(input, "out"), ...r };
  }
};
async function pikgVerb(ctx, verb, input) {
  const command2 = createPikgModule().commands.find((c) => c.verb === verb);
  if (!command2)
    throw new ToolError("INTERNAL", `pikg ${verb} is missing`);
  return expectObject$4(await command2.handler(ctx, input), `pikg ${verb}`);
}
async function uploadPackage(ctx, path) {
  const bucket_id = `user/aiworkspace/${String((await aiws(ctx, "ext.list_library", {})).owner)}/exports`;
  const key = `aiws/${Date.now()}-${getHost().path.basename(path)}`;
  const bytes = await getHost().readFile(path);
  if (bytes.byteLength > 32 * 1024 * 1024)
    throw new UsageError("FILE_TOO_LARGE", "a control package installed from the CLI is limited to 32 MiB");
  const url = `${gatewayOrigin$2(ctx.connection.endpoint)}/bucket/v1/${bucket_id}/${key.split("/").map(encodeURIComponent).join("/")}`;
  const response = await fetch(url, { method: "PUT", headers: { Authorization: `Bearer ${await sessionToken(ctx)}` }, body: new Blob([bytes]), signal: ctx.signal });
  if (!response.ok)
    throw new ToolError("AIWS_UPLOAD_FAILED", `upload of ${path}: HTTP ${response.status} ${await response.text().catch(() => "")}`);
  return { bucket_id, key };
}
const PACKAGE_INPUT = { name: { type: "string" }, version: { type: "string" }, owner: { type: "string" }, pikg: { type: "boolean" }, install: { type: "boolean" } };
function packageOptions(nameDefault) {
  return [
    { name: "name", property: "name", description: `Package name (default: ${nameDefault})`, type: "string" },
    { name: "version", property: "version", description: "Package version (default 0.1.0)", type: "string" },
    { name: "owner", property: "owner", description: "Owner DID of the package (default did:bns:<you>)", type: "string" },
    { name: "pikg", property: "pikg", description: "Also pack the bundle as an aiws PIKG (installed with `library install` by an administrator or an administrator’s Agent, or with the system installer)", type: "boolean" },
    { name: "install", property: "install", description: "Also save it straight into your AI Workspace library (an Agent: its owner's); no package file involved", type: "boolean" }
  ];
}
const fromBase64 = (text2) => Uint8Array.from(atob(text2), (c) => c.charCodeAt(0));
async function writeBundle(out, files) {
  const host2 = getHost();
  const root = host2.path.join(out, "aiws");
  await host2.remove(root, { recursive: true }).catch(() => void 0);
  for (const [path, bytes] of files) {
    const target = host2.path.join(root, path);
    await host2.mkdir(host2.path.dirname(target), { recursive: true });
    await host2.writeFile(target, bytes);
  }
  return root;
}
async function packBundle(ctx, input, out, defaultName, result, from) {
  const host2 = getHost();
  const name = inputString(input, "name") ?? defaultName;
  const owner = inputString(input, "owner") ?? `did:bns:${ctx.principal.id}`;
  const version = inputString(input, "version") ?? "0.1.0";
  if (input.install === true)
    result.install = await aiws(ctx, "ext.install", { from, package: { name, version } });
  if (input.pikg !== true)
    return result;
  const appJson = host2.path.join(out, "dapp_meta", "app.json");
  const existing = await host2.readTextFile(appJson).then((t) => JSON.parse(t)).catch(() => null);
  if (!existing) {
    await pikgVerb(ctx, "init", { project_dir: out, name, owner, kind: "aiws-controls", source: "./aiws", version });
  } else if (inputString(input, "version") && existing.version !== version) {
    await host2.writeTextFile(appJson, `${JSON.stringify({ ...existing, version }, null, 2)}
`);
    const pikgJson = host2.path.join(out, "dapp_meta", "pikg.json");
    const meta = JSON.parse(await host2.readTextFile(pikgJson));
    await host2.writeTextFile(pikgJson, `${JSON.stringify({ ...meta, pikg_file: `${existing.name}-${version}.pikg` }, null, 2)}
`);
  }
  await pikgVerb(ctx, "build", { meta_dir: host2.path.join(out, "dapp_meta") });
  const packed = await pikgVerb(ctx, "pack", { dist_dir: host2.path.join(out, "dapp_dist") });
  result.pikg = String(packed.pikg_path);
  return result;
}
const controlSummary = (controls) => controls.map((c) => ({ ident: c.ident, kind: c.kind, version: c.version, digest: c.digest }));
const extExportCommand = {
  verb: "ext-export",
  summary: "Export Workspace controls as a bundle in a local folder; optionally save them into your library, or pack them as an aiws PIKG",
  description: "Writes <out>/aiws/ (aiws-manifest.json + controls/<dir>/). --migrations puts each control's migrations from older versions into the manifest. --install also saves the controls straight into your library (ext.install from the Workspace; an Agent: its owner's); --pikg runs pikg init/build/pack in <out> (kind aiws-controls): a package file an administrator, or an administrator’s Agent below high risk, installs (`library install`, or the system installer).",
  positionals: [{ name: "defs", description: "Definition (or instance) ids, comma-separated", required: true }],
  options: [
    WORKSPACE_OPTION,
    { name: "out", property: "out", description: "Local folder to write into (created)", type: "string", required: true },
    { name: "migrations", property: "migrations", description: 'JSON file { "<author_did>#<name>": [{ from, to?, config?, bindings?, slots?, events? }] }: how instances of older versions move to this one, carried in the manifest (`ext.upgrade` applies them by default)', type: "string" },
    ...packageOptions("the first control’s")
  ],
  inputSchema: workspaceInput({ defs: { type: "string", minLength: 1 }, out: { type: "string", minLength: 1 }, migrations: { type: "string" }, ...PACKAGE_INPUT }, ["defs", "out"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "write" },
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws ext-export def_abc,def_xyz --workspace ws_abc --out ./kpi-pack --install"],
  handler: async (ctx, input) => {
    const out = getHost().path.resolve(ctx.cwd, requiredInputString(input, "out"));
    const bundle = await exportBundle(extRpc(ctx), requiredInputString(input, "workspace_id"), list(input, "defs"), assetFetcher(ctx));
    const migrations = inputString(input, "migrations");
    if (migrations) {
      await migrationsFile(ctx, migrations, bundle.manifest.controls);
      bundle.files.set(AIWS_MANIFEST_FILE, new TextEncoder().encode(`${JSON.stringify(bundle.manifest, null, 2)}
`));
    }
    const result = { ok: true, bundle: await writeBundle(out, bundle.files), controls: controlSummary(bundle.manifest.controls) };
    return packBundle(ctx, input, out, bundle.manifest.controls[0]?.name.replace(/[._]/g, "-") ?? "controls", result, { workspace_id: requiredInputString(input, "workspace_id"), entity_ids: list(input, "defs") });
  }
};
const extUpgradeCommand = {
  verb: "ext-upgrade",
  summary: "Upgrade controls a Workspace imported from your library to the version your library holds now (one Commit; instances keep their overrides and content)",
  description: 'Each definition is rebuilt from its package in your library (--pkg, or the package it was imported from), with what it builds on from the same package, dependencies first. A definition built locally since its import is refused (EXT_LOCAL_CHANGES; the error data lists the changed files) unless --force. A version that narrows what instances rely on takes the package’s own migration from the version the Workspace holds (its manifest’s `migrations`), or --migration, a JSON file { "<author_did>#<name>": Migration } keyed by identity (config / bindings { rename, drop, fill }, slots { rename, move }, events { rename, drop }); --dry-run answers what it would write on each instance. Across Zones: `aiws library bundle <pkg_id> --out <file>` in the Zone of the library, then `aiws ext-import --bundle <file> --upgrade` in the Zone of the Workspace.',
  positionals: [{ name: "defs", description: "Definition (buckyos.block-def) ids, comma-separated", required: true }],
  options: [
    WORKSPACE_OPTION,
    { name: "pkg", property: "pkg_id", description: "Library package to upgrade from (default: the one each definition was imported from)", type: "string" },
    { name: "migration", property: "migration", description: 'JSON file { "<author_did>#<name>": Migration } rewriting the instances of a narrowing version', type: "string" },
    { name: "dry-run", property: "dry_run", description: "Check only: the plan per instance, nothing committed", type: "boolean" },
    { name: "force", property: "force", description: "Upgrade over local changes (they are replaced)", type: "boolean" }
  ],
  inputSchema: workspaceInput({ defs: { type: "string", minLength: 1 }, pkg_id: { type: "string" }, migration: { type: "string" }, dry_run: { type: "boolean" }, force: { type: "boolean" } }, ["defs"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "write" },
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws ext-upgrade def_abc --workspace ws_abc --dry-run", "buckyos aiws ext-upgrade def_abc,def_xyz --workspace ws_abc --migration ./migration.json"],
  handler: async (ctx, input) => {
    const pkg = inputString(input, "pkg_id");
    const migration = inputString(input, "migration");
    return aiws(ctx, "ext.upgrade", {
      workspace_id: requiredInputString(input, "workspace_id"),
      items: list(input, "defs").map((def_entity_id) => ({ def_entity_id, ...pkg ? { pkg_id: pkg } : {} })),
      ...migration ? { migration: await migrationFile(ctx, migration) } : {},
      ...input.force === true ? { force: true } : {},
      ...input.dry_run === true ? { dry_run: true } : {},
      ...ctx.idempotencyKey ? { idempotency_key: ctx.idempotencyKey } : {}
    });
  }
};
const PACKAGE_SOURCES = ["zone_file", "upload", "message", "link", "cli", "shelf"];
async function packageAction(ctx, method, params, handOver) {
  try {
    return await aiws(ctx, method, params);
  } catch (error) {
    if (!(error instanceof ToolError))
      throw error;
    const at = error.message.indexOf("[install:");
    if (at < 0)
      throw error;
    const reason = /^\[install:([a-z_]+)\]/.exec(error.message.slice(at))?.[1];
    const data = error.details.data ?? {};
    const owner = typeof data.owner === "string" ? data.owner : "your owner";
    if (reason === "password_required") {
      const text2 = error.message.slice(at);
      const next = text2.includes("buckyos pikg sign") ? `if you packed it yourself, sign it (\`buckyos pikg sign <file.pikg> --as-agent\`) and install the signed file; if not, do not sign it: ${handOver(owner)}` : handOver(owner);
      throw new ToolError("PASSWORD_REQUIRED", `${text2} — ${next}`, EXIT_PERMISSION, false, error.details);
    }
    throw new ToolError("PERMISSION_DENIED", error.message.slice(at), EXIT_PERMISSION, false, error.details);
  }
}
const libraryCommand = {
  verb: "library",
  summary: "Your AI Workspace control library: `list` (each package with its version, origin, security and risk level, who approved it and the Agent that acted, each control with the identities it depends on, `deps`, and the package’s templates with their category), `install <file.pikg>` (an aiws package: a Zone administrator signed in with their private key, or an administrator’s Agent below high risk), `remove <pkg_id>`, `bundle <pkg_id> --out <file.json>` (the controls with their bytes, for `ext-import --bundle` in another Zone)",
  description: "An Agent has no library of its own: it uses its owner's (`owner` in the `list` answer), as the Workspaces it creates are its owner's — the owner's packages and templates are there for it, and the packages the product preinstalls (origin `system`, e.g. `paper.buckyos.bns.did`) are in every user's library. Installing a package file is a Zone administrator's: signed in here with their private key (`--identity <user>`), or, with a password, through the system installer (`buckyos app install <file.pikg>` or its dialog) — and a read-write Agent of an administrator installs one into its owner's library when the package is not high risk (`approved_by` the owner, `acting_agent` the Agent). Say where the file came from with --source (a message or a link makes an unsigned package with HTML controls high risk; for an Agent, a package nobody in the Zone signed counts as from outside whatever it says, so it signs what it packed with `buckyos pikg sign <file.pikg> --as-agent` first). A high-risk package fails with PASSWORD_REQUIRED and installs nothing: hand it to the owner, who confirms with their password. An Agent removes a package file only when it was recorded below high risk; entries saved from a Workspace are anyone's who may change the library. Versions follow the semantic version: the same version with other content and a lower version are refused (LIBRARY_PACKAGE_INVALID with data.version_rejection), a higher one is `upgraded`. A read-only Agent only lists.",
  positionals: [{ name: "action", description: "list | install | remove | bundle", required: true }, { name: "target", description: "install: local .pikg path; remove, bundle: package id", required: false }],
  options: [
    { name: "out", property: "out", description: "bundle: the JSON file to write", type: "string" },
    { name: "idents", property: "idents", description: "bundle: only these controls (and what they build on), comma-separated identities", type: "string" },
    { name: "source", property: "source", description: `install: where the file came from (${PACKAGE_SOURCES.join(" | ")}; default cli)`, type: "string" },
    { name: "referrer", property: "referrer", description: "install: who passed the file on (their DID), with --source message or link", type: "string" }
  ],
  inputSchema: { type: "object", properties: { action: { type: "string", enum: ["list", "install", "remove", "bundle"] }, target: { type: "string" }, out: { type: "string" }, idents: { type: "string" }, source: { type: "string", enum: PACKAGE_SOURCES }, referrer: { type: "string" } }, required: ["action"], additionalProperties: false },
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "write" },
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws library list", "buckyos aiws library install ./kpi-pack-0.1.0.pikg", "buckyos aiws library install ./clock-1.0.0.pikg --source message --referrer did:bns:carol", "buckyos aiws library remove kpi-pack.alice.bns.did", "buckyos aiws library bundle kpi-pack.alice.bns.did --out ./kpi-pack.bundle.json"],
  handler: async (ctx, input) => {
    const action = requiredInputString(input, "action");
    if (action === "list")
      return aiws(ctx, "ext.list_library", {});
    if (action === "remove") {
      const pkg_id = requiredInputString(input, "target");
      return packageAction(ctx, "ext.uninstall", { pkg_id }, (owner) => `nothing was removed. Ask ${owner} to remove ${pkg_id} themselves (AI Workspace › Extensions, or \`buckyos aiws library remove ${pkg_id}\` on their own command line).`);
    }
    if (action === "bundle") {
      const host2 = getHost();
      const out = host2.path.resolve(ctx.cwd, requiredInputString(input, "out"));
      const idents = inputString(input, "idents");
      const r = await aiws(ctx, "ext.library_bundle", { pkg_id: requiredInputString(input, "target"), ...idents ? { idents: list(input, "idents") } : {} });
      const controls = Array.isArray(r.controls) ? r.controls : [];
      await host2.writeTextFile(out, `${JSON.stringify({ pkg_id: r.pkg_id, controls }, null, 2)}
`);
      return { ok: true, out, pkg_id: r.pkg_id, controls: controls.map((c) => ({ ident: c.ident, version: c.version, digest: c.digest, deps: c.deps })) };
    }
    if (action !== "install")
      throw new UsageError("AIWS_USAGE", "library: list, install <file.pikg>, remove <pkg_id> or bundle <pkg_id> --out <file.json>");
    const path = getHost().path.resolve(ctx.cwd, requiredInputString(input, "target"));
    const kind = inputString(input, "source");
    const referrer = inputString(input, "referrer");
    if (referrer && !kind)
      throw new UsageError("AIWS_USAGE", "--referrer goes with --source (message or link)");
    const source = kind ? { source: { kind, ...referrer ? { referrer } : {} } } : {};
    return packageAction(
      ctx,
      "ext.install",
      { pikg: await uploadPackage(ctx, path), mode: "dev", ...source },
      (owner) => `nothing was installed; do not retry. Hand the package to ${owner}: put ${getHost().path.basename(path)} where they can open it (their Zone files) and ask them to install it — the system installer asks for their password — or to run \`buckyos app install <file>\` on their own command line.`
    );
  }
};
async function relayBundle(ctx, ws, controls, opts) {
  const pending = [...controls];
  const needed = new Set(controls.flatMap((c) => c.deps ?? []));
  const out = [];
  while (pending.length > 0) {
    const left = new Set(pending.map((c2) => c2.ident));
    const c = pending.splice(Math.max(0, pending.findIndex((p) => (p.deps ?? []).every((d) => !left.has(d) || d === p.ident))), 1)[0];
    try {
      const r = await aiws(ctx, "ext.build", {
        workspace_id: ws,
        files: await sourceErrors(() => packBuildFiles(c.files.map((f) => ({ name: f.name, bytes: fromBase64(f.base64) })), sourceUploader(ctx))),
        provenance: c.provenance,
        ...opts.folderId ? { folder_id: opts.folderId } : {},
        ...opts.upgrade ? { upgrade: true } : {},
        ...opts.migration?.[c.ident] ? { migration: { [c.ident]: opts.migration[c.ident] } } : {}
      });
      out.push({ ident: c.ident, def_entity_id: r.def_entity_id, action: r.action ?? r.status, version: r.version });
    } catch (error) {
      if (opts.upgrade || !needed.has(c.ident) || !(error instanceof ToolError) || error.details.sub_code !== "EXT_IDENT_EXISTS")
        throw error;
      out.push({ ident: c.ident, def_entity_id: error.details.data?.def_entity_id, action: "satisfied" });
    }
  }
  return out;
}
const extImportCommand = {
  verb: "ext-import",
  summary: "Bring controls of your library into a Workspace (one Commit): <pkg_id>#<ident>, comma-separated; what they build on (deps) comes along, dependencies first, and an identity the Workspace already has satisfies it. --bundle builds a library bundle of another Zone instead",
  description: 'Across Zones: `aiws library bundle <pkg_id> --out <file>` in the Zone of the library, then `aiws ext-import --bundle <file> --workspace <ws>` in the Zone of the Workspace: each control is built with its package provenance, dependencies first; a dependency the Workspace already holds is met by that definition. --upgrade (with --bundle) upgrades the identities the Workspace holds from another version, --migration naming a JSON file { "<author_did>#<name>": Migration } for a version that narrows what instances rely on. Upgrades from your library in the same Zone are `aiws ext-upgrade`.',
  positionals: [{ name: "items", description: "<pkg_id>#<author_did>#<name>[,…] (ext.list_library names them); not with --bundle", required: false }],
  options: [
    WORKSPACE_OPTION,
    { name: "folder", property: "folder_id", description: "Data folder for the definitions (default: data/extensions)", type: "string" },
    { name: "bundle", property: "bundle", description: "A library bundle file (`aiws library bundle`, any Zone) to build instead of items", type: "string" },
    { name: "upgrade", property: "upgrade", description: "With --bundle: upgrade identities the Workspace holds from another version", type: "boolean" },
    { name: "migration", property: "migration", description: 'With --upgrade: JSON file { "<author_did>#<name>": Migration }', type: "string" }
  ],
  inputSchema: workspaceInput({ items: { type: "string", minLength: 1 }, folder_id: { type: "string" }, bundle: { type: "string" }, upgrade: { type: "boolean" }, migration: { type: "string" } }),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "write" },
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws ext-import kpi-pack.alice.bns.did#did:bns:alice#kpi-card --workspace ws_abc", "buckyos aiws ext-import --bundle ./kpi-pack.bundle.json --workspace ws_abc --upgrade"],
  handler: async (ctx, input) => {
    const ws = requiredInputString(input, "workspace_id");
    const folder = inputString(input, "folder_id");
    const bundle = inputString(input, "bundle");
    const migration = inputString(input, "migration");
    if (migration && input.upgrade !== true)
      throw new UsageError("AIWS_USAGE", "--migration goes with --upgrade");
    if (!bundle) {
      if (input.upgrade === true)
        throw new UsageError("AIWS_USAGE", "--upgrade goes with --bundle (a library bundle of another Zone); upgrade what came from your own library with `aiws ext-upgrade`");
      const items = list(input, "items").map((item) => {
        const cut = item.indexOf("#");
        if (cut <= 0)
          throw new UsageError("AIWS_USAGE", `${item}: <pkg_id>#<ident>`);
        return { pkg_id: item.slice(0, cut), ident: item.slice(cut + 1) };
      });
      return aiws(ctx, "ext.import", { workspace_id: ws, items, ...folder ? { folder_id: folder } : {} });
    }
    if (inputString(input, "items"))
      throw new UsageError("AIWS_USAGE", "pass items or --bundle, not both");
    const host2 = getHost();
    const file = JSON.parse(await host2.readTextFile(host2.path.resolve(ctx.cwd, bundle)));
    if (!Array.isArray(file.controls) || file.controls.some((c) => !c || typeof c.ident !== "string" || !Array.isArray(c.files))) {
      throw new UsageError("AIWS_USAGE", `--bundle ${bundle}: not a library bundle ({ pkg_id, controls: [{ ident, provenance, files }] }, from \`aiws library bundle\`)`);
    }
    const controls = await relayBundle(ctx, ws, file.controls, { folderId: folder, upgrade: input.upgrade === true, ...migration ? { migration: await migrationFile(ctx, migration) } : {} });
    return { ok: true, controls };
  }
};
function createParams(text2, declared) {
  const out = {};
  for (const pair of text2.split(/,(?=\s*[^\s,=]+=)/).map((s) => s.trim()).filter(Boolean)) {
    const cut = pair.indexOf("=");
    const name = cut > 0 ? pair.slice(0, cut) : "";
    if (!Object.hasOwn(declared, name))
      throw new UsageError("AIWS_USAGE", `--param ${pair}: the template's params are ${Object.keys(declared).join(", ") || "(none)"}`);
    out[name] = typedValue(declared[name].type, pair.slice(cut + 1), `--param ${pair}`);
  }
  return out;
}
function exportParams(text2) {
  const out = {};
  for (const item of text2.split(",").map((s) => s.trim()).filter(Boolean)) {
    const [name, type, ...rest] = item.split(":");
    if (!name || !["string", "number", "boolean"].includes(type))
      throw new UsageError("AIWS_USAGE", `--param ${item}: <name>:<string | number | boolean>[:<default>]`);
    out[name] = { type, ...rest.length > 0 ? { default: typedValue(type, rest.join(":"), `--param ${item}`) } : {} };
  }
  return out;
}
function typedValue(type, raw, label) {
  if (type === "number") {
    const n = Number(raw);
    if (!raw.trim() || !Number.isFinite(n))
      throw new UsageError("AIWS_USAGE", `${label}: a number`);
    return n;
  }
  if (type === "boolean") {
    if (raw !== "true" && raw !== "false")
      throw new UsageError("AIWS_USAGE", `${label}: true or false`);
    return raw === "true";
  }
  return raw;
}
async function exportTemplate(ctx, input) {
  const ws = requiredInputString(input, "workspace_id");
  const id = requiredInputString(input, "id");
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id))
    throw new UsageError("AIWS_USAGE", `--id ${id}: [a-z0-9][a-z0-9-]{0,63}`);
  const description = inputString(input, "description");
  const param = inputString(input, "param");
  const category = inputString(input, "category");
  if (category && !TEMPLATE_CATEGORIES.includes(category))
    throw new UsageError("AIWS_USAGE", `--category ${category}: ${TEMPLATE_CATEGORIES.join(" | ")}`);
  const metaText = inputString(input, "meta");
  const meta = metaText ? await jsonArgument(ctx, "meta", metaText) : void 0;
  if (meta !== void 0 && (!meta || typeof meta !== "object" || Array.isArray(meta) || JSON.stringify(meta).length > 4096)) {
    throw new UsageError("AIWS_USAGE", "--meta: a JSON object of at most 4096 bytes (inline or a file)");
  }
  const sceneText = inputString(input, "scene");
  const scene = sceneText ? await jsonArgument(ctx, "scene", sceneText) : void 0;
  if (scene !== void 0 && (!scene || typeof scene !== "object" || Array.isArray(scene) || typeof scene.schema !== "string")) {
    throw new UsageError("AIWS_USAGE", "--scene: a JSON object { schema: <URL>, schema_obj_id?, wizard?, bindings? } (inline or a file)");
  }
  const schemaDocs = inputString(input, "schema_docs") ? await Promise.all(list(input, "schema_docs").map((f) => jsonArgument(ctx, "schema-docs", f))) : void 0;
  if (schemaDocs && !scene)
    throw new UsageError("AIWS_USAGE", "--schema-docs go with --scene");
  const template = {
    id,
    title: requiredInputString(input, "title"),
    ...description ? { description } : {},
    ...param ? { params: exportParams(param) } : {},
    ...inputString(input, "reset") ? { reset: { tables: list(input, "reset") } } : {},
    ...meta ? { meta } : {},
    category: category ?? "workspace",
    ...scene ? { data: scene } : {},
    ...schemaDocs ? { schemas: schemaDocs } : {}
  };
  const out = getHost().path.resolve(ctx.cwd, requiredInputString(input, "out"));
  const spec = { surfaces: list(input, "surfaces"), ...inputString(input, "data") ? { data: list(input, "data") } : {}, template };
  const r = await aiws(ctx, "ext.export_template", { workspace_id: ws, ...spec });
  const item = expectObject$4(r.template, "ext.export_template.template");
  const defs = (Array.isArray(r.controls) ? r.controls : []).map((c) => typeof c === "string" ? c : String(expectObject$4(c, "ext.export_template.controls[]").entity_id));
  const files = /* @__PURE__ */ new Map();
  let manifest = { manifest_version: AIWS_MANIFEST_VERSION, purpose: "aiws", host_api: {}, controls: [] };
  if (defs.length > 0) {
    const bundle = await exportBundle(extRpc(ctx), ws, defs, assetFetcher(ctx));
    for (const [path, bytes] of bundle.files)
      files.set(path, bytes);
    manifest = bundle.manifest;
  }
  const dir = templateDir(id);
  for (const f of Array.isArray(r.files) ? r.files : []) {
    const path = f.path.startsWith(dir) ? f.path : `${dir}${f.path}`;
    if (!isSourcePath(path))
      throw new ToolError("INVALID_SERVICE_RESPONSE", `ext.export_template: ${f.path} is not a file of the template`);
    files.set(path, fromBase64(f.base64));
  }
  manifest = { ...manifest, manifest_version: AIWS_MANIFEST_VERSION, workspace_templates: [item] };
  files.set(AIWS_MANIFEST_FILE, new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}
`));
  const result = {
    ok: true,
    bundle: await writeBundle(out, files),
    template: { id: item.id, title: item.title, category: item.category, digest: item.digest, requires: item.requires, ...item.data ? { data: item.data } : {} },
    controls: controlSummary(manifest.controls)
  };
  return packBundle(ctx, input, out, id, result, { workspace_id: ws, templates: [spec] });
}
const templateCommand = {
  verb: "template",
  summary: "Workspace templates include `migrate <pkg_id>#<template_id>` for previewing and applying updates, `list` (the templates of your library; --schema filters scene templates by the schema of their data), `schema <pkg_id>#<template_id>` (what a scene template's data is: its schema with every $ref expanded, the wizard's steps, the bindings), `create <pkg_id>#<template_id>` (a new Workspace from one: answers its workspace_id; --data hands a scene template its data; with --workspace --parent its canvases in a Workspace you have), `export` (Surfaces of a Workspace as a template bundle with the controls it needs; --install saves it into your library, --pikg packs it)",
  description: "migrate with --workspace previews the package migration. Apply the reviewed plan with the same --expect-digest, --expect-epoch and --expect-head-seq returned by the preview. create: --title names the new Workspace; --param k=v[,k=v…] sets the template’s params (typed as the template declares them; `template list` shows them; a comma not followed by `<name>=` stays in the value). Installing a template never creates a Workspace; each create makes an independent one. create --workspace <ws> --parent <path or id> puts the template’s canvases with their Blocks, content and the controls they need into that Workspace under the parent (/surfaces or a canvas folder) in one Commit, --title naming the first canvas: ids are remapped from --seed (default: --idempotency-key, else a new one), so the same seed again makes nothing and answers what that first time made, by the version it was made from (`created: false`). It answers root_id (the first canvas), roots, ids (the template’s entity ids → the new ones: find a Block the template names, e.g. `ids.lead`), created, version (of the package it was made from), trusted_html (false: the HTML controls it brought run only once a manager trusts them — the package’s risk level is not low and you do not manage them), path and, when the Workspace has a public origin, url (the canvas’s page). A template’s category decides the form: workspace → a new Workspace only, canvas and paper → --workspace only. A scene template (list shows `data: { schema, title }`) is made from data: `template schema <ref>` prints the JSON Schema of that data (every $ref expanded) with the wizard’s steps and the bindings; `template create <ref> --data <file|->` hands the whole JSON over — checked here first (every missing or invalid item by its JSON Pointer, non-zero exit, nothing created), then by the service, which puts it into the new Workspace mechanically (people into a group, rows into tables, {{data:/pointer}} placeholders) and keeps it as `template_data`; no wish runs. list --schema <URL> keeps the templates whose data is that schema (`…/conference/v*` matches every version). export: --workspace, --surfaces s1,s2, --id and --title are required; --category (default workspace), --meta, --data e1,e2 carries data entities along, --param name:type[:default][,…] (type string | number | boolean) declares what a creator fills into {{params.<name>}}, --reset t1,t2 names tables a new Workspace starts without rows, --scene <JSON|file> makes it a scene template ({ schema, wizard?, bindings? }; the schema documents it uses come along, --schema-docs f1,f2 adds your own). It writes <out>/aiws/ (aiws-manifest.json at manifest_version 7 with the template in workspace_templates, controls/<dir>/ of the controls it needs, templates/<id>/); --install saves it straight into your library and --pikg packs it, as `ext-export` does.",
  positionals: [{ name: "action", description: "list | schema | create | migrate | export", required: true }, { name: "target", description: "schema, create, migrate: <pkg_id>#<template_id>", required: false }],
  options: [
    { name: "workspace", property: "workspace_id", description: "create: the Workspace to put the canvases in (default: a new one); export: Workspace id (ws_…)", type: "string" },
    { name: "expect-digest", property: "expect_digest", description: "Package digest from the migration preview", type: "string" },
    { name: "expect-epoch", property: "expect_epoch", description: "Workspace epoch from the migration preview", type: "string" },
    { name: "expect-head-seq", property: "expect_head_seq", description: "Workspace revision from the migration preview", type: "integer" },
    { name: "parent", property: "parent", description: "create with --workspace: where the canvases go, /surfaces or a canvas folder (path or id)", type: "string" },
    { name: "seed", property: "seed", description: "create with --workspace: the seed of the new ids (default: --idempotency-key, else a new one); the same seed again makes nothing", type: "string" },
    { name: "surfaces", property: "surfaces", description: "export: Surface ids, comma-separated", type: "string" },
    { name: "id", property: "id", description: "export: template id ([a-z0-9][a-z0-9-]{0,63})", type: "string" },
    { name: "title", property: "title", description: "create: title of the new Workspace (with --workspace: of the first canvas); export: title of the template", type: "string" },
    { name: "description", property: "description", description: "export: what the template is for", type: "string" },
    { name: "data", property: "data", description: "create: a scene template's data, a JSON file or - (stdin); export: data entity ids to carry along, comma-separated", type: "string" },
    { name: "schema", property: "schema", description: "list: only scene templates whose data is this schema (a URL; …/v* matches every version)", type: "string" },
    { name: "scene", property: "scene", description: "export: make it a scene template, { schema, wizard?, bindings? } as JSON inline or a file", type: "string" },
    { name: "schema-docs", property: "schema_docs", description: "export with --scene: your own schema documents (JSON files), comma-separated", type: "string" },
    { name: "param", property: "param", description: "create: k=v[,k=v…]; export: name:type[:default][,…]", type: "string" },
    { name: "reset", property: "reset", description: "export: tables a new Workspace starts without rows, comma-separated", type: "string" },
    { name: "category", property: "category", description: "export: workspace (default: a new Workspace, with its permission design) | canvas (added into a Workspace) | paper (a Topic's reading paper, a canvas)", type: "string", enum: [...TEMPLATE_CATEGORIES] },
    { name: "meta", property: "meta", description: "export: the template's meta, a JSON object (≤ 4 KiB) inline or a file path; the service never reads it", type: "string" },
    { name: "out", property: "out", description: "export: local folder to write into (created)", type: "string" },
    ...packageOptions("the template id")
  ],
  inputSchema: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["list", "schema", "create", "migrate", "export"] },
      target: { type: "string" },
      schema: { type: "string" },
      scene: { type: "string" },
      schema_docs: { type: "string" },
      workspace_id: { type: "string" },
      parent: { type: "string" },
      seed: { type: "string" },
      surfaces: { type: "string" },
      id: { type: "string" },
      title: { type: "string" },
      description: { type: "string" },
      data: { type: "string" },
      param: { type: "string" },
      reset: { type: "string" },
      category: { type: "string", enum: [...TEMPLATE_CATEGORIES] },
      meta: { type: "string" },
      expect_digest: { type: "string", minLength: 1 },
      expect_epoch: { type: "string", minLength: 1 },
      expect_head_seq: { type: "integer", minimum: 0 },
      out: { type: "string" },
      ...PACKAGE_INPUT
    },
    required: ["action"],
    additionalProperties: false
  },
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: { mode: "fixed", level: "write" },
  asyncMode: "sync",
  requiresSession: true,
  examples: [
    "buckyos aiws template list",
    "buckyos aiws template migrate conference.alice.bns.did#conference --workspace ws_abc",
    'buckyos aiws template create team-pack.alice.bns.did#team-board --title "Ops board" --param team_name=Ops',
    'buckyos aiws template list --schema "https://ndn.buckyos.org/schemas/conference/v*"',
    "buckyos aiws template schema conference.alice.bns.did#conference",
    'buckyos aiws template create conference.alice.bns.did#conference --title "Design conference" --data conference.json',
    'buckyos aiws template create paper.alice.bns.did#morning --workspace ws_abc --parent "/surfaces/AI 芯片/2026-11" --seed ai-chips-20261130-am --title "11 月 30 日早报" --param "topic=AI 芯片,date=2026-11-30"',
    'buckyos aiws template export --workspace ws_abc --surfaces sf_board --id team-board --title "Team task board" --param team_name:string:Team --reset tasks --out ./team-pack --install',
    `buckyos aiws template export --workspace ws_abc --surfaces sf_issue --id weekly --title "Weekly issue" --category canvas --meta '{"kind":"reading"}' --out ./weekly-pack --pikg`
  ],
  handler: async (ctx, input) => {
    const action = requiredInputString(input, "action");
    if (action === "list") {
      const library = await aiws(ctx, "ext.list_library", {});
      const packages = Array.isArray(library.packages) ? library.packages : [];
      const schema = inputString(input, "schema");
      const rows = packages.flatMap((p) => (p.templates ?? []).map((t) => ({ ref: `${p.pkg_id}#${t.id}`, pkg_id: p.pkg_id, version: p.version, ...t })));
      return { ok: true, templates: schema ? rows.filter((t) => schemaMatches(schema, t.data?.schema)) : rows };
    }
    if (action === "export")
      return exportTemplate(ctx, input);
    if (!["create", "schema", "migrate"].includes(action))
      throw new UsageError("AIWS_USAGE", "template: list, migrate <pkg_id>#<template_id>, schema <pkg_id>#<template_id>, create <pkg_id>#<template_id> or export --workspace <ws> --surfaces <ids> --id <id> --title <title> --out <dir>");
    const target = requiredInputString(input, "target");
    const cut = target.indexOf("#");
    if (cut <= 0 || cut === target.length - 1)
      throw new UsageError("AIWS_USAGE", `${target}: <pkg_id>#<template_id>`);
    const [pkg_id, template_id] = [target.slice(0, cut), target.slice(cut + 1)];
    if (action === "migrate") {
      const workspace_id = requiredInputString(input, "workspace_id");
      const expect_digest = inputString(input, "expect_digest");
      const expect_epoch = inputString(input, "expect_epoch");
      const expect_head_seq = input.expect_head_seq;
      const preview = expect_digest === void 0 && expect_epoch === void 0 && expect_head_seq === void 0;
      if (!preview && (!expect_digest || !expect_epoch || typeof expect_head_seq !== "number" || !Number.isSafeInteger(expect_head_seq) || expect_head_seq < 0)) {
        throw new UsageError("AIWS_USAGE", "Confirm with --expect-digest, --expect-epoch and --expect-head-seq from one preview");
      }
      return aiws(ctx, "ext.add_from_template", {
        workspace_id,
        pkg_id,
        template_id,
        parent_id: "data",
        migration: true,
        dry_run: preview,
        ...preview ? {} : { expect_digest, expect_epoch, expect_head_seq }
      });
    }
    if (action === "schema") {
      const r = await aiws(ctx, "ext.template_schema", { pkg_id, template_id });
      const schema = r.schema;
      const data = r.data;
      if (!data || !schema)
        return { ok: true, ref: target, version: r.version, params: r.params, data: null };
      const { documents: _documents, ...shown } = schema;
      return { ok: true, ref: target, version: r.version, params: r.params, schema: shown, wizard: data.wizard ?? null, bindings: data.bindings ?? [] };
    }
    const dataArg = inputString(input, "data");
    let sceneData;
    if (dataArg !== void 0) {
      const text2 = dataArg === "-" ? await getHost().readStdin() : await getHost().readTextFile(getHost().path.resolve(ctx.cwd, dataArg));
      try {
        sceneData = JSON.parse(text2);
      } catch (error) {
        throw new UsageError("AIWS_USAGE", `--data ${dataArg}: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (inputString(input, "workspace_id"))
        throw new UsageError("AIWS_USAGE", "--data goes with a new Workspace (a scene template is a workspace template)");
      const r = await aiws(ctx, "ext.template_schema", { pkg_id, template_id });
      const schema = r.schema;
      if (!r.data || !schema)
        throw new UsageError("AIWS_USAGE", `${target} takes no data (it is not a scene template)`);
      const problems = new SceneValidator(schema.documents).problems(schema.url, sceneData);
      if (problems.length > 0) {
        throw new ToolError("TEMPLATE_DATA_INVALID", `the data does not fit ${schema.url}: ${formatSceneProblems(problems)}`, void 0, false, { problems, schema: schema.url });
      }
    }
    const param = inputString(input, "param");
    let params;
    if (param) {
      const library = await aiws(ctx, "ext.list_library", {});
      const packages = Array.isArray(library.packages) ? library.packages : [];
      const found = packages.find((p) => p.pkg_id === pkg_id)?.templates?.find((t) => t.id === template_id);
      if (!found)
        throw new UsageError("AIWS_USAGE", `${target} is not a template of your library (aiws template list)`);
      params = createParams(param, found.params ?? {});
    }
    const title = inputString(input, "title");
    const ws = inputString(input, "workspace_id");
    if (!ws) {
      if (inputString(input, "parent") || inputString(input, "seed"))
        throw new UsageError("AIWS_USAGE", "--parent and --seed go with --workspace");
      return aiws(ctx, "ext.create_from_template", { pkg_id, template_id, ...title ? { title } : {}, ...params ? { params } : {}, ...sceneData !== void 0 ? { data: sceneData } : {} });
    }
    const parent = inputString(input, "parent");
    if (!parent)
      throw new UsageError("AIWS_USAGE", "template create --workspace: pass --parent <path or id> (/surfaces or a canvas folder)");
    const made = await aiws(ctx, "ext.add_from_template", {
      workspace_id: ws,
      pkg_id,
      template_id,
      parent_id: await entityIdOf(ctx, ws, parent),
      id_seed: inputString(input, "seed") ?? ctx.idempotencyKey ?? crypto.randomUUID(),
      ...title ? { title } : {},
      ...params ? { params } : {}
    });
    const root = await aiws(ctx, "doc.read", { workspace_id: ws, entity_id: String(made.root_id), as: "meta" });
    const info = await aiws(ctx, "ws.get_info", { workspace_id: ws });
    const url = aiwsPageUrl(info.public_base, String(info.title ?? ""), { id: String(made.root_id), title: String(root.title ?? "") });
    return { ...made, path: root.path, ...url ? { url } : {} };
  }
};
const selectNameCommand = {
  verb: "select-name",
  summary: "Choose the workspace that keeps a conflicting personal name",
  positionals: [{ name: "name", description: "Conflicting workspace name", required: true }],
  options: [WORKSPACE_OPTION],
  inputSchema: workspaceInput({ name: { type: "string", minLength: 1 } }, ["name"]),
  outputSchema: OBJECT_OUTPUT,
  resultSchemaVersion: 1,
  access: WRITE_ACCESS,
  asyncMode: "sync",
  requiresSession: true,
  examples: ["buckyos aiws select-name schedule --workspace ws_2611a123"],
  handler: (ctx, input) => aiws(ctx, "ws.select_name", input)
};
function createAiwsModule() {
  return {
    name: "aiws",
    summary: "AI Workspace: find a workspace by name or make it (ws-ensure), find and read a workspace by path (ls, find, grep, stat, cat, resolve, read) and the notes left on its canvases (notes), its permissions (acl, acl-edit), query its tables in SQL (sql), write tables, rich text and common properties (table, text, mv, rename, set-prop), make and delete folders, canvases and Blocks (new, add, rm), resolve conflicting workspace names (select-name), Block-controls (catalogue, import, export), extension controls (build, pull, export, library, import, upgrade), Workspace templates (list, create — a new Workspace or canvases in one you have —, export), execute wish runs as their executor (claim, heartbeat, report) or roll one back, and manage command grants and background macro releases (macro)",
    commands: [infoCommand, wsEnsureCommand, selectNameCommand, lsCommand, findCommand, grepCommand, notesCommand, statCommand, aclCommand, aclEditCommand, catCommand, resolveCommand, readCommand, dirCommand, sqlCommand, tableCommand, textCommand, newCommand, addCommand, rmCommand, mvCommand, renameCommand, setPropCommand, placeCommand, controlsCommand, importCommand, exportCommand, buildCommand, pullCommand, extExportCommand, libraryCommand, extImportCommand, extUpgradeCommand, templateCommand, runGetCommand, runClaimCommand, runHeartbeatCommand, runFilesCommand, runToolCommand, runExecCommand, runProgramCommand, runReportCommand, runRollbackCommand, runStartCommand, macroCommand]
  };
}
const VERSION = TOOL_VERSION;
class BuckyOSToolApplication {
  #environment;
  #cwd;
  #homeDir;
  #stdio;
  #createAuthentication;
  #runtime;
  #createClients;
  #confirmDeviceIdentity;
  #repl;
  constructor(dependencies = {}) {
    this.registry = createRegistry(
      dependencies.pikg,
      dependencies.app,
      dependencies.log,
      dependencies.diagnostic,
      dependencies.provision,
      dependencies.extTools
    );
    this.#environment = dependencies.environment ?? readEnvironment();
    this.#cwd = dependencies.cwd ?? getHost().cwd();
    this.#homeDir = dependencies.homeDir;
    this.#stdio = dependencies.stdio ?? defaultStdio();
    this.#createAuthentication = dependencies.createAuthentication ?? ((config) => new AuthenticationSession(config, this.#environment));
    this.#runtime = dependencies.runtime ?? new BuckyOSRuntimeAdapter();
    this.#createClients = dependencies.createClients ?? ((config, authentication) => new BuckyOSServiceClientRegistry(config, authentication));
    this.#confirmDeviceIdentity = dependencies.confirmDeviceIdentity ?? confirmDeviceIdentity;
    this.#repl = dependencies.repl ?? runRepl;
  }
  async run(argv) {
    let fallbackTraceId = crypto.randomUUID();
    try {
      const invocation = parseInvocation(argv);
      fallbackTraceId = invocation.global.traceId ?? fallbackTraceId;
      if (invocation.global.version) {
        if (invocation.module) {
          throw new UsageError("ARGUMENT_CONFLICT", "--version cannot be combined with a command");
        }
        if (invocation.global.verbose) {
          const distributionManifest = await readDistributionManifest();
          let identityCandidates;
          try {
            const setup2 = await resolveConfig(invocation.global, this.#environment, {
              cwd: this.#cwd,
              homeDir: this.#homeDir
            });
            setup2.resolved = await applyImplicitDeviceIdentity(
              setup2.resolved,
              this.#environment
            );
            identityCandidates = await identityCandidateView(
              setup2.resolved,
              this.#environment
            );
          } catch (error) {
            const normalized = normalizeError(error);
            identityCandidates = { mode: "unavailable", error: normalized.code };
          }
          await this.#stdio.stdout(`${JSON.stringify(
            {
              buckyos: distributionManifest?.buckyos_version ?? null,
              buckyos_build_id: distributionManifest?.build_id ?? null,
              tool_version: TOOL_VERSION,
              sdk_version: SDK_VERSION,
              protocol_version: PROTOCOL_VERSION,
              target_zone: invocation.global.zone ?? getHost().env("BUCKYOS_TOOL_ZONE") ?? null,
              compatibility: "not-checked",
              ...policyView(getHost()),
              identity_candidates: identityCandidates,
              distribution_manifest: distributionManifestView(distributionManifest)
            },
            null,
            2
          )}
`);
        } else {
          await this.#stdio.stdout(`buckyos ${VERSION}
`);
        }
        return EXIT_SUCCESS;
      }
      if (invocation.global.cli) {
        return await this.#runInteractive(invocation.global, invocation.module, invocation.verb);
      }
      if (!invocation.module) {
        if (invocation.global.help) {
          await this.#stdio.stdout(`${topLevelHelp(this.registry)}
`);
          return EXIT_SUCCESS;
        }
        throw new UsageError("COMMAND_REQUIRED", "a module and verb are required");
      }
      if (!invocation.verb || invocation.verb === "--help" || invocation.verb === "-h") {
        await this.#stdio.stdout(`${moduleHelp(this.registry, invocation.module)}
`);
        return EXIT_SUCCESS;
      }
      const command2 = this.registry.get(invocation.module, invocation.verb);
      if (invocation.global.help || invocation.actionArgv.includes("--help") || invocation.actionArgv.includes("-h")) {
        await this.#stdio.stdout(`${commandHelp(this.registry, command2)}
`);
        return EXIT_SUCCESS;
      }
      if (command2.execution === "local")
        assertNoSessionOptions(invocation.global, command2);
      const setup = await this.#resolveForCommand(command2, invocation.global);
      const inputObject = invocation.global.input ? await this.#readInputObject(invocation.global.input) : void 0;
      const parsed = parseCommandArgs(command2, invocation.actionArgv, inputObject);
      if (setup.resolved.output === "raw" && !command2.supportsRawOutput) {
        throw new UsageError(
          "RAW_OUTPUT_UNSUPPORTED",
          `${command2.module} ${command2.verb} does not support raw output`
        );
      }
      const session = command2.requiresSession ? await this.#createSession(setup.resolved) : void 0;
      return await this.#executeAndEmit(
        command2,
        parsed.input,
        setup.resolved,
        setup.store,
        session,
        false,
        new AbortController().signal
      );
    } catch (error) {
      const normalized = normalizeError(error);
      const envelope = errorEnvelope(normalized, { command: "core", trace_id: fallbackTraceId });
      await this.#stdio.stdout(`${renderError(envelope, "json")}
`);
      return normalized.exitCode;
    }
  }
  async #runInteractive(global, module, verb) {
    if (module || verb) {
      throw new UsageError("ARGUMENT_CONFLICT", "--cli cannot be combined with a module or verb");
    }
    if (global.nonInteractive) {
      throw new UsageError("ARGUMENT_CONFLICT", "--cli conflicts with --non-interactive");
    }
    for (const [name, value] of [
      ["input", global.input],
      ["timeout", global.timeout],
      ["trace-id", global.traceId],
      ["idempotency-key", global.idempotencyKey],
      ["wait", global.wait],
      ["yes", global.yes]
    ]) {
      if (value !== void 0) {
        throw new UsageError(
          "ARGUMENT_CONFLICT",
          `--${name} is command-scoped and cannot be set when entering --cli`
        );
      }
    }
    const setup = await resolveConfig(global, this.#environment, {
      interactive: true,
      cwd: this.#cwd,
      homeDir: this.#homeDir
    });
    setup.resolved = await applyImplicitDeviceIdentity(setup.resolved, this.#environment);
    const session = await this.#createSession(setup.resolved);
    await this.#repl({
      registry: this.registry,
      config: setup.resolved,
      configStore: setup.store,
      session,
      execute: async (tokens, signal) => await this.#executeInteractiveLine(tokens, signal, setup.resolved, setup.store, session)
    });
    return EXIT_SUCCESS;
  }
  async #executeInteractiveLine(tokens, signal, frozen, store, session) {
    if (tokens.length < 2)
      throw new UsageError("COMMAND_REQUIRED", "enter <module> <verb>");
    const command2 = this.registry.get(tokens[0], tokens[1]);
    const actionArgv = tokens.slice(2);
    if (actionArgv.includes("--help") || actionArgv.includes("-h")) {
      await this.#stdio.stdout(`${commandHelp(this.registry, command2)}
`);
      return;
    }
    const preliminary = parseCommandArgs(command2, actionArgv, void 0, true, true);
    if (preliminary.scoped.input === "-") {
      throw new UsageError("STDIN_UNAVAILABLE", "--input - is not available inside --cli");
    }
    const inputObject = preliminary.scoped.input ? await this.#readInputObject(preliminary.scoped.input) : void 0;
    const parsed = parseCommandArgs(command2, actionArgv, inputObject, true);
    const config = {
      ...frozen,
      output: parsed.scoped.output ?? frozen.output,
      timeoutMs: parsed.scoped.timeout ? parseDuration(parsed.scoped.timeout) : frozen.timeoutMs,
      traceId: parsed.scoped.traceId,
      idempotencyKey: parsed.scoped.idempotencyKey,
      wait: parsed.scoped.wait ?? false,
      yes: parsed.scoped.yes ?? false
    };
    if (config.output === "raw" && !command2.supportsRawOutput) {
      throw new UsageError(
        "RAW_OUTPUT_UNSUPPORTED",
        `${command2.module} ${command2.verb} does not support raw output`
      );
    }
    await this.#executeAndEmit(command2, parsed.input, config, store, session, true, signal);
  }
  async #executeAndEmit(command2, input, config, store, session, interactive, signal) {
    const traceId = config.traceId ?? crypto.randomUUID();
    const startedAt = Date.now();
    try {
      if (command2.requiresSession && !session) {
        throw new ToolError("AUTH_REQUIRED", "authenticated session is required", 3);
      }
      if (command2.requiresSession)
        await session.authentication.ensureValid();
      const principal = session?.authentication.current().principal ?? {
        id: "local",
        appId: "buckyos-tool",
        authentication: "mock"
      };
      const context = {
        command: { module: command2.module, verb: command2.verb },
        definition: command2,
        connection: session?.connection ?? {
          zone: config.zone ?? "local",
          endpoint: config.endpoint ?? "local://",
          defaultProtocol: config.defaultProtocol
        },
        principal,
        clients: session?.clients ?? unavailableClients,
        output: { format: config.output },
        traceId,
        idempotencyKey: config.idempotencyKey,
        deadline: Date.now() + config.timeoutMs,
        signal,
        cwd: this.#cwd,
        io: {
          stdout: (value) => this.#stdio.stdout(value),
          stderr: (value) => this.#stdio.stderr(value),
          prompt: (message2) => this.#stdio.prompt?.(message2) ?? Promise.resolve(null),
          inputIsTerminal: this.#stdio.inputIsTerminal?.() ?? false
        },
        interactive,
        confirmed: config.yes,
        config,
        configStore: store,
        session: session?.authentication,
        connect: session ? void 0 : () => this.#connectLocal(config)
      };
      const data = await command2.handler(context, input);
      try {
        validateSchema(data, command2.outputSchema, "output");
      } catch (error) {
        throw new ToolError(
          "INVALID_HANDLER_OUTPUT",
          error instanceof Error ? error.message : String(error),
          9
        );
      }
      if (command2.module === "obj" && command2.verb === "call")
        return data.exit_code;
      if (command2.printsResult && !command2.printsResult(input))
        return EXIT_SUCCESS;
      const envelope = successEnvelope(data, {
        command: `${command2.module}.${command2.verb}`,
        trace_id: traceId,
        duration_ms: Date.now() - startedAt
      });
      await this.#stdio.stdout(
        `${renderSuccess(envelope, config.output)}${config.output === "raw" ? "" : "\n"}`
      );
      return EXIT_SUCCESS;
    } catch (error) {
      const normalized = normalizeError(error);
      if (command2.printsResult && !command2.printsResult(input)) {
        await this.#stdio.stderr(`${command2.module}: ${normalized.message}
`);
        if (config.verbose)
          await this.#stdio.stderr(`diagnostic: ${normalized.code}
`);
        return normalized.exitCode;
      }
      const envelope = errorEnvelope(normalized, {
        command: `${command2.module}.${command2.verb}`,
        trace_id: traceId,
        duration_ms: Date.now() - startedAt
      });
      await this.#stdio.stdout(`${renderError(envelope, config.output)}
`);
      if (config.verbose)
        await this.#stdio.stderr(`diagnostic: ${normalized.code}
`);
      return normalized.exitCode;
    }
  }
  async #resolveForCommand(command2, global) {
    if (command2.requiresSession || command2.module === "config" && command2.verb === "check") {
      const setup = await resolveConfig(global, this.#environment, {
        cwd: this.#cwd,
        homeDir: this.#homeDir
      });
      if (command2.requiresSession) {
        setup.resolved = await applyImplicitDeviceIdentity(setup.resolved, this.#environment);
      }
      return setup;
    }
    return localResolvedConfig(global, this.#environment, {
      cwd: this.#cwd,
      homeDir: this.#homeDir
    });
  }
  async #connectLocal(config) {
    const session = await this.#createSession(config);
    const authenticated = await session.authentication.ensureValid();
    return { clients: session.clients, principal: authenticated.principal, connection: session.connection };
  }
  async #createSession(config) {
    await this.#approveImplicitDeviceIdentity(config);
    const authentication = this.#createAuthentication(config);
    return await InteractiveSession.create(
      config,
      authentication,
      this.#runtime,
      this.#createClients(config, authentication)
    );
  }
  async #approveImplicitDeviceIdentity(config) {
    const identity = config.implicitDeviceIdentity;
    if (!identity || config.yes)
      return;
    if (config.nonInteractive) {
      throw new ToolError(
        "CONFIRMATION_REQUIRED",
        "using the current device identity requires --yes in non-interactive mode",
        EXIT_PERMISSION,
        false,
        { identity: identity.did }
      );
    }
    if (!await this.#confirmDeviceIdentity(identity)) {
      throw new ToolError(
        "CONFIRMATION_DECLINED",
        "current device identity confirmation was declined",
        EXIT_PERMISSION,
        false,
        { identity: identity.did }
      );
    }
  }
  async #readInputObject(path) {
    let raw;
    try {
      raw = path === "-" ? await this.#stdio.readStdin() : await getHost().readTextFile(path);
    } catch (error) {
      throw new UsageError(
        "INPUT_READ_FAILED",
        `failed to read input: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new UsageError("INVALID_INPUT_JSON", "input is not valid JSON");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new UsageError("INVALID_INPUT_JSON", "input JSON must be an object");
    }
    return parsed;
  }
}
function createRegistry(pikgDependencies, appDependencies, logDependencies, diagnosticDependencies, provisionDependencies, extToolsDependencies) {
  const registry = new CommandRegistry();
  for (const module of createCoreModules(registry))
    registry.register(module);
  registry.register(createAuthModule());
  registry.register(createPikgModule(pikgDependencies));
  registry.register(createSystemModule());
  registry.register(createSystemConfigModule());
  registry.register(createAppModule(appDependencies));
  registry.register(createTaskModule());
  registry.register(createLogModule(logDependencies));
  registry.register(createDiagnosticModule(diagnosticDependencies));
  registry.register(createProvisionModule(provisionDependencies));
  registry.register(createSkillModule());
  registry.register(createAgentModule());
  registry.register(createAiModule());
  registry.register(createShareModule());
  registry.register(createGroupModule());
  registry.register(createBucketModule());
  registry.register(createObjModule());
  registry.register(createExecutorModule());
  registry.register(createExtToolsModule(extToolsDependencies));
  registry.register(createRuntimeModule());
  registry.register(createAiwsModule());
  return registry;
}
function assertNoSessionOptions(global, command2) {
  for (const [name, value] of [
    ["profile", global.profile],
    ["zone", global.zone],
    ["endpoint", global.endpoint],
    ["identity", global.identity],
    ["session-token", global.sessionToken],
    ["session-token-file", global.sessionTokenFile]
  ]) {
    if (value !== void 0) {
      throw new UsageError(
        "ARGUMENT_CONFLICT",
        `--${name} cannot be combined with the local command ${command2.module} ${command2.verb}`
      );
    }
  }
}
const unavailableClients = {
  call: () => Promise.reject(new ToolError("INTERNAL_ERROR", "service clients are unavailable", 9))
};
function topLevelHelp(registry) {
  return [
    `BuckyOS Tool ${VERSION}`,
    "",
    "Usage:",
    "  buckyos [global-options] <module> <verb> [primary-selector] [action-options]",
    "  buckyos [session-options] --cli",
    "",
    "Modules:",
    ...registry.modules().map((module) => `  ${module.name.padEnd(12)} ${module.summary}`),
    "",
    "Global options:",
    "  --config-dir <path>  --profile <name>  --zone <host-or-did>",
    "  --allow-read <path>  Add a readable filesystem root (repeatable)",
    "  --endpoint <url>      --identity <did-or-name>",
    "  --session-token <token> | --session-token-file <path>",
    "    Prefer --session-token-file for automation; argv tokens may appear in process listings.",
    "  --output <json|jsonl|table|text|raw>  --input <path|->",
    "  --timeout <duration>  --trace-id <id>  --non-interactive  --yes",
    "  --cli  --help  --version",
    "",
    "Use `buckyos command describe <module> <verb>` for machine-readable schemas."
  ].join("\n");
}
function moduleHelp(registry, moduleName) {
  const module = registry.modules().find((candidate) => candidate.name === moduleName);
  if (!module)
    throw new UsageError("UNKNOWN_MODULE", `unknown module: ${moduleName}`);
  return [
    `${module.name}: ${module.summary}`,
    "",
    "Commands:",
    ...module.commands.map((command2) => `  ${command2.verb.padEnd(18)} ${command2.summary}`)
  ].join("\n");
}
function commandHelp(registry, command2) {
  return [
    command2.summary,
    "",
    `Usage: ${registry.syntax(command2)}`,
    ...command2.description ? ["", command2.description] : [],
    ...(command2.positionals?.length ?? 0) > 0 ? [
      "",
      "Arguments:",
      ...command2.positionals.map(
        (position) => `  ${position.name.padEnd(20)} ${position.description}`
      )
    ] : [],
    ...(command2.options?.length ?? 0) > 0 ? [
      "",
      "Options:",
      ...command2.options.map((option) => `  --${option.name.padEnd(18)} ${option.description}`)
    ] : [],
    ...(command2.examples?.length ?? 0) > 0 ? ["", "Examples:", ...command2.examples.map((example) => `  ${example}`)] : []
  ].join("\n");
}
function defaultStdio() {
  return {
    stdout: async (value) => await getHost().stdout(value),
    stderr: async (value) => await getHost().stderr(value),
    readStdin: async () => await getHost().readStdin(),
    prompt: async (message2) => await getHost().readLine(message2),
    inputIsTerminal: () => getHost().inputIsTerminal()
  };
}
async function confirmDeviceIdentity(identity) {
  if (!getHost().inputIsTerminal()) {
    throw new ToolError(
      "CONFIRMATION_REQUIRED",
      "using the current device identity requires an interactive terminal or --yes",
      EXIT_PERMISSION,
      false,
      { identity: identity.did }
    );
  }
  const prompt = `Use current device identity ${identity.name} (${identity.did})? This identity may have broad privileges. Continue? [y/N] `;
  const answer = (await getHost().readLine(prompt))?.trim() ?? "";
  return answer.toLowerCase() === "y" || answer.toLowerCase() === "yes";
}
async function runCli(host2, argv) {
  installHost(host2);
  return await new BuckyOSToolApplication().run(argv);
}
async function retryWindowsLock(windows, operation2, retryable, wait = defaultWait) {
  let attempt = 0;
  while (true) {
    try {
      return await operation2();
    } catch (error) {
      const delay = windows && retryable(error) ? wait(attempt) : 0;
      if (delay <= 0)
        throw error;
      attempt++;
      await new Promise((resolve2) => setTimeout(resolve2, delay));
    }
  }
}
function defaultWait(attempt) {
  const waits = [50, 100, 150, 250, 400, 600, 800];
  return waits[attempt] ?? 0;
}
function createSessionLineReader(options) {
  let muted = false;
  let closed = false;
  let asking;
  const output = new Proxy(stderr, {
    get(target, key) {
      if (key === "write" && muted)
        return () => true;
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    }
  });
  const reader = createInterface({
    input: stdin,
    output,
    terminal: true,
    history: options.history,
    historySize: options.historySize,
    completer: options.completer
  });
  reader.on("SIGINT", () => {
    asking?.abort();
    options.onSigint();
  });
  reader.on("close", () => {
    closed = true;
    asking?.abort();
  });
  reader.on("history", (history) => {
    if (asking)
      history.shift();
  });
  return {
    get closed() {
      return closed;
    },
    [Symbol.asyncIterator]: () => reader[Symbol.asyncIterator](),
    write: (value) => stderr.write(value),
    setPrompt: (value) => reader.setPrompt(value),
    prompt: () => reader.prompt(),
    close: () => reader.close(),
    async question(prompt, secret) {
      asking = new AbortController();
      const answer = reader.question(prompt, { signal: asking.signal });
      muted = secret;
      try {
        return await answer;
      } catch (error) {
        if (!asking.signal.aborted)
          throw error;
        Object.assign(reader, { line: "", cursor: 0 });
        return null;
      } finally {
        asking = void 0;
        muted = false;
        if (secret)
          stderr.write("\n");
      }
    }
  };
}
async function assertPathAccess(policy2, path, realPath, candidate, operation2, resolveLinks = true) {
  const roots = operation2 === "read" ? policy2.readPaths : policy2.writePaths;
  const absolute = path.resolve(candidate);
  const physicalRoots = [];
  for (const root of roots) {
    try {
      physicalRoots.push(await realPath(path.resolve(root)));
    } catch (error) {
      if (!isHostError(error, "NotFound") && !isHostError(error, "PermissionDenied"))
        throw error;
    }
  }
  if (!insideAny(absolute, roots, path) && !insideAny(absolute, physicalRoots, path)) {
    throw new HostError(
      "PermissionDenied",
      `${operation2} access is outside ${policy2.name}: ${absolute}`,
      absolute
    );
  }
  if (!resolveLinks)
    return;
  try {
    const physical = await realPath(absolute);
    if (!insideAny(physical, physicalRoots, path)) {
      throw new HostError(
        "PermissionDenied",
        `${operation2} access escapes ${policy2.name}: ${absolute}`,
        absolute
      );
    }
  } catch (error) {
    if (!isHostError(error, "NotFound"))
      throw error;
  }
}
function insideAny(candidate, roots, path) {
  return roots.some((root) => {
    const relative2 = path.relative(path.resolve(root), candidate);
    return relative2 === "" || relative2 !== ".." && !relative2.startsWith(`..${path.sep}`) && !path.isAbsolute(relative2);
  });
}
class NodeHost {
  constructor(policy2) {
    this.kind = "node";
    this.runtimeName = "node";
    this.runtimeVersion = process.versions.node;
    this.platform = normalizePlatform(process.platform);
    this.arch = normalizeArch(process.arch);
    this.pid = process.pid;
    this.executable = process.argv[1] ? nodePath.resolve(process.argv[1]) : process.execPath;
    this.runtimeExecutable = process.execPath;
    this.path = nodePath;
    this.policy = policy2;
  }
  cwd() {
    return process.cwd();
  }
  homeDir() {
    return process.env.HOME ?? process.env.USERPROFILE ?? process.cwd();
  }
  env(name) {
    if (!this.policy.environment.includes(name)) {
      throw new HostError("PermissionDenied", `environment access is not allowed: ${name}`);
    }
    return process.env[name];
  }
  exit(code) {
    process.exit(code);
  }
  setExitCode(code) {
    process.exitCode = code;
  }
  async readTextFile(path) {
    await this.assertPath(path, "read");
    try {
      return await readFile(path, "utf8");
    } catch (error) {
      throw translateNodeError(error, path);
    }
  }
  async readFile(path) {
    await this.assertPath(path, "read");
    try {
      return new Uint8Array(await readFile(path));
    } catch (error) {
      throw translateNodeError(error, path);
    }
  }
  async writeTextFile(path, value, options = {}) {
    await this.assertPath(path, "write");
    try {
      await writeFile(path, value, {
        flag: options.createNew ? "wx" : "w",
        mode: options.mode
      });
    } catch (error) {
      throw translateNodeError(error, path);
    }
  }
  async writeFile(path, value, options = {}) {
    await this.assertPath(path, "write");
    try {
      await writeFile(path, value, {
        flag: options.createNew ? "wx" : "w",
        mode: options.mode
      });
    } catch (error) {
      throw translateNodeError(error, path);
    }
  }
  async readDir(path) {
    await this.assertPath(path, "read");
    try {
      return (await readdir(path, { withFileTypes: true })).map((entry) => ({
        name: entry.name,
        isFile: entry.isFile(),
        isDirectory: entry.isDirectory(),
        isSymlink: entry.isSymbolicLink()
      }));
    } catch (error) {
      throw translateNodeError(error, path);
    }
  }
  async stat(path) {
    await this.assertPath(path, "read");
    try {
      return fileInfo(await stat(path));
    } catch (error) {
      throw translateNodeError(error, path);
    }
  }
  async lstat(path) {
    await this.assertPath(path, "read", false);
    try {
      return fileInfo(await lstat(path));
    } catch (error) {
      throw translateNodeError(error, path);
    }
  }
  async realPath(path) {
    await this.assertPath(path, "read");
    try {
      return await realpath(path);
    } catch (error) {
      throw translateNodeError(error, path);
    }
  }
  async makeTempDir(options = {}) {
    const directory = options.dir ?? tmpdir();
    await this.assertPath(directory, "write");
    try {
      return await mkdtemp(nodePath.join(directory, options.prefix ?? "buckyos-"));
    } catch (error) {
      throw translateNodeError(error, directory);
    }
  }
  async makeTempFile(options = {}) {
    const directory = await this.makeTempDir({ dir: options.dir, prefix: options.prefix });
    const path = nodePath.join(directory, "file");
    await this.writeFile(path, new Uint8Array(), { createNew: true, mode: 384 });
    return path;
  }
  async rename(from, to) {
    await this.assertPath(from, "write");
    await this.assertPath(to, "write");
    try {
      await retryWindowsLock(
        this.platform === "windows",
        () => rename$1(from, to),
        nodeSharingViolation
      );
    } catch (error) {
      throw translateNodeError(error, `${from} -> ${to}`);
    }
  }
  async remove(path, options = {}) {
    await this.assertPath(path, "write", false);
    try {
      await retryWindowsLock(
        this.platform === "windows",
        () => rm(path, { recursive: options.recursive ?? false }),
        nodeSharingViolation
      );
    } catch (error) {
      throw translateNodeError(error, path);
    }
  }
  async mkdir(path, options = {}) {
    await this.assertPath(path, "write", false);
    try {
      await mkdir(path, { recursive: options.recursive, mode: options.mode });
    } catch (error) {
      throw translateNodeError(error, path);
    }
  }
  async chmod(path, mode) {
    await this.assertPath(path, "write");
    try {
      await chmod(path, mode);
    } catch (error) {
      throw translateNodeError(error, path);
    }
  }
  async symlink(target, path) {
    await this.assertPath(target, "read");
    await this.assertPath(path, "write", false);
    try {
      await symlink(target, path);
    } catch (error) {
      throw translateNodeError(error, path);
    }
  }
  async copyFile(from, to) {
    await this.assertPath(from, "read");
    await this.assertPath(to, "write", false);
    try {
      await copyFile(from, to);
    } catch (error) {
      throw translateNodeError(error, `${from} -> ${to}`);
    }
  }
  async open(path, options) {
    await this.assertPath(path, options.write ? "write" : "read", !options.createNew);
    const flags = options.read && options.write ? "r+" : options.write ? options.createNew ? "wx" : "w" : "r";
    try {
      return new NodeHostFile(await open(path, flags, options.mode));
    } catch (error) {
      throw translateNodeError(error, path);
    }
  }
  async assertAccess(path, operation2) {
    await this.assertPath(path, operation2);
  }
  createHash(_algorithm) {
    const hash = createHash("sha256");
    return {
      update(bytes) {
        hash.update(bytes);
      },
      digestHex() {
        return hash.digest("hex");
      }
    };
  }
  async gzipFile(source, destination) {
    await this.assertPath(source, "read");
    await this.assertPath(destination, "write", false);
    try {
      await pipeline(
        Readable.from(fixedChunks(createReadStream(source))),
        createGzip({ level: 6, strategy: constants.Z_RLE }),
        createWriteStream(destination, { flags: "wx", mode: 384 })
      );
    } catch (error) {
      throw translateNodeError(error, destination);
    }
  }
  async run(command2, args) {
    this.assertCommand(command2);
    return await capture(command2, args);
  }
  spawn(command2, args, options) {
    this.assertCommand(command2);
    const resolved = command2.includes(nodePath.sep) ? command2 : (process.env.PATH ?? "").split(nodePath.delimiter).map((dir) => nodePath.join(dir, command2)).find((p) => existsSync(p)) ?? command2;
    const child = spawn(resolved, args, { cwd: options.cwd, env: options.env, stdio: ["pipe", "pipe", "pipe"], shell: false });
    const errChunks = [];
    child.stderr.on("data", (chunk) => errChunks.push(new Uint8Array(chunk)));
    const status = childStatus(child);
    return {
      async *lines() {
        let buf = "";
        for await (const chunk of child.stdout) {
          buf += new TextDecoder().decode(chunk, { stream: true });
          let i;
          while ((i = buf.indexOf("\n")) >= 0) {
            yield buf.slice(0, i);
            buf = buf.slice(i + 1);
          }
        }
        if (buf)
          yield buf;
      },
      writeLine: (line) => new Promise((resolve2) => {
        child.stdin.write(line + "\n", () => resolve2());
      }),
      closeInput: () => new Promise((resolve2) => {
        child.stdin.end(() => resolve2());
      }),
      stderr: status.then(() => new TextDecoder().decode(concat(errChunks))),
      status,
      kill: () => {
        child.kill("SIGKILL");
      }
    };
  }
  async runGzip(command2, args, destination) {
    this.assertCommand(command2);
    await this.assertPath(destination, "write", false);
    const child = spawn(command2, args, { stdio: ["ignore", "pipe", "pipe"], shell: false });
    const stderr2 = [];
    child.stderr.on("data", (chunk) => stderr2.push(new Uint8Array(chunk)));
    try {
      await pipeline(
        Readable.from(fixedChunks(child.stdout)),
        createGzip({ level: 6, strategy: constants.Z_RLE }),
        createWriteStream(destination, { flags: "wx", mode: 384 })
      );
      const code = await childStatus(child);
      return { success: code === 0, code, stdout: new Uint8Array(), stderr: concat(stderr2) };
    } catch (error) {
      child.kill();
      throw translateNodeError(error, destination);
    }
  }
  async stdout(value) {
    await writeStream(process.stdout, value);
  }
  async stderr(value) {
    await writeStream(process.stderr, value);
  }
  async readStdin() {
    const chunks = [];
    for await (const chunk of process.stdin)
      chunks.push(new Uint8Array(chunk));
    return new TextDecoder().decode(concat(chunks));
  }
  async readLine(prompt) {
    if (this.lineReader?.closed === false) {
      return await this.lineReader.question(prompt, false);
    }
    const reader = createInterface({ input: process.stdin, output: process.stderr });
    try {
      return await reader.question(prompt);
    } catch {
      return null;
    } finally {
      reader.close();
    }
  }
  async readSecret(prompt) {
    if (!this.inputIsTerminal() || typeof process.stdin.setRawMode !== "function") {
      throw new HostError("PermissionDenied", "secret input requires a terminal");
    }
    if (this.lineReader?.closed === false) {
      const secret = await this.lineReader.question(prompt, true);
      if (secret === null)
        throw new HostError("PermissionDenied", "secret input canceled");
      return secret;
    }
    await this.stderr(prompt);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    const bytes = [];
    try {
      while (true) {
        const chunk = await readInputChunk();
        if (chunk === null)
          break;
        let entered = false;
        for (const byte of chunk) {
          if (byte === 3)
            throw new HostError("PermissionDenied", "secret input canceled");
          entered = byte === 10 || byte === 13;
          if (entered)
            break;
          if (byte === 8 || byte === 127)
            bytes.pop();
          else
            bytes.push(byte);
        }
        if (entered)
          break;
      }
    } finally {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      await this.stderr("\n");
    }
    return new TextDecoder().decode(Uint8Array.from(bytes));
  }
  inputIsTerminal() {
    return Boolean(process.stdin.isTTY);
  }
  createLineReader(options) {
    this.lineReader = createSessionLineReader(options);
    return this.lineReader;
  }
  assertCommand(command2) {
    if (!this.policy.subprocesses.includes(command2)) {
      throw new HostError("PermissionDenied", `subprocess is not allowed: ${command2}`);
    }
  }
  async assertPath(candidate, operation2, resolveLinks = true) {
    await assertPathAccess(
      this.policy,
      nodePath,
      async (path) => {
        try {
          return await realpath(path);
        } catch (error) {
          throw translateNodeError(error, path);
        }
      },
      candidate,
      operation2,
      resolveLinks
    );
  }
}
async function* fixedChunks(source) {
  const size = 64 * 1024;
  let pending = new Uint8Array(size);
  let used = 0;
  for await (const chunk of source) {
    let offset = 0;
    while (offset < chunk.byteLength) {
      const copied = Math.min(size - used, chunk.byteLength - offset);
      pending.set(chunk.subarray(offset, offset + copied), used);
      used += copied;
      offset += copied;
      if (used === size) {
        yield pending;
        pending = new Uint8Array(size);
        used = 0;
      }
    }
  }
  if (used > 0)
    yield pending.slice(0, used);
}
class NodeHostFile {
  constructor(handle) {
    this.#position = 0;
    this.handle = handle;
  }
  #position;
  async read(buffer) {
    const result = await this.handle.read(buffer, 0, buffer.length, this.#position);
    if (result.bytesRead === 0)
      return null;
    this.#position += result.bytesRead;
    return result.bytesRead;
  }
  async write(buffer) {
    const result = await this.handle.write(buffer, 0, buffer.length, this.#position);
    this.#position += result.bytesWritten;
    return result.bytesWritten;
  }
  seek(offset) {
    this.#position = offset;
    return Promise.resolve(offset);
  }
  async stat() {
    return fileInfo(await this.handle.stat());
  }
  async sync() {
    await this.handle.sync();
  }
  close() {
    return this.handle.close();
  }
}
function fileInfo(value) {
  return {
    isFile: value.isFile(),
    isDirectory: value.isDirectory(),
    isSymlink: value.isSymbolicLink(),
    size: value.size,
    mode: value.mode ?? null,
    mtime: value.mtime ?? null,
    dev: value.dev ?? null,
    ino: value.ino ?? null
  };
}
async function capture(command2, args) {
  return await new Promise((resolve2, reject) => {
    const child = spawn(command2, args, { stdio: ["ignore", "pipe", "pipe"], shell: false });
    const stdout = [];
    const stderr2 = [];
    child.stdout.on("data", (chunk) => stdout.push(new Uint8Array(chunk)));
    child.stderr.on("data", (chunk) => stderr2.push(new Uint8Array(chunk)));
    child.once("error", reject);
    child.once("close", (code) => resolve2({
      success: code === 0,
      code: code ?? 1,
      stdout: concat(stdout),
      stderr: concat(stderr2)
    }));
  });
}
async function childStatus(child) {
  if (child.exitCode !== null)
    return child.exitCode;
  return await new Promise((resolve2, reject) => {
    child.once("error", reject);
    child.once("close", (code) => resolve2(code ?? 1));
  });
}
function concat(chunks) {
  const output = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}
async function writeStream(stream, value) {
  await new Promise((resolve2, reject) => {
    stream.write(value, (error) => error ? reject(error) : resolve2());
  });
}
async function readInputChunk() {
  return await new Promise((resolve2, reject) => {
    const onData = (chunk) => done(new Uint8Array(chunk));
    const onEnd = () => done(null);
    const onError = (error) => {
      cleanup();
      reject(error);
    };
    const cleanup = () => {
      process.stdin.off("data", onData);
      process.stdin.off("end", onEnd);
      process.stdin.off("error", onError);
    };
    const done = (value) => {
      cleanup();
      resolve2(value);
    };
    process.stdin.once("data", onData);
    process.stdin.once("end", onEnd);
    process.stdin.once("error", onError);
  });
}
function nodeSharingViolation(error) {
  const code = error.code;
  return code === "EPERM" || code === "EACCES" || code === "EBUSY";
}
function translateNodeError(error, path) {
  if (error instanceof HostError)
    return error;
  const code = error.code;
  const kind = code === "ENOENT" ? "NotFound" : code === "EACCES" || code === "EPERM" ? "PermissionDenied" : code === "EEXIST" ? "AlreadyExists" : code === "EINVAL" ? "InvalidInput" : "Unknown";
  return new HostError(kind, error instanceof Error ? error.message : String(error), path, error);
}
function normalizePlatform(value) {
  return value === "win32" ? "windows" : value === "darwin" ? "macos" : value;
}
function normalizeArch(value) {
  return value === "x64" ? "x86_64" : value === "arm64" ? "aarch64" : value;
}
const packageRoot = resolve$5(dirname$3(fileURLToPath(import.meta.url)), "../..");
const environment = Object.fromEntries(
  TOOL_ENVIRONMENT_NAMES.map((name) => [name, process.env[name]])
);
const policy = buildDistributionPolicy({
  runtimeExecutable: "deno",
  distribution: "developer",
  argv: process.argv.slice(2),
  cwd: process.cwd(),
  packageRoot,
  homeDir: process.env.HOME ?? process.env.USERPROFILE ?? process.cwd(),
  environment,
  path: await import("node:path")
});
const host = new NodeHost(policy);
installHost(host);
host.setExitCode(await runCli(host, process.argv.slice(2)));
//# sourceMappingURL=cli.mjs.map
