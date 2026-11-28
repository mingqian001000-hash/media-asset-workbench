@echo off
setlocal
set "ELECTRON_RUN_AS_NODE="
cd /d "%~dp0"
if exist "release\素材管理工作台\素材管理工作台.exe" (
  start "" "release\素材管理工作台\素材管理工作台.exe"
) else (
  if exist "node_modules\electron\dist\electron.exe" (
    start "" "node_modules\electron\dist\electron.exe" "%~dp0"
  ) else (
    echo 找不到已打包的程序，请先在项目目录执行： pnpm install ^&^& pnpm run build
    pause
  )
)