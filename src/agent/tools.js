// The planner's tools. Each has a strict, flat schema (small local models invent step shapes
// when given a loose one) and maps to one Engine plan, so every action keeps the engine's
// background execution, local waits and step events. Invalid arguments come back to the model
// as a tool error, never reach the executor.
import { platform } from "../platform/index.js";
import { penLines } from "../engine.js";
import { barHelp, BAR_PROPERTIES, wantsResize } from "./bar.js";
import { appSettingsHelp, appSettingsProperties, wantsAppSettings } from "./appsettings.js";
import { PRODUCT_DOCS_HELP, PRODUCT_DOCS_PROPERTIES, wantsProductDocs } from "./product-docs.js";

// Shared with the channel tool of the same name (channel.js), so every decider reads one rule.
export const SETTINGS_HELP = "Open OpenSkydive's own Settings window (models, voice, shortcuts, permissions) in front of the user. " +
  "Use it when the user asks for OpenSkydive's settings, or for settings without naming another app; System Settings is a different app.";

const APP = { type: "string", description: "App bundle id (com.apple.calculator) or name (Calculator)" };

/** The system's words in the prompts and tool descriptions: macOS and cmd+ on the Mac, Windows and ctrl+ on Windows. */
export function osWords(os = platform.name) {
  return os === "win32"
    ? { os: "Windows", mod: "ctrl", keys: "ctrl+a, ctrl+c", close: "Use it instead of press_key ctrl+w or alt+f4.", browser: "Edge" }
    : { os: "macOS", mod: "cmd", keys: "cmd+a, ctrl+c", close: "press_key cmd+w or cmd+q does not close a background app.", browser: "Safari" };
}
const fn = (name, description, properties, required) =>
  ({ type: "function", function: { name, description, parameters: { type: "object", properties, required } } });

// Windows: a drag/swipe (touch mini programs, 2048 boards, sliders). The Mac's tool set stays as it was.
const DRAG_TOOL = fn("drag", "Drag with the mouse from one point to another in the app's window (swipe on a touch UI or game board, drag a slider or selection). x1, y1, x2, y2 are pixels of the last screenshot.",
  { app: APP, x1: { type: "number" }, y1: { type: "number" }, x2: { type: "number" }, y2: { type: "number" } }, ["app", "x1", "y1", "x2", "y2"]);

/** The planner's tools for this system (os: "darwin" or "win32"). */
export const agentTools = (os = platform.name, w = osWords(os)) => [
  fn("observe", "Read the app's accessibility tree: numbered elements with their text and values. Set screenshot true to also see the window.",
    { app: APP, screenshot: { type: "boolean" } }, ["app"]),
  fn("click", "Click one element: give element (index from observe), or description (found by vision on a screenshot), or x and y (window screenshot pixels).",
    { app: APP, element: { type: "integer" }, description: { type: "string" }, x: { type: "number" }, y: { type: "number" } }, ["app"]),
  fn("type_text", "Type text into the focused field of the app. A tab (\\t) in text presses Tab and a newline (\\n) presses Return.", { app: APP, text: { type: "string" } }, ["app", "text"]),
  fn("press_key", `Press one key or chord, e.g. Return, Escape, Tab, ${w.keys}.`, { app: APP, key: { type: "string" } }, ["app", "key"]),
  fn("scroll", "Scroll an element (index) in a direction by pages.",
    { app: APP, element: { type: "integer" }, direction: { type: "string", enum: ["up", "down", "left", "right"] }, pages: { type: "number" } }, ["app", "element", "direction"]),
  fn("wait_for", "Wait until the app shows text (contains), stops showing text (gone), or a yes/no question about the screen becomes yes (question).",
    { app: APP, contains: { type: "string" }, gone: { type: "string" }, question: { type: "string" }, timeout_ms: { type: "integer" } }, ["app"]),
  fn("open_app", "Launch an app in the background (it is never brought to the front).", { app: APP }, ["app"]),
  fn("activate_app", "Bring an app to the front, launching it if needed. This moves the user's focus: use it only when the user asks to switch to, show or bring up an app.",
    { app: APP }, ["app"]),
  fn("draw", "Draw on an open drawing canvas with the real mouse (select the pen first). lines: the whole picture as polylines in window screenshot pixels, the coordinates of observe's screenshot, e.g. [[[100, 200], [140, 180], [180, 200]], ...]. The app is in front while drawing; the previous app comes back after.",
    { app: APP, lines: { type: "array", items: { type: "array", items: { type: "array", items: { type: "number" } } } } }, ["app", "lines"]),
  fn("quit_app", "Quit an app, as its Quit menu command does: all its windows and tabs close and it stops running (a browser with many tabs closes at once). " +
    `Use it when the user asks to close or quit an app. ${w.close} Do not observe the app afterwards: the result already says whether it quit.`,
    { app: APP }, ["app"]),
  fn("open_settings", SETTINGS_HELP, {}, []),
  fn("resize_bar", barHelp(os), BAR_PROPERTIES, []),
  fn("change_settings", appSettingsHelp(os), appSettingsProperties(os), []),
  fn("product_docs", PRODUCT_DOCS_HELP, PRODUCT_DOCS_PROPERTIES, []),
  ...(os === "win32" ? [DRAG_TOOL] : []),
];
export const AGENT_TOOLS = agentTools();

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
  fn("read_wechat_image", "Find and decrypt the latest image (or the Nth latest, index 0 = newest) from a WeChat conversation and save it as a local JPG/PNG file, without screenshots. Returns the saved file path. If the image encryption key changed after a WeChat restart, it automatically scans WeChat memory to recover the key (probe=true).",
    { conversation: { type: "string" }, index: { type: "integer" }, probe: { type: "boolean" } }, []),
];

