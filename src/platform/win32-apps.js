// Windows app names as people say them ("剪映", "画图", "Paint"): the Start menu knows them, the helper
// does not (it launches only an image name Windows can find, a path or an AppUserModelID). The Start
// menu entry whose name equals the words, else the first that starts with them (never an uninstaller),
// gives an AUMID (Store apps) or, through its shortcut, the program's path. A prefix rule keeps
// "剪映" -> "剪映专业版" while "微信" no longer picks "企业微信" (which contains 微信).
import { execFile } from "node:child_process";

// Chinese names whose executable is not named after them in the Start menu (Weixin 4.x installs
// Weixin.exe without a "微信" shortcut). The process path is used when the Start menu has no entry.
const PROCESS_ALIASES = { "微信": ["weixin", "wechat"], "wechat": ["weixin", "wechat"], "weixin": ["weixin", "wechat"] };

const PS = `$n = $args[0]
$aliases = @($args | Select-Object -Skip 1)
foreach ($p in $aliases) {
  $proc = Get-Process -Name $p -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Select-Object -First 1
  if ($proc) { $proc.Path; return }
}
$all = @(Get-StartApps | Where-Object { $_.Name -notmatch '^(卸载|Uninstall)' })
$a = $all | Where-Object { $_.Name -eq $n } | Select-Object -First 1
if (-not $a) { $a = $all | Where-Object { $_.Name -like "$n*" } | Select-Object -First 1 }
if (-not $a) { return }
if ($a.AppID -match '!') { $a.AppID; return }
$dirs = "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs", "$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs"
$lnk = Get-ChildItem $dirs -Recurse -Filter "$($a.Name).lnk" -ErrorAction SilentlyContinue | Select-Object -First 1
if ($lnk) { $t = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk.FullName).TargetPath; if ($t -match '\\.exe$') { $t; return } }
if ($a.AppID -match '^[A-Za-z]:\\\\.*\\.exe$') { $a.AppID }`;

// The AUMID or .exe path of the Start menu app called `name`, or null.
export function findStartApp(name, { run = execFile } = {}) {
  const n = String(name).trim();
  if (!n || /[\\/]|!|\.exe$/i.test(n)) return Promise.resolve(null);
  const aliases = PROCESS_ALIASES[n.toLowerCase()] ?? [];
  const args = aliases.map((a) => `'${a.replaceAll("'", "''")}'`).join(" ");
  return new Promise((ok) => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `& { ${PS} } '${n.replaceAll("'", "''")}'${args ? " " + args : ""}`],
    { timeout: 30000, windowsHide: true }, (e, out) => ok(e ? null : String(out).trim().split(/\r?\n/).filter(Boolean).at(-1) ?? null)));
}
