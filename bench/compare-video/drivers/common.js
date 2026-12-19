// What the three drivers share: each tool's on-screen state, and silence(), which leaves only the
// tool under test able to hear a prompt. OpenSkydive's bar, Skydive's launcher and Freefall's
// command box are closed for the other tools' takes, and Freefall is quit during Skydive takes
// (both bind ⌃Space; nothing here ever sends ⌃Space).
import { closeWindow, pressStatusItem } from "../lib/ax.js";
import { applescript } from "../lib/sh.js";
import { isRunning, launch, quit, windows } from "../lib/mac.js";
import { run, until } from "../lib/sh.js";

export const OSD = "fun.brezza.openskydive.app";
export const CHATGPT = "com.openai.codex";
export const SKYDIVE = "com.openai.sky.dive";
export const FREEFALL = "ai.freefall.app";
// Every compared tool's bundle ids and window owners: never hidden, never counted as dirty.
export const TOOL_BUNDLES = [OSD, "fun.brezza.openskydive.native", SKYDIVE, FREEFALL];
export const TOOL_OWNERS = ["OpenSkydive", "OSDNative", "OpenSkydiveNative", "Skydive", "Freefall"];

const find = async (pred) => (await windows()).find(pred) ?? null;
export const osdBar = () => find((w) => w.owner === "OpenSkydive" && w.layer === 3 && w.w >= 400 && w.h >= 80);
export const skydiveLauncher = () => find((w) => w.owner === "Skydive" && w.name === "Skydive Launcher");
// Freefall's command box is a popover under its menu-bar icon (a layer-25 window) or, when that
// does not fit, a floating panel titled "Freefall".
const isPanel = (w) => w.layer === 3 && w.name === "Freefall";
export const freefallBox = () => find((w) => w.owner === "Freefall" && (isPanel(w) || (w.layer === 25 && w.h >= 150)));

// A reopen event toggles OpenSkydive's bar (as a Dock click does), without activating the app.
export async function closeOsdBar() {
  for (let i = 0; i < 3 && (await osdBar()); i++) {
    await run("open", ["-g", "-b", OSD]);
    if (await until(async () => !(await osdBar()), { timeout: 3000 })) return;
  }
  if (await osdBar()) throw new Error("OpenSkydive bar did not close");
}

// The ChatGPT window's Skydive button, pressed by accessibility. It is a toggle whose label
// ("Open Skydive" / "Hide Skydive") does not always match the launcher (measured 2026-12-17: it
// read "Open Skydive" while the launcher was on screen), so the launcher window decides.
async function toggleSkydive() {
  for (const name of ["Open Skydive", "Hide Skydive"]) {
    const found = JSON.parse(await run("agent-desktop", ["find", "--name", name, "--app", "ChatGPT"], { timeout: 30000 }));
    const ref = found?.data?.matches?.[0]?.ref_id;
    if (!ref) continue;
    await run("agent-desktop", ["click", ref], { timeout: 30000 });
    return true;
  }
  throw new Error("no Skydive button in the ChatGPT window");
}

// Shows (open = true) or closes Skydive's launcher; returns its window.
export async function setSkydive(open) {
  const want = async () => { const w = await skydiveLauncher(); return open ? w : !w; };
  if (await want()) return skydiveLauncher();
  await toggleSkydive();
  if (!(await until(want, { timeout: 5000 }))) throw new Error(`Skydive launcher did not ${open ? "open" : "close"}`);
  return skydiveLauncher();
}
export const closeSkydive = () => setSkydive(false);

export async function closeFreefallBox() {
  const box = await freefallBox();
  if (!box) return;
  if (isPanel(box)) await closeWindow(FREEFALL, "Freefall");
  else await pressStatusItem(FREEFALL);
  await until(async () => !(await freefallBox()), { timeout: 3000 });
}

// Silences every tool but `tool`; returns what to undo afterwards.
export async function silence(tool) {
  const undo = { freefallQuit: false };
  if (tool !== "osd") await closeOsdBar();
  if (tool !== "skydive") await closeSkydive();
  if (tool !== "freefall") {
    await closeFreefallBox();
    // Freefall's consent panel ("What Freefall sends") sat on top of an osd take and opens again as
    // soon as it is closed: quit Freefall for the other tools' takes while it shows (never answer it).
    if ((await windows()).some((w) => w.owner === "Freefall" && w.name === "What Freefall sends")) {
      if (!(await quit(FREEFALL))) throw new Error("Freefall did not quit");
      undo.freefallQuit = true;
    }
  }
  if (tool === "skydive" && (await isRunning(FREEFALL))) {
    if (!(await quit(FREEFALL))) throw new Error("Freefall did not quit");
    undo.freefallQuit = true;
  }
  return undo;
}

export async function unsilence(undo) {
  if (undo?.freefallQuit) await launch(FREEFALL);
}

// Version strings from an app bundle's Info.plist.
export const appVersion = (path) => run("defaults", ["read", `${path}/Contents/Info.plist`, "CFBundleShortVersionString"]).catch(() => null);

// Shift-Command-key through System Events (a key event like a person's; the target is the
// system-wide hotkey, not the front app).
export const hotkey = (keyCode, mods) => applescript(`tell application "System Events" to key code ${keyCode} using {${mods.map((m) => `${m} down`).join(", ")}}`);
