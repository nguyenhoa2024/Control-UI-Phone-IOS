@echo off
REM ============================================================
REM  CatVNC Gateway - Khoi dong nhanh tren Windows
REM ============================================================
cd /d "%~dp0.."

echo [1/3] Cai dependencies (neu can)...
if not exist node_modules (
  call npm install
)

echo [2/3] Khoi tao CSDL...
call npm run init-db

echo [3/3] Khoi dong server...
call npm start

pause
