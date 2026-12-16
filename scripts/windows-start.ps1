$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$state = Join-Path $env:LOCALAPPDATA "OpenSkydive"
New-Item -ItemType Directory -Force -Path $state | Out-Null
$pidFile = Join-Path $state "service.pid"
$outLog = Join-Path $state "service.stdout.log"
$errLog = Join-Path $state "service.stderr.log"

try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:18790/health" -TimeoutSec 2
    if ($health) {
        Write-Output "OpenSkydive is already running: http://127.0.0.1:18790/mcp"
        exit 0
    }
} catch {}

$node = (Get-Command node.exe).Source
$p = Start-Process -FilePath $node -ArgumentList "bin/openskydive.js", "serve" `
    -WorkingDirectory $root -WindowStyle Hidden `
    -RedirectStandardOutput $outLog -RedirectStandardError $errLog -PassThru
Set-Content -LiteralPath $pidFile -Value $p.Id

for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Milliseconds 500
    try {
        $health = Invoke-RestMethod -Uri "http://127.0.0.1:18790/health" -TimeoutSec 2
        if ($health) {
            Write-Output "OpenSkydive started (PID $($p.Id)): http://127.0.0.1:18790/mcp"
            exit 0
        }
    } catch {}
}

Write-Error "OpenSkydive did not answer on port 18790. See $errLog"
exit 1
