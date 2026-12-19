// game-2048: fixtures/2048.html (seeded, written for this repo) opens in a new Google Chrome window.
// The page counts every arrow key it receives in its title ("2048 · keys N · score S"). Readback:
// the tab's title shows at least 20 keys (up, left, down, right, five times). Chrome is addressed
// by its path: this host also runs other Chrome copies (browser gateways) with the same bundle id.
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { FIXTURES, ROOT, applescript, asq, clearState, ensureRoot, fail, focusTake, pass, saveState, sh, sleep, until } from "./lib.js";

const ID = "game-2048";
const CHROME_PATH = "/Applications/Google Chrome.app";
const CHROME = `application ${asq(CHROME_PATH)}`;
const FILE = join(ROOT, "2048.html");
const URL_PART = "osd-compare/2048.html";

const titles = () => applescript(`tell ${CHROME}
  set out to {}
  repeat with w in windows
    repeat with t in tabs of w
      if (URL of t as text) contains ${asq(URL_PART)} then set end of out to (title of t as text)
    end repeat
  end repeat
  set AppleScript's text item delimiters to linefeed
  return out as text
end tell`, 5000).then((s) => s.split("\n").filter(Boolean));

async function closeGameWindows() {
  await applescript(`tell ${CHROME}
    repeat with w in (every window)
      repeat with t in (reverse of (tabs of w as list))
        if (URL of t as text) contains ${asq(URL_PART)} then close t
      end repeat
    end repeat
  end tell`).catch(() => {});
}

export default {
  id: ID,
  apps: ["com.google.Chrome"],
  instruction: "Play 2048: press up, left, down, right five times.",
  async setup() {
    ensureRoot();
    await closeGameWindows();
    copyFileSync(join(FIXTURES, "2048.html"), FILE);
    await sh("open", ["-g", "-a", CHROME_PATH]);
    await applescript(`tell ${CHROME}
      set w to make new window
      set URL of active tab of w to ${asq(`file://${FILE}`)}
    end tell`);
    const ok = await until(async () => (await titles()).length > 0, 10000, 300);
    if (!ok) throw new Error("Chrome did not show the 2048 page");
    // Starting Chrome with no window opens a blank one too; it would sit in the frame behind the game.
    await applescript(`tell ${CHROME}
      repeat with i from (count of windows) to 1 by -1
        if (count of tabs of window i) is 1 and (URL of active tab of window i) is "chrome://newtab/" then close window i
      end repeat
    end tell`).catch(() => {});
    saveState(ID, {});
  },
  async readback() {
    let list;
    try { list = await titles(); } catch (e) { return fail(`Chrome not readable: ${e.message}`); }
    if (!list.length) return fail("2048 page not open in Chrome");
    const best = list.map((t) => ({ t, keys: Number(t.match(/keys (\d+)/)?.[1] ?? 0) })).sort((a, b) => b.keys - a.keys)[0];
    return best.keys >= 20 ? pass(best.t) : fail(best.t);
  },
  async reset() {
    await closeGameWindows();
    clearState(ID);
  },
  // Reference solution: a focus take on Chrome that presses the 20 arrow keys with cliclick.
  async solve() {
    await focusTake(CHROME_PATH, async () => {
      await sleep(1200); // the first keys after activation are lost while Chrome's web view takes focus
      const seq = Array(5).fill(["kp:arrow-up", "kp:arrow-left", "kp:arrow-down", "kp:arrow-right"]).flat();
      await sh("cliclick", ["-w", "80", ...seq]);
    });
  },
};
