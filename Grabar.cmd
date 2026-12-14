@echo off
rem Same as Jugar.cmd, but saves your breathing numbers (no video) to the recordings folder.
set "PATH=C:\Program Files\nodejs;%PATH%"
cd /d "%~dp0"
call npm.cmd start -- --record
