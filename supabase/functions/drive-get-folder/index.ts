import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL         = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const SHARED_DRIVE_ID      = '1qS_tWyJItFqccW6Ig8MpmvSs2hhQ-_1a'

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
  const sa  = JSON.parse(Deno.env.get('GOOGLE_SERVICE_ACCOUNT_KEY')!)
  const now = Math.floor(Date.now() / 1000)
  const enc = (obj: unknown) => b64url(new TextEncoder().encode(JSON.stringify(obj)))
  const hdr = enc({ alg: 'RS256', typ: 'JWT' })
  const pay = enc({
    iss: sa.client_email,
    sub: 'mtaverne@bianchileiva.cl',
    scope: 'https://www.googleapis.com/auth/drive',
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

const driveBase   = 'https://www.googleapis.com/drive/v3'
const driveParams = `supportsAllDrives=true&includeItemsFromAllDrives=true&corpora=drive&driveId=${SHARED_DRIVE_ID}`

async function searchFolder(token: string, name: string, parentId: string | null): Promise<string | null> {
  const parentClause = parentId ? `'${parentId}' in parents` : `'${SHARED_DRIVE_ID}' in parents`
  const q = encodeURIComponent(`${parentClause} and name = '${name.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`)
  const res = await fetch(`${driveBase}/files?${driveParams}&q=${q}&fields=files(id)`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  const data = await res.json()
  if (data.error) throw new Error('buscar carpeta: ' + data.error.message)
  return data.files?.[0]?.id ?? null
}

async function createFolder(token: string, name: string, parentId: string | null): Promise<string> {
  const res = await fetch(`${driveBase}/files?supportsAllDrives=true`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
      parents:  [parentId || SHARED_DRIVE_ID],
    }),
  })
  const data = await res.json()
  if (data.error) throw new Error('crear carpeta: ' + data.error.message)
  return data.id
}

async function uploadFile(token: string, folderId: string, filename: string, mimeType: string, fileBytes: Uint8Array): Promise<Record<string, string>> {
  const metadata = JSON.stringify({ name: filename, parents: [folderId] })
  const boundary = 'drive_boundary_' + Date.now()
  const metaPart = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`
  const filePart = `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`
  const closing  = `\r\n--${boundary}--`

  const enc = new TextEncoder()
  const body = new Uint8Array([
    ...enc.encode(metaPart),
    ...enc.encode(filePart),
    ...fileBytes,
    ...enc.encode(closing),
  ])

  const res = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink,mimeType,modifiedTime`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  )
  const data = await res.json()
  if (data.error) throw new Error('upload: ' + data.error.message)
  return data
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })

  try {
    // Leer body como JSON: { causa_id, cliente_nombre, rit, ruc, filename, mimeType, fileBase64 }
    const body = await req.json()
    const { causa_id, cliente_nombre, rit, ruc, filename, mimeType, fileBase64 } = body
    if (!causa_id) return json({ error: 'causa_id requerido' }, 400)

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
    const token    = await getServiceAccountToken()

    // Resolver carpeta (usar cache si existe)
    const { data: meta } = await supabase
      .from('causa_analisis_meta')
      .select('drive_folder_id')
      .eq('causa_id', causa_id)
      .maybeSingle()

    let folderId = meta?.drive_folder_id as string | null

    if (!folderId) {
      const clienteNombre = cliente_nombre || 'Sin cliente'
      let clienteFolderId = await searchFolder(token, clienteNombre, null)
      if (!clienteFolderId) clienteFolderId = await createFolder(token, clienteNombre, null)

      const causaLabel = ruc ? `Causa RUC ${ruc}` : rit ? `Causa RIT ${rit}` : `Causa ${causa_id.slice(0, 8)}`
      let causaFolderId = await searchFolder(token, causaLabel, clienteFolderId)
      if (!causaFolderId) causaFolderId = await createFolder(token, causaLabel, clienteFolderId)

      folderId = causaFolderId

      await supabase.from('causa_analisis_meta')
        .upsert({ causa_id, drive_folder_id: folderId }, { onConflict: 'causa_id' })
    }

    // Si no hay archivo, solo devolver el folderId (consulta de carpeta)
    if (!fileBase64 || !filename) {
      return json({ folderId })
    }

    // Decodificar y subir archivo
    const fileBytes = Uint8Array.from(atob(fileBase64), c => c.charCodeAt(0))
    const driveFile = await uploadFile(token, folderId, filename, mimeType || 'application/octet-stream', fileBytes)

    return json({ ok: true, folderId, file: driveFile })

  } catch (e) {
    console.error('drive-get-folder error:', (e as Error).message)
    return json({ error: (e as Error).message }, 500)
  }
})
