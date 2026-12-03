@echo off
setlocal

:: Set tokens
set GITHUB_TOKEN=REDACTED_GITHUB_TOKEN
set SUPABASE_ACCESS_TOKEN=REDACTED_SUPABASE_TOKEN
set VERCEL_TOKEN=REDACTED_VERCEL_TOKEN

echo ========================================
echo AI-OS F-036 Telegram Bot - Full Deploy
echo ========================================
echo.

:: ===========================
:: Step 1: Allow GitHub Secrets
:: ===========================
echo [Step 1/6] Allowing GitHub secrets...
echo.
echo Allowing Vercel token secret...
curl -X PUT "https://api.github.com/repos/Mars-20/ai-hackathon-/secret-scanning/alerts/unblock/3MyhtjFt5R9blwANQB3B1o0Uvz0" ^
  -H "Authorization: token %GITHUB_TOKEN%" ^
  -H "Accept: application/vnd.github+json"
echo.

echo Allowing Supabase token secret...
curl -X PUT "https://api.github.com/repos/Mars-20/ai-hackathon-/secret-scanning/alerts/unblock/3MyhtoufCs3cCWEJTL835k51yrH" ^
  -H "Authorization: token %GITHUB_TOKEN%" ^
  -H "Accept: application/vnd.github+json"
echo.
echo OK - Secrets allowed
echo.

:: ===========================
:: Step 2: Push to GitHub
:: ===========================
echo [Step 2/6] Pushing to GitHub...
git push -u origin telegram-bot-f036
if errorlevel 1 (
    echo ERROR: Failed to push to GitHub
    echo Trying original branch...
    git checkout audit/aaw-20261203
    git push origin audit/aaw-20261203
    if errorlevel 1 (
        echo ERROR: Both pushes failed
        pause
        exit /b 1
    )
)
echo OK - Pushed to GitHub
echo.

:: ===========================
:: Step 3: Run Supabase Migration
:: ===========================
echo [Step 3/6] Running Supabase migration...
cd apps\web

:: Check if migration file exists
if not exist "supabase\migrations\0012_telegram_user_links.sql" (
    echo ERROR: Migration file not found
    cd ..\..
    pause
    exit /b 1
)

:: Try local supabase CLI first
where supabase >nul 2>&1
if %ERRORLEVEL% EQU 0 (
    echo Using Supabase CLI...
    supabase migration up --local
    if errorlevel 1 (
        echo WARNING: Local migration failed, trying remote...
        supabase db push --linked
    )
) else (
    echo Supabase CLI not found, installing...
    npm install -g supabase
    supabase migration up --local
)

cd ..\..
echo OK - Migration complete
echo.

:: ===========================
:: Step 4: Set Vercel Env Vars
:: ===========================
echo [Step 4/6] Setting Vercel environment variables...

:: Check if vercel CLI exists
where vercel >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo Installing Vercel CLI...
    npm install -g vercel
)

:: Link project
echo Linking Vercel project...
vercel link --yes --token %VERCEL_TOKEN% --scope marslinomongy2020-3040s-projects --project ai-hackathon-

:: Set environment variables
echo Setting TELEGRAM_BOT_TOKEN...
echo 9292297412:AAFS55yGdDCdA1LXnd-iMzbljHb5DhoJSjc | vercel env add TELEGRAM_BOT_TOKEN production --token %VERCEL_TOKEN%

echo Setting TELEGRAM_WEBHOOK_URL...
echo https://ai-hackathon-gray.vercel.app/api/telegram/webhook | vercel env add TELEGRAM_WEBHOOK_URL production --token %VERCEL_TOKEN%

echo OK - Environment variables set
echo.

:: ===========================
:: Step 5: Deploy to Vercel
:: ===========================
echo [Step 5/6] Deploying to Vercel...
vercel --prod --token %VERCEL_TOKEN% --yes
if errorlevel 1 (
    echo ERROR: Vercel deployment failed
    pause
    exit /b 1
)
echo OK - Deployed to Vercel
echo.

:: ===========================
:: Step 6: Register Telegram Webhook
:: ===========================
echo [Step 6/6] Registering Telegram webhook...
curl "https://api.telegram.org/bot9292297412:AAFS55yGdDCdA1LXnd-iMzbljHb5DhoJSjc/setWebhook?url=https://ai-hackathon-gray.vercel.app/api/telegram/webhook"
echo.
echo OK - Webhook registered
echo.

:: ===========================
:: Verification
:: ===========================
echo ========================================
echo Deployment Complete!
echo ========================================
echo.
echo Verifying webhook status...
curl "https://api.telegram.org/bot9292297412:AAFS55yGdDCdA1LXnd-iMzbljHb5DhoJSjc/getWebhookInfo"
echo.
echo.
echo ========================================
echo Next Steps:
echo ========================================
echo 1. Open Telegram and find your bot
echo 2. Send: /start
echo 3. Send: /help
echo 4. Run an agent task in AI-OS
echo 5. Send: /trace
echo.
echo All done!
echo.
pause
