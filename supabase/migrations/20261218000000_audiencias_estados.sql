-- ═════════════════════════════════════════════════════════════════════════════
-- Audiencias: estado automático por fecha, reprogramaciones y datos incompletos
-- Migración solo aditiva: no borra columnas, tablas ni datos.
-- ═════════════════════════════════════════════════════════════════════════════
-- Estados válidos: Programada · Pendiente de resultado · Realizada ·
--                  Suspendida · Reprogramada

-- ── 1. Columna reprogramada_a ────────────────────────────────────────────────
alter table audiencias
  add column if not exists reprogramada_a uuid references audiencias(id) on delete set null;

-- Para no reingresar a la bandeja el mismo evento de Calendar en cada sync
alter table audiencias_sin_vincular
  add column if not exists google_event_id text,
  add column if not exists origen text;

create index if not exists audiencias_reprogramada_a_idx on audiencias(reprogramada_a);
create index if not exists audiencias_estado_fecha_idx   on audiencias(estado, fecha);

-- ── 2. Normalizar tipo para comparar (minúsculas, sin acentos ni espacios dobles)
create or replace function audiencia_tipo_norm(t text)
returns text language sql immutable as $$
  select regexp_replace(
           translate(lower(coalesce(t, '')), 'áéíóúüñ', 'aeiouun'),
           '\s+', ' ', 'g')
$$;

-- ── 3. Trigger BEFORE: vinculación, hora 00:00 → null, resultado → Realizada ─
create or replace function audiencias_before_write()
returns trigger language plpgsql as $$
declare
  c record;
begin
  if tg_op = 'INSERT' then
    -- Estado desconocido (p. ej. 'Pendiente' desde Calendar) → Programada
    if new.estado is null or new.estado not in
       ('Programada', 'Pendiente de resultado', 'Realizada', 'Suspendida', 'Reprogramada') then
      new.estado := 'Programada';
    end if;

    -- Sin causa: intentar vincular por RIT/RUC exacto (una sola coincidencia)
    if new.causa_id is null and coalesce(btrim(new.causa_rit), '') <> '' then
      select id, cliente_id, cliente_nombre into c
        from causas
       where rit = btrim(new.causa_rit) or ruc = btrim(new.causa_rit)
       limit 2;
      if found and (select count(*) from causas
                     where rit = btrim(new.causa_rit) or ruc = btrim(new.causa_rit)) = 1 then
        new.causa_id       := c.id;
        new.cliente_id     := coalesce(new.cliente_id, c.cliente_id);
        new.cliente_nombre := coalesce(new.cliente_nombre, c.cliente_nombre);
      end if;
    end if;

    -- Sin causa ni cliente: no entra al listado; va a la bandeja sin vincular
    if new.causa_id is null and new.cliente_id is null then
      if new.google_event_id is null or not exists (
           select 1 from audiencias_sin_vincular where google_event_id = new.google_event_id) then
        insert into audiencias_sin_vincular
          (reporte_fecha, cliente_texto, tribunal, rit_raw, tipo, fecha, hora, modalidad, google_event_id, origen)
        values
          (current_date, new.cliente_nombre, new.tribunal, new.causa_rit, new.tipo, new.fecha,
           nullif(new.hora, time '00:00'), new.modalidad, new.google_event_id, coalesce(new.origen, 'Manual'));
      end if;
      return null;  -- no se inserta en audiencias
    end if;
  end if;

  -- Hora vacía o 00:00 se guarda como null ("Sin hora")
  if new.hora = time '00:00' then
    new.hora := null;
  end if;

  -- Al registrar un resultado, la audiencia pasa a Realizada.
  -- Nunca se marca Realizada por otra vía automática.
  if coalesce(btrim(new.resultado), '') <> ''
     and (tg_op = 'INSERT' or coalesce(btrim(old.resultado), '') = '')
     and new.estado in ('Programada', 'Pendiente de resultado') then
    new.estado := 'Realizada';
  end if;

  return new;
end $$;

