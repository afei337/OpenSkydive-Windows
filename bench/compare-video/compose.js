#!/usr/bin/env node
// Side-by-side comparison videos from the recorded takes.
//
//   node bench/compare-video/compose.js <scenario> [--out <dir>]        -> <out>/composed/<scenario>.mp4
//   node bench/compare-video/compose.js --reel [--order a,b,c] [--out <dir>] -> <out>/composed/reel.mp4
//
// A scenario clip is 3840x2160: the instruction on top, then OpenSkydive | Skydive | Freefall,
// each pane labelled with the tool and its model. The panes are synced at t0 (the moment each
// tool was given the instruction, from results.json) with PRE seconds before it; the band under
// each pane counts from t0 and stops at that tool's own result, which then shows as a PASS or FAIL
// badge with the pane outlined in the same colour. A pane whose tool ended early holds its last
// frame. The reel joins the scenario clips (scenarios/index.js order, else --order, else results
// order) and ends on a scoreboard card. Decoding, scaling and encoding run on VideoToolbox.
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ORDER, TOOLS } from "./drivers/index.js";
import { drawCards, rect, text } from "./lib/cards.js";
import { latest, outDir, readRows } from "./lib/results.js";
import { scenarioOrder } from "./lib/scenarios.js";
import { run } from "./lib/sh.js";

const W = 3840, H = 2160, PANE_W = 1074, PANE_H = 1800, PANE_Y = 250, BAND_Y = 2060, BAND_H = 100;
const GAP = Math.floor((W - 3 * PANE_W) / 4);
const paneX = (i) => GAP + i * (PANE_W + GAP);
const PRE = 1.0, TAIL = 3.0, FPS = 30;
const BG = "#0d0f14", GREY = "#9aa3b2", GREEN = "#2ecc71", RED = "#e5484d";
const ENC = ["-c:v", "hevc_videotoolbox", "-b:v", "24M", "-tag:v", "hvc1", "-pix_fmt", "nv12", "-r", String(FPS)];

// Areas blurred in every pane of a scenario, in points of the recorded region (lib/clean.js RECT;
// the scenario's window is parked at the same place in every take). shortcuts-build: the user's
// own shortcut names in the library grid and the folder list; game-2048: Chrome's bookmarks bar
// (lead, 2026-12-17). Anything another
// window shows over these areas is blurred as well.
const BLUR = {
  "shortcuts-build": [{ x: 262, y: 255, w: 520, h: 1070 }, { x: 25, y: 470, w: 215, h: 170 }],
  // Chrome's bookmarks bar (a bookmark title of the user's), measured at y 132-173 in the takes.
  "game-2048": [{ x: 0, y: 128, w: 800, h: 50 }],
};
const REGION_W = 800;

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;
const NAMES = { "html-page": "HTML page", "pdf-to-sheet": "PDF to sheet", "quicktime-scrub": "QuickTime scrub", "game-2048": "Game 2048" };
const title = (id) => NAMES[id] ?? id.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());

// The result a pane ends on: {label, color, end (s after t0)}.
function outcome(r) {
  if (!r) return { label: "NOT RECORDED", color: GREY, end: 0 };
  if (r.error || r.ms === undefined) return { label: "NO RESULT", color: GREY, end: 0 };
  // A slow readback (readback_ms over 1 s) makes the time coarse: shown in whole seconds with ± its duration.
  // Only a pass time has a resolution; a fail is the cap or the tool's own end.
  const res = r.pass ? r.readback_ms ?? 0 : 0;
  const time = res > 1000 ? `${Math.round(r.ms / 1000)} s ±${Math.ceil(res / 1000)}` : secs(r.ms);
  return { label: `${r.pass ? "PASS" : "FAIL"}  ${time}`, color: r.pass ? GREEN : RED, end: r.ms / 1000 };
}

