// Apps OpenSkydive only reads (observe) and never drives. On 2026-12-16 Mac WeChat 4.2 forced a
// "For account security, log in again." logout 0.65 s after the native helper posted "你好" and a
// background Return into the File Transfer chat (Return posted at 14:12:38.666, notifications cleared
// at 14:12:39.316); getting back in needs a confirmation on the phone. Clicks had run for days
// without a logout, but the founder chose (2026-12-16) to stop all synthesized input to WeChat and
// keep reading.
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
const isInputStep = (step) => step && typeof step === "object" && !("wait" in step);

// Why a plan must not run in `app`, as {i, error}, or null. Checked before any step runs, so a
// refused plan leaves the app exactly as it was. (Named for its first rule, keyboard input; engine.js
// imports it under this name.)
export function keyboardRefusal(app, steps = []) {
  const label = guardedApp(app);
  if (!label) return null;
  const i = steps.findIndex(isInputStep);
  if (i < 0) return null;
  return {
    i,
    error: `OpenSkydive only reads ${label}: it sends no clicks, scrolls or keys there, because ${label} has logged the ` +
      `account out after synthesized input (nothing in this plan ran). Use observe to ` +
      `read it, and ask the user to click, scroll or type in ${label} themselves.`,
  };
}
