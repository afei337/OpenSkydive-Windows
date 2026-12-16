// System state around one task: pointer position (CGEvent location), front app, the front app's
// key window (its frontmost layer-0 window, CGWindowList order), the number of event taps
// (CGGetEventTapList), hardware input counters (HID system state), WindowServer CPU time and the
// executor's processes. None of these needs focus or changes anything. `diff` turns two snapshots
// into the per-task side effects the report shows.
//
// The Mac is shared with a person and other agents, so a moved pointer or a new front app is
// attributed with the HID counters: when no hardware mouse event arrived during the task, the
// pointer was moved by software; when the front app became the task's own app, the task did it.
import { execFile } from "node:child_process";
import { jxa } from "./osa.js";

const STATE = `ObjC.import('AppKit'); ObjC.import('CoreGraphics');
function run() {
  const p = $.CGEventGetLocation($.CGEventCreate(null));
  const n = Ref(); $.CGGetEventTapList(0, null, n);
  const f = $.NSWorkspace.sharedWorkspace.frontmostApplication;
  const pid = f.processIdentifier;
  const all = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0)));
  const key = all.find((w) => w.kCGWindowOwnerPID === pid && w.kCGWindowLayer === 0);
  const H = $.kCGEventSourceStateHIDSystemState; const c = (t) => $.CGEventSourceCounterForEventType(H, t);
  return JSON.stringify({ pointer: [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10], taps: n[0],
    front: ObjC.unwrap(f.bundleIdentifier) || ObjC.unwrap(f.localizedName), frontPid: pid, keyWindow: key ? key.kCGWindowNumber : null,
    hidMouse: c($.kCGEventMouseMoved) + c($.kCGEventLeftMouseDragged) + c($.kCGEventLeftMouseDown) + c($.kCGEventScrollWheel),
    hidKeys: c($.kCGEventKeyDown) });
}`;

function sh(cmd, args) {
  return new Promise((ok) => execFile(cmd, args, { maxBuffer: 16 << 20 }, (e, out) => ok(e ? "" : out)));
}

// "[[dd-]hh:]mm:ss.cc" -> seconds.
function cpuSeconds(t) {
  const [days, rest] = t.includes("-") ? t.split("-") : ["0", t];
  return rest.split(":").map(Number).reduce((a, v) => a * 60 + v, 0) + Number(days) * 86400;
}

// Processes that belong to an executor: descendants of this harness, plus computer-use helpers
// that launchd started (ppid 1: the native helper app, a computer-use service). Other sessions'
// runtimes are children of their own processes and are not counted.
const EXECUTOR = /(Sky|ComputerUse|Computer Use|node_repl|cua-repl|cua_node|OpenSkydiveNative)/;

async function processes() {
  const out = await sh("ps", ["-axo", "pid=,ppid=,time=,comm="]);
  const rows = [];
  let ws = null;
  for (const line of out.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/.exec(line);
    if (!m) continue;
    rows.push({ pid: Number(m[1]), ppid: Number(m[2]), comm: m[4] });
    if (m[4].endsWith("/WindowServer")) ws = cpuSeconds(m[3]);
  }
  const mine = new Set([process.pid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const r of rows) if (!mine.has(r.pid) && mine.has(r.ppid)) { mine.add(r.pid); grew = true; }
  }
  const procs = new Map(rows.filter((r) => r.pid !== process.pid && (mine.has(r.pid) || (r.ppid === 1 && EXECUTOR.test(r.comm))) && !/^\(.*\)$/.test(r.comm) && !/\b(ps|osascript|pgrep|lsappinfo|sw_vers|sysctl|open)$/.test(r.comm))
    .map((r) => [r.pid, r.comm]));
  return { procs, wsCpu: ws };
}

export async function snapshot() {
  const [state, ps] = await Promise.all([jxa(STATE).then(JSON.parse), processes()]);
  return { at: Date.now(), ...state, ...ps };
}

// Side effects between two snapshots. `targetApp` is the app the task drives.
export function diff(a, b, { targetApp, ignorePids = [] } = {}) {
  const moved = Math.hypot(b.pointer[0] - a.pointer[0], b.pointer[1] - a.pointer[1]);
  const left = [...b.procs].filter(([pid]) => !a.procs.has(pid) && !ignorePids.includes(pid))
    .map(([pid, comm]) => `${comm.split("/").pop()}(${pid})`);
  const wall = (b.at - a.at) / 1000;
  const hidMouse = b.hidMouse - a.hidMouse;
  return {
    pointerMoved: moved > 0.5 ? Math.round(moved) : 0,
    hidMouse,
    hidKeys: b.hidKeys - a.hidKeys,
    // Moved with no hardware mouse event in between: software moved it.
    pointerMovedBySoftware: moved > 0.5 && hidMouse === 0,
    frontBefore: a.front,
    frontAfter: b.front,
    frontChanged: a.front !== b.front,
    frontToTarget: a.front !== b.front && !!targetApp && b.front === targetApp,
    keyWindowChanged: a.front === b.front && a.keyWindow !== b.keyWindow,
    tapsBefore: a.taps,
    tapsAfter: b.taps,
    leftover: left,
    wsCpuPct: a.wsCpu != null && b.wsCpu != null && wall > 0 ? Math.round(((b.wsCpu - a.wsCpu) / wall) * 1000) / 10 : null,
  };
}

// WindowServer CPU (% of one core) over ms with nothing driven: the baseline a task is read against.
export async function wsBaseline(ms = 1500) {
  const a = await processes();
  const t0 = Date.now();
  await new Promise((r) => setTimeout(r, ms));
  const b = await processes();
  return a.wsCpu != null && b.wsCpu != null ? Math.round(((b.wsCpu - a.wsCpu) / ((Date.now() - t0) / 1000)) * 1000) / 10 : null;
}

// Front app sampled every everyMs while a task runs, so a brief focus take (the native backend's
// Electron fallback activates the app for a few hundred ms) shows even when the front app is
// back by the time the after-snapshot is taken. stop() returns the distinct front apps in order.
export function frontWatch(everyMs = 100) {
  const seen = [];
  let on = true;
  const loop = (async () => {
    while (on) {
      const asn = (await sh("lsappinfo", ["front"])).trim();
      if (asn && seen.at(-1)?.asn !== asn) seen.push({ asn, at: Date.now() });
      await new Promise((r) => setTimeout(r, everyMs));
    }
  })();
  return async () => {
    on = false;
    await loop;
    for (const s of seen) {
      const info = await sh("lsappinfo", ["info", "-only", "bundleid", s.asn]);
      s.app = /bundleID="([^"]+)"/.exec(info)?.[1] ?? s.asn;
    }
    return seen.map((s, i) => ({ app: s.app, ms: (seen[i + 1]?.at ?? Date.now()) - s.at }));
  };
}

// Pids of an app, so its own processes are not counted as leftovers of the task that opened it.
export async function pidsOf(name) {
  const out = await sh("pgrep", ["-if", name]);
  return out.split("\n").filter(Boolean).map(Number);
}
