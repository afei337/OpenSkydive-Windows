// Screenshots for What's New (app/WhatsNew): one picture per update and interface language.
//
//   openskydive queue -- node app/whats-new-shots.js [--app <OpenSkydive.app>] [--only <slug>[,<slug>]] [--lang en,zh-Hans,zh-Hant]
//
// For each update in app/WhatsNew/whats-new.json with a `shot` (the app's launch options, such as
// ["--show", "settings", "--settings-tab", "general"]), it starts a copy of the built app (app/build/OpenSkydive.app
// by default) in each language with those options and --window-list, captures the largest window it opened with
// `screencapture -l`, and writes app/WhatsNew/<slug>.<lang>.webp (at most 1200 px wide, alpha kept).
// The copy finds the running service and leaves the login item alone (scripted launches do); it never takes focus.
// Run it in the live queue: the copy shows its windows on screen for a few seconds.
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const APP_DIR = dirname(fileURLToPath(import.meta.url));
const FEED_DIR = join(APP_DIR, "WhatsNew");
export const LANGUAGES = ["en", "zh-Hans", "zh-Hant"];
const MAX_WIDTH = 1200;
/** After the window list appears: onboarding's backdrop decodes in over 2.4 s, the voice glow settles. */
const SETTLE_MS = 3500;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function option(name, fallback) {
  const i = process.argv.indexOf(name);
  return i > 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
}

/** "<surface> <windowNumber> <class> <w>x<h> key=…" lines (AppDelegate.writeWindowList) → the largest window. */
export function largestWindow(text) {
  const windows = text.trim().split("\n").filter(Boolean).map((line) => {
    const [, id, , size] = line.split(" ");
    const [w, h] = size.split("x").map(Number);
    return { id: Number(id), area: w * h };
  });
  return windows.sort((a, b) => b.area - a.area)[0]?.id;
}

async function shoot(app, item, lang, scratch) {
  const list = join(scratch, `${item.slug}.${lang}.txt`);
  const png = join(scratch, `${item.slug}.${lang}.png`);
  const out = join(FEED_DIR, `${item.slug}.${lang}.webp`);
  const args = [...item.shot, "--window-list", list, "-AppleLanguages", `(${lang})`];
  const child = spawn(join(app, "Contents/MacOS/OpenSkydive"), args, { stdio: "ignore" });
  const exited = new Promise((r) => child.once("exit", r));
  try {
    for (let waited = 0; !existsSync(list); waited += 200) {
      if (waited > 20000) throw new Error(`${item.slug} (${lang}): the app wrote no window list`);
      if (child.exitCode !== null) throw new Error(`${item.slug} (${lang}): the app exited with ${child.exitCode}`);
      await sleep(200);
    }
    await sleep(SETTLE_MS);
    const id = largestWindow(readFileSync(list, "utf8"));
    if (!id) throw new Error(`${item.slug} (${lang}): no window to capture`);
    execFileSync("screencapture", ["-x", "-o", `-l${id}`, png]);
    const width = Number(execFileSync("sips", ["-g", "pixelWidth", png], { encoding: "utf8" }).match(/pixelWidth: (\d+)/)[1]);
    const resize = width > MAX_WIDTH ? ["-resize", String(MAX_WIDTH), "0"] : [];
    execFileSync("cwebp", ["-quiet", "-q", "88", "-alpha_q", "100", ...resize, png, "-o", out]);
    console.log(`wrote ${out}`);
  } finally {
    child.kill("SIGTERM");
    await Promise.race([exited, sleep(5000)]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
}

async function main() {
  const app = option("--app", join(APP_DIR, "build/OpenSkydive.app"));
  if (!existsSync(join(app, "Contents/MacOS/OpenSkydive"))) throw new Error(`no app at ${app}; run app/build.sh first`);
  const only = option("--only", "").split(",").filter(Boolean);
  const langs = option("--lang", LANGUAGES.join(",")).split(",");
  const feed = JSON.parse(readFileSync(join(FEED_DIR, "whats-new.json"), "utf8"));
  const items = feed.releases.flatMap((r) => r.items).filter((i) => i.shot && (!only.length || only.includes(i.slug)));
  const scratch = mkdtempSync(join(tmpdir(), "whats-new-shots-"));
  try {
    for (const item of items) for (const lang of langs) await shoot(app, item, lang, scratch);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
