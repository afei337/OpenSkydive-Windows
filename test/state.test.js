import { test } from "node:test";
import assert from "node:assert/strict";
import { filterState, stateFor } from "../src/state.js";

const tree = 'Window: "剪映专业版", App: VideoFusion-macOS.\n0 标准窗口\n\t4 文本 Description: currentProgress|00:00:07:17\n\t5 文本 Description: totalProgress|00:02:17:01\n\t298 文本 Description: MTLSAudioP:背景音乐';

test("filter keeps the window line and matching lines", () => {
  assert.equal(filterState(tree, "背景音乐|totalprogress"), 'Window: "剪映专业版", App: VideoFusion-macOS.\n5 文本 Description: totalProgress|00:02:17:01\n298 文本 Description: MTLSAudioP:背景音乐');
  assert.match(filterState(tree, "nothing"), /no line contains nothing/);
});

test("none reads no tree; a fresh dump is reused", async () => {
  let reads = 0;
  const x = { ax: async () => { reads++; return tree; } };
  assert.equal(await stateFor(x, "a", "none"), "");
  assert.equal(await stateFor(x, "a", undefined, tree), tree);
  assert.equal(reads, 0);
  assert.equal(await stateFor(x, "a", "full"), tree);
  assert.equal(reads, 1);
});
