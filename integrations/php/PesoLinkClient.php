<?php
/**
 * PesoLinkClient.php
 * Cliente ligero para conectar tu sistema PHP de Materias Primas
 * con el servicio PesoLink RS232 corriendo en el mismo Hostinger VPS.
 *
 * Requisitos: PHP 7.4+ con extension cURL habilitada.
 */

class PesoLinkClient
{
    private string $baseUrl;
    private string $apiKey;
    private int $timeoutSeconds;

    public function __construct(
        string $baseUrl = 'http://127.0.0.1:3000',
        string $apiKey = '',
        int $timeoutSeconds = 5
    ) {
        $this->baseUrl = rtrim($baseUrl, '/');
        $this->apiKey = $apiKey;
        $this->timeoutSeconds = $timeoutSeconds;
    }

    /**
     * Paso 1: Detona el pesaje inicial al abrir un parcial en MP.
     *
     * @param string $parcialFolio Folio o ID del parcial en MP (ej. "PAR-2026-001")
     * @param float  $pesoInicial  Peso inicial capturado manualmente en MP
     * @return array Respuesta con id interno, peso_inicial_bascula, diferencia_inicial y alerta
     */
    public function registrarEntrada(string $parcialFolio, float $pesoInicial): array
    {
        return $this->request('POST', '/api/v1/parciales/entrada', [
            'parcial_folio' => $parcialFolio,
            'peso_inicial'  => $pesoInicial,
        ]);
    }

    /**
     * Paso 2: Detona el pesaje final al cerrar un parcial en MP.
     *
     * @param string $parcialFolio Folio o ID del parcial abierto en MP
     * @param float  $pesoFinal    Peso final capturado manualmente en MP
     * @return array Respuesta con neto_mp, neto_bascula, diferencia_neta y alerta
     */
    public function registrarSalida(string $parcialFolio, float $pesoFinal): array
    {
        $encoded = rawurlencode($parcialFolio);
        return $this->request('POST', "/api/v1/parciales/{$encoded}/salida", [
            'peso_final' => $pesoFinal,
        ]);
    }

    /**
     * Consulta un parcial especifico por su folio de MP o por su ID interno de PesoLink.
     */
    public function consultarParcial(string $parcialFolio): array
    {
        $encoded = rawurlencode($parcialFolio);
        return $this->request('GET', "/api/v1/parciales/{$encoded}");
    }

    /**
     * Lista parciales con filtros opcionales:
     *   ['fecha' => '2026-12-01', 'estado' => 'completado', 'alerta' => 'DISCREPANCIA', 'limit' => 100]
     */
    public function listarParciales(array $filtros = []): array
    {
        $query = http_build_query($filtros);
        $path = '/api/v1/parciales' . ($query !== '' ? '?' . $query : '');
        return $this->request('GET', $path);
    }

    /**
     * Consulta el peso actual en tiempo real de la bascula Rice Lake IQ 710.
     */
    public function obtenerPesoVivo(): array
    {
        return $this->request('GET', '/api/v1/bascula/vivo');
    }

    private function request(string $method, string $path, ?array $payload = null): array
    {
        $ch = curl_init($this->baseUrl . $path);
        $headers = [
            'Accept: application/json',
            'X-API-Key: ' . $this->apiKey,
        ];

        $options = [
            CURLOPT_CUSTOMREQUEST  => $method,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT        => $this->timeoutSeconds,
            CURLOPT_CONNECTTIMEOUT => 3,
        ];

        if ($payload !== null) {
            $headers[] = 'Content-Type: application/json';
            $options[CURLOPT_POSTFIELDS] = json_encode($payload, JSON_UNESCAPED_UNICODE);
        }

        $options[CURLOPT_HTTPHEADER] = $headers;
        curl_setopt_array($ch, $options);

        $raw = curl_exec($ch);
        $httpCode = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $curlError = curl_error($ch);
        curl_close($ch);

        if ($raw === false) {
            return [
                'ok'        => false,
                'http_code' => 0,
                'error'     => 'No se pudo contactar a PesoLink: ' . $curlError,
            ];
        }

        $decoded = json_decode($raw, true);
        if (!is_array($decoded)) {
            return [
                'ok'        => false,
                'http_code' => $httpCode,
                'error'     => 'Respuesta no valida de PesoLink.',
            ];
        }

        $decoded['http_code'] = $httpCode;
        return $decoded;
    }
}

/* ============================================================================
 * EJEMPLO RAPIDO DE USO EN TU SISTEMA DE MATERIAS PRIMAS (PHP)
 * ============================================================================
 *
 * require_once __DIR__ . '/PesoLinkClient.php';
 *
 * $pesoLink = new PesoLinkClient(
 *     'http://127.0.0.1:3000',
 *     getenv('PESOLINK_API_KEY') ?: 'CAMBIA_ESTA_CLAVE_POR_LA_DE_TU_ENV'
 * );
 *
 * // 1) Al abrir parcial y capturar peso inicial manual:
 * $entrada = $pesoLink->registrarEntrada('PAR-2026-0045', 14500);
 * // $entrada['parcial']['id']                   -> 1 (ID interno propio)
 * // $entrada['parcial']['pesoInicialBascula']   -> 14480 (detectado por la bascula)
 * // $entrada['parcial']['diferenciaInicial']    -> 20
 * // $entrada['parcial']['alerta']               -> 'OK' | 'DISCREPANCIA' | 'BASCULA_OFFLINE'
 *
 * // 2) Al registrar peso de salida manual:
 * $salida = $pesoLink->registrarSalida('PAR-2026-0045', 6200);
 * // $salida['parcial']['netoMp']                -> 8300
 * // $salida['parcial']['netoBascula']           -> 8280
 * // $salida['parcial']['diferenciaNeta']        -> 20
 *
 * // 3) Consultar estado en cualquier momento:
 * $consulta = $pesoLink->consultarParcial('PAR-2026-0045');
 * $vivo     = $pesoLink->obtenerPesoVivo();
 */
