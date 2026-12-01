# PesoLink RS232 — Monitor de Báscula Waveshare

Monitor web en tiempo real para básculas industriales conectadas mediante **Waveshare Industrial Serial Server (RS232 a RJ45)**, configurado para **Rice Lake IQ plus 710** (y compatible con CAS, Mettler Toledo, Ohaus, Dini Argeo o Regex personalizada).

Incluye módulo de **conciliación de parciales** (peso manual del sistema de Materias Primas vs. peso real detectado automáticamente por la báscula), **base de datos MySQL independiente (`pesolink_db`)** con respaldo local JSON + CSV diario, y **API REST v1** lista para consumir desde **PHP**.

## Características principales

- **Lectura en vivo por WebSocket** desde Waveshare (`TCP Client`, `TCP Server`, `UDP` o `Puente LAN` cifrado por `WSS` para Hostinger VPS sin abrir puertos en el router).
- **Auditoría de Parciales (MP vs. Báscula):** genera ID interno consecutivo (`#0001`), captura automáticamente peso inicial y final de la báscula, calcula `neto_mp`, `neto_bascula`, diferencias y semáforo de discrepancias (`OK`, `DISCREPANCIA`, `PESO_INESTABLE`, `BASCULA_OFFLINE`).
- **Base de datos MySQL independiente:** tabla `pesajes_parciales` separada del sistema de Materias Primas ([`database/schema.sql`](database/schema.sql)), con fallback automático a JSON local + CSV diario para pruebas en PC sin MySQL.
- **Cliente PHP listo para integrar:** [`integrations/php/PesoLinkClient.php`](integrations/php/PesoLinkClient.php).

## Inicio rápido en PC local (Windows)

```bash
npm install --legacy-peer-deps
npm run build
NODE_ENV=production node ./node_modules/tsx/dist/cli.mjs server.ts
```

O haz doble clic en **`Iniciar-PesoLink.bat`**.

## Despliegue en Hostinger VPS

Consulta la guía paso a paso en **[`DEPLOY-VPS-HOSTINGER.md`](DEPLOY-VPS-HOSTINGER.md)** (MySQL, `.env`, PM2 con `ecosystem.config.cjs`, Nginx SSL y conexión segura del Puente LAN desde planta).
