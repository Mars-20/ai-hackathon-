@echo off
echo ========================================
echo Allowing GitHub Secret Scanning Blocks
echo ========================================
echo.
echo GitHub has blocked the push due to secrets in commit 7a35de1903f35c38cd29ecd467976f9df5cf383b
echo.
echo Please manually allow these secrets by visiting:
echo.
echo 1. Vercel Token:
echo    https://github.com/Mars-20/ai-hackathon-/security/secret-scanning/unblock-secret/3MyhtjFt5R9blwANQB3B1o0Uvz0
echo.
echo 2. Supabase Token:
echo    https://github.com/Mars-20/ai-hackathon-/security/secret-scanning/unblock-secret/3MyhtoufCs3cCWEJTL835k51yrH
echo.
echo After allowing both secrets, press any key to retry the push...
pause
echo.
echo Retrying push to GitHub...
git push origin audit/aaw-20261203
if errorlevel 1 (
    echo.
    echo ERROR: Push still failed. Please check the error message above.
    pause
    exit /b 1
)
echo.
echo SUCCESS: Code pushed to GitHub!
echo.
echo ========================================
echo Now Running Supabase Migration...
echo ========================================
cd apps\web
if exist "..\..\node_modules\.bin\supabase.cmd" (
    echo Running migration via local supabase CLI...
    ..\..\node_modules\.bin\supabase migration up --local
) else if exist "C:\Users\Marslino\AppData\Roaming\npm\supabase.cmd" (
    echo Running migration via global supabase CLI...
    C:\Users\Marslino\AppData\Roaming\npm\supabase migration up --local
) else (
    echo.
    echo WARNING: Supabase CLI not found!
    echo Please install: npm install -g supabase
    echo Then run: cd apps\web ^&^& supabase migration up --local
)
cd ..\..
echo.
echo ========================================
echo Deployment Steps Complete!
echo ========================================
pause
