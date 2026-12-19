#!/usr/bin/env node
// Five MCP clients, one named cursor each, build one Excel sheet at the same time: the recipe behind
// the README's Excel five-cursor demo (docs/reproduce-demos.md). macOS with Microsoft Excel only.
//   openskydive queue --app com.microsoft.Excel -- node examples/excel-five-cursors.mjs
// Every client calls `act` at once; the service runs plans of only write/chart/note/icon steps on
// one Excel side by side, and each client's name labels its cursor on screen.
import { execFileSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const URL_ = process.env.OPENSKYDIVE_URL ?? "http://127.0.0.1:18790/mcp";
const APP = "Microsoft Excel";
// Made-up figures for the demo.
const rows = [
  ["Notebook", "Hardware", 1240, 18.5], ["Headphones", "Audio", 860, 12.0], ["Monitor", "Hardware", 720, 9.4],
  ["Keyboard", "Accessories", 640, 21.3], ["Webcam", "Video", 410, 6.8], ["Speaker", "Audio", 380, 4.1],
];
const last = rows.length + 2; // header on row 2, data on rows 3..last
const plans = [
  { cursor: "Products", steps: [
    { write: { at: "A1", rows: [["December sales by product (demo data)"]] } },
    { write: { at: "A2", header: true, rows: [["Product", "Category"], ...rows.map((r) => r.slice(0, 2))] } },
  ] },
  { cursor: "Figures", steps: [
    { write: { at: "C2", header: true, format: "#,##0", rows: [["Units"], ...rows.map((r) => [r[2]])] } },
  ] },
  { cursor: "Growth", steps: [
    { write: { at: "D2", header: true, format: "0.0", rows: [["Growth %"], ...rows.map((r) => [r[3]])] } },
  ] },
  { cursor: "Chart", steps: [
    { chart: { data: `A2:A${last},C2:C${last}`, type: "column", at: "F2", to: "M16", title: "Units sold" } },
  ] },
  { cursor: "Totals", steps: [
    { write: { at: `A${last + 1}`, rows: [["Total", "", `=SUM(C3:C${last})`, `=AVERAGE(D3:D${last})`]], format: "#,##0" } },
    { note: { text: "Five cursors, five MCP clients, one sheet.", at: `A${last + 3}`, to: `D${last + 6}` } },
  ] },
];

// A fresh workbook, so no plan writes over the user's own data (Excel stays in the background).
execFileSync("osascript", ["-e", `tell application "${APP}" to make new workbook`]);

const clients = await Promise.all(plans.map(async (p) => {
  const c = new Client({ name: p.cursor, version: "1" }, { capabilities: {} });
  await c.connect(new StreamableHTTPClientTransport(new URL(URL_), { requestInit: { headers: { "X-OpenSkydive-Client": p.cursor } } }));
  return c;
}));
const t0 = Date.now();
const results = await Promise.all(plans.map((p, i) => clients[i]
  .callTool({ name: "act", arguments: { app: APP, steps: p.steps, state: "none" } }, undefined, { timeout: 300_000 })
  .catch((e) => ({ isError: true, content: [{ type: "text", text: e.message }] }))));
let failed = 0;
results.forEach((r, i) => {
  if (r.isError) failed++;
  const text = (r.content ?? []).map((c) => c.text ?? "").join(" ").replace(/\s+/g, " ").slice(0, 160);
  console.log(`${r.isError ? "FAILED" : "ok    "} ${plans[i].cursor.padEnd(8)} ${text}`);
});
console.log(`${plans.length} cursors in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
for (const c of clients) await c.close();
process.exit(failed ? 1 : 0);
