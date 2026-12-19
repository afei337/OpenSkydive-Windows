# Builds the Windows release: the app, the native helper, a pinned Node runtime and the service, staged in the
# layout the installed app expects, then OpenSkydive-Setup-<version>.exe (Inno Setup) and the same file as
# OpenSkydive-Setup.exe. Every exe is signed first when signing is configured (sign.ps1); the result says so.
#   .\app-win\package.ps1 -Version 0.1.1 [-OutDir <dir>] [-RequireSigning]
# Layout under %LOCALAPPDATA%\Programs\OpenSkydive:
#   OpenSkydive.exe (+ .NET and Windows App SDK files)   app-win, self-contained
#   openskydive-native.exe                               native-win (src/platform/win32.js helperCandidates)
#   runtime\node.exe                                     ServiceSupervisor.FindNodeBinary
#   service\bin, src, skills, package.json, node_modules ServiceSupervisor.FindServiceScript
# Writes <OutDir>\windows.json: version, files, sha256 and whether they are signed.
param(
    [Parameter(Mandatory = $true)][string]$Version,
    [string]$OutDir = "",
    [switch]$RequireSigning
)

$ErrorActionPreference = "Stop"
# English tool output, so build logs read the same on every host language.
$env:DOTNET_CLI_UI_LANGUAGE = "en"
$env:VSLANG = "1033"
$appWin = Split-Path -Parent $MyInvocation.MyCommand.Path
$repo = Split-Path -Parent $appWin
if (-not $OutDir) { $OutDir = Join-Path $appWin "dist" }
$work = Join-Path $appWin "package"
$stage = Join-Path $work "OpenSkydive"

# Node runtime pinned by version and SHA256 (nodejs.org SHASUMS256.txt for v26.15.0, LTS).
$nodeVersion = "v26.15.0"
$nodeZip = "node-$nodeVersion-win-x64.zip"
$nodeSha = "879421a4c4fc4c77a55c8e12ac1e1dadb3c4d4a52292d89d86a853468ba97f53"

function Step($text) { Write-Host "==> $text" }
function Check-Exit($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed ($LASTEXITCODE)" } }

function Find-Iscc {
    if ($env:OPENSKYDIVE_ISCC) { return $env:OPENSKYDIVE_ISCC }
    foreach ($dir in @("$env:LOCALAPPDATA\Programs\Inno Setup 7", "$env:LOCALAPPDATA\Programs\Inno Setup 6",
                       "${env:ProgramFiles(x86)}\Inno Setup 7", "${env:ProgramFiles(x86)}\Inno Setup 6", "$env:ProgramFiles\Inno Setup 7")) {
        $p = Join-Path $dir "ISCC.exe"
        if (Test-Path $p) { return $p }
    }
    throw "Inno Setup not found: install it (innosetup-7.x.exe /CURRENTUSER) or set OPENSKYDIVE_ISCC"
}

$iscc = Find-Iscc
& (Join-Path $appWin "sign.ps1") -Check
$signing = $LASTEXITCODE -eq 0
if (-not $signing -and $RequireSigning) { throw "signing is required but not configured" }

Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $work
New-Item -ItemType Directory -Force $stage, $OutDir | Out-Null

Step "App $Version"
& (Join-Path $appWin "build.ps1") -Configuration Release -Platform x64 -Version $Version -Clean
Check-Exit "build.ps1"
Copy-Item -Recurse (Join-Path $appWin "build\*") $stage

Step "Native helper"
Push-Location (Join-Path $repo "native-win")
try { cargo build --release --locked; Check-Exit "cargo build" } finally { Pop-Location }
Copy-Item (Join-Path $repo "native-win\target\release\openskydive-native.exe") $stage

Step "Node runtime $nodeVersion"
$cache = Join-Path $env:LOCALAPPDATA "openskydive-build"
New-Item -ItemType Directory -Force $cache | Out-Null
$zip = Join-Path $cache $nodeZip
if (-not (Test-Path $zip) -or (Get-FileHash $zip -Algorithm SHA256).Hash -ne $nodeSha) {
    Invoke-WebRequest "https://nodejs.org/dist/$nodeVersion/$nodeZip" -OutFile $zip -TimeoutSec 300
}
if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $nodeSha) { throw "$nodeZip does not match its pinned SHA256" }
$unzipped = Join-Path $work "node"
Expand-Archive $zip $unzipped
New-Item -ItemType Directory -Force (Join-Path $stage "runtime") | Out-Null
Copy-Item (Join-Path $unzipped "node-$nodeVersion-win-x64\node.exe") (Join-Path $stage "runtime")
Copy-Item (Join-Path $unzipped "node-$nodeVersion-win-x64\LICENSE") (Join-Path $stage "runtime\LICENSE")

