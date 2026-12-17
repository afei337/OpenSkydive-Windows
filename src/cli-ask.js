// `openskydive ask "<instruction>"` delegates a local desktop task to the running OpenSkydive
// service (its built-in agent / HUD) and prints the final answer. Built so other chats and bots
// can hand local-computer work to OpenSkydive with one command.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

export function askUsage() {
  return "usage: openskydive ask \"<instruction>\" [--provider <name>] [--effort high|low|none|max] [--background] [--continue] [--json] [--timeout <seconds>]";
}

export async function ask(args = []) {
  const parts = [];
  let provider, effort, background = false, cont = false, jsonOut = false, timeoutSec = 600;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--provider") { provider = args[++i]; continue; }
    if (a === "--effort") { effort = args[++i]; continue; }
    if (a === "--background" || a === "--bg") { background = true; continue; }
    if (a === "--continue") { cont = true; continue; }
    if (a === "--json") { jsonOut = true; continue; }
    if (a === "--timeout") { timeoutSec = Number(args[++i]) || timeoutSec; continue; }
    parts.push(a);
  }
  const instruction = parts.join(" ").trim();
  if (!instruction) { console.error(askUsage()); return 2; }
  const port = Number(process.env.OPENSKYDIVE_PORT || 18790);
  const base = `http://127.0.0.1:${port}`;
  const healthy = async () => { try { const r = await fetch(base + "/health"); return r.ok; } catch { return false; } };
  let ok = await healthy();
  if (!ok && process.platform === "win32") {
    try {
      const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
      const script = join(root, "scripts", "windows-start.ps1");
      if (existsSync(script)) spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script], { windowsHide: true, timeout: 25000 });
    } catch { /* fall through to the clear error below */ }
    for (let i = 0; i < 40 && !ok; i++) { ok = await healthy(); if (!ok) await sleep(300); }
  }
  if (!ok) { console.error(`OpenSkydive 服务未运行（${base}）。请先运行 windows-start.cmd 或启动 OpenSkydive HUD。`); return 1; }

  const body = { instruction, thread: cont ? "continue" : "new" };
  if (provider) body.provider = provider;
  if (effort) body.effort = effort;
  if (background) { body.background = true; body.mode = "background"; }
  let res;
  try {
    res = await fetch(base + "/agent", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch (e) { console.error("连接 OpenSkydive 失败：" + (e.message || e)); return 1; }
  const text = await res.text();
  let started = null;
  try { started = JSON.parse(text); } catch { /* not json */ }
  if (!res.ok) { console.error("OpenSkydive 拒绝了任务：" + (started?.error || text.slice(0, 300))); return 1; }
  const runId = started.run_id;

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new Error("timeout")), Math.max(30, timeoutSec) * 1000);
  let final = null;
  let reader = null;
  try {
    const ev = await fetch(`${base}/events?run_id=${encodeURIComponent(runId)}`, { signal: ctl.signal });
    reader = ev.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    while (!final) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        let e; try { e = JSON.parse(line.slice(5)); } catch { continue; }
        if (!jsonOut) {
          if (e.type === "tool" && e.state === "started") console.error(`  · ${e.name}${e.args?.app ? " " + e.args.app : ""}`);
          else if (e.type === "tool" && e.state === "failed" && e.note) console.error(`    ! ${String(e.note).slice(0, 160)}`);
        }
        if (e.type === "final") { final = e; break; }
      }
    }
  } catch (e) {
    if (!final) { console.error("等待 OpenSkydive 结果超时或被中断：" + (e.message || e)); clearTimeout(timer); return 1; }
  }
  clearTimeout(timer);
  if (reader) { try { await reader.cancel(); } catch { /* ignore */ } }
  if (!final) { console.error("没有收到 OpenSkydive 的最终结果。"); return 1; }
  if (jsonOut) console.log(JSON.stringify(final, null, 2));
  else console.log(final.text || (final.ok ? "已完成。" : "未完成。"));
  return final.ok ? 0 : 1;
}
