// Task scenarios for the token comparison. The agent gets prompt(s) in natural language; check reads
// the result back on its own (Calculator's AX display, TextEdit by AppleScript, the reply against
// sw_vers and sysctl); cleanup restores what setup changed. Apps open with `open -g` only.
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { SCRATCH, axFind, isRunning, openBackground, quitIfStarted, run, until } from "../compare/apps.js";
import { applescript, asq } from "../compare/osa.js";

const CALC = "com.apple.calculator";
const TE = "com.apple.TextEdit";
const SETTINGS = "com.apple.systempreferences";
const TE_FILE = "bench-tokens.txt";
const TE_TEXT = "你好 OpenSkydive token 42 ✅";
const teDoc = `(first document whose name is ${asq(TE_FILE)})`;
const digits = (s) => String(s ?? "").replace(/[^\d.-]/g, "");

export const TASKS = [
  {
    name: "calculator",
    app: CALC,
    title: "计算器：算 144 × 12 − 15",
    async setup() {
      const was = await isRunning(CALC);
      if (was) await applescript(`tell application id ${asq(CALC)} to quit`);
      await until(async () => !(await isRunning(CALC)), 5000);
      await openBackground(CALC);
      // Calculator restores its last display on launch: clear it with the native executor so the
      // check sees what this run typed.
      const { NativeExecutor } = await import("../../src/executor/native.js");
      const x = new NativeExecutor({}, () => {});
      try { await x.key(CALC, "Escape"); await x.key(CALC, "Escape"); } finally { await x.reset(CALC); await x.close?.(); }
      const v = await until(async () => { const d = (await axFind(CALC, (e) => e.role === "AXStaticText" && e.desc === "Edit field"))?.value; return d === "0" ? d : null; }, 3000);
      if (v !== "0") throw new Error("Calculator display did not clear to 0");
      return { was };
    },
    prompt: () => "Calculator is open. Use it to compute 144 × 12 − 15 (press its keys or buttons) and reply with the number Calculator displays.",
    async check(s, answer) {
      const v = await until(async () => (await axFind(CALC, (e) => e.role === "AXStaticText" && e.desc === "Edit field"))?.value ?? null, 3000);
      const ok = digits(v) === "1713" && digits(answer).includes("1713");
      return { ok, detail: `display ${v}; answer has 1713: ${digits(answer).includes("1713")}` };
    },
    async cleanup(s) { await applescript(`tell application id ${asq(CALC)} to quit`).catch(() => {}); if (s.was) await run("open", ["-g", "-b", CALC]); },
  },
  {
    name: "textedit",
    app: TE,
    title: "文本编辑：在空白文档里输入一行中英文和表情",
    async setup() {
      const path = join(SCRATCH, TE_FILE);
      writeFileSync(path, "");
      const was = await isRunning(TE);
      await openBackground(TE, [path]);
      const open = await until(() => applescript(`tell application id ${asq(TE)} to exists ${teDoc}`).then((r) => r === "true"), 8000);
      if (!open) throw new Error(`TextEdit did not open ${TE_FILE}`);
      return { was };
    },
    prompt: () => `TextEdit has an empty document named "${TE_FILE}" open. Type exactly this text into it, nothing else: ${TE_TEXT}`,
    async check() {
      const t = await until(async () => { const v = await applescript(`tell application id ${asq(TE)} to get text of ${teDoc}`); return v.trim() === TE_TEXT ? v : null; }, 3000)
        ?? await applescript(`tell application id ${asq(TE)} to get text of ${teDoc}`).catch((e) => e.message);
      const ok = String(t).trim() === TE_TEXT;
      // A failure keeps the whole error (a timeout reads as "Command failed" too) and every document,
      // so text that landed in another window shows up in the row.
      if (ok) return { ok, detail: JSON.stringify(t).slice(0, 120) };
      const docs = await applescript(`tell application id ${asq(TE)} to get name of every document`).catch((e) => `unreadable: ${e.message}`);
      return { ok, detail: `${JSON.stringify(String(t).slice(-300))}; documents: ${docs}` };
    },
    async cleanup(s) {
      // A close that fails (TextEdit busy in a menu or a sheet) leaves the document open for the next
      // run: report it instead of swallowing it.
      await applescript(`tell application id ${asq(TE)} to close ${teDoc} saving no`).catch((e) => { throw new Error(`close ${TE_FILE}: ${e.message}`); });
      await quitIfStarted(TE, s.was);
    },
  },
  {
    name: "settings",
    app: SETTINGS,
    title: "系统设置：读出关于本机里的 macOS 版本和芯片",
    async setup() {
      const was = await isRunning(SETTINGS);
      await run("open", ["-g", "x-apple.systempreferences:com.apple.SystemProfiler.AboutExtension"]);
      await until(async () => (await axFind(SETTINGS, (e) => e.role === "AXWindow" && e.title === "About", 50)), 15000, 300);
      return { was, version: await run("sw_vers", ["-productVersion"]), chip: await run("sysctl", ["-n", "machdep.cpu.brand_string"]) };
    },
    prompt: () => "System Settings is open on the About pane. Read the macOS version and the chip shown there and reply with both.",
    async check(s, answer) {
      const a = String(answer);
      const ok = a.includes(s.version) && a.toLowerCase().includes(s.chip.replace(/^Apple\s+/i, "").toLowerCase());
      return { ok, detail: `wants ${s.version} and ${s.chip}` };
    },
    cleanup: (s) => quitIfStarted(SETTINGS, s.was),
  },
];
