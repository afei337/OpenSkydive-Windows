# Runs live-check.ps1 in the signed-in user's interactive session at normal integrity through a
# one-shot scheduled task (a remote shell has no desktop), waits for it, and unregisters the task.
param([string[]]$Apps, [int]$TimeoutSec = 180)
$ErrorActionPreference = 'Stop'
$name = 'openskydive-native-live-check'
$out = "$PSScriptRoot\..\target\live"
Remove-Item -Recurse -Force $out -ErrorAction SilentlyContinue
$arg = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSScriptRoot\live-check.ps1`""
# powershell -File passes each argument as one plain string: send the names comma-joined.
if ($Apps) { $arg += ' -Apps ' + ($Apps -join ',') }
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arg
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
Register-ScheduledTask -TaskName $name -Action $action -Principal $principal | Out-Null
Start-ScheduledTask -TaskName $name
$deadline = (Get-Date).AddSeconds($TimeoutSec)
while (-not (Test-Path "$out\done.txt") -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
$info = Get-ScheduledTaskInfo -TaskName $name
Unregister-ScheduledTask -TaskName $name -Confirm:$false
"task result: $($info.LastTaskResult); done: $(Test-Path "$out\done.txt")"
