@echo off
setlocal
title Pulse
cd /d "%~dp0backend"

rem Find Python. The "py" launcher is preferred: "python" can be the Microsoft Store stub.
where py >nul 2>nul
if not errorlevel 1 goto use_py
where python >nul 2>nul
if not errorlevel 1 goto use_python
goto no_python

:use_py
py -3 run.py %*
goto done

:use_python
python run.py %*
goto done

:no_python
echo.
echo   Pulse needs Python 3.10 or newer.
echo   Install it from https://www.python.org/downloads/
echo   and tick "Add Python to PATH", then run start.bat again.
echo.
start "" "https://www.python.org/downloads/"
pause
exit /b 1

:done
if errorlevel 1 pause
endlocal
