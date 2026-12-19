// Configuration: a JSON file (OPENSKYDIVE_CONFIG, default ~/.config/openskydive/config.json on macOS,
// %APPDATA%\OpenSkydive\config.json on Windows; src/platform/) plus environment overrides for the
// active vision provider. Any OpenAI-compatible endpoint works: a local server, an open-model
// gateway, or a hosted API.
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { platform } from "./platform/index.js";
import { CONVENTIONS } from "./vision/grounding.js";

// Default: Qwen4 served locally by oMLX with reasoning off (fast grounding).
export const DEFAULT_PROVIDER = {
  name: "local-qwen4",
  baseUrl: "http://127.0.0.1:8130/v1",
  model: "qwen4",
  convention: "norm1000",
  stream: true,
  extraBody: { chat_template_kwargs: { reasoning_effort: "off" } },
};

function readConfigFile(file) {
  if (!existsSync(file)) return { fromFile: {}, configError: null };
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { fromFile: {}, configError: `${file} must be a JSON object` };
    }
    return { fromFile: parsed, configError: null };
  } catch (e) {
    return { fromFile: {}, configError: `${file} is not valid JSON: ${e.message}` };
  }
}

export function loadConfig(env = process.env) {
  const file = platform.configFile(env);
  const { fromFile, configError } = readConfigFile(file);
  const warnings = configError ? [configError] : [];
  const rawProviders = Array.isArray(fromFile.providers)
    ? fromFile.providers.filter((p) => p && typeof p === "object" && typeof p.name === "string" && p.name.trim())
    : [];
  const providers = rawProviders.length ? rawProviders : [DEFAULT_PROVIDER];
  if (Array.isArray(fromFile.providers) && !rawProviders.length) {
    warnings.push(`providers in ${file} is empty; falling back to "${DEFAULT_PROVIDER.name}"`);
  }
  const wanted = env.OPENSKYDIVE_PROVIDER ?? fromFile.provider ?? providers[0].name;
  let base = providers.find((p) => p.name === wanted);
  if (!base) {
    if (env.OPENSKYDIVE_PROVIDER) throw new Error(`provider "${wanted}" not in ${file}`);
    base = providers[0];
    warnings.push(`provider "${wanted}" not in ${file}; falling back to "${base.name}"`);
  }
  const provider = {
    ...base,
    ...(env.OPENSKYDIVE_BASE_URL && { baseUrl: env.OPENSKYDIVE_BASE_URL }),
    ...(env.OPENSKYDIVE_MODEL && { model: env.OPENSKYDIVE_MODEL }),
    ...(env.OPENSKYDIVE_API_KEY_ENV && { apiKeyEnv: env.OPENSKYDIVE_API_KEY_ENV }),
    ...(env.OPENSKYDIVE_CONVENTION && { convention: env.OPENSKYDIVE_CONVENTION }),
    ...(env.OPENSKYDIVE_STREAM && { stream: env.OPENSKYDIVE_STREAM !== "0" }),
  };
  if (!CONVENTIONS.includes(provider.convention ?? "norm1000")) {
    if (env.OPENSKYDIVE_CONVENTION) throw new Error(`convention must be one of ${CONVENTIONS.join(", ")}`);
    warnings.push(`unknown convention "${provider.convention}" for "${provider.name}"; falling back to "norm1000"`);
    provider.convention = "norm1000";
  }
  const configWarning = warnings.length ? warnings.join("; ") : null;
  if (configWarning) console.error(`openskydive config: ${configWarning}`);
  const agentCfg = { ...(fromFile.agent ?? {}), ...(env.OPENSKYDIVE_AGENT_PROVIDER && { provider: env.OPENSKYDIVE_AGENT_PROVIDER }) };
  return {
    file,
    provider,
    providers: providers.map((p) => (p.name === provider.name ? provider : p)),
    agent: agentCfg,
    ...(configError && { configError }),
    ...(configWarning && { configWarning }),
    // backend: native (default, OpenSkydive's own helper app; founder 2026-12-16) or chatgpt (the
    // ChatGPT desktop app's computer-use runtime, at `app`); see src/executor/native/backend.js.
    executor: executorConfig(env, fromFile),
    pollMs: Number(env.OPENSKYDIVE_POLL_MS || fromFile.pollMs || 250),
    logDir: env.OPENSKYDIVE_LOG_DIR || platform.stateDir(),
    // Local run traces (docs/run-traces.md): the folder, or null when "traces": false.
    traces: env.OPENSKYDIVE_TRACES_DIR || (fromFile.traces === false ? null : join(env.OPENSKYDIVE_LOG_DIR || platform.stateDir(), "traces")),
    // Optional MarsDataAI account (docs/account.md): its server and where the device token is kept.
    account: {
      api: String(env.OPENSKYDIVE_ACCOUNT_API || fromFile.account?.api || "https://marsdata.ai").replace(/\/+$/, ""),
      file: env.OPENSKYDIVE_ACCOUNT_FILE || join(platform.stateDir(), "account.json"),
    },
    wechat: wechatConfig(env, fromFile),
  };
}

