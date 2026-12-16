// `npm test`: every test/*.test.js through node --test. The files are listed here because Windows
// shells do not expand globs and Node 20's --test takes none, and a bare `node --test` would also
// run the live e2e scripts in this folder. Extra arguments go to node --test.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const files = readdirSync(here).filter((f) => f.endsWith(".test.js")).sort().map((f) => join(here, f));
const r = spawnSync(process.execPath, ["--test", ...process.argv.slice(2), ...files], { stdio: "inherit" });
process.exit(r.status ?? 1);
