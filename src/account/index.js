// The optional MarsDataAI account (docs/account.md): sign-in through the website with a loopback
// PKCE callback, the device token, and the hosted model it unlocks. Signed out, every call here is a
// no-op and the service works exactly as before.
import { randomBytes, createHash } from "node:crypto";
import { hostname } from "node:os";
import { AccountStore } from "./store.js";
import { AccountApi, AccountApiError } from "./api.js";
import { countSyncedSkills } from "./skills.js";
import { OrderWatch } from "./orders.js";
import { playbookDir } from "../agent/playbooks.js";

export const CLOUD_PROVIDER = "openskydive-cloud";
const STATE_TTL_MS = 10 * 60_000;
const VISION_TOKENS = 2048;
const b64url = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export class Account {
  // cfg: the service config (cfg.account.{api,file}, cfg.providers); deps (tests): {fetch, now, orders}.
  constructor({ cfg, port = 18790, log = () => {}, deps = {} }) {
    this.cfg = cfg;
    this.port = port;
    this.log = log;
    this.now = deps.now ?? Date.now;
    this.playbookDir = deps.playbookDir ?? playbookDir();
    this.store = new AccountStore(cfg.account.file);
    this.api = new AccountApi(cfg.account.api, deps.fetch);
    this.pending = new Map(); // state -> {verifier, redirect, at}
    this.orders = new OrderWatch(this, deps.orders); // a checkout's order, watched until paid
    this.applyProvider();
  }

  get token() { return this.store.load().token ?? null; }
  redirectUri() { return `http://127.0.0.1:${this.port}/account/callback`; }

  status() {
    const s = this.store.load();
    const a = s.account ?? {};
    return {
      signed_in: !!s.token, user_id: s.token ? a.user_id ?? null : null, email: a.email ?? null, plan: a.plan ?? null, plan_ends_at: a.plan_ends_at ?? null,
      credits: a.credits ?? null, hosted_model: a.gateway ? CLOUD_PROVIDER : null, voice: !!(s.token && a.voice?.path), use_hosted: s.use_hosted !== false,
      memory_sync: !!s.memory_sync, skills_synced: s.token ? countSyncedSkills(this.playbookDir) : 0, server: this.cfg.account.api,
      ...this.orders.view(),
      ...(this.usage?.status() ?? { usage_log: false, usage_queued: 0 }),
    };
  }

  // The planner provider while a plan is active and the user keeps "Use hosted model" on (the
  // default once they pay); null otherwise, so the Model settings decide as before.
  // `preferred`: the provider the user picked; a hosted one they picked wins over the default.
  hostedProvider(preferred) {
    const s = this.store.load();
    if (!s.token || s.use_hosted === false) return null;
    const names = (this.cfg.providers ?? []).map((p) => p.name).filter(isCloud);
    return names.includes(preferred) ? preferred : names.includes(CLOUD_PROVIDER) ? CLOUD_PROVIDER : null;
  }

  setUseHosted(enabled) {
    this.store.update({ use_hosted: !!enabled });
    return this.status();
  }

  // Step 1-2 of the sign-in: a URL for the default browser.
  login() {
    for (const [k, v] of this.pending) if (this.now() - v.at > STATE_TTL_MS) this.pending.delete(k);
    const state = b64url(randomBytes(24));
    const verifier = b64url(randomBytes(32));
    const challenge = b64url(createHash("sha256").update(verifier).digest());
    this.pending.set(state, { verifier, redirect: this.redirectUri(), at: this.now() });
    const q = new URLSearchParams({
      state, code_challenge: challenge, code_challenge_method: "S256", redirect_uri: this.redirectUri(), device: hostname().slice(0, 60),
    });
    return { url: `${this.cfg.account.api}/openskydive/connect?${q}`, state };
  }

  // Step 4: the browser came back with ?code&state (or ?error).
  async callback(params) {
    const state = params.get("state");
    const p = state && this.pending.get(state);
    if (!p || this.now() - p.at > STATE_TTL_MS) throw new AccountApiError(400, "bad_state", "This sign-in link expired. Start again from OpenSkydive.");
    this.pending.delete(state);
    if (params.get("error")) throw new AccountApiError(400, params.get("error"), params.get("error_description") ?? "Sign-in was cancelled.");
    const code = params.get("code");
    if (!code) throw new AccountApiError(400, "no_code", "The website sent no sign-in code.");
    const r = await this.api.call("POST", "/api/openskydive/device/token", { body: { code, code_verifier: p.verifier, redirect_uri: p.redirect } });
    if (!r.token) throw new AccountApiError(502, "no_token", "The server answered without a token.");
    this.store.save({ ...this.store.load(), token: r.token, account: r.account ?? null, memory_sent: [] });
    this.applyProvider();
    this.usage?.signedIn?.(); // install-path events held while signed out, then the sign-in (docs/usage-log.md)
    this.log(`account: signed in as ${r.account?.email ?? "?"} (plan ${r.account?.plan ?? "none"})`);
    return this.status();
  }

  // Re-read the account (plan, credits, gateway). A refused token signs out.
  async refresh() {
    const token = this.token;
    if (!token) return this.status();
    try {
      const r = await this.api.call("GET", "/api/openskydive/me", { token });
      this.store.update({ account: r.account ?? null });
    } catch (e) {
      if (e.status === 401) { this.forget("token refused"); } else throw e;
    }
    this.applyProvider();
    return this.status();
  }

  async logout() {
    const token = this.token;
    if (token) await this.api.call("DELETE", "/api/openskydive/device/token", { token }).catch((e) => this.log(`account: revoke failed: ${e.message}`));
    this.forget("signed out");
    return this.status();
  }

  forget(why) {
    this.orders.stop();
    this.usage?.clear(); // signed out: no usage record is kept
    this.store.clear();
    this.applyProvider();
    this.log(`account: ${why}`);
  }

  // The hosted models of an active plan as providers (in memory only; the token never reaches the
  // config file): the default as "openskydive-cloud", the others as "openskydive-cloud-<word>".
  // Removed again when the plan or the sign-in ends.
  applyProvider(cfg = this.cfg) {
    if (!Array.isArray(cfg.providers)) return;
    const s = this.store.load();
    const g = s.token ? s.account?.gateway : null;
    cfg.providers = cfg.providers.filter((p) => !isCloud(p.name));
    if (!g?.base_url) return;
    for (const [i, m] of cloudModels(g).entries()) {
      const levels = { ...(m.reasoning_style && { reasoningStyle: m.reasoning_style }), ...(m.default_reasoning && { reasoningDefault: m.default_reasoning }) };
      const context = m.context_tokens ?? g.context_tokens;
      cfg.providers.push({
        name: cloudName(m.id, i), baseUrl: g.base_url, model: m.id, convention: m.convention ?? g.convention ?? "norm1000",
        // The gateway thinks at low by default even for grounding, so 256 tokens could end before the answer.
        stream: true, apiKey: s.token, ...levels, maxTokens: VISION_TOKENS, ...(context && { contextTokens: context }),
      });
    }
  }
}

// gateway.models, default first; a server that sends only gateway.model has one model.
export function cloudModels(g) {
  const list = Array.isArray(g?.models) ? g.models.filter((m) => m?.id) : [];
  return list.length ? list : g?.model ? [{ id: g.model, convention: g.convention }] : [];
}
export const cloudName = (id, i) => i === 0 ? CLOUD_PROVIDER : `${CLOUD_PROVIDER}-${String(id).trim().split(/\s+/).pop().toLowerCase().replace(/[^a-z0-9.-]/g, "")}`;
export const isCloud = (name) => name === CLOUD_PROVIDER || String(name ?? "").startsWith(`${CLOUD_PROVIDER}-`);
