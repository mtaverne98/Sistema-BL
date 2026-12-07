import { useState, useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import {
  Settings, Link2, RefreshCw, CheckCircle, XCircle,
  ChevronDown, ExternalLink, AlertCircle, Calendar,
  Loader, Unlink, Info, HardDrive, Mail,
  Bell, Gavel, CheckSquare, ClipboardCheck, Clock,
} from 'lucide-react'
import { useNotifications } from '../context/NotificationContext'
import {
  getAuthUrl,
  checkConnectionServer, disconnectServer, syncViaEdgeFunction,
  getSyncSettings, setSyncEnabled,
  registerWebhook, unregisterWebhook, getWebhookStatus,
} from '../lib/googleCalendar'
import {
  getDriveAuthUrl, checkDriveConnection, disconnectDrive,
} from '../lib/driveApi'
import {
  getGmailAuthUrl, getGmailConnectionInfo, disconnectGmail,
} from '../lib/gmailApi'
import { supabase } from '../lib/supabase'

// ── Section wrapper ───────────────────────────────────────────────────────────
function Section({ title, description, children }) {
  return (
    <div className="mb-8">
      <div className="mb-4">
        <h2 className="text-sm font-bold text-[#1a2e4a]">{title}</h2>
        {description && <p className="text-xs text-gray-400 mt-0.5">{description}</p>}
      </div>
      <div className="bg-white rounded-2xl border border-gray-100 overflow-hidden shadow-sm">
        {children}
      </div>
    </div>
  )
}

// ── Google Calendar integration card ─────────────────────────────────────────
function GoogleCalendarCard() {
  const location = useLocation()
  const [connected,    setConnected]    = useState(false)
  const [loading,      setLoading]      = useState(true)
  const [syncEnabled,  setSyncEnabledS] = useState(true)
  const [lastSyncAt,   setLastSyncAt]   = useState(null)
  const [syncStatus,   setSyncStatus]   = useState(null) // 'syncing'|'done'|'error'
  const [syncMsg,      setSyncMsg]      = useState('')
  const [webhook,      setWebhook]      = useState(null) // { registered, expiresAt }
  const [webhookBusy,  setWebhookBusy]  = useState(false)

  useEffect(() => {
    async function check() {
      setLoading(true)
      const ok = await checkConnectionServer(supabase)
      setConnected(ok)
      if (ok) {
        const settings = await getSyncSettings(supabase)
        setSyncEnabledS(settings.sync_enabled !== false)
        setLastSyncAt(settings.last_sync_at)
        const wh = await getWebhookStatus(supabase)
        setWebhook(wh)
      }
      setLoading(false)
    }
    check()
  }, [])

  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const cal    = params.get('calendar')
    if (cal === 'connected') {
      checkConnectionServer(supabase).then(async ok => {
        setConnected(ok)
        if (ok) {
          const settings = await getSyncSettings(supabase)
          setSyncEnabledS(settings.sync_enabled !== false)
          setLastSyncAt(settings.last_sync_at)
        }
      })
      window.history.replaceState({}, '', '/configuracion')
    } else if (cal === 'error') {
      const msg = params.get('msg') || 'Error al conectar Google Calendar'
      setSyncStatus('error')
      setSyncMsg(decodeURIComponent(msg))
      window.history.replaceState({}, '', '/configuracion')
    }
  }, [location.search])

  function handleConnect() {
    window.location.href = getAuthUrl()
  }

  async function handleDisconnect() {
    await disconnectServer(supabase)
    setConnected(false)
    setSyncStatus(null)
    setSyncMsg('')
  }

  async function handleToggleSync(enabled) {
    setSyncEnabledS(enabled)
    await setSyncEnabled(supabase, enabled)
  }

  async function handleSyncAll() {
    setSyncStatus('syncing')
    setSyncMsg('Sincronizando audiencias con Google Calendar…')
    try {
      const result = await syncViaEdgeFunction()
      const { created = 0, updated = 0, total = 0, imported = 0 } = result
      setSyncStatus('done')
      const parts = [`${total} procesadas`, `${created} creadas`, `${updated} actualizadas`]
      if (imported > 0) parts.push(`${imported} importadas desde Google`)
      setSyncMsg(parts.join(' · '))
      setLastSyncAt(new Date().toISOString())
      setTimeout(() => { setSyncStatus(null); setSyncMsg('') }, 6000)
    } catch (e) {
      setSyncStatus('error')
      setSyncMsg(e.message)
      setTimeout(() => { setSyncStatus(null); setSyncMsg('') }, 6000)
    }
  }

  function fmtLastSync(iso) {
    if (!iso) return 'Nunca'
    const d = new Date(iso)
    const now = new Date()
    const diff = Math.floor((now - d) / 60000)
    if (diff < 2)  return 'Hace un momento'
    if (diff < 60) return `Hace ${diff} min`
    const h = Math.floor(diff / 60)
    if (h < 24) return `Hace ${h}h`
    return d.toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' })
  }

  return (
    <div className="p-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-4 mb-5">
        <div className="flex items-center gap-3">
          {/* Google icon */}
          <div className="w-10 h-10 rounded-xl bg-white border border-gray-100 shadow-sm flex items-center justify-center flex-shrink-0">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
              <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
              <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
              <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
            </svg>
          </div>
          <div>
            <p className="text-sm font-bold text-[#1a2e4a]">Google Calendar</p>
            <p className="text-xs text-gray-400">Sincronización bidireccional de audiencias</p>
          </div>
        </div>

        {/* Status badge */}
        {loading ? (
          <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-1 rounded-full bg-gray-50 text-gray-300 border border-gray-100 flex-shrink-0">
            <Loader size={10} className="animate-spin" />
            Verificando…
          </span>
        ) : connected ? (
          <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-100 flex-shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            Conectado
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-1 rounded-full bg-gray-50 text-gray-400 border border-gray-100 flex-shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-gray-300" />
            Sin conectar
          </span>
        )}
      </div>

      {/* Not connected state */}
      {!connected && (
        <div className="space-y-4">
          <div className="bg-blue-50 border border-blue-100 rounded-xl px-4 py-3 flex gap-3">
            <Info size={14} className="text-blue-400 flex-shrink-0 mt-0.5" />
            <div className="text-xs text-blue-700 leading-relaxed space-y-1">
              <p className="font-semibold">¿Cómo funciona?</p>
              <ul className="space-y-0.5 text-blue-600">
                <li>· Las audiencias del sistema se sincronizan automáticamente a tu Google Calendar</li>
                <li>· Los eventos de Google Calendar externos se muestran en el módulo Calendario</li>
                <li>· Se agrega recordatorio de 24 horas a cada audiencia</li>
              </ul>
            </div>
          </div>
          <button
            onClick={handleConnect}
            className="w-full flex items-center justify-center gap-2.5 bg-[#2570BA] text-white text-sm font-semibold px-5 py-3 rounded-xl hover:bg-[#2570BA]/90 transition-colors shadow-sm"
          >
            <Link2 size={15} />
            Conectar Google Calendar
          </button>
        </div>
      )}

      {/* Connected state */}
      {connected && (
        <div className="space-y-4">

          {/* Sync toggle */}
          <div className="flex items-center justify-between bg-gray-50/60 border border-gray-100 rounded-xl px-4 py-3">
            <div>
              <p className="text-xs font-semibold text-gray-700">Sincronización activa</p>
              <p className="text-[11px] text-gray-400 mt-0.5">Audiencias y reuniones → calendario "Sistema BL"</p>
            </div>
            <button
              onClick={() => handleToggleSync(!syncEnabled)}
              className={`relative flex-shrink-0 w-9 h-5 rounded-full transition-colors duration-200 ${syncEnabled ? 'bg-[#2570BA]' : 'bg-gray-200'}`}
              aria-pressed={syncEnabled}
            >
              <span className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow-sm transition-transform duration-200 ${syncEnabled ? 'translate-x-4' : 'translate-x-0'}`} />
            </button>
          </div>

          {/* Last sync + manual sync */}
          <div className="flex items-center gap-2.5">
            <button
              onClick={handleSyncAll}
              disabled={syncStatus === 'syncing' || !syncEnabled}
              className="flex items-center justify-center gap-2 bg-[#2570BA] text-white text-xs font-semibold px-4 py-2.5 rounded-xl hover:bg-[#2570BA]/90 transition-colors disabled:opacity-40 shadow-sm flex-1"
            >
              {syncStatus === 'syncing'
                ? <Loader size={13} className="animate-spin" />
                : <RefreshCw size={13} />
              }
              Sincronizar ahora
            </button>
            <div className="text-[11px] text-gray-400 text-right flex-shrink-0">
              <p className="font-medium text-gray-500">Última sync</p>
              <p>{fmtLastSync(lastSyncAt)}</p>
            </div>
          </div>

          {/* Sync status */}
          {syncStatus && (
            <div className={`flex items-center gap-2 text-xs font-medium px-3.5 py-2.5 rounded-xl ${
              syncStatus === 'done'    ? 'bg-emerald-50 text-emerald-700 border border-emerald-100' :
              syncStatus === 'error'   ? 'bg-red-50 text-red-600 border border-red-100' :
              'bg-blue-50 text-blue-600 border border-blue-100'
            }`}>
              {syncStatus === 'syncing' && <Loader size={12} className="animate-spin flex-shrink-0" />}
              {syncStatus === 'done'    && <CheckCircle size={12} className="flex-shrink-0" />}
              {syncStatus === 'error'   && <XCircle size={12} className="flex-shrink-0" />}
              {syncMsg}
            </div>
          )}

          {/* Real-time webhook section */}
          <div className="bg-gray-50/60 border border-gray-100 rounded-xl px-4 py-3 space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-gray-700">Notificaciones en tiempo real</p>
                <p className="text-[11px] text-gray-400 mt-0.5">
                  {webhook?.registered
                    ? `Activo · Google notifica cambios al instante`
                    : 'Inactivo · los cambios en Google Calendar no se reflejan hasta la próxima sync manual'}
                </p>
                {webhook?.expiresAt && webhook.registered && (
                  <p className="text-[11px] text-gray-400 mt-0.5">
                    Vence: {new Date(webhook.expiresAt).toLocaleDateString('es-CL')}
                  </p>
                )}
              </div>
              {webhook?.registered
                ? <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-100 flex-shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    Activo
                  </span>
                : <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-gray-100 text-gray-400 flex-shrink-0">
                    Inactivo
                  </span>
              }
            </div>
            <button
              disabled={webhookBusy}
              onClick={async () => {
                setWebhookBusy(true)
                try {
                  if (webhook?.registered) {
                    await unregisterWebhook(supabase)
                    setWebhook({ registered: false })
                  } else {
                    const result = await registerWebhook(supabase)
                    setWebhook({ registered: true, expiresAt: result.expiresAt })
                  }
                } catch (e) {
                  setSyncStatus('error')
                  setSyncMsg(e.message)
                  setTimeout(() => { setSyncStatus(null); setSyncMsg('') }, 6000)
                } finally {
                  setWebhookBusy(false)
                }
              }}
              className={`flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-lg transition-colors disabled:opacity-40 ${
                webhook?.registered
                  ? 'bg-white border border-gray-200 text-gray-500 hover:border-red-200 hover:text-red-500'
                  : 'bg-[#2570BA] text-white hover:bg-[#2570BA]/90'
              }`}
            >
              {webhookBusy
                ? <Loader size={12} className="animate-spin" />
                : webhook?.registered ? <Unlink size={12} /> : <Bell size={12} />
              }
              {webhook?.registered ? 'Desactivar' : 'Activar notificaciones'}
            </button>
          </div>

          {/* Disconnect */}
          <div className="pt-2 border-t border-gray-50">
            <button
              onClick={handleDisconnect}
              className="flex items-center gap-2 text-xs text-gray-400 hover:text-red-500 font-medium transition-colors"
            >
              <Unlink size={12} />
              Desconectar Google Calendar
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Google Drive card ─────────────────────────────────────────────────────────
const DRIVE_REGISTER_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/drive-watch-register`

async function getDriveWebhookStatus() {
  const res = await fetch(DRIVE_REGISTER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'status' }),
  })
  return res.json()
}
async function activateDriveWebhook() {
  const res = await fetch(DRIVE_REGISTER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
  return res.json()
}
async function deactivateDriveWebhook() {
  const res = await fetch(DRIVE_REGISTER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'stop' }),
  })
  return res.json()
}

