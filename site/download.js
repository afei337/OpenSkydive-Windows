// Desktop downloads (home pages). Every desktop visitor can download both apps from the hero: their own platform's
// button is the primary pill with its note, the other platform's is a ghost pill beside it, and View on GitHub
// steps back to a ghost pill. Phones and tablets keep GitHub and Get started. GitHub's releases/latest/download
// always names the newest release's OpenSkydive.dmg and OpenSkydive-Setup.exe (docs/releasing.md), so a release
// needs no site change.
(() => {
  const ua = navigator.userAgent;
  // iPadOS Safari also says "Macintosh"; only it reports touch points.
  const mac = /Macintosh/.test(ua) && navigator.maxTouchPoints <= 1;
  const windows = /Windows NT/.test(ua) && !/Windows Phone|Xbox/.test(ua);
  const linux = /X11|Linux/.test(ua) && !/Android/.test(ua);
  if (!mac && !windows && !linux) return;
  const own = mac ? "mac" : windows ? "win" : null;
  for (const kind of ["mac", "win"]) {
    for (const el of document.querySelectorAll(`[data-${kind}-download]`)) {
      // The note under the buttons is shown for the visitor's own platform only.
      if (el.tagName !== "A" && kind !== own) continue;
      el.hidden = false;
      if (el.tagName === "A" && kind !== own) el.classList.add("btn-ghost");
    }
  }
  // A Windows visitor's own button comes first.
  if (own === "win") {
    for (const win of document.querySelectorAll("a[data-win-download]")) {
      const macBtn = win.parentElement?.querySelector("a[data-mac-download]");
      if (macBtn) macBtn.before(win);
    }
  }
  if (own) for (const el of document.querySelectorAll("[data-download-secondary]")) el.classList.add("btn-ghost");
})();
