import { test } from "node:test";
import assert from "node:assert/strict";
import { AppNames, foregroundPath } from "../src/executor/native/apps.js";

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

test("several Foreground copies of one id go to the helper by id, not the first one listed", async () => {
  // A debug-port browser copy listed before the user's own: list order says nothing about intent.
  const find = 'ASN:0x0-0x1-"Google Chrome": ASN:0x0-0x2-"Google Chrome": ASN:0x0-0x3-"Google Chrome":';
  const info = {
    "0x0-0x1": 'bundle path="/Users/x/Applications/Debug 9225.app"\n type="Foreground"',
    "0x0-0x2": 'bundle path="/Applications/Google Chrome.app"\n type="Foreground"',
    "0x0-0x3": 'bundle path="/Users/x/Library/Caches/headless/Google Chrome.app"\n type="BackgroundOnly"',
  };
  const names = new AppNames({ exec: async (args) => (args[0] === "find" ? find : info[args.at(-1).replace("ASN:", "")]) });
  assert.equal(await names.resolve("com.google.Chrome"), "com.google.Chrome");
});
