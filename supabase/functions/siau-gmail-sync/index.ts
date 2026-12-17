// ─────────────────────────────────────────────────────────────────────────────
// siau-gmail-sync — ingreso automático de respuestas SIAU desde Gmail
//
// Modo cron (body vacío): busca correos "Comunicacion Respuesta - Solicitud" de
//   siau@minpublico.cl (directos o reenviados por mabianchi@bianchileiva.cl),
//   extrae RUC, folio, fecha de ingreso, tipo y respuesta, y hace upsert en siau
//   por folio. Sube los adjuntos (no firmas) a la carpeta Drive de la causa.
//
// Modo vincular ({ accion: 'vincular', siau_id, causa_id }): lo llama la bandeja
//   "SIAU sin vincular" al asignar la causa; completa la fila y sube los adjuntos
//   que quedaron pendientes.
//
// Gmail se usa SOLO en lectura (scope gmail.readonly): nunca envía, borra ni marca.
// ─────────────────────────────────────────────────────────────────────────────
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL    = Deno.env.get('SUPABASE_URL')!
const SERVICE_KEY     = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const CLIENT_ID       = Deno.env.get('GOOGLE_CLIENT_ID')!
const CLIENT_SECRET   = Deno.env.get('GOOGLE_CLIENT_SECRET')!
const SA_KEY_JSON     = Deno.env.get('GOOGLE_SERVICE_ACCOUNT_KEY')!
const GMAIL_ROW_ID    = '00000000-0000-0000-0000-000000000003'
const SHARED_DRIVE_ID = '1qS_tWyJItFqccW6Ig8MpmvSs2hhQ-_1a'

const GMAIL_QUERY = 'subject:"Comunicacion Respuesta - Solicitud" ' +
  '(from:siau@minpublico.cl OR from:mabianchi@bianchileiva.cl) newer_than:7d'
const MAX_POR_CORRIDA = 10

const CORS = {
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } })

type Causa = { id: string; rit: string | null; ruc: string | null; cliente_nombre: string | null }
type Adjunto = { attachmentId: string; filename: string; mimeType: string }

// ── Gmail (solo lectura) ──────────────────────────────────────────────────────

async function getGmailToken(sb: SupabaseClient): Promise<string> {
  const { data: row } = await sb.from('google_tokens')
    .select('access_token, refresh_token, expires_at').eq('id', GMAIL_ROW_ID).single()
  if (!row?.refresh_token) throw new Error('Gmail no conectado (Configuración → Gmail)')
  if (row.expires_at && new Date(row.expires_at).getTime() > Date.now() + 60_000) return row.access_token

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: CLIENT_ID, client_secret: CLIENT_SECRET,
      refresh_token: row.refresh_token, grant_type: 'refresh_token',
    }),
  })
  const t = await res.json()
  if (t.error) throw new Error('Refresh token Gmail: ' + t.error)
  const expiresAt = new Date(Date.now() + t.expires_in * 1000).toISOString()
  await sb.from('google_tokens').update({ access_token: t.access_token, expires_at: expiresAt }).eq('id', GMAIL_ROW_ID)
  return t.access_token
}

