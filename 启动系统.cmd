@echo off
setlocal
cd /d "%~dp0"
if not exist "node_modules\node-win-x64\bin\node.exe" (
  echo Run npm ci in this directory first.
  pause
  exit /b 1
)
if not exist "dist\index.html" (
  call npm run build
  if errorlevel 1 goto err
)
"node_modules\node-win-x64\bin\node.exe" --import tsx server/index.ts
if errorlevel 1 goto err
exit /b 0
:err
echo Check whether the app is already running or a required port is occupied.
pause
exit /b 1