// Local WeChat (Weixin 4.x) incremental reader. Off only when explicitly configured; the service
// degrades to "unavailable" when no WeChat data root or key file exists on this machine.
export function wechatConfig(env = process.env, fromFile = {}) {
  const w = fromFile.wechat ?? {};
  return {
    enabled: w.enabled !== false && env.OPENSKYDIVE_WECHAT !== "0",
    dataRoot: env.OPENSKYDIVE_WECHAT_ROOT || w.dataRoot || null,
    keysFile: env.OPENSKYDIVE_WECHAT_KEYS || w.keysFile || null,
    privateDir: env.OPENSKYDIVE_WECHAT_DIR || w.privateDir || null,
    pollMs: Number(env.OPENSKYDIVE_WECHAT_POLL_MS || w.pollMs || 5000),
    selfUsername: w.selfUsername || null,
  };
}

// Executor settings: the file's `executor` object ({backend, nativeApp, socket}) and the older
// top-level `chatgptApp`, overridden by OPENSKYDIVE_EXECUTOR, OPENSKYDIVE_CHATGPT_APP,
// OPENSKYDIVE_NATIVE_APP and OPENSKYDIVE_NATIVE_SOCKET.
export function executorConfig(env, fromFile = {}) {
  const f = fromFile.executor ?? {};
  const cfg = {
    backend: env.OPENSKYDIVE_EXECUTOR || f.backend || "native",
    app: env.OPENSKYDIVE_CHATGPT_APP || f.app || fromFile.chatgptApp || "/Applications/ChatGPT.app",
  };
  const nativeApp = env.OPENSKYDIVE_NATIVE_APP || f.nativeApp;
  const socket = env.OPENSKYDIVE_NATIVE_SOCKET || f.socket;
  if (nativeApp) cfg.nativeApp = nativeApp;
  if (socket) cfg.socket = socket;
  if (!["chatgpt", "native"].includes(cfg.backend)) throw new Error(`executor backend must be chatgpt or native, not "${cfg.backend}"`);
  return cfg;
}

// API key of a provider: apiKey, the variable named by apiKeyEnv, or the output of apiKeyCommand
// (an argv array, e.g. a Keychain lookup), read once and kept in memory only.
const keyCache = new Map();
export function resolveApiKey(p) {
  if (p.apiKey) return p.apiKey;
  if (p.apiKeyEnv && process.env[p.apiKeyEnv]) return process.env[p.apiKeyEnv];
  if (Array.isArray(p.apiKeyCommand)) {
    const k = p.apiKeyCommand.join("\0");
    if (!keyCache.has(k)) keyCache.set(k, execFileSync(p.apiKeyCommand[0], p.apiKeyCommand.slice(1), { timeout: 10000 }).toString().trim());
    return keyCache.get(k);
  }
  return undefined;
}

// Context window of a planner provider, in tokens: the optional `contextTokens` field of its
// provider entry. The agent derives its memory thresholds from it (see src/agent/projection.js);
// the default is conservative, for small local models.
export const DEFAULT_CONTEXT_TOKENS = 32768;
export const contextTokens = (p) => (Number.isFinite(p?.contextTokens) && p.contextTokens > 0 ? p.contextTokens : DEFAULT_CONTEXT_TOKENS);
