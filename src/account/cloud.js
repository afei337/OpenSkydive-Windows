// What a signed-in account adds (docs/account.md): plans and checkout, log upload for remote
// troubleshooting, long-term memory across machines, and the signed support identity.
import { readFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { release, platform as osName, arch } from "node:os";
import { AccountApiError } from "./api.js";
import { writeSyncedSkills, clearSyncedSkills, countSyncedSkills } from "./skills.js";

// Shown only while the server's plan list cannot be read; the server is the source of truth.
export const FALLBACK_PLANS = [
  { id: "starter", name: "Starter", usd: 1.9, cny: 12.9, period: "month" },
  { id: "pro", name: "Pro", usd: 26.9, cny: 179, period: "month" },
  { id: "max", name: "Max", usd: 100, cny: 669, period: "month" },
];
const LOG_TAIL = 2 * 1024 * 1024;
const MEMORY_NOTES = 40;
// Observation lines worth keeping across machines: the user's own words (🔴) and finished tasks (✅).
const KEEP = /^\* (🔴|✅) \(\d\d:\d\d\) (.+)$/u;

// Bearer tokens, API keys and passwords are cut out of anything uploaded.
export function redact(text) {
  return String(text)
    .replace(/(bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, "$1[redacted]")
    .replace(/\b(sk|pk|rk|xox[abp]|ghp|gho|AIza)[-_A-Za-z0-9]{16,}/g, "[redacted]")
    .replace(/("?(?:api[_-]?key|token|password|secret)"?\s*[:=]\s*"?)[^"\s,}]{6,}/gi, "$1[redacted]");
}

export class Cloud {
  constructor(account, { logDir, version, doctor = async () => [], playbookDir } = {}) {
    Object.assign(this, { account, logDir, version, doctor, playbookDir: playbookDir ?? account.playbookDir });
    this.notes = []; // newest memory notes, for the planner's system prompt
  }

  need() {
    const token = this.account.token;
    if (!token) throw new AccountApiError(401, "signed_out", "Sign in to OpenSkydive first.");
    return token;
  }

  async plans() {
    try { return { plans: (await this.account.api.call("GET", "/api/openskydive/plans", { timeoutMs: 8000 })).plans, live: true }; }
    catch { return { plans: FALLBACK_PLANS, live: false }; }
  }

  // Opens Stripe Checkout and watches the order it made, so the plan switches on by itself once paid.
  async checkout(plan, currency = "USD") {
    const r = await this.account.api.call("POST", "/api/openskydive/checkout", { token: this.need(), body: { plan, currency } });
    this.account.orders.watch(r.order_no, plan);
    return r;
  }

  // The files a log upload sends, read now; the consent sheet shows their names and sizes first.
  async logFiles() {
    const files = [];
    const log = join(this.logDir, "openskydive.log");
    if (existsSync(log)) {
      const size = statSync(log).size;
      const buf = readFileSync(log);
      files.push({ name: "openskydive.log", text: redact(buf.subarray(Math.max(0, size - LOG_TAIL)).toString("utf8")) });
    }
    const doctor = await this.doctor().catch((e) => [`doctor failed: ${e.message}`]);
    files.push({ name: "doctor.txt", text: redact(doctor.join("\n")) });
    files.push({ name: "system.txt", text: `openskydive ${this.version}\nos ${osName()} ${release()} ${arch()}\nnode ${process.version}\n` });
    return files;
  }

  async preview() {
    return { files: (await this.logFiles()).map((f) => ({ name: f.name, bytes: Buffer.byteLength(f.text) })) };
  }

  async uploadLogs({ note = "", client = "app" } = {}) {
    const token = this.need();
    const files = await this.logFiles();
    if (note) files.push({ name: "note.txt", text: String(note).slice(0, 4000) });
    return this.account.api.call("POST", "/api/openskydive/logs", { token, body: { reason: "support", client, files }, timeoutMs: 60000 });
  }

  // Long-term memory -------------------------------------------------------------------------

  async setMemorySync(enabled) {
    this.account.store.update({ memory_sync: !!enabled });
    if (enabled) await this.pullMemory().catch(() => {});
    else this.notes = [];
    return this.account.status();
  }

  async pullMemory() {
    const s = this.account.store.load();
    if (!s.token || !s.memory_sync) { this.notes = []; return { notes: [] }; }
    const r = await this.account.api.call("GET", "/api/openskydive/memory", { token: s.token });
    this.notes = (r.notes ?? []).slice(-MEMORY_NOTES);
    return { notes: r.notes ?? [] };
  }

  async listMemory() { this.need(); return this.pullMemory(); }

  async deleteMemory(id) {
    await this.account.api.call("DELETE", `/api/openskydive/memory/${encodeURIComponent(id)}`, { token: this.need() });
    this.notes = this.notes.filter((n) => n.id !== id);
    return { ok: true };
  }

  // After a run: add the thread's 🔴 and ✅ observation lines not yet sent. Times are dropped, so a
  // line seen again in a later observation is not sent twice. Never throws.
  async pushObservations(observations) {
    const s = this.account.store.load();
    if (!s.token || !s.memory_sync || !observations) return 0;
    const sent = new Set(s.memory_sent ?? []);
    const fresh = [];
    for (const line of String(observations).split("\n")) {
      const m = line.trim().match(KEEP);
      if (!m) continue;
      const text = `${m[1]} ${m[2].trim()}`.slice(0, 500);
      if (!sent.has(text)) { sent.add(text); fresh.push({ text }); }
    }
    if (!fresh.length) return 0;
    try {
      await this.account.api.call("POST", "/api/openskydive/memory", { token: s.token, body: { notes: fresh.slice(0, 50) } });
      this.account.store.update({ memory_sent: [...sent].slice(-500) });
      await this.pullMemory().catch(() => {});
      return fresh.length;
    } catch (e) { this.account.log(`account: memory not saved: ${e.message}`); return 0; }
  }

  // Appended to the planner's system prompt while memory sync is on.
  memoryBlock() {
    if (!this.notes.length || !this.account.store.load().memory_sync) return "";
    return "\n\nLong-term memory from the user's earlier sessions, oldest first (context only; the user's current words win):\n" +
      this.notes.map((n) => `- ${String(n.text).slice(0, 300)}`).join("\n");
  }

  async supportIdentity() {
    return this.account.api.call("GET", "/api/openskydive/support/identity", { token: this.need() });
  }

  // Synced account skills --------------------------------------------------------------------

  async pullSkills() {
    const token = this.account.token;
    if (!token) { this.clearSkills(); return { skills: [], synced: 0 }; }
    const r = await this.account.api.call("GET", "/api/openskydive/skills", { token });
    const skills = Array.isArray(r.skills) ? r.skills : [];
    const synced = writeSyncedSkills(skills, this.playbookDir);
    return { skills, synced };
  }

  clearSkills() { clearSyncedSkills(this.playbookDir); }
  syncedSkillCount() { return countSyncedSkills(this.playbookDir); }
}
