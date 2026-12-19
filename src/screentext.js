// Reading apps whose accessibility tree is empty. WeChat 4.x, canvases and many games expose only
// the window's own buttons and the menu bar, so `observe` adds the window's text, recognized on the
// Mac (Apple Vision in the native helper), with the pixel each line sits at. An app that is hidden
// or has its main window closed has nothing to read: it is reopened in the background first.
import { platform } from "./platform/index.js";
import { openArgs } from "./platform/darwin.js";
import { guardedApp } from "./keyguard.js";
import { appWindows, describeWindows } from "./wintitles.js";
import { canFront } from "./frontplan.js";

// Window chrome every app has; anything else in the window counts as content. Windows (UIA) adds
// panes and the title bar, whose buttons carry display-language names, so everything under a title
// bar is chrome too.
const CHROME = /^\d+ (standard window|window|close button|full screen button|minimize button|zoom button|container|group|toolbar|menu button Window sharing|pane|title bar)\b/;
const TITLE_BAR = /^\d+ title bar\b/;
const depth = (raw) => raw.length - raw.replace(/^\t+/, "").length;

// True when the window part of an AX dump (before the menu bar) holds nothing but chrome.
export function axIsThin(ax) {
  if (!ax) return true;
  const lines = String(ax).split("\n").slice(1);
  let content = 0;
  let under = -1; // depth of the title bar being skipped, or -1
  for (const raw of lines) {
    const line = raw.trim();
    if (/^\d+ menu bar$/.test(line)) break;
    if (under >= 0 && depth(raw) > under) continue;
    under = TITLE_BAR.test(line) ? depth(raw) : -1;
    if (line && !CHROME.test(line)) content++;
  }
  return content === 0;
}

// The OCR lines as text a model without vision can read. Panes (a chat list beside a conversation)
// are split at vertical gaps no line crosses and read one after another, each top to bottom, left
// to right. Each line starts with its centre in frame pixels, which act takes as {click: [x, y]}.
export function formatScreenText(shot, reason) {
  const items = (shot.text ?? []).map((t) => ({
    text: t.text, left: t.x, right: t.x + t.width,
    x: Math.round(t.x + t.width / 2), y: Math.round(t.y + t.height / 2),
  }));
  const head = `Screen text (on-device OCR of a ${shot.width}x${shot.height} frame; ${reason}). ` +
    "One line per text: [x, y] is its centre in frame pixels, which act takes as {click: [x, y]}.";
  if (!items.length) return `${head}\n(no text recognized)`;
  const panes = splitPanes(items, shot.width);
  const out = [head];
  for (const p of panes) {
    p.items.sort((a, b) => Math.round(a.y / 12) - Math.round(b.y / 12) || a.x - b.x);
    if (panes.length > 1) out.push(`-- pane x ${Math.round(p.left)}-${Math.round(p.right)} --`);
    out.push(...p.items.map((r) => `[${r.x}, ${r.y}] ${r.text}`));
  }
  return out.join("\n");
}

// A list beside a main area (chat list | conversation, mailboxes | message): one split at the first
// vertical gap of at least `gap` pixels that no line spans and that leaves at most 45% of the width
// and 3 or more lines on the left. Gaps inside the main area (incoming and outgoing bubbles) stay,
// so a conversation keeps its order. Without such a gap the window is one pane.
export function splitPanes(items, width, gap = 24) {
  const spans = [...items].sort((a, b) => a.left - b.left);
  let right = -Infinity, cut = -1;
  spans.forEach((it, i) => {
    if (cut < 0 && i >= 3 && it.left >= right + gap && right <= 0.45 * width) cut = i;
    right = Math.max(right, it.right);
  });
  const pane = (list) => ({ left: Math.min(...list.map((t) => t.left)), right: Math.max(...list.map((t) => t.right)), items: list });
  return cut < 0 ? [pane(spans)] : [pane(spans.slice(0, cut)), pane(spans.slice(cut))];
}

export const NO_WINDOW = /no (accessible )?window/;

// On macOS `open -g` shows a hidden app and reopens its main window without activating it (the
// front app, focus and pointer stay where they are); on Windows the helper restores it itself.
export { openArgs };
export function reopenInBackground(app, run, os = platform) { return run ? os.reopenApp(app, run) : os.reopenApp(app); }

// ax(app), reopening the app in the background once when it has no window. Returns {ax, reopened}.
export async function axWithReopen(x, app, { run, waitMs = 3000, sleep = delay, os = platform } = {}) {
  try {
    return { ax: await x.ax(app), reopened: false };
  } catch (e) {
    if (!NO_WINDOW.test(e.message)) throw e;
    await reopenInBackground(app, run, os);
    const until = Date.now() + waitMs;
    for (;;) {
      await sleep(250);
      try {
        return { ax: await x.ax(app), reopened: true };
      } catch (e2) {
        if (!NO_WINDOW.test(e2.message) || Date.now() > until) throw e2;
      }
    }
  }
}

function delay(ms) { return new Promise((r) => setTimeout(r, ms)); }

// The helper found nothing below the window's title bar (Windows: with the display asleep, UWP and WinUI
// apps are not laid out, so a freshly started Paint shows only its title bar).
const BLANK = "(The window's screenshot is blank: the app has not drawn its content. Observing again will not change " +
  "that; work from the elements above, or say the window is blank.)";

// observe for both the MCP tool and the built-in agent: {ax, text, png}. text is the AX dump plus,
// when the tree is thin (or ocr is true), the OCR lines; png is the frame when screenshot is true.
export async function observeApp(x, { app, screenshot = false, ocr, max_width } = {}) {
  const { ax, reopened } = await axWithReopen(x, app);
  const parts = [reopened ? `${ax}\n(The app was hidden or its window closed: reopened in the background.)` : ax];
  const thin = axIsThin(ax);
  const shot = x.screenText && (ocr ?? thin) ? await x.screenText(app) : null;
  if (shot) parts.push(formatScreenText(shot, thin ? "this app shows no accessibility content" : "asked for"));
  // WeChat may block every capture of its windows; their titles still name the open chats (the
  // windows act {window} can send to, so only where the foreground route exists).
  const wins = guardedApp(app) && canFront(x) ? describeWindows(app, await (x.appWindows ?? appWindows)(app)) : "";
  if (wins) parts.push(wins);
  const png = screenshot ? (shot ? shot.png : await x.frame(app, max_width ? { maxWidth: max_width } : undefined)) : null;
  if (png && x.lastBlank?.(app)) parts.push(BLANK);
  return { ax, text: parts.join("\n\n"), png };
}
