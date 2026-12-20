@echo off
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0" || exit /b 1
set "PYW=%LOCALAPPDATA%\Programs\Python\Python312\pythonw.exe"
if not exist "%PYW%" set "PYW="
for %%I in (pythonw.exe pyw.exe) do if not defined PYW set "PYW=%%~$PATH:I"
if not defined PYW (
    echo Relay needs Python 3.12 for Windows. Install it and run Relay.cmd again.
    pause
    exit /b 1
)
start "" "%PYW%" -B -X utf8 "%~dp0relay.py"
