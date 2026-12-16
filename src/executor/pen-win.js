// Foreground drawing on Windows over the native helper's draw_begin / draw_check / draw_chunk /
// draw_end ops. The helper uses real mouse input, verifies the window and canvas, and restores
// the pointer, foreground window and keyboard focus after the last chunk.
import { sameShape } from "./pen.js";

const CHUNK = 6; // polylines per helper call: an interrupt lands between chunks
const CHECK_TRIES = 3;
const CHECK_GAP_MS = 250;
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

function abortReason(signal) {
  return signal.reason instanceof Error ? signal.reason : new Error("aborted");
}

// Start, middle and end of every polyline, capped like checkTargets in pen.js.
export function sampleTargets(pixelLines, max = 240) {
  return pixelLines.flatMap((l) => [l[0], l[Math.floor(l.length / 2)], l[l.length - 1]]).slice(0, max);
}

// A newly activated window can briefly report the previous element; retry the helper's check.
export async function checkTargetsWin(points, call, { app, windowId, size, tries = CHECK_TRIES, gapMs = CHECK_GAP_MS } = {}) {
  for (let t = 1; ; t++) {
    try {
      const args = { app, ...(windowId ? { window: windowId } : {}), size: { width: size.width, height: size.height }, points };
      return await call("draw_check", args, 30000);
    } catch (e) {
      if (t >= tries) throw new Error(`nothing drawn: ${e.message}`);
      await pause(gapMs);
    }
  }
}

export async function drawFront(app, pixelLines, { size, window, signal, call, chunk = CHUNK, pauseMs = pause, checkTries = CHECK_TRIES } = {}) {
  if (typeof call !== "function") throw new Error("Windows drawing needs the native helper connection");
  if (signal?.aborted) throw abortReason(signal);
  const id = window?.id;
  const total = pixelLines.reduce((n, l) => n + l.length - 1, 0);
  let begun = false;
  let done = 0;
  let regains = 0;
  try {
    const beginArgs = { app, ...(id ? { window: id } : {}), size: { width: size.width, height: size.height } };
    const begin = await call("draw_begin", beginArgs, 30000);
    begun = true;
    const frame = begin?.window;
    if (!frame || !sameShape(size, frame) || (id && frame.id !== id)) {
      throw new Error(`nothing drawn: the window in front is not the one the last screenshot shows (window ${frame?.id ?? "?"}, screenshot ${size.width}x${size.height})`);
    }
    const points = sampleTargets(pixelLines);
    if (points.length) await checkTargetsWin(points, call, { app, windowId: frame.id, size, tries: checkTries });
    for (let i = 0; i < pixelLines.length; i += chunk) {
      if (signal?.aborted) {
        if (done === 0) throw abortReason(signal);
        throw new Error(`interrupted after drawing ${done} of ${total} segment(s)`);
      }
      const args = {
        app,
        window: frame.id,
        size: { width: size.width, height: size.height },
        lines: pixelLines.slice(i, i + chunk),
      };
      const r = await call("draw_chunk", args, 120000);
      done += Number(r?.segments ?? 0);
      if (Number.isFinite(r?.regains)) regains = Math.max(regains, r.regains);
    }
    const where = `window ${frame.id} ${frame.width}x${frame.height} px at (${frame.x}, ${frame.y}), screenshot ${size.width}x${size.height} px`;
    return { segments: done, where: regains ? `${where}; front regained ${regains} time(s)` : where };
  } finally {
    if (begun) await call("draw_end", {}, 15000).catch(() => {});
  }
}
