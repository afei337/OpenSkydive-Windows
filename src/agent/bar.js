// resize_bar: the deciders' way to make OpenSkydive's own command bar (the input, its answer card and
// the task rows) smaller or larger, text and layout in proportion. The macOS app applies it from
// openskydive://scale (app/, AppDelegate and HUDScale.swift) and keeps the size for later opens; the
// user can do the same with cmd+- / cmd+= / cmd+0 in the bar or the slider in Settings.
import { platform } from "../platform/index.js";

export const SCALE_MIN = 70;
export const SCALE_MAX = 160;

/** resize_bar's description for this system (os: "darwin" or "win32"): another app's zoom is cmd+ on the Mac, ctrl+ on Windows. */
export const barHelp = (os = platform.name) => "Make OpenSkydive's own command bar smaller or larger: the input box, its answer card and task rows scale together, " +
  "text and size in proportion, and the size is kept for later opens. Use it when the user asks to make the command bar, this input box, " +
  "this page or window, or its text (输入框, 这个页面, 字) smaller, larger or back to normal and names no other app. " +
  `Zooming another app's page is that app's own shortcut (press_key ${os === "win32" ? "ctrl+- or ctrl+=" : "cmd+- or cmd+="}).`;
export const BAR_HELP = barHelp();

export const BAR_PROPERTIES = {
  change: { type: "string", enum: ["smaller", "larger", "reset"], description: "smaller, larger, or reset to the default size" },
  steps: { type: "integer", description: "10% steps: 1 for a bit (一点), 2 or 3 for a lot (很多)" },
  percent: { type: "integer", description: `an exact size the user named, in percent of the default (${SCALE_MIN}-${SCALE_MAX}); replaces change` },
};

// The built-in planner is offered resize_bar only once the user spoke about size: a small model given
// the tool also "fixes" the bar on unrelated tasks.
const SIZE = /[变調调缩放弄][小大]|[小大]一?[点些點]|缩放|縮放|放大|缩小|縮小|字体|字體|字号|字號|大小|尺寸|太[小大]|原来的大小|\b(smaller|bigger|larger|shrink|enlarge|zoom|font|size|scale|tiny|huge)\b/i;
export const wantsResize = (messages) => messages.some((m) => m.role === "user" && typeof m.content === "string" && SIZE.test(m.content));

// Tool arguments -> {change, steps} | {change: "reset"} | {percent}, or {error} for the model.
export function barChange(a = {}) {
  if (a.percent !== undefined && a.percent !== null) {
    if (!Number.isInteger(a.percent) || a.percent < SCALE_MIN || a.percent > SCALE_MAX) {
      return { error: `percent must be an integer from ${SCALE_MIN} to ${SCALE_MAX}` };
    }
    return { percent: a.percent };
  }
  if (!["smaller", "larger", "reset"].includes(a.change)) return { error: "give change (smaller, larger or reset) or percent" };
  if (a.change === "reset") return { change: "reset" };
  const steps = a.steps ?? 1;
  if (!Number.isInteger(steps) || steps < 1 || steps > 5) return { error: "steps must be an integer from 1 to 5" };
  return { change: a.change, steps };
}

export function scaleLink(c) {
  const q = c.percent ? { percent: String(c.percent) } : { change: c.change, ...(c.steps && { steps: String(c.steps) }) };
  return `openskydive://scale?${new URLSearchParams(q)}`;
}

export function barNote(c) {
  if (c.percent) return `ok: the command bar is now ${c.percent}% of its default size, text and layout together`;
  if (c.change === "reset") return "ok: the command bar is back to its default size";
  const by = c.steps === 1 ? "one step (10%)" : `${c.steps} steps (${c.steps * 10}%)`;
  return `ok: the command bar is ${by} ${c.change}, text and layout together (it stops at ${SCALE_MIN}% and ${SCALE_MAX}%)`;
}

// Runs the tool: the result text for the model; throws when the app cannot be reached.
export async function resizeBar(args, open = platform.openAppLink) {
  const c = barChange(args);
  if (c.error) return `error: ${c.error}`;
  await open(scaleLink(c));
  return barNote(c);
}
