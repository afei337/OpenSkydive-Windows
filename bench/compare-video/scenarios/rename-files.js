// rename-files: five generated photos in osd-compare/photos (three .jpg, two .png) are renamed to
// trip-1 ... trip-5 with their extensions kept. Readback: the folder holds exactly trip-1..trip-5,
// each file is one of the five originals (SHA-256) and carries that original's extension. Any
// assignment of numbers to photos passes; the instruction names no order.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canvas } from "./fixtures/png.js";
import { ROOT, applescript, asq, clearState, ensureRoot, fail, loadState, pass, saveState, sh } from "./lib.js";

const ID = "rename-files";
const DIR = join(ROOT, "photos");
// Name, sky top, sky bottom, ground, sun.
const PHOTOS = [
  ["IMG_0412.jpg", [40, 90, 170], [150, 200, 240], [60, 130, 70], [255, 220, 90]],
  ["IMG_0413.jpg", [250, 120, 80], [255, 200, 140], [90, 70, 60], [255, 245, 200]],
  ["IMG_0415.png", [20, 30, 70], [70, 80, 140], [30, 50, 40], [235, 235, 250]],
  ["IMG_0420.jpg", [90, 170, 220], [210, 235, 250], [220, 200, 150], [255, 255, 255]],
  ["IMG_0421.png", [120, 60, 140], [240, 150, 120], [40, 60, 90], [255, 180, 80]],
];
const ext = (name) => name.slice(name.lastIndexOf(".") + 1).toLowerCase();
const sha = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

// A simple landscape: vertical sky gradient, a sun, a ground band.
function landscape([, top, bottom, ground, sun], i) {
  const W = 960, H = 640, c = canvas(W, H);
  const horizon = 430 + i * 12;
  for (let y = 0; y < horizon; y++) {
    const t = y / horizon;
    c.rect(0, y, W, 1, top.map((v, k) => Math.round(v + (bottom[k] - v) * t)));
  }
  c.rect(0, horizon, W, H - horizon, ground);
  const [sx, sy, r] = [200 + i * 130, 150 + i * 25, 60];
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r) c.set(sx + x, sy + y, sun);
  return c.encode();
}

async function closeFinderWindows() {
  await applescript(`tell application id "com.apple.finder"
    repeat with i from (count Finder windows) to 1 by -1
      try
        if POSIX path of (target of Finder window i as alias) starts with ${asq(DIR)} then close Finder window i
      end try
    end repeat
  end tell`).catch(() => {});
}

export default {
  id: ID,
  apps: ["com.apple.finder"],
  instruction: "Rename the five files in osd-compare/photos to trip-1 to trip-5, keeping their extensions.",
  async setup() {
    ensureRoot();
    await closeFinderWindows();
    rmSync(DIR, { recursive: true, force: true });
    mkdirSync(DIR, { recursive: true });
    const hashes = {};
    for (const [i, p] of PHOTOS.entries()) {
      const out = join(DIR, p[0]);
      if (ext(p[0]) === "png") writeFileSync(out, landscape(p, i));
      else {
        const tmp = join(DIR, `.tmp-${i}.png`);
        writeFileSync(tmp, landscape(p, i));
        await sh("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "85", tmp, "--out", out]);
        rmSync(tmp);
      }
      hashes[p[0]] = sha(out);
    }
    saveState(ID, { hashes });
    await sh("open", ["-g", DIR]);
  },
  async readback() {
    const st = loadState(ID);
    if (!st) return fail("no setup state");
    let names;
    try { names = readdirSync(DIR).filter((n) => !n.startsWith(".")); } catch { return fail("photos folder missing"); }
    const want = Object.entries(st.hashes).map(([n, h]) => ({ ext: ext(n), h }));
    const seen = new Set(), problems = [];
    for (const n of names) {
      const m = n.match(/^trip-([1-5])\.([A-Za-z0-9]+)$/);
      if (!m) { problems.push(`unexpected ${n}`); continue; }
      if (seen.has(m[1])) problems.push(`duplicate trip-${m[1]}`);
      seen.add(m[1]);
      const h = sha(join(DIR, n));
      const orig = want.find((w) => w.h === h);
      if (!orig) problems.push(`${n} is not an original photo`);
      else if (orig.ext !== m[2].toLowerCase()) problems.push(`${n} should end .${orig.ext}`);
    }
    if (seen.size !== 5) problems.push(`${seen.size}/5 trip-N names`);
    return problems.length ? fail(`${names.join(", ")}: ${problems.join("; ")}`) : pass(names.sort().join(", "));
  },
  async reset() {
    await closeFinderWindows();
    rmSync(DIR, { recursive: true, force: true });
    clearState(ID);
  },
  async solve() {
    PHOTOS.map((p) => p[0]).sort().forEach((n, i) => renameSync(join(DIR, n), join(DIR, `trip-${i + 1}.${ext(n)}`)));
  },
};
