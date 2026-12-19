// Freefall (github.com/walidboulanouar/freefall): its "open the command box" shortcut, ⇧⌘Space,
// shows the box under its menu-bar icon with the "Ask Freefall to do something" field focused;
// the field is verified by accessibility, the prompt typed and checked, then Return, which must
// empty the field (the prompt was taken).
//
// Freefall keeps its own pills and pointer out of screen capture unless "Let the model see
// Freefall" (defaults key seeFreefall) is on; the video needs them, so arm() turns it on (with the
// app quit, then started again) and disarm() puts the user's value back. With it on, Freefall's
// model also sees Freefall's own pills in its frames: a difference from its default, noted per take.
import net from "node:net";
import { FREEFALL, appVersion, closeFreefallBox, freefallBox, hotkey } from "./common.js";
import { focusedIn } from "../lib/ax.js";
import { isRunning, launch, quit } from "../lib/mac.js";
import { applescript, cliclick, run, sleep, tryRun, until } from "../lib/sh.js";
import { typeLiteral } from "../lib/typing.js";

const BRAIN_PORT = 8765;
const brainUp = () => new Promise((ok) => {
  const s = net.connect(BRAIN_PORT, "127.0.0.1", () => { s.destroy(); ok(true); });
  s.on("error", () => ok(false));
});
const readSee = async () => (await tryRun("defaults", ["read", FREEFALL, "seeFreefall"])) ?? null;

async function restartWith(value) {
  if (await isRunning(FREEFALL)) await quit(FREEFALL);
  if (value === null) await tryRun("defaults", ["delete", FREEFALL, "seeFreefall"]);
  else await run("defaults", ["write", FREEFALL, "seeFreefall", "-bool", value === "1" ? "true" : "false"]);
  await launch(FREEFALL);
}

const isField = (f) => f && /text/i.test(f.role) && /ask freefall/i.test(`${f.placeholder} ${f.description}`);

export default {
  id: "freefall",
  name: "Freefall",
  keep: [FREEFALL],

  async info() {
    const model = await tryRun("defaults", ["read", FREEFALL, "model"]);
    const provider = await tryRun("defaults", ["read", FREEFALL, "provider"]);
    return { version: await appVersion("/Applications/Freefall.app"), model: [provider, model].filter(Boolean).join(" ") || null, note: "seeFreefall on for the recording" };
  },

  async arm() {
    this.see = await readSee();
    if (this.see !== "1") await restartWith("1");
    else if (!(await isRunning(FREEFALL))) await launch(FREEFALL);
    if (!(await until(brainUp, { timeout: 60000, every: 500 }))) throw new Error("Freefall's brain did not start on port 8765");
  },

  async start(instruction, { submit = true } = {}) {
    let focus = null;
    for (let i = 0; i < 2 && !isField(focus); i++) {
      if (!(await freefallBox())) await hotkey(49, ["shift", "command"]);
      if (!(await until(freefallBox, { timeout: 4000 }))) continue;
      focus = await until(async () => { const f = await focusedIn(FREEFALL); return isField(f) ? f : null; }, { timeout: 3000 });
    }
    if (!isField(focus)) throw new Error("Freefall's command field is not focused");
    if (focus.value) await cliclick("kd:cmd", "t:a", "ku:cmd", "kp:delete");
    await typeLiteral(instruction); // text replacements would expand a shortcut word
    const typed = await until(async () => { const f = await focusedIn(FREEFALL); return f?.value === instruction ? f : null; }, { timeout: 3000 });
    if (!typed) throw new Error(`typed text not in Freefall's field: ${(await focusedIn(FREEFALL))?.value?.slice(0, 120)}`);
    if (!submit) {
      await cliclick("kd:cmd", "t:a", "ku:cmd", "kp:delete");
      await closeFreefallBox();
      return null;
    }
    // Return through System Events: Freefall's field did not take cliclick's Return (measured
    // 2026-12-17). The field empties when the prompt is accepted.
    const t0 = Date.now();
    await applescript('tell application "System Events" to key code 36');
    if (!(await until(async () => (await focusedIn(FREEFALL))?.value === "" || !(await freefallBox()), { timeout: 3000 }))) {
      throw new Error("Freefall did not take the prompt on Return");
    }
    return t0;
  },

  async status() { return null; },

  // Esc twice always stops Freefall.
  async stop() {
    await cliclick("kp:esc", "w:150", "kp:esc");
    await sleep(300);
    await closeFreefallBox();
  },

  async disarm() {
    await closeFreefallBox();
    if (this.see !== undefined && this.see !== "1") await restartWith(this.see);
  },
};
