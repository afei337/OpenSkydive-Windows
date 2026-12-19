// MCP surface shared by the stdio entry and the HTTP app: `observe` and `act`.
// One Runtime serves every connected agent. Requests on different apps run at the same time when
// the executor allows it (lanes.js), and so do pointer-only plans on one app (two agents dragging
// in one window), so several agents and their cursors work side by side. A request that types,
// presses keys or names AX element indices has its app to itself. A foreground request (draw with
// the real mouse, an app brought to the front) runs alone, and also holds the host-wide desk
// (desk.js) against other processes. Each request ends by dropping that app's bindings, so no
// capture stream outlives a request.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { ListToolsRequestSchema, CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "./config.js";
import { createExecutor } from "./executor/native/backend.js";
import { Vision } from "./vision/index.js";
import { Engine } from "./engine.js";
import { describeScreen } from "./agent/screen.js";
import { imageSize } from "./vision/grounding.js";
import { agentName, resolveStep } from "./step.js";
import { observeApp } from "./screentext.js";
import { Lanes } from "./lanes.js";
import { holdDesk } from "./desk.js";
import { listPatterns } from "./sheet.js";
import { SHEET_STEPS } from "./sheetwrite.js";
import { needsFront } from "./keyguard.js";

// The package's own version, so a release's version commit (package.json only) reaches /health and MCP.
export const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
// Named pictures for act {fill} (skills/<name>/pattern.json), listed in its description.
const PATTERNS = listPatterns().map((p) => p.name).join(", ") || "none";

const COND = {
  type: "object",
  description: "One of {ax_contains: text} | {ax_absent: text} | {screen_changed: true} | {vision: yes/no question}",
  properties: { ax_contains: { type: "string" }, ax_absent: { type: "string" }, screen_changed: { type: "boolean" }, vision: { type: "string" } },
};
const APP = { type: "string", description: "Bundle id, app name or .app path" };
const MAX_WIDTH = { type: "number", description: "Cap the screenshot's width in pixels (e.g. 1280): a smaller image returns faster; click coordinates are then in that image's pixels" };
const STATE = { type: "string", description: "AX tree returned after the plan: \"full\" (default), \"none\", or \"a|b\" for only the lines containing a or b" };

