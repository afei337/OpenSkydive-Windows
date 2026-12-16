@echo off
setlocal
cd /d "%~dp0"
if not exist bin mkdir bin
set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
set "SPEECH=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\WPF\System.Speech.dll"
if not exist "%SPEECH%" set "SPEECH=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\WPF\System.Speech.dll"
if not exist "%CSC%" (
  echo Could not find the .NET Framework C# compiler.
  exit /b 1
)
"%CSC%" /nologo /target:winexe /out:bin\OpenSkydiveHud.exe /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll /r:System.Core.dll /r:"%SPEECH%" OpenSkydiveHud.cs
if errorlevel 1 exit /b 1
echo Built windows-shell\bin\OpenSkydiveHud.exe
