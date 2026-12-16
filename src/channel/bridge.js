// The command-bar channel for Claude Code: a stdio MCP server that Claude Code starts as a
// development channel (`openskydive claude` launches such a session). It is a thin bridge to the
// app service, never a second executor:
//   service -> Claude   GET /channel/attach (SSE): each task or correction from the command bar
//                       becomes a `notifications/claude/channel` message with a run_id attribute
//   Claude -> service   observe, act, open_app and reply calls go to POST /channel/call
// Claude Code delivers channel messages only to sessions started with
// --dangerously-load-development-channels server:<name> (or --channels for an approved plugin).
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ListToolsRequestSchema, CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { randomUUID } from "node:crypto";
import { VERSION } from "../tools.js";

export const INSTRUCTIONS = `You decide and act for the OpenSkydive command bar on this Mac.
Each <channel source="openskydive" run_id="..."> message is what the user said or typed in the command bar; a line starting with [Pointer: ...] says what was under their pointer.
Do the task with this server's tools: observe (accessibility tree, optional screenshot), act (a whole UI plan per call; locate_click and waits run on a fast local vision model) and open_app. Everything runs in the background: never bring an app to the front unless the user asks.
When the user asks for settings without naming another app, they mean OpenSkydive's own Settings window: call open_settings (never System Settings, the menu bar icon or a screenshot hunt).
Drawing: when the user asks for a picture, open a canvas (in Notes: a new note, then the drawing or Markup button, then the pen), observe with a screenshot of the empty canvas, then design the whole figure as polylines in that screenshot's pixels, inside the canvas, and draw it in one act call with a {draw: [[[x, y], ...], ...]} step and screenshot: true. Curves need many points (one every 5-15 px); 20-80 strokes make a clear line drawing. draw uses the real mouse: the app is in front while it draws, then the pointer and the previous app come back. Background drag and strokes steps do not draw on these canvases. Never suggest switching the executor or backend (for example back to chatgpt): if a step fails, report its error.
Prefer one act call per intent. A tool result may end with new words from the user: follow them, they may change or stop the task.
A task may start with a <thread-memory> block: what this command-bar conversation did before, for when you do not remember it. "Continuing command-bar conversation" means a follow-up ("that result" refers to it); "New command-bar conversation" means earlier tasks do not count.
Finish every task with reply(run_id, text, standby: true): one or two short sentences in the user's language. Standby keeps that call waiting for the user's next command-bar words and returns them as its result: handle them at once, like a channel message, and end that task the same way. When standby ends without words, end your turn.
Follow-ups ("再往后 5 秒", "a bit more"): reuse what you already measured in this conversation (coordinates, pixels per unit, which element to drag) and do it in one act call with an until check, without a new observe or screenshot unless the layout changed or the act failed.
Moving something by an amount (a clip on a timeline by seconds, a slider by steps): use one {shift: {target, by, px_per_unit, readout?, toggle?}} step instead of a drag. target is the element's exact AX text (剪映: "MTLSAudioP:背景音乐"); px_per_unit comes from the ruler in your screenshot; readout is AX text holding a timecode that changes with the move (剪映: "totalProgress"); toggle is a switch clicked before and after the move, such as the timeline's snapping (剪映: "adsorb"; cmd or alt held during a drag do not stop 剪映's snapping). The step drags, reads where the element went and corrects, then the service repeats the same edit by itself when the user only names a new amount ("再往后5秒"): such runs reach you as notes with your next task. On busy windows pass state: "none" or "a|b" (only matching AX lines) and max_width: 1280 with a screenshot: the full tree and a 5120 px screenshot cost seconds.
Do not use files, shell or other tools for command-bar tasks unless the task itself needs them.`;

export async function runBridge({ base = "http://127.0.0.1:18790", token = process.env.OPENSKYDIVE_TOKEN, log = () => {} } = {}) {
  const headers = { ...(token && { authorization: `Bearer ${token}` }) };
  const server = new Server({ name: "openskydive", version: VERSION }, {
    capabilities: { tools: {}, experimental: { "claude/channel": {} } },
    instructions: INSTRUCTIONS,
  });
  const ctl = new AbortController();
  const bridgeId = randomUUID(); // one per bridge process: a reattach keeps it, a new session does not

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const r = await fetch(`${base}/channel/tools`, { headers, signal: ctl.signal });
    return { tools: (await r.json()).tools };
  });
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    try {
      const r = await fetch(`${base}/channel/call`, {
        method: "POST", headers: { ...headers, "content-type": "application/json" }, signal: ctl.signal,
        body: JSON.stringify({ name: req.params.name, arguments: req.params.arguments ?? {} }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      return { content: [{ type: "text", text: `openskydive service unreachable at ${base}: ${e.message}` }], isError: true };
    }
  });

  const push = (m) => server.notification({ method: "notifications/claude/channel", params: {
    content: m.type === "steer" ? `Correction for the task in progress:\n${m.text}` : m.text,
    meta: { run_id: String(m.run_id), kind: m.type, ...(m.thread_id && { thread_id: String(m.thread_id) }) },
  } });

  // Follow the service's channel stream for as long as the session lives; reattach after errors.
  const follow = async () => {
    while (!ctl.signal.aborted) {
      try {
        const v = server.getClientVersion();
        const client = encodeURIComponent(v ? `${v.name}/${v.version}` : "MCP agent");
        const model = process.env.OPENSKYDIVE_CLAUDE_MODEL?.trim();
        const mq = model ? `&model=${encodeURIComponent(model)}` : "";
        const r = await fetch(`${base}/channel/attach?client=${client}&bridge=${bridgeId}${mq}`, { headers: { ...headers, accept: "text/event-stream" }, signal: ctl.signal });
        if (r.ok) {
          log("attached");
          let buf = "";
          for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
            buf += chunk;
            let i;
            while ((i = buf.indexOf("\n\n")) >= 0) {
              const ev = buf.slice(0, i);
              buf = buf.slice(i + 2);
              const data = ev.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
              if (data) await push(JSON.parse(data)).catch((e) => log(`push failed: ${e.message}`));
            }
          }
        }
      } catch (e) { if (!ctl.signal.aborted) log(`channel: ${e.message}`); }
      await new Promise((ok) => setTimeout(ok, 500));
    }
  };

  server.oninitialized = () => { follow(); };
  const stop = () => { ctl.abort(); process.exit(0); };
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, stop);
  process.stdin.on("close", stop);
  await server.connect(new StdioServerTransport());
}
