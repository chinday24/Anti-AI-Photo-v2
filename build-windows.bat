@echo off
chcp 65001 >nul
set CSC_IDENTITY_AUTO_DISCOVERY=false
echo ============================================
echo   Dong goi Anti AI Photo thanh Windows (.exe)
echo   Ten bo cai: Anti-AI-Photo-4.0.0-Setup.exe
echo   Ten ban portable: Anti-AI-Photo-4.0.0-Portable.exe
echo   Ban quyen phan mem: Chinh
echo ============================================
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [LOI] Chua cai Node.js. Vui long tai Node.js LTS tai https://nodejs.org roi chay lai.
  pause
  exit /b 1
)

echo [1/4] Kiem tra va cai dat thu vien ung dung...
if not exist "node_modules" (
  call npm install --legacy-peer-deps
  if %errorlevel% neq 0 (
    echo [LOI] npm install that bai.
    pause
    exit /b 1
  )
)

echo [2/4] Kiem tra va cai dat Electron + electron-builder...
if not exist "node_modules\electron" (
  call npm install --no-save --legacy-peer-deps electron electron-builder
  if %errorlevel% neq 0 (
    echo [LOI] Khong cai duoc electron/electron-builder.
    pause
    exit /b 1
  )
)

echo [3/4] Bien dich giao dien production (dist)...
call npm run build
if %errorlevel% neq 0 (
  echo [LOI] Build Vite that bai.
  pause
  exit /b 1
)

echo [4/4] Dong goi file .exe bang electron-builder...
call npx electron-builder --win --config electron-builder.yml --publish never
if %errorlevel% neq 0 (
  echo [LOI] Dong goi EXE that bai.
  pause
  exit /b 1
)

echo.
echo ============================================
echo   HOAN TAT! File .exe nam trong thu muc:
echo   %cd%\release
echo   - Anti-AI-Photo-4.0.0-Setup.exe
echo   - Anti-AI-Photo-4.0.0-Portable.exe
echo ============================================
explorer "%cd%\release"
pause