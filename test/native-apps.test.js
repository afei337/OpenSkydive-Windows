import { test } from "node:test";
import assert from "node:assert/strict";
import { AppNames, foregroundPath } from "../src/executor/native/apps.js";
import { resolveWindowsAppPath } from "../src/platform/win32.js";

const FIND = 'ASN:0x0-0x351250f-"Tray": ASN:0x0-0x355054d-"剪映专业版": ASN:0x0-0x355254f-"剪映专业版":';
const INFO = {
  "0x0-0x351250f": 'bundle path="/Applications/V.app/Contents/Frameworks/Tray.app"\n type="UIElement"',
  "0x0-0x355054d": 'bundle path="/Applications/V.app"\n type="Foreground"',
  "0x0-0x355254f": 'bundle path="/Applications/V.app/Contents/Frameworks/V.app"\n type="UIElement"',
};

test("a shared bundle id resolves to the Foreground app's path, cached", async () => {
  let calls = 0;
  const exec = async (args) => { calls++; return args[0] === "find" ? FIND : INFO[args.at(-1).replace("ASN:", "")]; };
  const names = new AppNames({ exec });
  assert.equal(await names.resolve("com.lemon.lvpro"), "/Applications/V.app");
  const n = calls;
  assert.equal(await names.resolve("com.lemon.lvpro"), "/Applications/V.app");
  assert.equal(calls, n);
});

test("one process, names and paths pass through", async () => {
  const names = new AppNames({ exec: async () => 'ASN:0x0-0x1-"Calculator":' });
  assert.equal(await names.resolve("com.apple.calculator"), "com.apple.calculator");
  assert.equal(await names.resolve("Calculator"), "Calculator");
  assert.equal(await names.resolve("/Applications/V.app"), "/Applications/V.app");
  assert.equal(foregroundPath("ASN:0x0-0x1-x:", []), null);
});

test("Windows App Paths aliases resolve to the registered executable", async () => {
  const names = new AppNames({ winPaths: (name) => (name.toLowerCase() === "excel" ? "C:\\Office\\et.exe" : name) });
  assert.equal(await names.resolve("Excel"), "C:\\Office\\et.exe");
  assert.equal(await names.resolve("Notepad"), "Notepad");
});

test("resolveWindowsAppPath reads App Paths from reg query output", () => {
  const out = "\r\nHKEY_LOCAL_MACHINE\\...\\App Paths\\testalias.exe\r\n    (Default)    REG_SZ    C:\\Apps\\testalias.exe\r\n";
  const p = resolveWindowsAppPath("testalias", { runSync: () => out });
  assert.match(p, /testalias\.exe$/i);
  assert.match(p, /Apps/i);
});
