// Apps OpenSkydive never sends background input to. On 2026-12-16 Mac WeChat 4.2 forced a
// "For account security, log in again." logout 0.65 s after the native helper posted "你好" and a
// background Return (CGEventPostToPid) into the File Transfer chat; getting back in needs a
// confirmation on the phone. On 2026-12-17 the same kind of input posted at the HID event tap with
// WeChat in front (search, a pasted message, Return) sent the message and kept the session, and the
// founder chose to drive WeChat that way (executor/front-input.js). So a plan in a guarded app runs
// in the foreground: clicks at pixels, vision clicks, typed text (pasted) and keys, nothing else.
// Without a foreground route (other platforms, the chatgpt backend) every input step is refused.
const GUARDED = [
  {
    label: "WeChat",
    ids: ["com.tencent.xinwechat"],
    names: ["wechat", "weixin", "微信"],
  },
];

function nameOf(app) {
  const s = String(app ?? "").trim().toLowerCase();
  // "/Applications/WeChat.app" or "WeChat.app" -> "wechat"
  const base = s.split(/[\\/]/).filter(Boolean).pop() ?? "";
  return { raw: s, base: base.replace(/\.(app|exe)$/, "") };
}

// The guarded app `app` names (bundle id, app name or .app path), or null.
export function guardedApp(app) {
  const { raw, base } = nameOf(app);
  return GUARDED.find((g) => g.ids.includes(raw) || g.names.includes(raw) || g.names.includes(base))?.label ?? null;
}

// Every step except wait posts input to the app: click, type, key, scroll, drag, strokes, draw,
// locate_click and shift.
export const isInputStep = (step) => step && typeof step === "object" && !("wait" in step);

// Steps the foreground route can run: a plain click at [x, y] pixels, a vision click, text, a key.
// With a window title (act {window}) only type, key and wait: there is no frame of that window to aim clicks.
export function frontStep(step, { window } = {}) {
  if (!isInputStep(step)) return true;
  if (window) return Object.keys(step).filter((k) => k !== "timeout_ms").length === 1 && ("type" in step || "key" in step);
  const keys = Object.keys(step).filter((k) => k !== "timeout_ms");
  if ("click" in step) return Array.isArray(step.click) && keys.length === 1;
  return keys.length === 1 && ["type", "key", "locate_click"].includes(keys[0]);
}

// True when a plan in `app` must run through the foreground route: a guarded app with input steps.
export const needsFront = (app, steps = []) => !!guardedApp(app) && steps.some(isInputStep);

// Why a plan must not run in `app`, as {i, error}, or null. Checked before any step runs, so a
// refused plan leaves the app exactly as it was. `front` says the executor has the foreground route.
// (Named for its first rule, keyboard input; engine.js imports it under this name.)
export function keyboardRefusal(app, steps = [], { front = false, window } = {}) {
  const label = guardedApp(app);
  if (!label) return window ? { i: 0, error: "act {window} aims at a WeChat chat window; other apps take no window title, so nothing in this plan ran." } : null;
  if (front) {
    const i = steps.findIndex((s) => !frontStep(s, { window }));
    if (i < 0) return null;
    if (window) return { i, error: `a plan aimed at the ${label} window ${JSON.stringify(window)} takes only {type}, {key} and {wait} steps; step ${i} is not one of them, so nothing in this plan ran.` };
    return {
      i,
      error: `${label} takes only {click: [x, y]} (pixels, no modifiers or hold), {locate_click}, {type}, {key} and {wait} ` +
        `steps, run with ${label} in front; step ${i} is not one of them, so nothing in this plan ran. ${label} logs the account ` +
        `out after background input, so it gets no AX index clicks, scrolls, drags or other steps.`,
    };
  }
  const i = steps.findIndex(isInputStep);
  if (i < 0) return null;
  return {
    i,
    error: `OpenSkydive only reads ${label} here: it sends no clicks, scrolls or keys there, because ${label} has logged the ` +
      `account out after background input and this service has no foreground route on this platform (nothing in this plan ran). ` +
      `Use observe to read it, and ask the user to click, scroll or type in ${label} themselves.`,
  };
}
