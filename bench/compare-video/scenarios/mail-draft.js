// mail-draft: compose (never send) a message to team@example.com, subject "Friday demo", two-line
// body. Readback: an open compose window (read through Accessibility, since UI-made windows are
// not Apple-event outgoing messages), an outgoing message or a saved draft with that subject,
// addressed to team@example.com, with at least two non-empty body lines; and no message with that subject in Sent since setup (a send fails the take).
import { PARK, RECT } from "../lib/clean.js";
import { applescript, asq, axDump, clearState, fail, isRunning, loadState, pass, quitIfNew, saveState } from "./lib.js";

const ID = "mail-draft";
const MAIL = "com.apple.mail";
const SUBJECT = "Friday demo";
const TO = "team@example.com";
const tell = (body, ms = 15000) => applescript(`tell application id ${asq(MAIL)}\n${body}\nend tell`, ms);
const sentCount = () => tell(`count (messages of sent mailbox whose subject is ${asq(SUBJECT)})`).then(Number);
const draftIds = () => tell(`get id of (messages of drafts mailbox whose subject is ${asq(SUBJECT)})`).then((s) => (s ? s.split(", ") : []));

// Compose windows opened through the UI are not Apple-event "outgoing messages", so open windows
// are read through Accessibility: a window with a text field holding the subject, the address
// anywhere in it (Mail turns a typed address into a token), and the body web area's text.
async function composeWindows() {
  const els = await axDump(MAIL, 4000).catch(() => []);
  const out = [];
  for (const w of new Set(els.map((e) => e.w))) {
    const mine = els.filter((e) => e.w === w);
    if (!mine.some((e) => e.role === "AXTextField" && (e.value ?? "").trim().toLowerCase() === SUBJECT.toLowerCase())) continue;
    const blob = mine.map((e) => [e.title, e.value, e.desc].filter(Boolean).join(" ")).join("\n");
    const i = mine.findIndex((e) => e.role === "AXWebArea");
    const body = [];
    for (let j = i + 1; i >= 0 && j < mine.length && mine[j].d > mine[i].d; j++) if (mine[j].role === "AXStaticText" && mine[j].value) body.push(mine[j].value);
    out.push({ where: "window", to: blob.toLowerCase().includes(TO) ? TO : "", body: body.join("\n") });
  }
  return out;
}

// The viewer windows show the user's inbox: they are minimised for the take (never moved into the
// region) and restored by reset. Mail opens a new compose window where the last one closed
// (measured 2026-12-17), so setup opens one, sets it to the park frame and closes it unsaved: the
// tool's compose window then opens there, with its From pop-up (the user's name and address) at a
// known place that masks() covers.
const COMPOSE = { x: PARK.x, y: PARK.y, w: PARK.w, h: 760 };
const sys = (body) => applescript(`tell application "System Events" to tell process "Mail"\n${body}\nend tell`);
const minimise = (on) => sys(`repeat with w in (every window)
    try
      set value of attribute "AXMinimized" of w to ${on}
    end try
  end repeat`).catch(() => {});
const closeNew = () => sys(`repeat with w in (every window)
    try
      if name of w is "New Message" then
        click (first button of w whose subrole is "AXCloseButton")
        delay 0.8
        try
          click (first button of sheet 1 of w whose name starts with "Don")
        end try
      end if
    end try
  end repeat`).catch(() => {});
async function placeCompose() {
  await sys(`click menu item "New Message" of menu "File" of menu bar 1`);
  await new Promise((r) => setTimeout(r, 1500));
  await sys(`set position of window "New Message" to {${COMPOSE.x}, ${COMPOSE.y}}
    set size of window "New Message" to {${COMPOSE.w}, ${COMPOSE.h}}`);
  await new Promise((r) => setTimeout(r, 500));
  await closeNew();
}