drop trigger if exists trg_audiencias_before_write on audiencias;
create trigger trg_audiencias_before_write
  before insert or update on audiencias
  for each row execute function audiencias_before_write();

-- ── 4. Trigger AFTER INSERT: reprogramaciones ────────────────────────────────
-- Si entra una audiencia (reporte PJUD, carga manual, Calendar) para la misma
-- causa y el mismo tipo, con otra fecha, y existe una anterior todavía
-- "Programada", la anterior queda "Reprogramada" y apunta a la nueva.
create or replace function audiencias_detectar_reprogramacion()
returns trigger language plpgsql as $$
declare
  ant record;
  fmt_ant text;
  fmt_new text;
begin
  if new.causa_id is null or new.fecha is null
     or coalesce(new.estado, 'Programada') <> 'Programada' then
    return new;
  end if;

  for ant in
    select id, fecha, hora, cliente_nombre
      from audiencias
     where causa_id = new.causa_id
       and id <> new.id
       and estado = 'Programada'
       and fecha is not null
       and fecha <> new.fecha
       and audiencia_tipo_norm(tipo) = audiencia_tipo_norm(new.tipo)
  loop
    update audiencias
       set estado = 'Reprogramada', reprogramada_a = new.id
     where id = ant.id;

    fmt_ant := to_char(ant.fecha, 'DD-MM-YYYY') || coalesce(' ' || to_char(ant.hora, 'HH24:MI'), '');
    fmt_new := to_char(new.fecha, 'DD-MM-YYYY') || coalesce(' ' || to_char(new.hora, 'HH24:MI'), '');

    insert into audiencias_log (audiencia_id, causa_id, tipo_cambio, detalle, origen)
    values
      (ant.id, new.causa_id, 'reprogramada',
       'Reprogramada del ' || fmt_ant || ' al ' || fmt_new, coalesce(new.origen, 'Manual')),
      (new.id, new.causa_id, 'reprogramacion_de',
       'Nueva fecha de la audiencia del ' || fmt_ant, coalesce(new.origen, 'Manual'));

    insert into notificaciones (titulo, cuerpo, tipo, datos)
    values (
      'Audiencia reprogramada: ' || coalesce(new.cliente_nombre, ant.cliente_nombre, ''),
      coalesce(new.tipo, 'Audiencia') || ' · de ' || fmt_ant || ' a ' || fmt_new,
      'audiencia',
      jsonb_build_object('causa_id', new.causa_id, 'audiencia_id', new.id, 'anterior_id', ant.id)
    );
  end loop;

  return new;
end $$;

drop trigger if exists trg_audiencias_reprogramacion on audiencias;
create trigger trg_audiencias_reprogramacion
  after insert on audiencias
  for each row execute function audiencias_detectar_reprogramacion();

-- ── 5. Programada → Pendiente de resultado cuando pasa la fecha/hora ─────────
-- Sin hora: se considera pasada al terminar el día. Hora de Chile.
create or replace function marcar_audiencias_pendientes()
returns integer language plpgsql security definer set search_path = public as $$
declare
  n integer;
begin
  with vencidas as (
    update audiencias
       set estado = 'Pendiente de resultado'
     where estado = 'Programada'
       and fecha is not null
       and (fecha + coalesce(hora, time '23:59:59')) < (now() at time zone 'America/Santiago')
    returning id, causa_id, fecha
  ), log as (
    insert into audiencias_log (audiencia_id, causa_id, tipo_cambio, detalle, origen)
    select id, causa_id, 'pendiente_resultado',
           'Pasó la fecha (' || to_char(fecha, 'DD-MM-YYYY') || ') sin resultado registrado',
           'Automático'
      from vencidas
    returning 1
  )
  select count(*) into n from vencidas;
  return n;
end $$;

grant execute on function marcar_audiencias_pendientes() to anon, authenticated;

-- Job cada hora (minuto 5)
select cron.unschedule('audiencias-pendientes-1h')
 where exists (select 1 from cron.job where jobname = 'audiencias-pendientes-1h');
select cron.schedule('audiencias-pendientes-1h', '5 * * * *', 'select marcar_audiencias_pendientes()');