async function gmailGet(token: string, path: string) {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) throw new Error(`Gmail ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return res.json()
}

function decodeB64url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(bin, c => c.charCodeAt(0))
}

type Part = {
  mimeType?: string; filename?: string
  headers?: Array<{ name: string; value: string }>
  body?: { data?: string; attachmentId?: string; size?: number }
  parts?: Part[]
}

function header(p: Part, name: string) {
  return p.headers?.find(h => h.name.toLowerCase() === name.toLowerCase())?.value ?? ''
}

function findBody(p: Part, mime: string): string {
  if (p.mimeType?.startsWith(mime) && p.body?.data && !p.filename) {
    return new TextDecoder().decode(decodeB64url(p.body.data))
  }
  for (const c of p.parts ?? []) {
    const t = findBody(c, mime)
    if (t) return t
  }
  return ''
}

function htmlToText(html: string) {
  return html
    .replace(/<(br|\/p|\/div|\/tr|\/li)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&([a-z])acute;/gi, (_, l) => ({ a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú' } as Record<string, string>)[l.toLowerCase()] ?? l)
    .replace(/&ntilde;/g, 'ñ')
}

// Adjuntos reales: se descartan imágenes de firma (inline, con Content-ID o chicas).
function findAdjuntos(p: Part, out: Adjunto[] = []): Adjunto[] {
  if (p.filename && p.body?.attachmentId) {
    const esImagen = p.mimeType?.startsWith('image/')
    const inline   = /inline/i.test(header(p, 'Content-Disposition')) || !!header(p, 'Content-ID')
    const chica    = (p.body.size ?? 0) < 100_000
    if (!(esImagen && (inline || chica))) {
      out.push({ attachmentId: p.body.attachmentId, filename: p.filename, mimeType: p.mimeType || 'application/octet-stream' })
    }
  }
  for (const c of p.parts ?? []) findAdjuntos(c, out)
  return out
}

// ── Parseo del correo SIAU ────────────────────────────────────────────────────

const MESES: Record<string, string> = {
  ene: '01', feb: '02', mar: '03', abr: '04', may: '05', jun: '06',
  jul: '07', ago: '08', sep: '09', set: '09', oct: '10', nov: '11', dic: '12',
  jan: '01', apr: '04', aug: '08', dec: '12',
}

const TIPOS_CONOCIDOS = [
  'Solicitud de diligencias de investigación',
  'Información específica sobre término de una causa',
  'Información sobre diligencias de investigación',
  'Solicitud de copia de la carpeta',
  'Solicitud de audiencia o entrevista',
  'Solicitud de cambio de fecha/hora de citación o entrevista',
  'Solicitud de devolución de especies/dinero',
  'Solicitud de revisión de la carpeta de investigación',
  'Solicitud de revisión de evidencia',
  'Aporte de antecedentes asociados a una causa',
  'Solicitud de documentos específicos de la causa',
]

function sinTildes(s: string) { return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase() }

type Parsed = {
  ruc: string | null; folio: string | null; fechaIngreso: string | null
  tipo: string | null; respuesta: string | null; fechaRespuesta: string | null
  notaReenvio: string | null
}

function parseSiau(raw: string, internalDate: number): Parsed {
  const txt = raw.replace(/\r/g, '').replace(/[*|]/g, ' ').replace(/[ \t]+/g, ' ')

  // Reenvío: la nota de quien reenvía es el primer párrafo antes del bloque reenviado
  let notaReenvio: string | null = null
  let fechaRespuesta: string | null = null
  const fwdIdx = txt.search(/-{5,}\s*(Forwarded message|Mensaje reenviado)/i)
  let cuerpo = txt
  if (fwdIdx >= 0) {
    const antes = txt.slice(0, fwdIdx).trim().split(/\n\s*\n/)[0]?.trim()
    if (antes) notaReenvio = antes.replace(/\s+/g, ' ').slice(0, 300)
    cuerpo = txt.slice(fwdIdx)
    // "Date: mié, 16 dic 2026 a la(s) 5:53 p.m."  ó  "Date: Wed, Dec 16, 2026 ..."
    const m = cuerpo.match(/(?:Date|Fecha):\s*[^\n]*?(\d{1,2})\s+(?:de\s+)?([a-zA-Z]{3})[a-z]*\.?(?:\s+de)?,?\s+(\d{4})/)
           ?? null
    const m2 = !m ? cuerpo.match(/(?:Date|Fecha):\s*\w+,?\s+([a-zA-Z]{3})[a-z]*\s+(\d{1,2}),?\s+(\d{4})/) : null
    if (m && MESES[m[2].toLowerCase()]) fechaRespuesta = `${m[3]}-${MESES[m[2].toLowerCase()]}-${m[1].padStart(2, '0')}`
    else if (m2 && MESES[m2[1].toLowerCase()]) fechaRespuesta = `${m2[3]}-${MESES[m2[1].toLowerCase()]}-${m2[2].padStart(2, '0')}`
  }
  if (!fechaRespuesta) {
    fechaRespuesta = new Date(internalDate).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' })
  }

  const ruc   = cuerpo.match(/RUC\s*N?[°º.]?\s*(\d{6,12}\s*-\s*[\dkK])/i)?.[1].replace(/\s/g, '').toUpperCase() ?? null
  const folio = cuerpo.match(/folio\s+n[úu]mero\s*(\d{6,})/i)?.[1] ?? null
  const fi    = cuerpo.match(/con\s+fecha\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/i)
  const fechaIngreso = fi ? `${fi[3]}-${fi[2].padStart(2, '0')}-${fi[1].padStart(2, '0')}` : null

  let tipo: string | null = null
  const tm = cuerpo.match(/resuelta\/s\.?([\s\S]*?)Respuesta\s*:/i)
  if (tm) {
    tipo = tm[1].replace(/\s+/g, ' ').replace(/^[\s\-–•]+/, '').trim() || null
    if (tipo) {
      const conocido = TIPOS_CONOCIDOS.find(t => sinTildes(t) === sinTildes(tipo!))
      if (conocido) tipo = conocido
    }
  }

  let respuesta: string | null = null
  const rm = cuerpo.match(/Respuesta\s*:([\s\S]*?)(?:\n\s*Atentamente|Sistema de Informaci[oó]n y Atenci[oó]n|$)/i)
  if (rm) {
    respuesta = rm[1]
      .split(/\n\s*\n/)                                   // párrafos
      .map(p => p.replace(/\s*\n\s*/g, ' ').trim())       // une líneas cortadas
      .filter(Boolean).join('\n\n').trim() || null
  }

  return { ruc, folio, fechaIngreso, tipo, respuesta, fechaRespuesta, notaReenvio }
}

function estadoDesdeRespuesta(r: string | null): string {
  const t = sinTildes(r ?? '')
  if (/no ha lugar/.test(t)) return 'No ha lugar'
  if (/rechaz|deneg|no se accede|improcedente/.test(t)) return 'Rechazada'
  return 'Respondida'
}

// ── Causas ────────────────────────────────────────────────────────────────────

function normRuc(s: string | null | undefined) {
  return (s ?? '').replace(/[^0-9kK]/g, '').replace(/^0+/, '').toUpperCase()
}
function normFolio(s: string | null | undefined) { return (s ?? '').replace(/\D/g, '') }

// ── Drive (cuenta de servicio, unidad compartida) ─────────────────────────────

function b64url(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
}

let _driveToken: string | null = null
async function getDriveToken(): Promise<string> {
  if (_driveToken) return _driveToken
  const sa  = JSON.parse(SA_KEY_JSON)
  const now = Math.floor(Date.now() / 1000)
  const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)))
  const sigInput = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/drive',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  })}`
  const der = Uint8Array.from(atob(sa.private_key.replace(/-----[A-Z ]+-----/g, '').replace(/\s/g, '')), c => c.charCodeAt(0))
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(sigInput))
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${sigInput}.${b64url(new Uint8Array(sig))}` }),
  })
  const data = await res.json()
  if (!data.access_token) throw new Error('Drive SA: ' + JSON.stringify(data))
  _driveToken = data.access_token
  return _driveToken!
}

const driveBase = 'https://www.googleapis.com/drive/v3'

async function findOrCreateFolder(token: string, name: string, parentId: string): Promise<string> {
  const q = encodeURIComponent(`'${parentId}' in parents and name = '${name.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`)
  const r = await fetch(`${driveBase}/files?supportsAllDrives=true&includeItemsFromAllDrives=true&corpora=drive&driveId=${SHARED_DRIVE_ID}&q=${q}&fields=files(id)`,
    { headers: { Authorization: `Bearer ${token}` } })
  const d = await r.json()
  if (d.error) throw new Error('Drive buscar carpeta: ' + d.error.message)
  if (d.files?.[0]?.id) return d.files[0].id
  const c = await fetch(`${driveBase}/files?supportsAllDrives=true`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: [parentId] }),
  })
  const cd = await c.json()
  if (cd.error) throw new Error('Drive crear carpeta: ' + cd.error.message)
  return cd.id
}

