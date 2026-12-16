import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFollowup, chineseNumber } from "../src/agent/followup.js";

const prev = "把剪映里的 BGM 向后调整10秒";

test("chinese numbers", () => {
  assert.equal(chineseNumber("十"), 10);
  assert.equal(chineseNumber("十五"), 15);
  assert.equal(chineseNumber("二十"), 20);
  assert.equal(chineseNumber("两"), 2);
  assert.equal(chineseNumber("半"), 0.5);
  assert.equal(chineseNumber("一个半"), 1.5);
  assert.equal(chineseNumber("五十五"), 55);
  assert.equal(chineseNumber("十十"), null);
});

test("direction and amount in Chinese and English", () => {
  assert.deepEqual(parseFollowup("再往后 5 秒", { previous: prev }), { by: 5, unit: "s" });
  assert.deepEqual(parseFollowup("向前10秒", { previous: prev }), { by: -10, unit: "s" });
  assert.deepEqual(parseFollowup("往前挪两秒吧", { previous: prev }), { by: -2, unit: "s" });
  assert.deepEqual(parseFollowup("后移 2.5 秒", { previous: prev }), { by: 2.5, unit: "s" });
  assert.deepEqual(parseFollowup("BGM 再往左 十秒", { previous: prev }), { by: -10, unit: "s" });
  assert.deepEqual(parseFollowup("move it 3 seconds later", { previous: "move the music" }), { by: 3, unit: "s" });
  assert.deepEqual(parseFollowup("back 2 seconds", {}), { by: -2, unit: "s" });
  assert.deepEqual(parseFollowup("往后 12 帧", { previous: prev }), { by: 12, unit: "frames" });
});

test("again with no direction uses the last direction", () => {
  assert.deepEqual(parseFollowup("再来5秒", { previous: prev, lastSign: -1 }), { by: -5, unit: "s" });
  assert.equal(parseFollowup("5秒", { previous: prev, lastSign: 1 }), null);
});

test("anything else goes to the decider", () => {
  assert.equal(parseFollowup("把字幕往后5秒", { previous: prev }), null); // another target
  assert.equal(parseFollowup("往后5秒然后导出视频", { previous: prev }), null); // a second action
  assert.equal(parseFollowup("往后一点", { previous: prev }), null); // no amount
  assert.equal(parseFollowup("往前往后5秒", { previous: prev }), null); // both directions
  assert.equal(parseFollowup("往后5秒是多少帧？", { previous: prev }), null); // a question
  assert.equal(parseFollowup("", { previous: prev }), null);
});
