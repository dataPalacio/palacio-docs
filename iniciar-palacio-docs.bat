@echo off
chcp 65001 >nul
title Palacio Docs — Servidor Local
cd /d "%~dp0"

echo ========================================================
echo   Palacio Docs — Portal de Documentacao (LOGIX Esh)
echo ========================================================
echo.

if not exist ".env" (
  echo [AVISO] Arquivo .env nao encontrado.
  echo Copie .env.example para .env e configure SESSION_SECRET e INITIAL_ADMIN_PASSWORD.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [INFO] Instalando dependencias...
  call npm install
  if errorlevel 1 (
    echo [ERRO] Falha ao instalar dependencias.
    pause
    exit /b 1
  )
)

if not exist "dist\build-n1" (
  echo [INFO] Gerando build inicial do portal...
  call npm run build
  if errorlevel 1 (
    echo [ERRO] Falha ao gerar o build inicial.
    pause
    exit /b 1
  )
)

echo [INFO] Iniciando servidor Palacio Docs...
node server/index.js
pause
