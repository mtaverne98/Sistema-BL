import { createContext, useContext, useState, useEffect, useMemo, useRef } from 'react'
import { supabase } from '../lib/supabase'

const TODAY = new Date().toISOString().slice(0, 10)
const LS_SETTINGS = 'notif-settings'
const LS_SENT     = `notif-sent-${TODAY}`
const LS_PERM_ASKED = 'notif-permission-asked'

function daysDiff(isoDate) {
  if (!isoDate) return null
  return Math.round((new Date(isoDate + 'T00:00:00') - new Date(TODAY + 'T00:00:00')) / 86400000)
}

function daysSinceISO(isoString) {
  if (!isoString) return null
  return Math.round((Date.now() - new Date(isoString).getTime()) / 86400000)
}

function defaultSettings() {
  return {
    browserEnabled: true,
    tipos: { plazo: true, audiencia: true, tarea: true, revision: true, pendiente: true },
  }
}

function loadSettings() {
  const d = defaultSettings()
  try {
    const s = JSON.parse(localStorage.getItem(LS_SETTINGS) || '{}')
    return { ...d, ...s, tipos: { ...d.tipos, ...(s.tipos || {}) } }
  } catch { return d }
}

function getSentToday() {
  try { return new Set(JSON.parse(localStorage.getItem(LS_SENT) || '[]')) }
  catch { return new Set() }
}

function markSent(id) {
  try {
    const s = getSentToday(); s.add(id)
    localStorage.setItem(LS_SENT, JSON.stringify([...s]))
  } catch {}
}

const NotificationCtx = createContext(null)
export const useNotifications = () => useContext(NotificationCtx)