export const TOOLS = [
  {
    name: "observe",
    description: "Return an app's full accessibility tree (element indices usable by act), optionally with a screenshot. " +
      "When the tree has no content (WeChat, canvases, games) it adds the window's text, recognized on the Mac, " +
      "with each line's pixel for act {click: [x, y]}; ocr forces it on or off. A hidden app or closed main window is " +
      "reopened in the background. Background only: focus and pointer never move.",
    inputSchema: { type: "object", required: ["app"], properties: { app: APP, screenshot: { type: "boolean" }, ocr: { type: "boolean" }, max_width: MAX_WIDTH } },
  },
  {
    name: "act",
    description: "Run a whole UI plan in one call, in the background (except draw and WeChat input). steps run in order; each is one of " +
      "{click: index | [x, y], hold_ms?, modifiers?} (index: the number that starts the element's line in observe's tree, e.g. 34 for \"34 button One, ID: num1Button\"; its exact ID or name is looked up too. hold_ms: how long the button stays down, default 22; modifiers: ['cmd'|'shift'|'alt'|'ctrl'] held during the press. Coordinate clicks and drags in Device Hub (a streamed physical iPhone) carry cmd unless modifiers is given; [] sends a plain click), {type: text}, {key: xdotool key}, {scroll: {target, direction, pages}}, " +
      "{drag: {from: [x, y], to: [x, y]}, modifiers?}, {strokes: [[[x, y], ...], ...]} (polylines; background drags do not draw on PencilKit canvases such as Notes Markup), " +
      "{draw: [[[x, y], ...], ...]} (polylines drawn with the real mouse, which does draw on PencilKit canvases: the app comes to the front while drawing, then the pointer and the previous front app come back; only when the user asked to draw), " +
      "{locate_click: description} (the configured vision model finds and clicks it; verify with a wait), " +
      "{shift: {target, by, px_per_unit | pt_per_unit, readout?, toggle?, axis?, tolerance?}} (move the element whose AX text is target by `by` units, e.g. a timeline clip by seconds, " +
      "in a closed loop: drag, read where it went, correct; readout is the AX text of a timecode that changes with the move and is then the truth; toggle is the AX text of a switch clicked before and after, e.g. snapping; " +
      "px_per_unit is in the last screenshot's pixels; the measured scale is kept for the next shift of that element), " +
      "{fill: {pattern: name} | {grid: [strings], palette: {char: \"#RRGGBB\"}}, cell?, row_ms?} (Microsoft Excel only: paints a pixel picture into square cells row by row, centred in the window, in about 3 s, through Excel's scripting interface with no focus or pointer; a sheet that already holds anything is kept and the picture goes on a new sheet; one grid character per cell, \".\" empty; " +
      `named pictures: ${PATTERNS}. A Christmas tree in Excel is {fill: {pattern: \"christmas-tree\"}}, as the whole plan), ` +
      "{write: {at: \"B2\", rows: [[...], ...], header?, format?, cell_ms?}} (Microsoft Excel only: real values into the active sheet cell by cell; a string starting with = is a formula; header: true styles the first row; format: a number format such as \"#,##0\" for the rows below it), " +
      "{chart: {data: \"A1:B8\", type: column|bar|line|pie|doughnut|area, at: \"E2\", to: \"K16\", title?}} (Excel: a native chart drawn out from cell at to cell to; it follows its data while other cursors still write it), " +
      "{note: {text, at, to, fill?, size?}} (Excel: a text box drawn out over at..to, then its text written in), " +
      "{icon: {at: \"A2\", files: [\"/abs/logo.png\", ...], size?, down?}} (Excel: one picture per cell from at, down the column (down: false: along the row), each a rounded tile centred in its cell; size in points grows the cells to fit). write, chart, note and icon use Excel's scripting interface, never focus, keys or the real pointer, " +
      "and move the plan's cursor onto each cell or box as it lands; plans of only these steps share Excel in act_together, so several cursors build one sheet at once (give each its own cells), " +
      "{jianying: {add: [file names]} | {snapping: read|on|off|restore} | {calibrate: true} | {align: [{clip, at}]} | {verify: [{clip, at}]} | {plan: {draft: name} | {file: path} | {clips: [{name, at}]}}, fps?} " +
      "(剪映 / Jianying Pro for Mac, an open draft: by AX name, no coordinates; add clicks each media card and its + so the file lands at the playhead on its own track; calibrate measures the timeline's pt/s from ruler clicks and the playhead readout; align moves clips to their times (seconds or HH:MM:SS:FF) with shift; verify reads each start to the frame; " +
      "plan returns the whole rebuild as calls to send in order (add with up to 4 cursors in act_together, snapping off and calibrate, align with the cursors, snapping restore, verify); plans of only these steps share 剪映 in act_together), " +
      "{quit: true} (macOS: quits the app as its Quit menu command does, so a browser closes with all its tabs; a background app ignores cmd+w, and a cmd+q key step runs as quit; the app is then not started again by a read for a while), " +
      "or {wait: condition, timeout_ms?}. `until` is a final condition; waits poll locally. " +
      "static_layout: true grounds consecutive locate_click steps in parallel on one frame. " +
      "WeChat logs the account out after background input, so a WeChat plan runs in the foreground: WeChat comes to the front, then the previous front app, the pointer and the clipboard come back. " +
      "It takes only {click: [x, y]}, {locate_click}, {type} (pasted, so Chinese works), {key} and {wait}; any other step refuses the whole plan. Send only what the user asked to send, to the chat they named: give window (that chat's own window title, from observe) so the keys go there, or check the chat title on a screenshot first. " +
      "Returns per-step timings, the AX tree after the plan (see state), and a screenshot when asked or on failure.",
    inputSchema: {
      type: "object", required: ["app", "steps"],
      properties: {
        app: APP, steps: { type: "array", items: { type: "object" } }, until: COND,
        window: { type: "string", description: "WeChat only: the exact title of the window to send to (observe lists them). A chat opened as its own window is titled with the chat's name, so this aims text and keys at that chat even when WeChat blocks screenshots; such a plan takes only type, key and wait" },
        timeout_ms: { type: "number" }, screenshot: { type: "boolean" }, static_layout: { type: "boolean" }, state: STATE, max_width: MAX_WIDTH,
      },
    },
  },
];

