import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { fakeLLM, text, call, FakeExecutor } from "./fake-llm.js";
import { RunManager } from "../src/agent/runs.js";
import { agentRoute } from "../src/agent/http.js";
import { Engine } from "../src/engine.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function service(llmUrl) {
  const provider = { name: "fake", baseUrl: llmUrl, model: "m" };
  const x = new FakeExecutor();
  const rt = { cfg: { provider, providers: [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) }, run: (fn) => fn(), engine: new Engine(x, null, { pollMs: 20 }), log() {} };
  const runs = new RunManager(rt);
  const srv = createServer((req, res) => agentRoute(req, res, new URL(req.url, "http://h"), runs));
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  return { base: `http://127.0.0.1:${srv.address().port}`, srv, x };
}

const post = (base, path, body, headers = {}) =>
  fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

test("POST /agent then GET /events replays the run from its start", async () => {
  const llm = await fakeLLM([
    [call(0, { id: "t", function: { name: "type_text", arguments: '{"app": "Calculator", "text": "42"}' } })],
    [text("Done: 42.")],
  ]);
  const { base, srv, x } = await service(llm.url);
  const { run_id } = await (await post(base, "/agent", { instruction: "type 42" })).json();
  assert.ok(run_id);
  const res = await fetch(`${base}/events`);
  const events = [];
  const dec = new TextDecoder();
  let buf = "";
  for await (const chunk of res.body) {
    buf += dec.decode(chunk);
    for (const line of buf.split("\n")) if (line.startsWith("data: ")) events.push(JSON.parse(line.slice(6)));
    buf = buf.slice(buf.lastIndexOf("\n") + 1);
    if (events.some((e) => e.type === "status" && e.state === "done")) break;
  }
  srv.closeAllConnections(); srv.close(); llm.close();
  const types = events.map((e) => e.type);
  assert.equal(events[0].type, "status");
  assert.equal(events[0].state, "planning");
  assert.ok(types.includes("step") && types.includes("text") && types.includes("final"));
  assert.ok(events.every((e) => e.run_id === run_id));
  assert.deepEqual(events.find((e) => e.type === "final"), { ...events.find((e) => e.type === "final"), ok: true, text: "Done: 42." });
  assert.deepEqual(x.log, [["type", "42"]]);
});

test("browser requests and non-JSON posts are refused", async () => {
  const { base, srv } = await service("http://127.0.0.1:9/v1");
  assert.equal((await post(base, "/agent", { instruction: "x" }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await fetch(`${base}/agent`, { method: "POST", headers: { "content-type": "text/plain" }, body: "x" })).status, 415);
  assert.equal((await post(base, "/agent", {})).status, 400);
  assert.equal((await post(base, "/agent/stop", { run_id: "nope" })).status, 404);
  srv.close();
});

async function readEvents(url, headers, stopWhen, timeoutMs = 1500) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new Error("events timeout")), timeoutMs);
  const events = [];
  try {
    const res = await fetch(url, { headers, signal: ctl.signal });
    const dec = new TextDecoder();
    let buf = "";
    for await (const chunk of res.body) {
      buf += dec.decode(chunk);
      for (const line of buf.split("\n")) if (line.startsWith("data: ")) events.push(JSON.parse(line.slice(6)));
      buf = buf.slice(buf.lastIndexOf("\n") + 1);
      if (stopWhen(events)) break;
    }
  } finally {
    clearTimeout(timer);
    ctl.abort();
  }
  return events;
}

test("GET /events replays a fast-failing run that already finished before SSE connected", async () => {
  const llm = await fakeLLM([{ status: 402, body: "insufficient quota" }], 0);
  const { base, srv } = await service(llm.url);
  try {
    const { run_id } = await (await post(base, "/agent", { instruction: "open notepad" })).json();
    for (let i = 0; i < 40; i++) {
      const { runs } = await (await post(base, "/agent/runs", {})).json();
      if (runs.find((r) => r.run_id === run_id)?.result) break;
      await new Promise((ok) => setTimeout(ok, 25));
    }
    const events = await readEvents(`${base}/events`, {}, (ev) => ev.some((e) => e.type === "status" && e.state === "error"));
    assert.ok(events.some((e) => e.run_id === run_id && e.type === "final" && e.ok === false));
    assert.ok(events.some((e) => e.run_id === run_id && e.type === "status" && e.state === "error"));
  } finally {
    srv.closeAllConnections(); srv.close(); llm.close();
  }
});

test("GET /events recovers when Last-Event-ID is ahead of a restarted service seq", async () => {
  const llm = await fakeLLM([[text("Opened Notepad.")]], 5);
  const { base, srv } = await service(llm.url);
  try {
    const { run_id } = await (await post(base, "/agent", { instruction: "open notepad" })).json();
    for (let i = 0; i < 40; i++) {
      const { runs } = await (await post(base, "/agent/runs", {})).json();
      if (runs.find((r) => r.run_id === run_id)?.result) break;
      await new Promise((ok) => setTimeout(ok, 25));
    }
    const events = await readEvents(`${base}/events`, { "last-event-id": "9999" }, (ev) => ev.some((e) => e.type === "status" && e.state === "done"));
    assert.ok(events.some((e) => e.run_id === run_id && e.type === "final" && e.ok === true));
  } finally {
    srv.closeAllConnections(); srv.close(); llm.close();
  }
});

test("reasoning stream emits status thinking once per turn", async () => {
  const thought = (reasoning_content) => ({ choices: [{ delta: { reasoning_content } }] });
  const llm = await fakeLLM([[thought("Let me "), thought("check Notepad."), text("Done.")]], 5);
  const { base, srv } = await service(llm.url);
  try {
    const { run_id } = await (await post(base, "/agent", { instruction: "open notepad" })).json();
    const events = await readEvents(`${base}/events`, {}, (ev) => ev.some((e) => e.type === "status" && e.state === "done"));
    const thinking = events.filter((e) => e.run_id === run_id && e.type === "status" && e.state === "thinking");
    assert.equal(thinking.length, 1);
  } finally {
    srv.closeAllConnections(); srv.close(); llm.close();
  }
});