// Misma convención que drive-get-folder: <Cliente>/Causa RUC <ruc>, cacheada en causa_analisis_meta
async function carpetaCausa(sb: SupabaseClient, causa: Causa): Promise<string> {
  const { data: meta } = await sb.from('causa_analisis_meta')
    .select('drive_folder_id').eq('causa_id', causa.id).maybeSingle()
  if (meta?.drive_folder_id) return meta.drive_folder_id
  const token = await getDriveToken()
  const cliente = await findOrCreateFolder(token, causa.cliente_nombre || 'Sin cliente', SHARED_DRIVE_ID)
  const label   = causa.ruc ? `Causa RUC ${causa.ruc}` : causa.rit ? `Causa RIT ${causa.rit}` : `Causa ${causa.id.slice(0, 8)}`
  const folder  = await findOrCreateFolder(token, label, cliente)
  await sb.from('causa_analisis_meta').upsert({ causa_id: causa.id, drive_folder_id: folder }, { onConflict: 'causa_id' })
  return folder
}

async function subirArchivo(folderId: string, filename: string, mimeType: string, bytes: Uint8Array) {
  const token    = await getDriveToken()
  const boundary = 'siau_' + crypto.randomUUID()
  const enc      = new TextEncoder()
  const head     = enc.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: filename, parents: [folderId] })}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`)
  const tail     = enc.encode(`\r\n--${boundary}--`)
  const body     = new Uint8Array(head.length + bytes.length + tail.length)
  body.set(head, 0); body.set(bytes, head.length); body.set(tail, head.length + bytes.length)
  const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,webViewLink', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  })
  const d = await res.json()
  if (d.error || !d.id) throw new Error('Drive upload: ' + (d.error?.message ?? JSON.stringify(d)))
  return { id: d.id as string, url: (d.webViewLink as string) || `https://drive.google.com/file/d/${d.id}/view` }
}

