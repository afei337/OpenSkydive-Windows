// Grounding prompts and parsers: turn a model's answer into window pixel coordinates.
// Models disagree on coordinate conventions, so each provider declares one:
//   norm1000  Qwen-VL family native grounding, {"point_2d": [x, y]} on a 0-1000 grid
//   norm1     0..1 fractions of width and height
//   norm1000yx  Gemini family native grounding, {"point": [y, x]} on a 0-1000 grid (y first)
//   pixels    absolute pixels of the frame that was sent
// Measured on Qwen4-35B-A3B: asking for raw pixels mixed scales (9/12 hits); norm1000 hit 20/20.
// Measured on gemini-3.5-flash-lite (bench/grounding-conventions.js): it answers [y, x] even when
// asked for [x, y], so norm1000 hit 2/12; norm1000yx is the one to use for it.

export const CONVENTIONS = ["norm1000", "norm1000yx", "norm1", "pixels"];

export function imageSize(buf) {
  // PNG: IHDR width/height at bytes 16 and 20 (big endian).
  if (buf.length >= 24 && buf.readUInt32BE(12) === 0x49484452) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), mime: "image/png" };
  }
  // JPEG (macOS computer-use frames are JFIF): walk markers to the first SOFn frame header.
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length && buf[i] === 0xff) {
      const m = buf[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7), mime: "image/jpeg" };
      }
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  return null;
}

export function locatePrompt(description, convention, size) {
  if (convention === "norm1000") {
    return `Locate ${description} in the image. Output JSON {"point_2d": [x, y]}.`;
  }
  if (convention === "norm1000yx") {
    return `Locate ${description} in the image. Output JSON {"point": [y, x]} with y and x normalized to 0-1000.`;
  }
  if (convention === "norm1") {
    return `Locate ${description} in the image. Output JSON {"point": [x, y]} with x and y as fractions from 0 to 1 of the image width and height.`;
  }
  return `The image is ${size.width}x${size.height} pixels, origin top-left. Locate ${description}. ` +
    `Output JSON {"point": [x, y]} in pixels.`;
}

export const LOCATE_SYSTEM = "Reply with the JSON object only, no explanation.";

const NUM = "(-?\\d+(?:\\.\\d+)?)";
const LABELLED = new RegExp(`"(?:point_2d|point)"\\s*:\\s*\\[\\s*${NUM}\\s*,\\s*${NUM}\\s*\\]`);
const XY = new RegExp(`"x"\\s*:\\s*${NUM}\\s*,\\s*"y"\\s*:\\s*${NUM}`);
const BARE = new RegExp(`[\\[(]\\s*${NUM}\\s*,\\s*${NUM}\\s*[\\])]`, "g");

// Raw (unscaled) pair from text, or null. `final` allows the last bare pair, which a streaming
// caller must not trust until the answer is complete (a model may still be explaining).
export function parsePair(text, final = true) {
  const m = text.match(LABELLED) ?? text.match(XY) ?? (final ? [...text.matchAll(BARE)].at(-1) : null);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

// Scale a raw pair to frame pixels; null when outside the frame.
export function toPixels(pair, convention, size) {
  if (!pair) return null;
  const [a, b] = convention === "norm1000yx" ? [pair[1], pair[0]] : pair;
  const scale = { norm1000yx: [size.width / 1000, size.height / 1000], norm1000: [size.width / 1000, size.height / 1000], norm1: [size.width, size.height], pixels: [1, 1] }[convention];
  if (!scale) throw new Error(`unknown coordinate convention ${convention}`);
  const x = Math.round(a * scale[0]);
  const y = Math.round(b * scale[1]);
  return x >= 0 && y >= 0 && x < size.width && y < size.height ? [x, y] : null;
}

export function parseYes(text) {
  return /^\s*["'`]?\s*(?:(?:yes|true)\b|是)/i.test(text);
}

// Several targets on one frame in one model call: the answer lists one labelled pair per
// target, in the order asked.
export function locateManyPrompt(descriptions, convention, size) {
  const list = descriptions.map((d, i) => `${i + 1}. ${d}`).join("\n");
  const key = convention === "norm1000" ? "point_2d" : "point";
  if (convention === "norm1000yx") {
    return `Locate each of these ${descriptions.length} elements in the image:\n${list}\n` +
      `Output a JSON array with one object per element, in the same order: [{"point": [y, x]}, ...] with y and x normalized to 0-1000.`;
  }
  const unit = convention === "norm1000" ? "" : convention === "norm1"
    ? " with x and y as fractions from 0 to 1 of the image width and height"
    : ` in pixels of the ${size.width}x${size.height} image, origin top-left`;
  return `Locate each of these ${descriptions.length} elements in the image:\n${list}\n` +
    `Output a JSON array with one object per element, in the same order: [{"${key}": [x, y]}, ...]${unit}.`;
}

const LABELLED_ALL = new RegExp(LABELLED.source, "g");

// Every labelled pair in text, in order (complete pairs only, so safe on a partial stream).
export function parsePairs(text) {
  return [...text.matchAll(LABELLED_ALL)].map((m) => [Number(m[1]), Number(m[2])]);
}
