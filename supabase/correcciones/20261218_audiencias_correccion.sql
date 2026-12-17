-- ═════════════════════════════════════════════════════════════════════════════
-- Corrección de datos existentes · Audiencias (correr DESPUÉS de la migración
-- 20261218000000_audiencias_estados.sql). No toca audiencias "Realizada".
-- ═════════════════════════════════════════════════════════════════════════════

-- 1. Hora 00:00 → null ("Sin hora"). Hoy hay 1: APJO de Adrián Valenzuela, 05-10-2026.
update audiencias set hora = null where hora = time '00:00';

-- 2. Programada con fecha pasada → Pendiente de resultado (18), con registro en audiencias_log.
select marcar_audiencias_pendientes();

-- 3. "Audiencia" del 17-12-2026 16:00 sin causa ni cliente (vino de Google Calendar)
--    → a la bandeja sin vincular, y se saca del listado general.
insert into audiencias_sin_vincular
  (reporte_fecha, cliente_texto, tribunal, rit_raw, tipo, fecha, hora, modalidad, google_event_id, origen)
select current_date, cliente_nombre, tribunal, causa_rit, tipo, fecha, hora, modalidad, google_event_id, 'Google Calendar'
  from audiencias
 where id = 'ecf595f7-040a-4e98-9d1b-b6e7e367f9e5' and causa_id is null and cliente_id is null;

delete from audiencias
 where id = 'ecf595f7-040a-4e98-9d1b-b6e7e367f9e5' and causa_id is null and cliente_id is null;

-- Luisana Padrón (986-2025) y Bárbara Cornejo (08-01-2027): NO se tocan aquí.
-- Se resuelven según lo que decidas.
