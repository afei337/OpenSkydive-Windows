// The signed-in account on this machine (docs/account.md): one JSON file, mode 0600 (on Windows an
// ACL that grants the signed-in user alone, without inherited entries), holding the
// OpenSkydive device token, the last `account` answer and the user's cloud choices. Nothing here is
// ever written to the shared config file, so a config shared or pasted elsewhere carries no token.
import { readFileSync, writeFileSync, rmSync, mkdirSync, chmodSync, existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { dirname } from "node:path";

// Windows ignores the mode bits. The file gets a protected DACL with one entry, the current user's:
// no inherited entries and no explicit ones (a runner's temp folder adds SYSTEM and Administrators).
const ACL = `$u = [Security.Principal.WindowsIdentity]::GetCurrent().User
$a = New-Object Security.AccessControl.FileSecurity
$a.SetAccessRuleProtection($true, $false)
$a.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($u, 'FullControl', 'Allow')))
[IO.File]::SetAccessControl($args[0], $a)`;

// Asynchronous: PowerShell takes a third of a second to several seconds to start, and a synchronous
// call froze the whole service for that long on every save (an idle keep-alive socket could expire
// meanwhile, so the next account call failed with "fetch failed"). Resolves true once the ACL is set.
export function restrictToUser(file, { os = process.platform, run = execFile } = {}) {
  if (os !== "win32") return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `& { ${ACL} } '${String(file).replaceAll("'", "''")}'`],
        { windowsHide: true, timeout: 15000 }, (err) => resolve(!err));
    } catch { resolve(false); } // the file stays in the user's own profile, readable by that user and admins
  });
}

export class AccountStore {
  // restrict: the ACL step (tests pass a fake). Overwriting a file keeps its DACL, so it runs when a save
  // creates the file and on this process's first save (a file from a version that set no ACL).
  constructor(file, { restrict = restrictToUser } = {}) {
    Object.assign(this, { file, restrict, restricted: null });
  }

  // {token, account, memory_sync, memory_sent} or {} when signed out or unreadable.
  load() {
    try { return existsSync(this.file) ? JSON.parse(readFileSync(this.file, "utf8")) : {}; } catch { return {}; }
  }

  save(v) {
    const fresh = !this.restricted || !existsSync(this.file);
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(v, null, 1), { mode: 0o600 });
    try { chmodSync(this.file, 0o600); } catch { /* Windows: restrict */ }
    if (fresh) this.restricted = this.restrict(this.file);
  }

  update(patch) {
    const next = { ...this.load(), ...patch };
    this.save(next);
    return next;
  }

  clear() { rmSync(this.file, { force: true }); }
}
