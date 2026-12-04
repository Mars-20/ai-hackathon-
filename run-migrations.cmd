@echo off
setlocal

set "PROJECT_DIR=%~dp0"
set "PROJECT_REF=%SUPABASE_PROJECT_REF%"

if not defined PROJECT_REF (
  echo Set SUPABASE_PROJECT_REF to the target Supabase project ref first.
  exit /b 2
)

where supabase >nul 2>&1
if errorlevel 1 (
  echo Supabase CLI was not found on PATH.
  exit /b 3
)

echo Pending migration history for %PROJECT_REF%:
supabase migration list --remote=%PROJECT_REF% --workdir "%PROJECT_DIR%"
if errorlevel 1 (
  echo Could not read migration history. No migrations were applied.
  exit /b 4
)

echo.
set "CONFIRM="
set /p "CONFIRM=Apply the pending migrations to %PROJECT_REF%? Type y to continue: "
if /i not "%CONFIRM%"=="y" (
  echo Cancelled. No migrations were applied.
  exit /b 0
)

supabase migration up --remote=%PROJECT_REF% --workdir "%PROJECT_DIR%"
if errorlevel 1 (
  echo Migration application failed. Review the Supabase CLI output.
  exit /b 5
)

echo.
echo Migrations applied successfully.
exit /b 0
