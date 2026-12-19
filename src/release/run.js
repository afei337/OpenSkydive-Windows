// Release steps: status, prepare (a notarized candidate from a fresh clone of origin/main), publish (only on
// an explicit confirmation) and discard. A candidate lives in ~/.local/state/openskydive/release until it is
// published or replaced; publish refuses a candidate whose base is no longer origin/main (docs/releasing.md).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { bumpVersion, draftNotes, nextVersion, shipped } from "./plan.js";
import { buildWindows } from "./windows.js";

export const REPO = "Mars-CRM-Agent/OpenSkydive";
const URL = `https://github.com/${REPO}`;
export const STATE = process.env.OPENSKYDIVE_RELEASE_DIR || join(homedir(), ".local/state/openskydive/release");
const CANDIDATE = join(STATE, "candidate.json");

// With inherited stdout execFileSync returns null, so such a step yields "".
const sh = (cmd, args, opts = {}) => (execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts }) ?? "").trim();
const git = (repo, ...args) => sh("git", ["-C", repo, ...args]);
const log = (line) => process.stderr.write(`release: ${line}\n`);

export function readCandidate() {
  try { return JSON.parse(readFileSync(CANDIDATE, "utf8")); } catch { return null; }
}

/** Shipped commits on origin/main since the last v* tag, the next version and whether a candidate is due. */
export function status(repo) {
  git(repo, "fetch", "-q", "origin", "--tags", "--force");
  const head = git(repo, "rev-parse", "origin/main");
  let lastTag = null;
  try { lastTag = git(repo, "describe", "--tags", "--abbrev=0", "--match", "v*", "origin/main"); } catch { /* first release */ }
  const commits = [];
  if (lastTag) {
    const raw = git(repo, "log", "--format=%H%x1f%s%x1f%b%x1e", `${lastTag}..origin/main`);
    for (const rec of raw.split("\x1e").map((r) => r.trim()).filter(Boolean)) {
      const [sha, subject, body] = rec.split("\x1f");
      if (/^release: v/.test(subject)) continue;
      const files = git(repo, "diff-tree", "--no-commit-id", "--name-only", "-r", sha).split("\n").filter(Boolean);
      if (shipped(files)) commits.push({ sha, subject, body });
    }
  }
  const pkg = JSON.parse(git(repo, "show", "origin/main:package.json"));
  const candidate = readCandidate();
  const pending = candidate?.state === "ready" ? candidate : null;
  const changed = lastTag ? commits.length > 0 : true;
  return { head, last_tag: lastTag, next_version: nextVersion(lastTag, pkg.version), commits, candidate: pending,
    due: changed && !(pending && pending.base === head) };
}

/** Builds a notarized candidate of origin/main from a fresh clone, and its Windows installer; never pushes. */
export async function prepare(repo, { notesOnly = false, windows = true } = {}) {
  const s = status(repo);
  if (!s.due) throw new Error(s.candidate ? `candidate v${s.candidate.version} already covers ${s.head.slice(0, 7)}` : "nothing shipped since the last release");
  const version = s.next_version;
  const dir = join(STATE, version);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const notes = join(dir, "notes.md");
  writeFileSync(notes, s.last_tag ? draftNotes(version, s.commits, URL, { windows })
    : `# OpenSkydive v${version}\n\nFirst release of the macOS app, signed and notarized${windows ? ", and of the Windows installer" : ""}.\n`);
  if (notesOnly) return { version, notes };
  const src = join(dir, "src");
  log(`clone ${URL} at ${s.head.slice(0, 7)}`);
  sh("git", ["clone", "-q", "--reference", repo, URL, src]);
  git(src, "checkout", "-q", "-B", "main", s.head);
  const pkgText = readFileSync(join(src, "package.json"), "utf8");
  let commit = s.head;
  if (JSON.parse(pkgText).version !== version) {
    const lockPath = join(src, "package-lock.json");
    const bumped = bumpVersion(pkgText, existsSync(lockPath) ? readFileSync(lockPath, "utf8") : null, version);
    writeFileSync(join(src, "package.json"), bumped.pkg);
    if (bumped.lock) writeFileSync(lockPath, bumped.lock);
    git(src, "commit", "-q", "-m", `release: v${version}`, "-m",
      `Changes:\n- package.json, package-lock.json: version ${version}.\n\nValidation:\n- npm test and app/build.sh --notarize on this commit before publishing.\n\nImpact:\n- Tag v${version} and its GitHub release point here.\n\nTraceability:\n- node bin/release.js prepare / publish (docs/releasing.md).`,
      "--", "package.json", "package-lock.json");
    commit = git(src, "rev-parse", "HEAD");
  }
  log("npm ci"); sh("npm", ["ci", "--no-audit", "--no-fund"], { cwd: src, stdio: ["ignore", "inherit", "inherit"] });
  log("npm test"); sh("npm", ["test"], { cwd: src, stdio: ["ignore", "inherit", "inherit"] });
  if (!process.env.NOTARY_PROFILE && !(process.env.NOTARY_KEY_PATH && process.env.NOTARY_KEY_ID && process.env.NOTARY_ISSUER_ID)) {
    throw new Error("set NOTARY_PROFILE or NOTARY_KEY_PATH, NOTARY_KEY_ID and NOTARY_ISSUER_ID (app/build.sh --notarize)");
  }
  log("app/build.sh --notarize"); sh(join(src, "app/build.sh"), ["--notarize"], { cwd: src, stdio: ["ignore", "inherit", "inherit"] });
  const zip = join(dir, `OpenSkydive-${version}.zip`);
  copyFileSync(join(src, "app/build", `OpenSkydive-${version}.zip`), zip);
  const sha256 = createHash("sha256").update(readFileSync(zip)).digest("hex");
  // The disk image the home page offers Mac visitors (app/dmg.sh: signed, notarized, stapled).
  const dmg = join(dir, `OpenSkydive-${version}.dmg`);
  log("app/dmg.sh"); sh(join(src, "app/dmg.sh"), ["--out", dmg], { cwd: src, stdio: ["ignore", "inherit", "inherit"] });
  const dmg_sha256 = createHash("sha256").update(readFileSync(dmg)).digest("hex");
  // The Windows installer of the same commit, built on a Windows host (src/release/windows.js).
  const win = windows ? await buildWindows({ src, rev: commit, version, outDir: join(dir, "windows") }) : null;
  const candidate = { version, base: s.head, commit, zip, sha256, dmg, dmg_sha256, notes, windows: win, app: join(src, "app/build/OpenSkydive.app"),
    commits: s.commits.map((c) => c.sha), created_at: new Date().toISOString(), state: "ready" };
  writeFileSync(CANDIDATE, `${JSON.stringify(candidate, null, 2)}\n`);
  return candidate;
}

