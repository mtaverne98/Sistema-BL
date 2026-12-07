import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL         = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const SHARED_DRIVE_ID      = '1qS_tWyJItFqccW6Ig8MpmvSs2hhQ-_1a'

// ── Service account JWT ───────────────────────────────────────────────────────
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

// ── Main handler ──────────────────────────────────────────────────────────────
serve(async (req) => {
  const resourceState = req.headers.get('X-Goog-Resource-State')
  const channelId     = req.headers.get('X-Goog-Channel-Id')

  // Google's initial sync ping
  if (!resourceState || resourceState === 'sync') {
    return new Response('ok', { status: 200 })
  }

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)

    // Verify channel belongs to us
    const { data: chRow } = await supabase
      .from('drive_webhook_state').select('value').eq('key', 'channel_id').single()
    if (chRow?.value && chRow.value !== channelId) {
      return new Response('ok', { status: 200 })
    }

    // Get stored page token
    const { data: ptRow } = await supabase
      .from('drive_webhook_state').select('value').eq('key', 'page_token').single()
    const pageToken = ptRow?.value
    if (!pageToken) return new Response('ok', { status: 200 })

    const accessToken = await getServiceAccountToken()

    // Fetch changes since page token
    const changesRes = await fetch(
      `https://www.googleapis.com/drive/v3/changes?driveId=${SHARED_DRIVE_ID}&pageToken=${encodeURIComponent(pageToken)}&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=nextPageToken,newStartPageToken,changes(removed,fileId,file(id,name,mimeType,parents,webViewLink,createdTime,modifiedTime))`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    )
    const changesData = await changesRes.json()

    // Update page token for next call
    const newToken = changesData.nextPageToken || changesData.newStartPageToken
    if (newToken) {
      await supabase.from('drive_webhook_state')
        .upsert({ key: 'page_token', value: newToken, updated_at: new Date().toISOString() })
    }

    const changes = (changesData.changes ?? []) as Record<string, unknown>[]
    if (changes.length === 0) return new Response('ok', { status: 200 })

    // Get all causas that have a Drive folder mapped
    const { data: causas } = await supabase
      .from('causas')
      .select('id, rit, ruc, cliente_nombre, cliente_id, drive_folder_id')
      .not('drive_folder_id', 'is', null)

    if (!causas?.length) return new Response('ok', { status: 200 })

    const causaByFolder = new Map(causas.map(c => [c.drive_folder_id as string, c]))

    let synced = 0
    for (const change of changes) {
      if (change.removed) continue
      const file = change.file as Record<string, unknown> | null
      if (!file) continue

      const parents = (file.parents as string[]) ?? []
      let matchedCausa: Record<string, unknown> | undefined

      for (const parentId of parents) {
        if (causaByFolder.has(parentId)) {
          matchedCausa = causaByFolder.get(parentId)
          break
        }
      }
      if (!matchedCausa) continue

      // Skip if already in documentos
      const { data: existing } = await supabase
        .from('documentos').select('id').eq('drive_file_id', file.id as string).maybeSingle()
      if (existing) continue

      // Determine tipo
      const mime = file.mimeType as string
      let tipo = 'Archivo'
      if (mime === 'application/vnd.google-apps.document') tipo = 'Google Doc'
      else if (mime === 'application/pdf') tipo = 'PDF'
      else if (mime?.includes('image')) tipo = 'Imagen'
      else if (mime?.includes('spreadsheet')) tipo = 'Planilla'

      const { error } = await supabase.from('documentos').insert({
        nombre:              file.name as string,
        tipo,
        causa_id:            matchedCausa.id,
        causa_rit:           matchedCausa.rit,
        cliente_id:          matchedCausa.cliente_id,
        cliente_nombre:      matchedCausa.cliente_nombre,
        drive_file_id:       file.id as string,
        drive_url:           file.webViewLink as string,
        drive_modified_time: file.modifiedTime as string,
        fuente:              'drive',
        fecha_creacion:      (file.createdTime as string)?.slice(0, 10) ?? null,
        estado:              'Vigente',
        origen:              'Google Drive',
      })

      if (!error) {
        synced++
        console.log('Synced from Drive:', file.name, '→ causa', matchedCausa.rit)
      } else {
        console.error('Error inserting doc:', error.message)
      }
    }

    console.log('Drive webhook done — synced:', synced, 'of', changes.length, 'changes')
    return new Response('ok', { status: 200 })
  } catch (e) {
    console.error('Drive webhook error:', (e as Error).message)
    return new Response('ok', { status: 200 })
  }
})
