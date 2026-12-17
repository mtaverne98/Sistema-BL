import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL         = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const RESEND_API_KEY       = Deno.env.get('RESEND_API_KEY')!
const DESTINATARIO         = 'mtaverne@bianchileiva.cl'
const TZ_OFFSET            = -3  // America/Santiago (horario de invierno -3, verano -4)

function hoyChile(): string {
  const now = new Date()
  now.setHours(now.getHours() + TZ_OFFSET)
  return now.toISOString().slice(0, 10)
}

function enNDias(n: number): string {
  const d = new Date()
  d.setHours(d.getHours() + TZ_OFFSET)
  d.setDate(d.getDate() + n)
  return d.toISOString().slice(0, 10)
}

function formatFecha(iso: string): string {
  if (!iso) return ''
  const [y, m, d] = iso.slice(0, 10).split('-')
  return `${d}-${m}-${y}`
}

function diasRestantes(iso: string): number {
  const hoy = new Date(hoyChile() + 'T00:00:00')
  const target = new Date(iso + 'T00:00:00')
  return Math.round((target.getTime() - hoy.getTime()) / 86400000)
}

function chipColor(dias: number): string {
  if (dias === 0) return '#C0392B'
  if (dias <= 1)  return '#C0392B'
  if (dias <= 3)  return '#C8862B'
  return '#1E9E6A'
}

function chipLabel(dias: number): string {
  if (dias < 0)   return `Vencido hace ${Math.abs(dias)} día${Math.abs(dias) > 1 ? 's' : ''}`
  if (dias === 0) return 'Hoy'
  if (dias === 1) return 'Mañana'
  return `En ${dias} días`
}

