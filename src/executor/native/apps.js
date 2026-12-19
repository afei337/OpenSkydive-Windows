// Bundle ids that several processes share. 剪映 (com.lemon.lvpro) runs its main app beside a tray
// helper and nested service apps with the same id, and a helper built before InstancePick (native/
// Sources/OSDNativeSupport/InstancePick.swift) took the first one listed: "no accessible window for
// VideoFusion-macOSTrayHelper". The service asks LaunchServices once which process is the
// Foreground (Dock) one and sends the helper that app's path instead, which names one process.
// Several Foreground copies (a browser beside a debug-port or test copy a tool started) are left to
// the helper, which ranks the copy LaunchServices opens for the id first; list order is arbitrary.
import { execFile } from "node:child_process";

const BUNDLE_ID = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+){2,}$/;
const TTL_MS = 60000;

// lsappinfo output -> path of the one Foreground instance when more than one process has the id;
// null when none or several are Foreground.
export function foregroundPath(findOut, infos) {
  const asns = String(findOut).match(/ASN:0x[0-9a-f]+-0x[0-9a-f]+/gi) ?? [];
  if (asns.length < 2) return null;
  const paths = infos.filter((info) => /type="([^"]+)"/.exec(info)?.[1] === "Foreground")
    .map((info) => /bundle path="([^"]+)"/.exec(info)?.[1]).filter(Boolean);
  return paths.length === 1 ? paths[0] : null;
}

const run = (args) => new Promise((ok) => execFile("/usr/bin/lsappinfo", args, { timeout: 3000 }, (e, out) => ok(e ? "" : String(out))));

export class AppNames {
  constructor({ exec = run, now = Date.now, winPaths } = {}) {
    this.exec = exec;
    this.now = now;
    this.winPaths = winPaths; // Windows: friendly name -> App Paths executable (optional)
    this.cache = new Map(); // bundle id -> {path|null, at}
  }

  // The name to send the helper for `app`: a shared bundle id becomes its Foreground app's path.
  async resolve(app) {
    if (typeof app !== "string") return app;
    if (!BUNDLE_ID.test(app)) {
      if (!this.winPaths) return app;
      try { const mapped = await this.winPaths(app); return mapped || app; } catch { return app; }
    }
    const hit = this.cache.get(app);
    if (hit && this.now() - hit.at < TTL_MS) return hit.path ?? app;
    const found = await this.exec(["find", `bundleid=${app}`]);
    const asns = found.match(/ASN:0x[0-9a-f]+-0x[0-9a-f]+/gi) ?? [];
    let path = null;
    if (asns.length > 1) {
      const infos = await Promise.all(asns.map((a) => this.exec(["info", "-only", "bundlepath", "-only", "applicationtype", a])));
      path = foregroundPath(found, infos);
    }
    this.cache.set(app, { path, at: this.now() });
    return path ?? app;
  }

  forget(app) { this.cache.delete(app); }
}
