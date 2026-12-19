# Compiles (if needed) and runs the read-only Weixin.exe memory scanner for the WeChat 4.x
# V2 .dat image AES key. Prints the scanner output; a hit line looks like "FOUND <32 hex>".
param(
    [string]$PrivateDir = "D:\Codex\wechat-private",
    [Parameter(ValueFromRemainingArguments = $true)][string[]]$ScanArgs
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$src = Join-Path $root "src\wechat\win\WxImageKeyScan.cs"
$tools = Join-Path $PrivateDir "tools"
$exe = Join-Path $tools "WxImageKeyScan.exe"
New-Item -ItemType Directory -Force -Path $tools | Out-Null

function Compile-Scanner {
    $csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
    if (-not (Test-Path -LiteralPath $csc)) {
        $csc = (Get-ChildItem -LiteralPath "C:\Windows\Microsoft.NET\Framework64" -Recurse -Filter csc.exe -ErrorAction SilentlyContinue | Select-Object -First 1).FullName
    }
    if (-not $csc) { throw "csc.exe not found; .NET Framework 4 is required" }
    & $csc /nologo /optimize+ /platform:x64 "/out:$exe" $src | Out-Null
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $exe)) { throw "failed to compile WxImageKeyScan.cs" }
}

if (-not (Test-Path -LiteralPath $exe) -or (Get-Item -LiteralPath $src).LastWriteTimeUtc -gt (Get-Item -LiteralPath $exe).LastWriteTimeUtc) {
    Compile-Scanner
}
if (-not $ScanArgs -or $ScanArgs.Count -eq 0) {
    Write-Error "usage: wechat-image-key.ps1 <PrivateDir> <pid|all|exe:Name> <stride> <rw|ro|all> [ascii|utf16|watch] <oracle.dat>..."
    exit 2
}
& $exe @ScanArgs
exit $LASTEXITCODE
