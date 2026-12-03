@echo off
echo ========================================
echo AI-OS F-036 Telegram Bot Deployment
echo ========================================
echo.

echo [1/4] Staging deployment script files...
git add DEPLOYMENT-SCRIPTS-README.md deploy-with-supabase.cmd deploy-complete.cmd run-migrations.cmd quick-deploy.cmd push.cmd
if errorlevel 1 (
    echo ERROR: Failed to stage files
    pause
    exit /b 1
)
echo OK

echo.
echo [2/4] Amending commit with deployment scripts...
git commit --amend --no-edit
if errorlevel 1 (
    echo ERROR: Failed to amend commit
    pause
    exit /b 1
)
echo OK

echo.
echo [3/4] Pushing to GitHub (audit/aaw-20261203)...
git push origin audit/aaw-20261203
if errorlevel 1 (
    echo ERROR: Failed to push to GitHub
    echo.
    echo Please check your credentials and network connection
    pause
    exit /b 1
)
echo OK

echo.
echo [4/4] Running Supabase migration...
cd apps\web
if exist "..\..\node_modules\.bin\supabase.cmd" (
    ..\..\node_modules\.bin\supabase migration up --local
) else (
    echo WARNING: Supabase CLI not found in node_modules
    echo Please run: npm install -g supabase
    echo Then run: supabase migration up --local
)
cd ..\..

echo.
echo ========================================
echo Deployment Complete!
echo ========================================
echo.
echo Next steps:
echo 1. Verify migration: supabase db query "SELECT * FROM telegram_user_links" --local
echo 2. Set Vercel env vars: TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_URL
echo 3. Deploy to Vercel: vercel --prod
echo 4. Test webhook: curl https://ai-hackathon-gray.vercel.app/api/telegram/webhook
echo.
pause
