@echo off
setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul
title PesoLink RS232 — Monitor de Bascula Waveshare
cd /d "%~dp0"

set "PORT=3000"
set "NODE_ENV=production"

echo.
echo ========================================================
echo   PesoLink RS232 — Monitor de Bascula Waveshare
echo ========================================================
echo.

:: 1. Verificar si Node.js esta instalado
where node >nul 2>&1
if errorlevel 1 (
    echo [AVISO] No se encontro Node.js instalado en esta PC.
    echo.
    where winget >nul 2>&1
    if not errorlevel 1 (
        set /p "INSTALAR=Deseas instalar Node.js LTS automaticamente ahora? (S/N): "
        if /I "!INSTALAR!"=="S" (
            echo.
            echo Instalando Node.js LTS con winget...
            winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
            echo.
            echo [OK] Instalacion finalizada. Cierra esta ventana y vuelve a abrir Iniciar-PesoLink.bat.
            pause
            exit /b 0
        )
    )
    echo Por favor descarga e instala Node.js LTS desde: https://nodejs.org
    start "" "https://nodejs.org"
    echo Luego vuelve a ejecutar Iniciar-PesoLink.bat.
    pause
    exit /b 1
)

for /f "delims=" %%v in ('node -v') do set "NODE_VER=%%v"
echo [OK] Node.js detectado: !NODE_VER!

:: 2. Instalar dependencias si no existen
if not exist "node_modules\express\package.json" goto :INSTALL_DEPS
if not exist "node_modules\tsx\dist\cli.mjs" goto :INSTALL_DEPS
if not exist "node_modules\ws\package.json" goto :INSTALL_DEPS
goto :CHECK_BUILD

:INSTALL_DEPS
echo.
echo [1/2] Instalando dependencias necesarias (solo ocurre la primera vez)...
echo       Esto puede tardar entre 20 y 60 segundos...
echo.
call npm.cmd install --legacy-peer-deps
if errorlevel 1 (
    echo.
    echo [ERROR] No se pudieron instalar las dependencias.
    echo         Verifica tu conexion a internet e intenta de nuevo.
    pause
    exit /b 1
)
echo.
echo [OK] Dependencias instaladas correctamente.

:CHECK_BUILD
:: 3. Compilar interfaz web si no existe dist\index.html
if not exist "dist\index.html" (
    echo.
    echo [2/2] Compilando interfaz web de PesoLink...
    call npm.cmd run build
    if errorlevel 1 (
        echo.
        echo [ERROR] No se pudo compilar la interfaz web.
        pause
        exit /b 1
    )
    echo [OK] Interfaz compilada correctamente.
)

:: 4. Comprobar si el servidor ya esta corriendo en el puerto configurado
node -e "const n=require('net');const s=n.createConnection({host:'127.0.0.1',port:Number(process.env.PORT)||3000});s.setTimeout(400);s.on('connect',()=>{s.destroy();process.exit(0)});s.on('error',()=>process.exit(1));s.on('timeout',()=>{s.destroy();process.exit(1)});" >nul 2>&1
if not errorlevel 1 (
    echo.
    echo [OK] PesoLink RS232 ya se encuentra activo en http://localhost:%PORT%
    echo      Abriendo navegador...
    start "" "http://localhost:%PORT%"
    timeout /t 2 /nobreak >nul
    exit /b 0
)

:: 5. Abrir navegador automaticamente apenas el puerto responda
echo.
echo Iniciando servidor local en el puerto %PORT%...
echo (No cierres esta ventana mientras estes usando el monitor de bascula)
echo.
start "" /b node "%~dp0open-browser.mjs"

:: 6. Ejecutar servidor en modo produccion
node "%~dp0node_modules\tsx\dist\cli.mjs" "%~dp0server.ts"

echo.
echo El servidor se ha detenido.
pause
endlocal
