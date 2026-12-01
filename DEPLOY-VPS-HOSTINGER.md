# Despliegue de PesoLink RS232 en Hostinger VPS (GitHub + MySQL + PHP)

Esta guía cubre cómo subir el proyecto a GitHub, desplegarlo en tu **Hostinger VPS** con una base de datos **MySQL independiente** (`pesolink_db`), conectar la báscula de tu planta sin abrir puertos en el router, e integrarlo con tu sistema de Materias Primas en **PHP**.

---

## 1. Subir el proyecto a GitHub (desde tu PC)

El archivo `.gitignore` ya excluye `.env`, `node_modules/`, `data/`, `dist/` y `*.zip` para no subir credenciales ni archivos locales.

```bash
git init
git add .
git commit -m "PesoLink RS232 con API de parciales y MySQL independiente"
git branch -M main
git remote add origin https://github.com/TU-USUARIO/pesolink-rs232.git
git push -u origin main
```

---

## 2. Crear la base de datos independiente en tu VPS (MySQL)

En tu VPS de Hostinger, crea una base de datos aparte de la de Materias Primas (y un usuario dedicado):

```bash
mysql -u root -p < database/schema.sql
```

O crea un usuario específico para PesoLink:

```sql
CREATE DATABASE IF NOT EXISTS pesolink_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'pesolink_user'@'127.0.0.1' IDENTIFIED BY 'TU_PASSWORD_SEGURO';
GRANT ALL PRIVILEGES ON pesolink_db.* TO 'pesolink_user'@'127.0.0.1';
FLUSH PRIVILEGES;
```

*(PesoLink crea automáticamente la tabla `pesajes_parciales` al iniciar si todavía no existe.)*

---

## 3. Clonar, configurar `.env` e iniciar en el Hostinger VPS

Conéctate por SSH a tu VPS (requiere Node.js 20 o 22+ y PM2):

```bash
cd /var/www
git clone https://github.com/TU-USUARIO/pesolink-rs232.git
cd pesolink-rs232

npm install --legacy-peer-deps
npm run build

cp .env.example .env
nano .env
```

Configura tu `.env` en el VPS así (reemplaza las claves con valores aleatorios largos):

```env
PORT=3000
NODE_ENV=production

# En el VPS arranca escuchando al puente de tu planta
CONNECTION_MODE=relay-bridge
WAVESHARE_HOST=10.10.61.43
WAVESHARE_PORT=4196

# Clave secreta que enviara tu PHP en X-API-Key
PESOLINK_API_KEY=PON_AQUI_UNA_CLAVE_LARGA_Y_SECRETA
DISCREPANCY_TOLERANCE_KG=20

# Credenciales fijas del puente de planta (para reconexion automatica)
BRIDGE_SESSION_ID=planta01
BRIDGE_TOKEN=PON_AQUI_OTRO_TOKEN_LARGO_Y_SECRETO

# Base de datos MySQL independiente (aparte de tu BD de MP)
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USER=pesolink_user
MYSQL_PASSWORD=TU_PASSWORD_SEGURO
MYSQL_DATABASE=pesolink_db
```

Inicia el servicio 24/7 con **PM2**:

```bash
npm install -g pm2
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup
```

---

## 4. Publicar con Nginx + SSL (HTTPS / WSS)

Crea un subdominio en tu DNS apuntando a la IP del VPS (ej. `bascula.tudominio.com`) y agrega el proxy inverso en Nginx (incluyendo soporte WebSocket para `/ws`):

```nginx
server {
    listen 80;
    server_name bascula.tudominio.com;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Luego activa HTTPS con Certbot:

```bash
sudo certbot --nginx -d bascula.tudominio.com
```

---

## 5. Conectar tu planta al VPS (sin abrir puertos en tu router)

1. Abre `https://bascula.tudominio.com` desde tu PC de planta.
2. En el panel izquierdo selecciona **Puente LAN**, ingresa `10.10.61.43` y `4196`, y haz clic en **Descargar `bridge-waveshare.mjs`**.
3. Ejecútalo en una PC de planta con Node.js:
   ```cmd
   node bridge-waveshare.mjs
   ```
   Como `BRIDGE_SESSION_ID` y `BRIDGE_TOKEN` son fijos en el `.env` del VPS, el puente se reconectará solo automáticamente aunque se reinicie el VPS o cambie el internet de planta.

---

## 6. Conectar tu sistema PHP de Materias Primas

Copia [`integrations/php/PesoLinkClient.php`](integrations/php/PesoLinkClient.php) dentro de tu proyecto PHP en el mismo VPS y úsalo así:

```php
require_once __DIR__ . '/PesoLinkClient.php';

$pesoLink = new PesoLinkClient('http://127.0.0.1:3000', 'TU_PESOLINK_API_KEY');

// 1) Al abrir parcial y capturar peso inicial manual:
$entrada = $pesoLink->registrarEntrada($parcialFolio, (float) $pesoInicialManual);

// 2) Al capturar peso final manual:
$salida = $pesoLink->registrarSalida($parcialFolio, (float) $pesoFinalManual);

// 3) Consultar parcial o peso actual en vivo:
$parcial = $pesoLink->consultarParcial($parcialFolio);
$vivo    = $pesoLink->obtenerPesoVivo();
```

### Resumen de Endpoints API v1 (Cabecera `X-API-Key`)

| Método | Ruta | Body / Query | Qué hace |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/parciales/entrada` | `{ "parcial_folio": "PAR-001", "peso_inicial": 14500 }` | Genera ID interno (`#0001`), captura peso real de báscula y guarda diferencia inicial |
| `POST` | `/api/v1/parciales/:folio/salida` | `{ "peso_final": 6200 }` | Captura peso final de báscula, calcula `neto_mp`, `neto_bascula` y `diferencia_neta` |
| `GET` | `/api/v1/parciales/:folio` | — | Consulta un parcial por folio MP o ID interno |
| `GET` | `/api/v1/parciales` | `?fecha=YYYY-MM-DD&estado=abierto\|completado&alerta=DISCREPANCIA` | Lista y filtra parciales guardados |
| `GET` | `/api/v1/bascula/vivo` | — | Devuelve peso en vivo, estabilidad y si la báscula está en línea |
