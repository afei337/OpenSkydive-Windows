// Scale a frame down to `maxWidth` pixels wide with macOS's sips, for helpers built before the
// frame op took max_width. Resolves the smaller PNG; the caller records the new frame size, which
// coordinate input then maps through, so clicks on the small frame land where they should.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function scaleDown(png, maxWidth) {
  const dir = mkdtempSync(join(tmpdir(), "osd-scale-"));
  const src = join(dir, "in.png");
  const out = join(dir, "out.png");
  writeFileSync(src, png);
  return new Promise((ok, fail) => {
    execFile("/usr/bin/sips", ["--resampleWidth", String(maxWidth), src, "--out", out], { timeout: 10000 }, (e) => {
      try {
        if (e) return fail(new Error(`could not scale the frame: ${e.message}`));
        ok(readFileSync(out));
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });
  });
}
