@echo off
cd /d "%~dp0"
set PYTHONUTF8=1
python "%~dp0scripts\windows-agent.py" %*
