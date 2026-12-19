import { test } from "node:test";
import assert from "node:assert/strict";
import { axElements, findElement, elementTargets } from "../src/stepargs.js";
import { Engine } from "../src/engine.js";

// Lines as the Windows helper prints them (Calculator, a WinForms test board) and as the macOS helper does.
const CALC = [
  "Window: \"Calculator\", App: calculatorapp.exe.",
  "0 window Calculator",
  "\t10 text Display is 0, ID: CalculatorResults, Secondary Actions: Invoke",
  "\t\t28 button Multiply by, ID: multiplyButton, Secondary Actions: Invoke",
  "\t\t31 button Equals, ID: equalButton, Secondary Actions: Invoke",
  "\t\t34 button One, ID: num1Button, Secondary Actions: Invoke",
  "\t\t35 button Two, ID: num2Button, Secondary Actions: Invoke",
].join("\n");
const BOARD = [
  "Window: \"Board 1\", App: board1.exe.",
  "0 window Board 1",
  "\t1 text Board 1, ID: 792980",
  "\t2 text 0 / 16, ID: 530844",
  "\t3 button 1, ID: 3020292, Secondary Actions: Invoke",
  "\t4 button 2, ID: 596418, Secondary Actions: Invoke",
  "\t5 button 3, ID: 924132, Secondary Actions: Invoke",
].join("\n");
const MAC = ["0 standard window Calculator", "\t17 button Description: 5, ID: Five", "\t18 button Description: 5, ID: FiveAgain"].join("\n");

test("axElements lists each indexed line with its ID and name", () => {
  const els = axElements(CALC);
  assert.deepEqual(els.find((e) => e.index === 34), { index: 34, id: "num1Button", text: "One", label: "One" });
  assert.equal(els.some((e) => Number.isNaN(e.index)), false);
  assert.equal(axElements(CALC).length, 6, "the Window: header is not an element");
});

test("findElement: an exact ID first (letters or digits), then an exact name", () => {
  assert.equal(findElement(CALC, "num1Button"), 34);
  assert.equal(findElement(CALC, "Equals"), 31);
  assert.equal(findElement(BOARD, "3020292"), 3, "a WinForms button's numeric ID");
  assert.equal(findElement(BOARD, "1"), 3, "the button named 1, not element 1");
  assert.equal(findElement(MAC, "Five"), 17);
});

test("findElement: digits that are neither an ID nor a name are the index itself", () => {
  assert.equal(findElement(BOARD, "5"), 5);
  assert.equal(findElement(CALC, " 35 "), 35);
});

test("findElement refuses an ambiguous name and an unknown target with what to send instead", () => {
  assert.throws(() => findElement(MAC, "5"), /names 2 elements: 17 \(5\), 18 \(5\); click one by its index/);
  assert.throws(() => findElement(CALC, "num9Button"), /no element "num9Button" in the app's tree: give the number that starts the element's line/);
  assert.throws(() => findElement(BOARD, "99"), /no element "99"/);
});

test("elementTargets reads the tree once per plan and passes numbers and points through", async () => {
  let reads = 0;
  const x = { async ax() { reads++; return CALC; } };
  const t = elementTargets(x, "calculatorapp.exe");
  assert.equal(await t(7), 7);
  assert.deepEqual(await t([10, 20]), [10, 20]);
  assert.equal(reads, 0);
  assert.equal(await t("num1Button"), 34);
  assert.equal(await t("num2Button"), 35);
  assert.equal(reads, 1);
});

function fakeExecutor(dump) {
  const log = [];
  return {
    log,
    reads: 0,
    async ax() { this.reads++; return dump; },
    async frame() { return Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 1, 0, 1, 0, 0, 0, 0]); },
    lastSize() { return { width: 256, height: 256 }; },
    async click(app, target) { log.push(["click", target]); },
    async scroll(app, target, dir, pages) { log.push(["scroll", target, dir, pages]); },
  };
}

test("a plan clicking by ID and by name reaches the executor as indices, in one tree read", async () => {
  const x = fakeExecutor(CALC);
  const steps = [];
  const r = await new Engine(x, null).plan({ app: "calculatorapp.exe", state: "none", steps: [{ click: "num1Button" }, { click: "Two" }, { click: 28 }, { scroll: { target: "CalculatorResults", direction: "down" } }] }, { onStep: (s) => steps.push(s.label) });
  assert.equal(r.ok, true, JSON.stringify(r.failed));
  assert.deepEqual(x.log, [["click", 34], ["click", 35], ["click", 28], ["scroll", 10, "down", undefined]]);
  assert.equal(x.reads, 1);
  assert.deepEqual(steps.slice(0, 3), ["element 34", "element 35", "element 28"], "the HUD cursor gets the element's index");
});

test("an unknown string target fails its step with the hint and runs no click", async () => {
  const x = fakeExecutor(BOARD);
  const r = await new Engine(x, null).plan({ app: "board1.exe", state: "none", steps: [{ click: "1" }, { click: "nope" }, { click: "2" }] });
  assert.equal(r.ok, false);
  assert.equal(r.failed.i, 1);
  assert.match(r.failed.error, /no element "nope"/);
  assert.deepEqual(x.log, [["click", 3]]);
});
