@echo off
setlocal

if not defined SUPABASE_ACCESS_TOKEN (
    echo ERROR: Set SUPABASE_ACCESS_TOKEN in the environment.
    exit /b 1
)
if not defined SUPABASE_PROJECT_REF (
    echo ERROR: Set SUPABASE_PROJECT_REF to the intended hosted project.
    exit /b 1
)
where supabase >nul 2>&1
if errorlevel 1 (
    echo ERROR: Supabase CLI is required. Install it, then retry.
    exit /b 1
)

pushd "%~dp0.."
set "DIRTY_WORKTREE="
for /f "delims=" %%G in ('git status --porcelain') do set "DIRTY_WORKTREE=1"
if defined DIRTY_WORKTREE (
    echo ERROR: Refusing to apply migrations from a dirty worktree.
    echo Commit and review the exact migration set, then rerun this helper.
    popd
    exit /b 1
)
if /I not "%SUPABASE_PROJECT_REF%"=="qgolznxdfokbggsdmxlu" (
    echo ERROR: This helper is restricted to the verified Ai_Hackathon project.
    popd
    exit /b 1
)
echo Reviewing pending migrations for hosted project %SUPABASE_PROJECT_REF%...
echo Inspect the dry-run output before continuing.
supabase db push --remote="%SUPABASE_PROJECT_REF%" --dry-run
if errorlevel 1 (
    echo ERROR: Could not preview remote migrations. No migration was applied.
    popd
    exit /b 1
)

set "CONFIRM_REMOTE_MIGRATIONS="
set /p "CONFIRM_REMOTE_MIGRATIONS=Type APPLY to apply the pending migrations to this hosted project: "
if /I not "%CONFIRM_REMOTE_MIGRATIONS%"=="APPLY" (
    echo Cancelled. No migration was applied.
    popd
    exit /b 1
)

supabase db push --remote="%SUPABASE_PROJECT_REF%"
if errorlevel 1 (
    echo ERROR: Remote migration failed.
    popd
    exit /b 1
)

echo Remote migrations applied to project %SUPABASE_PROJECT_REF%.
popd
exit /b 0
