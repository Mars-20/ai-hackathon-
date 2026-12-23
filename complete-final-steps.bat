@echo off
setlocal
call "%~dp0run-migration-and-deploy.bat"
exit /b %ERRORLEVEL%
