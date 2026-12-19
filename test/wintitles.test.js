import { test } from "node:test";
import assert from "node:assert/strict";
import { describeWindows } from "../src/wintitles.js";

test("observe lists the on-screen titled windows and says which ones block screenshots", () => {
  const text = describeWindows("WeChat", [
    { id: 1, title: "Weixin", onscreen: true, capturable: false },
    { id: 2, title: "File Transfer", onscreen: true, capturable: true },
    { id: 3, title: "Weixin", onscreen: false, capturable: true },
  ]);
  assert.match(text, /act \{window: "<title>"\}/);
  assert.match(text, /- "Weixin" \(the app blocks screenshots of it\)/);
  assert.match(text, /- "File Transfer"$/m);
  assert.equal(text.split("\n").length, 3);
  assert.equal(describeWindows("WeChat", [{ id: 3, title: "x", onscreen: false }]), "");
});
