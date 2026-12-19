// change_settings: the deciders' way to change OpenSkydive's own settings in place (openskydive://set).
import { test } from "node:test";
import assert from "node:assert/strict";
import { settingsChange, settingsLink, settingsNote, changeSettings, wantsAppSettings } from "../src/agent/appsettings.js";
import { toolsFor, toPlan } from "../src/agent/tools.js";
import { CHANNEL_TOOLS } from "../src/agent/channel.js";
import { ALLOWED } from "../src/channel/launch.js";
import { instructions } from "../src/channel/instructions.js";

const user = (content) => [{ role: "user", content }];
const names = (tools) => tools.map((t) => t.function.name);

test("the built-in planner gets change_settings once the user named settings or one of them", () => {
  for (const said of ["我们 OpenSkydive 的语言换成中文", "界面改成英文", "語言跟隨系統", "hide the Dock icon", "change the language to English"]) {
    assert.ok(names(toolsFor(user(said))).includes("change_settings"), said);
  }
  for (const said of ["compute 12 + 30", "打开剪映", "把这个输入框变小一点"]) assert.ok(!names(toolsFor(user(said))).includes("change_settings"), said);
  assert.ok(wantsAppSettings(user("自适应")));
});

test("change_settings needs no app and passes its arguments on", () => {
  assert.deepEqual(toPlan("change_settings", { language: "zh-Hans" }), { appSettings: { language: "zh-Hans" } });
});

test("arguments become one openskydive://set link; bad ones go back to the model", () => {
  const c = settingsChange({ language: "zh-Hans", show_in_dock: false, speech_language: "en_US" }, "darwin");
  assert.equal(settingsLink(c), "openskydive://set?language=zh-Hans&showInDock=false&speechLanguage=en-US");
  assert.match(settingsNote(c, "darwin"), /^ok: .*简体中文.*shows the new language now/);
  assert.equal(settingsLink(settingsChange({ speech_language: "auto" })), "openskydive://set?speechLanguage=");
  assert.doesNotMatch(settingsNote(settingsChange({ listen_on_open: true })), /new language/);
  assert.match(settingsChange({ language: "fr" }).error, /language must be one of system, en, zh-Hans, zh-Hant/);
  assert.match(settingsChange({ show_in_dock: "no" }, "darwin").error, /true or false/);
  assert.match(settingsChange({ speech_language: "中文" }).error, /locale/);
  assert.match(settingsChange({}).error, /at least one/);
  // Windows: no Dock, and a new language shows once the app is opened again.
  assert.match(settingsChange({ show_in_dock: true }, "win32").error, /Windows has no Dock/);
  assert.match(settingsNote(settingsChange({ language: "en" }, "win32"), "win32"), /once it is opened again/);
  assert.match(settingsNote(c, "darwin"), /shows the new language now/);
});

test("changeSettings opens the link, and returns bad arguments without opening anything", async () => {
  const opened = [];
  const open = async (link) => { opened.push(link); };
  assert.match(await changeSettings({ language: "system" }, open), /^ok: .*the (macOS|Windows) language/);
  assert.match(await changeSettings({ language: "klingon" }, open), /^error: /);
  assert.deepEqual(opened, ["openskydive://set?language=system"]);
});

test("every MCP decider is offered change_settings and told when to call it", () => {
  const t = CHANNEL_TOOLS.find((x) => x.name === "change_settings");
  assert.ok(t && /language/.test(t.description) && t.inputSchema.properties.language.enum.includes("zh-Hans"));
  assert.ok(ALLOWED.includes("mcp__openskydive__change_settings"));
  assert.match(instructions("darwin"), /call change_settings/);
  // The Windows app handles the same links (openskydive://settings, scale and set).
  assert.match(instructions("win32"), /call change_settings/);
  assert.match(instructions("win32"), /call open_settings/);
  assert.doesNotMatch(instructions("win32"), /Dock|macOS/);
});
