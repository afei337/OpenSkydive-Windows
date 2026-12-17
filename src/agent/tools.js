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

// Windows-only: find/install an app when the requested one is not installed. install_app is only
// offered after the user confirmed installation (see AgentRun.installConfirmed).
const WINGET_TOOLS = [
  fn("search_apps", "Search installable Windows apps with winget (read-only). Use this when the user's app is not installed; then ask the user before installing anything.",
    { query: { type: "string" } }, ["query"]),
  fn("install_app", "Install a Windows app with winget. Call only after the user explicitly confirmed the installation. package: the exact winget id (for example SoftwareOK.MineSweeperOK).",
    { package: { type: "string" } }, ["package"]),
];

// Local WeChat incremental reader (read-only, from the encrypted SQLite snapshot; no screen/UI).
const WECHAT_TOOLS = [
  fn("read_wechat", "Read local WeChat messages from disk, read-only (no screenshot, no UI clicks, no sending). mode 'new' returns messages received since the last read and acknowledges them; mode 'recent' returns the latest messages without acknowledging. Use this whenever the user asks what new/recent WeChat messages say. incomingOnly true skips messages you sent yourself.",
    { mode: { type: "string", enum: ["new", "recent"] }, limit: { type: "integer" }, conversation: { type: "string" }, incomingOnly: { type: "boolean" } }, []),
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
export function toolsFor(messages, { canDraw = false, drawing = false, install = false, background = false } = {}) {
  const hide = new Set();
  if (background) {
    // Background mode: never move the mouse, send real input or change the foreground window.
    hide.add("draw"); hide.add("activate_app"); hide.add("open_settings");
  } else {
    if (!wantsFront(messages)) hide.add("activate_app");
    if (!(canDraw && (drawing || wantsDraw(messages)))) hide.add("draw");
    if (!wantsSettings(messages)) hide.add("open_settings");
  }
  const list = AGENT_TOOLS.slice();
  if (platform.name === "win32") {
    list.push(WINGET_TOOLS[0]);
    list.push(WECHAT_TOOLS[0]);
    if (install) list.push(WINGET_TOOLS[1]);
  }
  return list.filter((t) => !hide.has(t.function.name));
}

// Added to the system prompt when the user asks for a picture.
export function drawNote(canDraw) {
  return canDraw
    ? `\n\nThe user asked for a picture. Open a canvas first (in Notes: a new note, then the drawing or Markup button, then the pen; on Windows: Paint with the brush tool selected). Observe with screenshot to see the empty canvas, then design the whole figure as polylines in that screenshot's pixels, inside the canvas, and draw it with one draw call. Draw only what the user asked for: no extra scenery, decorations, labels or text unless requested. Curves need many points. Keep your internal thinking brief: decide the overall shapes in a few sentences, do not enumerate or calculate coordinates in your reasoning, and write the complete coordinates directly in the draw call.${platform.name === "win32" ? "" : " Check the result on the screenshot the draw call returns."}`
    : `\n\nThe user asked for a picture, but this planner runs on a small local model that cannot design one. Do not try to draw with clicks or drags. Answer in one sentence, in the user's language, that drawing needs a stronger model deciding the command bar: run \`openskydive claude\` (Claude Code), or choose a hosted model in Settings.`;
}

const str = (v) => typeof v === "string" && v.length > 0;
const num = (v) => typeof v === "number" && Number.isFinite(v);

// Tool call -> { plan } for the Engine, { observe }, { open }, { settings }, or { error } for the model.
export function toPlan(name, a = {}) {
  if (name === "open_settings") return { settings: true };
  if (name === "search_apps") return str(a.query) ? { searchApps: a.query } : { error: "query is required" };
  if (name === "install_app") return str(a.package) ? { installApp: a.package } : { error: "package is required" };
  if (name === "read_wechat") return { readWechat: {
    mode: a.mode === "recent" ? "recent" : "new",
    limit: num(a.limit) ? Math.max(1, Math.min(200, Math.floor(a.limit))) : 30,
    conversation: str(a.conversation) ? a.conversation : null,
    incomingOnly: a.incomingOnly === true,
  } };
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

const MACOS_SYSTEM_PROMPT = `You operate macOS apps for the user, in the background, through tools.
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

const WINDOWS_SYSTEM_PROMPT = `You operate Windows apps for the user, in the background, through tools.
Every action runs without moving the user's pointer or changing the front app, except activate_app (when offered),
which brings an app to the front, draw, which draws with the real mouse, and open_settings, which shows OpenSkydive's own Settings window. Call activate_app only when the user asks to switch to, show or bring up an app;
the other tools work on background apps, so never activate an app just to operate it.

Windows names and shortcuts:
- Use Windows app names: "mspaint" or "Paint" for Paint, "notepad" for Notepad, "explorer" for File Explorer, "msedge" for Microsoft Edge. Never open or name macOS-only apps such as TextEdit or Notes.
- Use Windows shortcuts: Ctrl+C, Ctrl+V, Ctrl+A, Ctrl+Z, Alt+Tab; write them in lowercase like "ctrl+a". Never use cmd+a or other macOS shortcuts.
- Many Windows apps (Paint, Calculator, Settings, Store apps: XAML windows) ignore background key presses and some background clicks. A result starting "failed:" with "needs-focus" means the action was not delivered: do not repeat the same key press or try another app name. Use a tool that handles the foreground (for drawing, draw), or stop and tell the user the window needs to be in front.
- In the background, open_app only records the intent; the app really launches on the next observe or act that names it. If observe returns "no running app or program named ...", the app is not installed or is registered under another name. Do not repeat the same name: try an installed equivalent first (Excel → WPS表格 or LibreOffice Calc; Word → WPS文字 or LibreOffice Writer), or call search_apps and ask the user whether to install a suitable package. Only call install_app after the user confirms; after installing, continue the user's task.
- If a tool fails, read the error and change your approach: never repeat the same call or the same tool on the same app. If observe or wait_for reports "started but showed no window", another call would only start another copy of the app — stop and tell the user that no window appeared.
- Drawing in Paint: observe it with screenshot true, then call draw with the whole picture as polylines in that screenshot's pixels. draw briefly brings Paint to the front itself and restores the previous app; do not click or press keys inside Paint to pick a tool.
- For WeChat messages, call read_wechat instead of taking screenshots or clicking the WeChat window. It reads the local chat database read-only: mode "new" returns messages that arrived since the last read, mode "recent" shows the latest messages; pass incomingOnly true to skip your own sent messages. Quote the returned message text faithfully and never send or reply to anything.

How to work:
1. Start with observe on the app unless you already know its elements. Use the exact app name you will pass to the other tools (for example mspaint or Paint, not TextEdit).
2. Prefer type_text for numbers, words and whole expressions. Typing adds to what is already there, so clear first when you enter a new value: Ctrl+A in a text field to select all before replacing it.
3. To click, use the element index exactly as observe printed it, after checking its label; use description only when the tree has no suitable element.
4. Call every tool you already know you need in the same turn; they run in order, each as soon as you finish writing it.
5. A tool result that starts with "ok" means the action happened exactly once, completely (every typed character and key was delivered). Never repeat it to make sure: repeating keys such as Enter changes the result. Read the outcome from the "Changed on screen" lines and the app state in the last result of each turn; a result field showing a value is the answer, even when it shows no "=" sign.
6. Text you write is not an action. Never say you did something unless a tool result shows it.
7. When the task is done, or cannot be done, answer in one or two short sentences with no tool call. Report values you read exactly as the app shows them. If a tool failed more than once, stop retrying and report what failed.
8. If the user sends a new message while you work, it replaces or corrects the task: follow the newest message.`;

export const SYSTEM_PROMPT = platform.name === "win32" ? WINDOWS_SYSTEM_PROMPT : MACOS_SYSTEM_PROMPT;
