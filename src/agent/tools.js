// The planner's tools. Each has a strict, flat schema (small local models invent step shapes
// when given a loose one) and maps to one Engine plan, so every action keeps the engine's
// background execution, local waits and step events. Invalid arguments come back to the model
// as a tool error, never reach the executor.
import { platform } from "../platform/index.js";
import { penLines } from "../engine.js";

// Shared with the channel tool of the same name (channel.js), so every decider reads one rule.
export const SETTINGS_HELP = "Open OpenSkydive's own Settings window (models, voice, shortcuts, permissions) in front of the user. " +
  "Use it when the user asks for OpenSkydive's settings, or for settings without naming another app; System Settings is a different app.";

const APP = { type: "string", description: "App bundle id (com.apple.calculator) or name (Calculator)" };
const fn = (name, description, properties, required) =>
  ({ type: "function", function: { name, description, parameters: { type: "object", properties, required } } });

export const AGENT_TOOLS = [
  fn("observe", "Read the app's accessibility tree: numbered elements with their text and values. Set screenshot true to also see the window.",
    { app: APP, screenshot: { type: "boolean" } }, ["app"]),
  fn("click", "Click one element: give element (index from observe), or description (found by vision on a screenshot), or x and y (window screenshot pixels).",
    { app: APP, element: { type: "integer" }, description: { type: "string" }, x: { type: "number" }, y: { type: "number" } }, ["app"]),
  fn("type_text", "Type text into the focused field of the app.", { app: APP, text: { type: "string" } }, ["app", "text"]),
  fn("press_key", "Press one key or chord, e.g. Return, Escape, Tab, cmd+a, ctrl+c.", { app: APP, key: { type: "string" } }, ["app", "key"]),
  fn("scroll", "Scroll an element (index) in a direction by pages.",
    { app: APP, element: { type: "integer" }, direction: { type: "string", enum: ["up", "down", "left", "right"] }, pages: { type: "number" } }, ["app", "element", "direction"]),
  fn("wait_for", "Wait until the app shows text (contains), stops showing text (gone), or a yes/no question about the screen becomes yes (question).",
    { app: APP, contains: { type: "string" }, gone: { type: "string" }, question: { type: "string" }, timeout_ms: { type: "integer" } }, ["app"]),
  fn("open_app", "Launch an app in the background (it is never brought to the front).", { app: APP }, ["app"]),
  fn("activate_app", "Bring an app to the front, launching it if needed. This moves the user's focus: use it only when the user asks to switch to, show or bring up an app.",
    { app: APP }, ["app"]),
  fn("draw", "Draw on an open drawing canvas with the real mouse (select the pen first). lines: the whole picture as polylines in window screenshot pixels, the coordinates of observe's screenshot, e.g. [[[100, 200], [140, 180], [180, 200]], ...]. The app is in front while drawing; the previous app comes back after.",
    { app: APP, lines: { type: "array", items: { type: "array", items: { type: "array", items: { type: "number" } } } } }, ["app", "lines"]),
  fn("open_settings", SETTINGS_HELP, {}, []),
];

// activate_app moves the user's focus, so it exists only once the user asked for the front in
// words: given the tool, small models also activate apps they could operate in the background.
const FRONT = /前台|切到|切换到|切回|调出|置顶|\b(front|foreground|switch to|bring up|activate|focus)\b/i;
export const wantsFront = (messages) => messages.some((m) => m.role === "user" && typeof m.content === "string" && FRONT.test(m.content));
// draw also moves the pointer and the front app, and needs a planner that can design a figure as
// coordinates: it exists once the user asked for a picture and only for such a planner (canDraw).
const DRAW = /画|绘|涂鸦|素描|\b(draw|drawing|sketch|paint|doodle)\b/i;
export const wantsDraw = (messages) => messages.some((m) => m.role === "user" && typeof m.content === "string" && DRAW.test(m.content));
// open_settings brings a window up, so like activate_app it exists once the user named settings.
const SETTINGS = /设置|設定|偏好|配置|\b(settings?|preferences|prefs|config(uration)?)\b/i;
export const wantsSettings = (messages) => messages.some((m) => m.role === "user" && typeof m.content === "string" && SETTINGS.test(m.content));
export function toolsFor(messages, { canDraw = false, drawing = false } = {}) {
  const hide = new Set([...(wantsFront(messages) ? [] : ["activate_app"]), ...(canDraw && (drawing || wantsDraw(messages)) ? [] : ["draw"]),
    ...(wantsSettings(messages) ? [] : ["open_settings"])]);
  return AGENT_TOOLS.filter((t) => !hide.has(t.function.name));
}

