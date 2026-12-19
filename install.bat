@echo off
setlocal
cd /d "%~dp0"

where py >nul 2>nul
if %ERRORLEVEL%==0 (
  py -3 install.py %*
  exit /b %ERRORLEVEL%
)

where python >nul 2>nul
if %ERRORLEVEL%==0 (
  python install.py %*
  exit /b %ERRORLEVEL%
)

echo Python 3.11 or newer is required, but no python interpreter was found.
exit /b 1
