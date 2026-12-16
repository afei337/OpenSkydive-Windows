import { test } from "node:test";
import assert from "node:assert/strict";
import { textSegments, typeScript } from "../src/executor/text.js";

test("plain ASCII is one typed segment, keys included", () => {
  assert.deepEqual(textSegments("12*3=\n"), [{ paste: false, text: "12*3=\n" }]);
  assert.deepEqual(textSegments(""), []);
});

test("non-ASCII runs are pasted whole; control characters stay keys", () => {
  assert.deepEqual(textSegments("你好, world\n第二行\tok"), [
    { paste: true, text: "你好, world" }, { paste: false, text: "\n" }, { paste: true, text: "第二行" }, { paste: false, text: "\tok" },
  ]);
  assert.deepEqual(textSegments("emoji 🙂\r\n"), [{ paste: true, text: "emoji 🙂" }, { paste: false, text: "\r\n" }]);
});

test("typeScript pastes as plain text and types the rest", () => {
  assert.equal(typeScript("中文\n"), 'await A.paste("中文", { format: "text" });\nawait A.typeText("\\n");');
});