function GoogleDriveCard() {
  const location = useLocation()
  const [connected,       setConnected]       = useState(false)
  const [loading,         setLoading]         = useState(true)
  const [status,          setStatus]          = useState(null) // 'error'
  const [statusMsg,       setStatusMsg]       = useState('')
  const [driveWebhook,    setDriveWebhook]    = useState(null) // { registered, expiresAt }
  const [driveWebhookBusy, setDriveWebhookBusy] = useState(false)

  useEffect(() => {
    checkDriveConnection(supabase).then(async ok => {
      setConnected(ok)
      if (ok) {
        const wh = await getDriveWebhookStatus()
        setDriveWebhook(wh)
      }
      setLoading(false)
    })
  }, [])

  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const drive  = params.get('drive')
    if (drive === 'connected') {
      checkDriveConnection(supabase).then(ok => setConnected(ok))
      window.history.replaceState({}, '', '/configuracion')
    } else if (drive === 'error') {
      const msg = params.get('msg') || 'Error al conectar Google Drive'
      setStatus('error')
      setStatusMsg(decodeURIComponent(msg))
      window.history.replaceState({}, '', '/configuracion')
    }
  }, [location.search])

  async function handleDisconnect() {
    await disconnectDrive(supabase)
    setConnected(false)
    setStatus(null)
    setStatusMsg('')
    setDriveWebhook(null)
  }

  async function handleDriveWebhook() {
    setDriveWebhookBusy(true)
    try {
      if (driveWebhook?.registered && !driveWebhook?.expired) {
        await deactivateDriveWebhook()
        setDriveWebhook({ registered: false, expiresAt: null })
      } else {
        const res = await activateDriveWebhook()
        if (res.ok) setDriveWebhook({ registered: true, expiresAt: res.expiresAt })
        else throw new Error(res.error || 'Error al activar')
      }
    } catch (e) {
      setStatus('error')
      setStatusMsg(e.message)
    } finally {
      setDriveWebhookBusy(false)
    }
  }

  return (
    <div className="p-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-4 mb-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-white border border-gray-100 shadow-sm flex items-center justify-center flex-shrink-0">
            <HardDrive size={18} className="text-[#2570BA]" />
          </div>
          <div>
            <p className="text-sm font-bold text-[#1a2e4a]">Google Drive</p>
            <p className="text-xs text-gray-400">Subida de documentos a la unidad compartida del estudio</p>
          </div>
        </div>
        {loading ? (
          <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-1 rounded-full bg-gray-50 text-gray-300 border border-gray-100 flex-shrink-0">
            <Loader size={10} className="animate-spin" />
            Verificando…
          </span>
        ) : connected ? (
          <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-100 flex-shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            Conectado
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-1 rounded-full bg-gray-50 text-gray-400 border border-gray-100 flex-shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-gray-300" />
            Sin conectar
          </span>
        )}
      </div>

      {/* Error */}
      {status === 'error' && (
        <div className="flex items-center gap-2 text-xs font-medium px-3.5 py-2.5 rounded-xl bg-red-50 text-red-600 border border-red-100 mb-4">
          <XCircle size={12} className="flex-shrink-0" />
          {statusMsg}
        </div>
      )}

      {!connected && (
        <div className="space-y-4">
          <div className="bg-blue-50 border border-blue-100 rounded-xl px-4 py-3 flex gap-3">
            <Info size={14} className="text-blue-400 flex-shrink-0 mt-0.5" />
            <div className="text-xs text-blue-700 leading-relaxed space-y-1">
              <p className="font-semibold">¿Para qué sirve?</p>
              <ul className="space-y-0.5 text-blue-600">
                <li>· Sube documentos desde la ficha de cada causa directamente a Drive</li>
                <li>· Los archivos quedan en la unidad compartida del estudio, organizados por cliente y causa</li>
                <li>· Solo accede a archivos que la app crea — no a todo tu Drive</li>
              </ul>
            </div>
          </div>
          <button
            onClick={() => { window.location.href = getDriveAuthUrl() }}
            className="w-full flex items-center justify-center gap-2.5 bg-[#2570BA] text-white text-sm font-semibold px-5 py-3 rounded-xl hover:bg-[#2570BA]/90 transition-colors shadow-sm"
          >
            <HardDrive size={15} />
            Conectar Google Drive
          </button>
        </div>
      )}

      {connected && (
        <div className="space-y-4">
          <div className="bg-emerald-50 border border-emerald-100 rounded-xl px-4 py-3 flex gap-3">
            <CheckCircle size={14} className="text-emerald-500 flex-shrink-0 mt-0.5" />
            <p className="text-xs text-emerald-700">Drive conectado. Puedes subir documentos desde la pestaña Documentos en cada causa.</p>
          </div>

          {/* Drive webhook */}
          <div className="pt-3 border-t border-gray-100">
            <div className="flex items-start justify-between gap-3 mb-2">
              <div>
                <p className="text-xs font-semibold text-[#1a2e4a]">Sincronización automática</p>
                <p className="text-[11px] text-gray-400 mt-0.5">
                  {driveWebhook?.registered && !driveWebhook?.expired
                    ? 'Activo · los archivos nuevos en Drive aparecen solos en Documentos'
                    : 'Inactivo · sincronización manual desde cada causa'}
                </p>
              </div>
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full flex-shrink-0 mt-0.5 ${
                driveWebhook?.registered && !driveWebhook?.expired
                  ? 'bg-emerald-50 text-emerald-600 border border-emerald-100'
                  : 'bg-gray-50 text-gray-400 border border-gray-100'
              }`}>
                {driveWebhook?.registered && !driveWebhook?.expired ? 'Activo' : 'Inactivo'}
              </span>
            </div>
            <button
              onClick={handleDriveWebhook}
              disabled={driveWebhookBusy}
              className="flex items-center gap-2 text-xs font-semibold px-3.5 py-2 rounded-xl bg-[#1A2E4A] text-white hover:bg-[#1A2E4A]/90 disabled:opacity-50 transition-colors"
            >
              {driveWebhookBusy
                ? <Loader size={12} className="animate-spin" />
                : <Bell size={12} />}
              {driveWebhook?.registered && !driveWebhook?.expired
                ? 'Desactivar sincronización'
                : 'Activar sincronización automática'}
            </button>
          </div>

          <div className="pt-2 border-t border-gray-50">
            <button
              onClick={handleDisconnect}
              className="flex items-center gap-2 text-xs text-gray-400 hover:text-red-500 font-medium transition-colors"
            >
              <Unlink size={12} />
              Desconectar Google Drive
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Google Gmail card ─────────────────────────────────────────────────────────
function GoogleGmailCard() {
  const location = useLocation()
  const [info,    setInfo]    = useState({ connected: false, email: null, lastSyncAt: null })
  const [loading, setLoading] = useState(true)
  const [status,  setStatus]  = useState(null)  // 'error'
  const [statusMsg, setStatusMsg] = useState('')

  useEffect(() => {
    getGmailConnectionInfo(supabase).then(i => { setInfo(i); setLoading(false) })
  }, [])

  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const gmail  = params.get('gmail')
    if (gmail === 'connected') {
      getGmailConnectionInfo(supabase).then(i => setInfo(i))
      window.history.replaceState({}, '', '/configuracion')
    } else if (gmail === 'error') {
      const msg = params.get('msg') || 'Error al conectar Gmail'
      setStatus('error')
      setStatusMsg(decodeURIComponent(msg))
      window.history.replaceState({}, '', '/configuracion')
    }
  }, [location.search])

  async function handleDisconnect() {
    await disconnectGmail(supabase)
    setInfo({ connected: false, email: null, lastSyncAt: null })
    setStatus(null)
    setStatusMsg('')
  }

  function fmtDate(iso) {
    if (!iso) return 'Nunca'
    const d = new Date(iso)
    const now = new Date()
    const diff = Math.floor((now - d) / 60000)
    if (diff < 2)  return 'Hace un momento'
    if (diff < 60) return `Hace ${diff} min`
    const h = Math.floor(diff / 60)
    if (h < 24) return `Hace ${h}h`
    return d.toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' })
  }

  return (
    <div className="p-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-4 mb-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-white border border-gray-100 shadow-sm flex items-center justify-center flex-shrink-0">
            <Mail size={18} className="text-[#EA4335]" />
          </div>
          <div>
            <p className="text-sm font-bold text-[#1a2e4a]">Gmail</p>
            <p className="text-xs text-gray-400">Lectura de correos entrantes — solo lectura</p>
          </div>
        </div>
        {loading ? (
          <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-1 rounded-full bg-gray-50 text-gray-300 border border-gray-100 flex-shrink-0">
            <Loader size={10} className="animate-spin" />
            Verificando…
          </span>
        ) : info.connected ? (
          <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-100 flex-shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            Conectado
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-1 rounded-full bg-gray-50 text-gray-400 border border-gray-100 flex-shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-gray-300" />
            Sin conectar
          </span>
        )}
      </div>

      {/* Error */}
      {status === 'error' && (
        <div className="flex items-center gap-2 text-xs font-medium px-3.5 py-2.5 rounded-xl bg-red-50 text-red-600 border border-red-100 mb-4">
          <XCircle size={12} className="flex-shrink-0" />
          {statusMsg}
        </div>
      )}

      {/* Not connected */}
      {!info.connected && (
        <div className="space-y-4">
          <div className="bg-blue-50 border border-blue-100 rounded-xl px-4 py-3 flex gap-3">
            <Info size={14} className="text-blue-400 flex-shrink-0 mt-0.5" />
            <div className="text-xs text-blue-700 leading-relaxed space-y-1">
              <p className="font-semibold">¿Para qué sirve?</p>
              <ul className="space-y-0.5 text-blue-600">
                <li>· Lee correos entrantes relacionados con causas — notificaciones del tribunal, fiscalía, contrapartes</li>
                <li>· Solo lectura: el sistema nunca envía ni modifica correos</li>
                <li>· Accede únicamente a la bandeja de entrada de la cuenta autorizada</li>
              </ul>
            </div>
          </div>
          <button
            onClick={() => { window.location.href = getGmailAuthUrl() }}
            className="w-full flex items-center justify-center gap-2.5 bg-[#2570BA] text-white text-sm font-semibold px-5 py-3 rounded-xl hover:bg-[#2570BA]/90 transition-colors shadow-sm"
          >
            <Mail size={15} />
            Conectar Gmail
          </button>
        </div>
      )}

      {/* Connected */}
      {info.connected && (
        <div className="space-y-4">
          <div className="bg-gray-50/60 border border-gray-100 rounded-xl divide-y divide-gray-100">
            {info.email && (
              <div className="flex items-center justify-between px-4 py-3">
                <p className="text-[11px] text-gray-500 font-medium">Cuenta autorizada</p>
                <p className="text-[11px] text-gray-800 font-semibold">{info.email}</p>
              </div>
            )}
            <div className="flex items-center justify-between px-4 py-3">
              <p className="text-[11px] text-gray-500 font-medium">Última sincronización</p>
              <p className="text-[11px] text-gray-800 font-semibold">{fmtDate(info.lastSyncAt)}</p>
            </div>
          </div>

          <div className="pt-2 border-t border-gray-50">
            <button
              onClick={handleDisconnect}
              className="flex items-center gap-2 text-xs text-gray-400 hover:text-red-500 font-medium transition-colors"
            >
              <Unlink size={12} />
              Desconectar Gmail
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Info row ──────────────────────────────────────────────────────────────────
function InfoRow({ label, value }) {
  return (
    <div className="flex items-center justify-between py-3 px-5 border-b border-gray-50 last:border-0">
      <span className="text-xs text-gray-500 font-medium">{label}</span>
      <span className="text-xs text-gray-700 font-semibold">{value}</span>
    </div>
  )
}

// ── Toggle row ────────────────────────────────────────────────────────────────
function ToggleRow({ label, description, checked, onChange }) {
  return (
    <div className="flex items-center justify-between py-3 px-5 border-b border-gray-50 last:border-0">
      <div className="flex-1 min-w-0 pr-4">
        <p className="text-xs font-semibold text-gray-700">{label}</p>
        {description && <p className="text-[11px] text-gray-400 mt-0.5">{description}</p>}
      </div>
      <button
        onClick={() => onChange(!checked)}
        className={`relative flex-shrink-0 w-9 h-5 rounded-full transition-colors duration-200 ${checked ? 'bg-[#2570BA]' : 'bg-gray-200'}`}
        aria-pressed={checked}
      >
        <span className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow-sm transition-transform duration-200 ${checked ? 'translate-x-4' : 'translate-x-0'}`} />
      </button>
    </div>
  )
}

