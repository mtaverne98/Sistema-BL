-- ─────────────────────────────────────────────────────────────────────────────
-- Plazos automáticos desde audiencias
-- Se generan al insertar una audiencia futura con tipo reconocible.
-- Los plazos creados se marcan con tipo = 'Auto' para distinguirlos.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function generar_plazos_audiencia()
returns trigger language plpgsql as $$
declare
  t text := lower(new.tipo);
  base_fecha date := new.fecha::date;
begin
  -- Solo procesar audiencias futuras (hoy o adelante)
  if base_fecha < current_date then
    return new;
  end if;

  -- ── Formalización ───────────────────────────────────────────────────────────
  if t ilike '%formaliz%' then
    insert into plazos (titulo, fecha_vencimiento, tipo, causa_id, causa_rit, cliente_id, estado, notas)
    values (
      'Preparar defensa post-formalización',
      base_fecha + 10,
      'Auto', new.causa_id, new.causa_rit, new.cliente_id, 'Activo',
      'Generado automáticamente desde audiencia de formalización ' || to_char(base_fecha, 'DD-MM-YYYY')
    )
    on conflict do nothing;

    insert into plazos (titulo, fecha_vencimiento, tipo, causa_id, causa_rit, cliente_id, estado, notas)
    values (
      'Revisar carpeta investigativa (post-formalización)',
      base_fecha + 5,
      'Auto', new.causa_id, new.causa_rit, new.cliente_id, 'Activo',
      'Generado automáticamente desde audiencia de formalización ' || to_char(base_fecha, 'DD-MM-YYYY')
    )
    on conflict do nothing;
  end if;

  -- ── Preparación de juicio oral / Preparatoria ────────────────────────────────
  if t ilike '%preparat%' or t ilike '%preparac%' or t ilike '%prep. juicio%' then
    insert into plazos (titulo, fecha_vencimiento, tipo, causa_id, causa_rit, cliente_id, estado, notas)
    values (
      'Presentar lista de testigos y peritos',
      base_fecha - 5,
      'Auto', new.causa_id, new.causa_rit, new.cliente_id, 'Activo',
      'Generado automáticamente desde audiencia preparatoria ' || to_char(base_fecha, 'DD-MM-YYYY')
    )
    on conflict do nothing;

    insert into plazos (titulo, fecha_vencimiento, tipo, causa_id, causa_rit, cliente_id, estado, notas)
    values (
      'Preparar prueba documental',
      base_fecha - 7,
      'Auto', new.causa_id, new.causa_rit, new.cliente_id, 'Activo',
      'Generado automáticamente desde audiencia preparatoria ' || to_char(base_fecha, 'DD-MM-YYYY')
    )
    on conflict do nothing;

    insert into plazos (titulo, fecha_vencimiento, tipo, causa_id, causa_rit, cliente_id, estado, notas)
    values (
      'Revisar convenciones probatorias',
      base_fecha - 3,
      'Auto', new.causa_id, new.causa_rit, new.cliente_id, 'Activo',
      'Generado automáticamente desde audiencia preparatoria ' || to_char(base_fecha, 'DD-MM-YYYY')
    )
    on conflict do nothing;
  end if;

  -- ── Juicio oral ──────────────────────────────────────────────────────────────
  if t ilike '%juicio oral%' or t ilike '%j.o.%' then
    insert into plazos (titulo, fecha_vencimiento, tipo, causa_id, causa_rit, cliente_id, estado, notas)
    values (
      'Preparar alegato de apertura',
      base_fecha - 3,
      'Auto', new.causa_id, new.causa_rit, new.cliente_id, 'Activo',
      'Generado automáticamente desde juicio oral ' || to_char(base_fecha, 'DD-MM-YYYY')
    )
    on conflict do nothing;

    insert into plazos (titulo, fecha_vencimiento, tipo, causa_id, causa_rit, cliente_id, estado, notas)
    values (
      'Revisar declaraciones de testigos',
      base_fecha - 5,
      'Auto', new.causa_id, new.causa_rit, new.cliente_id, 'Activo',
      'Generado automáticamente desde juicio oral ' || to_char(base_fecha, 'DD-MM-YYYY')
    )
    on conflict do nothing;
  end if;

  -- ── Control de detención ─────────────────────────────────────────────────────
  if t ilike '%control%detenc%' or t ilike '%detenc%' then
    insert into plazos (titulo, fecha_vencimiento, tipo, causa_id, causa_rit, cliente_id, estado, notas)
    values (
      'Preparar defensa en control de detención',
      base_fecha - 1,
      'Auto', new.causa_id, new.causa_rit, new.cliente_id, 'Activo',
      'Generado automáticamente desde control de detención ' || to_char(base_fecha, 'DD-MM-YYYY')
    )
    on conflict do nothing;
  end if;

  -- ── Cautelar / Medidas cautelares ────────────────────────────────────────────
  if t ilike '%cautelar%' then
    insert into plazos (titulo, fecha_vencimiento, tipo, causa_id, causa_rit, cliente_id, estado, notas)
    values (
      'Preparar fundamentos para cautelar',
      base_fecha - 2,
      'Auto', new.causa_id, new.causa_rit, new.cliente_id, 'Activo',
      'Generado automáticamente desde audiencia cautelar ' || to_char(base_fecha, 'DD-MM-YYYY')
    )
    on conflict do nothing;
  end if;

  -- ── Recurso / Apelación ──────────────────────────────────────────────────────
  if t ilike '%recurso%' or t ilike '%apelac%' then
    insert into plazos (titulo, fecha_vencimiento, tipo, causa_id, causa_rit, cliente_id, estado, notas)
    values (
      'Preparar alegato de recurso',
      base_fecha - 3,
      'Auto', new.causa_id, new.causa_rit, new.cliente_id, 'Activo',
      'Generado automáticamente desde ' || new.tipo || ' ' || to_char(base_fecha, 'DD-MM-YYYY')
    )
    on conflict do nothing;
  end if;

  -- ── Genérico: cualquier audiencia futura ─────────────────────────────────────
  -- Siempre crear un recordatorio de preparación 2 días antes
  insert into plazos (titulo, fecha_vencimiento, tipo, causa_id, causa_rit, cliente_id, estado, notas)
  values (
    'Preparar audiencia: ' || coalesce(new.tipo, 'audiencia'),
    base_fecha - 2,
    'Auto', new.causa_id, new.causa_rit, new.cliente_id, 'Activo',
    'Generado automáticamente para audiencia del ' || to_char(base_fecha, 'DD-MM-YYYY')
  )
  on conflict do nothing;

  return new;
end;
$$;

-- Solo disparar en INSERT de audiencias futuras
drop trigger if exists trigger_plazos_audiencia on audiencias;
create trigger trigger_plazos_audiencia
  after insert on audiencias
  for each row
  execute function generar_plazos_audiencia();

-- RLS: plazos ya tiene política abierta para anon, no hay que tocar nada más