// activate_app moves the user's focus, so it exists only once the user asked for the front in
// words: given the tool, small models also activate apps they could operate in the background.
const FRONT = /前台|切到|切换到|切回|调出|置顶|\b(front|foreground|switch to|bring up|activate|focus)\b/i;
export const wantsFront = (messages) => messages.some((m) => m.role === "user" && typeof m.content === "string" && FRONT.test(m.content));
// draw also moves the pointer and the front app, and needs a planner that can design a figure as
// coordinates: it exists once the user asked for a picture and only for such a planner (canDraw).
const DRAW = /画|绘|涂鸦|素描|\b(draw|drawing|sketch|paint|doodle)\b/i;
export const wantsDraw = (messages) => messages.some((m) => m.role === "user" && typeof m.content === "string" && DRAW.test(m.content));
// quit_app closes every window and tab of an app, so it exists once the user asked to close or quit
// something, and only where the executor can quit (macOS).
const QUIT = /关(闭|掉|了|上|一下)|退出|關(閉|掉|了|上)|\b(close|quit|exit)\b/i;
export const wantsQuit = (messages) => messages.some((m) => m.role === "user" && typeof m.content === "string" && QUIT.test(m.content));
// open_settings brings a window up, so like activate_app it exists once the user named settings.
const SETTINGS = /设置|設定|偏好|配置|\b(settings?|preferences|prefs|config(uration)?)\b/i;
export const wantsSettings = (messages) => messages.some((m) => m.role === "user" && typeof m.content === "string" && SETTINGS.test(m.content));
export function toolsFor(messages, { canDraw = false, drawing = false, canQuit = false, install = false, background = false } = {}) {
  const hide = new Set([...(canQuit && wantsQuit(messages) ? [] : ["quit_app"]), ...(wantsFront(messages) ? [] : ["activate_app"]), ...(canDraw && (drawing || wantsDraw(messages)) ? [] : ["draw"]),
    ...(wantsSettings(messages) ? [] : ["open_settings"]), ...(wantsResize(messages) ? [] : ["resize_bar"]),
    ...(wantsAppSettings(messages) ? [] : ["change_settings"]), ...(wantsProductDocs(messages) ? [] : ["product_docs"])]);
  if (background) { hide.add("draw"); hide.add("activate_app"); hide.add("open_settings"); }
  const list = AGENT_TOOLS.slice();
  if (platform.name === "win32") {
    list.push(WINGET_TOOLS[0]);
    list.push(WECHAT_TOOLS[0]);
    list.push(WECHAT_TOOLS[1]);
    if (install) list.push(WINGET_TOOLS[1]);
  }
  return list.filter((t) => !hide.has(t.function.name));
}

// Added to the system prompt when the user asks for a picture.
export function drawNote(canDraw) {
  return canDraw
    ? `\n\nThe user asked for a picture. Open a canvas first (in Notes: a new note, then the drawing or Markup button, then the pen), observe with screenshot to see the empty canvas, then design the whole figure as polylines in that screenshot's pixels, inside the canvas, and draw it with one draw call. Curves need many points. Check the result on the screenshot the draw call returns.`
    : `\n\nThe user asked for a picture, but this planner runs on a small local model that cannot design one. Do not try to draw with clicks or drags. Answer in one sentence, in the user's language, that drawing needs a stronger model deciding the command bar: run \`openskydive claude\` (Claude Code), or choose a hosted model in Settings.`;
}