export class Runtime {
  // deps (tests): {executor, vision, log} replace the configured ones. deps.desk: "front" (the app
  // service: foreground requests hold the host-wide desk), "all" (a stand-alone stdio Runtime: every
  // request runs alone and holds the desk) or unset (tests); deps.deskDir moves the desk.
  constructor(cfg = loadConfig(), deps = {}) {
    this.cfg = cfg;
    if (!deps.log) mkdirSync(cfg.logDir, { recursive: true });
    this.log = deps.log ?? ((m) => appendFileSync(join(cfg.logDir, "openskydive.log"), `${new Date().toISOString()} ${process.pid} ${m}\n`));
    this.executor = deps.executor ?? createExecutor(cfg.executor, this.log);
    this.engine = new Engine(this.executor, deps.vision ?? new Vision(cfg.provider), { pollMs: cfg.pollMs });
    // The windows on screen, named to the built-in planner when a run starts (agent/screen.js); tests with a fake executor get none.
    this.screen = deps.executor ? deps.screen ?? null : describeScreen;
    this.judge = !deps.executor; // the planner's answers get a verdict (agent/verify.js); scripted test brains have none to give
    this.lanes = new Lanes();
    this.desk = deps.desk ?? null;
    this.deskDir = deps.deskDir;
    this.keying = Promise.resolve(); // lane keys resolve in arrival order, so lanes keep that order
    this.owners = new Map(); // app key -> {owner, label} of the request that last read or changed it
    this.latest = new Map(); // app -> newest AX text, for naming element targets in MCP step events
    this.onStep = null; // optional sink wired by RunManager to publish direct MCP steps to /events
  }

  // Run one request in its app's lane and drop that app's bindings afterwards. Without an app,
  // with exclusive (a foreground action), or on an executor whose calls cannot overlap
  // (executor.concurrent unset), it runs alone. The built-in agent passes reset: false for the tool
  // calls inside one model turn and ends the turn with endTurn(apps). label names the request in
  // /health; signal (its client's) drops it while it still waits; owner (the agent session) with
  // indexed (the plan clicks AX element indices) refuses indices another agent's read renumbered.
  async run(fn, { reset = true, app = null, exclusive = false, shared = false, label = null, signal = null, owner = null, indexed = false } = {}) {
    const appKey = app && (this.executor.concurrent || owner) ? await this.appKey(app) : null;
    const key = exclusive || this.desk === "all" || !this.executor.concurrent ? null : appKey;
    // The desk comes before the lanes: while another process holds the front, this process's
    // background requests keep running; the lanes then wait only for this process's own work.
    const desk = this.desk === "all" || (this.desk === "front" && exclusive) ? await holdDesk(label ?? "openskydive request", { dir: this.deskDir, signal }) : null;
    if (desk?.behind) this.log(`desk: ${label} waited ${desk.waitedMs} ms behind ${desk.behind}`);
    try {
      return await this.lanes.run(key, async ({ waitedMs }) => {
        if (waitedMs > 1000) this.log(`queue: ${label ?? app ?? "request"} waited ${waitedMs} ms for its lane`);
        const prev = indexed && owner && appKey ? this.owners.get(appKey) : null;
        if (prev && prev.owner !== owner) throw renumbered(app, prev);
        try { return await fn(); } finally {
          if (owner && appKey) this.owners.set(appKey, { owner, label });
          if (reset) await this.executor.reset(...(key === null ? [] : [app]));
        }
      }, { shared, label, signal });
    } finally { desk?.release(); }
  }

