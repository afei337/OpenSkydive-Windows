import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { approve, listApproved, answerApproval } from "../src/executor/approvals.js";

// Shape of the runtime's approval request (observed 2026-12-15).
const ask = (app, extra = {}) => ({ mode: "form", message: `Allow Computer Use to use "${app}"?`, requestedSchema: { type: "object", properties: {} },
  _meta: { codex_approval_kind: "mcp_tool_call", connector_id: "computer-use", persist: ["session", "always"], riskLevel: "low",
    tool_name: "get_app_state", tool_params: { app }, ...extra } });

test("answerApproval accepts the app in flight and remembers it", () => {
  const r = answerApproval(ask("com.apple.calculator"), "com.apple.calculator");
  assert.deepEqual(r.answer, { action: "accept", content: {}, _meta: { persist: "always" } });
  assert.equal(r.approved, true);
  assert.equal(answerApproval(ask("com.apple.calculator", { persist: ["session"] }), "Calculator").answer._meta.persist, "session");
  assert.deepEqual(answerApproval(ask("com.apple.calculator", { persist: [] }), "Calculator").answer, { action: "accept", content: {} });
});

test("answerApproval declines high-risk, other and unidentified apps", () => {
  assert.equal(answerApproval(ask("com.google.Chrome"), "com.google.Chrome").answer.action, "decline");
  assert.equal(answerApproval(ask("com.apple.TextEdit", { riskLevel: "high" }), "com.apple.TextEdit").answer.action, "decline");
  assert.equal(answerApproval(ask("com.apple.TextEdit"), "com.apple.calculator").answer.action, "decline");
  assert.equal(answerApproval(ask("com.apple.TextEdit"), null).answer.action, "decline");
  assert.equal(answerApproval({ ...ask("com.apple.TextEdit"), _meta: { connector_id: "other", tool_params: { app: "x.y" } } }, "x.y").answer.action, "decline");
  assert.equal(answerApproval({}, "com.apple.TextEdit").answer.action, "decline");
});

test("approve adds the app once and keeps other keys", () => {
  const path = join(mkdtempSync(join(tmpdir(), "osd-approvals-")), "sub/approvals.json");
  assert.equal(approve("com.apple.calculator", path), true);
  assert.deepEqual(listApproved(path), ["com.apple.calculator"]);
  writeFileSync(path, JSON.stringify({ other: 1, approvedBundleIdentifiers: ["com.apple.calculator"] }));
  assert.equal(approve("com.apple.calculator", path), true);
  assert.equal(approve("com.apple.TextEdit", path), true);
  const doc = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(doc.other, 1);
  assert.deepEqual(doc.approvedBundleIdentifiers, ["com.apple.calculator", "com.apple.TextEdit"]);
});

test("approve refuses high-risk apps and leaves the file alone", () => {
  const path = join(mkdtempSync(join(tmpdir(), "osd-approvals-")), "approvals.json");
  assert.equal(approve("com.google.Chrome", path), false);
  assert.equal(approve("com.apple.Terminal", path), false);
  assert.deepEqual(listApproved(path), []);
});
