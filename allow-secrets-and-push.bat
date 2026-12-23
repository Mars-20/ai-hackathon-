@echo off
setlocal
echo Refusing to bypass GitHub secret scanning.
echo Rotate exposed credentials, remove them from the source and Git history,
echo then retry the push after confirming the repository no longer contains secrets.
exit /b 1
