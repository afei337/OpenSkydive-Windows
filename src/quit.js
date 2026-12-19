// The {quit: true} step: quit the plan's app as its Quit menu command does, so every window and tab
// closes (native helper op `quit`, macOS). A pressed cmd+q goes the same way where the executor can
// quit: a background app ignores the chord (Chromium browsers want it held), and models keep
// pressing it to close an app. An app with one of its menus open ignores the quit request while
// the menu tracks, so an app still up after the first request gets one Escape and a second request.
const QUIT_CHORD = /^(cmd|command|super|meta)\+q$/i;

export const isQuitStep = (step, x) => "quit" in step || ("key" in step && !!x?.canQuit && QUIT_CHORD.test(String(step.key).replace(/\s+/g, "")));

export async function quitStep(x, app, on) {
  await on("quit", null, null, app);
  if (!x.canQuit || !x.quit) throw new Error("quitting an app is not available with this executor: click its window's close button instead");
  let r = await x.quit(app);
  if (r.state === "running" && x.key) {
    try { await x.key(app, "Escape"); r = await x.quit(app); } catch { /* keep the first answer */ }
  }
  if (r.state === "not-running") return `${app} was not running: nothing to quit`;
  if (r.state === "quit") return `quit ${r.name ?? app}: all its windows and tabs are closed and it is no longer running`;
  throw new Error(`${r.name ?? app} is still running ${Math.round((r.waited_ms ?? 5000) / 1000)} s after it was asked to quit, also after Escape: ` +
    "it is most likely asking something first (unsaved changes, close all tabs?). Observe it and answer that dialog. Until it quits, do not tell the user it is closed");
}
