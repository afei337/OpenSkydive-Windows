param(
    [ValidateSet("Debug", "Release")]
    [string]$Configuration = "Release",
    [ValidateSet("x64", "ARM64")]
    [string]$Platform = "x64",
    [switch]$NoPublish,
    [switch]$Clean,
    # Product version (package.json); the update check and the installer read it from the exe.
    [string]$Version = ""
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$proj = Join-Path $root "src\OpenSkydive.Win\OpenSkydive.Win.csproj"
$outDir = Join-Path $root "build"
$rid = if ($Platform -eq "ARM64") { "win-arm64" } else { "win-x64" }
# Assigned, not taken from an if-expression: PowerShell unrolls a one-element array into a string, and
# splatting a string passes its characters.
$versionArgs = @()
if ($Version) { $versionArgs = @("-p:Version=$Version") }

if ($Clean) {
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $outDir
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue (Join-Path $root "src\OpenSkydive.Win\bin")
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue (Join-Path $root "src\OpenSkydive.Win\obj")
}

Write-Host "==> Restoring OpenSkydive.Win ($rid)..."
dotnet restore $proj -r $rid
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> Building OpenSkydive.Win ($Configuration|$Platform)..."
dotnet build $proj -c $Configuration -p:Platform=$Platform --no-restore @versionArgs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if (-not $NoPublish) {
    Write-Host "==> Publishing self-contained to $outDir..."
    dotnet publish $proj -c $Configuration -r $rid -p:Platform=$Platform `
        -p:SelfContained=true -p:WindowsAppSDKSelfContained=true `
        --no-restore -o $outDir @versionArgs
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Write-Host "==> Published: $(Join-Path $outDir 'OpenSkydive.exe')"
}
