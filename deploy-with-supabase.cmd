@echo off
setlocal
echo ERROR: This legacy deployment entrypoint is disabled because it could expose credentials or change live services.
echo No Git, migration, environment-variable, Telegram, Railway, or Vercel action was run.
echo See DEPLOYMENT-SCRIPTS-README.md for the audited release constraints.
exit /b 2
