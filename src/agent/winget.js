// winget bridge for the built-in agent: search installable Windows packages (read-only) and
// install an exact package id after the user confirmed. Runs hidden, without UI or elevation.
import { execFile } from "node:child_process";

function runWinget(args, timeoutMs) {
  return new Promise((resolve) => {
    execFile("winget", args, { encoding: "utf8", windowsHide: true, timeout: timeoutMs, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
      resolve({ code, output: String(stdout ?? "") + String(stderr ?? ""), error: err });
    });
  });
}

function cleanOutput(text) {
  return String(text ?? "")
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""))
    .filter((l) => l.trim().length > 0)
    .join("\n");
}

export async function searchWinget(query) {
  const q = String(query ?? "").trim();
  if (!q) throw new Error("search query is required");
  const r = await runWinget(["search", "--source", "winget", "--accept-source-agreements", "--disable-interactivity", q], 60000);
  const out = cleanOutput(r.output);
  if (!out) throw new Error(r.error ? `winget search failed: ${r.error.message}` : "winget search returned nothing");
  const lines = out.split("\n").filter((l) => !/^[\s\-\\]+$/.test(l));
  return lines.slice(0, 30).join("\n").slice(0, 1800);
}

export async function installWinget(pkg) {
  const id = String(pkg ?? "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(id)) throw new Error("invalid winget package id");
  const r = await runWinget(["install", "--id", id, "--exact", "--silent", "--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity"], 240000);
  const clean = cleanOutput(r.output);
  const ok = r.code === 0 || /successfully installed|已成功安装|安装成功|already installed|已安装/i.test(clean);
  return { ok, detail: clean.slice(-800) || (r.error ? r.error.message : "(no output)") };
}