const str = (v) => typeof v === "string" && v.length > 0;

// A table typed into a spreadsheet: rows on lines, values between tabs. Two fixes, for a table only
// (2 or more lines that each hold the same number, 2 or more, of tab-separated values):
// - escaped separators (backslash-t, backslash-n: "Region\\tQ1\\nNorth\\t120"), which would be typed
//   as those characters into one cell, become real tabs and newlines, when the text has no real ones;
// - a final newline is added when missing: a cell keeps typed text only once Return ends it, so
//   without one the last value stays in edit mode and the next keys land in that cell.
// Anything else (a path such as C:\temp\new, one row, ragged rows) is typed as written.
const tableShape = (text, tab, nl) => {
  const rows = text.split(nl);
  const body = rows.at(-1) === "" ? rows.slice(0, -1) : rows;
  if (body.length < 2) return false;
  const widths = new Set(body.map((r) => r.split(tab).length));
  return widths.size === 1 && [...widths][0] >= 2;
};
export function tableText(text) {
  let t = text;
  if (!/[\t\n]/.test(t) && t.includes("\\t") && tableShape(t, "\\t", "\\n")) t = t.replaceAll("\\t", "\t").replaceAll("\\n", "\n");
  return tableShape(t, "\t", "\n") && !t.endsWith("\n") ? `${t}\n` : t;
}
// Escaped \n in single-line submits ("https://...\\n") or multi-line blocks ("<a>\\n<b>\\n</a>")
// becomes real newlines so TextInput presses Return instead of typing literal "\n". Paths like
// "C:\\temp\\new" and ragged "\\t" strings are untouched.
export function unescapeNewlines(text) {
  if (text.includes("\n") || !text.includes("\\n") || /^[A-Za-z]:\\/.test(text) || text.includes("\\t")) return text;
  if (text.endsWith("\\n") || text.split("\\n").length >= 3) return text.replaceAll("\\n", "\n");
  return text;
}
const num = (v) => typeof v === "number" && Number.isFinite(v);

