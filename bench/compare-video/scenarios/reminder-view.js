// The Reminders view for the reminder scenario's takes: a dedicated list (LIST) that the scenario
// creates once and keeps, shown in Reminders' window with the sidebar hidden and the window inside
// the recording region. The user's own lists and reminders are then off screen at t=0. A tool can
// still open the sidebar, a smart list or the default list itself; that cannot be prevented here.
import { PARK } from "../lib/clean.js";
import { setWindowFrame, windowFrame } from "../lib/mac.js";
import { applescript, asq, axPress, sleep } from "./lib.js";

export const LIST = "OSD Compare";
const APP = "com.apple.reminders";
const PROC = `first process whose bundle identifier is ${asq(APP)}`;

// The id of LIST, created when it does not exist yet; {id, created}.
export async function ensureList() {
  const out = await applescript(`tell application id ${asq(APP)}
      if (count of (every list whose name is ${asq(LIST)})) is 0 then
        return "new" & tab & (id of (make new list with properties {name:${asq(LIST)}}))
      end if
      return "old" & tab & (id of first list whose name is ${asq(LIST)})
    end tell`, 60000);
  const [kind, id] = out.split("\t");
  return { id, created: kind === "new" };
}

// How many reminders LIST holds (any state): it should be empty at t=0.
export async function listCount(id) {
  return Number(await applescript(`tell application id ${asq(APP)} to count reminders of list id ${asq(id)}`, 60000));
}

// Whether the sidebar shows: its list outline is the split group's only scroll area. The View
// menu item keeps saying "Hide Sidebar" after an AX toggle, so it cannot tell (2026-12-17).
// An error throws: guessing "hidden" would let a take start with the user's lists on screen.
async function sidebarShown() {
  const n = await applescript(`tell application "System Events" to tell (${PROC}) to count scroll areas of splitter group 1 of window 1`);
  return Number(n) > 0;
}

// Toggles the sidebar with the toolbar's "Sidebar" button by AXPress (no focus). Clicking the View
// menu item through System Events did nothing while Reminders was in the background (2026-12-17).
const clickSidebarItem = () => axPress(APP, "Sidebar");

// Opens a window if Reminders has none, shows LIST in it, hides the sidebar and parks the window.
// Returns what restoreView() needs: whether the sidebar was showing before.
export async function showList(id) {
  await applescript(`tell application id ${asq(APP)} to show list id ${asq(id)}`, 30000);
  await sleep(600);
  if (!(await windowFrame(APP))) {
    // A running Reminders whose window was closed: reopen it (no activation), then show the list.
    await applescript(`tell application id ${asq(APP)}
        reopen
        delay 1
        show list id ${asq(id)}
      end tell`, 30000);
    await sleep(600);
  }
  if (!(await windowFrame(APP))) throw new Error("Reminders shows no window");
  await setWindowFrame(APP, { x: PARK.x, y: PARK.y, w: PARK.w, h: 820 });
  await sleep(500);
  const before = await sidebarShown();
  if (before) { await clickSidebarItem(); await sleep(1200); }
  if (await sidebarShown()) throw new Error("Reminders sidebar is still showing");
  return { sidebar: before };
}

// Shows the sidebar again when setup hid it; LIST stays.
export async function restoreView(view) {
  if (view?.sidebar && !(await sidebarShown())) await clickSidebarItem().catch(() => {});
}
