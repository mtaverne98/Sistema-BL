import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL         = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const SHARED_DRIVE_ID      = '1qS_tWyJItFqccW6Ig8MpmvSs2hhQ-_1a'
const sharedParams         = `supportsAllDrives=true&includeItemsFromAllDrives=true&corpora=drive&driveId=${SHARED_DRIVE_ID}`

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

// ── Service account JWT ───────────────────────────────────────────────────────
function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
}

async function getGoogleToken(): Promise<string> {
  const sa  = JSON.parse(Deno.env.get('GOOGLE_SERVICE_ACCOUNT_KEY')!)
  const now = Math.floor(Date.now() / 1000)
  const enc = (obj: unknown) => b64url(new TextEncoder().encode(JSON.stringify(obj)))
  const hdr = enc({ alg: 'RS256', typ: 'JWT' })
  const pay = enc({
    iss: sa.client_email,
    sub: 'mtaverne@bianchileiva.cl',
    scope: 'https://www.googleapis.com/auth/drive.readonly',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now, exp: now + 3600,
  })
  const sigInput = `${hdr}.${pay}`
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

async function listFiles(token: string, folderId: string): Promise<Record<string, string>[]> {
  const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`)
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?${sharedParams}&q=${q}&fields=files(id,name,mimeType,webViewLink,createdTime,modifiedTime)&pageSize=100`,
    { headers: { Authorization: `Bearer ${token}` } }
  )
  const data = await res.json()
  return data.files ?? []
}

// ── Main handler ──────────────────────────────────────────────────────────────
serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
    const token    = await getGoogleToken()

    // Todas las causas con folder mapeado
    const { data: causas, error: causasErr } = await supabase
      .from('causas')
      .select('id, rit, ruc, cliente_nombre, cliente_id, drive_folder_id')
      .not('drive_folder_id', 'is', null)

    if (causasErr) throw new Error('Error leyendo causas: ' + causasErr.message)
    if (!causas?.length) return json({ ok: true, message: 'Sin causas con Drive mapeado', synced: 0 })

    let totalSynced = 0
    let totalErrors = 0
    const results: { causa: string; nuevos: number; error?: string }[] = []

    for (const causa of causas) {
      try {
        const files = await listFiles(token, causa.drive_folder_id as string)
        if (!files.length) continue

        // Docs ya conocidos para esta causa
        const { data: existingDocs } = await supabase
          .from('documentos')
          .select('drive_file_id')
          .eq('causa_id', causa.id)
          .not('drive_file_id', 'is', null)

        const knownIds = new Set((existingDocs ?? []).map((d: Record<string, string>) => d.drive_file_id))

        const newDocs = files
          .filter(f => !knownIds.has(f.id))
          .map(f => {
            const mime = f.mimeType
            let tipo = 'Archivo'
            if (mime === 'application/vnd.google-apps.document') tipo = 'Google Doc'
            else if (mime === 'application/pdf') tipo = 'PDF'
            else if (mime?.includes('image')) tipo = 'Imagen'
            else if (mime?.includes('spreadsheet')) tipo = 'Planilla'

            return {
              nombre:              f.name,
              tipo,
              causa_id:            causa.id,
              causa_rit:           causa.rit,
              cliente_id:          causa.cliente_id,
              cliente_nombre:      causa.cliente_nombre,
              drive_file_id:       f.id,
              drive_url:           f.webViewLink,
              drive_modified_time: f.modifiedTime,
              fuente:              'drive',
              fecha_creacion:      f.createdTime?.slice(0, 10) ?? null,
              estado:              'Vigente',
              origen:              'Google Drive',
            }
          })

        if (newDocs.length > 0) {
          const { error: insErr } = await supabase.from('documentos').insert(newDocs)
          if (insErr) throw new Error(insErr.message)
          totalSynced += newDocs.length
          results.push({ causa: causa.rit || causa.id, nuevos: newDocs.length })
          console.log(`Causa ${causa.rit}: +${newDocs.length} docs`)
        }
      } catch (e) {
        console.error(`Error causa ${causa.rit}:`, (e as Error).message)
        totalErrors++
        results.push({ causa: causa.rit || causa.id, nuevos: 0, error: (e as Error).message })
      }
    }

    // Registrar última sync en drive_webhook_state
    await supabase.from('drive_webhook_state')
      .upsert({ key: 'last_auto_sync', value: new Date().toISOString(), updated_at: new Date().toISOString() })

    console.log(`Drive auto-sync done — causas: ${causas.length}, nuevos docs: ${totalSynced}, errores: ${totalErrors}`)
    return json({ ok: true, causas: causas.length, synced: totalSynced, errors: totalErrors, results })

  } catch (e) {
    console.error('Drive auto-sync fatal:', (e as Error).message)
    return json({ ok: false, error: (e as Error).message }, 500)
  }
})
