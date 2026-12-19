// The ten scenarios of the 2026-12-17 video comparison, in recording order. Each module exports
// { id, apps, instruction, setup, readback, reset, solve }: the same typed English instruction goes
// to every tool, readback() decides pass on its own, and solve() is the scripted reference
// solution used to prove the readback (never shown to a tool).
import darkMode from "./dark-mode.js";
import game2048 from "./game-2048.js";
import htmlPage from "./html-page.js";
// mail-draft.js is kept but not listed: Mail shows the user's own inbox on screen (README).
import pagesLetter from "./pages-letter.js";
import keynoteChart from "./keynote-chart.js";
import quicktimeScrub from "./quicktime-scrub.js";
import shortcutsBuild from "./shortcuts-build.js";
import renameFiles from "./rename-files.js";
import pdfToSheet from "./pdf-to-sheet.js";
import reminder from "./reminder.js";

export const SCENARIOS = [darkMode, game2048, htmlPage, pagesLetter, keynoteChart, quicktimeScrub, shortcutsBuild, renameFiles, pdfToSheet, reminder];

export const byId = (id) => SCENARIOS.find((s) => s.id === id) ?? null;
