-- ─────────────────────────────────────────────────────────────────────────────
-- SIAU · ingreso automático desde Gmail (Parte 0)
-- Correr en Supabase → SQL Editor antes de desplegar la función siau-gmail-sync.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. Columnas nuevas en siau
alter table siau add column if not exists origen        text;   -- null = carga manual, 'Gmail auto' = creada por la función
alter table siau add column if not exists drive_file_id text;

-- 2. Mensajes de Gmail ya procesados (evita duplicar)
create table if not exists siau_gmail_procesados (
  id               uuid primary key default gen_random_uuid(),
  created_at       timestamptz default now(),
  gmail_message_id text not null unique,
  siau_id          uuid references siau(id) on delete set null,
  folio            text,
  ruc              text,
  resultado        text,          -- 'creada' | 'actualizada' | 'sin_cambios' | 'sin_vincular' | 'ignorado' | 'error'
  detalle          text,
  adjuntos         jsonb default '[]'::jsonb,   -- [{attachmentId, filename, mimeType}] pendientes de subir si no hubo causa
  adjuntos_subidos boolean default false
);

alter table siau_gmail_procesados enable row level security;

create policy "Acceso total anon siau_gmail_procesados"
on siau_gmail_procesados for all using (true) with check (true);

-- 3. Cron cada 15 minutos (requiere extensiones pg_cron y pg_net,
--    Database → Extensions; ya están activas si usas otros cron del sistema).
--    Reemplaza <ANON_KEY> por la anon key del proyecto.
select cron.schedule(
  'siau-gmail-sync',
  '*/15 * * * *',
  $$
  select net.http_post(
    url     := 'https://zzcdkjoetgclbtcuqswr.supabase.co/functions/v1/siau-gmail-sync',
    headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer <ANON_KEY>'
    ),
    body    := '{}'::jsonb
  );
  $$
);
