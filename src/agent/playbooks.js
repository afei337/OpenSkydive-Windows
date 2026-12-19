// Playbooks: the user's own notes for a recurring task, sent to the deciding agent with the
// instruction that names it. The deciding agent (a lean Claude Code session, Antigravity or the
// built-in planner) reads no files, so what only the user knows ("yesterday's film" is this 剪映
// draft, each clip starts at these times) reaches it this way.
// A playbook is a Markdown file in the playbooks folder beside config.json
// (~/.config/openskydive/playbooks/*.md on macOS; OPENSKYDIVE_PLAYBOOKS overrides the folder).
// Its first lines name the words that bring it in:
//   ---
//   triggers: 昨天的视频, 昨天的片子
//   ---
//   <the notes>
// An instruction that contains a trigger (letter case ignored) gets the playbook's text appended.
// Files are read on each instruction, so an edit applies to the next one without a restart.
// Built-in skills ship the same way: skills/<name>/SKILL.md with `playbook: true` and triggers in its
// header (under metadata is fine). They come in only when none of the user's own playbooks matches,
// so a user's notes for a task always win over the generic skill.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { platform } from "../platform/index.js";

const MAX_CHARS = 8000; // per playbook: notes, not a manual
export const BUILTIN_DIR = fileURLToPath(new URL("../../skills/", import.meta.url));

export function playbookDir(env = process.env) {
  return env.OPENSKYDIVE_PLAYBOOKS || join(dirname(platform.configFile(env)), "playbooks");
}

export function syncedPlaybookDir(env = process.env) {
  return join(playbookDir(env), "synced");
}

// {name, triggers, body} of one playbook file's text.
export function parsePlaybook(name, text) {
  const m = /^---\s*\n([\s\S]*?)\n---\s*\n?/.exec(text);
  const head = m ? m[1] : "";
  const nameLine = /^\s*name:\s*(.+)$/m.exec(head);
  const line = /^\s*triggers:\s*(.+)$/m.exec(head);
  const triggers = line ? line[1].split(/[,，、]/).map((t) => t.trim()).filter(Boolean) : [];
  const playbook = /^\s*playbook:\s*true\s*$/m.test(head);
  return {
    name: nameLine ? nameLine[1].trim() : name,
    triggers,
    playbook,
    body: (m ? text.slice(m[0].length) : text).trim().slice(0, MAX_CHARS),
  };
}

function readPlaybooksIn(dir) {
  let files = [];
  try { files = readdirSync(dir).filter((f) => f.endsWith(".md")).sort(); } catch { return []; }
  const out = [];
  for (const f of files) {
    try { out.push(parsePlaybook(basename(f, ".md"), readFileSync(join(dir, f), "utf8"))); } catch { /* unreadable: skipped */ }
  }
  return out;
}

export function loadPlaybooks(dir = playbookDir()) {
  const local = readPlaybooksIn(dir);
  const localNames = new Set(local.map((b) => b.name.toLowerCase()));
  const synced = readPlaybooksIn(join(dir, "synced"))
    .filter((b) => !localNames.has(b.name.toLowerCase()))
    .map((b) => ({ ...b, synced: true }));
  return [...local, ...synced];
}

// Built-in skills that serve as playbooks: skills/<name>/SKILL.md marked `playbook: true`.
export function loadBuiltin(dir = BUILTIN_DIR) {
  let names = [];
  try { names = readdirSync(dir).sort(); } catch { return []; }
  const out = [];
  for (const n of names) {
    const file = join(dir, n, "SKILL.md");
    if (!existsSync(file)) continue;
    try {
      const b = parsePlaybook(n, readFileSync(file, "utf8"));
      if (b.playbook) out.push({ ...b, builtin: true });
    } catch { /* unreadable: skipped */ }
  }
  return out;
}

// The playbooks whose triggers appear in text.
export function matchPlaybooks(text, books = loadPlaybooks()) {
  const t = String(text ?? "").toLowerCase();
  return books.filter((b) => b.body && b.triggers.some((w) => t.includes(w.toLowerCase())));
}

export function withPlaybooks(text, books, builtin = loadBuiltin()) {
  const own = matchPlaybooks(text, books);
  const hit = own.length ? own : matchPlaybooks(text, builtin);
  if (!hit.length) return text;
  const head = (b) => (b.builtin ? `[Skill "${b.name}": OpenSkydive's built-in guide for this kind of task]` : `[Playbook "${b.name}": the user's own notes for this task]`);
  return `${text}\n\n${hit.map((b) => `${head(b)}\n${b.body}`).join("\n\n")}`;
}
