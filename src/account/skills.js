// Synced account skills (docs/account.md): written into <playbooks dir>/synced/ as Markdown
// playbooks so the user's own files in <playbooks dir>/*.md are never touched or overwritten.
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { playbookDir } from "../agent/playbooks.js";

const MAX_CHARS = 8000;

export function syncedDir(baseDir = playbookDir()) {
  return join(baseDir, "synced");
}

function safeStem(name, fallback = "skill") {
  const clean = String(name ?? "").trim().replace(/[/\\:*?"<>|\0\r\n]+/g, "_").replace(/^\.+/, "_").slice(0, 64);
  return clean || String(fallback).replace(/[^a-zA-Z0-9_-]/g, "") || "skill";
}

function formatSkill(skill) {
  const name = String(skill.name ?? "").replace(/[\r\n]+/g, " ").trim();
  const triggers = (Array.isArray(skill.triggers) ? skill.triggers : [])
    .map((t) => String(t).replace(/[\r\n]+/g, " ").trim())
    .filter(Boolean);
  const body = String(skill.body ?? "").trim().slice(0, MAX_CHARS);
  return `---\nname: ${name}\ntriggers: ${triggers.join(", ")}\n---\n${body}\n`;
}

// Write enabled skills into <baseDir>/synced/ and remove stale files. Returns the count written.
export function writeSyncedSkills(skills, baseDir = playbookDir()) {
  const dir = syncedDir(baseDir);
  const enabled = (Array.isArray(skills) ? skills : []).filter(
    (s) => s && s.enabled !== false && typeof s.body === "string" && s.body.trim() && Array.isArray(s.triggers) && s.triggers.length,
  );
  if (!enabled.length) {
    clearSyncedSkills(baseDir);
    return 0;
  }
  mkdirSync(dir, { recursive: true });
  const keep = new Set();
  for (const s of enabled) {
    let stem = safeStem(s.name, s.id);
    if (keep.has(`${stem}.md`)) stem = `${stem}-${safeStem(s.id, "dup").slice(0, 8)}`;
    const file = `${stem}.md`;
    keep.add(file);
    writeFileSync(join(dir, file), formatSkill(s), "utf8");
  }
  for (const existing of readdirSync(dir)) {
    if (existing.endsWith(".md") && !keep.has(existing)) {
      rmSync(join(dir, existing), { force: true });
    }
  }
  return keep.size;
}

export function clearSyncedSkills(baseDir = playbookDir()) {
  const dir = syncedDir(baseDir);
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
}

export function countSyncedSkills(baseDir = playbookDir()) {
  const dir = syncedDir(baseDir);
  try { return readdirSync(dir).filter((f) => f.endsWith(".md")).length; } catch { return 0; }
}
