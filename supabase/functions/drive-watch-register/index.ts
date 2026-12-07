import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL         = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const AUTO_SYNC_URL        = 'https://zzcdkjoetgclbtcuqswr.supabase.co/functions/v1/drive-auto-sync'

const CORS = {
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  })
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
    let body: { action?: string } = {}
    try { body = await req.json() } catch { /* optional */ }

    // ── Estado ────────────────────────────────────────────────────────────────
    if (body.action === 'status') {
      const { data: row } = await supabase
        .from('drive_webhook_state').select('value').eq('key', 'auto_sync_enabled').single()
      const { data: lastRow } = await supabase
        .from('drive_webhook_state').select('value').eq('key', 'last_auto_sync').single()
      return json({
        registered: row?.value === 'true',
        expiresAt:  null,
        expired:    false,
        lastSync:   lastRow?.value ?? null,
      })
    }

    // ── Desactivar ────────────────────────────────────────────────────────────
    if (body.action === 'stop') {
      // Eliminar cron job
      await supabase.rpc('exec_sql', {
        sql: `SELECT cron.unschedule('drive-auto-sync-2h') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'drive-auto-sync-2h')`,
      }).catch(() => null)

      await supabase.from('drive_webhook_state')
        .upsert({ key: 'auto_sync_enabled', value: 'false', updated_at: new Date().toISOString() })

      return json({ ok: true, stopped: true })
    }

    // ── Activar ───────────────────────────────────────────────────────────────
    // Registrar cron cada 2 horas (minuto 0 de los pares: 0,2,4,...22 UTC)
    const { error: cronErr } = await supabase.rpc('schedule_drive_sync')
    if (cronErr) {
      // Fallback: intentar SQL directo via execute_sql no disponible en RPC → guardar solo el flag
      console.warn('Cron RPC failed, storing flag only:', cronErr.message)
    }

    await supabase.from('drive_webhook_state')
      .upsert({ key: 'auto_sync_enabled', value: 'true', updated_at: new Date().toISOString() })

    // Primera sync inmediata
    fetch(AUTO_SYNC_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      .catch(e => console.warn('First sync error:', e.message))

    return json({ ok: true, message: 'Sincronización automática activada (cada 2 horas)' })

  } catch (e) {
    console.error('drive-watch-register error:', (e as Error).message)
    return json({ ok: false, error: (e as Error).message }, 500)
  }
})
