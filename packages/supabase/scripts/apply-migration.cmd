@echo off
setlocal
call "%~dp0..\..\..\scripts\push-remote-migrations.cmd"
exit /b %ERRORLEVEL%