// Descarga los adjuntos del mensaje, los sube a la carpeta de la causa y los
// registra en documentos. Devuelve los campos de documento para siau.
async function subirAdjuntos(
  sb: SupabaseClient, gmailToken: string, msgId: string, adjuntos: Adjunto[],
  causa: Causa, folio: string | null, fecha: string | null,
) {
  if (!adjuntos.length) return null
  const folderId = await carpetaCausa(sb, causa)
  const subidos: Array<{ nombre: string; id: string; url: string }> = []
  for (const a of adjuntos) {
    const att   = await gmailGet(gmailToken, `messages/${msgId}/attachments/${a.attachmentId}`)
    const bytes = decodeB64url(att.data)
    const nombre = `${fecha ?? ''}_SIAU${folio ? '_folio' + folio : ''}_${a.filename}`.replace(/^_/, '')
    const up = await subirArchivo(folderId, nombre, a.mimeType, bytes)
    subidos.push({ nombre, ...up })
    await sb.from('documentos').insert([{
      causa_id: causa.id, nombre, drive_file_id: up.id, drive_url: up.url,
      fuente: 'gmail_siau', drive_mime: a.mimeType,
    }])
  }
  return {
    tiene_documento:  true,
    documento_nombre: subidos.map(s => s.nombre).join(' · '),
    drive_url:        subidos[0].url,
    drive_file_id:    subidos[0].id,
  }
}

async function notificar(sb: SupabaseClient, cliente: string, folio: string | null, tipo: string | null, datos: Record<string, unknown>) {
  await sb.from('notificaciones').insert({
    titulo: `Respuesta SIAU: ${cliente} · folio ${folio ?? 's/n'} · ${tipo ?? 'Solicitud'}`,
    cuerpo: (datos.respuesta as string | undefined)?.slice(0, 200) ?? '',
    tipo:   'siau',
    datos,
  })
}

// ── Procesar un mensaje ───────────────────────────────────────────────────────

