@echo off
chcp 65001 >nul
title PesoLink RS232 — Permitir Acceso desde Red LAN
echo.
echo Este script abre el puerto TCP 3000 en el Firewall de Windows
echo para que otras PCs, tablets o celulares en tu misma red puedan ver
echo la bascula abriendo http://IP-DE-ESTA-PC:3000
echo.

net session >nul 2>&1
if errorlevel 1 (
    echo Solicitando permisos de Administrador...
    powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b 0
)

netsh advfirewall firewall delete rule name="PesoLink RS232 (Puerto 3000)" >nul 2>&1
netsh advfirewall firewall add rule name="PesoLink RS232 (Puerto 3000)" dir=in action=allow protocol=TCP localport=3000
if errorlevel 1 (
    echo [ERROR] No se pudo agregar la regla de Firewall.
) else (
    echo [OK] Puerto TCP 3000 habilitado correctamente en el Firewall de Windows.
    echo      Ahora puedes abrir la URL "Abrir en red LAN" desde cualquier equipo de tu red.
)
echo.
pause
