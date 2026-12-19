; OpenSkydive per-user installer (Inno Setup 7). Compiled by app-win/package.ps1 from a staged directory:
;   ISCC /DAppVersion=X.Y.Z /DStageDir=<stage> /DOutDir=<out> [/DSign /Sosd=<sign command>] OpenSkydive.iss
; It installs to %LOCALAPPDATA%\Programs\OpenSkydive with no elevation: the app, runtime\node.exe, service\ and
; openskydive-native.exe, where the app (ServiceSupervisor.cs) and the service (src/platform/win32.js) look for them.
; Running a newer Setup over an install upgrades it in place (same AppId), which is how the app updates itself.
; Uninstall removes the program, its Start menu entry, the openskydive:// scheme and the start-at-login value;
; settings and state in %APPDATA%\OpenSkydive and %LOCALAPPDATA%\OpenSkydive stay, as on macOS.

#ifndef AppVersion
  #error Pass /DAppVersion=X.Y.Z
#endif
#ifndef StageDir
  #error Pass /DStageDir=<staged app directory>
#endif
#ifndef IconFile
  #define IconFile StageDir + "\Assets\OpenSkydive.ico"
#endif
#ifndef OutDir
  #define OutDir "."
#endif

[Setup]
AppId={{6C1F3E0B-7A57-4E0C-9D7B-5B0A2E61C0D5}
AppName=OpenSkydive
AppVersion={#AppVersion}
AppVerName=OpenSkydive {#AppVersion}
AppPublisher=OpenSkydive
AppPublisherURL=https://openskydive.bot
AppSupportURL=https://github.com/Mars-CRM-Agent/OpenSkydive/issues
AppUpdatesURL=https://github.com/Mars-CRM-Agent/OpenSkydive/releases
VersionInfoVersion={#AppVersion}
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=
DefaultDirName={userpf}\OpenSkydive
DisableDirPage=yes
DefaultGroupName=OpenSkydive
DisableProgramGroupPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.19041
OutputDir={#OutDir}
OutputBaseFilename=OpenSkydive-Setup-{#AppVersion}
SetupIconFile={#IconFile}
UninstallDisplayIcon={app}\OpenSkydive.exe
UninstallDisplayName=OpenSkydive
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no
UsePreviousTasks=yes
#ifdef Sign
SignTool=osd
SignedUninstaller=yes
#endif

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "zhhans"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"
Name: "zhhant"; MessagesFile: "compiler:Languages\ChineseTraditional.isl"

[CustomMessages]
en.StartAtLogin=Start OpenSkydive when I sign in
zhhans.StartAtLogin=登录时启动 OpenSkydive
zhhant.StartAtLogin=登入時啟動 OpenSkydive
en.DesktopIcon=Create a desktop shortcut
zhhans.DesktopIcon=创建桌面快捷方式
zhhant.DesktopIcon=建立桌面捷徑
en.LaunchApp=Open OpenSkydive
zhhans.LaunchApp=打开 OpenSkydive
zhhant.LaunchApp=打開 OpenSkydive

[Tasks]
Name: "startatlogin"; Description: "{cm:StartAtLogin}"
Name: "desktopicon"; Description: "{cm:DesktopIcon}"; Flags: unchecked

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[InstallDelete]
; An upgrade replaces the service and runtime whole, so files a newer version dropped do not linger.
Type: filesandordirs; Name: "{app}\service"
Type: filesandordirs; Name: "{app}\runtime"

[Icons]
Name: "{userprograms}\OpenSkydive"; Filename: "{app}\OpenSkydive.exe"
Name: "{userdesktop}\OpenSkydive"; Filename: "{app}\OpenSkydive.exe"; Tasks: desktopicon

[Registry]
; The same keys and quoting as ProtocolRegistrar.cs and StartupRegistrar.cs, which also keep them current.
Root: HKCU; Subkey: "Software\Classes\openskydive"; ValueType: string; ValueName: ""; ValueData: "URL:OpenSkydive Protocol"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\openskydive"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\openskydive\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: """{app}\OpenSkydive.exe"",0"
Root: HKCU; Subkey: "Software\Classes\openskydive\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\OpenSkydive.exe"" ""%1"""
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "OpenSkydive"; ValueData: """{app}\OpenSkydive.exe"""; Tasks: startatlogin; Flags: uninsdeletevalue

[Run]
Filename: "{app}\OpenSkydive.exe"; Description: "{cm:LaunchApp}"; Flags: nowait postinstall skipifsilent
; A silent run with /RELAUNCH (the in-app update) opens the new version when it is done.
Filename: "{app}\OpenSkydive.exe"; Flags: nowait; Check: RelaunchAfterSilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}"

[Code]
function RelaunchAfterSilent: Boolean;
begin
  Result := WizardSilent and (Pos('/RELAUNCH', Uppercase(GetCmdTail)) > 0);
end;

// Stops every process whose executable lives under the install directory (the app, its node service and the
// detached native helper, which Restart Manager does not see) and every child of that node service (the
// Antigravity decider it runs, whose MCP server is the install's own node.exe and which would start it again).
// Passes repeat, 0.7 s apart, until one finds nothing, so a helper or MCP server started again in the meantime
// (a request in flight while the service stops) is stopped too; at most 6 passes. Setup's own process chain is
// never stopped: the in-app update starts setup from OpenSkydive.exe. Other node.exe processes are left alone.
// Setup and the uninstaller are 32-bit: {sysnative} runs the 64-bit PowerShell, and Win32_Process.ExecutablePath
// (unlike Get-Process .Path, empty for a 64-bit process seen from a 32-bit one) names every process's image.
procedure StopInstalledProcesses(Dir: String);
var
  Code: Integer;
  Script: String;
begin
  if not DirExists(Dir) then Exit;
  Script :=
    '$d = ''' + AddBackslash(Dir) + '''; $up = @{}; ' +
    'for ($i = 0; $i -lt 6; $i++) { ' +
    '  $all = @(Get-CimInstance Win32_Process); $by = @{}; foreach ($p in $all) { $by[[int]$p.ProcessId] = $p }; ' +
    '  $p = $by[[int]$PID]; while ($p -and -not $up.ContainsKey([int]$p.ProcessId)) { $up[[int]$p.ProcessId] = 1; $p = $by[[int]$p.ParentProcessId] }; ' +
    '  $own = @($all | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($d, [StringComparison]::OrdinalIgnoreCase) }); ' +
    '  $svc = @($own | Where-Object { $_.Name -eq ''node.exe'' }); ' +
    '  $kids = @($all | Where-Object { $c = $_; @($svc | Where-Object { $_.ProcessId -eq $c.ParentProcessId -and $c.CreationDate -ge $_.CreationDate }).Count -gt 0 }); ' +
    '  $kill = @($own + $kids | Where-Object { -not $up.ContainsKey([int]$_.ProcessId) }); ' +
    '  if ($kill.Count -eq 0) { break }; ' +
    '  foreach ($k in $kill) { Stop-Process -Id $k.ProcessId -Force -ErrorAction SilentlyContinue }; ' +
    '  Start-Sleep -Milliseconds 700; ' +
    '}';
  Exec(ExpandConstant('{sysnative}\WindowsPowerShell\v1.0\powershell.exe'), '-NoProfile -NonInteractive -Command "' + Script + '"',
    '', SW_HIDE, ewWaitUntilTerminated, Code);
  Sleep(300);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  StopInstalledProcesses(ExpandConstant('{app}'));
  Result := '';
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then
  begin
    StopInstalledProcesses(ExpandConstant('{app}'));
    // The app writes these itself (Settings > Start at Login, first launch), so remove them even when the
    // installer did not create them.
    RegDeleteValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Run', 'OpenSkydive');
    RegDeleteKeyIncludingSubkeys(HKCU, 'Software\Classes\openskydive');
  end;
end;
