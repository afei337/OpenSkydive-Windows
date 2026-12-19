// Minimal PNG encoder (8-bit RGB, no dependencies) and a 5x7 bitmap font, so every image and video
// frame in the fixtures is generated here rather than downloaded.
import { deflateSync } from "node:zlib";

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

// An RGB canvas: set(x, y, [r, g, b]), rect(...), text(...), then encode() to PNG bytes.
export function canvas(width, height, bg = [0, 0, 0]) {
  const px = Buffer.alloc(width * height * 3);
  const set = (x, y, [r, g, b]) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = (y * width + x) * 3; px[i] = r; px[i + 1] = g; px[i + 2] = b;
  };
  const rect = (x0, y0, w, h, rgb) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) set(x, y, rgb); };
  rect(0, 0, width, height, bg);
  const text = (s, x0, y0, scale, rgb) => {
    let x = x0;
    for (const ch of String(s).toUpperCase()) {
      const g = FONT[ch] ?? FONT[" "];
      g.forEach((row, ry) => [...row].forEach((bit, rx) => { if (bit === "1") rect(x + rx * scale, y0 + ry * scale, scale, scale, rgb); }));
      x += 6 * scale;
    }
  };
  const encode = () => {
    const raw = Buffer.alloc((width * 3 + 1) * height);
    for (let y = 0; y < height; y++) px.copy(raw, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 3 })), chunk("IEND", Buffer.alloc(0))]);
  };
  return { width, height, set, rect, text, encode, raw: () => px };
}

// Width of a string drawn with text() at this scale.
export const textWidth = (s, scale) => String(s).length * 6 * scale - scale;

const G = (...rows) => rows;
const FONT = {
  " ": G("00000", "00000", "00000", "00000", "00000", "00000", "00000"),
  "0": G("01110", "10001", "10011", "10101", "11001", "10001", "01110"),
  "1": G("00100", "01100", "00100", "00100", "00100", "00100", "01110"),
  "2": G("01110", "10001", "00001", "00010", "00100", "01000", "11111"),
  "3": G("11110", "00001", "00001", "01110", "00001", "00001", "11110"),
  "4": G("00010", "00110", "01010", "10010", "11111", "00010", "00010"),
  "5": G("11111", "10000", "11110", "00001", "00001", "10001", "01110"),
  "6": G("00110", "01000", "10000", "11110", "10001", "10001", "01110"),
  "7": G("11111", "00001", "00010", "00100", "01000", "01000", "01000"),
  "8": G("01110", "10001", "10001", "01110", "10001", "10001", "01110"),
  "9": G("01110", "10001", "10001", "01111", "00001", "00010", "01100"),
  ":": G("00000", "01100", "01100", "00000", "01100", "01100", "00000"),
  ".": G("00000", "00000", "00000", "00000", "00000", "01100", "01100"),
  "-": G("00000", "00000", "00000", "11111", "00000", "00000", "00000"),
  A: G("01110", "10001", "10001", "11111", "10001", "10001", "10001"),
  D: G("11110", "10001", "10001", "10001", "10001", "10001", "11110"),
  E: G("11111", "10000", "10000", "11110", "10000", "10000", "11111"),
  F: G("11111", "10000", "10000", "11110", "10000", "10000", "10000"),
  M: G("10001", "11011", "10101", "10101", "10001", "10001", "10001"),
  R: G("11110", "10001", "10001", "11110", "10100", "10010", "10001"),
};
