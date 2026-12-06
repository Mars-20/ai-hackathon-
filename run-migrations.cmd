@echo off
REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
REM Quick Supabase Migration Runner
REM Runs all pending migrations using multiple methods
REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

echo.
echo ========================================
echo   Supabase Migration Runner
echo ========================================
echo.

cd /d "d:\Downloads\Ai_OS"

REM Check which method to use
echo Select migration method:
echo.
echo 1. Supabase CLI (db push)
echo 2. Supabase CLI (direct execute)
echo 3. Manual SQL copy (open editor)
echo 4. All methods (try each until success)
echo.

set /p METHOD="Enter choice (1-4): "

if "%METHOD%"=="1" goto method_push
if "%METHOD%"=="2" goto method_execute
if "%METHOD%"=="3" goto method_manual
if "%METHOD%"=="4" goto method_all
goto invalid_choice

:method_push
echo.
echo Using: supabase db push
echo ----------------------------------------
supabase db push
if %ERRORLEVEL% EQU 0 (
    echo SUCCESS!
) else (
    echo FAILED! Try another method.
)
goto end

:method_execute
echo.
echo Using: supabase db execute
echo ----------------------------------------
echo.
echo Available migration files:
dir /b apps\web\supabase\migrations\*.sql
echo.
set /p MIGRATION_FILE="Enter migration filename (or press Enter for 0012): "

if "%MIGRATION_FILE%"=="" (
    set MIGRATION_FILE=0012_telegram_user_links.sql
)

supabase db execute -f "apps\web\supabase\migrations\%MIGRATION_FILE%"
if %ERRORLEVEL% EQU 0 (
    echo SUCCESS!
) else (
    echo FAILED! Try another method.
)
goto end

:method_manual
echo.
echo Opening migration file in editor...
echo ----------------------------------------
echo.
echo File: apps\web\supabase\migrations\0012_telegram_user_links.sql
echo.
echo Steps:
echo 1. File will open in your default editor
echo 2. Copy all contents
echo 3. Go to Supabase Dashboard SQL Editor
echo 4. Paste and run
echo.
pause

start notepad "apps\web\supabase\migrations\0012_telegram_user_links.sql"
echo.
echo Done! Press any key after running in Supabase Dashboard...
pause >nul
goto end

:method_all
echo.
echo Trying all methods...
echo ========================================
echo.

echo [Method 1] supabase db push
echo ----------------------------------------
supabase db push 2>nul
if %ERRORLEVEL% EQU 0 (
    echo SUCCESS! Migration applied.
    goto end
)
echo Failed, trying next method...
echo.

echo [Method 2] supabase db execute
echo ----------------------------------------
supabase db execute -f "apps\web\supabase\migrations\0012_telegram_user_links.sql" 2>nul
if %ERRORLEVEL% EQU 0 (
    echo SUCCESS! Migration applied.
    goto end
)
echo Failed, trying next method...
echo.

echo [Method 3] psql (if available)
echo ----------------------------------------
where psql >nul 2>&1
if %ERRORLEVEL% EQU 0 (
    echo DATABASE_URL required. Enter it now or press Enter to skip:
    set /p DB_URL=""
    if not "!DB_URL!"=="" (
        psql !DB_URL! -f "apps\web\supabase\migrations\0012_telegram_user_links.sql"
        if %ERRORLEVEL% EQU 0 (
            echo SUCCESS! Migration applied.
            goto end
        )
    )
)
echo psql not available or failed.
echo.

echo All automatic methods failed.
echo Please run migration manually (see instructions below).
goto method_manual

:invalid_choice
echo.
echo Invalid choice! Please run again and select 1-4.
pause
exit /b 1

:end
echo.
echo ========================================
echo   Migration Complete!
echo ========================================
echo.
echo Verification:
echo Run this query in Supabase Dashboard:
echo.
echo   SELECT table_name 
echo   FROM information_schema.tables 
echo   WHERE table_name = 'telegram_user_links';
echo.
echo Expected result: One row with 'telegram_user_links'
echo.
pause
