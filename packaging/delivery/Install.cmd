@echo off
rem The entry point the recipient double-clicks.
rem
rem A .cmd rather than the .ps1 directly, for two reasons: Windows does not run a
rem .ps1 on double-click (it opens in Notepad), and the machine's ExecutionPolicy
rem may be set to refuse the script. -ExecutionPolicy Bypass applies to this run
rem only and changes nothing on the machine.
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install.ps1"
if errorlevel 1 (
  echo.
  echo   The installation did not go through. See the message above.
  rem pause so the window stays open - a recipient double-clicks this, and a
  rem window that closes on failure takes the explanation with it.
  pause
  endlocal
  exit /b 1
)
endlocal