export async function composeScenario(out, id, rows) {
  const takes = latest(rows)[id] ?? {};
  const tools = ORDER.map((t) => ({ id: t, row: takes[t] && existsSync(takes[t].file) ? takes[t] : null }));
  if (!tools.some((t) => t.row)) throw new Error(`no takes for ${id}`);
  for (const t of tools) t.out = outcome(t.row);
  const span = Math.max(...tools.map((t) => t.out.end)) + TAIL;
  const total = PRE + span;
  const tmp = join(tmpdir(), `osd-compose-${id}-${process.pid}`);
  mkdirSync(tmp, { recursive: true });
  const instruction = tools.find((t) => t.row)?.row.instruction ?? "";

  // Header and labels, drawn once; the panes go over the dark boxes.
  // The instruction fits the header (bold SF is about 0.53 em per character); a long one takes two
  // lines, split at the space nearest its middle.
  const quoted = `“${instruction}”`;
  const fit = (s, max) => Math.min(max, Math.floor((W - 1500) / (s.length * 0.53)));
  let lines = [quoted];
  if (fit(quoted, 58) < 44) {
    const mid = quoted.length / 2;
    let cut = quoted.indexOf(" ", Math.floor(mid));
    const back = quoted.lastIndexOf(" ", Math.floor(mid));
    if (cut < 0 || (back > 0 && mid - back < cut - mid)) cut = back;
    lines = [quoted.slice(0, cut), quoted.slice(cut + 1)];
  }
  const head = Math.min(...lines.map((l) => fit(l, lines.length > 1 ? 44 : 58)));
  const items = [...lines.map((l, k) => text(l, W / 2, lines.length > 1 ? 12 + k * (head + 10) : 36 + (58 - head) / 2, head, "#ffffff", "bold", "center")),
    text(title(id), 64, 48, 36, GREY, "regular"),
    text(tools.some((t) => t.row?.input_route === "voice") ? "same instruction: typed, spoken to Skydive · macOS" : "same typed instruction · macOS", W - 64, 48, 32, GREY, "regular", "right")];
  tools.forEach((t, i) => {
    const r = t.row;
    items.push(text(TOOLS[t.id].name, paneX(i) + PANE_W / 2, 132, 52, "#ffffff", "bold", "center"));
    const how = r?.input_route === "voice" ? ` · spoken prompt${r.speech_ms ? ` ${secs(r.speech_ms)}` : ""}` : "";
    items.push(text(r ? `${r.model ?? "model not shown"}${r.version ? ` · v${r.version.split(" ")[0]}` : ""}${how}` : "", paneX(i) + PANE_W / 2, 196, 30, GREY, "regular", "center"));
    items.push(rect(paneX(i), PANE_Y, PANE_W, PANE_H, "#1a1d24"));
    if (!r) items.push(text("not recorded", paneX(i) + PANE_W / 2, PANE_Y + PANE_H / 2, 40, GREY, "regular", "center"));
  });
  const frames = [{ file: join(tmp, "bg.png"), w: W, h: H, bg: BG, items }];

  // Timer band at 10 fps until every pane has its result.
  const n = Math.ceil((PRE + Math.max(...tools.map((t) => t.out.end)) + 0.3) * 10);
  for (let k = 0; k <= n; k++) {
    const at = k / 10 - PRE;
    const band = [];
    tools.forEach((t, i) => {
      const cx = paneX(i) + PANE_W / 2;
      if (!t.row) return;
      if (at >= t.out.end) {
        band.push(rect(cx - 260, 10, 520, 80, t.out.color, 40), text(t.out.label, cx, 20, 50, "#0d0f14", "mono", "center"));
      } else band.push(text(secs(Math.max(0, at) * 1000), cx, 14, 60, at < 0 ? GREY : "#ffffff", "mono", "center"));
    });
    frames.push({ file: join(tmp, `band-${String(k).padStart(5, "0")}.png`), w: W, h: BAND_H, bg: BG, items: band });
  }
  await drawCards(frames);

  const inputs = ["-loop", "1", "-framerate", String(FPS), "-t", total.toFixed(3), "-i", join(tmp, "bg.png"),
    "-framerate", "10", "-i", join(tmp, "band-%05d.png")];
  const chains = [];
  let last = "[0:v]", idx = 2;
  tools.forEach((t, i) => {
    if (!t.row) return;
    const start = Math.max(0, t.row.t0_offset_s - PRE);
    // trim_at_s (set by hand in results.json): from that recording time on, the pane holds its frame.
    const len = Math.min(PRE + t.out.end + TAIL, t.row.trim_at_s ? t.row.trim_at_s - start : Infinity);
    inputs.push("-hwaccel", "videotoolbox", "-hwaccel_output_format", "videotoolbox_vld", "-ss", start.toFixed(3), "-t", len.toFixed(3), "-i", t.row.file);
    const edge = (PRE + t.out.end).toFixed(3);
    const k = PANE_W / REGION_W;
    const blurs = (BLUR[id] ?? []).map((r, j) => {
      const [x, y, w, h] = [r.x, r.y, r.w, r.h].map((v) => Math.round(v * k / 2) * 2);
      return `split[bk${i}${j}][bs${i}${j}];[bs${i}${j}]crop=${w}:${h}:${x}:${y},boxblur=12:2[bb${i}${j}];[bk${i}${j}][bb${i}${j}]overlay=${x}:${y}:format=yuv420,`;
    }).join("");
    // blur_ranges (set by hand in results.json, recording seconds): the whole pane is blurred then,
    // e.g. a tool opened a file browser with personal file names.
    const hide = (t.row.blur_ranges ?? []).map((r) => `boxblur=40:4:enable='between(t,${(r.from_s - start).toFixed(2)},${(r.to_s - start).toFixed(2)})',`).join("");
    chains.push(`[${idx}:v]scale_vt=w=${PANE_W}:h=${PANE_H},hwdownload,format=nv12,setpts=PTS-STARTPTS,${blurs || hide ? `format=yuv420p,${blurs}${hide}` : ""}`
      + `tpad=stop_mode=clone:stop_duration=${total.toFixed(3)},`
      + `drawbox=x=0:y=0:w=iw:h=ih:color=0x${t.out.color.slice(1)}:t=12:enable='gte(t,${edge})'[p${i}]`);
    chains.push(`${last}[p${i}]overlay=${paneX(i)}:${PANE_Y}:shortest=0[v${i}]`);
    last = `[v${i}]`;
    idx++;
  });
  chains.push(`${last}[1:v]overlay=0:${BAND_Y}:eof_action=repeat,format=nv12[out]`);
  const dir = join(out, "composed");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${id}.mp4`);
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", ...inputs, "-filter_complex", chains.join(";"), "-map", "[out]",
    "-t", total.toFixed(3), ...ENC, "-movflags", "+faststart", "-y", file], { timeout: 1800000 });
  rmSync(tmp, { recursive: true, force: true });
  return { file, total, tools: tools.map((t) => ({ tool: t.id, result: t.out.label })) };
}

// Scoreboard card: one row per scenario, one column per tool, then the totals.
async function scoreboard(out, ids, rows) {
  const best = latest(rows);
  const colX = (i) => 1500 + i * 760;
  const items = [text("Ten everyday Mac tasks, one instruction each", W / 2, 70, 64, "#ffffff", "bold", "center"),
    text("pass = an independent check of the app's state, never the agent's own answer; time = from the instruction to that check", W / 2, 160, 32, GREY, "regular", "center"),
    text("instructions typed to OpenSkydive and Freefall, spoken to Skydive (its time starts when the speech ends); ±n s = a slow check's own duration", W / 2, 205, 28, GREY, "regular", "center")];
  ORDER.forEach((t, i) => items.push(text(TOOLS[t].name, colX(i), 300, 48, "#ffffff", "bold", "center")));
  const totals = ORDER.map(() => ({ pass: 0, ms: [] }));
  ids.forEach((id, r) => {
    const y = 400 + r * 140;
    items.push(text(title(id), 220, y + 18, 44, "#ffffff", "regular"));
    ORDER.forEach((t, i) => {
      const o = outcome(best[id]?.[t]);
      if (o.color === GREEN) { totals[i].pass++; totals[i].ms.push(o.end); }
      items.push(rect(colX(i) - 250, y, 500, 90, o.color === GREY ? "#2a2e37" : o.color, 45),
        text(o.label, colX(i), y + 18, 40, o.color === GREY ? GREY : "#0d0f14", "mono", "center"));
    });
  });
  const ty = 400 + ids.length * 140 + 30;
  items.push(text("Passed", 220, ty + 10, 44, GREY, "bold"));
  totals.forEach((s, i) => {
    const v = s.ms.sort((a, b) => a - b), h = Math.floor(v.length / 2);
    const med = v.length ? (v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2) : undefined;
    items.push(text(`${s.pass}/${ids.length}${med !== undefined ? ` · median ${med.toFixed(1)} s` : ""}`, colX(i), ty + 10, 44, "#ffffff", "mono", "center"));
  });
  const png = join(out, "composed", "scoreboard.png");
  await drawCards([{ file: png, w: W, h: H, bg: BG, items }]);
  const clip = join(out, "composed", "scoreboard.mp4");
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-loop", "1", "-framerate", String(FPS), "-t", "8", "-i", png, ...ENC, "-y", clip]);
  return clip;
}

async function reel(out, rows) {
  const order = flag("--order")?.split(",") ?? (await scenarioOrder());
  const have = Object.keys(latest(rows));
  const ids = (order.length ? order : have).filter((id) => have.includes(id));
  const clips = [];
  for (const id of ids) {
    const f = join(out, "composed", `${id}.mp4`);
    if (!existsSync(f)) await composeScenario(out, id, rows);
    clips.push(f);
  }
  clips.push(await scoreboard(out, ids, rows));
  const list = join(tmpdir(), `osd-reel-${process.pid}.txt`);
  writeFileSync(list, clips.map((c) => `file '${c.replace(/'/g, "'\\''")}'`).join("\n") + "\n");
  const file = join(out, "composed", "reel.mp4");
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-hwaccel", "videotoolbox", "-f", "concat", "-safe", "0", "-i", list,
    ...ENC, "-movflags", "+faststart", "-y", file], { timeout: 3600000 });
  rmSync(list, { force: true });
  return { file, scenarios: ids };
}

async function main() {
  const out = outDir(process.argv);
  const rows = readRows(out);
  const id = args.find((a, i) => !a.startsWith("--") && !["--out", "--order"].includes(args[i - 1]));
  const res = args.includes("--reel") ? await reel(out, rows) : id ? await composeScenario(out, id, rows) : null;
  if (!res) { console.error("usage: compose.js <scenario> | --reel [--order a,b,c] [--out <dir>]"); return 2; }
  console.log(JSON.stringify(res, null, 1));
  return 0;
}

main().then((c) => process.exit(c), (e) => { console.error(e.stack || e.message); process.exit(1); });