async function procesarMensaje(sb: SupabaseClient, gmailToken: string, msgId: string, causas: Causa[]) {
  const msg     = await gmailGet(gmailToken, `messages/${msgId}?format=full`)
  const payload = msg.payload as Part
  const texto   = findBody(payload, 'text/plain') || htmlToText(findBody(payload, 'text/html'))
  const p       = parseSiau(texto, Number(msg.internalDate))

  if (!p.folio && !p.ruc) {
    return { resultado: 'ignorado', detalle: 'No se encontró folio ni RUC en el cuerpo' }
  }

  const adjuntos = findAdjuntos(payload)
  const causaPorRuc = p.ruc ? causas.find(c => normRuc(c.ruc) === normRuc(p.ruc)) ?? null : null

  // ¿Folio ya cargado a mano?
  let existente: Record<string, unknown> | null = null
  if (p.folio) {
    const { data } = await sb.from('siau').select('*').eq('folio', p.folio).maybeSingle()
    existente = data
    if (!existente) {
      // folios con espacios o puntos cargados a mano
      const { data: cands } = await sb.from('siau').select('*').ilike('folio', `%${p.folio.slice(-6)}%`)
      existente = (cands ?? []).find(r => normFolio(r.folio as string) === p.folio) ?? null
    }
  }

  // Causa: la de la fila existente manda; si no, la del RUC
  const causa: Causa | null = existente?.causa_id
    ? causas.find(c => c.id === existente!.causa_id) ?? causaPorRuc
    : causaPorRuc

  let doc: Record<string, unknown> | null = null
  let pendientes: Adjunto[] = adjuntos
  if (causa && adjuntos.length && !existente?.tiene_documento) {
    doc = await subirAdjuntos(sb, gmailToken, msgId, adjuntos, causa, p.folio, p.fechaRespuesta)
    pendientes = []
  } else if (existente?.tiene_documento) {
    pendientes = []
  }

  const estado = estadoDesdeRespuesta(p.respuesta)
  const ESTADOS_ABIERTOS = ['Pendiente', 'En proceso', 'Sin respuesta', '', null, undefined]

  if (existente) {
    const upd: Record<string, unknown> = {}
    if (!existente.respuesta && p.respuesta)             upd.respuesta = p.respuesta
    if (!existente.fecha_respuesta && p.fechaRespuesta)  upd.fecha_respuesta = p.fechaRespuesta
    if (ESTADOS_ABIERTOS.includes(existente.estado as string)) upd.estado = estado
    if (!existente.tipo_solicitud && p.tipo)             upd.tipo_solicitud = p.tipo
    if (!existente.fecha && p.fechaIngreso)              upd.fecha = p.fechaIngreso
    if (!existente.causa_ruc && p.ruc)                   upd.causa_ruc = p.ruc
    if (!existente.causa_id && causa) {
      upd.causa_id = causa.id; upd.causa_rit = causa.rit; upd.causa_ruc = causa.ruc ?? p.ruc
      upd.cliente_nombre = causa.cliente_nombre ?? ''
    }
    if (doc) Object.assign(upd, doc)

    if (Object.keys(upd).length === 0) {
      return { resultado: 'sin_cambios', siau_id: existente.id as string, folio: p.folio, ruc: p.ruc, adjuntos: [] }
    }
    const { error } = await sb.from('siau').update(upd).eq('id', existente.id)
    if (error) throw new Error('Update siau: ' + error.message)
    await notificar(sb, causa?.cliente_nombre || (existente.cliente_nombre as string) || 'Sin vincular', p.folio, p.tipo,
      { siau_id: existente.id, causa_id: causa?.id ?? null, respuesta: p.respuesta })
    return {
      resultado: causa ? 'actualizada' : 'sin_vincular', siau_id: existente.id as string,
      folio: p.folio, ruc: p.ruc, adjuntos: pendientes,
    }
  }

  const nueva = {
    fecha:           p.fechaIngreso,
    folio:           p.folio,
    tipo_solicitud:  p.tipo,
    solicitud:       p.tipo ?? '',
    respuesta:       p.respuesta,
    fecha_respuesta: p.fechaRespuesta,
    estado,
    notas:           p.notaReenvio ? `Reenvío: ${p.notaReenvio}` : null,
    causa_id:        causa?.id ?? null,
    causa_rit:       causa?.rit ?? null,
    causa_ruc:       causa?.ruc ?? p.ruc,
    cliente_nombre:  causa?.cliente_nombre ?? '',
    origen:          'Gmail auto',
    tiene_documento: false,
    ...(doc ?? {}),
  }
  const { data: ins, error } = await sb.from('siau').insert([nueva]).select('id').single()
  if (error) throw new Error('Insert siau: ' + error.message)

  await notificar(sb, causa?.cliente_nombre || 'Sin vincular', p.folio, p.tipo,
    { siau_id: ins.id, causa_id: causa?.id ?? null, respuesta: p.respuesta })

  return {
    resultado: causa ? 'creada' : 'sin_vincular', siau_id: ins.id as string,
    folio: p.folio, ruc: p.ruc, adjuntos: pendientes,
  }
}

// ── Modo vincular (desde la bandeja) ──────────────────────────────────────────

