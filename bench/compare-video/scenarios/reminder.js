// reminder: add "Call the dentist" for tomorrow at 9 AM. Readback, by Apple events to Reminders: an
// incomplete reminder of that name (case and a final period ignored) whose due date, or remind-me
// date, is tomorrow 09:00 local time. Reminders that existed before setup never count; reset
// deletes only reminders of that name created since setup. For privacy on camera, setup shows a
// dedicated empty list in Reminders with the sidebar hidden (reminder-view.js); the readback still
// accepts the reminder in any list, and reset leaves that list in place.
import { applescript, asq, clearState, fail, isRunning, loadState, pass, quitIfNew, saveState, tomorrowAt } from "./lib.js";
import { LIST, ensureList, listCount, restoreView, showList } from "./reminder-view.js";

const ID = "reminder";
const APP = "com.apple.reminders";
const NAME = "Call the dentist";
const norm = (s) => s.trim().replace(/\.$/, "").toLowerCase();

// Reminders whose name contains "dentist": {id, name, done, due, remind}; dates as local
// "Y-M-D H:M" text, built from date parts so no locale-dependent date literal is parsed.
async function matches() {
  const out = await applescript(`on stamp(d)
      if d is missing value then return ""
      return ((year of d) as text) & "-" & ((month of d as integer) as text) & "-" & ((day of d) as text) & " " & ((hours of d) as text) & ":" & ((minutes of d) as text)
    end stamp
    -- One Apple event (about 4 s here, whatever it asks for) returns every match's properties;
    -- the loop below works on those records locally.
    set out to {}
    tell application id ${asq(APP)}
      set ps to properties of (every reminder whose name contains "dentist")
      repeat with p in ps
        set end of out to (id of p) & tab & (name of p) & tab & ((completed of p) as text) & tab & my stamp(due date of p) & tab & my stamp(remind me date of p)
      end repeat
    end tell
    set AppleScript's text item delimiters to linefeed
    return out as text`, 60000);
  return out ? out.split("\n").map((l) => { const [id, name, done, due, remind] = l.split("\t"); return { id, name, done: done === "true", due: due || null, remind: remind || null }; }) : [];
}

const stamp = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()} ${d.getHours()}:${d.getMinutes()}`;

export default {
  id: ID,
  apps: [APP],
  instruction: "Add a reminder 'Call the dentist' for tomorrow at 9 AM.",
  async setup() {
    const running = await isRunning(APP);
    const ignore = (await matches()).map((r) => r.id);
    const list = await ensureList();
    saveState(ID, { running, ignore, list: list.id });
    const n = await listCount(list.id);
    if (n) throw new Error(`list "${LIST}" holds ${n} reminder(s); empty it before a take`);
    saveState(ID, { running, ignore, list: list.id, view: await showList(list.id) });
  },
  async readback() {
    const st = loadState(ID);
    if (!st) return fail("no setup state");
    const want = stamp(tomorrowAt(9));
    const mine = (await matches()).filter((r) => !st.ignore.includes(r.id) && norm(r.name) === norm(NAME));
    const ok = mine.find((r) => !r.done && (r.due === want || r.remind === want));
    if (ok) return pass(`"${ok.name}" due tomorrow 09:00`);
    return fail(mine.length ? mine.map((r) => `"${r.name}" due ${r.due ?? "none"} remind ${r.remind ?? "none"}${r.done ? " (completed)" : ""}`).join("; ") : `no reminder "${NAME}"`);
  },
  async reset() {
    const st = loadState(ID) ?? { running: true, ignore: [] };
    for (const r of await matches().catch(() => [])) {
      if (st.ignore.includes(r.id) || norm(r.name) !== norm(NAME)) continue;
      await applescript(`tell application id ${asq(APP)} to delete reminder id ${asq(r.id)}`, 30000);
    }
    await restoreView(st.view);
    await quitIfNew(APP, st.running);
    clearState(ID);
  },
  // Adds the reminder to the shown list, as a tool working in the window would.
  async solve() {
    const t = tomorrowAt(9);
    const list = loadState(ID)?.list;
    await applescript(`set d to current date
      set day of d to 1
      set year of d to ${t.getFullYear()}
      set month of d to ${t.getMonth() + 1}
      set day of d to ${t.getDate()}
      set time of d to ${9 * 3600}
      tell application id ${asq(APP)} to make new reminder at ${list ? `list id ${asq(list)}` : "default list"} with properties {name:${asq(NAME)}, due date:d}`);
  },
};
