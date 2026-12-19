// Install-path events (docs/usage-log.md, `event` records): install, update and launch at service
// start, then the executor's Accessibility, Screen Recording and helper checks, sent again as
// `permission` only when they change. The records carry versions and booleans, never text.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { eventRecord } from "./record.js";

export const FIRST_CHECK_MS = 20_000;
export const CHECK_EVERY_MS = 6 * 3600_000;

// doctorLines() -> {ax, screen, helper}: booleans, null when the line is missing.
export function permissionsOf(lines) {
  const active = (Array.isArray(lines) ? lines : []).filter((l) => /^executor\[[a-z]+, active\]/.test(l)).map((l) => l.replace(/^executor\[[^\]]+\]\s*/, ""));
  const pick = (re) => { const l = active.find((x) => re.test(x)); return l ? /:\s*ok\b/.test(l) : null; };
  const helper = active.some((l) => /^helper answers/.test(l)) ? true : active.some((l) => /^NOT READY:/.test(l)) ? false : null;
  return { ax: pick(/^(accessibility|ui automation):/), screen: pick(/^(screen recording|window capture):/), helper };
}

export class Lifecycle {
  // usage: UsageLog (event()); file: install.json; version: this build; check(): doctor lines; deps (tests): {now, setTimeout, setInterval}.
  constructor({ usage, file, version, check, log = () => {}, deps = {} }) {
    Object.assign(this, { usage, file, version, check, log });
    this.now = deps.now ?? Date.now;
    this.setTimeout = deps.setTimeout ?? setTimeout;
    this.setInterval = deps.setInterval ?? setInterval;
    this.last = null; // the last {ax, screen, helper} sent
  }

  read() { try { return JSON.parse(readFileSync(this.file, "utf8")); } catch { return null; } }

  save(s) {
    try { mkdirSync(dirname(this.file), { recursive: true }); writeFileSync(this.file, JSON.stringify(s), { mode: 0o600 }); } catch (e) { this.log(`lifecycle: not saved: ${e.message}`); }
  }

  // At service start: install or update when the version is new here; launch comes with the first check.
  start() {
    const s = this.read();
    const at = this.now();
    if (!s) this.emit({ name: "install", at });
    else if (s.version !== this.version) this.emit({ name: "update", at, from_version: s.version });
    this.last = s?.permissions ?? null;
    this.save({ ...(s ?? { installed_at: new Date(at).toISOString() }), version: this.version, launched_at: new Date(at).toISOString(), permissions: this.last });
    this.launchAt = at;
    const t = this.setTimeout(() => { this.runCheck(true).catch(() => {}); }, FIRST_CHECK_MS);
    t?.unref?.();
    const i = this.setInterval(() => { this.runCheck(false).catch(() => {}); }, CHECK_EVERY_MS);
    i?.unref?.();
  }

  // launch: the first check after start (always sent); later checks send `permission` on a change.
  async runCheck(launch) {
    let p = { ax: null, screen: null, helper: null };
    try { p = permissionsOf(await this.check()); } catch (e) { p.helper = false; this.log(`lifecycle: check failed: ${e.message}`); }
    const changed = !this.last || ["ax", "screen", "helper"].some((k) => this.last[k] !== p[k]);
    if (launch) this.emit({ name: "launch", at: this.launchAt ?? this.now(), ...p });
    else if (changed) this.emit({ name: "permission", at: this.now(), ...p });
    this.last = p;
    this.save({ ...(this.read() ?? {}), permissions: p });
    return p;
  }

  emit(fields) {
    try { this.usage.event(eventRecord(fields)); } catch (e) { this.log(`lifecycle: event dropped: ${e.message}`); }
  }
}
