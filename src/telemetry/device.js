// The device object of a usage-log upload (docs/usage-log.md): versions and kinds only, read once.
// No hardware id, host name or user name: the signed-in device token already says which device it is.
import { execFileSync } from "node:child_process";
import { release, arch } from "node:os";

function osVersion() {
  if (process.platform !== "darwin") return release();
  try { return execFileSync("sw_vers", ["-productVersion"], { encoding: "utf8", timeout: 2000 }).trim(); } catch { return release(); }
}

export function deviceInfo({ version, executor }) {
  let cached = null;
  return () => (cached ??= {
    app_version: String(version),
    platform: process.platform === "win32" ? "win32" : "darwin",
    os_version: osVersion().slice(0, 32),
    arch: arch(),
    executor: executor === "chatgpt" ? "chatgpt" : "native",
    locale: (Intl.DateTimeFormat().resolvedOptions().locale || "und").slice(0, 16),
  });
}
