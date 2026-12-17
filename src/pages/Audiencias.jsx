import { useState, useMemo, useRef, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Search, Video, MapPin, Calendar, ChevronDown,
  Copy, ExternalLink, CheckCircle, FileText, Users, Check,
  Download, Plus, AlignLeft, X, Loader2, AlertCircle, Trash2, AlertTriangle,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { pushAudiencia, deleteAudienciaGEvent, getValidToken, isGCalEnabled } from '../lib/googleCalendar'
import ConfirmDeleteModal from '../components/ConfirmDeleteModal'

// ── Constantes ────────────────────────────────────────────────────────────────
const TODAY    = new Date().toISOString().split('T')[0]
const TOMORROW = (() => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toISOString().split('T')[0] })()
const SEMANA_FIN = (() => { const d = new Date(); d.setDate(d.getDate() + 7); return d.toISOString().split('T')[0] })()

const ESTADO_AUD = {
  'Programada':             { badge: 'bg-blue-50 text-blue-600',        dot: 'bg-blue-400'     },
  'Pendiente de resultado': { badge: 'bg-amber-50 text-amber-700',      dot: 'bg-amber-400'    },
  'Realizada':              { badge: 'bg-emerald-50 text-emerald-600',  dot: 'bg-emerald-400'  },
  'Suspendida':             { badge: 'bg-red-50 text-red-600',          dot: 'bg-red-400'      },
  'Reprogramada':           { badge: 'bg-gray-100 text-gray-500',       dot: 'bg-gray-400'     },
}
const ESTADOS_AUD = Object.keys(ESTADO_AUD)

// Hora vacía o 00:00 = sin hora (nunca mostrar 00:00)
function normHora(h) {
  const v = (h || '').slice(0, 5)
  return !v || v === '00:00' ? '' : v
}
const fmtHora = h => normHora(h) || 'Sin hora'
const fmtFechaCL = f => (f ? f.split('-').reverse().join('-') : '')

const ABOGADAS = [
  { key: 'MT', nombre: 'Macarena', bg: 'bg-blue-100',    text: 'text-blue-700',    dot: 'bg-blue-500'    },
  { key: 'AB', nombre: 'Angélica', bg: 'bg-emerald-100', text: 'text-emerald-700', dot: 'bg-emerald-500' },
  { key: 'CL', nombre: 'Catalina', bg: 'bg-violet-100',  text: 'text-violet-700',  dot: 'bg-violet-500'  },
]

const MESES_CORTO = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic']
const DIAS_SEMANA = ['dom','lun','mar','mié','jue','vie','sáb']

// Campos que existen en la BD (se persisten al actualizar)
const DB_FIELDS = new Set(['estado','notas','tipo','fecha','hora','tribunal','sala','resultado','cliente_nombre','causa_rit','cliente_id','causa_id','google_event_id'])

// ── Mappers ───────────────────────────────────────────────────────────────────
function mapRow(row) {
  return {
    id:             row.id,
    created_at:     row.created_at,
    tipo:           row.tipo           || '',
    fecha:          row.fecha          || '',
    hora:           normHora(row.hora),
    tribunal:       row.tribunal       || '',
    sala:           row.sala           || '',
    estado:         row.estado         || 'Programada',
    resultado:      row.resultado      || '',
    notas:          row.notas          || '',
    cliente_nombre: row.cliente_nombre || '',
    causa_rit:      row.causa_rit      || '',
    causa_id:       row.causa_id       || null,
    cliente_id:     row.cliente_id     || null,
    google_event_id: row.google_event_id || null,
    reprogramada_a: row.reprogramada_a || null,
    // Campos UI-only (no están en la BD)
    asiste:   [],
    minuta:   '',
    modalidad:'Presencial',
  }
}

function mapToDb(form) {
  return {
    tipo:           form.tipo           || null,
    fecha:          form.fecha          || null,
    hora:           normHora(form.hora) || null,
    tribunal:       form.tribunal       || null,
    sala:           form.sala           || null,
    estado:         form.estado         || 'Programada',
    resultado:      form.resultado      || null,
    notas:          form.notas          || null,
    cliente_nombre: form.cliente_nombre || null,
    causa_rit:      form.causa_rit      || null,
    cliente_id:     form.cliente_id     || null,
    causa_id:       form.causa_id       || null,
  }
}

// ── ErrorBanner ───────────────────────────────────────────────────────────────
function ErrorBanner({ mensaje, onRetry }) {
  return (
    <div className="flex items-center gap-3 bg-red-50 border border-red-100 rounded-2xl px-5 py-4 text-sm text-red-600">
      <AlertCircle size={16} className="flex-shrink-0" />
      <span className="flex-1">{mensaje}</span>
      {onRetry && (
        <button
          onClick={onRetry}
          className="text-xs font-medium underline underline-offset-2 hover:text-red-800 transition-colors"
        >
          Reintentar
        </button>
      )}
    </div>
  )
}

// ── getDayInfo ────────────────────────────────────────────────────────────────
function getDayInfo(fechaStr) {
  if (!fechaStr) return { dia: '', mes: '', dow: '', indicator: null }
  const [y, m, d] = fechaStr.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  const dow  = DIAS_SEMANA[date.getDay()]
  const mes  = MESES_CORTO[m - 1]
  let indicator = null
  if      (fechaStr === TODAY)    indicator = 'hoy'
  else if (fechaStr === TOMORROW) indicator = 'manana'
  else if (fechaStr  <  TODAY)    indicator = 'pasada'
  return { dia: d, mes, dow, indicator }
}

// ── CopyButton ────────────────────────────────────────────────────────────────
function CopyButton({ text, label = false }) {
  const [copied, setCopied] = useState(false)
  const handle = (e) => {
    e.stopPropagation()
    navigator.clipboard.writeText(text).catch(() => {})
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <button
      onClick={handle}
      title="Copiar"
      className={`inline-flex items-center gap-1 rounded-md px-1.5 py-1 transition-colors ${
        copied
          ? 'text-emerald-500 bg-emerald-50'
          : 'text-gray-300 hover:text-gray-500 hover:bg-gray-100'
      }`}
    >
      {copied ? <Check size={11} /> : <Copy size={11} />}
      {label && <span className="text-[10px]">{copied ? 'Copiado' : 'Copiar'}</span>}
    </button>
  )
}

