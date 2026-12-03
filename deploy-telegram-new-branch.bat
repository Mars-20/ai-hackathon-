@echo off
echo ========================================
echo AI-OS F-036 Telegram Bot - New Branch
echo ========================================
echo.
echo Creating clean branch without secret history...
echo.

REM Create new orphan branch (no history)
echo [1/5] Creating new branch telegram-bot-f036...
git checkout --orphan telegram-bot-f036
if errorlevel 1 (
    echo ERROR: Failed to create new branch
    pause
    exit /b 1
)
echo OK

echo.
echo [2/5] Adding all files...
git add -A
if errorlevel 1 (
    echo ERROR: Failed to add files
    pause
    exit /b 1
)
echo OK

echo.
echo [3/5] Creating clean commit...
git commit -m "feat(F-036): Complete Telegram bot integration with 11 commands - Clean history"
if errorlevel 1 (
    echo ERROR: Failed to create commit
    pause
    exit /b 1
)
echo OK

echo.
echo [4/5] Pushing to GitHub...
git push -u origin telegram-bot-f036
if errorlevel 1 (
    echo ERROR: Failed to push
    pause
    exit /b 1
)
echo OK

echo.
echo [5/5] Running Supabase migration...
cd apps\web
if exist "..\..\node_modules\.bin\supabase.cmd" (
    echo Using local supabase CLI...
    ..\..\node_modules\.bin\supabase migration up --local
) else if exist "C:\Users\Marslino\AppData\Roaming\npm\supabase.cmd" (
    echo Using global supabase CLI...
    C:\Users\Marslino\AppData\Roaming\npm\supabase migration up --local
) else (
    echo.
    echo WARNING: Supabase CLI not found
    echo Install with: npm install -g supabase
    echo Then run: supabase migration up --local
)
cd ..\..

echo.
echo ========================================
echo SUCCESS! Deployment Complete
echo ========================================
echo.
echo Branch: telegram-bot-f036
echo Remote: https://github.com/Mars-20/ai-hackathon-/tree/telegram-bot-f036
echo.
echo Next: Create PR from telegram-bot-f036 to main
echo.
pause
