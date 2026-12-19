#!/usr/bin/env node
// Builds fixtures/red-frame.mp4: 20 s at 30 fps, 960x540. A dark frame shows a running timecode and
// a progress bar; from 12.000 s to 12.967 s (frames 360-389) the whole screen is red and labelled
// "RED". Frames are drawn here and piped raw to ffmpeg, which encodes with VideoToolbox only.
// Usage: node bench/compare-video/scenarios/fixtures/make-video.js [out.mp4]
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { canvas, textWidth } from "./png.js";

export const FPS = 30, SECONDS = 20, RED_START = 12, RED_END = 13;
const W = 960, H = 540;
const out = process.argv[2] || join(dirname(fileURLToPath(import.meta.url)), "red-frame.mp4");

const ffmpeg = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${W}x${H}`,
  "-r", String(FPS), "-i", "-", "-c:v", "h264_videotoolbox", "-b:v", "1500k", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out],
{ stdio: ["pipe", "inherit", "inherit"] });

const tc = (f) => { const s = f / FPS; return `00:${String(Math.floor(s)).padStart(2, "0")}.${String(Math.round((s % 1) * 100)).padStart(2, "0")}`; };
const centre = (c, s, y, scale, rgb) => c.text(s, Math.round((W - textWidth(s, scale)) / 2), y, scale, rgb);

for (let f = 0; f < FPS * SECONDS; f++) {
  const red = f >= RED_START * FPS && f < RED_END * FPS;
  const c = canvas(W, H, red ? [215, 30, 35] : [28, 33, 44]);
  if (red) centre(c, "RED", 110, 26, [255, 255, 255]);
  centre(c, tc(f), red ? 340 : 200, red ? 8 : 12, [255, 255, 255]);
  centre(c, `FRAME ${f}`, 440, 4, red ? [255, 220, 220] : [150, 160, 180]);
  c.rect(40, 500, W - 80, 8, red ? [140, 20, 25] : [60, 66, 80]);
  c.rect(40, 500, Math.round(((W - 80) * f) / (FPS * SECONDS - 1)), 8, [255, 255, 255]);
  if (!ffmpeg.stdin.write(c.raw())) await new Promise((r) => ffmpeg.stdin.once("drain", r));
}
ffmpeg.stdin.end();
const code = await new Promise((r) => ffmpeg.on("close", r));
if (code !== 0) { console.error(`ffmpeg exited ${code}`); process.exit(1); }
console.log(out);
