@echo off
echo ============================================
echo Applying Skill Registry Migration
echo ============================================
echo.

cd /d %~dp0

echo Running migration script...
node apply-skill-registry-fixed.mjs

if %ERRORLEVEL% EQU 0 (
    echo.
    echo ============================================
    echo Migration completed successfully!
    echo ============================================
) else (
    echo.
    echo ============================================
    echo Migration failed with error code %ERRORLEVEL%
    echo ============================================
    exit /b %ERRORLEVEL%
)

pause
