// A clean frame for every take: only the region RECT of the main display is recorded; every app that
// is not the scenario's or a compared tool's is hidden for the take and shown again after it; the
// appearance is Dark unless the scenario owns it; typing uses the ABC layout (an input method would
// turn the typed prompt into other text); the pointer waits outside the region; the
// scenario's windows are parked inside it. Personal text the scenario apps show (the user's name,
// email addresses, the Family row) is found by accessibility and blacked out while recording.
// frameWatch() logs any other window that enters the region during a take, so a take that shows
// one is marked dirty instead of being kept on trust.
import { userInfo } from "node:os";
import { axDump } from "../../compare/osa.js";
import { ENGLISH_INPUT, activate, apps, appearance, appearanceSetting, frontApp, hidePids, inputSource, movePointer, overlaps,
  pointer, setWindowFrame, unhidePids, windowFrame, windows } from "./mac.js";
import { applescript, sleep, tryRun } from "./sh.js";

// Top centre of a 2560x1440-point main display, above the Dock: the area where all three tools
// show their prompt (OpenSkydive's bar, Skydive's launcher, Freefall's menu-bar box). 800x1340 is
// the aspect that puts three panes side by side in a 16:9 frame.
export const RECT = { x: 900, y: 0, w: 800, h: 1340 };
export const PARK = { x: RECT.x + 20, y: 200, w: RECT.w - 40, h: RECT.h - 220 };
const POINTER_REST = { x: RECT.x + RECT.w + 400, y: 800 };
// Window owners never counted as dirty: the window server, the Dock and the menu bar.
const SYSTEM_OWNERS = new Set(["Window Server", "Dock", "SystemUIServer", "Control Centre", "TextInputMenuAgent", "Spotlight", "AquaAppearanceHelper", "screencapture"]);

// System dialogs (another session's permission prompt, a keychain prompt) cannot be hidden and are
// not ours to answer: they are moved out of the region, still waiting for their owner.
const DIALOG_OWNERS = ["UserNotificationCenter", "CoreServicesUIAgent", "SecurityAgent", "universalAccessAuthWarn"];
export async function moveDialogsAside() {
  for (let i = 0; i < 6; i++) {
    const inside = (await windows()).filter((w) => DIALOG_OWNERS.includes(w.owner) && overlaps(w, RECT));
    if (!inside.length) return true;
    for (const owner of new Set(inside.map((w) => w.owner))) {
      await applescript(`tell application "System Events" to tell process "${owner}" to set position of every window to {40, 300}`).catch(() => null);
    }
    await sleep(400);
  }
  return false;
}

export async function preflight({ keep, show = [], dark = true }) {
  const state = { front: await frontApp(), appearance: appearanceSetting(await appearance()), pointer: await pointer(),
    input: await inputSource(), audioIn: await tryRun("SwitchAudioSource", ["-c", "-t", "input"]), hidden: [], frames: [] };
  if (state.input !== ENGLISH_INPUT) await inputSource(ENGLISH_INPUT);
  const all = await apps();
  // Copies of a kept app (browser gateways run Chrome copies with Chrome's bundle id) are hidden
  // too: only the copy installed under /Applications or /System/Applications stays.
  const copies = (a) => all.filter((b) => b.bundle === a.bundle).length > 1 && !/^\/(System\/)?Applications\//.test(a.path ?? "");
  const hide = all.filter((a) => !a.hidden && (!keep.includes(a.bundle) || copies(a)) && a.pid > 0);
  state.hidden = await hidePids(hide.map((a) => a.pid));
  // `show`: apps to unhide for the take, hidden again on restore. Takes pass none: unhiding a
  // scenario app showed a document-less Numbers' iCloud Open panel with personal file names.
  const shown = all.filter((a) => a.hidden && show.includes(a.bundle) && !copies(a) && a.pid > 0).map((a) => a.pid);
  if (shown.length) await unhidePids(shown);
  state.shown = shown;
  if (dark) await appearance("dark");
  await moveDialogsAside();
  const p = state.pointer;
  if (p.x >= RECT.x - 40 && p.x <= RECT.x + RECT.w + 40 || p.x < 0 || p.y < 0) await movePointer(POINTER_REST.x, POINTER_REST.y);
  return state;
}

