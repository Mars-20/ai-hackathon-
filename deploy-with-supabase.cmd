@echo off
REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
REM Complete Deployment Script with Supabase Migrations
REM F-036 Telegram Integration + All Remaining Migrations
REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

setlocal enabledelayedexpansion

echo.
echo ========================================
echo   AI-OS Complete Deployment
echo   Telegram Integration + Migrations
echo ========================================
echo.

cd /d "d:\Downloads\Ai_OS"

REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
REM Step 1: Git Status Check
REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

echo.
echo [1/5] Checking Git Status...
echo ----------------------------------------

git status --short
git log -1 --oneline

echo.
echo Current branch:
git branch --show-current

echo.

REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
REM Step 2: Git Push
REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

echo.
echo [2/5] Pushing to GitHub...
echo ----------------------------------------

git push -u origin audit/aaw-20261203

if %ERRORLEVEL% NEQ 0 (
    echo.
    echo ERROR: Git push failed!
    echo.
    echo Possible reasons:
    echo   - Network connection issue
    echo   - Authentication required
    echo   - Branch already exists
    echo.
    echo Please check and try again manually:
    echo   git push -u origin audit/aaw-20261203
    echo.
    set "PUSH_FAILED=1"
    pause
) else (
    echo.
    echo SUCCESS: Changes pushed to GitHub!
    echo Branch: audit/aaw-20261203
    echo.
    set "PUSH_FAILED=0"
)

REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
REM Step 3: Check Supabase CLI
REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

echo.
echo [3/5] Checking Supabase CLI...
echo ----------------------------------------

where supabase >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo WARNING: Supabase CLI not found!
    echo.
    echo Installation options:
    echo   1. npm install -g supabase
    echo   2. scoop install supabase
    echo   3. Download from: https://github.com/supabase/cli/releases
    echo.
    echo Skipping migrations...
    set "SKIP_MIGRATIONS=1"
    pause
    goto manual_migration_instructions
) else (
    supabase --version
    echo.
    echo SUCCESS: Supabase CLI found!
    set "SKIP_MIGRATIONS=0"
)

REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
REM Step 4: Run Supabase Migrations
REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

if "%SKIP_MIGRATIONS%"=="1" goto manual_migration_instructions

echo.
echo [4/5] Running Supabase Migrations...
echo ----------------------------------------

REM Check if .env file exists and has DATABASE_URL
if exist .env (
    findstr /C:"DATABASE_URL" .env >nul 2>&1
    if %ERRORLEVEL% EQU 0 (
        echo Found DATABASE_URL in .env
    ) else (
        echo WARNING: DATABASE_URL not found in .env
    )
) else (
    echo WARNING: .env file not found
)

echo.
echo Checking Supabase project link...
supabase status 2>nul
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo Project not linked. Please link first:
    echo.
    set /p PROJECT_REF="Enter your Supabase Project Ref (or press Enter to skip): "
    
    if not "!PROJECT_REF!"=="" (
        echo Linking to project: !PROJECT_REF!
        supabase link --project-ref !PROJECT_REF!
        
        if %ERRORLEVEL% NEQ 0 (
            echo ERROR: Failed to link project!
            goto manual_migration_instructions
        )
    ) else (
        echo Skipping project link...
        goto manual_migration_instructions
    )
)

echo.
echo Running migration: 0012_telegram_user_links.sql
echo ----------------------------------------

REM Method 1: Use supabase db push (applies all pending migrations)
echo Attempting db push...
supabase db push

