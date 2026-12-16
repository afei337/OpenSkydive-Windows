// One MCP stdio connection to the ChatGPT app's computer-use runtime (runtime.js). It declares
// form elicitation, which the runtime needs to ask for app approval, answers those requests
// through `onApproval`, and forwards the runtime's stderr warnings to the log.
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { validate, launch, buildStamp } from "./runtime.js";

// Runtime stderr lines worth keeping: warnings and errors, not its per-call INFO telemetry.
const NOISE = /\bINFO\b|\bDEBUG\b|\bTRACE\b/;
const ANSI = /\x1b\[[0-9;]*m/g;

export class Connection {
  constructor(app, { log = () => {}, onApproval = () => ({ action: "decline" }) } = {}) {
    this.layout = validate(app);
    this.stamp = buildStamp(this.layout);
    this.sessionId = `openskydive-${randomUUID()}`;
    this.log = log;
    this.onApproval = onApproval;
    this.client = null;
  }

  async open() {
    const client = new Client({ name: "openskydive", version: "0.1.0" }, { capabilities: { elicitation: {} } });
    client.setRequestHandler(ElicitRequestSchema, async (req) => this.onApproval(req.params));
    const transport = new StdioClientTransport(launch(this.layout, this.sessionId));
    let tail = "";
    transport.stderr?.on("data", (chunk) => {
      const lines = (tail + chunk.toString("utf8")).split("\n");
      tail = lines.pop();
      for (const l of lines) {
        const line = l.replace(ANSI, "").trim();
        if (line && !NOISE.test(line)) this.log(`runtime: ${line.slice(0, 400)}`);
      }
    });
    await client.connect(transport);
    client.onclose = () => { if (this.client === client) this.client = null; };
    this.client = client;
    this.pid = transport.pid;
    return this;
  }

  // True when the ChatGPT app on disk is no longer the build this connection started.
  updated() { return buildStamp(this.layout) !== this.stamp; }

  call(name, args, { turnId, timeoutMs = 30000 } = {}) {
    if (!this.client) throw new Error("the computer-use runtime is not connected");
    const meta = turnId ? { _meta: { "x-codex-turn-metadata": { session_id: this.sessionId, turn_id: turnId } } } : {};
    return this.client.callTool({ name, arguments: args, ...meta }, undefined, { timeout: timeoutMs });
  }

  // Tell the native service a turn ended: the runtime's hook (trusted/sky-service.mjs) sends the
  // native request, then the app's signed client gets the turn-complete notification that clears
  // ChatGPT's own "using your computer" state. The latter runs in the background.
  async endTurn(turnId, event = "Stop") {
    const r = await this.call("turn_ended", { hook_event_name: event, session_id: this.sessionId, turn_id: turnId }, { timeoutMs: 10000 });
    const payload = JSON.stringify({ type: "agent-turn-complete", "thread-id": this.sessionId, "turn-id": turnId });
    const started = Date.now();
    execFile(this.layout.turnEndedCli, ["turn-ended", payload], { timeout: 10000 }, (err) => {
      if (err) this.log(`executor: turn-ended notification failed after ${Date.now() - started} ms: ${err.message.slice(0, 200)}`);
    });
    return r;
  }

  async close() {
    const client = this.client;
    this.client = null;
    if (client) await client.close().catch(() => {});
  }
}