// ── Notificaciones card ───────────────────────────────────────────────────────
function NotificacionesCard() {
  const { notifications, permission, requestPermission, settings, saveSettings } = useNotifications()
  const [requesting,  setRequesting]  = useState(false)
  const [testStatus,  setTestStatus]  = useState(null) // null | 'sent' | 'error' | string

  async function handleRequestPermission() {
    setRequesting(true)
    await requestPermission()
    setRequesting(false)
  }

  async function handleTestNotif() {
    setTestStatus(null)
    console.log('[NotifTest] Notification in window:', 'Notification' in window)
    console.log('[NotifTest] permission:', typeof Notification !== 'undefined' ? Notification.permission : 'N/A')
    if (!('Notification' in window)) { setTestStatus('Sin API'); return }
    if (Notification.permission !== 'granted') { setTestStatus('Permiso: ' + Notification.permission); return }
    try {
      const n = new Notification('Sistema BL — Prueba', {
        body: 'Las notificaciones están funcionando correctamente.',
        icon: '/logo.jpg',
      })
      n.onclick = () => window.focus()
      console.log('[NotifTest] Notification created OK')
      setTestStatus('sent')
    } catch (e) {
      console.error('[NotifTest] Error:', e)
      setTestStatus('Error: ' + e.message)
    }
    setTimeout(() => setTestStatus(null), 5000)
  }

  const TIPOS = [
    { key: 'plazo',     Icon: AlertCircle,    label: 'Plazos',     desc: '3 días antes y el día de vencimiento' },
    { key: 'audiencia', Icon: Gavel,          label: 'Audiencias', desc: '7 días, 1 día antes y el mismo día'   },
    { key: 'tarea',     Icon: CheckSquare,    label: 'Tareas',     desc: '2 días antes y mientras estén vencidas sin completar' },
    { key: 'revision',  Icon: ClipboardCheck, label: 'Revisión de causas', desc: 'Período activo superado los 14 días' },
    { key: 'pendiente', Icon: Clock,          label: 'Pendientes', desc: 'Sin resolver por más de 4 días'        },
  ]

  const total = notifications.length

  return (
    <div className="p-5 space-y-5">
      {/* Estado general */}
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-[#1a2e4a]/08 flex items-center justify-center flex-shrink-0">
          <Bell size={18} className="text-[#1a2e4a]" />
        </div>
        <div className="flex-1">
          <p className="text-sm font-bold text-[#1a2e4a]">Avisos activos</p>
          <p className="text-xs text-gray-400">
            {total === 0
              ? 'Sin avisos pendientes en este momento'
              : `${total} aviso${total !== 1 ? 's' : ''} activo${total !== 1 ? 's' : ''}`}
          </p>
        </div>
        {total > 0 && (
          <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-red-50 text-red-500 border border-red-100 flex-shrink-0">
            {total}
          </span>
        )}
      </div>

      {/* Notificaciones del navegador */}
      <div>
        <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2">Navegador</p>
        <div className="bg-white rounded-xl border border-gray-100 overflow-hidden shadow-sm">
          <ToggleRow
            label="Notificaciones del navegador"
            description="Resumen al abrir el sistema y avisos urgentes durante la sesión"
            checked={settings.browserEnabled}
            onChange={v => saveSettings({ browserEnabled: v })}
          />

          {/* Permission status */}
          <div className="px-5 py-3 bg-gray-50/50 flex items-center gap-3">
            {permission === 'granted' ? (
              <>
                <CheckCircle size={13} className="text-emerald-500 flex-shrink-0" />
                <span className="text-[11px] text-gray-500 flex-1">Permiso concedido por el navegador</span>
                <button
                  onClick={handleTestNotif}
                  className="text-[11px] font-semibold text-[#2570BA] hover:underline flex-shrink-0"
                >
                  Enviar prueba
                </button>
                {testStatus === 'sent' && (
                  <span className="text-[10px] text-emerald-600 flex-shrink-0">✓ Enviada — minimiza Chrome</span>
                )}
                {testStatus && testStatus !== 'sent' && (
                  <span className="text-[10px] text-red-500 flex-shrink-0">{testStatus}</span>
                )}
              </>
            ) : permission === 'denied' ? (
              <>
                <XCircle size={13} className="text-red-400 flex-shrink-0" />
                <span className="text-[11px] text-gray-500 flex-1">Permiso bloqueado — cambia el permiso en la configuración del navegador</span>
              </>
            ) : (
              <>
                <span className="w-2 h-2 rounded-full bg-gray-300 flex-shrink-0" />
                <span className="text-[11px] text-gray-500 flex-1">Permiso no concedido aún</span>
                <button
                  onClick={handleRequestPermission}
                  disabled={requesting}
                  className="text-[11px] font-semibold text-[#2570BA] hover:underline flex-shrink-0 disabled:opacity-50"
                >
                  {requesting ? 'Solicitando…' : 'Solicitar permiso'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Por tipo */}
      <div>
        <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2">Por tipo de aviso</p>
        <div className="bg-white rounded-xl border border-gray-100 overflow-hidden shadow-sm">
          {TIPOS.map(({ key, Icon, label, desc }) => (
            <ToggleRow
              key={key}
              label={label}
              description={desc}
              checked={settings.tipos[key] ?? true}
              onChange={v => saveSettings({ tipos: { [key]: v } })}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function Configuracion() {
  return (
    <div className="h-full overflow-y-auto bg-[#fafafa]">
      <div className="max-w-2xl mx-auto px-6 py-8">

        {/* Page header */}
        <div className="flex items-center gap-3 mb-8">
          <div className="w-9 h-9 rounded-xl bg-[#1a2e4a]/10 flex items-center justify-center flex-shrink-0">
            <Settings size={17} className="text-[#1a2e4a]" />
          </div>
          <div>
            <h1 className="text-base font-bold text-[#1a2e4a]">Configuración</h1>
            <p className="text-xs text-gray-400">Ajustes del sistema y conexiones externas</p>
          </div>
        </div>

        {/* Sistema */}
        <Section title="Sistema" description="Información general del sistema">
          <InfoRow label="Sistema"  value="Bianchi Leiva – Sistema BL" />
          <InfoRow label="Versión"  value="2.0.0" />
          <InfoRow label="Base de datos" value="Supabase PostgreSQL" />
        </Section>

        {/* Integraciones */}
        <Section
          title="Integraciones"
          description="Conecta Google para sincronizar audiencias, subir documentos y leer correos"
        >
          <GoogleCalendarCard />
          <div className="border-t border-gray-100" />
          <GoogleDriveCard />
          <div className="border-t border-gray-100" />
          <GoogleGmailCard />
        </Section>

        {/* Notificaciones */}
        <Section title="Notificaciones" description="Configura avisos y notificaciones del navegador">
          <NotificacionesCard />
        </Section>

      </div>
    </div>
  )
}