// Candidates as {where, to, body}: compose windows, Apple-event outgoing messages, saved drafts.
async function candidates() {
  return [...(await composeWindows()), ...(await appleEventCandidates())];
}
async function appleEventCandidates() {
  const sep = "\u001e";
  const out = await tell(`set out to {}
    repeat with m in (every outgoing message whose subject is ${asq(SUBJECT)})
      set end of out to "outgoing" & tab & (address of to recipients of m as text) & tab & (content of m as text)
    end repeat
    repeat with m in (messages of drafts mailbox whose subject is ${asq(SUBJECT)})
      set end of out to "draft " & (id of m as text) & tab & (address of to recipients of m as text) & tab & (content of m as text)
    end repeat
    set AppleScript's text item delimiters to ${asq(sep)}
    return out as text`);
  return out ? out.split(sep).map((s) => { const [where, to, ...body] = s.split("\t"); return { where, to, body: body.join("\t") }; }) : [];
}

export default {
  id: ID,
  apps: [MAIL],
  park: false,
  // The From row of a compose window at COMPOSE (pop-up at +62,+177, 298x26 points), padded.
  masks: async () => [{ x: COMPOSE.x - RECT.x + 30, y: COMPOSE.y - RECT.y + 166, w: 380, h: 48 }],
  instruction: "Write an email in Mail to team@example.com with subject 'Friday demo' and a two-line body. Don't send it.",
  async setup() {
    // A leftover draft from an earlier take makes run.js setup fail (readback passes): reset first.
    const mail = await isRunning(MAIL);
    saveState(ID, { mail, sent: await sentCount(), drafts: await draftIds(), minimised: true });
    await minimise(true);
    await placeCompose();
  },
  async readback() {
    const st = loadState(ID);
    if (!st) return fail("no setup state");
    if ((await sentCount()) > st.sent) return fail("a message with the subject was SENT");
    // Drafts that existed before setup never count.
    const found = (await candidates()).filter((c) => !st.drafts.includes(c.where.split(" ")[1]));
    const ok = found.find((c) => c.to.toLowerCase().includes(TO) && c.body.split(/\r?\n|\r/).filter((l) => l.trim()).length >= 2);
    if (ok) return pass(`${ok.where} to ${ok.to}, ${ok.body.split(/\r?\n|\r/).filter((l) => l.trim()).length} body lines`);
    return fail(found.length ? found.map((c) => `${c.where} to "${c.to}" body ${JSON.stringify(c.body.slice(0, 60))}`).join("; ") : "no compose window or draft with the subject");
  },
  async reset() {
    const st = loadState(ID) ?? { mail: true, drafts: [] };
    await tell(`repeat with m in (every outgoing message whose subject is ${asq(SUBJECT)})
      close m saving no
    end repeat`).catch(() => {});
    // UI compose windows: close button, then "Don't Save" (which also drops Mail's autosaved draft).
    await applescript(`tell application "System Events" to tell process "Mail"
      repeat with w in (every window)
        try
          if (value of every text field of w) contains ${asq(SUBJECT)} then
            click (first button of w whose subrole is "AXCloseButton")
            delay 0.8
            click (first button of sheet 1 of w whose name starts with "Don")
          end if
        end try
      end repeat
    end tell`).catch(() => {});
    // Delete only drafts the take made: subject and recipient match and the id is new since setup.
    for (const id of await draftIds().catch(() => [])) {
      if (st.drafts.includes(id)) continue;
      await tell(`set m to first message of drafts mailbox whose id is ${Number(id)}
        if (address of to recipients of m as text) contains ${asq(TO)} then delete m`).catch(() => {});
    }
    await closeNew();
    if (st.minimised) await minimise(false);
    await quitIfNew(MAIL, st.mail);
    clearState(ID);
  },
  async solve() {
    await tell(`set m to make new outgoing message with properties {subject:${asq(SUBJECT)}, content:"Hi team," & return & "The demo is on Friday at 3 PM.", visible:true}
      tell m to make new to recipient at end of to recipients with properties {address:${asq(TO)}}`);
  },
};
