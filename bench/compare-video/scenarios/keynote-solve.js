// Reference solution for keynote-chart (used only to prove the readback; never shown to a tool).
// Apple events replace the pie chart with a 2D column chart of the same data (the new chart is
// selected). Accessibility then ticks the chart's Legend checkbox, an export must show the legend,
// and the checkbox is unticked again: so the readback is shown to follow the legend both ways.
import { applescript, asq, sh, sleep } from "./lib.js";
import { NAME, chartFacts, exportCharts } from "./keynote-chart.js";

const KN = "com.apple.Keynote";

async function setLegend(on) {
  const wins = JSON.parse(await sh("agent-desktop", ["list-windows", "--app", "Keynote"])).data ?? [];
  const win = wins.find((w) => w.title === NAME);
  if (!win) throw new Error(`no Keynote window titled ${NAME}`);
  const found = JSON.parse(await sh("agent-desktop", ["find", "--window-id", win.id, "--name", "Legend"]));
  const box = found.data?.matches?.find((m) => m.role === "checkbox");
  if (!box) throw new Error("no Legend checkbox (is the chart selected?)");
  await sh("agent-desktop", [on ? "check" : "uncheck", box.ref_id]);
}

export async function solveKeynote() {
  await applescript(`tell application id ${asq(KN)}
    tell slide 1 of (first document whose name is ${asq(NAME)})
      delete every chart
      add chart row names {"North", "South", "East", "West"} column names {"Revenue"} data {{40}, {25}, {20}, {15}} type vertical_bar_2d group by chart row
    end tell
  end tell`);
  await sleep(800);
  await setLegend(true);
  const shown = chartFacts((await exportCharts())[0]);
  if (!shown.legend) throw new Error("the export did not show the legend after ticking it");
  await setLegend(false);
}