async function vincular(sb: SupabaseClient, siauId: string, causaId: string) {
  const { data: causa } = await sb.from('causas').select('id, rit, ruc, cliente_nombre').eq('id', causaId).single()
  if (!causa) throw new Error('Causa no encontrada')
  const { data: fila } = await sb.from('siau').select('*').eq('id', siauId).single()
  if (!fila) throw new Error('Registro SIAU no encontrado')

  const upd: Record<string, unknown> = {
    causa_id: causa.id, causa_rit: causa.rit, causa_ruc: causa.ruc ?? fila.causa_ruc,
    cliente_nombre: causa.cliente_nombre ?? '',
  }

  const { data: procs } = await sb.from('siau_gmail_procesados')
    .select('id, gmail_message_id, adjuntos').eq('siau_id', siauId).eq('adjuntos_subidos', false)
  const conAdjuntos = (procs ?? []).filter(p => Array.isArray(p.adjuntos) && p.adjuntos.length)
  if (conAdjuntos.length && !fila.tiene_documento) {
    const gmailToken = await getGmailToken(sb)
    const pr  = conAdjuntos[0]
    const doc = await subirAdjuntos(sb, gmailToken, pr.gmail_message_id, pr.adjuntos as Adjunto[], causa as Causa, fila.folio, fila.fecha_respuesta)
    if (doc) Object.assign(upd, doc)
  }
  const { error } = await sb.from('siau').update(upd).eq('id', siauId)
  if (error) throw new Error('Update siau: ' + error.message)
  if (procs?.length) {
    await sb.from('siau_gmail_procesados').update({ adjuntos_subidos: true, resultado: 'actualizada' })
      .in('id', procs.map(p => p.id))
  }
  return { ok: true }
}

// ── Main ──────────────────────────────────────────────────────────────────────

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS })
  const sb = createClient(SUPABASE_URL, SERVICE_KEY)

  let body: Record<string, string> = {}
  try { body = await req.json() } catch { /* cron sin body */ }

  try {
    if (body.accion === 'vincular') {
      if (!body.siau_id || !body.causa_id) return json({ error: 'siau_id y causa_id requeridos' }, 400)
      return json(await vincular(sb, body.siau_id, body.causa_id))
    }

    const gmailToken = await getGmailToken(sb)
    const list = await gmailGet(gmailToken, `messages?q=${encodeURIComponent(GMAIL_QUERY)}&maxResults=50`)
    const ids: string[] = (list.messages ?? []).map((m: { id: string }) => m.id)
    if (!ids.length) return json({ revisados: 0, procesados: [] })

    const { data: ya } = await sb.from('siau_gmail_procesados').select('gmail_message_id').in('gmail_message_id', ids)
    const conocidos = new Set((ya ?? []).map(r => r.gmail_message_id))
    const nuevos = ids.filter(id => !conocidos.has(id)).reverse().slice(0, MAX_POR_CORRIDA) // más antiguos primero

    if (!nuevos.length) return json({ revisados: ids.length, procesados: [] })

    const { data: causas } = await sb.from('causas').select('id, rit, ruc, cliente_nombre')
    const out: unknown[] = []

    for (const msgId of nuevos) {
      // Reserva el id (unique) para que dos corridas simultáneas no lo procesen dos veces
      const { error: resErr } = await sb.from('siau_gmail_procesados').insert({ gmail_message_id: msgId, resultado: 'procesando' })
      if (resErr) continue
      try {
        const r = await procesarMensaje(sb, gmailToken, msgId, (causas ?? []) as Causa[])
        await sb.from('siau_gmail_procesados').update({
          siau_id: (r as { siau_id?: string }).siau_id ?? null,
          folio:   (r as { folio?: string }).folio ?? null,
          ruc:     (r as { ruc?: string }).ruc ?? null,
          resultado: r.resultado,
          detalle:   (r as { detalle?: string }).detalle ?? null,
          adjuntos:  (r as { adjuntos?: Adjunto[] }).adjuntos ?? [],
          adjuntos_subidos: !((r as { adjuntos?: Adjunto[] }).adjuntos ?? []).length,
        }).eq('gmail_message_id', msgId)
        out.push({ msgId, ...r, adjuntos: undefined })
      } catch (e) {
        // Se libera la reserva para reintentar en la próxima corrida (p. ej. falla
        // pasajera de Drive). Si la fila siau ya se creó, el reintento la encuentra por folio.
        const m = (e as Error).message
        console.error(`siau-gmail-sync ${msgId}:`, m)
        await sb.from('siau_gmail_procesados').delete().eq('gmail_message_id', msgId)
        out.push({ msgId, resultado: 'error', detalle: m })
      }
    }

    // Parte 1 (extracción de OI) se engancha a los cambios de siau con un trigger
    // en la base, así que cualquier upsert hecho aquí la dispara sin código extra.
    return json({ revisados: ids.length, procesados: out })
  } catch (e) {
    return json({ error: (e as Error).message }, 500)
  }
})