// Tool call -> { plan } for the Engine, { observe }, { open }, { settings }, { bar }, or { error } for the model.
export function toPlan(name, a = {}) {
  if (name === "open_settings") return { settings: true };
  if (name === "resize_bar") return { bar: a };
  if (name === "change_settings") return { appSettings: a };
  if (name === "product_docs") return { productDocs: a };
  if (name === "search_apps") return str(a.query) ? { searchApps: a.query } : { error: "query is required" };
  if (name === "install_app") return str(a.package) ? { installApp: a.package } : { error: "package is required" };
  if (name === "read_wechat") return { readWechat: {
    mode: a.mode === "recent" ? "recent" : "new",
    limit: num(a.limit) ? Math.max(1, Math.min(200, Math.floor(a.limit))) : 30,
    conversation: str(a.conversation) ? a.conversation : null,
    incomingOnly: a.incomingOnly === true,
  } };
  if (name === "read_wechat_image") return { readWechatImage: {
    conversation: str(a.conversation) ? a.conversation : null,
    index: Number.isInteger(a.index) && a.index >= 0 ? a.index : 0,
    probe: a.probe !== false,
  } };
  if (!str(a.app)) return { error: "app is required" };
  const app = a.app;
  switch (name) {
    case "observe": return { observe: { app, screenshot: !!a.screenshot } };
    case "open_app": return { open: app };
    case "activate_app": return { open: app, front: true };
    case "quit_app": return { plan: { app, steps: [{ quit: true }], state: "none" } };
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
    case "type_text": return typeof a.text === "string" ? { plan: { app, steps: [{ type: unescapeNewlines(tableText(a.text)) }] } } : { error: "text is required" };
    case "press_key": return str(a.key) ? { plan: { app, steps: [{ key: a.key }] } } : { error: "key is required" };
    case "drag":
      if (!num(a.x1) || !num(a.y1) || !num(a.x2) || !num(a.y2)) return { error: "x1, y1, x2 and y2 are required numbers" };
      return { plan: { app, steps: [{ drag: { from: [a.x1, a.y1], to: [a.x2, a.y2] } }] } };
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

// The app whose lane a tool call runs in (observe and plan tools), or null (open_app, bad arguments).
export function laneApp(call) {
  let args;
  try { args = JSON.parse(call.function.arguments || "{}"); } catch { return null; }
  const p = toPlan(call.function.name, args);
  return p.observe?.app ?? p.plan?.app ?? null;
}

// Launch in the background, never activating the app; with front, launch or activate it
// (src/platform/: `open` on macOS, shell activation on Windows).
export function openApp(app, { front = false } = {}) { return platform.openApp(app, { front }); }
export function openSettings() { return platform.openSettings(); }

const WIN_NOTE = "\n\nWindows notes: a WeChat mini program opens in its own WeChatAppEx window titled with the mini program's name (for example 2048经典原版); observe that title as the app. Mini programs are touch UIs: move a game board with the drag tool (from [x1, y1] to [x2, y2] in screenshot pixels) rather than arrow keys, and decline permission pop-ups unless the user asked to allow them.";
/** The planner's system prompt for this system (os: "darwin" or "win32"); the Mac's text is SYSTEM_PROMPT there. */
export const systemPromptFor = (os = platform.name, w = osWords(os)) => `You operate ${w.os} apps for the user, in the background, through tools.
Every action runs without moving the user's pointer or changing the front app, except activate_app,
which brings an app to the front, draw, which draws with the real mouse, open_settings, which shows OpenSkydive's own Settings window, resize_bar, which makes this command bar smaller or larger, and change_settings, which changes OpenSkydive's own language and other settings in place. Call activate_app only when the user asks to switch to, show or bring up an app;
the other tools work on background apps, so never activate an app just to operate it.
To close or quit an app (关闭浏览器, close ${w.browser}), call quit_app once: it closes every window and tab. To close one window only, click its "close button" element.

How to work:
1. Start with observe on the app unless you already know its elements.
2. Prefer the keyboard: type_text enters numbers, words and whole expressions at once (in Calculator, type_text "144/12=" computes it). Click only what the keyboard cannot reach.
   Typing adds to what is already there, so clear first when you enter a new value: Escape in Calculator, ${w.mod}+a in a text field to replace it.
   To put a table into a spreadsheet, select the cell where its top-left value goes, then send the whole table in one type_text: each row's values separated by a tab character (\\t), and a newline (\\n) after every row, the last row too (a cell keeps typed text only once Return or Tab ends it). Never enter a table cell by cell, and never press Tab after the last value of a row.
   When writing markup or code in a rich-text editor (a window with a Formatting toolbar), switch to plain text first (e.g. ${w.mod}+shift+t) so tags are saved literally; to open a local file in a browser, use its Open File command (${w.mod}+o) if typing a file:// URL does not load it.
3. To click, use the element index exactly as observe printed it, after checking its label; use description only when the tree has no suitable element.
   Objects on a canvas (a chart, shape or picture on a slide or page) are often missing from the tree: select one by clicking it on the screenshot, and if the format sidebar does not change to that object's options, press Tab to step through the objects until it does. Toolbar and menu buttons that add or insert create a new object: to change an object that is already there, select it and use its own options, never insert another.
4. Call every tool you already know you need in the same turn. Calls on one app run in order; calls on different apps run at the same time, each with its own cursor on screen, so several cursors can work at once.
5. A tool result that starts with "ok" means the action happened exactly once, completely (every typed character and key was delivered). Never repeat it to make sure: repeating keys such as = or Return changes the result. Read the outcome from the "Changed on screen" lines and the app state in the last result of each turn; a result field showing a value is the answer, even when it shows no "=" sign. Use wait_for when something takes time.
6. Text you write is not an action. Never say you did something unless a tool result shows it. When the user asks about OpenSkydive itself (features, virtual cursors, permissions, shortcuts, models, MCP or troubleshooting), call product_docs and answer accurately from the returned section without operating desktop apps.
7. Before you say a task is done, observe each app you changed (screenshot true) and check that it shows every part of the request; an action that returned ok may still have missed. When the task is done, or cannot be done, answer in one or two short sentences with no tool call. Report values you read (for example a calculator result) exactly as the app shows them.
8. If the user sends a new message while you work, it replaces or corrects the task: follow the newest message.${os === "win32" ? WIN_NOTE : ""}`;
export const SYSTEM_PROMPT = systemPromptFor();