if %ERRORLEVEL% NEQ 0 (
    echo.
    echo WARNING: db push failed! Trying alternative method...
    echo.
    
    REM Method 2: Direct SQL execution via psql
    echo Attempting direct SQL execution...
    
    if exist "apps\web\supabase\migrations\0012_telegram_user_links.sql" (
        REM Try to execute directly with psql if available
        where psql >nul 2>&1
        if %ERRORLEVEL% EQU 0 (
            echo Executing via psql...
            psql %DATABASE_URL% -f "apps\web\supabase\migrations\0012_telegram_user_links.sql"
            
            if %ERRORLEVEL% EQU 0 (
                echo SUCCESS: Migration applied via psql!
            ) else (
                echo ERROR: psql execution failed!
                goto manual_migration_instructions
            )
        ) else (
            echo psql not found, trying Supabase CLI exec...
            
            REM Method 3: Use Supabase CLI to execute SQL
            supabase db execute -f "apps\web\supabase\migrations\0012_telegram_user_links.sql"
            
            if %ERRORLEVEL% EQU 0 (
                echo SUCCESS: Migration applied via Supabase CLI!
            ) else (
                echo ERROR: All migration methods failed!
                goto manual_migration_instructions
            )
        )
    ) else (
        echo ERROR: Migration file not found!
        echo Expected: apps\web\supabase\migrations\0012_telegram_user_links.sql
        goto manual_migration_instructions
    )
) else (
    echo.
    echo SUCCESS: Migrations applied successfully!
    echo.
)

REM Verify migration was applied
echo.
echo Verifying migration...
supabase db diff 2>nul
if %ERRORLEVEL% EQU 0 (
    echo Migration verification complete.
)

goto deployment_summary

:manual_migration_instructions
echo.
echo ========================================
echo   MANUAL MIGRATION REQUIRED
echo ========================================
echo.
echo Please run the migration manually:
echo.
echo Option 1 - Supabase Dashboard:
echo   1. Open: https://app.supabase.com/project/your-project/sql
echo   2. Copy contents of: apps\web\supabase\migrations\0012_telegram_user_links.sql
echo   3. Paste and run in SQL Editor
echo.
echo Option 2 - psql:
echo   psql [your-database-url] -f apps\web\supabase\migrations\0012_telegram_user_links.sql
echo.
echo Option 3 - Supabase CLI:
echo   supabase db execute -f apps\web\supabase\migrations\0012_telegram_user_links.sql
echo.
pause

REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
REM Step 5: Deployment Summary
REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

:deployment_summary

echo.
echo [5/5] Deployment Summary
echo ========================================

echo.
echo Status:
if "%PUSH_FAILED%"=="0" (
    echo   [OK] Git Push: SUCCESS
) else (
    echo   [!!] Git Push: FAILED - Needs manual push
)

if "%SKIP_MIGRATIONS%"=="0" (
    echo   [OK] Migrations: Attempted
) else (
    echo   [!!] Migrations: SKIPPED - Run manually
)

echo.
echo ========================================
echo   NEXT STEPS
echo ========================================
echo.
echo 1. Environment Variables (Vercel):
echo    ----------------------------------------
echo    Set these in Vercel Dashboard:
echo.
echo    TELEGRAM_BOT_TOKEN=9292297412:AAFS55yGdDCdA1LXnd-iMzbljHb5DhoJSjc
echo    TELEGRAM_WEBHOOK_URL=https://ai-hackathon-gray.vercel.app/api/telegram/webhook
echo.
echo    Commands:
echo      vercel env add TELEGRAM_BOT_TOKEN
echo      vercel env add TELEGRAM_WEBHOOK_URL
echo.
echo 2. Deploy to Vercel:
echo    ----------------------------------------
echo    Option A - Auto (via GitHub push): Already done!
echo    Option B - Manual: vercel --prod
echo.
echo 3. Verify Telegram Bot:
echo    ----------------------------------------
echo    a. Check webhook status:
echo       https://api.telegram.org/bot[TOKEN]/getWebhookInfo
echo.
echo    b. Test commands:
echo       /start - Welcome message
echo       /help  - Command list
echo       /trace - Last execution
echo.
echo 4. Verify Database:
echo    ----------------------------------------
echo    Check telegram_user_links table exists:
echo      SELECT * FROM telegram_user_links LIMIT 1;
echo.
echo 5. Documentation:
echo    ----------------------------------------
echo    - Full Commands: .agents\tasks\TELEGRAM-BOT-COMMANDS.md
echo    - Deployment: .agents\tasks\TELEGRAM-DEPLOYMENT-GUIDE.md
echo    - Developer: apps\web\src\lib\telegram\README.md
echo.
echo ========================================
echo.

echo Deployment script completed!
echo Check the output above for any errors.
echo.

pause