// Added to the system prompt when the user asks for a picture.
export function drawNote(canDraw) {
  return canDraw
    ? `\n\nThe user asked for a picture. Open a canvas first (in Notes: a new note, then the drawing or Markup button, then the pen; on Windows: Paint with the brush tool selected). Observe with screenshot to see the empty canvas, then design the whole figure as polylines in that screenshot's pixels, inside the canvas, and draw it with one draw call. Curves need many points. Check the result on the screenshot the draw call returns.`
    : `\n\nThe user asked for a picture, but this planner runs on a small local model that cannot design one. Do not try to draw with clicks or drags. Answer in one sentence, in the user's language, that drawing needs a stronger model deciding the command bar: run \`openskydive claude\` (Claude Code), or choose a hosted model in Settings.`;
}

const str = (v) => typeof v === "string" && v.length > 0;
const num = (v) => typeof v === "number" && Number.isFinite(v);

// Tool call -> { plan } for the Engine, { observe }, { open }, { settings }, or { error } for the model.
export function toPlan(name, a = {}) {
  if (name === "open_settings") return { settings: true };
  if (!str(a.app)) return { error: "app is required" };
  const app = a.app;
  switch (name) {
    case "observe": return { observe: { app, screenshot: !!a.screenshot } };
    case "open_app": return { open: app };
    case "activate_app": return { open: app, front: true };
    case "click": {
      const kinds = [Number.isInteger(a.element), str(a.description), num(a.x) && num(a.y)].filter(Boolean).length;
      if (kinds !== 1) return { error: "give exactly one of element, description, or x and y" };
      if (Number.isInteger(a.element)) return { plan: { app, steps: [{ click: a.element }] } };
      if (str(a.description)) return { plan: { app, steps: [{ locate_click: a.description }] } };
      return { plan: { app, steps: [{ click: [a.x, a.y] }] } };
    }
    case "draw": {
      try { return { plan: { app, steps: [{ draw: penLines(a.lines) }], screenshot: true } }; } catch (e) { return { error: e.message }; }
    }
    case "type_text": return typeof a.text === "string" ? { plan: { app, steps: [{ type: a.text }] } } : { error: "text is required" };
    case "press_key": return str(a.key) ? { plan: { app, steps: [{ key: a.key }] } } : { error: "key is required" };
    case "scroll":
      if (!Number.isInteger(a.element) || !["up", "down", "left", "right"].includes(a.direction)) return { error: "element and direction are required" };
      return { plan: { app, steps: [{ scroll: { target: a.element, direction: a.direction, pages: num(a.pages) ? a.pages : 1 } }] } };
    case "wait_for": {
      const conds = [str(a.contains) && { ax_contains: a.contains }, str(a.gone) && { ax_absent: a.gone }, str(a.question) && { vision: a.question }].filter(Boolean);
      if (conds.length !== 1) return { error: "give exactly one of contains, gone, or question" };
      return { plan: { app, steps: [], until: conds[0], timeout_ms: Math.min(num(a.timeout_ms) ? a.timeout_ms : 5000, 30000) } };
    }
    default: return { error: `unknown tool ${name}` };
  }
}

// Launch in the background, never activating the app; with front, launch or activate it
// (src/platform/: `open` on macOS, shell activation on Windows).
export function openApp(app, { front = false } = {}) { return platform.openApp(app, { front }); }
export function openSettings() { return platform.openSettings(); }

export const SYSTEM_PROMPT = `You operate macOS apps for the user, in the background, through tools.
Every action runs without moving the user's pointer or changing the front app, except activate_app,
which brings an app to the front, draw, which draws with the real mouse, and open_settings, which shows OpenSkydive's own Settings window. Call activate_app only when the user asks to switch to, show or bring up an app;
the other tools work on background apps, so never activate an app just to operate it.

How to work:
1. Start with observe on the app unless you already know its elements.
2. Prefer the keyboard: type_text enters numbers, words and whole expressions at once (in Calculator, type_text "144/12=" computes it). Click only what the keyboard cannot reach.
   Typing adds to what is already there, so clear first when you enter a new value: Escape in Calculator, cmd+a in a text field to replace it.
3. To click, use the element index exactly as observe printed it, after checking its label; use description only when the tree has no suitable element.
4. Call every tool you already know you need in the same turn; they run in order, each as soon as you finish writing it.
5. A tool result that starts with "ok" means the action happened exactly once, completely (every typed character and key was delivered). Never repeat it to make sure: repeating keys such as = or Return changes the result. Read the outcome from the "Changed on screen" lines and the app state in the last result of each turn; a result field showing a value is the answer, even when it shows no "=" sign. Use wait_for when something takes time.
6. Text you write is not an action. Never say you did something unless a tool result shows it.
7. When the task is done, or cannot be done, answer in one or two short sentences with no tool call. Report values you read (for example a calculator result) exactly as the app shows them.
8. If the user sends a new message while you work, it replaces or corrects the task: follow the newest message.`;
