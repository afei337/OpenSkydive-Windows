// Apps the user just had OpenSkydive quit. The helper launches an app that is not running for any
// read or action, so a model that observes a browser it has just quit, to check, or a plan's state
// read after the quit, would start it again with its tabs restored: the user sees it "never closes".
// For a while after a quit, a call on that app first asks whether it runs; when it does not, the
// call fails with an answer instead of a relaunch. Launching it on purpose (open_app) clears this.
export const QUIT_MEMORY_MS = 120000;

export class Quits {
  constructor({ now = Date.now } = {}) {
    this.now = now;
    this.at = new Map(); // lower-cased app name or bundle id -> when it was quit
  }

  remember(...names) {
    for (const n of names) if (n) this.at.set(String(n).toLowerCase(), this.now());
  }

  forget(...names) {
    for (const n of names) if (n) this.at.delete(String(n).toLowerCase());
  }

  // Seconds since app was quit, or null when it was not quit lately.
  since(app) {
    const t = this.at.get(String(app).toLowerCase());
    if (t === undefined) return null;
    if (this.now() - t > QUIT_MEMORY_MS) { this.at.delete(String(app).toLowerCase()); return null; }
    return Math.round((this.now() - t) / 1000);
  }
}

export const notRunning = (app, s) =>
  new Error(`${app} is not running: it was quit ${s} s ago, so it is not started again to read or operate it. ` +
    "The quit is complete. Call open_app first only if the user wants it open again.");