// ── AbogadasSelect ────────────────────────────────────────────────────────────
function AbogadasSelect({ value, onChange }) {
  const [open, setOpen]     = useState(false)
  const [coords, setCoords] = useState({ top: 0, left: 0 })
  const btnRef  = useRef(null)
  const menuRef = useRef(null)

  useEffect(() => {
    const close = (e) => {
      if (
        btnRef.current  && !btnRef.current.contains(e.target) &&
        menuRef.current && !menuRef.current.contains(e.target)
      ) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  const handleOpen = (e) => {
    e.stopPropagation()
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect()
      setCoords({ top: r.bottom + 4, left: r.left })
    }
    setOpen(p => !p)
  }

  const toggle = (key) => {
    onChange(value.includes(key) ? value.filter(k => k !== key) : [...value, key])
  }

  const hasSelected = value.length > 0

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button
        ref={btnRef}
        onClick={handleOpen}
        className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1.5 rounded-full border transition-all ${
          hasSelected
            ? 'border-[#1a2e4a]/20 bg-[#1a2e4a]/5 text-[#1a2e4a]'
            : 'border-gray-200 text-gray-400 hover:border-gray-300 hover:text-gray-600'
        }`}
      >
        <Users size={11} />
        Asiste
        {hasSelected && (
          <span className="bg-[#2570BA] text-white text-[9px] font-bold rounded-full w-4 h-4 flex items-center justify-center">
            {value.length}
          </span>
        )}
        <ChevronDown size={9} className="opacity-40" />
      </button>

      {value.map(k => {
        const a = ABOGADAS.find(ab => ab.key === k)
        return a ? (
          <span key={k} className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${a.bg} ${a.text}`}>
            {a.key}
          </span>
        ) : null
      })}

      {open && (
        <div
          ref={menuRef}
          className="fixed bg-white border border-gray-100 rounded-xl shadow-xl z-[9999] py-1"
          style={{ top: coords.top, left: coords.left, minWidth: 190 }}
        >
          <div className="px-3 pt-2 pb-1.5 border-b border-gray-50">
            <p className="text-[10px] font-semibold text-gray-300 uppercase tracking-widest">Asistencia</p>
          </div>
          {ABOGADAS.map(a => {
            const sel = value.includes(a.key)
            return (
              <button
                key={a.key}
                onClick={(e) => { e.stopPropagation(); toggle(a.key) }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-left transition-colors ${
                  sel ? 'bg-gray-50' : 'hover:bg-gray-50/80'
                }`}
              >
                <span className={`w-2 h-2 rounded-full flex-shrink-0 ${a.dot}`} />
                <span className={`text-xs flex-1 ${sel ? 'font-medium text-gray-900' : 'text-gray-600'}`}>
                  {a.nombre} <span className="text-gray-300 font-normal">({a.key})</span>
                </span>
                {sel && <Check size={12} className="text-emerald-500 flex-shrink-0" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ── ResultadoEditor ───────────────────────────────────────────────────────────
function ResultadoEditor({ value, onChange }) {
  const [open, setOpen]     = useState(false)
  const [draft, setDraft]   = useState(value)
  const [coords, setCoords] = useState({ top: 0, left: 0 })
  const btnRef  = useRef(null)
  const menuRef = useRef(null)
  const hasContent = value && value.trim().length > 0

  useEffect(() => {
    const close = (e) => {
      if (
        open &&
        btnRef.current  && !btnRef.current.contains(e.target) &&
        menuRef.current && !menuRef.current.contains(e.target)
      ) {
        setOpen(false)
        setDraft(value)
      }
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open, value])

  const handleOpen = (e) => {
    e.stopPropagation()
    if (!open && btnRef.current) {
      const r   = btnRef.current.getBoundingClientRect()
      const left = Math.max(8, Math.min(r.left, window.innerWidth - 344))
      setCoords({ top: r.bottom + 6, left })
    }
    setDraft(value)
    setOpen(p => !p)
  }

  return (
    <div className="flex flex-col gap-1.5">
      <button
        ref={btnRef}
        onClick={handleOpen}
        className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1.5 rounded-full border transition-all ${
          hasContent
            ? 'border-transparent bg-emerald-50 text-emerald-600'
            : 'border-gray-200 text-gray-400 hover:border-gray-300 hover:text-gray-600'
        }`}
      >
        {hasContent ? <CheckCircle size={11} /> : <AlignLeft size={11} />}
        Resultado
      </button>
      {hasContent && (
        <p className="text-[11px] text-gray-400 leading-relaxed line-clamp-2">{value}</p>
      )}

      {open && (
        <div
          ref={menuRef}
          className="fixed bg-white border border-gray-100 rounded-xl shadow-xl z-[9999] p-4"
          style={{ top: coords.top, left: coords.left, width: 336 }}
          onClick={e => e.stopPropagation()}
        >
          <p className="text-xs font-semibold text-gray-700 mb-2.5">Resultado de la audiencia</p>
          <textarea
            value={draft}
            onChange={e => setDraft(e.target.value)}
            rows={5}
            className="w-full text-xs text-gray-700 border border-gray-100 rounded-xl p-3 resize-none focus:outline-none focus:border-blue-200 bg-gray-50/60 leading-relaxed"
            placeholder="¿Cómo resultó la audiencia? Anota la resolución, acuerdos, próximos pasos..."
            autoFocus
          />
          <div className="flex justify-end gap-2 mt-3">
            <button
              onClick={() => { setOpen(false); setDraft(value) }}
              className="text-xs text-gray-400 hover:text-gray-600 px-3 py-1.5 rounded-lg hover:bg-gray-50 transition-colors"
            >
              Cancelar
            </button>
            <button
              onClick={() => { onChange(draft); setOpen(false) }}
              className="text-xs bg-[#2570BA] text-white px-4 py-1.5 rounded-lg hover:bg-[#2570BA]/90 transition-colors font-medium"
            >
              Guardar
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ── MinutaEditor ──────────────────────────────────────────────────────────────
function MinutaEditor({ value, onChange, audiencia }) {
  const [open, setOpen]   = useState(false)
  const [draft, setDraft] = useState(value)
  const hasContent = value && value.trim().length > 0

  const handleDownload = (e) => {
    e.stopPropagation()
    const blob = new Blob([value], { type: 'text/plain;charset=utf-8' })
    const url  = URL.createObjectURL(blob)
    const a    = document.createElement('a')
    a.href     = url
    a.download = `Minuta_${audiencia.causa_rit}_${audiencia.fecha}.txt`
    a.click()
    URL.revokeObjectURL(url)
  }

  const toggleOpen = (e) => {
    e.stopPropagation()
    setDraft(value)
    setOpen(p => !p)
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <button
          onClick={toggleOpen}
          className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1.5 rounded-full border transition-all ${
            hasContent
              ? 'border-transparent bg-indigo-50 text-indigo-600'
              : 'border-gray-200 text-gray-400 hover:border-gray-300 hover:text-gray-600'
          }`}
        >
          <FileText size={11} />
          {open ? 'Ocultar minuta' : hasContent ? 'Ver / editar minuta' : 'Redactar minuta'}
        </button>
        {hasContent && !open && (
          <button
            onClick={handleDownload}
            title="Descargar minuta"
            className="inline-flex items-center gap-1 text-[10px] text-gray-300 hover:text-gray-500 px-2 py-1 rounded-lg hover:bg-gray-50 transition-colors"
          >
            <Download size={11} />
            .txt
          </button>
        )}
      </div>

      {open && (
        <div
          className="mt-1 border border-gray-100 rounded-xl overflow-hidden"
          onClick={e => e.stopPropagation()}
        >
          <div className="bg-gray-50/80 border-b border-gray-100 px-3.5 py-2 flex items-center justify-between">
            <span className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Minuta de audiencia</span>
            <div className="flex items-center gap-1.5">
              {hasContent && (
                <button
                  onClick={handleDownload}
                  className="inline-flex items-center gap-1 text-[10px] text-gray-400 hover:text-gray-600 px-2 py-1 rounded-md hover:bg-white transition-colors"
                >
                  <Download size={10} />
                  Descargar
                </button>
              )}
              <button
                onClick={(e) => { e.stopPropagation(); onChange(draft); setOpen(false) }}
                className="text-[10px] bg-[#2570BA] text-white px-3 py-1 rounded-md hover:bg-[#2570BA]/90 transition-colors font-medium"
              >
                Guardar
              </button>
              <button
                onClick={(e) => { e.stopPropagation(); setOpen(false); setDraft(value) }}
                className="text-gray-300 hover:text-gray-500 transition-colors p-1"
              >
                <X size={12} />
              </button>
            </div>
          </div>
          <textarea
            value={draft}
            onChange={e => setDraft(e.target.value)}
            rows={9}
            className="w-full text-xs text-gray-700 p-4 resize-none focus:outline-none font-mono leading-relaxed bg-white"
            placeholder={`MINUTA DE AUDIENCIA\n\nFecha: ${audiencia.fecha} | Hora: ${audiencia.hora}\nTribunal: ${audiencia.tribunal}${audiencia.sala ? ', ' + audiencia.sala : ''}\nCliente: ${audiencia.cliente_nombre}\nRIT: ${audiencia.causa_rit}\n\nDESARROLLO:\n\n\nRESOLUCIÓN:\n\n\nOBSERVACIONES:`}
          />
        </div>
      )}
    </div>
  )
}

// ── DateBlock ─────────────────────────────────────────────────────────────────
function DateBlock({ fecha, hora }) {
  const { dia, mes, dow, indicator } = getDayInfo(fecha)

  const styles = {
    hoy:    { wrap: 'bg-amber-50 ring-2 ring-amber-300',  num: 'text-amber-700',  sub: 'text-amber-400', badge: 'bg-amber-400 text-white', label: 'Hoy'    },
    manana: { wrap: 'bg-blue-50/60 ring-2 ring-blue-200', num: 'text-blue-700',   sub: 'text-blue-400',  badge: 'bg-blue-400 text-white',  label: 'Mañana' },
    pasada: { wrap: 'bg-gray-50',                         num: 'text-gray-300',   sub: 'text-gray-300',  badge: '',                        label: ''       },
    futura: { wrap: 'bg-gray-50/60',                      num: 'text-[#1a2e4a]',  sub: 'text-gray-400',  badge: '',                        label: ''       },
  }

  const s = styles[indicator || 'futura']

  return (
    <div className={`w-[68px] flex-shrink-0 flex flex-col items-center justify-center rounded-xl py-3 ${s.wrap}`}>
      {(indicator === 'hoy' || indicator === 'manana') && (
        <span className={`text-[8px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full mb-1 ${s.badge}`}>
          {s.label}
        </span>
      )}
      {(!indicator || indicator === 'pasada') && (
        <span className={`text-[9px] uppercase mb-0.5 ${s.sub}`}>{dow}</span>
      )}
      <span className={`text-[26px] font-bold leading-none ${s.num}`}>{dia}</span>
      <span className={`text-[9px] uppercase mt-0.5 font-medium ${s.sub}`}>{mes}</span>
      <span className={`text-[10px] mt-1.5 ${s.sub} ${normHora(hora) ? '' : 'italic'}`}>{fmtHora(hora)}</span>
    </div>
  )
}

// ── CardAudiencia ─────────────────────────────────────────────────────────────
function CardAudiencia({ audiencia: aud, onUpdate, onDeleteRequest, reprogramadaA }) {
  const [expanded, setExpanded] = useState(false)
  const navigate = useNavigate()

  function irAlCliente(e) {
    e.stopPropagation()
    if (!aud.cliente_id) return
    const ps = JSON.parse(sessionStorage.getItem('ps.clientes') ?? '{}')
    sessionStorage.setItem('ps.clientes', JSON.stringify({ ...ps, selectedId: aud.cliente_id }))
    navigate('/clientes')
  }
  const { indicator } = getDayInfo(aud.fecha)
  const isInactiva    = !['Programada', 'Pendiente de resultado'].includes(aud.estado)
  const eStyles       = ESTADO_AUD[aud.estado] || ESTADO_AUD['Programada']

  return (
    <div className={`group bg-white rounded-2xl overflow-hidden transition-all duration-200 ${
      indicator === 'hoy'
        ? 'border border-amber-200 shadow-sm shadow-amber-50'
        : indicator === 'manana'
          ? 'border border-blue-100 shadow-sm shadow-blue-50/40'
          : isInactiva
            ? 'border border-gray-100 opacity-70'
            : 'border border-gray-100 hover:border-gray-200'
    }`}>

      {/* ── Compact header (always visible) ── */}
      <button
        onClick={() => setExpanded(p => !p)}
        className="w-full flex items-stretch text-left hover:bg-gray-50/40 transition-colors"
      >
        {/* Date */}
        <div className="p-3 flex items-center">
          <DateBlock fecha={aud.fecha} hora={aud.hora} />
        </div>

        {/* Main info */}
        <div className="flex-1 min-w-0 py-3 pr-4 flex flex-col justify-center gap-1">
          <span className="text-[10px] font-semibold text-gray-300 uppercase tracking-wider">
            {aud.tipo}
          </span>
          {aud.cliente_id ? (
            <button
              onClick={irAlCliente}
              className="text-sm font-semibold text-gray-900 leading-tight uppercase text-left hover:text-[#2570BA] transition-colors"
            >
              {aud.cliente_nombre}
            </button>
          ) : (
            <span className="text-sm font-semibold text-gray-900 leading-tight uppercase">
              {aud.cliente_nombre}
            </span>
          )}
          <div className="flex items-center gap-1 text-[11px] text-gray-400">
            <MapPin size={10} className="flex-shrink-0" />
            <span className="truncate">{aud.tribunal}</span>
            {aud.sala && <><span>·</span><span className="flex-shrink-0">{aud.sala}</span></>}
          </div>
          {aud.estado === 'Reprogramada' && reprogramadaA && (
            <span className="text-[11px] text-gray-500">
              Reprogramada al {fmtFechaCL(reprogramadaA.fecha)} · {fmtHora(reprogramadaA.hora)}
            </span>
          )}
        </div>

        {/* Badges + expand */}
        <div className="py-3 pr-4 flex items-center gap-2 flex-shrink-0">
          {/* Google Calendar sync indicator */}
          {aud.google_event_id && (
            <a
              href={`https://calendar.google.com/calendar/r/eventedit/${aud.google_event_id}`}
              target="_blank" rel="noreferrer"
              onClick={e => e.stopPropagation()}
              title="Sincronizado con Google Calendar"
              className="flex-shrink-0 w-5 h-5"
            >
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M19.5 3h-1.5V1.5h-1.5V3h-9V1.5H6V3H4.5A1.5 1.5 0 003 4.5v15A1.5 1.5 0 004.5 21h15a1.5 1.5 0 001.5-1.5v-15A1.5 1.5 0 0019.5 3z" fill="#4285F4"/>
                <rect x="3" y="9" width="18" height="12" rx="1.5" fill="white"/>
                <path d="M12 10.5a3.75 3.75 0 100 7.5 3.75 3.75 0 000-7.5z" fill="#EA4335"/>
                <path d="M4.5 6.75h15v3h-15z" fill="#4285F4"/>
              </svg>
            </a>
          )}

          {/* RIT badge */}
          {aud.causa_rit && (
            <span className="hidden sm:inline-flex items-center gap-1.5 text-[10px] font-semibold bg-violet-50 text-violet-600 px-2.5 py-1 rounded-full">
              <span className="w-1.5 h-1.5 rounded-full bg-violet-400" />
              {aud.causa_rit}
            </span>
          )}

          {/* Estado */}
          <span className={`text-[10px] font-medium px-2.5 py-1 rounded-full ${eStyles.badge}`}>
            {aud.estado}
          </span>

          {/* Asiste mini chips */}
          <div className="flex gap-1">
            {(aud.asiste || []).map(k => {
              const a = ABOGADAS.find(ab => ab.key === k)
              return a ? (
                <span
                  key={k}
                  title={a.nombre}
                  className={`text-[9px] font-bold w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 ${a.bg} ${a.text}`}
                >
                  {k[0]}
                </span>
              ) : null
            })}
          </div>

          {/* Delete + Expand icon */}
          <button
            onClick={e => { e.stopPropagation(); onDeleteRequest && onDeleteRequest(aud) }}
            className="p-1.5 rounded-lg text-gray-300 hover:text-red-400 hover:bg-red-50 transition-all opacity-0 group-hover:opacity-100"
            title="Eliminar audiencia"
          >
            <Trash2 size={13} />
          </button>
          <ChevronDown
            size={15}
            className={`text-gray-300 flex-shrink-0 transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
          />
        </div>
      </button>

      {/* ── Expanded content ── */}
      {expanded && (
        <div className="border-t border-gray-50 px-6 py-5 space-y-4" onClick={e => e.stopPropagation()}>

          {/* RIT + Sala */}
          <div className="flex items-center gap-2 flex-wrap">
            {aud.causa_rit && (
              <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold bg-violet-50 text-violet-600 px-2.5 py-1 rounded-full">
                <span className="w-1.5 h-1.5 rounded-full bg-violet-400" />
                RIT {aud.causa_rit}
              </span>
            )}
            {aud.sala && (
              <>
                <span className="text-gray-200">·</span>
                <span className="text-[11px] text-gray-500 font-medium">{aud.sala}</span>
              </>
            )}
          </div>

          {/* Notas */}
          {aud.notas && (
            <div className="bg-gray-50/80 rounded-xl p-3.5">
              <p className="text-[9px] font-semibold text-gray-300 uppercase tracking-wider mb-1.5">Notas</p>
              <p className="text-xs text-gray-600 leading-relaxed">{aud.notas}</p>
            </div>
          )}

          {/* Asiste / Resultado / Minuta */}
          <div className="flex items-start gap-5 pt-1 flex-wrap">

            {/* Asiste (UI-only) */}
            <div className="flex flex-col gap-2 min-w-[140px]">
              <p className="text-[9px] font-semibold text-gray-300 uppercase tracking-wider">Asistencia</p>
              <AbogadasSelect
                value={aud.asiste || []}
                onChange={v => onUpdate(aud.id, { asiste: v }, false)}
              />
            </div>

            <div className="w-px self-stretch bg-gray-100" />

            {/* Resultado (persiste a BD) */}
            <div className="flex flex-col gap-2 flex-1 min-w-[180px]">
              <p className="text-[9px] font-semibold text-gray-300 uppercase tracking-wider">Resultado</p>
              <ResultadoEditor
                value={aud.resultado || ''}
                onChange={v => onUpdate(aud.id, { resultado: v }, true)}
              />
            </div>

            <div className="w-px self-stretch bg-gray-100" />

            {/* Minuta (UI-only) */}
            <div className="flex flex-col gap-2 flex-1 min-w-[180px]">
              <p className="text-[9px] font-semibold text-gray-300 uppercase tracking-wider">Minuta</p>
              <MinutaEditor
                value={aud.minuta || ''}
                onChange={v => onUpdate(aud.id, { minuta: v }, false)}
                audiencia={aud}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ── MetricCard ────────────────────────────────────────────────────────────────
function MetricCard({ label, value, sub, color = 'text-[#1a2e4a]', Icon }) {
  return (
    <div className="bg-white border border-gray-100 rounded-2xl px-5 py-4 flex-1 min-w-0 flex gap-3 items-center">
      {Icon && (
        <div className="w-9 h-9 rounded-xl bg-gray-50 flex items-center justify-center flex-shrink-0">
          <Icon size={16} className="text-gray-300" />
        </div>
      )}
      <div className="min-w-0">
        <p className="text-[9px] font-semibold text-gray-300 uppercase tracking-widest mb-0.5">{label}</p>
        <p className={`text-2xl font-bold leading-none ${color}`}>{value}</p>
        {sub && <p className="text-[10px] text-gray-400 mt-0.5">{sub}</p>}
      </div>
    </div>
  )
}

// ── ClienteSearchSelect ───────────────────────────────────────────────────────
/**
 * Combobox con buscador para seleccionar un cliente.
 * Props: clientes[], value (nombre), onSelect(clienteObj|null)
 */
function ClienteSearchSelect({ clientes, value, onSelect, inputCls }) {
  const [query,    setQuery]    = useState(value || '')
  const [open,     setOpen]     = useState(false)
  const wrapRef = useRef(null)

  // Sincronizar si el padre borra el valor
  useEffect(() => { setQuery(value || '') }, [value])

  // Cerrar al hacer clic fuera
  useEffect(() => {
    const h = e => { if (!wrapRef.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return clientes
      .filter(c => !q || c.nombre.toLowerCase().includes(q))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
  }, [clientes, query])

  function handleSelect(cliente) {
    setQuery(cliente.nombre)
    setOpen(false)
    onSelect(cliente)
  }

  function handleChange(e) {
    const v = e.target.value
    setQuery(v)
    setOpen(true)
    if (!v.trim()) onSelect(null)
  }

  function handleClear() {
    setQuery('')
    setOpen(false)
    onSelect(null)
  }

  return (
    <div ref={wrapRef} className="relative">
      <div className="relative">
        <Search size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-300 pointer-events-none" />
        <input
          value={query}
          onChange={handleChange}
          onFocus={() => setOpen(true)}
          placeholder="Buscar cliente activo..."
          className={`${inputCls} pl-8 pr-7`}
          autoComplete="off"
        />
        {query && (
          <button
            type="button"
            onClick={handleClear}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-300 hover:text-gray-500 transition-colors"
          >
            <X size={11} />
          </button>
        )}
      </div>

      {open && (
        <div className="absolute z-[200] top-full mt-1 w-full bg-white border border-gray-200 rounded-xl shadow-xl overflow-hidden">
          <div className="max-h-48 overflow-y-auto" style={{ scrollbarWidth: 'thin' }}>
            {filtered.length === 0 ? (
              <p className="px-3 py-2.5 text-xs text-gray-400 italic">
                {query ? 'Sin resultados' : 'No hay clientes activos'}
              </p>
            ) : (
              filtered.map(c => (
                <button
                  key={c.id}
                  type="button"
                  onMouseDown={e => { e.preventDefault(); handleSelect(c) }}
                  className="w-full text-left px-3 py-2 text-xs text-gray-700 hover:bg-blue-50 hover:text-blue-700 transition-colors uppercase"
                >
                  {c.nombre}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ── ImportarCalendarModal ─────────────────────────────────────────────────────
const TIPOS_AUD = ['Audiencia', 'Preparación JO', 'Formalización', 'Control de detención', 'Juicio oral', 'Cautelar', 'Otro']

function norm(str) {
  return str.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

// Intenta vincular un evento de GCal a un cliente/causa buscando RIT o nombre
function matchearEvento(ev, clientes, todasCausas) {
  const texto = norm(`${ev.titulo} ${ev.descripcion} ${ev.ubicacion}`)

  // 1. Buscar patrón RIT/ROL en texto (ej: 986-2025, 101966-1-2026)
  const ritPatterns = texto.match(/\b\d{3,6}-\d{1,2}-?\d{0,4}\b/g) || []
  for (const p of ritPatterns) {
    const causa = todasCausas.find(c =>
      c.rit?.toLowerCase() === p || c.ruc?.toLowerCase().includes(p)
    )
    if (causa) {
      const cliente = clientes.find(c => c.id === causa.cliente_id)
      return { cliente_id: causa.cliente_id, cliente_nombre: cliente?.nombre || '', causa_id: causa.id, causa_rit: causa.rit || causa.ruc || '', sugerido: true }
    }
  }

  // 2. Buscar nombre de cliente (al menos 2 palabras > 3 letras coinciden, sin tildes)
  for (const cliente of clientes) {
    const partes = norm(cliente.nombre).split(/\s+/).filter(p => p.length > 3)
    const hits = partes.filter(p => texto.includes(p))
    if (hits.length >= 2 || (partes.length === 1 && hits.length === 1)) {
      const causasCliente = todasCausas.filter(c => c.cliente_id === cliente.id)
      return { cliente_id: cliente.id, cliente_nombre: cliente.nombre, causa_id: causasCliente.length === 1 ? causasCliente[0].id : null, causa_rit: causasCliente.length === 1 ? (causasCliente[0].rit || causasCliente[0].ruc || '') : '', sugerido: true }
    }
  }

  return null
}

function ImportarCalendarModal({ clientes, onImportar, onCerrar }) {
  const [cargando, setCargando]       = useState(true)
  const [eventos, setEventos]         = useState([])
  const [seleccion, setSeleccion]     = useState({})
  const [importando, setImportando]   = useState({})
  const [importados, setImportados]   = useState(new Set())
  const [error, setError]             = useState(null)
  const [causasCache, setCausasCache] = useState({})

  useEffect(() => {
    cargarEventos()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function cargarEventos() {
    setCargando(true)
    setError(null)
    try {
      const enabled = await isGCalEnabled(supabase)
      if (!enabled) { setError('Google Calendar no está conectado. Ve a Configuración para conectarlo.'); setCargando(false); return }

      // Cargar eventos GCal, ya-importados y todas las causas en paralelo
      const token = await getValidToken()
      const hoy  = new Date().toISOString().split('T')[0]
      const en60 = new Date(Date.now() + 60 * 86400_000).toISOString().split('T')[0]
      const params = new URLSearchParams({
        timeMin: `${hoy}T00:00:00-03:00`,
        timeMax: `${en60}T23:59:59-03:00`,
        singleEvents: 'true',
        orderBy: 'startTime',
        maxResults: '200',
      })
      const [gcalRes, yaImportados, todasCausasRes] = await Promise.all([
        fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`, {
          headers: { Authorization: `Bearer ${token}` },
        }).then(r => r.json()),
        supabase.from('audiencias').select('google_event_id').not('google_event_id', 'is', null),
        supabase.from('causas').select('id, rit, ruc, cliente_id, cliente_nombre').order('rit'),
      ])

      if (gcalRes.error) throw new Error(gcalRes.error.message)

      const yaIds       = new Set((yaImportados.data || []).map(a => a.google_event_id))
      const todasCausas = todasCausasRes.data || []

      // Pre-poblar cache de causas por cliente
      const cacheInicial = {}
      for (const causa of todasCausas) {
        if (!cacheInicial[causa.cliente_id]) cacheInicial[causa.cliente_id] = []
        cacheInicial[causa.cliente_id].push(causa)
      }
      setCausasCache(cacheInicial)

      const evs = (gcalRes.items || [])
        .filter(e => e.status !== 'cancelled' && !yaIds.has(e.id))
        .map(e => ({
          id:          e.id,
          titulo:      e.summary || '(sin título)',
          fecha:       (e.start?.dateTime || e.start?.date || '').slice(0, 10),
          hora:        e.start?.dateTime ? e.start.dateTime.slice(11, 16) : '',
          descripcion: e.description || '',
          ubicacion:   e.location || '',
          htmlLink:    e.htmlLink,
          allDay:      !e.start?.dateTime,
        }))

      setEventos(evs)

      const initSel = {}
      for (const ev of evs) {
        const match = matchearEvento(ev, clientes, todasCausas)
        const causasCliente = match?.cliente_id ? (cacheInicial[match.cliente_id] || []) : []
        initSel[ev.id] = {
          tipo:           'Audiencia',
          cliente_id:     match?.cliente_id     || null,
          causa_id:       match?.causa_id        || null,
          cliente_nombre: match?.cliente_nombre  || '',
          causa_rit:      match?.causa_rit        || '',
          tribunal:       ev.ubicacion.split(',')[0]?.trim() || '',
          causa_options:  causasCliente,
          sugerido:       match?.sugerido || false,
        }
      }
      setSeleccion(initSel)
    } catch (e) {
      setError(e.message)
    }
    setCargando(false)
  }

  async function cargarCausas(clienteId, eventId) {
    if (causasCache[clienteId]) {
      setSeleccion(s => ({ ...s, [eventId]: { ...s[eventId], causa_options: causasCache[clienteId], causa_id: null, causa_rit: '', sugerido: false } }))
      return
    }
    const { data } = await supabase.from('causas').select('id, rit, ruc, cliente_nombre').eq('cliente_id', clienteId).order('rit')
    const causas = data || []
    setCausasCache(c => ({ ...c, [clienteId]: causas }))
    setSeleccion(s => ({ ...s, [eventId]: { ...s[eventId], causa_options: causas, causa_id: null, causa_rit: '', sugerido: false } }))
  }

  function setSel(eventId, key, val) {
    setSeleccion(s => ({ ...s, [eventId]: { ...s[eventId], [key]: val } }))
  }

  async function handleImportar(ev) {
    const sel = seleccion[ev.id]
    setImportando(i => ({ ...i, [ev.id]: true }))
    const payload = {
      tipo:            sel.tipo,
      fecha:           ev.fecha,
      hora:            ev.hora || null,
      tribunal:        sel.tribunal || null,
      estado:          'Programada',
      cliente_nombre:  sel.cliente_nombre || null,
      causa_rit:       sel.causa_rit      || null,
      cliente_id:      sel.cliente_id     || null,
      causa_id:        sel.causa_id       || null,
      google_event_id: ev.id,
      notas:           ev.descripcion     || null,
    }
    const { data, error: err } = await supabase.from('audiencias').insert([payload]).select().single()
    if (err) {
      alert('Error al importar: ' + err.message)
    } else {
      setImportados(s => new Set([...s, ev.id]))
      onImportar(mapRow(data))
    }
    setImportando(i => ({ ...i, [ev.id]: false }))
  }

  const pendientes = eventos.filter(e => !importados.has(e.id))

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onCerrar}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl mx-4 max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
          <div>
            <p className="text-sm font-semibold text-gray-800">Importar desde Google Calendar</p>
            <p className="text-xs text-gray-400 mt-0.5">Próximos 60 días · calendario principal</p>
          </div>
          <button onClick={onCerrar} className="text-gray-300 hover:text-gray-500"><X size={16}/></button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-3">
          {cargando && (
            <div className="flex items-center justify-center py-12 text-gray-300">
              <Loader2 size={24} className="animate-spin mr-2"/> Cargando eventos…
            </div>
          )}
          {error && <p className="text-sm text-red-600 text-center py-8">{error}</p>}
          {!cargando && !error && pendientes.length === 0 && (
            <p className="text-sm text-gray-400 text-center py-10">
              {eventos.length === 0 ? 'No hay eventos en los próximos 60 días' : 'Todos los eventos ya fueron importados'}
            </p>
          )}
          {!cargando && !error && pendientes.map(ev => {
            const sel = seleccion[ev.id] || {}
            const [año, mes, dia] = ev.fecha.split('-')
            return (
              <div key={ev.id} className="border border-gray-200 rounded-xl p-4 space-y-3 bg-gray-50/50">
                {/* Evento */}
                <div className="flex items-start gap-3">
                  <div className="flex-shrink-0 w-10 text-center">
                    <p className="text-[10px] text-gray-400 uppercase">{MESES_CORTO[parseInt(mes)-1]}</p>
                    <p className="text-lg font-bold text-gray-700 leading-none">{dia}</p>
                    {ev.hora && <p className="text-[10px] text-[#2570BA] font-medium mt-0.5">{ev.hora}</p>}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-gray-800 leading-tight">{ev.titulo}</p>
                    {ev.ubicacion && <p className="text-xs text-gray-400 mt-0.5 truncate">{ev.ubicacion}</p>}
                    {ev.descripcion && <p className="text-xs text-gray-400 mt-0.5 line-clamp-2">{ev.descripcion}</p>}
                  </div>
                  <a href={ev.htmlLink} target="_blank" rel="noreferrer" className="text-gray-300 hover:text-[#2570BA] flex-shrink-0">
                    <ExternalLink size={13}/>
                  </a>
                </div>

                {/* Formulario de mapeo */}
                <div className={`grid grid-cols-2 gap-2 pt-2 border-t ${sel.sugerido ? 'border-blue-100' : 'border-gray-100'}`}>
                  {sel.sugerido && (
                    <div className="col-span-2 flex items-center gap-1.5 mb-1">
                      <span className="text-[10px] font-semibold text-[#2570BA] bg-blue-50 px-2 py-0.5 rounded-full">✦ Auto-detectado</span>
                      <span className="text-[10px] text-gray-400">Verificá antes de importar</span>
                    </div>
                  )}
                  <div>
                    <label className="block text-[10px] text-gray-500 mb-1">Tipo</label>
                    <select value={sel.tipo} onChange={e => setSel(ev.id, 'tipo', e.target.value)}
                      className="w-full text-xs border border-gray-200 rounded-lg px-2 py-1.5 outline-none focus:border-[#2570BA] bg-white">
                      {TIPOS_AUD.map(t => <option key={t}>{t}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-gray-500 mb-1">Tribunal / lugar</label>
                    <input value={sel.tribunal} onChange={e => setSel(ev.id, 'tribunal', e.target.value)}
                      placeholder="Ej: 3° TJOP Santiago"
                      className="w-full text-xs border border-gray-200 rounded-lg px-2 py-1.5 outline-none focus:border-[#2570BA]"/>
                  </div>
                  <div>
                    <label className="block text-[10px] text-gray-500 mb-1">Cliente</label>
                    <select
                      value={sel.cliente_id || ''}
                      onChange={e => {
                        const cid = e.target.value || null
                        const cl  = clientes.find(c => c.id === cid)
                        setSel(ev.id, 'cliente_id', cid)
                        setSel(ev.id, 'cliente_nombre', cl?.nombre || '')
                        setSel(ev.id, 'causa_id', null)
                        setSel(ev.id, 'causa_rit', '')
                        if (cid) cargarCausas(cid, ev.id)
                        else setSeleccion(s => ({ ...s, [ev.id]: { ...s[ev.id], causa_options: [] } }))
                      }}
                      className="w-full text-xs border border-gray-200 rounded-lg px-2 py-1.5 outline-none focus:border-[#2570BA] bg-white">
                      <option value="">— Sin vincular —</option>
                      {clientes.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-gray-500 mb-1">Causa</label>
                    <select
                      value={sel.causa_id || ''}
                      disabled={!sel.cliente_id || (sel.causa_options || []).length === 0}
                      onChange={e => {
                        const cid = e.target.value || null
                        const ca  = (sel.causa_options || []).find(c => c.id === cid)
                        setSel(ev.id, 'causa_id', cid)
                        setSel(ev.id, 'causa_rit', ca?.rit || ca?.ruc || '')
                      }}
                      className="w-full text-xs border border-gray-200 rounded-lg px-2 py-1.5 outline-none focus:border-[#2570BA] bg-white disabled:opacity-50">
                      <option value="">— Sin vincular —</option>
                      {(sel.causa_options || []).map(c => (
                        <option key={c.id} value={c.id}>{c.rit || c.ruc} · {c.cliente_nombre}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <button
                  onClick={() => handleImportar(ev)}
                  disabled={importando[ev.id] || !sel.causa_id}
                  title={!sel.causa_id ? 'Selecciona la causa para importar' : undefined}
                  className="w-full py-2 text-xs font-medium text-white rounded-lg transition-colors disabled:opacity-50"
                  style={{ backgroundColor: '#2570BA' }}>
                  {importando[ev.id] ? 'Importando…' : sel.causa_id ? 'Importar como audiencia' : 'Selecciona la causa para importar'}
                </button>
              </div>
            )
          })}
          {importados.size > 0 && (
            <p className="text-xs text-emerald-600 text-center font-medium">
              ✓ {importados.size} evento{importados.size > 1 ? 's' : ''} importado{importados.size > 1 ? 's' : ''}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

// ── FormAudiencia ─────────────────────────────────────────────────────────────
const FORM_VACIO = {
  tipo: '', fecha: '', hora: '', tribunal: '', sala: '',
  estado: 'Programada', notas: '', resultado: '',
  cliente_nombre: '', causa_rit: '', cliente_id: null, causa_id: null,
}

function FormAudiencia({ inicial, clientes, onGuardar, onCancelar, guardando }) {
  const [form, setForm] = useState(inicial || FORM_VACIO)
  const [causasCliente, setCausasCliente] = useState([])
  const [loadingCausas, setLoadingCausas] = useState(false)

  const set = (k, v) => setForm(p => ({ ...p, [k]: v }))

  // Cmd+Enter submits this form
  const saveRef = useRef(null)
  saveRef.current = () => onGuardar(form)
  useEffect(() => {
    const fn = () => saveRef.current?.()
    window.addEventListener('global:save', fn)
    return () => window.removeEventListener('global:save', fn)
  }, [])

  // Al editar, cargar las causas del cliente inicial
  useEffect(() => {
    if (inicial?.cliente_id) cargarCausas(inicial.cliente_id)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function cargarCausas(clienteId) {
    setLoadingCausas(true)
    const { data } = await supabase
      .from('causas')
      .select('id, rit, ruc, materia, tribunal')
      .eq('cliente_id', clienteId)
      .order('rit', { nullsFirst: false })
    setCausasCliente(data || [])
    setLoadingCausas(false)
  }

  // Selector de cliente
  function handleClienteSelect(cliente) {
    setForm(p => ({
      ...p,
      cliente_nombre: cliente?.nombre || '',
      cliente_id:     cliente?.id     || null,
      // limpiar causa al cambiar cliente
      causa_rit: '',
      causa_id:  null,
      tribunal:  p.tribunal,
    }))
    setCausasCliente([])
    if (cliente?.id) cargarCausas(cliente.id)
  }

  // Selector de causa
  function handleCausaChange(e) {
    const causaId = e.target.value
    if (!causaId) {
      setForm(p => ({ ...p, causa_rit: '', causa_id: null }))
      return
    }
    const causa = causasCliente.find(c => c.id === causaId)
    if (causa) {
      setForm(p => ({
        ...p,
        causa_rit: causa.rit  || '',
        causa_id:  causa.id,
        tribunal:  causa.tribunal || p.tribunal,
      }))
    }
  }

  const handleSubmit = (e) => { e.preventDefault(); onGuardar(form) }

  const inputCls = "w-full text-xs text-gray-700 border border-gray-100 rounded-xl px-3 py-2.5 focus:outline-none focus:border-blue-200 bg-gray-50/60 placeholder:text-gray-300"
  const labelCls = "text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1 block"

  const clienteSeleccionado = !!form.cliente_id

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 backdrop-blur-sm p-4"
      onClick={onCancelar}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
          <h2 className="text-sm font-bold text-[#1a2e4a]">
            {inicial ? 'Editar audiencia' : 'Nueva audiencia'}
          </h2>
          <button onClick={onCancelar} className="text-gray-300 hover:text-gray-500 transition-colors">
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="px-6 py-5 space-y-4 overflow-y-auto max-h-[70vh]">

          {/* 1. Cliente — buscador */}
          <div>
            <label className={labelCls}>Cliente</label>
            <ClienteSearchSelect
              clientes={clientes}
              value={form.cliente_nombre}
              onSelect={handleClienteSelect}
              inputCls={inputCls}
            />
          </div>

          {/* 2. Causa — select dependiente del cliente */}
          <div>
            <label className={`${labelCls} ${!clienteSeleccionado ? 'opacity-40' : ''}`}>
              Causa
            </label>
            {loadingCausas ? (
              <div className={`${inputCls} flex items-center gap-2 text-gray-400`}>
                <Loader2 size={12} className="animate-spin" />
                <span>Cargando causas…</span>
              </div>
            ) : !clienteSeleccionado ? (
              <div className={`${inputCls} text-gray-300 italic cursor-not-allowed`}>
                Selecciona primero un cliente
              </div>
            ) : causasCliente.length === 0 ? (
              <div className={`${inputCls} text-amber-500 text-xs`}>
                Este cliente no tiene causas registradas
              </div>
            ) : (
              <select
                value={form.causa_id || ''}
                onChange={handleCausaChange}
                className={inputCls}
              >
                <option value="">— Seleccionar causa —</option>
                {causasCliente.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.materia}
                    {c.rit  ? ` · RIT ${c.rit}`  : ''}
                    {!c.rit && c.ruc ? ` · RUC ${c.ruc}` : ''}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Tipo */}
          <div>
            <label className={labelCls}>Tipo de audiencia</label>
            <input
              value={form.tipo}
              onChange={e => set('tipo', e.target.value)}
              placeholder="Ej: Preparatoria, Juicio oral, Cautelar..."
              className={inputCls}
            />
          </div>

          {/* Fecha + Hora */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Fecha</label>
              <input
                type="date"
                value={form.fecha}
                onChange={e => set('fecha', e.target.value)}
                className={inputCls}
                required
              />
            </div>
            <div>
              <label className={labelCls}>Hora</label>
              <input
                type="time"
                value={form.hora}
                onChange={e => set('hora', e.target.value)}
                className={inputCls}
              />
            </div>
          </div>

          {/* Tribunal + Sala */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Tribunal</label>
              <input
                value={form.tribunal}
                onChange={e => set('tribunal', e.target.value)}
                placeholder="Tribunal..."
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Sala</label>
              <input
                value={form.sala}
                onChange={e => set('sala', e.target.value)}
                placeholder="Sala o número"
                className={inputCls}
              />
            </div>
          </div>

          {/* Estado */}
          <div>
            <label className={labelCls}>Estado</label>
            <select
              value={form.estado}
              onChange={e => set('estado', e.target.value)}
              className={inputCls}
            >
              {ESTADOS_AUD.map(e => <option key={e}>{e}</option>)}
            </select>
          </div>

          {/* Notas */}
          <div>
            <label className={labelCls}>Notas</label>
            <textarea
              value={form.notas}
              onChange={e => set('notas', e.target.value)}
              rows={3}
              placeholder="Observaciones sobre la audiencia..."
              className={inputCls + ' resize-none'}
            />
          </div>
        </form>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-gray-100 bg-gray-50/60">
          {(!form.causa_id || !form.fecha) && (
            <span className="mr-auto text-[11px] text-gray-400">
              Falta {[!form.causa_id && 'causa', !form.fecha && 'fecha'].filter(Boolean).join(' y ')} (obligatorio)
            </span>
          )}
          <button
            type="button"
            onClick={onCancelar}
            className="text-xs text-gray-400 hover:text-gray-600 px-4 py-2 rounded-xl hover:bg-gray-100 transition-colors"
          >
            Cancelar
          </button>
          <button
            onClick={() => onGuardar(form)}
            disabled={guardando || !form.fecha || !form.causa_id}
            title={!form.causa_id || !form.fecha ? 'Causa y fecha son obligatorias' : undefined}
            className="inline-flex items-center gap-2 text-xs bg-[#2570BA] text-white px-5 py-2 rounded-xl hover:bg-[#2570BA]/90 transition-colors font-medium disabled:opacity-50"
          >
            {guardando && <Loader2 size={12} className="animate-spin" />}
            Guardar
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Main ──────────────────────────────────────────────────────────────────────
export default function Audiencias() {
  const [_ps] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem('ps.audiencias') ?? 'null') ?? {} }
    catch { return {} }
  })

  const [audiencias,       setAudiencias]       = useState([])
  const [clientesActivos,  setClientesActivos]  = useState([])
  const [cargando,         setCargando]         = useState(true)
  const [error,            setError]            = useState(null)
  const [mostrarForm,      setMostrarForm]      = useState(false)
  const [guardando,        setGuardando]        = useState(false)
  const [busqueda,         setBusqueda]         = useState(_ps.busqueda ?? '')
  const [filtroEstado,     setFiltroEstado]     = useState(_ps.filtroEstado ?? 'Todas')
  const [filtroFecha,      setFiltroFecha]      = useState(_ps.filtroFecha ?? 'Todas')
  const [deleteTarget,     setDeleteTarget]     = useState(null)
  const [modalImportar,    setModalImportar]    = useState(false)
  const [sinVincular,      setSinVincular]      = useState([])
  const [bandejaOpen,      setBandejaOpen]      = useState(false)

  // ── Fetch sin vincular ──
  const fetchSinVincular = useCallback(async () => {
    const { data } = await supabase
      .from('audiencias_sin_vincular')
      .select('*')
      .eq('resuelta', false)
      .order('created_at', { ascending: false })
    setSinVincular(data || [])
  }, [])

  // ── Fetch audiencias ──
  const fetchAudiencias = useCallback(async () => {
    setCargando(true)
    setError(null)
    // Programada → Pendiente de resultado si ya pasó la fecha/hora (también corre cada hora con pg_cron)
    await supabase.rpc('marcar_audiencias_pendientes').then(() => {}, () => {})
    const { data, error: err } = await supabase
      .from('audiencias')
      .select('*')
      .order('fecha', { ascending: false })
      .order('hora',  { ascending: true  })
    if (err) {
      setError(err.message)
    } else {
      setAudiencias((data || []).map(mapRow))
    }
    setCargando(false)
  }, [])

  // ── Fetch clientes activos para el selector del formulario ──
  const fetchClientes = useCallback(async () => {
    const { data } = await supabase
      .from('clientes')
      .select('id, nombre')
      .eq('estado', 'Activo')
      .order('nombre')
    setClientesActivos(data || [])
  }, [])

  useEffect(() => {
    fetchAudiencias()
    fetchClientes()
    fetchSinVincular()

    const channel = supabase.channel('audiencias-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'audiencias' }, fetchAudiencias)
      .subscribe()

    const timer = setInterval(fetchAudiencias, 60_000)
    return () => { supabase.removeChannel(channel); clearInterval(timer) }
  }, [fetchAudiencias, fetchClientes])

  // Esc closes open form
  useEffect(() => {
    const fn = () => setMostrarForm(false)
    window.addEventListener('modal:close', fn)
    return () => window.removeEventListener('modal:close', fn)
  }, [])

  // ── Actualizar audiencia ──
  // persist=true → guarda en BD; persist=false → solo actualiza estado local (UI-only)
  const handleUpdate = useCallback(async (id, cambios, persist = true) => {
    const currentAud = audienciasRef.current.find(a => a.id === id)
    // Registrar resultado = audiencia realizada (nunca automático por fecha)
    if (persist && (cambios.resultado || '').trim() && ['Programada', 'Pendiente de resultado'].includes(currentAud?.estado)) {
      cambios = { ...cambios, estado: 'Realizada' }
    }
    setAudiencias(prev => prev.map(a => a.id === id ? { ...a, ...cambios } : a))
    if (!persist) return

    const dbCambios = Object.fromEntries(
      Object.entries(cambios).filter(([k]) => DB_FIELDS.has(k))
    )
    if (Object.keys(dbCambios).length === 0) return

    const { error: err } = await supabase
      .from('audiencias')
      .update(dbCambios)
      .eq('id', id)
    if (err) console.error('Error actualizando audiencia:', err.message)

    if (currentAud) {
      const updated = { ...currentAud, ...cambios }
      if (updated.fecha && updated.hora) {
        pushAudiencia(updated, supabase).then(gcalId => {
          if (gcalId && gcalId !== currentAud.google_event_id) {
            setAudiencias(prev => prev.map(a => a.id === id ? { ...a, google_event_id: gcalId } : a))
          }
        }).catch(() => {})
      }
    }
  }, [])

  // ── Eliminar audiencia ──
  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return
    const aud = audienciasRef.current.find(a => a.id === deleteTarget.id)
    if (aud?.google_event_id) {
      deleteAudienciaGEvent(aud.google_event_id, supabase).catch(() => {})
    }
    await supabase.from('audiencias').delete().eq('id', deleteTarget.id)
    setAudiencias(prev => prev.filter(a => a.id !== deleteTarget.id))
    setDeleteTarget(null)
  }, [deleteTarget])

  // ── Crear audiencia ──
  const handleCrear = useCallback(async (form) => {
    if (!form.causa_id || !form.fecha) {
      alert('Para guardar la audiencia indica la causa y la fecha.')
      return
    }
    setGuardando(true)
    const payload = mapToDb(form)
    const { data, error: err } = await supabase
      .from('audiencias')
      .insert([payload])
      .select()
      .single()
    if (err) {
      alert('Error al guardar: ' + err.message)
    } else {
      const newAud = mapRow(data)
      setAudiencias(prev => [newAud, ...prev])
      setMostrarForm(false)
      if (newAud.fecha && newAud.hora) {
        pushAudiencia(newAud, supabase).then(gcalId => {
          if (gcalId) {
            setAudiencias(prev => prev.map(a => a.id === newAud.id ? { ...a, google_event_id: gcalId } : a))
          }
        }).catch(() => {})
      }
    }
    setGuardando(false)
  }, [])

  // Keep state ref synced for the unmount closure
  // Ref for accessing current audiencias in async callbacks
  const audienciasRef = useRef([])
  useEffect(() => { audienciasRef.current = audiencias }, [audiencias])

  const _stRef = useRef({})
  useEffect(() => {
    _stRef.current = { busqueda, filtroEstado, filtroFecha }
  }, [busqueda, filtroEstado, filtroFecha])

  // Save on unmount
  useEffect(() => () => {
    sessionStorage.setItem('ps.audiencias', JSON.stringify(_stRef.current))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Métricas ──
  const hoy         = audiencias.filter(a => a.fecha === TODAY).length
  const semana      = audiencias.filter(a => a.fecha >= TODAY && a.fecha <= SEMANA_FIN).length
  const programadas = audiencias.filter(a => a.estado === 'Programada' && a.fecha >= TODAY).length
  const realizadas  = audiencias.filter(a => a.estado === 'Realizada').length

  // Audiencias sin causa ni cliente no van al listado general (van a "sin vincular")
  const vinculadas = useMemo(() => audiencias.filter(a => a.causa_id || a.cliente_id), [audiencias])
  const audPorId   = useMemo(() => Object.fromEntries(audiencias.map(a => [a.id, a])), [audiencias])

  // Bloque aparte: pasaron y no tienen resultado
  const sinResultado = useMemo(() =>
    vinculadas
      .filter(a => a.estado === 'Pendiente de resultado')
      .sort((a, b) => b.fecha.localeCompare(a.fecha) || (b.hora || '').localeCompare(a.hora || '')),
    [vinculadas])
  const [sinResultadoOpen, setSinResultadoOpen] = useState(true)

  // ── Filtrado + orden ──
  const filtered = useMemo(() => {
    // Las "Pendiente de resultado" viven en su bloque, salvo que se filtren explícitamente
    let r = filtroEstado === 'Pendiente de resultado'
      ? vinculadas
      : vinculadas.filter(a => a.estado !== 'Pendiente de resultado')

    if (busqueda.trim()) {
      const q = busqueda.toLowerCase()
      r = r.filter(a =>
        (a.cliente_nombre || '').toLowerCase().includes(q) ||
        (a.causa_rit      || '').toLowerCase().includes(q) ||
        (a.tipo           || '').toLowerCase().includes(q) ||
        (a.tribunal       || '').toLowerCase().includes(q)
      )
    }
    if (filtroEstado !== 'Todas') r = r.filter(a => a.estado === filtroEstado)

    if      (filtroFecha === 'Hoy')         r = r.filter(a => a.fecha === TODAY)
    else if (filtroFecha === 'Esta semana') r = r.filter(a => a.fecha >= TODAY && a.fecha <= SEMANA_FIN)
    else if (filtroFecha === 'Próximas')    r = r.filter(a => a.fecha >= TODAY)
    else if (filtroFecha === 'Pasadas')     r = r.filter(a => a.fecha < TODAY)

    const upcoming = r.filter(a => a.fecha >= TODAY).sort((a, b) =>
      a.fecha.localeCompare(b.fecha) || (a.hora || '').localeCompare(b.hora || '')
    )
    const past = r.filter(a => a.fecha < TODAY).sort((a, b) =>
      b.fecha.localeCompare(a.fecha) || (b.hora || '').localeCompare(a.hora || '')
    )
    return [...upcoming, ...past]
  }, [vinculadas, busqueda, filtroEstado, filtroFecha])

  const hayFiltros = busqueda || filtroEstado !== 'Todas' || filtroFecha !== 'Todas'

  async function resolverSinVincular(id) {
    await supabase.from('audiencias_sin_vincular').update({ resuelta: true }).eq('id', id)
    setSinVincular(prev => prev.filter(sv => sv.id !== id))
  }

  // ── Render ──
  return (
    <div className="flex flex-col h-full bg-[#fafafa]">

      {/* Header */}
      <div className="bg-white border-b border-gray-100 px-8 py-5 flex items-center justify-between flex-shrink-0">
        <div>
          <h1 className="text-xl font-bold text-[#1a2e4a]">Audiencias</h1>
          <p className="text-xs text-gray-400 mt-0.5">
            {cargando ? 'Cargando...' : `${vinculadas.length} audiencias registradas`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setModalImportar(true)}
            className="inline-flex items-center gap-2 border border-gray-200 text-gray-600 text-sm font-medium px-4 py-2.5 rounded-xl hover:bg-gray-50 transition-colors"
          >
            <Calendar size={14} />
            Importar desde Calendar
          </button>
          <button
            onClick={() => setMostrarForm(true)}
            className="inline-flex items-center gap-2 bg-[#2570BA] text-white text-sm font-medium px-4 py-2.5 rounded-xl hover:bg-[#2570BA]/90 transition-colors"
          >
            <Plus size={15} />
            Nueva audiencia
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-8 py-6 space-y-5 fab-clear">

        {/* Error */}
        {error && (
          <ErrorBanner mensaje={`Error al cargar audiencias: ${error}`} onRetry={fetchAudiencias} />
        )}

        {/* Loading */}
        {cargando && (
          <div className="flex items-center justify-center py-20 text-gray-300">
            <Loader2 size={28} className="animate-spin" />
          </div>
        )}

        {/* ── Bandeja Sin Vincular ── */}
        {sinVincular.length > 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 overflow-hidden">
            <button
              onClick={() => setBandejaOpen(v => !v)}
              className="w-full flex items-center gap-2.5 px-4 py-2.5 text-left hover:bg-amber-100/60 transition-colors"
            >
              <AlertTriangle size={14} className="text-amber-500 flex-shrink-0" />
              <span className="text-[13px] font-semibold text-amber-800">
                {sinVincular.length} audiencia{sinVincular.length !== 1 ? 's' : ''} sin vincular — no se encontró la causa
              </span>
              <ChevronDown size={14} className={`ml-auto text-amber-400 transition-transform ${bandejaOpen ? 'rotate-180' : ''}`} />
            </button>
            {bandejaOpen && (
              <div className="border-t border-amber-200 divide-y divide-amber-100">
                {sinVincular.map(sv => (
                  <div key={sv.id} className="flex items-start gap-3 px-4 py-2.5">
                    <div className="flex-1 min-w-0">
                      <p className="text-[12px] font-semibold text-gray-800">
                        {sv.tipo} · {sv.fecha?.split('-').reverse().join('-')}{sv.hora ? ' ' + sv.hora.slice(0,5) : ''}
                      </p>
                      <p className="text-[11px] text-gray-500 mt-0.5">
                        {sv.cliente_texto && <span className="font-medium">{sv.cliente_texto} · </span>}
                        RIT: {sv.rit_raw || 'no informado'} · {sv.tribunal || 'sin tribunal'}
                      </p>
                      <p className="text-[10px] text-amber-600 mt-0.5">{sv.origen || 'Reporte PJUD'} · {fmtFechaCL(sv.reporte_fecha)}</p>
                    </div>
                    <button
                      onClick={() => resolverSinVincular(sv.id)}
                      className="text-[10px] text-gray-400 hover:text-gray-600 flex-shrink-0 mt-0.5"
                      title="Marcar como revisada"
                    >✕</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {!cargando && !error && (
          <>
            {/* ── Audiencias sin resultado registrado ── */}
            {sinResultado.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 overflow-hidden">
                <button
                  onClick={() => setSinResultadoOpen(v => !v)}
                  className="w-full flex items-center gap-2.5 px-4 py-2.5 text-left hover:bg-amber-100/60 transition-colors"
                >
                  <AlertCircle size={14} className="text-amber-500 flex-shrink-0" />
                  <span className="text-[13px] font-semibold text-amber-800">Audiencias sin resultado registrado</span>
                  <span className="text-[11px] font-semibold bg-amber-200/70 text-amber-800 px-2 py-0.5 rounded-full">{sinResultado.length}</span>
                  <ChevronDown size={14} className={`ml-auto text-amber-400 transition-transform ${sinResultadoOpen ? 'rotate-180' : ''}`} />
                </button>
                {sinResultadoOpen && (
                  <div className="border-t border-amber-200 p-3 space-y-2">
                    {sinResultado.map(aud => (
                      <CardAudiencia
                        key={aud.id}
                        audiencia={aud}
                        onUpdate={handleUpdate}
                        onDeleteRequest={a => setDeleteTarget({ id: a.id, name: `${a.tipo || 'audiencia'} · ${a.cliente_nombre}` })}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Métricas */}
            <div className="flex gap-3">
              <MetricCard
                label="Audiencias hoy"
                value={hoy}
                sub={hoy === 1 ? 'programada para hoy' : 'programadas para hoy'}
                color={hoy > 0 ? 'text-amber-600' : 'text-[#1a2e4a]'}
                Icon={Calendar}
              />
              <MetricCard
                label="Esta semana"
                value={semana}
                sub="próximos 7 días"
                Icon={Calendar}
              />
              <MetricCard
                label="Programadas"
                value={programadas}
                sub="pendientes de realizar"
                color="text-blue-600"
                Icon={Calendar}
              />
              <MetricCard
                label="Realizadas"
                value={realizadas}
                sub="completadas"
                color="text-emerald-600"
                Icon={CheckCircle}
              />
            </div>

            {/* Filtros */}
            <div className="bg-white border border-gray-100 rounded-2xl px-4 py-3 flex items-center gap-3 flex-wrap">
              {/* Buscador */}
              <div className="relative flex-1 min-w-[200px]">
                <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-300" />
                <input
                  type="text"
                  value={busqueda}
                  onChange={e => setBusqueda(e.target.value)}
                  placeholder="Buscar cliente, RIT, tipo, tribunal..."
                  className="w-full pl-8 pr-3 py-2 text-xs text-gray-600 placeholder:text-gray-300 bg-gray-50/60 border border-gray-100 rounded-xl focus:outline-none focus:border-blue-200"
                />
              </div>

              {/* Estado */}
              {[
                { lbl: 'Estado', val: filtroEstado, set: setFiltroEstado, opts: ['Todas', ...ESTADOS_AUD] },
                { lbl: 'Fecha',  val: filtroFecha,  set: setFiltroFecha,  opts: ['Todas', 'Hoy', 'Esta semana', 'Próximas', 'Pasadas'] },
              ].map(({ lbl, val, set, opts }) => (
                <div key={lbl} className="relative">
                  <select
                    value={val}
                    onChange={e => set(e.target.value)}
                    className="appearance-none text-xs text-gray-600 bg-gray-50 border border-gray-100 rounded-xl pl-3 pr-7 py-2 focus:outline-none focus:border-blue-200 cursor-pointer"
                  >
                    {opts.map(o => <option key={o}>{o}</option>)}
                  </select>
                  <ChevronDown size={11} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-300 pointer-events-none" />
                </div>
              ))}

              {/* Limpiar filtros */}
              {hayFiltros && (
                <button
                  onClick={() => { setBusqueda(''); setFiltroEstado('Todas'); setFiltroFecha('Todas') }}
                  className="text-[11px] text-gray-300 hover:text-gray-500 flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-gray-50 transition-colors"
                >
                  <X size={11} />
                  Limpiar
                </button>
              )}
            </div>

            {/* Lista de audiencias */}
            {filtered.length === 0 ? (
              <div className="text-center py-20 text-gray-300">
                <Calendar size={36} className="mx-auto mb-3 opacity-30" />
                <p className="text-sm font-medium">
                  {audiencias.length === 0 ? 'No hay audiencias registradas' : 'No hay audiencias que coincidan'}
                </p>
                <p className="text-xs mt-1 opacity-70">
                  {audiencias.length === 0 ? 'Crea la primera con el botón de arriba' : 'Prueba ajustando los filtros'}
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {filtered.map(aud => (
                  <CardAudiencia
                    key={aud.id}
                    audiencia={aud}
                    reprogramadaA={aud.reprogramada_a ? audPorId[aud.reprogramada_a] : null}
                    onUpdate={handleUpdate}
                    onDeleteRequest={a => setDeleteTarget({ id: a.id, name: `${a.tipo || 'audiencia'} · ${a.cliente_nombre}` })}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {/* Modal nueva audiencia */}
      {mostrarForm && (
        <FormAudiencia
          clientes={clientesActivos}
          onGuardar={handleCrear}
          onCancelar={() => setMostrarForm(false)}
          guardando={guardando}
        />
      )}

      <ConfirmDeleteModal
        open={!!deleteTarget}
        title={deleteTarget?.name}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* Modal importar desde Calendar */}
      {modalImportar && (
        <ImportarCalendarModal
          clientes={clientesActivos}
          onImportar={aud => {
            setAudiencias(prev => [aud, ...prev])
          }}
          onCerrar={() => setModalImportar(false)}
        />
      )}
    </div>
  )
}
