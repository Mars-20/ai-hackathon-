@echo off
REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
REM Complete Deployment Script - F-036 Telegram Integration
REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

echo.
echo ========================================
echo   AI-OS Complete Deployment Script
echo   F-036 Telegram Integration
echo ========================================
echo.

cd /d "d:\Downloads\Ai_OS"

REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
REM Step 1: Git Push
REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

echo.
echo [1/3] Pushing to GitHub...
echo ----------------------------------------

git push -u origin audit/aaw-20261203

if %ERRORLEVEL% NEQ 0 (
    echo ERROR: Git push failed!
    echo Please check your network connection and GitHub credentials.
    pause
    exit /b 1
)

echo SUCCESS: Changes pushed to GitHub!
echo.

REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
REM Step 2: Run Supabase Migrations
REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

echo.
echo [2/3] Running Supabase Migrations...
echo ----------------------------------------

REM Check if Supabase CLI is installed
where supabase >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo WARNING: Supabase CLI not found!
    echo.
    echo Please install it first:
    echo   npm install -g supabase
    echo.
    echo Or use the web UI to run migrations manually.
    echo Migration file: apps\web\supabase\migrations\0012_telegram_user_links.sql
    pause
    goto skip_migrations
)

echo Linking to Supabase project...
supabase link --project-ref your-project-ref

if %ERRORLEVEL% NEQ 0 (
    echo ERROR: Failed to link Supabase project!
    echo.
    echo Please run this manually:
    echo   1. supabase link --project-ref your-project-ref
    echo   2. supabase db push
    echo.
    pause
    goto skip_migrations
)

echo Running migrations...
supabase db push

if %ERRORLEVEL% NEQ 0 (
    echo WARNING: Migrations may have failed!
    echo Check the output above for details.
    pause
) else (
    echo SUCCESS: Migrations applied!
)

:skip_migrations
echo.

REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
REM Step 3: Verify Deployment
REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

echo.
echo [3/3] Deployment Verification
echo ----------------------------------------

echo.
echo Deployment Summary:
echo   - Git Push: DONE
echo   - Database Migration: Check above
echo   - Next Steps: See below
echo.

echo.
echo ========================================
echo   NEXT STEPS
echo ========================================
echo.
echo 1. Set Environment Variables in Vercel:
echo    - TELEGRAM_BOT_TOKEN
echo    - TELEGRAM_WEBHOOK_URL
echo.
echo 2. Deploy to Vercel:
echo    - Push will trigger auto-deployment
echo    - Or run: vercel --prod
echo.
echo 3. Test Telegram Bot:
echo    - Send /start to your bot
echo    - Verify webhook is registered
echo.
echo 4. Manual Migration (if needed):
echo    - Open Supabase Dashboard
echo    - Go to SQL Editor
echo    - Run: apps\web\supabase\migrations\0012_telegram_user_links.sql
echo.
echo ========================================
echo.

pause
