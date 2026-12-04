@echo off
setlocal enabledelayedexpansion

echo ============================================
echo Skill Registry Migration Tool
echo ============================================
echo.

set PROJECT_REF=qgolznxdfokbggsdmxlu
set "SERVICE_KEY=%SUPABASE_SERVICE_ROLE_KEY%"
set "ACCESS_TOKEN=%SUPABASE_ACCESS_TOKEN%"
if not defined SUPABASE_SERVICE_ROLE_KEY (
  echo Set SUPABASE_SERVICE_ROLE_KEY first.
  exit /b 2
)
if not defined SUPABASE_ACCESS_TOKEN (
  echo Set SUPABASE_ACCESS_TOKEN first.
  exit /b 2
)

echo Checking tables with curl...
echo.

REM Check workspace_enabled_skills
curl -s -o NUL -w "%%{http_code}" "https://%PROJECT_REF%.supabase.co/rest/v1/workspace_enabled_skills?limit=0" ^
  -H "apikey: %SERVICE_KEY%" ^
  -H "Authorization: Bearer %SERVICE_KEY%" > temp_status1.txt 2>NUL

set /p STATUS1=<temp_status1.txt
if "%STATUS1%"=="200" (
    echo [√] workspace_enabled_skills table exists
) else (
    echo [X] workspace_enabled_skills table missing ^(HTTP %STATUS1%^)
)

REM Check skill_pack_metadata
curl -s -o NUL -w "%%{http_code}" "https://%PROJECT_REF%.supabase.co/rest/v1/skill_pack_metadata?limit=0" ^
  -H "apikey: %SERVICE_KEY%" ^
  -H "Authorization: Bearer %SERVICE_KEY%" > temp_status2.txt 2>NUL

set /p STATUS2=<temp_status2.txt
if "%STATUS2%"=="200" (
    echo [√] skill_pack_metadata table exists
    
    REM Check count
    curl -s "https://%PROJECT_REF%.supabase.co/rest/v1/skill_pack_metadata?select=skill_name" ^
      -H "apikey: %SERVICE_KEY%" ^
      -H "Authorization: Bearer %SERVICE_KEY%" > temp_data.txt 2>NUL
    
    for /f %%i in ('findstr /r /c:"\{" temp_data.txt ^| find /c /v ""') do set COUNT=%%i
    
    if "!COUNT!"=="8" (
        echo [√] All 8 skill packs loaded
        echo.
        echo ============================================
        echo Migration is COMPLETE! No action needed.
        echo ============================================
    ) else (
        echo [!] Only !COUNT! skill packs found
        goto :NEED_MIGRATION
    )
) else (
    echo [X] skill_pack_metadata table missing ^(HTTP %STATUS2%^)
    goto :NEED_MIGRATION
)

REM Cleanup
del temp_status1.txt temp_status2.txt temp_data.txt 2>NUL
goto :END

:NEED_MIGRATION
echo.
echo ============================================
echo Migration NEEDED
echo ============================================
echo.
echo Please run this SQL in Supabase Dashboard:
echo https://supabase.com/dashboard/project/%PROJECT_REF%/editor
echo.
echo SQL file location:
echo %~dp0..\migrations\20261203000001_skill_pack_registry_idempotent.sql
echo.
echo Or use the SQL artifact from the previous message.
echo ============================================

REM Cleanup
del temp_status1.txt temp_status2.txt temp_data.txt 2>NUL

:END
echo.
pause
