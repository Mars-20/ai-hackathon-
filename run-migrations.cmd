@echo off
setlocal
call "%~dp0scripts\push-remote-migrations.cmd"
exit /b %ERRORLEVEL%
