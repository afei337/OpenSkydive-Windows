// change_settings: the deciders' way to change OpenSkydive's own app settings in place, the ones the
// Settings window holds as switches and pickers: the interface language, the Dock icon, the bar's
// focus and voice options. The macOS app applies them from openskydive://set (app/, SettingsLink.swift),
// the Windows app likewise (app-win, SettingsLink.cs). On macOS a new interface language shows at once,
// the command bar included; on Windows, as in its Settings window, once the app is opened again.
// Windows has no Dock: show_in_dock is refused there. The bar's size stays with resize_bar (bar.js).
import { platform } from "../platform/index.js";

export const LANGUAGES = { system: "the macOS language", en: "English", "zh-Hans": "简体中文", "zh-Hant": "繁體中文" };

/** change_settings' description for this system (os: "darwin" or "win32"): Windows follows its own language, has no
 * Dock and shows a new language once the app is opened again. */
export const appSettingsHelp = (os = platform.name, win = os === "win32") => "Change OpenSkydive's own settings in place, without opening the Settings window: " +
  `language (the interface language; system follows ${win ? "Windows" : "macOS"}, for 跟随系统, 自适应 or automatic), ${win ? "" : "show_in_dock, "}` +
  "listen_on_open (start listening when the bar opens), " +
  "voice_rewrite (fix what the user said before sending) and speech_language (voice input language: a locale such as zh-CN or en-US, or auto). " +
  "Use it when the user asks to change one of these for OpenSkydive, this app or this command bar (\"把 OpenSkydive 的语言换成中文\") and names no other app. " +
  `Give only the settings the user asked for. ${win ? "A new language shows once OpenSkydive is opened again" : "A new language shows at once, without a relaunch"}. ` +
  "The command bar's size or text size is resize_bar.";
export const APP_SETTINGS_HELP = appSettingsHelp();

const BOOL = (what) => ({ type: "boolean", description: what });
/** change_settings' arguments for this system: no show_in_dock on Windows. */
export const appSettingsProperties = (os = platform.name, win = os === "win32") => ({
  language: { type: "string", enum: Object.keys(LANGUAGES), description: `interface language; system follows ${win ? "Windows" : "macOS"}` },
  ...(!win && { show_in_dock: BOOL("show OpenSkydive in the Dock and the app switcher") }),
  listen_on_open: BOOL("start listening when the command bar opens"),
  voice_rewrite: BOOL("rewrite what the user says before sending"),
  speech_language: { type: "string", description: "voice input language: a locale such as zh-CN, en-US, zh-TW, or auto" },
});
export const APP_SETTINGS_PROPERTIES = appSettingsProperties();

// Tool argument -> link query name.
const KEYS = { language: "language", show_in_dock: "showInDock", listen_on_open: "listenOnOpen", voice_rewrite: "voiceRewrite", speech_language: "speechLanguage" };
const LOCALE = /^[a-z]{2,3}([-_][A-Za-z0-9]{2,8})*$/;

// Tool arguments -> {query: {linkKey: value}, said: [...]} or {error} for the model.
export function settingsChange(a = {}, os = platform.name) {
  if (os === "win32" && a.show_in_dock != null) return { error: "show_in_dock is a macOS setting: Windows has no Dock" };
  const query = {};
  const said = [];
  for (const [arg, key] of Object.entries(KEYS)) {
    const v = a[arg];
    if (v === undefined || v === null) continue;
    if (arg === "language") {
      if (!(v in LANGUAGES)) return { error: `language must be one of ${Object.keys(LANGUAGES).join(", ")}` };
      query[key] = v;
      said.push(`interface language: ${v === "system" && os === "win32" ? "the Windows language" : LANGUAGES[v]}`);
    } else if (arg === "speech_language") {
      const s = String(v).trim();
      if (s !== "auto" && !LOCALE.test(s)) return { error: "speech_language must be a locale such as zh-CN or en-US, or auto" };
      query[key] = s === "auto" ? "" : s.replaceAll("_", "-");
      said.push(`voice input language: ${s === "auto" ? "automatic" : s}`);
    } else {
      if (typeof v !== "boolean") return { error: `${arg} must be true or false` };
      query[key] = String(v);
      said.push(`${arg}: ${v ? "on" : "off"}`);
    }
  }
  if (!said.length) return { error: `give at least one of ${Object.keys(KEYS).join(", ")} (the bar's size is resize_bar)` };
  return { query, said };
}

export const settingsLink = (c) => `openskydive://set?${new URLSearchParams(c.query)}`;

export function settingsNote(c, os = platform.name) {
  const shows = os === "win32" ? "; OpenSkydive shows the new language once it is opened again (Quit from the tray icon, then start it)" : "; the interface shows the new language now";
  const live = "language" in c.query ? shows : "";
  return `ok: OpenSkydive settings changed (${c.said.join(", ")})${live}`;
}

// Runs the tool: the result text for the model; throws when the app cannot be reached.
export async function changeSettings(args, open = platform.openAppLink) {
  const c = settingsChange(args);
  if (c.error) return `error: ${c.error}`;
  await open(settingsLink(c));
  return settingsNote(c);
}

// The built-in planner is offered change_settings once the user named settings or one of them: a small
// model given the tool also "fixes" settings on unrelated tasks.
const WORDS = /设置|設定|偏好|配置|语言|語言|中文|英文|英语|英語|简体|簡體|繁体|繁體|自适应|自適應|跟随系统|跟隨系統|程序坞|程式塢|聆听|聆聽|听写|語音|语音|\b(settings?|preferences|language|english|chinese|dock|listen(ing)?|voice|speech)\b/i;
export const wantsAppSettings = (messages) => messages.some((m) => m.role === "user" && typeof m.content === "string" && WORDS.test(m.content));