export function NotificationProvider({ children }) {
  const [plazos,     setPlazos]     = useState([])
  const [audiencias, setAudiencias] = useState([])
  const [tareas,     setTareas]     = useState([])
  const [revActiva,  setRevActiva]  = useState(null)
  const [pendientes, setPendientes] = useState([])
  const [dbNotifs,   setDbNotifs]   = useState([])  // notificaciones desde tabla
  const [settings,   setSettingsState] = useState(loadSettings)
  const [permission, setPermission] = useState(() => {
    try { return Notification.permission } catch { return 'default' }
  })
  const [showPermBanner, setShowPermBanner] = useState(false)
  const initialLoaded  = useRef(false)
  const prevUrgentIds  = useRef(new Set())

  async function fetchData() {
    const [
      { data: p },
      { data: a },
      { data: t },
      { data: rev },
      { data: pend },
    ] = await Promise.all([
      supabase.from('plazos')
        .select('id, titulo, fecha_vencimiento, estado, cliente_nombre')
        .eq('estado', 'Activo'),
      supabase.from('audiencias')
        .select('id, tipo, fecha, causa_rit, cliente_nombre, estado')
        .eq('estado', 'Programada')
        .gte('fecha', new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' })),
      supabase.from('tareas')
        .select('id, titulo, fecha_vencimiento, estado')
        .neq('estado', 'Completada'),
      supabase.from('revision_activa')
        .select('id, fecha_inicio, activa')
        .eq('activa', true)
        .limit(1)
        .maybeSingle(),
      supabase.from('agenda_pendientes')
        .select('id, texto, created_at, causa_id')
        .eq('resuelto', false),
    ])
    setPlazos(p || [])
    setAudiencias(a || [])
    setTareas(t || [])
    setRevActiva(rev || null)
    setPendientes(pend || [])
  }

  async function fetchDbNotifs() {
    const { data } = await supabase
      .from('notificaciones')
      .select('id, titulo, cuerpo, tipo, created_at, datos')
      .eq('leida', false)
      .order('created_at', { ascending: false })
      .limit(30)
    setDbNotifs(data || [])
  }

  async function marcarLeidaDb(id) {
    await supabase.from('notificaciones').update({ leida: true }).eq('id', id)
    setDbNotifs(prev => prev.filter(n => n.id !== id))
  }

  async function marcarTodasLeidasDb() {
    await supabase.from('notificaciones').update({ leida: true }).eq('leida', false)
    setDbNotifs([])
  }

  useEffect(() => {
    fetchData().then(() => { initialLoaded.current = true })
    fetchDbNotifs()
  }, [])

  // Escuchar notificaciones nuevas desde la tabla en tiempo real
  useEffect(() => {
    const channel = supabase
      .channel('notificaciones-realtime')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notificaciones' }, (payload) => {
        const n = payload.new
        setDbNotifs(prev => [n, ...prev].slice(0, 30))
        // Notificación de escritorio inmediata
        if (permission === 'granted') {
          try {
            const notif = new Notification('Sistema BL — ' + n.titulo, {
              body: n.cuerpo ?? '',
              icon: '/logo.jpg',
              tag: `db-${n.id}`,
            })
            notif.onclick = () => { window.focus(); window.location.href = '/audiencias' }
          } catch {}
        }
      })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [permission])

  // Mostrar banner de permiso la primera vez (si no se ha pedido antes y no está concedido)
  useEffect(() => {
    if (!('Notification' in window)) return
    if (Notification.permission !== 'default') return
    try {
      if (localStorage.getItem(LS_PERM_ASKED)) return
    } catch {}
    // Esperar 3 segundos para no interrumpir la carga inicial
    const t = setTimeout(() => setShowPermBanner(true), 3000)
    return () => clearTimeout(t)
  }, [])

  useEffect(() => {
    function onVisible() { if (document.visibilityState === 'visible') fetchData() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  const notifications = useMemo(() => {
    const items = []

    if (settings.tipos.plazo) {
      plazos.forEach(p => {
        const d = daysDiff(p.fecha_vencimiento)
        if (d === null) return
        if (d === 0) {
          items.push({ id: `plazo-${p.id}-hoy`, type: 'plazo', urgency: 'high',
            title: 'Plazo vence hoy',
            subtitle: [p.titulo, p.cliente_nombre].filter(Boolean).join(' · '),
            navigateTo: '/plazos' })
        } else if (d > 0 && d <= 3) {
          items.push({ id: `plazo-${p.id}-${d}d`, type: 'plazo', urgency: 'medium',
            title: `Plazo en ${d} día${d !== 1 ? 's' : ''}`,
            subtitle: [p.titulo, p.cliente_nombre].filter(Boolean).join(' · '),
            navigateTo: '/plazos' })
        }
      })
    }

    if (settings.tipos.audiencia) {
      audiencias.forEach(a => {
        const d = daysDiff(a.fecha)
        if (d === null) return
        if (d === 0) {
          items.push({ id: `aud-${a.id}-hoy`, type: 'audiencia', urgency: 'high',
            title: 'Audiencia hoy',
            subtitle: [a.tipo, a.causa_rit, a.cliente_nombre].filter(Boolean).join(' · '),
            navigateTo: '/audiencias' })
        } else if (d === 1) {
          items.push({ id: `aud-${a.id}-manana`, type: 'audiencia', urgency: 'high',
            title: 'Audiencia mañana',
            subtitle: [a.tipo, a.causa_rit, a.cliente_nombre].filter(Boolean).join(' · '),
            navigateTo: '/audiencias' })
        } else if (d > 1 && d <= 7) {
          items.push({ id: `aud-${a.id}-semana`, type: 'audiencia', urgency: 'medium',
            title: `Audiencia en ${d} días`,
            subtitle: [a.tipo, a.causa_rit, a.cliente_nombre].filter(Boolean).join(' · '),
            navigateTo: '/audiencias' })
        }
      })
    }

    if (settings.tipos.tarea) {
      tareas.forEach(t => {
        if (!t.fecha_vencimiento) return
        const d = daysDiff(t.fecha_vencimiento)
        if (d === null) return
        if (d < 0) {
          items.push({ id: `tarea-${t.id}-vencida`, type: 'tarea', urgency: 'high',
            title: `Tarea vencida (${Math.abs(d)} día${Math.abs(d) !== 1 ? 's' : ''})`,
            subtitle: t.titulo || '',
            navigateTo: '/tareas' })
        } else if (d === 0) {
          items.push({ id: `tarea-${t.id}-hoy`, type: 'tarea', urgency: 'high',
            title: 'Tarea vence hoy', subtitle: t.titulo || '',
            navigateTo: '/tareas' })
        } else if (d <= 2) {
          items.push({ id: `tarea-${t.id}-${d}d`, type: 'tarea', urgency: 'medium',
            title: `Tarea en ${d} día${d !== 1 ? 's' : ''}`, subtitle: t.titulo || '',
            navigateTo: '/tareas' })
        }
      })
    }

    if (settings.tipos.revision && revActiva?.fecha_inicio) {
      const d = daysSinceISO(revActiva.fecha_inicio)
      if (d !== null && d >= 14) {
        items.push({ id: `rev-${revActiva.id}`, type: 'revision', urgency: 'medium',
          title: `Período de revisión vencido (${d} días)`,
          subtitle: 'El período de revisión activo lleva más de 14 días abierto',
          navigateTo: '/revision' })
      }
    }

    if (settings.tipos.pendiente) {
      pendientes.forEach(p => {
        const d = daysSinceISO(p.created_at)
        if (d === null || d < 4) return
        items.push({ id: `pend-${p.id}`, type: 'pendiente', urgency: 'low',
          title: `Pendiente sin resolver (${d} día${d !== 1 ? 's' : ''})`,
          subtitle: (p.texto || '').slice(0, 70),
          navigateTo: '/apuntes' })
      })
    }

    // Notificaciones desde la tabla (Reporte PJUD, alertas, etc.)
    if (settings.tipos.audiencia) {
      dbNotifs.forEach(n => {
        const tipo = n.tipo === 'alerta' ? 'plazo' : 'audiencia'
        items.push({
          id:         `db-${n.id}`,
          type:       tipo,
          urgency:    n.tipo === 'alerta' ? 'medium' : 'high',
          title:      n.titulo,
          subtitle:   n.cuerpo ?? '',
          navigateTo: '/audiencias',
          dbId:       n.id,
        })
      })
    }

    return items
  }, [plazos, audiencias, tareas, revActiva, pendientes, dbNotifs, settings])

  // Browser notifications
  useEffect(() => {
    if (!settings.browserEnabled) return
    if (permission !== 'granted') return
    if (!initialLoaded.current) return
    if (notifications.length === 0) return

    const sent = getSentToday()
    const summaryKey = `summary-${TODAY}`

    if (!sent.has(summaryKey)) {
      try {
        const n = new Notification('Sistema BL', {
          body: `Tienes ${notifications.length} aviso${notifications.length !== 1 ? 's' : ''} pendiente${notifications.length !== 1 ? 's' : ''}`,
          icon: '/logo.jpg',
          tag: summaryKey,
        })
        n.onclick = () => { window.focus(); window.location.href = '/' }
      } catch {}
      markSent(summaryKey)
    }

    // Urgentes durante sesión: audiencias hoy/mañana + plazos hoy
    const urgentNow = notifications.filter(n =>
      (n.type === 'audiencia' && n.urgency === 'high') ||
      (n.type === 'plazo' && n.id.endsWith('-hoy'))
    )

    urgentNow.forEach(notif => {
      if (!sent.has(notif.id) && !prevUrgentIds.current.has(notif.id)) {
        try {
          const n = new Notification('Sistema BL — Aviso urgente', {
            body: `${notif.title}: ${notif.subtitle}`,
            icon: '/logo.jpg',
            tag: notif.id,
          })
          n.onclick = () => { window.focus(); window.location.href = notif.navigateTo || '/' }
        } catch {}
        markSent(notif.id)
      }
    })

    prevUrgentIds.current = new Set(urgentNow.map(n => n.id))
  }, [notifications, permission, settings.browserEnabled])

  async function requestPermission() {
    if (!('Notification' in window)) return 'not-supported'
    try { localStorage.setItem(LS_PERM_ASKED, '1') } catch {}
    setShowPermBanner(false)
    const result = await Notification.requestPermission()
    setPermission(result)
    return result
  }

  function dismissPermBanner() {
    try { localStorage.setItem(LS_PERM_ASKED, '1') } catch {}
    setShowPermBanner(false)
  }

  function saveSettings(patch) {
    const next = { ...settings, ...patch, tipos: { ...settings.tipos, ...(patch.tipos || {}) } }
    setSettingsState(next)
    try { localStorage.setItem(LS_SETTINGS, JSON.stringify(next)) } catch {}
  }

  return (
    <NotificationCtx.Provider value={{ notifications, permission, requestPermission, dismissPermBanner, showPermBanner, settings, saveSettings, dbNotifs, marcarLeidaDb, marcarTodasLeidasDb }}>
      {children}
    </NotificationCtx.Provider>
  )
}
