import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL         = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const GOOGLE_CLIENT_ID     = Deno.env.get('GOOGLE_CLIENT_ID')!
const GOOGLE_CLIENT_SECRET = Deno.env.get('GOOGLE_CLIENT_SECRET')!

const TOKEN_ROW_ID = '00000000-0000-0000-0000-000000000001'
const GCAL_BASE    = 'https://www.googleapis.com/calendar/v3/calendars'

function gcalEventToAudiencia(event: Record<string, unknown>) {
  const summary = (event.summary as string) || ''
  const sep = summary.includes(' – ') ? ' – ' : ' - '
  const parts = summary.split(sep)
  const tipo          = parts[0]?.trim() || 'Audiencia'
  const cliente_nombre = parts[1]?.trim() || null

  const start  = event.start as Record<string, string>
  const fecha  = (start?.dateTime || start?.date || '').slice(0, 10)
  const hora   = start?.dateTime ? start.dateTime.slice(11, 16) : null

  const desc = (event.description as string) || ''
  const ritMatch = desc.match(/RIT:\s*(.+)/im)
  const causa_rit = ritMatch ? ritMatch[1].trim() : null

  const location  = (event.location as string) || ''
  const locParts  = location.split(',').map(s => s.trim())
  const tribunal  = locParts[0] || null
  const sala      = locParts[1] || null

  return { tipo, fecha, hora, cliente_nombre, tribunal, sala, causa_rit, notas: desc || null, estado: 'Pendiente', google_event_id: event.id as string }
}

serve(async (req) => {
  const resourceState = req.headers.get('X-Goog-Resource-State')
  const channelId     = req.headers.get('X-Goog-Channel-Id')

  // Acknowledge Google's initial sync ping and unknown states immediately
  if (!resourceState || resourceState === 'sync') {
    return new Response('ok', { status: 200 })
  }

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)

    const { data: tokenRow } = await supabase
      .from('google_tokens')
      .select('*')
      .eq('id', TOKEN_ROW_ID)
      .single()

    if (!tokenRow) return new Response('ok', { status: 200 })

    // Verify this notification belongs to our registered channel
    if (tokenRow.webhook_channel_id && tokenRow.webhook_channel_id !== channelId) {
      return new Response('ok', { status: 200 })
    }

    // Get/refresh access token
    let accessToken = tokenRow.access_token as string
    if (new Date(tokenRow.expires_at as string) <= new Date() && tokenRow.refresh_token) {
      const res = await fetch('https://oauth2.googleapis.com/token', {
        method:  'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          refresh_token: tokenRow.refresh_token as string,
          client_id:     GOOGLE_CLIENT_ID,
          client_secret: GOOGLE_CLIENT_SECRET,
          grant_type:    'refresh_token',
        }),
      })
      const refreshed = await res.json()
      if (!refreshed.error) {
        accessToken = refreshed.access_token
        const expiresAt = new Date(Date.now() + ((refreshed.expires_in ?? 3600) - 60) * 1000).toISOString()
        await supabase.from('google_tokens').update({ access_token: accessToken, expires_at: expiresAt }).eq('id', TOKEN_ROW_ID)
      }
    }

    if (!tokenRow.bl_calendar_id) return new Response('ok', { status: 200 })
    const calEnc = encodeURIComponent(tokenRow.bl_calendar_id as string)

    // Fetch changed events using sync token (delta sync)
    const syncToken = tokenRow.gcal_sync_token as string | null
    let fetchUrl = `${GCAL_BASE}/${calEnc}/events?singleEvents=true`
    if (syncToken) {
      fetchUrl += `&syncToken=${encodeURIComponent(syncToken)}`
    } else {
      const twoWeeksAgo = new Date()
      twoWeeksAgo.setDate(twoWeeksAgo.getDate() - 14)
      fetchUrl += `&timeMin=${twoWeeksAgo.toISOString().slice(0, 10)}T00:00:00-03:00&maxResults=500`
    }

    let evData: Record<string, unknown>
    const evRes = await fetch(fetchUrl, { headers: { Authorization: `Bearer ${accessToken}` } })
    evData = await evRes.json()

    // 410 Gone: sync token invalid, do a fresh full sync to get a new token
    if ((evData.error as Record<string, unknown>)?.code === 410) {
      console.log('Sync token expired, doing full resync to get fresh token')
      const twoWeeksAgo = new Date()
      twoWeeksAgo.setDate(twoWeeksAgo.getDate() - 14)
      const freshRes = await fetch(
        `${GCAL_BASE}/${calEnc}/events?singleEvents=true&timeMin=${twoWeeksAgo.toISOString().slice(0, 10)}T00:00:00-03:00&maxResults=500`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      )
      evData = await freshRes.json()
    }

    // Store updated sync token
    if (evData.nextSyncToken) {
      await supabase.from('google_tokens').update({ gcal_sync_token: evData.nextSyncToken }).eq('id', TOKEN_ROW_ID)
    }

    const changedEvents = (evData.items as Record<string, unknown>[]) || []
    if (changedEvents.length === 0) return new Response('ok', { status: 200 })

    const eventIds = changedEvents.map(e => e.id as string)
    const { data: existingAuds } = await supabase
      .from('audiencias')
      .select('id, google_event_id, fecha, hora')
      .in('google_event_id', eventIds)

    const audByEventId = new Map((existingAuds || []).map((a: Record<string, unknown>) => [a.google_event_id as string, a]))

    for (const event of changedEvents) {
      const existing = audByEventId.get(event.id as string)

      if ((event.status as string) === 'cancelled') {
        if (existing) {
          await supabase.from('audiencias').update({ google_event_id: null }).eq('id', (existing as Record<string, unknown>).id as string)
        }
        continue
      }

      if (existing) {
        const start      = event.start as Record<string, string>
        const gcalFecha  = (start?.dateTime || start?.date || '').slice(0, 10)
        const gcalHora   = start?.dateTime ? start.dateTime.slice(11, 16) : null
        const updates: Record<string, string> = {}
        const ex = existing as Record<string, unknown>
        if (gcalFecha && gcalFecha !== ex.fecha) updates.fecha = gcalFecha
        if (gcalHora  && gcalHora  !== ex.hora)  updates.hora  = gcalHora
        if (Object.keys(updates).length > 0) {
          await supabase.from('audiencias').update(updates).eq('id', ex.id as string)
        }
      } else {
        // New event added directly in Google Calendar — import as audiencia
        const aud = gcalEventToAudiencia(event)
        if (aud.fecha) {
          const { error } = await supabase.from('audiencias').insert([aud])
          if (!error) console.log('Imported new audiencia from GCal:', event.summary)
        }
      }
    }

    return new Response('ok', { status: 200 })
  } catch (e) {
    console.error('Webhook error:', (e as Error).message)
    return new Response('ok', { status: 200 })
  }
})
