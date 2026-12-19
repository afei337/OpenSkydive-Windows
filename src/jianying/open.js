// {jianying: {open: "<draft name>"}}: open a draft from 剪映's home page by its name. The home page
// lists each draft as a thumbnail with its title below ("HomePageDraftTitle:<name>" in the AX tree);
// only the thumbnail opens it. The list follows the last opening, so a fixed click point opens
// whichever draft was used last: on 2026-12-16 a click rehearsed on one draft opened another. The
// editor's AX tree does not name its draft, so the step refuses an editor that is already open.
import { clickAt, needs } from "./ops.js";
import { EDITOR } from "./names.js";

export const TITLE = "HomePageDraftTitle:";
const THUMB_ABOVE_TITLE = 50; // points from the title's centre up into the thumbnail (98 pt tall)
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

export async function open(x, app, name, { onStep, timeoutMs = 20000 } = {}) {
  needs(x);
  const draft = String(name ?? "").trim();
  if (!draft) throw new Error("jianying.open needs the draft's name");
  let dump = await x.ax(app);
  if (dump.includes(EDITOR)) throw new Error(`剪映 has a draft open in its editor; go back to the home page before opening "${draft}"`);
  const titles = [...dump.matchAll(/HomePageDraftTitle:([^,\n]+)/g)].map((m) => m[1].trim());
  if (!titles.includes(draft)) throw new Error(`剪映's home page lists no draft "${draft}" (it lists: ${[...new Set(titles)].join(", ") || "none"})`);
  const t = await x.elementCentre(app, { text: TITLE + draft });
  if (!t) throw new Error(`剪映: the draft "${draft}" is not reachable on the home page`);
  await clickAt(x, app, [t.point[0], t.point[1] - THUMB_ABOVE_TITLE], { onStep }, draft);
  const end = Date.now() + timeoutMs;
  for (;;) {
    await sleep(500);
    dump = await x.ax(app).catch(() => "");
    if (dump.includes(EDITOR)) return `opened "${draft}"`;
    if (Date.now() > end) throw new Error(`剪映 did not open "${draft}" within ${timeoutMs} ms`);
  }
}
