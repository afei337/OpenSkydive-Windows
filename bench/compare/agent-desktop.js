// agent-desktop (github.com/vercel-labs/agent-desktop) as a comparison backend: the same executor
// interface as src/executor/native.js, one headless CLI call per operation. Its accessibility
// snapshot is rewritten into the AX text format the tasks parse (index, role, Description, Value,
// ID), and an index maps back to the snapshot's @ref. Only headless commands are used, so the
// pointer and the front app must not move. Pixel targets (agent-desktop's headless
// `mouse-click --window-id --window-xy`) are not wired: none of the compared tasks uses one.
import { execFile } from "node:child_process";

const BIN = process.env.AGENT_DESKTOP_BIN || "agent-desktop";
const ROLE = {
  statictext: "text", textfield: "text field", textarea: "text entry area", scrollarea: "scroll area",
  window: "standard window", generic: "element", unknown: "element", treeitem: "row", menubutton: "menu button",
  combobox: "combo box", scrollbar: "scroll bar", splitter: "splitter",
};
// xdotool key names (the tasks' syntax) to agent-desktop combo names.
const KEY = { super: "cmd", ctrl: "ctrl", alt: "alt", shift: "shift", Return: "return", Escape: "escape", Tab: "tab", BackSpace: "backspace" };
const CHAR = { "+": "shift+equal", "=": "equal", "-": "minus", "*": "shift+8", "/": "slash", ".": "period", " ": "space", "\n": "return", "\t": "tab" };

function cli(args, timeout = 30000) {
  return new Promise((resolve, reject) => {
    execFile(BIN, args, { timeout, maxBuffer: 64 << 20 }, (err, stdout) => {
      let j = null;
      try { j = JSON.parse(stdout); } catch { /* not JSON */ }
      if (j?.ok) return resolve(j.data);
      reject(new Error(`agent-desktop ${args[0]}: ${j?.error?.code ?? ""} ${j?.error?.message ?? err?.message ?? stdout}`.slice(0, 300)));
    });
  });
}

// The app's main window: the one the other executors act on. System Events lists an app's windows
// front to back, so its window 1 is the main window even when the app is in the background.
async function mainWindowId(app) {
  const wins = await cli(["list-windows", "--app", app]);
  const focused = wins.find((w) => w.is_focused);
  if (focused) return focused.id;
  const title = await new Promise((ok) => execFile("osascript", ["-e",
    `tell application "System Events" to get name of window 1 of (first process whose name is "${app.replace(/"/g, "")}")`],
    { timeout: 10000 }, (e, out) => ok(e ? null : out.trim())));
  return (wins.find((w) => w.title === title) ?? wins[0])?.id;
}

// One call scoped to the app; when the app has several windows (AMBIGUOUS_TARGET), the same call
// on its main window, as agent-desktop's own error suggests (--window-id from list-windows).
async function onApp(args, app) {
  try { return await cli([...args, "--app", app]); } catch (e) {
    if (!/AMBIGUOUS_TARGET/.test(e.message)) throw e;
    const id = await mainWindowId(app);
    if (!id) throw e;
    return cli([...args, "--app", app, "--window-id", id]);
  }
}

export class AgentDesktopExecutor {
  constructor() { this.refs = new Map(); this.nodes = new Map(); this.parents = new Map(); }

  async ax(app) {
    const data = await onApp(["snapshot", "--compact", "--max-depth", "30"], app);
    const refs = [], nodes = [], parents = [], lines = [];
    const walk = (n, depth, parent) => {
      const i = refs.length;
      refs.push(n.ref_id ?? null);
      nodes.push(n);
      parents.push(parent);
      const parts = [];
      if (n.name) parts.push(`Description: ${n.name}`);
      if (n.value !== undefined && n.value !== null && n.value !== "") parts.push(`Value: ${n.value}`);
      if (n.description && n.description !== n.name) parts.push(`Help: ${n.description}`);
      if (n.native_id?.kind === "ax_identifier") parts.push(`ID: ${n.native_id.value}`);
      lines.push(`${"\t".repeat(depth)}${i} ${ROLE[n.role] ?? n.role ?? "element"} ${parts.join(", ")}`.trimEnd());
      for (const c of n.children ?? []) walk(c, depth + 1, i);
    };
    walk(data.tree, 0, -1);
    this.refs.set(app, refs);
    this.nodes.set(app, nodes);
    this.parents.set(app, parents);
    return lines.join("\n");
  }

  ref(app, index) {
    const r = this.refs.get(app)?.[index];
    if (!r) throw new Error(`no @ref for element ${index} of ${app}; call ax first`);
    return r;
  }

  async click(app, target) {
    if (Array.isArray(target)) throw new Error("pixel targets are not wired in this adapter");
    await cli(["click", this.ref(app, target)]);
  }

  // A list (outline) carries no Scroll action itself: scroll the nearest ancestor that has one,
  // as an agent-desktop user would.
  async scroll(app, target, direction, pages = 1) {
    const nodes = this.nodes.get(app) ?? [], parents = this.parents.get(app) ?? [];
    let i = target;
    while (i >= 0 && nodes[i] && !(nodes[i].available_actions ?? []).includes("Scroll")) i = parents[i];
    if (i < 0 || !nodes[i]) i = target;
    await cli(["scroll", this.ref(app, i), "--direction", direction, "--amount", String(pages)]);
  }

  async key(app, combo) {
    const k = combo.split("+").map((p) => KEY[p] ?? p.toLowerCase()).join("+");
    await onApp(["press", k], app);
  }

  // Text goes into the app's first text area or field through `type <ref>`; an app without one
  // (Calculator) gets one key press per character, the only headless route for it.
  async type(app, text) {
    await this.ax(app);
    const nodes = this.nodes.get(app);
    const i = nodes.findIndex((n) => n.role === "textarea") >= 0 ? nodes.findIndex((n) => n.role === "textarea")
      : nodes.findIndex((n) => n.role === "textfield");
    if (i >= 0) { await cli(["type", this.ref(app, i), text]); return; }
    for (const ch of text) await onApp(["press", CHAR[ch] ?? ch], app);
  }

  async frame(app) {
    const data = await onApp(["screenshot"], app);
    return { png: data.image ?? data.png ?? data.base64 ?? null };
  }

  async drag() { throw new Error("drag needs --headed (moves the pointer) in agent-desktop"); }
  async hash(app) { return (await this.ax(app)).length; }
  async reset() { this.refs.clear(); this.nodes.clear(); this.parents.clear(); }
  async close() { await this.reset(); }
}
