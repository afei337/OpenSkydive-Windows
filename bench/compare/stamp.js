// What a run was measured on, so anyone can compare their numbers with ours: repository commit,
// machine, OS, Node and the version of every compared tool. No host name, user name or path.
import { execFile } from "node:child_process";
import { cpus, totalmem } from "node:os";

const sh = (cmd, args) => new Promise((ok) => execFile(cmd, args, { timeout: 10000 }, (e, out) => ok(e ? null : out.trim())));
const plist = (app, key = "CFBundleShortVersionString") => sh("defaults", ["read", `${app}/Contents/Info.plist`, key]);

export async function stamp() {
  const root = new URL("../../", import.meta.url).pathname;
  // Results are left out: a run writes each tool's results/<tool>.json before the next tool starts,
  // which would mark every later tool of the same run as measured on modified code.
  const dirty = await sh("git", ["-C", root, "status", "--porcelain", "--", "src", "native", "bench/compare", ":(exclude)bench/compare/results"]);
  return {
    commit: await sh("git", ["-C", root, "rev-parse", "--short=12", "HEAD"]),
    dirty: Boolean(dirty),
    machine: {
      model: await sh("sysctl", ["-n", "hw.model"]),
      chip: (await sh("sysctl", ["-n", "machdep.cpu.brand_string"])) ?? cpus()[0]?.model,
      cores: cpus().length,
      memoryGb: Math.round(totalmem() / 2 ** 30),
    },
    macos: await sh("sw_vers", ["-productVersion"]),
    node: process.version,
    tools: {
      native: await plist("/Applications/OpenSkydive.app"),
      chatgpt: await plist("/Applications/ChatGPT.app"),
      "agent-desktop": (await sh(process.env.AGENT_DESKTOP_BIN || "agent-desktop", ["--version"]))?.split("\n")[0] ?? null,
    },
  };
}
