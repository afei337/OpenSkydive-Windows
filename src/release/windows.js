// Windows release step (docs/releasing.md, "Windows"): builds OpenSkydive-Setup-<version>.exe from one commit on a
// Windows build host reached over SSH, and copies the installer and its windows.json back.
//   OPENSKYDIVE_WIN_HOST  SSH alias of the Windows build host (required)
//   OPENSKYDIVE_WIN_DIR   work directory there (default: %USERPROFILE%\openskydive-release)
// The build runs as a one-shot scheduled task in the signed-in user's session (an SSH session's children die
// when the connection drops), and app-win/package.ps1 does the work: app, helper, Node runtime, service,
// signing when configured, installer.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const sh = (cmd, args, opts = {}) => (execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts }) ?? "").trim();
const log = (line) => process.stderr.write(`release: ${line}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Runs a PowerShell script on the host; -EncodedCommand keeps quoting out of SSH. */
export function remotePs(host, script, { timeout = 120_000 } = {}) {
  const encoded = Buffer.from(`$ProgressPreference='SilentlyContinue'; $ErrorActionPreference='Stop'\n${script}`, "utf16le").toString("base64");
  return sh("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", host, `powershell -NoProfile -NonInteractive -EncodedCommand ${encoded}`], { timeout });
}

/** PowerShell single-quoted literal. */
export const psq = (s) => `'${String(s).replace(/'/g, "''")}'`;

/** The scheduled task's script: package.ps1 with its output in build.log and its exit code in done.txt. */
export function taskScript(dir, version) {
  return [
    `Set-Location ${psq(`${dir}\\src`)}`,
    `& powershell -NoProfile -ExecutionPolicy Bypass -File ${psq(`${dir}\\src\\app-win\\package.ps1`)} -Version ${psq(version)} -OutDir ${psq(`${dir}\\out`)} 2>&1 | Out-File -Encoding utf8 ${psq(`${dir}\\build.log`)}`,
    `Set-Content -Path ${psq(`${dir}\\done.txt`)} -Value $LASTEXITCODE`,
  ].join("\n");
}

async function retry(what, fn, tries = 5) {
  for (let i = 1; ; i++) {
    try { return fn(); } catch (e) {
      if (i >= tries) throw new Error(`${what}: ${e.stderr?.toString().trim() || e.message}`);
      log(`${what} failed (${i}/${tries}), retrying`);
      await sleep(5000 * i);
    }
  }
}

/**
 * Builds the Windows installer of `rev` in the git repository `src` as `version`, into `outDir`.
 * Returns { setup, stable, setup_sha256, signed, executables, log } with local paths.
 */
export async function buildWindows({ src, rev = "HEAD", version, outDir, host = process.env.OPENSKYDIVE_WIN_HOST, timeoutMin = 60 }) {
  if (!host) throw new Error("set OPENSKYDIVE_WIN_HOST to the SSH alias of a Windows build host (or pass --no-windows)");
  mkdirSync(outDir, { recursive: true });
  const archive = join(outDir, "source.zip");
  sh("git", ["-C", src, "archive", "--format=zip", "-o", archive, rev]);
  const base = process.env.OPENSKYDIVE_WIN_DIR || await retry("remote home", () => `${remotePs(host, "$env:USERPROFILE")}\\openskydive-release`);
  const dir = `${base}\\${version}`;
  const task = `OpenSkydive-release-${version}`;
  log(`windows: ${host} ${dir}`);
  await retry("remote prepare", () => remotePs(host, [
    `Unregister-ScheduledTask -TaskName ${psq(task)} -Confirm:$false -ErrorAction SilentlyContinue`,
    `Remove-Item -Recurse -Force -ErrorAction SilentlyContinue ${psq(dir)}`,
    `New-Item -ItemType Directory -Force ${psq(`${dir}\\out`)} | Out-Null`,
  ].join("\n")));
  const remoteZip = `${dir}\\source.zip`;
  await retry("upload", () => sh("scp", ["-q", "-o", "BatchMode=yes", archive, `${host}:${remoteZip.replace(/\\/g, "/")}`], { timeout: 600_000 }));
  rmSync(archive, { force: true });
  await retry("start build", () => remotePs(host, [
    `Expand-Archive ${psq(remoteZip)} ${psq(`${dir}\\src`)} -Force`,
    `Set-Content -Encoding UTF8 ${psq(`${dir}\\build.ps1`)} -Value ${psq(taskScript(dir, version))}`,
    `$a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -ExecutionPolicy Bypass -File "' + ${psq(`${dir}\\build.ps1`)} + '"')`,
    "$p = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited",
    "$s = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Hours 2) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries",
    `Register-ScheduledTask -TaskName ${psq(task)} -Action $a -Principal $p -Settings $s -Force | Out-Null`,
    `Start-ScheduledTask -TaskName ${psq(task)}`,
  ].join("\n"), { timeout: 300_000 }));
  log("windows: building (app-win/package.ps1)");
  const deadline = Date.now() + timeoutMin * 60_000;
  let code = null;
  while (code === null) {
    if (Date.now() > deadline) throw new Error(`windows build did not finish in ${timeoutMin} min (${dir}\\build.log)`);
    await sleep(20_000);
    try {
      const out = remotePs(host, `if (Test-Path ${psq(`${dir}\\done.txt`)}) { (Get-Content ${psq(`${dir}\\done.txt`)} -Raw).Trim() } else { 'running' }`);
      if (out !== "running" && out !== "") code = Number(out);
    } catch { /* the host dropped the connection; the task keeps running */ }
  }
  const buildLog = join(outDir, "windows-build.log");
  await retry("download log", () => sh("scp", ["-q", "-o", "BatchMode=yes", `${host}:${dir.replace(/\\/g, "/")}/build.log`, buildLog]));
  await retry("remove task", () => remotePs(host, `Unregister-ScheduledTask -TaskName ${psq(task)} -Confirm:$false -ErrorAction SilentlyContinue`));
  if (code !== 0) throw new Error(`windows build failed (exit ${code}); see ${buildLog}`);
  const files = [`OpenSkydive-Setup-${version}.exe`, "windows.json"];
  for (const f of files) {
    await retry(`download ${f}`, () => sh("scp", ["-q", "-o", "BatchMode=yes", `${host}:${dir.replace(/\\/g, "/")}/out/${f}`, join(outDir, f)], { timeout: 600_000 }));
  }
  const setup = join(outDir, files[0]);
  const meta = JSON.parse(readFileSync(join(outDir, "windows.json"), "utf8").replace(/^\uFEFF/, ""));
  const setup_sha256 = createHash("sha256").update(readFileSync(setup)).digest("hex");
  if (meta.setup_sha256 && meta.setup_sha256 !== setup_sha256) throw new Error("the downloaded installer does not match the host's sha256");
  return { version, setup, setup_sha256, signed: Boolean(meta.signed), node: meta.node, executables: meta.executables, log: buildLog };
}