// Moves window 1 of each app into the region and remembers where it was; returns the windows that
// still reach outside the region (a minimum size larger than the region, for one).
export async function park(state, bundles, frame = PARK) {
  const outside = [];
  for (const b of bundles) {
    const was = await windowFrame(b);
    if (!was) continue;
    state.frames.push({ bundle: b, frame: was });
    await setWindowFrame(b, frame);
    const now = await windowFrame(b);
    if (now && (now.x < RECT.x || now.y < RECT.y || now.x + now.w > RECT.x + RECT.w || now.y + now.h > RECT.y + RECT.h)) outside.push({ bundle: b, frame: now });
  }
  return outside;
}

// Puts everything back. Each step runs even when another fails.
export async function restore(state) {
  const steps = [
    () => Promise.all(state.frames.map((f) => setWindowFrame(f.bundle, f.frame))),
    () => state.shown?.length && hidePids(state.shown),
    async () => {
      await unhidePids(state.hidden);
      const still = (await apps()).filter((a) => a.hidden && state.hidden.includes(a.pid));
      if (still.length) { await new Promise((r) => setTimeout(r, 500)); await unhidePids(still.map((a) => a.pid)); }
    },
    () => appearance(state.appearance),
    () => state.input && inputSource(state.input),
    // The default microphone (a Skydive voice take routes it to a virtual device).
    async () => { if (state.audioIn && (await tryRun("SwitchAudioSource", ["-c", "-t", "input"])) !== state.audioIn) await tryRun("SwitchAudioSource", ["-t", "input", "-s", state.audioIn]); },
    () => state.front && activate(state.front),
    () => state.pointer && state.pointer.x >= 0 && movePointer(state.pointer.x, state.pointer.y),
  ];
  const errors = [];
  for (const s of steps) await Promise.resolve().then(s).catch((e) => errors.push(e.message));
  return errors;
}

// Rectangles (points, relative to RECT) over personal text in the scenario apps' windows.
export async function privacyMasks(bundles) {
  const me = userInfo().username, full = (await tryRun("id", ["-F"])) || "";
  const email = /[\w.+-]+@(?!example\.(com|org|net)\b)[\w-]+\.[\w.-]+/i;
  const personal = (s) => !!s && (s === "Family" || (full && s.includes(full)) || s.includes(me) || email.test(s));
  const masks = [];
  for (const b of bundles) {
    const els = await axDump(b, 3000).catch(() => []);
    for (const e of els) {
      if (!e.pos || !e.size || ![e.title, e.desc, e.value].some(personal)) continue;
      const r = { x: e.pos[0] - 44 - RECT.x, y: e.pos[1] - 6 - RECT.y, w: e.size[0] + 52, h: e.size[1] + 12 };
      if (r.w > 0 && r.h > 0 && r.w < RECT.w && overlaps(r, { x: 0, y: 0, w: RECT.w, h: RECT.h })) masks.push(r);
    }
  }
  return masks;
}

// Logs windows inside RECT whose owner is not allowed: [{owner, name, at}] with `at` in ms since t0.
// With the take's clean-frame state, an ordinary window (layer 0) that enters the region is hidden at
// once (its app keeps running; restore() shows it again), so it stays in frame for one sample at most.
export function frameWatch(allowOwners, state = null) {
  const allow = new Set([...SYSTEM_OWNERS, ...allowOwners]);
  const seen = new Map();
  let moving = null;
  return {
    async sample(at) {
      const ws = await windows().catch(() => []);
      if (!moving && ws.some((w) => DIALOG_OWNERS.includes(w.owner) && overlaps(w, RECT))) {
        moving = moveDialogsAside().finally(() => { moving = null; });
      }
      for (const w of ws) {
        if (w.layer === 24 || w.layer === 25 || !w.alpha || w.w * w.h < 16 || allow.has(w.owner)) continue;
        // Full-display transparent layers (Notification Centre's container, overlays) show nothing.
        if (w.x <= 0 && w.y <= 0 && w.w >= 2000 && w.h >= 1200) continue;
        if (!overlaps(w, RECT)) continue;
        const key = `${w.owner}|${w.name}`;
        if (!seen.has(key)) seen.set(key, { owner: w.owner, name: w.name ? "(titled)" : "", layer: w.layer, at, hidden: Boolean(state && w.layer === 0) });
        if (state && w.layer === 0 && w.pid > 0 && !state.hidden.includes(w.pid)) {
          state.hidden.push(w.pid);
          hidePids([w.pid]).catch(() => {});
        }
      }
    },
    dirty: () => [...seen.values()],
  };
}

