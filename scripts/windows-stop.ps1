$pidFile = Join-Path $env:LOCALAPPDATA "OpenSkydive\service.pid"
if (-not (Test-Path -LiteralPath $pidFile)) {
    Write-Output "No OpenSkydive service.pid file; nothing to stop."
    exit 0
}

$servicePid = [int](Get-Content -LiteralPath $pidFile)
$process = Get-Process -Id $servicePid -ErrorAction SilentlyContinue
if (-not $process) {
    Write-Output "Service PID $servicePid is not running."
    exit 0
}

$info = Get-CimInstance Win32_Process -Filter "ProcessId = $servicePid" -ErrorAction SilentlyContinue
$commandLine = if ($info) { [string]$info.CommandLine } else { "" }
if ($process.ProcessName -eq "node" -and $commandLine -match "openskydive\.js" -and $commandLine -match "serve") {
    Stop-Process -Id $servicePid -Force
    Write-Output "Stopped OpenSkydive service PID $servicePid."
} else {
    Write-Error "PID $servicePid is not the OpenSkydive service; refusing to stop it."
    exit 1
}
