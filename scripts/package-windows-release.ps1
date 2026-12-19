$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -LiteralPath (Join-Path $root 'VERSION') -Raw).Trim()
$dist = Join-Path $root 'dist'
$stage = Join-Path $dist ("OpenSkydive-Windows-" + $version)
$zip = Join-Path $dist ("OpenSkydive-Windows-" + $version + ".zip")

$distFull = [IO.Path]::GetFullPath($dist)
$stageFull = [IO.Path]::GetFullPath($stage)
if (-not $stageFull.StartsWith($distFull + [IO.Path]::DirectorySeparatorChar)) {
    throw "Unexpected staging path: $stageFull"
}
if (Test-Path -LiteralPath $stageFull) { Remove-Item -LiteralPath $stageFull -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stageFull | Out-Null

$files = @('package.json','package-lock.json','README.md','README-macOS.md','LICENSE','NOTICE.md','WINDOWS-INSTALL.md','VERSION','windows-start.cmd','windows-stop.cmd','windows-agent.cmd','windows-hud.cmd','windows-settings.cmd','windows-ask.cmd')
foreach ($f in $files) {
    $src = Join-Path $root $f
    if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination (Join-Path $stageFull $f) -Force }
}

foreach ($dir in @('bin','src','test','scripts','docs','feedback-worker')) {
    $src = Join-Path $root $dir
    if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination (Join-Path $stageFull $dir) -Recurse -Force }
}

$nativeDst = Join-Path $stageFull 'native-win'
New-Item -ItemType Directory -Force -Path $nativeDst | Out-Null
foreach ($f in @('Cargo.toml','Cargo.lock','README.md')) {
    $src = Join-Path $root ("native-win\" + $f)
    if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination (Join-Path $nativeDst $f) -Force }
}
Copy-Item -LiteralPath (Join-Path $root 'native-win\src') -Destination (Join-Path $nativeDst 'src') -Recurse -Force
$helperDst = Join-Path $nativeDst 'target\release'
New-Item -ItemType Directory -Force -Path $helperDst | Out-Null
$helper = Join-Path $root 'native-win\target\release\openskydive-native.exe'
if (-not (Test-Path -LiteralPath $helper)) { throw 'Missing native-win\target\release\openskydive-native.exe' }
Copy-Item -LiteralPath $helper -Destination (Join-Path $helperDst 'openskydive-native.exe') -Force

$shellDst = Join-Path $stageFull 'windows-shell'
New-Item -ItemType Directory -Force -Path (Join-Path $shellDst 'bin') | Out-Null
foreach ($f in @('OpenSkydiveHud.cs','HudUi.cs','HudControls.cs','HudForm.cs','Dialogs.cs','VoiceCapture.cs','LocalAsrClient.cs','VoiceModelsClient.cs','CursorOverlay.cs','RunBadgeForm.cs','build.cmd','voice_transcribe.py','OpenSkydiveHud.ico')) {
    $src = Join-Path $root ("windows-shell\" + $f)
    if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination (Join-Path $shellDst $f) -Force }
}
$hud = Join-Path $root 'windows-shell\bin\OpenSkydiveHud.exe'
if (-not (Test-Path -LiteralPath $hud)) { throw 'Missing windows-shell\bin\OpenSkydiveHud.exe' }
Copy-Item -LiteralPath $hud -Destination (Join-Path $shellDst 'bin\OpenSkydiveHud.exe') -Force

if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
Compress-Archive -Path (Join-Path $stageFull '*') -DestinationPath $zip -CompressionLevel Optimal
Write-Output "PACKAGED=$zip"