  // The key of an app: its process when the executor knows it, so a name, a bundle id and a path of
  // one app share a lane. Keys resolve in arrival order, so lanes keep that order.
  appKey(app) {
    const k = this.keying.then(() => (this.executor.laneKey ? this.executor.laneKey(app) : String(app).toLowerCase()));
    this.keying = k.catch(() => {});
    return k.catch(() => String(app).toLowerCase());
  }

  // End of a built-in agent turn: one reset per app it touched, each in that app's lane.
  async endTurn(apps) {
    if (!this.executor.concurrent) return this.run(async () => {});
    const list = [...new Set(apps.filter(Boolean))];
    await Promise.all(list.map((app) => this.run(async () => {}, { app })));
  }

  // A screenshot keeps the max_width last asked for its app until another one is given, so a later
  // screenshot (an act's, or one taken when a step fails) never changes the coordinate space a model
  // is designing in: a drawing planned on a 1000 px screenshot was once mapped onto a 2034 px frame.
  keepWidth(name, args) {
    if ((name !== "observe" && name !== "act") || !args?.app) return args;
    this.widths ??= new Map();
    if (args.max_width) { this.widths.set(args.app, args.max_width); return args; }
    const w = this.widths.get(args.app);
    return w ? { ...args, max_width: w } : args;
  }

  // hooks ({signal, onStep}) reach the plan engine: delegated runs (agent/delegate.js) use them
  // to interrupt an act and to show its steps on the HUD.
  // hooks.owner (default the client's name) is the agent session that owns element indices it read;
  // hooks.queued (the MCP request's signal) drops the call while it waits for its lane.
  async call(name, args = {}, client = "unknown", { owner, queued = null, ...hooks } = {}) {
    const t0 = Date.now();
    args = this.keepWidth(name, args);
    const lane = laneOf(name, args);
    const label = `${client} ${name}${lane.app ? ` ${lane.app}` : ""}${lane.exclusive ? " (foreground)" : ""}`;
    const who = owner ?? `client:${client}`;
    // The usage log (docs/usage-log.md) gets kinds and codes only; record.js drops every text.
    const used = (o) => this.usage?.action({ tool: name, app: args?.app, steps: args?.steps, ...o, at: t0, ms: Date.now() - t0, client });
    try {
      const result = await this.run(async () => {
        if (name === "observe") {
          const { ax, text, png } = await observeApp(this.engine.x, args);
          if (args.app && ax) this.latest.set(args.app, ax);
          used({ ok: true });
          const content = [{ type: "text", text }];
          if (png) content.push(sizeNote(png), image(png));
          return { content };
        }
        if (name === "act") {
          const effective = hooks.onStep || !this.onStep ? hooks : {
            ...hooks,
            onStep: async (s) => {
              const ev = await resolveStep(this.engine.x, this.latest.get(s.app), s);
              this.onStep({ ...ev, source: "mcp", agent: agentName(client), agent_id: `mcp:${client}`, t: Date.now() });
            },
          };
          const { image: img, ...rest } = await this.engine.plan(args, effective);
          used({ ok: rest.ok, failed: rest.failed });
          if (args.app && rest.state && (!args.state || args.state === "full")) this.latest.set(args.app, rest.state);
          const shift = rest.ok && args.steps?.findLast?.((s) => s && "shift" in s);
          if (shift) this.lastShift = { app: args.app, step: shift, at: Date.now(), client };
          const content = [{ type: "text", text: JSON.stringify(rest, null, 1) }];
          if (img) content.push(sizeNote(img), image(img));
          return { content, isError: !rest.ok };
        }
        throw new Error(`unknown tool ${name}`);
      }, { ...lane, label, signal: queued, owner: who });
      this.log(`${client} ${name} ${args.app} ok=${!result.isError} ${Date.now() - t0}ms owner=${who.slice(0, 20)}`);
      return result;
    } catch (e) {
      this.log(`${client} ${name} error ${e.message}`);
      used({ ok: false, error: e.message });
      return { content: [{ type: "text", text: `openskydive ${name} failed: ${e.message}` }], isError: true };
    }
  }

