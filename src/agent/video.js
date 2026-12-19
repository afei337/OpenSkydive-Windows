// Live video for a realtime brain: while a run works on an app, its window is sent to the model
// session as a stream of frames (realtimeInput video, at most 1 fps on Gemini Live), so the model
// sees what changes on screen between and during its tool calls instead of only the screenshots
// it asks for. The macOS helper holds a ScreenCaptureKit stream of the window for the run (the
// `frame` op with `stream: true`, StreamPull.swift): each pull returns the newest frame as JPEG
// with a sequence number, or `unchanged` when the window has not changed since the one we have, so
// a pull costs an encode, not a capture. A helper without streams answers with a single-shot PNG,
// sent only when it differs from the last one. Frames are taken with the helper's op directly, so
// they never replace the frame size that pixel clicks are mapped through (native.js lastSize).
// Only apps the run has already read or acted on successfully are watched; stop() ends the pump
// and resets the watched apps, which ends the helper's stream (after its short linger).

const DEFAULT_FPS = 1;
const DEFAULT_WIDTH = 1024;

export class VideoPump {
  // send(base64, mime) -> true when the frame went into the session; capture(app, maxWidth, after)
  // -> a base64 PNG string, or {data, mime, seq} / {seq, unchanged: true} from a stream.
  constructor({ send, capture, reset = async () => {}, fps = DEFAULT_FPS, maxWidth = DEFAULT_WIDTH, log = () => {}, timers = globalThis }) {
    Object.assign(this, { send, capture, reset, maxWidth, log, timers });
    this.intervalMs = Math.max(250, Math.round(1000 / Math.min(fps, 4)));
    this.app = null;
    this.apps = new Set();
    this.last = null;
    this.busy = false;
    this.sent = 0;
    this.failed = 0;
    this.streamed = 0; // frames that came from the helper's stream
    this.seq = null;
    this.timer = null;
    this.stopped = false;
  }

  // Follow `app` from now on: the newest app the run touched is the one on screen for the model.
  watch(app) {
    if (this.stopped || !app) return;
    if (app !== this.app) { this.last = null; this.seq = null; }
    this.app = app;
    this.apps.add(app);
    if (!this.timer) {
      this.timer = this.timers.setInterval(() => this.tick(), this.intervalMs);
      this.timer.unref?.();
    }
    this.tick();
  }

  // Before a turn: when the model has no frame of the app it now works on, wait for one, so the
  // first frame reaches the session ahead of the tool results that name the app.
  async flush() {
    if (this.stopped || !this.app || this.last !== null) return;
    await (this.inflight ?? this.tick());
    if (this.last === null && !this.failed) await this.tick();
  }

  // After a tool call: capture the screen as it is now, so the next request carries the effect
  // of the action. Waits for a capture in flight (which may predate the action) first.
  async refresh() {
    if (this.stopped || !this.app) return;
    await this.inflight;
    await this.tick();
  }

  // One frame, unless the previous capture is still running. Never throws.
  tick() {
    if (this.busy || this.stopped || !this.app) return this.inflight ?? Promise.resolve();
    this.busy = true;
    this.inflight = this.grab().finally(() => { this.inflight = null; });
    return this.inflight;
  }

  async grab() {
    const app = this.app;
    try {
      const r = await this.capture(app, this.maxWidth, this.seq ?? undefined);
      if (this.stopped || app !== this.app || !r || r.unchanged) return;
      const { data, mime = "image/png", seq } = typeof r === "string" ? { data: r } : r;
      // A stream numbers its frames; a single-shot capture (seq 0 or none) is compared by content.
      const key = seq ? `#${seq}` : data;
      if (!data || key === this.last) return;
      if (this.send(data, mime)) { this.last = key; this.seq = seq || null; this.sent++; this.streamed += seq ? 1 : 0; }
    } catch (e) {
      // A window that closed or an app that quit stops the frames until the run touches an app again.
      if (this.failed++ === 0) this.log(`video: frame of ${app} failed: ${e.message}`);
    } finally { this.busy = false; }
  }

  async stop() {
    if (this.stopped) return;
    this.stopped = true;
    if (this.timer) this.timers.clearInterval(this.timer);
    this.timer = null;
    for (const app of this.apps) await this.reset(app).catch(() => {});
    this.apps.clear();
  }
}

// The pump for a run, or null: a brain that takes frames (RealtimeBrain with video on, or a
// ChatBrain with the provider's `video` opted in) on an executor that captures frames alongside
// other requests to the same app (the macOS helper or the Windows helper).
export function videoFor(brain, rt) {
  const cfg = brain?.video;
  const x = rt?.engine?.x;
  if (!cfg || typeof brain.sendFrame !== "function" || !x?.concurrent || typeof x.op !== "function") return null;
  return new VideoPump({
    send: (data, mime) => brain.sendFrame(data, mime),
    capture: async (app, maxWidth, after) => {
      const r = await x.op("frame", { app, max_width: maxWidth, stream: true, fps: cfg.fps, ...(after != null && { after }) });
      if (r.data || r.unchanged) return r;
      // A helper without streams (an older Windows helper) answers with a single-shot PNG. Scale it
      // down here, never through x.capture, which would change the pixel space clicks are mapped on.
      let png = r.png;
      if (maxWidth && r.width > maxWidth && typeof x.scaleDown === "function") {
        try { png = (await x.scaleDown(Buffer.from(png, "base64"), maxWidth)).toString("base64"); } catch { /* keep the full frame */ }
      }
      return png;
    },
    reset: (app) => x.reset(app),
    fps: cfg.fps, maxWidth: cfg.maxWidth,
    log: (m) => rt.log?.(m),
  });
}
