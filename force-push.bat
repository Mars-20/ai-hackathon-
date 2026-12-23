@echo off
setlocal
echo Refusing to bypass repository secret scanning or force-push checks.
echo Rotate exposed credentials, remove them from source and history, and use the normal reviewed push flow.
exit /b 1
