@echo off
cd /d "%~dp0"
if not exist "windows-shell\bin\OpenSkydiveHud.exe" call windows-shell\build.cmd
if errorlevel 1 exit /b 1
start "" "windows-shell\bin\OpenSkydiveHud.exe" --settings
