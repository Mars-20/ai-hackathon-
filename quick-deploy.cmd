@echo off
REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
REM QUICK DEPLOY - One Command to Rule Them All
REM ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

cd /d "d:\Downloads\Ai_OS"

echo.
echo ============================================================
echo   QUICK DEPLOY - F-036 Telegram Integration
echo ============================================================
echo.
echo This will:
echo   1. Push code to GitHub
echo   2. Apply Supabase migrations
echo   3. Show next steps
echo.
echo Press Ctrl+C to cancel, or
pause

cls

REM ━━━━ STEP 1: Git Push ━━━━
echo.
echo [1/2] Git Push...
echo ============================================================
git push -u origin audit/aaw-20261203
echo.
if %ERRORLEVEL% EQU 0 (
    echo [OK] Pushed to GitHub!
) else (
    echo [!!] Push failed - check output above
)
echo.
pause

REM ━━━━ STEP 2: Supabase Migration ━━━━
echo.
echo [2/2] Supabase Migration...
echo ============================================================
echo.
echo Trying supabase db push...
supabase db push 2>nul
if %ERRORLEVEL% EQU 0 (
    echo [OK] Migration applied!
    goto success
)

echo Trying supabase db execute...
supabase db execute -f "apps\web\supabase\migrations\0012_telegram_user_links.sql" 2>nul
if %ERRORLEVEL% EQU 0 (
    echo [OK] Migration applied!
    goto success
)

echo.
echo [!!] Automatic migration failed!
echo.
echo MANUAL STEPS:
echo 1. Go to: https://app.supabase.com/project/your-project/sql
echo 2. Copy this file: apps\web\supabase\migrations\0012_telegram_user_links.sql
echo 3. Paste and run in SQL Editor
echo.
echo Opening file for you...
start notepad "apps\web\supabase\migrations\0012_telegram_user_links.sql"
echo.
pause

:success
cls
echo.
echo ============================================================
echo   SUCCESS! Next Steps:
echo ============================================================
echo.
echo 1. Set Environment Variables in Vercel:
echo.
echo    vercel env add TELEGRAM_BOT_TOKEN
echo    # Enter: 9292297412:AAFS55yGdDCdA1LXnd-iMzbljHb5DhoJSjc
echo.
echo    vercel env add TELEGRAM_WEBHOOK_URL  
echo    # Enter: https://ai-hackathon-gray.vercel.app/api/telegram/webhook
echo.
echo 2. Deploy to Vercel (auto-triggered by push):
echo    - Or manually: vercel --prod
echo.
echo 3. Test Telegram Bot:
echo    - Send: /start
echo    - Verify webhook: 
echo      https://api.telegram.org/bot[TOKEN]/getWebhookInfo
echo.
echo 4. Check Documentation:
echo    .agents\tasks\TELEGRAM-BOT-COMMANDS.md
echo.
echo ============================================================
echo.
pause
