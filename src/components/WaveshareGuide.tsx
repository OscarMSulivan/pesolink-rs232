import React from 'react';

export const WaveshareGuide: React.FC = () => {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-6">
      <div className="border-b border-slate-100 pb-4">
        <h2 className="text-base font-semibold text-slate-900">
          Configuración Recomendada: Waveshare Industrial Serial Server (RS232 a RJ45)
        </h2>
        <p className="text-xs text-slate-500 mt-1">
          Pasos prácticos para enlazar tu báscula industrial con PesoLink RS232 en tu red Ethernet interna.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs text-slate-700 leading-relaxed">
        <div className="space-y-2.5">
          <h3 className="text-sm font-semibold text-slate-900">1. Configuración Web del Waveshare</h3>
          <p>
            Ingresa a la IP de tu dispositivo Waveshare desde tu navegador (por defecto suele ser{' '}
            <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">192.168.1.200</code> o la asignada por DHCP en tu router) o usa la utilidad <strong className="font-semibold">VirCom</strong> de Waveshare:
          </p>
          <ul className="space-y-1.5 list-disc pl-4 text-slate-600">
            <li>
              <strong className="text-slate-800">Work Mode:</strong> Selecciona <code className="font-mono bg-slate-100 px-1 rounded">TCP Server</code> (el modo más directo).
            </li>
            <li>
              <strong className="text-slate-800">Local Port:</strong> Por ejemplo <code className="font-mono bg-slate-100 px-1 rounded">8899</code> o <code className="font-mono bg-slate-100 px-1 rounded">4196</code>.
            </li>
            <li>
              <strong className="text-slate-800">Baud Rate / Data / Parity / Stop:</strong> Debe coincidir exactamente con el menú de comunicación de tu báscula (lo más habitual es <code className="font-mono bg-slate-100 px-1 rounded">9600, 8, N, 1</code>).
            </li>
            <li>
              <strong className="text-slate-800">Transfer Protocol:</strong> Selecciona <code className="font-mono bg-slate-100 px-1 rounded">None</code> (transparente puro) para ver las tramas ASCII originales de la pesa.
            </li>
          </ul>
        </div>

        <div className="space-y-2.5">
          <h3 className="text-sm font-semibold text-slate-900">2. Red Interna vs. Vista en la Nube</h3>
          <p>
            Un servidor en internet no puede alcanzar directamente una IP privada como <code className="font-mono bg-slate-100 px-1 rounded">192.168.x.x</code>. Tienes dos opciones limpias:
          </p>
          <ul className="space-y-1.5 list-disc pl-4 text-slate-600">
            <li>
              <strong className="text-slate-800">Opción A (Puente LAN sin instalar nada):</strong> Selecciona el modo <strong className="text-slate-800">Puente LAN</strong> en el panel izquierdo, descarga <code className="font-mono bg-slate-100 px-1 rounded">bridge-waveshare.mjs</code> y ejecútalo con Node.js en cualquier PC de tu red interna. El puente enviará el peso en vivo hacia esta pantalla.
            </li>
            <li>
              <strong className="text-slate-800">Opción B (Ejecución 100% Local):</strong> Descarga este proyecto en tu PC o servidor de planta y ejecútalo con <code className="font-mono bg-slate-100 px-1 rounded">npm install && npm run dev</code>. En ese caso el modo <strong className="text-slate-800">TCP Client</strong> se conecta directo al Waveshare por Ethernet sin puente externo.
            </li>
          </ul>
        </div>

        <div className="space-y-2.5">
          <h3 className="text-sm font-semibold text-slate-900">3. Cableado RS232 (DB9)</h3>
          <p className="text-slate-600">
            Si el indicador conecta pero no llega ningún byte en la pestaña <strong className="text-slate-800">Consola Serial</strong>:
          </p>
          <ul className="space-y-1.5 list-disc pl-4 text-slate-600">
            <li>Verifica que los pines <strong className="text-slate-800">TX (Pin 3)</strong> y <strong className="text-slate-800">RX (Pin 2)</strong> estén cruzados correctamente (cable Null-Modem vs. Directo). El Pin 5 es Tierra (GND).</li>
            <li>Revisa en el visor físico de tu báscula si la salida RS232 está en modo <strong className="text-slate-800">Continuo (Stream)</strong> o en modo <strong className="text-slate-800">Pregunta / Print</strong>.</li>
          </ul>
        </div>

        <div className="space-y-2.5">
          <h3 className="text-sm font-semibold text-slate-900">4. Básculas en Modo Pregunta (Polling)</h3>
          <p className="text-slate-600">
            Muchas pesas industriales solo envían el peso cuando reciben una orden por el puerto serie (por ejemplo <code className="font-mono bg-slate-100 px-1 rounded">P</code>, <code className="font-mono bg-slate-100 px-1 rounded">SI</code>, <code className="font-mono bg-slate-100 px-1 rounded">W</code> o <code className="font-mono bg-slate-100 px-1 rounded">R</code> seguido de CR+LF).
          </p>
          <p className="text-slate-600">
            Activa <strong className="text-slate-800">Sondeo Automático</strong> en el panel izquierdo e indica el comando de tu manual para consultar el peso automáticamente cada 500 ms.
          </p>
        </div>
      </div>
    </section>
  );
};