serve(async () => {
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  const hoy      = hoyChile()
  const en48h    = enNDias(2)
  const en3dias  = enNDias(3)

  // Audiencias próximas (hoy y mañana, no suspendidas)
  const { data: audiencias } = await supabase
    .from('audiencias')
    .select('tipo, fecha, hora, tribunal, sala, cliente_nombre, causa_rit, estado')
    .gte('fecha', hoy)
    .lte('fecha', en48h)
    .eq('estado', 'Programada')           // nunca recordar pasadas, reprogramadas ni suspendidas
    .order('fecha')
    .order('hora')

  // Plazos próximos (vencen en los próximos 3 días, no completados/cancelados)
  const { data: plazos } = await supabase
    .from('plazos')
    .select('titulo, fecha_vencimiento, tipo, causa_rit, cliente_id, estado')
    .gte('fecha_vencimiento', hoy)
    .lte('fecha_vencimiento', en3dias)
    .not('estado', 'in', '("Completado","Cancelado")')
    .order('fecha_vencimiento')

  const totalAuds   = (audiencias ?? []).length
  const totalPlazos = (plazos ?? []).length

  if (totalAuds === 0 && totalPlazos === 0) {
    return new Response(JSON.stringify({ ok: true, skipped: true, reason: 'Nada que alertar' }), {
      headers: { 'Content-Type': 'application/json' },
    })
  }

  // ── Construir HTML ────────────────────────────────────────────────────────────
  const secAudiencias = totalAuds > 0 ? `
    <h2 style="color:#1A2E4A;font-size:16px;margin:24px 0 12px;border-bottom:2px solid #2570BA;padding-bottom:6px;">
      📅 Audiencias próximas (${totalAuds})
    </h2>
    <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
      ${(audiencias ?? []).map(a => {
        const dias = diasRestantes(a.fecha)
        const color = chipColor(dias)
        return `
        <tr style="border-bottom:1px solid #E3E7EC;">
          <td style="padding:10px 8px;vertical-align:top;width:90px;">
            <span style="background:${color};color:#fff;border-radius:6px;padding:2px 8px;font-size:12px;font-weight:600;white-space:nowrap;">
              ${chipLabel(dias)}
            </span>
          </td>
          <td style="padding:10px 8px;vertical-align:top;">
            <strong style="color:#1A2E4A;">${a.tipo}</strong>
            ${a.cliente_nombre ? ` — ${a.cliente_nombre}` : ''}
            ${a.causa_rit ? `<span style="color:#666;font-size:12px;"> (${a.causa_rit})</span>` : ''}
            <br>
            <span style="color:#555;font-size:13px;">
              ${formatFecha(a.fecha)}${a.hora ? ` · ${a.hora}` : ''}${a.tribunal ? ` · ${a.tribunal}` : ''}${a.sala ? `, Sala ${a.sala}` : ''}
            </span>
          </td>
        </tr>`
      }).join('')}
    </table>
  ` : ''

  const secPlazos = totalPlazos > 0 ? `
    <h2 style="color:#1A2E4A;font-size:16px;margin:24px 0 12px;border-bottom:2px solid #C8862B;padding-bottom:6px;">
      ⏰ Plazos que vencen pronto (${totalPlazos})
    </h2>
    <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
      ${(plazos ?? []).map(p => {
        const dias = diasRestantes(p.fecha_vencimiento)
        const color = chipColor(dias)
        return `
        <tr style="border-bottom:1px solid #E3E7EC;">
          <td style="padding:10px 8px;vertical-align:top;width:90px;">
            <span style="background:${color};color:#fff;border-radius:6px;padding:2px 8px;font-size:12px;font-weight:600;white-space:nowrap;">
              ${chipLabel(dias)}
            </span>
          </td>
          <td style="padding:10px 8px;vertical-align:top;">
            <strong style="color:#1A2E4A;">${p.titulo}</strong>
            ${p.causa_rit ? `<span style="color:#666;font-size:12px;"> — ${p.causa_rit}</span>` : ''}
            <br>
            <span style="color:#555;font-size:13px;">
              Vence ${formatFecha(p.fecha_vencimiento)} · ${p.tipo || 'Interno'}
            </span>
          </td>
        </tr>`
      }).join('')}
    </table>
  ` : ''

  const html = `
  <!DOCTYPE html>
  <html>
  <body style="margin:0;padding:0;background:#F5F6F8;font-family:system-ui,-apple-system,sans-serif;">
    <div style="max-width:600px;margin:0 auto;background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,.08);">
      <div style="background:#1A2E4A;padding:20px 28px;">
        <p style="margin:0;color:#fff;font-size:18px;font-weight:600;">Sistema BL · Alerta diaria</p>
        <p style="margin:4px 0 0;color:#a0b8d0;font-size:13px;">${formatFecha(hoy)}</p>
      </div>
      <div style="padding:20px 28px;">
        ${secAudiencias}
        ${secPlazos}
        <p style="margin:24px 0 0;color:#aaa;font-size:12px;text-align:center;">
          <a href="https://sistema-bl-alpha.vercel.app" style="color:#2570BA;">Abrir Sistema BL</a>
        </p>
      </div>
    </div>
  </body>
  </html>`

  // ── Enviar con Resend ─────────────────────────────────────────────────────────
  const res = await fetch('https://api.resend.com/emails', {
    method:  'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from:    'Sistema BL <onboarding@resend.dev>',
      to:      [DESTINATARIO],
      subject: `BL · ${totalAuds > 0 ? `${totalAuds} audiencia${totalAuds > 1 ? 's' : ''}` : ''}${totalAuds > 0 && totalPlazos > 0 ? ' · ' : ''}${totalPlazos > 0 ? `${totalPlazos} plazo${totalPlazos > 1 ? 's' : ''}` : ''} — ${formatFecha(hoy)}`,
      html,
    }),
  })

  const resData = await res.json()
  if (!res.ok) throw new Error('Resend error: ' + JSON.stringify(resData))

  return new Response(JSON.stringify({ ok: true, audiencias: totalAuds, plazos: totalPlazos, emailId: resData.id }), {
    headers: { 'Content-Type': 'application/json' },
  })
})