  // A fresh MCP Server bound to this runtime (one per stdio process or HTTP request).
  // `clientHint` carries the HTTP client name recovered from mcp-session-id, header or User-Agent;
  // `owner` the MCP session, so two tabs of one client keep their own element indices apart.
  server(clientHint, owner) {
    const s = new Server({ name: "openskydive", version: VERSION }, { capabilities: { tools: {} } });
    s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
    s.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
      const client = s.getClientVersion()?.name ?? clientHint ?? "unknown";
      return this.call(req.params.name, req.params.arguments, client, { owner: owner ?? undefined, queued: extra?.signal ?? null });
    });
    return s;
  }
}

// The lane of one observe or act: its app; alone on the whole desktop when a step draws with the
// real mouse or the plan drives WeChat in the foreground (keyguard.js); shared with other plans on the app when every step is pointer-only (coordinates,
// drags, vision clicks, shifts by AX text, waits). Typing and keys go to the app's focused
// element, and element indices change with any AX dump of the app, so those plans run alone on it
// (indexed: the indices must come from this agent's own last read of the app). A single-screen app
// (Device Hub streams one physical iPhone) is never shared: every tap changes the one screen the
// other agent's plan was made for, so its plans run whole, one after another.
export function laneOf(name, args = {}) {
  const steps = name === "act" && Array.isArray(args.steps) ? args.steps.filter((s) => s && typeof s === "object") : [];
  const exclusive = steps.some((s) => "draw" in s) || needsFront(args.app, steps);
  const shared = name === "act" && !exclusive && steps.length > 0 && steps.every(pointerOnly) && !singleScreen(args.app);
  const indexed = steps.some((s) => ("click" in s && !Array.isArray(s.click)) || ("scroll" in s && !Array.isArray(s.scroll?.target)));
  return { app: typeof args.app === "string" && args.app ? args.app : null, exclusive, shared, indexed };
}

const SINGLE_SCREEN = ["com.apple.dt.devices", "device hub", "devicehub"];
export function singleScreen(app) {
  const s = String(app ?? "").trim().toLowerCase();
  const base = (s.split("/").filter(Boolean).pop() ?? "").replace(/\.app$/, "");
  return SINGLE_SCREEN.includes(s) || SINGLE_SCREEN.includes(base);
}

function pointerOnly(s) {
  if ("click" in s) return Array.isArray(s.click);
  if ("scroll" in s) return Array.isArray(s.scroll?.target);
  // Excel content steps: each Excel call is atomic and needs no focus, so agents writing one sheet interleave.
  return ["drag", "strokes", "locate_click", "shift", "wait", "jianying", ...SHEET_STEPS].some((k) => k in s);
}

// The pixel size of a screenshot, stated beside it: click, drag and draw coordinates are read in
// the space of the app's last screenshot, and a model cannot always tell an image's size.
function sizeNote(buf) {
  const s = imageSize(buf);
  return { type: "text", text: s ? `Screenshot: ${s.width}x${s.height} px. Coordinates (click, drag, draw) are pixels of this image.` : "Screenshot attached." };
}

// Another agent read or changed the app since this one did: its element indices may point elsewhere now.
function renumbered(app, prev) {
  return new Error(`${app}'s element indices may have changed: another agent (${prev.label}) read or changed it after you last did, so nothing ran. Observe ${app} again and use the new indices, or click by [x, y] or locate_click.`);
}

function image(buf) {
  return { type: "image", data: buf.toString("base64"), mimeType: imageSize(buf)?.mime ?? "image/jpeg" };
}
