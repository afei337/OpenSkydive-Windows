// Screen recording of one region of the main display, as a constant-30-fps HEVC file encoded by
// VideoToolbox (no CPU encoder anywhere in the harness).
//
// Default backend "sck": macOS's own `screencapture -v -R` (ScreenCaptureKit; its H.264 encode is
// the system's hardware encoder) records the region with the pointer and clicks; on stop the raw
// file is re-encoded once with hevc_videotoolbox at 30 fps, with the privacy masks filled black,
// and the raw file is deleted. Backend "avfoundation" (COMPARE_RECORDER=avfoundation) is ffmpeg's
// AVFoundation screen input; it froze for the whole take once Skydive's helper started (measured
// 2026-12-17), which is why it is not the default.
//
// Sync: `startWall` is the wall-clock time of the first frame. sck: the moment screencapture was
// started plus its start-up time (a pointer-move marker measured 0.20-0.31 s; 0.25 s is used). The
// stop time minus the duration is not used: on a screen that stays still for minutes
// ScreenCaptureKit stops delivering frames and the file ends early (measured 2026-12-17).
// avfoundation: the smallest now - out_time over ffmpeg's -progress reports.
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { run } from "./sh.js";

const SCK_STARTUP_MS = 250;
const even = (v, scale) => Math.round(v * scale / 2) * 2;

export class Recorder {
  // crop: {x, y, w, h} in points on the main display; scale: pixels per point; masks: rectangles in
  // points relative to crop, filled black in every frame (personal text found by privacyMasks()).
  constructor({ file, crop, scale = 2, fps = 30, bitrate = "16M", masks = [], backend = process.env.COMPARE_RECORDER || "sck" }) {
    Object.assign(this, { file, crop, scale, fps, bitrate, masks, backend });
    this.startWall = Infinity;
    this.log = "";
  }

  boxes() {
    return this.masks.map((m) => `drawbox=x=${even(m.x, this.scale)}:y=${even(m.y, this.scale)}:w=${even(m.w, this.scale)}:h=${even(m.h, this.scale)}:color=black:t=fill`);
  }

  spawn(cmd, args) {
    this.proc = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"] });
    this.proc.stderr.on("data", (d) => { this.log = (this.log + d).slice(-4000); });
    this.exited = new Promise((ok) => this.proc.on("exit", (code, sig) => ok({ code, sig })));
  }

  async start() {
    const c = this.crop;
    if (this.backend === "sck") {
      this.raw = this.file.replace(/(\.\w+)?$/, ".raw.mov");
      this.startWall = Date.now() + SCK_STARTUP_MS;
      this.spawn("screencapture", ["-x", "-v", "-C", "-k", `-R${c.x},${c.y},${c.w},${c.h}`, this.raw]);
      // ScreenCaptureKit needs a moment; a recorder that died at once reports it here.
      const early = await Promise.race([this.exited, new Promise((ok) => setTimeout(() => ok(null), 800))]);
      if (early) throw new Error(`recorder: screencapture exited ${early.code}: ${this.log.trim().slice(-300)}`);
      return this;
    }
    this.spawn("ffmpeg", ["-hide_banner", "-nostats", "-loglevel", "error",
      "-f", "avfoundation", "-capture_cursor", "1", "-capture_mouse_clicks", "1", "-framerate", String(this.fps), "-i", "Capture screen 0:none",
      "-vf", [`crop=${even(c.w, this.scale)}:${even(c.h, this.scale)}:${even(c.x, this.scale)}:${even(c.y, this.scale)}`, ...this.boxes()].join(","),
      "-fps_mode", "cfr", "-r", String(this.fps), "-c:v", "hevc_videotoolbox", "-b:v", this.bitrate, "-tag:v", "hvc1",
      "-progress", "pipe:1", "-stats_period", "0.1", "-y", this.file]);
    return new Promise((ok, fail) => {
      let buf = "";
      const timer = setTimeout(() => fail(new Error(`recorder: no frames after 15 s: ${this.log.trim().slice(-300)}`)), 15000);
      this.proc.stdout.on("data", (d) => {
        const now = Date.now();
        buf += d;
        const lines = buf.split("\n");
        buf = lines.pop();
        for (const l of lines) {
          const m = /^out_time_us=(\d+)/.exec(l);
          if (!m || Number(m[1]) <= 0) continue;
          this.startWall = Math.min(this.startWall, now - Number(m[1]) / 1000);
          clearTimeout(timer);
          ok(this);
        }
      });
      this.exited.then(({ code }) => { clearTimeout(timer); fail(new Error(`recorder: ffmpeg exited ${code}: ${this.log.trim().slice(-300)}`)); });
    });
  }

  // Stops (screencapture on SIGINT; ffmpeg on its own `q`), then finishes the file.
  async stop() {
    if (!this.proc) return this.result();
    if (this.proc.exitCode === null) {
      const stopAt = Date.now();
      if (this.backend === "sck") this.proc.kill("SIGINT");
      else { try { this.proc.stdin.write("q"); this.proc.stdin.end(); } catch { /* closing */ } }
      const waited = (ms) => Promise.race([this.exited, new Promise((ok) => setTimeout(() => ok(null), ms))]);
      if (!(await waited(15000))) { this.proc.kill("SIGINT"); if (!(await waited(5000))) this.proc.kill("SIGKILL"); }
      await this.exited;
      if (this.backend === "sck") await this.finish(stopAt);
    }
    return this.result();
  }

  // Raw ScreenCaptureKit file -> constant 30 fps HEVC with the masks, on VideoToolbox.
  async finish(stopAt) {
    const dur = Number(await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", this.raw]).catch(() => 0));
    if (!dur) throw new Error(`recorder: no video from screencapture: ${this.log.trim().slice(-300)}`);
    this.short_s = +((stopAt - this.startWall) / 1000 - dur).toFixed(2); // seconds missing at the end
    await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-hwaccel", "videotoolbox", "-i", this.raw,
      "-vf", [`fps=${this.fps}`, `scale=${even(this.crop.w, this.scale)}:${even(this.crop.h, this.scale)}`, ...this.boxes(), "format=nv12"].join(","),
      "-c:v", "hevc_videotoolbox", "-b:v", this.bitrate, "-tag:v", "hvc1", "-y", this.file], { timeout: 1800000 });
    rmSync(this.raw, { force: true });
  }

  async result() {
    const probe = await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,nb_frames,codec_name:format=duration",
      "-of", "json", this.file]).then(JSON.parse).catch(() => null);
    const s = probe?.streams?.[0];
    return { file: this.file, startWall: this.startWall, backend: this.backend, short_s: this.short_s, codec: s?.codec_name, width: s?.width, height: s?.height,
      frames: Number(s?.nb_frames) || null, duration: Number(probe?.format?.duration) || null };
  }
}