/** Publishes the ready candidate: version commit to main, tag, GitHub release with the zip, disk image, installers. */
export function publish(repo, version, { unsignedWindows = false } = {}) {
  const c = readCandidate();
  if (!c || c.state !== "ready") throw new Error("no ready candidate (node bin/release.js prepare)");
  if (c.version !== version) throw new Error(`the ready candidate is v${c.version}, not v${version}`);
  git(repo, "fetch", "-q", "origin");
  const head = git(repo, "rev-parse", "origin/main");
  if (head !== c.base) throw new Error(`origin/main moved from ${c.base.slice(0, 7)} to ${head.slice(0, 7)}; prepare again`);
  if (createHash("sha256").update(readFileSync(c.zip)).digest("hex") !== c.sha256) throw new Error("the candidate zip changed since prepare");
  if (!c.dmg || createHash("sha256").update(readFileSync(c.dmg)).digest("hex") !== c.dmg_sha256) throw new Error("the candidate disk image is missing or changed since prepare");
  const winAssets = windowsAssets(c, { unsignedWindows });
  // OpenSkydive.dmg is the same image under a fixed name, so releases/latest/download/OpenSkydive.dmg (the home
  // page's Mac download) always names the newest release.
  const stable = join(STATE, version, "OpenSkydive.dmg");
  copyFileSync(c.dmg, stable);
  const src = join(STATE, version, "src");
  if (c.commit !== c.base) git(src, "push", "-q", "origin", "HEAD:refs/heads/main");
  git(src, "tag", "-a", `v${version}`, c.commit, "-m", `OpenSkydive v${version}`);
  git(src, "push", "-q", "origin", `v${version}`);
  const url = sh("gh", ["release", "create", `v${version}`, c.dmg, stable, c.zip, ...winAssets, "--repo", REPO, "--title", `OpenSkydive v${version}`,
    "--notes-file", c.notes, "--verify-tag"]);
  const done = { ...c, state: "published", url, published_at: new Date().toISOString() };
  writeFileSync(CANDIDATE, `${JSON.stringify(done, null, 2)}\n`);
  return done;
}

/**
 * The Windows installer twice: OpenSkydive-Setup-X.Y.Z.exe and OpenSkydive-Setup.exe (the fixed name the home
 * page links). Refuses a changed installer, and an unsigned one unless the person publishing says so.
 */
export function windowsAssets(c, { unsignedWindows = false } = {}) {
  if (!c.windows) return [];
  const w = c.windows;
  if (createHash("sha256").update(readFileSync(w.setup)).digest("hex") !== w.setup_sha256) throw new Error("the candidate Windows installer changed since prepare");
  if (!w.signed && !unsignedWindows) throw new Error("the Windows installer is not signed (docs/releasing.md, Windows signing); sign it, or pass --unsigned-windows once the founder accepts an unsigned installer");
  const stable = join(dirname(w.setup), "OpenSkydive-Setup.exe");
  copyFileSync(w.setup, stable);
  return [w.setup, stable];
}

export function discard() {
  const c = readCandidate();
  if (c?.state === "ready") writeFileSync(CANDIDATE, `${JSON.stringify({ ...c, state: "discarded" }, null, 2)}\n`);
  return c;
}
