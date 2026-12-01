-- ============================================================================
-- PesoLink RS232 — Base de Datos Independiente para Auditoria de Parciales
-- Ejecutar en el servidor MySQL de tu Hostinger VPS (BD aparte de MP)
-- ============================================================================

CREATE DATABASE IF NOT EXISTS pesolink_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE pesolink_db;

CREATE TABLE IF NOT EXISTS pesajes_parciales (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'ID interno propio de PesoLink',
  parcial_folio VARCHAR(64) NOT NULL COMMENT 'Folio o ID del parcial enviado por el sistema de MP',
  estado ENUM('abierto', 'completado') NOT NULL DEFAULT 'abierto',
  unidad VARCHAR(16) NOT NULL DEFAULT 'kg',

  -- Entrada (Peso Inicial)
  peso_inicial_mp DECIMAL(12,3) NOT NULL COMMENT 'Peso inicial capturado manualmente en MP',
  peso_inicial_bascula DECIMAL(12,3) NULL COMMENT 'Peso inicial detectado automaticamente por la bascula',
  diferencia_inicial DECIMAL(12,3) NULL COMMENT 'peso_inicial_mp - peso_inicial_bascula',
  estabilidad_inicial VARCHAR(16) NOT NULL DEFAULT 'unknown',
  trama_inicial_raw VARCHAR(255) NULL,
  fecha_entrada DATETIME NOT NULL,

  -- Salida (Peso Final)
  peso_final_mp DECIMAL(12,3) NULL COMMENT 'Peso final capturado manualmente en MP',
  peso_final_bascula DECIMAL(12,3) NULL COMMENT 'Peso final detectado automaticamente por la bascula',
  diferencia_final DECIMAL(12,3) NULL COMMENT 'peso_final_mp - peso_final_bascula',
  estabilidad_final VARCHAR(16) NULL,
  trama_final_raw VARCHAR(255) NULL,
  fecha_salida DATETIME NULL,

  -- Totales Netos y Auditoria
  neto_mp DECIMAL(12,3) NULL COMMENT 'ABS(peso_inicial_mp - peso_final_mp)',
  neto_bascula DECIMAL(12,3) NULL COMMENT 'ABS(peso_inicial_bascula - peso_final_bascula)',
  diferencia_neta DECIMAL(12,3) NULL COMMENT 'neto_mp - neto_bascula',
  alerta VARCHAR(32) NOT NULL DEFAULT 'OK' COMMENT 'OK | DISCREPANCIA | PESO_INESTABLE | BASCULA_OFFLINE',

  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  UNIQUE KEY uk_parcial_folio (parcial_folio),
  KEY idx_estado (estado),
  KEY idx_fecha_entrada (fecha_entrada),
  KEY idx_alerta (alerta)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
