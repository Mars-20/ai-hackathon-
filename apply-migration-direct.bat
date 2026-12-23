@echo off
setlocal
if not defined SUPABASE_ACCESS_TOKEN (
    echo ERROR: Set SUPABASE_ACCESS_TOKEN in the environment.
    exit /b 1
)
if not defined SUPABASE_PROJECT_REF (
    echo ERROR: Set SUPABASE_PROJECT_REF to the intended hosted project.
    exit /b 1
)
call "%~dp0scripts\push-remote-migrations.cmd"
exit /b %ERRORLEVEL%
