import { test } from "node:test";
import assert from "node:assert/strict";
import { FrontSession, parseKey } from "../src/executor/front-input.js";

test("key specs map to macOS key codes and modifier flags", () => {
  assert.deepEqual(parseKey("Return"), [36, 0]);
  assert.deepEqual(parseKey("cmd+a"), [0, 0x100000]);
  assert.deepEqual(parseKey("ctrl+shift+Tab"), [48, 0x40000 | 0x20000]);
  assert.deepEqual(parseKey("A"), [0, 0x20000]);
  assert.deepEqual(parseKey("?"), [44, 0x20000]);
  assert.deepEqual(parseKey("space"), [49, 0]);
  assert.throws(() => parseKey("hyper+x"), /unknown modifier/);
  assert.throws(() => parseKey("你"), /unknown key/);
});

const FRAME = { x: -1276, y: 38, width: 1268, height: 1394, pid: 49569, id: 104634 };

function session({ up = true, post } = {}) {
  const log = [];
  const deps = {
    frontApp: async () => ({ pid: 1, bundle: "com.example.Before" }),
    pointerAt: async () => [5, 6],
    bringUp: async (app, id) => { log.push(["bringUp", app, id]); return FRAME; },
    stillUp: async () => up,
    movePointer: async (p) => { log.push(["move", p]); },
    restore: async (was) => { log.push(["restore", was.bundle]); },
    post: post ?? (async (mode, pid, arg) => { log.push([mode, pid, arg]); return "ok"; }),
  };
  return { s: new FrontSession("WeChat", { size: { width: 2536, height: 2788 }, window: { id: 104634 }, deps }), log };
}

test("clicks land at screen points of the window in front, text is pasted, keys are posted, all for its pid", async () => {
  const { s, log } = session();
  await s.start();
  await s.click([318, 64]);
  await s.type("文件传输助手");
  await s.key("Return");
  await s.end();
  assert.deepEqual(log, [
    ["bringUp", "WeChat", 104634],
    ["click", "49569", JSON.stringify([-1117, 70])],
    ["paste", "49569", "文件传输助手"],
    ["keys", "49569", "[[36,0]]"],
    ["move", [5, 6]],
    ["restore", "com.example.Before"],
  ]);
});

test("a window of another shape than the screenshot refuses before anything is sent", async () => {
  const { s, log } = session();
  s.size = { width: 1000, height: 1000 };
  await assert.rejects(s.start(), /not the one the last screenshot shows/);
  assert.equal(log.filter((l) => ["click", "paste", "keys"].includes(l[0])).length, 0);
});

test("losing the front brings the app back, and gives up after three tries", async () => {
  const { s, log } = session({ up: false });
  await s.start();
  await s.key("Return");
  assert.equal(log.filter((l) => l[0] === "bringUp").length, 2);
  await s.key("Return");
  await s.key("Return");
  await assert.rejects(s.key("Return"), /kept losing the front/);
});

test("a post refused by the frontmost check says nothing was sent", async () => {
  const { s } = session({ post: async () => { throw new Error("execution error: Error: front-lost:Spokenly: (-2700)"); } });
  await s.start();
  await assert.rejects(s.key("Return"), /another app \(Spokenly\) took the front before the key Return; it was not sent/);
  await assert.rejects(s.click([1, 1]), /another app \(Spokenly\) took the front before the click/);
});
