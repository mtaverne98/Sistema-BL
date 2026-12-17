import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL             = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const REPORTE_SECRET           = Deno.env.get('REPORTE_SECRET') ?? ''

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
  })

// ── Normalización de RIT ──────────────────────────────────────────────────────
// Acepta: "986-2025", "2025-986", "768949-15-2025", "2025-768949-15", etc.
// Devuelve siempre: "<numero>-<año>"
function normalizarRIT(rit: string): string {
  if (!rit?.trim()) return ''
  const partes = rit.trim().replace(/\s/g, '').split('-').filter(Boolean)
  const año = partes.find(p => p.length === 4 && parseInt(p) >= 2000)
  if (!año) return rit.trim().toLowerCase()
  const nums = partes.filter(p => p !== año).sort((a, b) => b.length - a.length)
  const principal = nums[0] || ''
  return `${principal}-${año}`
}

function ritCoincide(ritCausa: string | null | undefined, ritIncoming: string): boolean {
  if (!ritCausa || !ritIncoming) return false
  return normalizarRIT(ritCausa) === normalizarRIT(ritIncoming)
}

// ── Normalización de tribunal (comparación parcial) ───────────────────────────
function tipoNorm(t: string | null | undefined): string {
  return (t ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim()
}

// Hora vacía o 00:00 → null ("Sin hora")
function normHora(h: string | null | undefined): string | null {
  const v = (h ?? '').trim().slice(0, 5)
  if (!v || v === '00:00') return null
  return v
}

const fechaCL = (f: string) => f.split('-').reverse().join('-')

function tribunalCoincide(tCausa: string | null | undefined, tIncoming: string): boolean {
  if (!tCausa || !tIncoming) return true  // si uno falta, no filtrar
  const a = tCausa.toLowerCase().replace(/[^a-záéíóúñ0-9]/g, '')
  const b = tIncoming.toLowerCase().replace(/[^a-záéíóúñ0-9]/g, '')
  return a.includes(b.slice(0, 8)) || b.includes(a.slice(0, 8))
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'x-reporte-secret, content-type' } })

  // ── Autenticación ─────────────────────────────────────────────────────────
  const secretHeader = req.headers.get('x-reporte-secret') ?? ''
  if (REPORTE_SECRET && secretHeader !== REPORTE_SECRET) {
    return json({ error: 'No autorizado' }, 401)
  }

  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405)

  let body: { fecha_reporte?: string; audiencias?: unknown[] }
  try { body = await req.json() }
  catch { return json({ error: 'JSON inválido' }, 400) }

  const fechaReporte = body.fecha_reporte ?? new Date().toISOString().slice(0, 10)
  const incoming     = Array.isArray(body.audiencias) ? body.audiencias : []

  if (incoming.length === 0) return json({ ok: true, mensaje: 'Sin audiencias en el reporte' })

  const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

  // ── Cargar todas las causas activas para matching ─────────────────────────
  const { data: causas, error: errCausas } = await sb
    .from('causas')
    .select('id, rit, ruc, tribunal, cliente_id, cliente_nombre, estado')
    .neq('estado', 'Archivada')

  if (errCausas) return json({ error: 'Error cargando causas: ' + errCausas.message }, 500)

  const resumen = { creadas: 0, actualizadas: 0, duplicadas: 0, sin_vincular: 0, detalle: [] as unknown[] }

  for (const raw of incoming) {
    const aud = raw as Record<string, string>
    const ritRaw    = aud.rit ?? aud.rol ?? ''
    const tribunal  = (aud.tribunal ?? '').trim()
    const tipo      = (aud.tipo ?? 'Audiencia').trim()
    const fecha     = aud.fecha ?? ''
    const hora      = normHora(aud.hora)
    const modalidad = aud.modalidad ?? null
    const clienteTxt = aud.cliente ?? ''

    if (!fecha) {
      resumen.detalle.push({ rit: ritRaw, resultado: 'sin_fecha', motivo: 'No tiene fecha' })
      continue
    }

    // ── Buscar causa por RIT + tribunal ───────────────────────────────────
    const candidatas = (causas ?? []).filter(c =>
      ritCoincide(c.rit, ritRaw) || ritCoincide(c.ruc, ritRaw)
    )
    const coincidentes = candidatas.filter(c => tribunalCoincide(c.tribunal, tribunal))
    const causa = coincidentes.length === 1 ? coincidentes[0]
      : candidatas.length === 1 ? candidatas[0]  // acepta si no hay ambigüedad de RIT
      : null

    if (!causa) {
      // ── Sin vincular ──────────────────────────────────────────────────
      await sb.from('audiencias_sin_vincular').insert({
        reporte_fecha: fechaReporte,
        cliente_texto: clienteTxt,
        tribunal,
        rit_raw: ritRaw,
        tipo,
        fecha,
        hora: hora || null,
        modalidad,
      })
      await sb.from('notificaciones').insert({
        titulo: `Sin vincular: ${clienteTxt || ritRaw || 'Audiencia'}`,
        cuerpo:  `${tipo} · ${fecha}${hora ? ' ' + hora : ''} · ${tribunal || 'Sin tribunal'} · RIT: ${ritRaw || 'no informado'}`,
        tipo:    'alerta',
        datos:   { rit_raw: ritRaw, tribunal, fecha, tipo, cliente_texto: clienteTxt },
      })
      resumen.sin_vincular++
      resumen.detalle.push({ rit: ritRaw, resultado: 'sin_vincular', motivo: coincidentes.length > 1 ? 'Más de una causa con ese RIT' : 'No se encontró causa' })
      continue
    }

    // ── Buscar duplicado: misma causa + tipo + fecha ──────────────────────
    const { data: mismaFecha } = await sb
      .from('audiencias')
      .select('id, fecha, hora, tipo')
      .eq('causa_id', causa.id)
      .eq('fecha', fecha)
    const existente = (mismaFecha ?? []).find(a => tipoNorm(a.tipo) === tipoNorm(tipo))

    if (existente) {
      const horaAnterior = existente.hora ? existente.hora.slice(0, 5) : null
      if (!hora || hora === horaAnterior) {
        resumen.duplicadas++
        resumen.detalle.push({ rit: ritRaw, resultado: 'duplicada', causa_id: causa.id })
        continue
      }
      // ── Cambio de hora ────────────────────────────────────────────────
      const cliente = causa.cliente_nombre ?? clienteTxt
      const deTxt   = horaAnterior ?? 'Sin hora'
      await sb.from('audiencias').update({ hora, reporte_fecha: fechaReporte }).eq('id', existente.id)
      await sb.from('audiencias_log').insert({
        audiencia_id: existente.id,
        causa_id:     causa.id,
        tipo_cambio:  'hora_actualizada',
        detalle:      `Cambio de hora: de ${deTxt} a ${hora} (reporte ${fechaCL(fechaReporte)})`,
        origen:       'Reporte PJUD',
      })
      await sb.from('notificaciones').insert({
        titulo: `Cambio de hora: ${cliente} · ${fechaCL(fecha)} · de ${deTxt} a ${hora}`,
        cuerpo:  `${tipo} · ${tribunal || causa.tribunal || ''}`,
        tipo:    'audiencia',
        datos:   { causa_id: causa.id, audiencia_id: existente.id },
      })
      resumen.actualizadas++
      resumen.detalle.push({ rit: ritRaw, resultado: 'hora_actualizada', causa_id: causa.id })
      continue
    }

    // ── Crear nueva audiencia ─────────────────────────────────────────────
    const { data: nueva } = await sb.from('audiencias').insert({
      causa_id:       causa.id,
      cliente_id:     causa.cliente_id,
      cliente_nombre: causa.cliente_nombre ?? clienteTxt,
      causa_rit:      causa.rit ?? causa.ruc ?? ritRaw,
      tipo,
      fecha,
      hora:           hora || null,
      tribunal:       tribunal || causa.tribunal || null,
      modalidad:      modalidad || null,
      estado:         'Programada',
      origen:         'Reporte PJUD',
      reporte_fecha:  fechaReporte,
    }).select('id').single()

    // El trigger de la BD marca como "Reprogramada" la anterior (misma causa
    // y tipo, otra fecha) y notifica. Aquí solo se refleja en el resumen.
    const { data: anteriores } = nueva
      ? await sb.from('audiencias').select('id').eq('reprogramada_a', nueva.id)
      : { data: [] }
    const esReprogramacion = (anteriores ?? []).length > 0

    if (nueva) {
      await sb.from('audiencias_log').insert({
        audiencia_id: nueva.id,
        causa_id:     causa.id,
        tipo_cambio:  'creada',
        detalle:      `Creada desde reporte ${fechaReporte}`,
        origen:       'Reporte PJUD',
      })
      const fechaFmt = fechaCL(fecha)
      if (!esReprogramacion) await sb.from('notificaciones').insert({
        titulo: `Nueva audiencia: ${causa.cliente_nombre ?? clienteTxt}`,
        cuerpo:  `${tipo} · ${fechaFmt}${hora ? ' ' + hora : ''} · ${tribunal || causa.tribunal || ''}`,
        tipo:    'audiencia',
        datos:   { causa_id: causa.id, audiencia_id: nueva.id },
      })
    }
    resumen.creadas++
    resumen.detalle.push({ rit: ritRaw, resultado: esReprogramacion ? 'reprogramada' : 'creada', causa_id: causa.id })
  }

  return json({ ok: true, fecha_reporte: fechaReporte, ...resumen })
})
