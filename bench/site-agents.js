// The agent-level comparison on the benchmarks pages: the same models drive the same tasks through
// OpenSkydive and two anonymised open-source tools (bench/results/agents.json, from bench/tokens/publish.js).
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (x, d = 0) => (x == null ? "—" : Number(x).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));

// Best tool in a row: most runs passed, then the lower value of key.
function best(cells, key) {
  const ok = Object.entries(cells).filter(([, c]) => c && c.runs);
  const top = Math.max(...ok.map(([, c]) => c.passed / c.runs));
  return ok.filter(([, c]) => c.passed / c.runs === top).sort((a, b) => (a[1][key] ?? Infinity) - (b[1][key] ?? Infinity))[0]?.[0];
}

export function agentsSection(a, L) {
  if (!a) return "";
  const S = L.agents;
  const ids = Object.keys(a.tools);
  const name = (t) => esc(S.tool[t] ?? a.tools[t].name);
  const th = (first) => `<thead><tr><th>${first}</th>${ids.map((t) => `<th>${name(t)}</th>`).join("")}</tr></thead>`;
  const cellRow = (label, cells) => {
    const b = best(cells, "medianSecs");
    return `<tr><th>${label}</th>${ids.map((t) => { const c = cells[t]; if (!c) return "<td>—</td>"; const s = S.cell(c.passed, c.runs, num(c.medianSecs, 1), num(c.medianTokens)); return `<td>${t === b ? `<b>${s}</b>` : s}</td>`; }).join("")}</tr>`;
  };
  const o = a.overall;
  const line = (label, f) => `<tr><th>${label}</th>${ids.map((t) => `<td>${f(o[t])}</td>`).join("")}</tr>`;
  return `
      <h2 style="margin-top: 56px" id="agents">${S.h2}</h2>
      <p>${S.lede(a.models.length, a.tasks.length, a.reps)}</p>
      <table class="chart-table">${th(S.overall)}<tbody>
          ${line(S.passed, (c) => `${c.passed}/${c.runs}`)}
          ${line(S.secs, (c) => S.s(num(c.medianSecs, 1)))}
          ${line(S.tokens, (c) => num(c.medianTokens))}
          ${line(S.uncached, (c) => num(c.medianUncachedInput))}
          ${line(S.calls, (c) => num(c.medianToolCalls))}
      </tbody></table>
      <h3 style="margin-top: 32px">${S.perModel}</h3>
      <table class="chart-table">${th(S.modelHead)}<tbody>
          ${a.models.map((m) => cellRow(`${esc(m.name)} <small>(${esc(m.cli)})</small>`, a.byModel[m.id])).join("\n          ")}
      </tbody></table>
      <h3 style="margin-top: 32px">${S.perTask}</h3>
      <table class="chart-table">${th(S.taskHead)}<tbody>
          ${a.tasks.map((k) => cellRow(esc(S.task[k] ?? k), a.byTask[k])).join("\n          ")}
      </tbody></table>
      <p class="note">${S.bold} ${S.date(a.at?.slice(0, 10) ?? "")}</p>
      <h3 style="margin-top: 32px">${S.whoH}</h3>
      <ul>
        ${S.who.map((x) => `<li>${x}</li>`).join("\n        ")}
      </ul>
      <p class="note">${S.method}</p>`;
}
