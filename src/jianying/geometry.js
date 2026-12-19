// Pure geometry for the 剪映 steps: where to click around an element, how to read the snapping
// switch's colour, how to fit the timeline's scale, and frame arithmetic. Every distance is in
// screen points: 剪映 draws its panels at a fixed point size, so the same offsets hold for any
// window size (measured with the window 2560 pt wide, screenshots 1600 px wide: 1 px = 1.6 pt).

// A media card adds its file at the playhead when its "+" corner is clicked after the card itself.
// The "+" shows while the pointer is over the card and sits 46 pt right of and 25 pt below the
// thumbnail's centre (measured 2026-12-16 at full resolution; 3 pt off and the click misses it).
export const PLUS_OFFSET = [46, 25];
// The card's ".apply" element is the card (its centre is the thumbnail's, measured 2026-12-16);
// "plus" (the element is the "+" itself) stays as a fallback for other 剪映 versions.
export const ADD_MODES = ["card", "plus"];
export function addPoints(centre, mode) {
  const [x, y] = centre;
  const [dx, dy] = PLUS_OFFSET;
  return mode === "card" ? { card: [x, y], plus: [x + dx, y + dy] } : { card: [x - dx, y - dy], plus: [x, y] };
}

// The time ruler runs 16 px (25.6 pt) below the timeline toolbar that holds the snapping switch.
// The others are fallbacks for a toolbar drawn a little higher or lower.
export const RULER_BELOW_SNAP = [25.6, 20, 31];

// The snapping switch is teal while snapping is on and white while it is off. Its glyph is thin, so
// the colour is counted over a small square around its centre, in an RGBA image {width, height, data}.
export function snapColour(img, cx, cy, r = 8) {
  let teal = 0, white = 0;
  for (let y = Math.max(0, Math.round(cy - r)); y <= Math.min(img.height - 1, Math.round(cy + r)); y++) {
    for (let x = Math.max(0, Math.round(cx - r)); x <= Math.min(img.width - 1, Math.round(cx + r)); x++) {
      const i = (y * img.width + x) * 4;
      const [R, G, B] = [img.data[i], img.data[i + 1], img.data[i + 2]];
      if (G - R > 60 && B - R > 40 && G > 120) teal++;
      else if (R > 190 && G > 190 && B > 190) white++;
    }
  }
  if (teal >= 3 && teal >= white / 4) return "on";
  if (white >= 3) return "off";
  return null;
}

// A global screen point in the pixels of a frame of the window `win` that is `size` pixels large.
export function toFrame([gx, gy], win, size) {
  return [((gx - win.x) * size.width) / win.width, ((gy - win.y) * size.height) / win.height];
}

// Least-squares fit of ruler clicks [{x, t}] (screen x in points, playhead time in seconds) to
// t = (x - x0) / pps: points per second, the x of 0 s, and the largest residual in seconds.
export function fitRuler(points) {
  const n = points.length;
  if (n < 2) throw new Error("剪映 calibrate: fewer than two ruler readings");
  const mx = points.reduce((s, p) => s + p.x, 0) / n;
  const mt = points.reduce((s, p) => s + p.t, 0) / n;
  const sxx = points.reduce((s, p) => s + (p.x - mx) ** 2, 0);
  const sxt = points.reduce((s, p) => s + (p.x - mx) * (p.t - mt), 0);
  if (!(sxx > 0) || !(sxt > 0)) throw new Error("剪映 calibrate: the playhead did not move with the ruler clicks");
  const slope = sxt / sxx; // seconds per point
  const pps = 1 / slope;
  const x0 = mx - mt * pps;
  const residual = Math.max(...points.map((p) => Math.abs((p.x - x0) / pps - p.t)));
  return { pps, x0, residual };
}

// n evenly spaced points from a to b, both included.
export const spread = (a, b, n) => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));

export const toFrames = (t, fps) => Math.round(t * fps + 1e-9);

// "HH:MM:SS:FF", as 剪映 shows a time.
export function timecode(t, fps = 30) {
  const f = toFrames(Math.max(0, t), fps);
  const s = Math.floor(f / fps);
  const p = (v) => String(v).padStart(2, "0");
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}:${p(f % fps)}`;
}