Step "Service"
$service = Join-Path $stage "service"
New-Item -ItemType Directory -Force $service | Out-Null
foreach ($item in @("bin", "src", "skills", "package.json", "package-lock.json", "LICENSE", "NOTICE.md")) {
    Copy-Item -Recurse (Join-Path $repo $item) $service
}
# The package's own version, so /health and the update check agree with the installer.
$pkgPath = Join-Path $service "package.json"
$pkg = Get-Content $pkgPath -Raw | ConvertFrom-Json
if ($pkg.version -ne $Version) {
    # A release builds from its version commit, so this only happens in a trial build of another commit.
    Write-Warning "package.json is $($pkg.version); the staged copy says $Version"
    $text = (Get-Content $pkgPath -Raw) -replace '"version":\s*"[^"]*"', "`"version`": `"$Version`""
    [IO.File]::WriteAllText($pkgPath, $text)
}
Push-Location $service
try {
    # npm from PATH installs; the bundled node.exe runs the result.
    npm ci --omit=dev --no-audit --no-fund --ignore-scripts; Check-Exit "npm ci"
} finally { Pop-Location }
# Smoke: the bundled node resolves the production modules and loads the CLI.
Push-Location $service
try {
    & (Join-Path $stage "runtime\node.exe") --input-type=module -e "await import('@modelcontextprotocol/sdk/server/index.js')"; Check-Exit "service module check"
    & (Join-Path $stage "runtime\node.exe") bin\openskydive.js help | Out-Null; Check-Exit "service CLI check"
} finally { Pop-Location }

$exes = Get-ChildItem $stage -Recurse -Include *.exe | Where-Object { $_.FullName -notlike "*\node_modules\*" } | ForEach-Object FullName
if ($signing) {
    # Ours only: node.exe and the Microsoft runtime executables already carry their publishers' signatures.
    $unsigned = @($exes | Where-Object { (Get-AuthenticodeSignature $_).Status -ne "Valid" })
    Step "Sign $($unsigned.Count) executables"
    & (Join-Path $appWin "sign.ps1") @unsigned
    Check-Exit "sign.ps1"
}

Step "Installer"
$isccArgs = @("/Q", "/DAppVersion=$Version", "/DStageDir=$stage", "/DOutDir=$OutDir",
              "/DIconFile=$(Join-Path $appWin 'src\OpenSkydive.Win\Assets\OpenSkydive.ico')")
if ($signing) {
    $signer = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $appWin 'sign.ps1')`" `$f"
    $isccArgs += @("/DSign", "/Sosd=$signer")
}
& $iscc @isccArgs (Join-Path $appWin "installer\OpenSkydive.iss")
Check-Exit "ISCC"
$setup = Join-Path $OutDir "OpenSkydive-Setup-$Version.exe"
$stable = Join-Path $OutDir "OpenSkydive-Setup.exe"
Copy-Item $setup $stable -Force

$signedAll = $signing -and ((Get-AuthenticodeSignature $setup).Status -eq "Valid")
$result = [ordered]@{
    version = $Version
    setup = $setup
    setup_sha256 = (Get-FileHash $setup -Algorithm SHA256).Hash.ToLowerInvariant()
    stable = $stable
    size = (Get-Item $setup).Length
    node = $nodeVersion
    signed = [bool]$signedAll
    executables = @($exes | ForEach-Object { [ordered]@{ file = $_.Substring($stage.Length + 1); signature = "$((Get-AuthenticodeSignature $_).Status)" } })
}
$result | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 (Join-Path $OutDir "windows.json")
Step "Done: $setup (signed: $signedAll)"
