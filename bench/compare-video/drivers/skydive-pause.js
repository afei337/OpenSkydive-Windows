// Skydive's weekly-usage pause. When a Skydive session starts in the launcher's voice form, the
// launcher may show "Paused at NN% weekly usage" with a Continue button; nothing runs until it is
// pressed, and a new helper session shows it again. Rules (lead, 2026-12-17): read NN first and never
// press above MAX_PERCENT; press Continue at most once per batch, in the same helper session as the
// speech that follows; a second pause in a batch stops the batch. A stop is a StopError, which
// take.js turns into exit code 4 and skydive-batch.js into the end of the batch.
import { existsSync, writeFileSync } from "node:fs";
import { screenBoxes } from "../lib/ax.js";
import { movePointer } from "../lib/mac.js";
import { cliclick, sleep, until } from "../lib/sh.js";

export const MAX_PERCENT = 80;
const AREA = { x: 900, y: 0, w: 800, h: 240 }; // the launcher and the badge under it

export class StopError extends Error {
  constructor(message) { super(`STOP: ${message}`); this.stop = true; }
}

// {percent, button} while the badge shows, else null.
export async function readPause() {
  const boxes = await screenBoxes(AREA);
  const label = boxes.find((b) => /Paused at\s*\d+\s*%/i.test(b.text));
  if (!label) return null;
  return { percent: Number(/(\d+)\s*%/.exec(label.text)[1]), button: boxes.find((b) => b.text.trim() === "Continue") ?? null };
}

// Continue already pressed in this batch (SKYDIVE_CONTINUE_FILE, set by skydive-batch.js) or process.
let pressedHere = false;
const file = () => process.env.SKYDIVE_CONTINUE_FILE;
const pressed = () => pressedHere || Boolean(file() && existsSync(file()));
function markPressed(percent) {
  pressedHere = true;
  if (file()) writeFileSync(file(), JSON.stringify({ at: new Date().toISOString(), percent }));
}

// Waits up to `wait` ms for the voice session's badge. Returns {percent, continued}.
export async function clearPause({ wait = 8000 } = {}) {
  const pause = await until(readPause, { timeout: wait, every: 1000 });
  if (!pause) return { percent: null, continued: false };
  if (pause.percent > MAX_PERCENT) throw new StopError(`Skydive is paused at ${pause.percent}% weekly usage, above ${MAX_PERCENT}%; Continue not pressed`);
  if (pressed()) throw new StopError(`Skydive paused again (${pause.percent}%) in this batch; a second Continue is not allowed`);
  if (!pause.button) throw new StopError(`Skydive is paused at ${pause.percent}% but its Continue button was not found`);
  const b = pause.button;
  await cliclick(`c:${Math.round(b.x + b.w / 2)},${Math.round(b.y + b.h / 2)}`);
  markPressed(pause.percent);
  await sleep(1500);
  await movePointer(2300, 900);
  if (await readPause()) throw new StopError("Continue did not clear Skydive's pause");
  return { percent: pause.percent, continued: true };
}

// Whether the badge is back (checked after the speech).
export const pausedAgain = async () => Boolean(await readPause());
