@echo off
setlocal
call "%~dp0scripts\push-remote-migrations.cmd"
if errorlevel 1 exit /b 1
echo Remote database migrations completed for the explicitly selected project.
exit /b 0
