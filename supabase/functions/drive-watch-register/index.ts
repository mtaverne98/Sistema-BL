import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL         = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const SHARED_DRIVE_ID      = '1qS_tWyJItFqccW6Ig8MpmvSs2hhQ-_1a'
const WEBHOOK_URL          = 'https://zzcdkjoetgclbtcuqswr.supabase.co/functions/v1/drive-webhook'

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

function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
}

async function getServiceAccountToken(): Promise<string> {
  const sa = JSON.parse(Deno.env.get('GOOGLE_SERVICE_ACCOUNT_KEY')!)
  const now = Math.floor(Date.now() / 1000)
  const enc = (obj: unknown) => b64url(new TextEncoder().encode(JSON.stringify(obj)))
  const header  = enc({ alg: 'RS256', typ: 'JWT' })
  const payload = enc({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/drive.readonly',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })
  const sigInput = `${header}.${payload}`
  const pem = sa.private_key.replace(/-----[A-Z ]+-----/g, '').replace(/\s/g, '')
  const der = Uint8Array.from(atob(pem), c => c.charCodeAt(0))
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(sigInput))
  const jwt = `${sigInput}.${b64url(new Uint8Array(sig))}`
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }),
  })
  const data = await res.json()
  if (!data.access_token) throw new Error('SA auth failed: ' + JSON.stringify(data))
  return data.access_token
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })

  try {
    const supabase    = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
    const accessToken = await getServiceAccountToken()

    let body: { action?: string } = {}
    try { body = await req.json() } catch { /* optional */ }

    // ── Deregistrar ──────────────────────────────────────────────────────────
    if (body.action === 'stop') {
      const { data: chRow } = await supabase.from('drive_webhook_state').select('value').eq('key', 'channel_id').single()
      const { data: riRow } = await supabase.from('drive_webhook_state').select('value').eq('key', 'resource_id').single()

      if (chRow?.value && riRow?.value) {
        await fetch('https://www.googleapis.com/drive/v3/channels/stop', {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: chRow.value, resourceId: riRow.value }),
        })
      }

      await supabase.from('drive_webhook_state')
        .delete().in('key', ['channel_id', 'resource_id', 'expires_at', 'page_token'])

      return json({ ok: true, stopped: true })
    }

    // ── Estado actual ─────────────────────────────────────────────────────────
    if (body.action === 'status') {
      const { data: rows } = await supabase.from('drive_webhook_state').select('*')
      const state: Record<string, string> = {}
      for (const row of (rows ?? [])) state[row.key] = row.value
      return json({
        registered:  !!(state.channel_id && state.expires_at),
        expiresAt:   state.expires_at ?? null,
        expired:     state.expires_at ? new Date(state.expires_at) <= new Date() : true,
      })
    }

    // ── Registrar ─────────────────────────────────────────────────────────────
    // 1. Obtener startPageToken
    const ptRes = await fetch(
      `https://www.googleapis.com/drive/v3/changes/startPageToken?driveId=${SHARED_DRIVE_ID}&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    )
    const ptData = await ptRes.json()
    if (!ptData.startPageToken) throw new Error('No startPageToken: ' + JSON.stringify(ptData))

    // 2. Registrar Watch
    const channelId = crypto.randomUUID()
    const watchRes = await fetch(
      `https://www.googleapis.com/drive/v3/changes/watch?driveId=${SHARED_DRIVE_ID}&pageToken=${encodeURIComponent(ptData.startPageToken)}&supportsAllDrives=true&includeItemsFromAllDrives=true`,
      {
        method:  'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id:      channelId,
          type:    'web_hook',
          address: WEBHOOK_URL,
        }),
      }
    )
    const watchData = await watchRes.json()
    if (watchData.error) throw new Error('Watch error: ' + JSON.stringify(watchData.error))

    // 3. Guardar estado
    const expiresAt = new Date(Number(watchData.expiration)).toISOString()
    await supabase.from('drive_webhook_state').upsert([
      { key: 'channel_id',  value: channelId,              updated_at: new Date().toISOString() },
      { key: 'resource_id', value: watchData.resourceId,   updated_at: new Date().toISOString() },
      { key: 'expires_at',  value: expiresAt,              updated_at: new Date().toISOString() },
      { key: 'page_token',  value: ptData.startPageToken,  updated_at: new Date().toISOString() },
    ])

    console.log('Drive watch registered — channelId:', channelId, 'expires:', expiresAt)
    return json({ ok: true, channelId, expiresAt })

  } catch (e) {
    console.error('drive-watch-register error:', (e as Error).message)
    return json({ ok: false, error: (e as Error).message }, 500)
  }
})
