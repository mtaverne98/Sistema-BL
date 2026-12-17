import { useState, useMemo, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ChevronRight, ChevronDown, ChevronLeft, Search, Plus, ArrowLeft,
  FileText, Clock, AlertCircle, CheckCircle2, X, Check, Edit2, Loader2, Scale, Table2, Trash2,
  ClipboardCopy,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import CargaMasivaModal from '../components/CargaMasivaModal'
import ConfirmDeleteModal from '../components/ConfirmDeleteModal'
import { useNavigation } from '../context/NavigationContext'
import useResizableColumns from '../hooks/useResizableColumns'
import { CausaIdentChip, CausaAccordionCard, ClienteAccordionRow } from '../components/ClienteAccordion'

// ── Constants ─────────────────────────────────────────────────────────────────
const TODAY = new Date().toISOString().slice(0, 10)

const DB_FIELDS = new Set([
  'estado','notas','fecha','folio','causa_rit','causa_ruc',
  'cliente_nombre','solicitud','respuesta','documento_nombre','tiene_documento','fecha_respuesta',
  'tipo_solicitud','drive_url',
])

const TIPO_BADGE_CLS = 'bg-[#f1f5f9] text-[#475569] border-[#e2e8f0]'
const TIPO_CONFIG = new Proxy({}, { get: () => TIPO_BADGE_CLS })
const TIPO_OPTS = [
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
  'Otras',
]

const ESTADO_CONFIG = {
  'Respondida':          { bg: 'bg-[#e8f7f1]', text: 'text-[#1E9E6A]', dot: 'bg-[#1E9E6A]', border: 'border-[#b6e8d3]' },
  'Listo':               { bg: 'bg-[#e8f7f1]', text: 'text-[#1E9E6A]', dot: 'bg-[#1E9E6A]', border: 'border-[#b6e8d3]' },
  'Archivado':           { bg: 'bg-[#e8f7f1]', text: 'text-[#1E9E6A]', dot: 'bg-[#1E9E6A]', border: 'border-[#b6e8d3]' },
  'Pendiente':           { bg: 'bg-[#fef3e2]', text: 'text-[#C8862B]', dot: 'bg-[#C8862B]', border: 'border-[#f5d9a8]' },
  'En proceso':          { bg: 'bg-[#fef3e2]', text: 'text-[#C8862B]', dot: 'bg-[#C8862B]', border: 'border-[#f5d9a8]' },
  'Entrevista agendada': { bg: 'bg-[#fef3e2]', text: 'text-[#C8862B]', dot: 'bg-[#C8862B]', border: 'border-[#f5d9a8]' },
  'Fiscal contactó':     { bg: 'bg-[#fef3e2]', text: 'text-[#C8862B]', dot: 'bg-[#C8862B]', border: 'border-[#f5d9a8]' },
  'Rechazada':           { bg: 'bg-[#fde8e8]', text: 'text-[#C0392B]', dot: 'bg-[#C0392B]', border: 'border-[#f5b8b3]' },
  'No ha lugar':         { bg: 'bg-[#fde8e8]', text: 'text-[#C0392B]', dot: 'bg-[#C0392B]', border: 'border-[#f5b8b3]' },
  'Urgente':             { bg: 'bg-[#fde8e8]', text: 'text-[#C0392B]', dot: 'bg-[#C0392B]', border: 'border-[#f5b8b3]' },
  'Sin respuesta':       { bg: 'bg-[#f1f5f9]', text: 'text-[#64748b]', dot: 'bg-[#94a3b8]', border: 'border-[#e2e8f0]' },
}
const ESTADO_OPTS = Object.keys(ESTADO_CONFIG)

// ── Helpers ───────────────────────────────────────────────────────────────────
function mapRow(row) {
  return {
    id:               row.id,
    created_at:       row.created_at,
    estado:           row.estado            || 'Pendiente',
    tipo_solicitud:   row.tipo_solicitud    || '',
    notas:            row.notas             || '',
    fecha:            row.fecha             || '',
    folio:            row.folio             || '',
    solicitud:        row.solicitud         || '',
    respuesta:        row.respuesta         || '',
    fecha_respuesta:  row.fecha_respuesta   || null,
    documento_nombre: row.documento_nombre  || '',
    tiene_documento:  row.tiene_documento   || false,
    drive_url:        row.drive_url         || '',
    causa_rit:        row.causa_rit         || '',
    causa_ruc:        row.causa_ruc         || '',
    cliente_nombre:   row.cliente_nombre    || '',
    causa_id:         row.causa_id          || null,
  }
}

const MESES = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic']
function fmtFecha(iso) {
  if (!iso) return '—'
  const [y, m, d] = iso.split('-').map(Number)
  return `${d} ${MESES[m-1]} ${y}`
}
function fmtFechaCorta(iso) {
  if (!iso) return '—'
  const [, m, d] = iso.split('-').map(Number)
  return `${d} ${MESES[m-1]}`
}

// CausaIdentChip imported from ../components/ClienteAccordion
// Adapter: SIAU uses causa_rit/causa_ruc field names
function SiauCausaIdentChip({ causa_rit, causa_ruc, size }) {
  return <CausaIdentChip rit={causa_rit} ruc={causa_ruc} size={size} />
}

/** Filtra registros de una causa considerando RIT → RUC → sin identificador */
function matchCausa(r, grupo, clienteNombre) {
  if ((r.cliente_nombre || '').toUpperCase() !== (clienteNombre || '').toUpperCase()) return false
  if (grupo.causa_rit)         return r.causa_rit  === grupo.causa_rit
  if (grupo.causa_ruc)         return r.causa_ruc  === grupo.causa_ruc
  if (grupo.causaInfo?.id)     return r.causa_id   === grupo.causaInfo.id
  return !r.causa_rit && !r.causa_ruc
}

// ── TipoBadge ─────────────────────────────────────────────────────────────────
function TipoBadge({ tipo }) {
  const cls = TIPO_CONFIG[tipo] || TIPO_CONFIG['Otro']
  return (
    <span className={`inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full border whitespace-nowrap ${cls}`}>
      {tipo || 'Otro'}
    </span>
  )
}

// ── EstadoBadge ───────────────────────────────────────────────────────────────
const ESTADO_FALLBACK = { bg: 'bg-[#f8fafc]', text: 'text-[#94a3b8]', dot: 'bg-[#94a3b8]', border: 'border-transparent' }
function EstadoBadge({ estado }) {
  const cfg = ESTADO_CONFIG[estado] || ESTADO_FALLBACK
  return (
    <span className={`inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full border whitespace-nowrap ${cfg.bg} ${cfg.text} ${cfg.border || 'border-transparent'}`}>
      <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${cfg.dot}`}/>
      {estado || 'Pendiente'}
    </span>
  )
}

function SiauLabel({ c }) {
  return <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">{c}</p>
}

// ── Form: nueva solicitud (modal) ─────────────────────────────────────────────
function FormNuevaSolicitud({ causa, causasInfo, globalMode, onSave, onClose }) {
  const [form, setForm] = useState({
    fecha: TODAY, folio: '', fecha_respuesta: '', documento_nombre: '',
    tiene_documento: false, estado: 'Pendiente', tipo_solicitud: '',
  })
  const [saving, setSaving]               = useState(false)
  const [selCliente, setSelCliente]       = useState('')
  const [selRit, setSelRit]               = useState('')
  const [saveError, setSaveError]         = useState(null)
  const [solicitudFilled, setSolicitudFilled] = useState(false)
  const solicitudRef  = useRef(null)
  const respuestaRef  = useRef(null)
  const notasRef      = useRef(null)

  const clientes = useMemo(() =>
    [...new Set((causasInfo || []).map(c => c.cliente_nombre).filter(Boolean))].sort(),
    [causasInfo])
  const causasOpts = useMemo(() =>
    (causasInfo || []).filter(c => c.cliente_nombre === selCliente),
    [causasInfo, selCliente])
  const causaFinal = globalMode
    ? causasInfo?.find(c => c.rit === selRit) || null
    : causa

  const f = (k, v) => setForm(p => ({ ...p, [k]: v }))

  async function handleSave() {
    const solicitudVal = (solicitudRef.current?.value ?? '').trim()
    if (!solicitudVal || !causaFinal) {
      console.warn('SIAU save blocked — solicitud:', solicitudVal, '| causaFinal:', causaFinal)
      return
    }
    setSaving(true)
    setSaveError(null)
    const respuestaVal      = (respuestaRef.current?.value  ?? '').trim()
    const notasVal          = (notasRef.current?.value      ?? '').trim()
    const payload = {
      fecha:            form.fecha                    || null,
      folio:            form.folio.trim()             || null,
      solicitud:        solicitudVal,
      respuesta:        respuestaVal                  || null,
      fecha_respuesta:  form.fecha_respuesta          || null,
      documento_nombre: form.documento_nombre.trim()  || null,
      tiene_documento:  !!form.documento_nombre.trim(),
      notas:            notasVal                      || null,
      estado:           form.estado,
      tipo_solicitud:   form.tipo_solicitud           || null,
      causa_id:         causaFinal.id                 || null,
      causa_rit:        causaFinal.rit || causaFinal.causa_rit || null,
      causa_ruc:        causaFinal.ruc || causaFinal.causa_ruc || null,
      cliente_nombre:   causaFinal.cliente_nombre    || '',
    }
    console.log('SIAU inserting payload:', payload)
    const { data, error } = await supabase.from('siau').insert([payload]).select().single()
    if (error) {
      console.error('SIAU insert error:', error)
      let msg = error.message
      if (error.code === '23505' && error.message.includes('folio')) {
        msg = `El folio "${payload.folio}" ya existe en la base de datos. Verifica el número o deja el campo vacío.`
      } else if (error.code === '23505') {
        msg = 'Ya existe un registro con ese valor. Revisa los datos ingresados.'
      } else if (error.code === '42501') {
        msg = 'Sin permisos para guardar. Contacta al administrador.'
      }
      setSaveError(msg)
      setSaving(false)
      return
    }
    console.log('SIAU insert success:', data)
    if (data) onSave(mapRow(data))
    setSaving(false)
    onClose()
  }

  // Cmd+Enter submits this form
  const saveRef = useRef(null)
  saveRef.current = handleSave
  useEffect(() => {
    const fn = () => saveRef.current?.()
    window.addEventListener('global:save', fn)
    return () => window.removeEventListener('global:save', fn)
  }, [])

  const L = SiauLabel

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20">
      <div className="bg-white rounded-2xl shadow-2xl w-[540px] max-h-[90vh] flex flex-col border border-gray-100">
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between flex-shrink-0">
          <h2 className="text-sm font-bold text-[#1a2e4a]">Nueva solicitud SIAU</h2>
          <button onClick={onClose} className="text-gray-300 hover:text-gray-500 p-1 rounded-lg hover:bg-gray-100"><X size={15}/></button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {globalMode && (
            <div className="grid grid-cols-2 gap-3 pb-4 border-b border-gray-50">
              <div>
                <L c="Cliente" />
                <select value={selCliente} onChange={e => { setSelCliente(e.target.value); setSelRit('') }}
                  className="w-full text-xs border border-gray-200 rounded-lg px-3 py-2 bg-gray-50 focus:outline-none focus:border-blue-300">
                  <option value="">Seleccionar…</option>
                  {clientes.map(cl => <option key={cl}>{cl}</option>)}
                </select>
              </div>
              <div>
                <L c="Causa (RIT)" />
                <select value={selRit} onChange={e => setSelRit(e.target.value)}
                  disabled={!selCliente}
                  className="w-full text-xs border border-gray-200 rounded-lg px-3 py-2 bg-gray-50 focus:outline-none focus:border-blue-300 disabled:opacity-40">
                  <option value="">Seleccionar…</option>
                  {causasOpts.map(c => <option key={c.id} value={c.rit}>{c.rit}{c.materia ? ` — ${c.materia}` : ''}</option>)}
                </select>
              </div>
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <div>
              <L c="Fecha" />
              <input type="date" value={form.fecha} onChange={e => f('fecha', e.target.value)}
                className="w-full text-xs border border-gray-200 rounded-lg px-3 py-2 bg-gray-50 focus:outline-none focus:border-blue-300" />
            </div>
            <div>
              <L c="Folio" />
              <input type="text" value={form.folio} onChange={e => f('folio', e.target.value)}
                placeholder="00000"
                className="w-full text-xs font-mono border border-gray-200 rounded-lg px-3 py-2 bg-gray-50 focus:outline-none focus:border-blue-300" />
            </div>
            <div>
              <L c="Estado" />
              <input type="text" value={form.estado} onChange={e => f('estado', e.target.value)}
                placeholder="Ej: Pendiente, Respondido…"
                className="w-full text-xs border border-gray-200 rounded-lg px-3 py-2 bg-gray-50 focus:outline-none focus:border-blue-300" />
            </div>
          </div>

          <div>
            <L c="Tipo de solicitud" />
            <select value={form.tipo_solicitud} onChange={e => f('tipo_solicitud', e.target.value)}
              className="w-full text-xs border border-gray-200 rounded-lg px-3 py-2 bg-gray-50 focus:outline-none focus:border-blue-300">
              <option value="">— Seleccionar —</option>
              {TIPO_OPTS.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>

          <div>
            <L c="Solicitud *" />
            <textarea ref={solicitudRef} defaultValue="" rows={3}
              placeholder="Descripción de la solicitud…"
              className="w-full text-xs border border-gray-200 rounded-lg px-3 py-2 bg-gray-50 resize-none focus:outline-none focus:border-blue-300"
              onChange={e => { const filled = !!e.target.value.trim(); if (filled !== solicitudFilled) setSolicitudFilled(filled) }} />
          </div>

          <div>
            <L c="Respuesta" />
            <textarea ref={respuestaRef} defaultValue="" rows={2}
              placeholder="Respuesta recibida…"
              className="w-full text-xs border border-gray-200 rounded-lg px-3 py-2 bg-gray-50 resize-none focus:outline-none focus:border-blue-300" />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <L c="Fecha respuesta" />
              <input type="date" value={form.fecha_respuesta} onChange={e => f('fecha_respuesta', e.target.value)}
                className="w-full text-xs border border-gray-200 rounded-lg px-3 py-2 bg-gray-50 focus:outline-none focus:border-blue-300" />
            </div>
            <div>
              <L c="Nombre documento" />
              <input type="text" value={form.documento_nombre} onChange={e => f('documento_nombre', e.target.value)}
                placeholder="ej: Carpeta investigativa"
                className="w-full text-xs border border-gray-200 rounded-lg px-3 py-2 bg-gray-50 focus:outline-none focus:border-blue-300" />
            </div>
          </div>

          <div>
            <L c="Notas internas" />
            <textarea ref={notasRef} defaultValue="" rows={2}
              placeholder="Notas internas…"
              className="w-full text-xs border border-gray-200 rounded-lg px-3 py-2 bg-gray-50 resize-none focus:outline-none focus:border-blue-300" />
          </div>
        </div>

        {saveError && (
          <div className="px-6 pb-2">
            <p className="text-[11px] text-red-600 bg-red-50 rounded-lg px-3 py-2">⚠ Error: {saveError}</p>
          </div>
        )}

        <div className="px-6 py-3.5 border-t border-gray-100 flex gap-2 bg-gray-50/30 flex-shrink-0">
          <button onClick={onClose} className="flex-1 text-xs text-gray-400 py-2.5 rounded-xl hover:bg-gray-100 font-medium">Cancelar</button>
          <button onClick={handleSave}
            disabled={!solicitudFilled || (globalMode && !causaFinal) || saving}
            className="flex-1 text-xs bg-[#2570BA] text-white py-2.5 rounded-xl hover:bg-[#2570BA]/90 font-semibold disabled:opacity-40 shadow-sm">
            {saving ? 'Guardando…' : 'Guardar'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Registrar respuesta inline ────────────────────────────────────────────────
function RespuestaInline({ registro, onUpdate }) {
  const [open,    setOpen]    = useState(false)
  const [texto,   setTexto]   = useState('')
  const [fecha,   setFecha]   = useState(new Date().toISOString().slice(0, 10))
  const [saving,  setSaving]  = useState(false)

  async function guardar() {
    if (!texto.trim()) return
    setSaving(true)
    await onUpdate(registro.id, { respuesta: texto.trim(), fecha_respuesta: fecha, estado: 'Respondida' })
    setSaving(false)
    setOpen(false)
  }

  if (open) {
    return (
      <div className="space-y-2">
        <textarea rows={3} value={texto} onChange={e => setTexto(e.target.value)} autoFocus
          placeholder="Texto de la respuesta…"
          className="w-full text-[12px] border border-blue-300 rounded-lg px-2.5 py-2 resize-none focus:outline-none bg-white"/>
        <div className="flex items-center gap-2">
          <input type="date" value={fecha} onChange={e => setFecha(e.target.value)}
            className="text-[11px] border border-gray-200 rounded px-2 py-1 focus:outline-none focus:border-blue-300"/>
          <button onClick={guardar} disabled={saving || !texto.trim()}
            className="text-[11px] bg-[#1A2E4A] text-white px-3 py-1 rounded hover:opacity-80 disabled:opacity-40 no-touch-min">
            {saving ? 'Guardando…' : 'Guardar'}
          </button>
          <button onClick={() => setOpen(false)} className="text-[11px] text-gray-400 hover:text-gray-600 no-touch-min">Cancelar</button>
        </div>
      </div>
    )
  }

  return (
    <button onClick={() => setOpen(true)}
      className="w-full border-2 border-dashed border-gray-200 rounded-xl py-3 text-[11px] text-gray-400 hover:border-[#2570BA] hover:text-[#2570BA] transition-colors text-center no-touch-min">
      + Registrar respuesta
    </button>
  )
}

// ── Edición inline de documento_nombre ───────────────────────────────────────
function DocNombreInline({ registro, onUpdate }) {
  const [editing,   setEditing]   = useState(false)
  const [draft,     setDraft]     = useState(registro.documento_nombre || '')
  const [justSaved, setJustSaved] = useState(false)
  useEffect(() => { if (!editing) setDraft(registro.documento_nombre || '') }, [registro.documento_nombre, editing])

  async function commit() {
    setEditing(false)
    const v = draft.trim() || null
    if ((v || '') === (registro.documento_nombre || '')) return
    await onUpdate(registro.id, { documento_nombre: v, tiene_documento: !!v })
    setJustSaved(true)
    setTimeout(() => setJustSaved(false), 1500)
  }

  if (editing) {
    return (
      <div className="flex items-center gap-2">
        <input autoFocus type="text" value={draft} onChange={e => setDraft(e.target.value)}
          onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit() } if (e.key === 'Escape') { setEditing(false); setDraft(registro.documento_nombre || '') } }}
          className="flex-1 text-[12px] border border-blue-300 rounded px-2 py-1 focus:outline-none bg-white"/>
      </div>
    )
  }
  return (
    <div className={`flex items-center gap-1.5 cursor-pointer group rounded px-1 -mx-1 transition-all ${justSaved ? 'ring-1 ring-emerald-400 bg-emerald-50/50' : ''}`}
      onClick={() => setEditing(true)}>
      <span className="text-[11px] text-gray-700 group-hover:text-[#2570BA] transition-colors">
        {registro.documento_nombre || <span className="text-gray-300 italic">— agregar nombre</span>}
      </span>
      <Edit2 size={10} className="text-gray-200 group-hover:text-[#2570BA] transition-colors flex-shrink-0"/>
    </div>
  )
}

// ── Edición inline de drive_url ───────────────────────────────────────────────
function DriveUrlInline({ registro, onUpdate }) {
  const [editing,   setEditing]   = useState(false)
  const [draft,     setDraft]     = useState(registro.drive_url || '')
  const [justSaved, setJustSaved] = useState(false)
  useEffect(() => { if (!editing) setDraft(registro.drive_url || '') }, [registro.drive_url, editing])

  async function commit() {
    setEditing(false)
    const v = draft.trim() || null
    if ((v || '') === (registro.drive_url || '')) return
    await onUpdate(registro.id, { drive_url: v })
    setJustSaved(true)
    setTimeout(() => setJustSaved(false), 1500)
  }

  if (editing) {
    return (
      <div className="flex items-center gap-2">
        <input autoFocus type="url" value={draft} onChange={e => setDraft(e.target.value)}
          onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit() } if (e.key === 'Escape') { setEditing(false); setDraft(registro.drive_url || '') } }}
          placeholder="https://drive.google.com/…"
          className="flex-1 text-[12px] border border-blue-300 rounded px-2 py-1 focus:outline-none bg-white font-mono"/>
      </div>
    )
  }
  return (
    <div className={`flex items-center gap-1.5 cursor-pointer group rounded px-1 -mx-1 transition-all ${justSaved ? 'ring-1 ring-emerald-400 bg-emerald-50/50' : ''}`}
      onClick={() => setEditing(true)}>
      {registro.drive_url
        ? <>
            <a href={registro.drive_url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}
              className="text-[11px] text-[#2570BA] hover:underline">Abrir ↗</a>
            <Edit2 size={10} className="text-gray-200 group-hover:text-[#2570BA] transition-colors flex-shrink-0"/>
          </>
        : <span className="text-[11px] text-gray-300 italic group-hover:text-[#2570BA] transition-colors">— agregar link</span>
      }
    </div>
  )
}

// ── Tabla de solicitudes ──────────────────────────────────────────────────────
export function SolicitudesTable({ grupo, registrosAll, onUpdate, onAdd, onDelete, causasInfo, onBack, clienteNombre, embedded = false }) {
  const registros  = useMemo(() =>
    registrosAll
      .filter(r => embedded || matchCausa(r, grupo, clienteNombre))
      .sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '')),
    [registrosAll, grupo.causa_rit, grupo.causa_ruc, clienteNombre, embedded])

  const [expandedId,      setExpandedId]      = useState(null)
  const [editingId,       setEditingId]       = useState(null)
  const [editDraft,       setEditDraft]       = useState({})
  const [showForm,        setShowForm]        = useState(false)
  const [showCargaMasiva, setShowCargaMasiva] = useState(false)
  const [deleteTarget,    setDeleteTarget]    = useState(null)
  const solicitudEditRef = useRef(null)
  const respuestaEditRef = useRef(null)

  const { widths: siauW, getResizerProps: siauResizer } = useResizableColumns('cols-siau', [90, 75, 155, 250, 250, 90, 110, 150, 130, 45])
  const siauMinWidth = siauW.reduce((s, w) => s + w, 0)

  // Esc closes open form
  useEffect(() => {
    const fn = () => { if (showForm) setShowForm(false) }
    window.addEventListener('modal:close', fn)
    return () => window.removeEventListener('modal:close', fn)
  }, [showForm])

  const handleDelete = async () => {
    if (!deleteTarget) return
    await supabase.from('siau').delete().eq('id', deleteTarget.id)
    onDelete && onDelete(deleteTarget.id)
    setDeleteTarget(null)
  }

  const toggleRow   = (id) => { if (editingId === id) return; setExpandedId(p => p === id ? null : id) }
  const startEdit   = (r, e) => { e.stopPropagation(); setEditingId(r.id); setEditDraft({ ...r }); setExpandedId(null) }
  const cancelEdit  = (e) => { e.stopPropagation(); setEditingId(null) }
  const saveEdit    = async (e) => {
    e.stopPropagation()
    const draft = {
      ...editDraft,
      solicitud: solicitudEditRef.current?.value ?? editDraft.solicitud,
      respuesta: respuestaEditRef.current?.value ?? editDraft.respuesta,
    }
    await onUpdate(editingId, draft)
    setEditingId(null)
  }
  const ed = (k, v) => setEditDraft(p => ({ ...p, [k]: v }))

  return (
    <div className="flex flex-col h-full bg-[#fafafa]">

      {/* Header */}
      {embedded ? (
        <div className="px-6 py-3.5 border-b border-gray-50 flex items-center justify-between flex-shrink-0 bg-white">
          <span className="text-[11px] text-gray-400">{registros.length} solicitud{registros.length !== 1 ? 'es' : ''}</span>
          <div className="flex items-center gap-2">
            <button onClick={() => setShowCargaMasiva(true)}
              className="flex items-center gap-1.5 text-xs font-medium text-gray-500 px-3 py-2 rounded-xl border border-gray-200 hover:bg-gray-50 transition-colors">
              <Table2 size={13}/> Carga masiva
            </button>
            <button onClick={() => setShowForm(true)} data-cmd-n
              className="flex items-center gap-1.5 text-xs font-semibold bg-[#2570BA] text-white px-3.5 py-2 rounded-xl hover:bg-[#2570BA]/90 transition-colors shadow-sm">
              <Plus size={13}/> Nueva solicitud
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-white border-b border-gray-100 px-6 py-4 flex-shrink-0">
          {/* Breadcrumb */}
          <nav className="flex items-center gap-1.5 text-[11px] text-gray-400 mb-3">
            <button onClick={() => onBack('clientes')} className="hover:text-[#1a2e4a] font-medium transition-colors">Clientes</button>
            <ChevronRight size={10} className="text-gray-300"/>
            <button onClick={() => onBack('causas')} className="hover:text-[#1a2e4a] font-medium transition-colors truncate max-w-[160px]">{clienteNombre}</button>
            <ChevronRight size={10} className="text-gray-300"/>
            <CausaIdentChip causa_rit={grupo.causa_rit} causa_ruc={grupo.causa_ruc} size="sm"/>
          </nav>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <button onClick={() => onBack('causas')}
                className="flex items-center gap-1.5 text-xs font-medium text-gray-400 hover:text-[#1a2e4a] transition-colors">
                <ArrowLeft size={13}/> Volver
              </button>
              <div className="w-px h-4 bg-gray-200"/>
              <div>
                <div className="flex items-center gap-2">
                  <CausaIdentChip causa_rit={grupo.causa_rit} causa_ruc={grupo.causa_ruc}/>
                </div>
                {grupo.causaInfo?.materia && <p className="text-[11px] text-gray-400 mt-0.5">{grupo.causaInfo.materia}</p>}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-[11px] text-gray-400">{registros.length} solicitud{registros.length !== 1 ? 'es' : ''}</span>
              <button onClick={() => setShowCargaMasiva(true)}
                className="flex items-center gap-1.5 text-xs font-medium text-gray-500 px-3 py-2 rounded-xl border border-gray-200 hover:bg-gray-50 transition-colors">
                <Table2 size={13}/> Carga masiva
              </button>
              <button onClick={() => setShowForm(true)}
                className="flex items-center gap-1.5 text-xs font-semibold bg-[#2570BA] text-white px-3.5 py-2 rounded-xl hover:bg-[#2570BA]/90 transition-colors shadow-sm">
                <Plus size={13}/> Nueva solicitud
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Table / Cards */}
      <div className="flex-1 overflow-auto">
        {registros.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full py-20 text-center">
            <FileText size={32} className="text-gray-200 mb-3"/>
            <p className="text-sm text-gray-400 font-medium">Sin solicitudes registradas</p>
            <button onClick={() => setShowForm(true)} className="mt-3 text-xs text-[#2570ba] hover:underline font-medium">
              + Agregar primera solicitud
            </button>
          </div>
        ) : embedded ? (
          /* ── Card list for embedded mode — formato medio permanente ── */
          <div className="divide-y divide-gray-100">
            {registros.map(r => {
              const isEditing  = editingId === r.id
              const isExpanded = expandedId === r.id
              const dias = r.fecha ? Math.floor((Date.now() - new Date(r.fecha+'T00:00:00').getTime()) / 86400000) : null
              const urgente = dias !== null && dias > 30 && !r.respuesta
              const diasResp = (r.fecha && r.fecha_respuesta)
                ? Math.max(0, Math.floor((new Date(r.fecha_respuesta+'T00:00:00').getTime() - new Date(r.fecha+'T00:00:00').getTime()) / 86400000))
                : null

              function copiar() {
                const fechaFmt = r.fecha ? r.fecha.split('-').reverse().join('-') : '—'
                const respFmt  = r.respuesta
                  ? r.respuesta
                  : `Sin respuesta — ${dias !== null ? dias + ' días' : '—'}`
                navigator.clipboard.writeText(
                  `Fecha: ${fechaFmt}\nFolio: ${r.folio || '—'}\nSolicitud: ${r.solicitud || '—'}\nRespuesta: ${respFmt}`
                )
              }

              return (
                <div key={r.id}
                  className={`last:border-0 transition-colors ${isExpanded || isEditing ? 'border-l-[3px] border-l-[#2570BA]' : 'border-l-[3px] border-l-transparent'}`}>

                  {/* Formato medio — siempre visible, excepto cuando se edita */}
                  {!isEditing && (
                    <div
                      onClick={() => toggleRow(r.id)}
                      className="px-5 py-3.5 cursor-pointer hover:bg-gray-50/70 group transition-colors">

                      {/* Línea 1: fecha · folio · tipo · estado */}
                      <div className="flex items-center gap-2 mb-1.5">
                        <span className="text-[11px] text-gray-500 font-medium w-[76px] flex-shrink-0 tabular-nums">{fmtFecha(r.fecha)}</span>
                        <div className="flex items-center gap-1 flex-shrink-0">
                          <span className="text-[11px] font-mono font-semibold text-gray-700 bg-gray-100 px-1.5 py-0.5 rounded">{r.folio || '—'}</span>
                          {r.folio && (
                            <button
                              onClick={e => { e.stopPropagation(); navigator.clipboard.writeText(r.folio) }}
                              className="p-0.5 text-gray-300 hover:text-[#2570BA] transition-colors opacity-0 group-hover:opacity-100"
                              title="Copiar folio">
                              <ClipboardCopy size={9}/>
                            </button>
                          )}
                        </div>
                        {r.tipo_solicitud && (
                          <span className="text-[9px] font-bold text-[#64748b] uppercase tracking-wider flex-1 truncate">{r.tipo_solicitud}</span>
                        )}
                        <div className="ml-auto flex items-center gap-1.5 flex-shrink-0">
                          <EstadoBadge estado={r.estado || 'Pendiente'}/>
                          <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-all">
                            <button onClick={e => startEdit(r, e)}
                              className="p-1 rounded text-gray-300 hover:text-blue-500 hover:bg-blue-50 transition-colors">
                              <Edit2 size={10}/>
                            </button>
                            <button onClick={e => { e.stopPropagation(); setDeleteTarget({ id: r.id, name: `la solicitud del ${fmtFecha(r.fecha)}` }) }}
                              className="p-1 rounded text-gray-300 hover:text-red-400 hover:bg-red-50 transition-colors">
                              <Trash2 size={10}/>
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Línea 2: solicitud truncada */}
                      <p className="text-[11px] text-[#37444F] line-clamp-2 leading-relaxed">
                        {r.solicitud || '—'}
                      </p>

                      {/* Línea 3: respuesta o sin respuesta — separada visualmente */}
                      <div className="mt-1.5 pt-1.5 border-t border-gray-100">
                        <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wider block mb-0.5">Respuesta</span>
                        {r.respuesta ? (
                          <p className="text-[11px] text-gray-400 line-clamp-2 leading-relaxed">{r.respuesta}</p>
                        ) : (
                          <p className={`text-[11px] font-medium ${urgente ? 'text-red-600 font-semibold' : 'text-red-400'}`}>
                            {urgente ? '⚠ ' : ''}Sin respuesta · {dias !== null ? `${dias}d` : '—'}
                          </p>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Detalle expandido o formulario de edición */}
                  {(isExpanded || isEditing) && (
                  <div className="px-5 pb-5">
                  {isEditing ? (
                    <div className="rounded-2xl border border-blue-200 bg-blue-50/30 p-5 space-y-4">
                      <div className="grid grid-cols-3 gap-3">
                        <div>
                          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Fecha</p>
                          <input type="date" value={editDraft.fecha||''} onChange={e=>ed('fecha',e.target.value)}
                            className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 w-full focus:outline-none focus:border-blue-300 bg-white"/>
                        </div>
                        <div>
                          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Folio</p>
                          <input type="text" value={editDraft.folio||''} onChange={e=>ed('folio',e.target.value)} placeholder="folio"
                            className="text-xs font-mono border border-gray-200 rounded-lg px-2 py-1.5 w-full focus:outline-none focus:border-blue-300 bg-white"/>
                        </div>
                        <div>
                          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Estado</p>
                          <input type="text" value={editDraft.estado||''} onChange={e=>ed('estado',e.target.value)}
                            className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 w-full focus:outline-none focus:border-blue-300 bg-white"/>
                        </div>
                      </div>
                      <div>
                        <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Tipo de solicitud</p>
                        <select value={editDraft.tipo_solicitud||''} onChange={e=>ed('tipo_solicitud',e.target.value)}
                          className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 w-full focus:outline-none focus:border-blue-300 bg-white">
                          <option value="">— Seleccionar —</option>
                          {TIPO_OPTS.map(t => <option key={t} value={t}>{t}</option>)}
                        </select>
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Solicitud completa</p>
                          <textarea ref={solicitudEditRef} defaultValue={editDraft.solicitud||''} rows={4}
                            className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 w-full resize-none focus:outline-none focus:border-blue-300 bg-white"/>
                        </div>
                        <div>
                          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Respuesta</p>
                          <textarea ref={respuestaEditRef} defaultValue={editDraft.respuesta||''} rows={4}
                            className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 w-full resize-none focus:outline-none focus:border-blue-300 bg-white"/>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Fecha respuesta</p>
                          <input type="date" value={editDraft.fecha_respuesta||''} onChange={e=>ed('fecha_respuesta',e.target.value)}
                            className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 w-full focus:outline-none focus:border-blue-300 bg-white"/>
                        </div>
                        <div>
                          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Documento</p>
                          <input type="text" value={editDraft.documento_nombre||''} onChange={e=>ed('documento_nombre',e.target.value)}
                            className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 w-full focus:outline-none focus:border-blue-300 bg-white"/>
                        </div>
                      </div>
                      <div>
                        <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Notas internas</p>
                        <input type="text" value={editDraft.notas||''} onChange={e=>ed('notas',e.target.value)}
                          className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 w-full focus:outline-none focus:border-blue-300 bg-white"/>
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <button onClick={saveEdit} className="flex items-center gap-1 text-xs bg-emerald-600 text-white px-3 py-1.5 rounded-lg hover:bg-emerald-700 transition-colors">
                          <Check size={11}/> Guardar
                        </button>
                        <button onClick={cancelEdit} className="text-xs text-gray-400 hover:text-gray-600 px-2 py-1.5">Cancelar</button>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-[#1a2e4a]/8 bg-[#1a2e4a]/[0.025] p-5">
                      {/* Dos columnas */}
                      <div className="grid grid-cols-2 gap-5 mb-4">
                        {/* Izquierda: solicitud completa */}
                        <div>
                          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">Solicitud completa</p>
                          <p className="text-[12px] text-gray-700 leading-relaxed whitespace-pre-wrap">{r.solicitud || '—'}</p>
                          {r.fecha && (
                            <p className="text-[10px] text-gray-400 mt-2">
                              Enviada: {fmtFecha(r.fecha)}
                              {!r.respuesta && (
                                <span className={`ml-2 font-semibold ${urgente ? 'text-red-600' : dias > 15 ? 'text-red-400' : 'text-gray-400'}`}>
                                  · {dias} días sin respuesta
                                </span>
                              )}
                              {r.respuesta && diasResp !== null && (
                                <span className="ml-2 text-emerald-600 font-semibold">
                                  · Respondida en {diasResp}d
                                </span>
                              )}
                            </p>
                          )}
                        </div>
                        {/* Derecha: respuesta */}
                        <div>
                          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">Respuesta</p>
                          {r.respuesta ? (
                            <div className="border-l-2 border-l-emerald-400 pl-3">
                              <p className="text-[12px] text-gray-600 leading-relaxed whitespace-pre-wrap">{r.respuesta}</p>
                              {r.fecha_respuesta && (
                                <p className="text-[10px] text-gray-400 mt-1.5">
                                  Recibida: {fmtFecha(r.fecha_respuesta)}
                                  {diasResp !== null && <span className="ml-1.5 text-emerald-600 font-semibold">· {diasResp} días</span>}
                                </p>
                              )}
                            </div>
                          ) : (
                            <div className="border-2 border-dashed border-gray-200 rounded-xl p-3">
                              <p className={`text-[11px] font-medium mb-2 ${urgente ? 'text-red-600 font-semibold' : 'text-red-400'}`}>
                                {urgente ? '⚠ ' : ''}Sin respuesta · {dias !== null ? `${dias} días` : '—'}
                              </p>
                              <RespuestaInline registro={r} onUpdate={onUpdate}/>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Fila horizontal: documento · drive · notas */}
                      <div className="flex items-start gap-5 pt-3.5 border-t border-[#1a2e4a]/8 flex-wrap">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wider flex-shrink-0">Documento</span>
                          <DocNombreInline registro={r} onUpdate={onUpdate}/>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wider flex-shrink-0">Drive</span>
                          <DriveUrlInline registro={r} onUpdate={onUpdate}/>
                        </div>
                        {r.notas && (
                          <div className="flex items-baseline gap-1.5 flex-1 min-w-0">
                            <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wider flex-shrink-0">Notas</span>
                            <span className="text-[11px] text-gray-500 truncate">{r.notas}</span>
                          </div>
                        )}
                      </div>

                      {/* Copiar + editar/eliminar */}
                      <div className="flex items-center justify-between mt-3">
                        <button onClick={copiar}
                          className="flex items-center gap-1.5 text-[10px] text-gray-400 hover:text-[#2570BA] transition-colors">
                          <ClipboardCopy size={11}/> ⧉ Copiar solicitud completa
                        </button>
                        <div className="flex items-center gap-1">
                          <button onClick={e => startEdit(r, e)}
                            className="p-1.5 rounded-lg text-gray-300 hover:text-blue-500 hover:bg-blue-50 transition-colors">
                            <Edit2 size={11}/>
                          </button>
                          <button onClick={e => { e.stopPropagation(); setDeleteTarget({ id: r.id, name: `la solicitud del ${fmtFecha(r.fecha)}` }) }}
                            className="p-1.5 rounded-lg text-gray-300 hover:text-red-400 hover:bg-red-50 transition-colors">
                            <Trash2 size={11}/>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                  </div>
                  )}
                </div>
              )
            })}
          </div>
        ) : (
          <table className="siau-table text-left border-collapse" style={{ minWidth: siauMinWidth }}>
            <colgroup>
              <col style={{ width: siauW[0] }} />
              <col style={{ width: siauW[1] }} />
              <col style={{ width: siauW[2] }} />
              <col style={{ width: siauW[3] }} />
              <col style={{ width: siauW[4] }} />
              <col style={{ width: siauW[5] }} />
              <col style={{ width: siauW[6] }} />
              <col style={{ width: siauW[7] }} />
              <col style={{ width: siauW[8] }} />
              <col style={{ width: siauW[9] }} />
            </colgroup>
            <thead className="sticky top-0 z-10 bg-white border-b border-gray-100 shadow-[0_1px_0_#f3f4f6]">
              <tr>
                {['Fecha','Folio','Tipo solicitud','Solicitud','Respuesta','F. Respuesta','Documentos','Notas','Estado'].map((col, i) => (
                  <th key={col} className="px-3 py-2.5 text-[10px] font-bold text-gray-400 uppercase tracking-wider whitespace-nowrap first:pl-6 relative select-none">
                    {col}
                    <div {...siauResizer(i)} className="absolute right-0 top-0 h-full w-3 cursor-col-resize flex items-center justify-center z-10" onClick={e=>e.stopPropagation()}>
                      <div className="w-px h-4 bg-[#2570ba]/30 opacity-0 hover:opacity-100 transition-opacity" />
                    </div>
                  </th>
                ))}
                <th className="px-3 py-2.5 last:pr-4" />
              </tr>
            </thead>
            <tbody>
              {registros.map((r, idx) => {
                const isExpanded = expandedId === r.id
                const isEditing  = editingId  === r.id
                const altRow     = idx % 2 === 1

                return (
                  <>
                    <tr key={r.id}
                      onClick={() => !isEditing && toggleRow(r.id)}
                      onDoubleClick={e => !isEditing && startEdit(r, e)}
                      className={`border-b border-gray-50 transition-colors group ${
                        isEditing  ? 'bg-blue-50/30 border-l-2 border-l-blue-300' :
                        isExpanded ? 'bg-[#1a2e4a]/[0.03]' :
                        altRow     ? 'bg-gray-50/60 hover:bg-gray-100/60' :
                        'bg-white hover:bg-gray-50'
                      } ${!isEditing ? 'cursor-pointer' : ''}`}>

                      {isEditing ? (
                        <>
                          <td className="px-3 py-2 first:pl-6">
                            <input type="date" value={editDraft.fecha||''} onChange={e=>ed('fecha',e.target.value)}
                              onClick={e=>e.stopPropagation()}
                              className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 w-32 focus:outline-none focus:border-blue-300 bg-white"/>
                          </td>
                          <td className="px-3 py-2">
                            <input type="text" value={editDraft.folio||''} onChange={e=>ed('folio',e.target.value)}
                              onClick={e=>e.stopPropagation()} placeholder="folio"
                              className="text-xs font-mono border border-gray-200 rounded-lg px-2 py-1.5 w-24 focus:outline-none focus:border-blue-300 bg-white"/>
                          </td>
                          <td className="px-3 py-2">
                            <select value={editDraft.tipo_solicitud||''} onChange={e=>ed('tipo_solicitud',e.target.value)}
                              onClick={e=>e.stopPropagation()}
                              className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 focus:outline-none focus:border-blue-300 bg-white max-w-[180px]">
                              <option value="">— Tipo —</option>
                              {TIPO_OPTS.map(t => <option key={t} value={t}>{t}</option>)}
                            </select>
                          </td>
                          <td className="px-3 py-2">
                            <textarea ref={solicitudEditRef} defaultValue={editDraft.solicitud||''}
                              onClick={e=>e.stopPropagation()} rows={2}
                              className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 w-full resize-none focus:outline-none focus:border-blue-300 bg-white min-w-[160px]"/>
                          </td>
                          <td className="px-3 py-2">
                            <textarea ref={respuestaEditRef} defaultValue={editDraft.respuesta||''}
                              onClick={e=>e.stopPropagation()} rows={2}
                              className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 w-full resize-none focus:outline-none focus:border-blue-300 bg-white min-w-[160px]"/>
                          </td>
                          <td className="px-3 py-2">
                            <input type="date" value={editDraft.fecha_respuesta||''} onChange={e=>ed('fecha_respuesta',e.target.value)}
                              onClick={e=>e.stopPropagation()}
                              className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 w-32 focus:outline-none focus:border-blue-300 bg-white"/>
                          </td>
                          <td className="px-3 py-2">
                            <input type="text" value={editDraft.documento_nombre||''} onChange={e=>ed('documento_nombre',e.target.value)}
                              onClick={e=>e.stopPropagation()}
                              className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 w-24 focus:outline-none focus:border-blue-300 bg-white"/>
                          </td>
                          <td className="px-3 py-2">
                            <input type="text" value={editDraft.notas||''} onChange={e=>ed('notas',e.target.value)}
                              onClick={e=>e.stopPropagation()}
                              className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 w-full focus:outline-none focus:border-blue-300 bg-white min-w-[120px]"/>
                          </td>
                          <td className="px-3 py-2">
                            <input type="text" value={editDraft.estado||''} onChange={e=>ed('estado',e.target.value)}
                              onClick={e=>e.stopPropagation()}
                              placeholder="Estado…"
                              className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:border-blue-300 w-32" />
                          </td>
                          <td className="px-3 py-2 pr-4">
                            <div className="flex items-center gap-1" onClick={e=>e.stopPropagation()}>
                              <button onClick={saveEdit} className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600 hover:bg-emerald-100 transition-colors"><Check size={11}/></button>
                              <button onClick={cancelEdit} className="p-1.5 rounded-lg text-gray-300 hover:text-gray-500 hover:bg-gray-100 transition-colors"><X size={11}/></button>
                            </div>
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="px-3 py-3 first:pl-6 whitespace-nowrap">
                            <span className="text-[11px] text-gray-500">{fmtFecha(r.fecha)}</span>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <span className="text-[11px] font-mono font-semibold text-gray-700 bg-gray-100 px-1.5 py-0.5 rounded">{r.folio || '—'}</span>
                          </td>
                          <td className="px-3 py-3">
                            <TipoBadge tipo={r.tipo_solicitud}/>
                          </td>
                          <td className="px-3 py-3">
                            <p className={`text-xs text-gray-700 leading-relaxed ${isExpanded ? '' : 'line-clamp-2'}`}>
                              {r.solicitud || '—'}
                            </p>
                          </td>
                          <td className="px-3 py-3">
                            {r.respuesta ? (
                              <p className={`text-xs text-gray-500 leading-relaxed ${isExpanded ? '' : 'line-clamp-2'}`}>
                                {r.respuesta}
                              </p>
                            ) : (
                              <span className={`text-[10px] font-semibold tabular-nums flex items-center gap-0.5 ${
                                (() => { const d = r.fecha ? Math.floor((Date.now()-new Date(r.fecha+'T00:00:00').getTime())/86400000) : null; return d !== null && d > 15 ? 'text-red-500' : 'text-gray-300' })()
                              }`}>
                                <Clock size={9}/>
                                {r.fecha ? `${Math.floor((Date.now()-new Date(r.fecha+'T00:00:00').getTime())/86400000)}d` : '—'}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <span className="text-[11px] text-gray-500">{fmtFechaCorta(r.fecha_respuesta)}</span>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            {r.documento_nombre ? (
                              r.drive_url
                                ? <a href={r.drive_url} target="_blank" rel="noreferrer"
                                    className="text-[11px] text-[#2570BA] hover:underline flex items-center gap-1">
                                    {r.documento_nombre} ↗
                                  </a>
                                : <span className="text-[11px] text-gray-600">{r.documento_nombre}</span>
                            ) : (
                              <span className="text-[11px] text-gray-300">—</span>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <p className="text-[11px] text-gray-400 line-clamp-2">{r.notas || '—'}</p>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <EstadoBadge estado={r.estado || 'Pendiente'}/>
                          </td>
                          <td className="px-3 py-3 pr-4">
                            <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-all">
                              <button onClick={e => startEdit(r, e)}
                                className="p-1.5 rounded-lg text-gray-300 hover:text-blue-500 hover:bg-blue-50 transition-colors">
                                <Edit2 size={11}/>
                              </button>
                              <button onClick={e => { e.stopPropagation(); setDeleteTarget({ id: r.id, name: `la solicitud del ${fmtFecha(r.fecha)}` }) }}
                                className="p-1.5 rounded-lg text-gray-300 hover:text-red-400 hover:bg-red-50 transition-colors">
                                <Trash2 size={11}/>
                              </button>
                            </div>
                          </td>
                        </>
                      )}
                    </tr>

                    {/* Expanded detail row */}
                    {isExpanded && !isEditing && (
                      <tr key={`${r.id}_exp`} className={altRow ? 'bg-gray-50/60' : 'bg-white'}>
                        <td colSpan={10} className="px-6 pb-5 pt-1">
                          <div className="rounded-2xl border border-[#1a2e4a]/8 bg-[#1a2e4a]/[0.025] p-5 grid grid-cols-2 gap-5">
                            <div>
                              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">Solicitud completa</p>
                              <p className="text-[12px] text-gray-700 leading-relaxed whitespace-pre-wrap">{r.solicitud || '—'}</p>
                              {r.fecha && (
                                <p className="text-[10px] text-gray-400 mt-2">
                                  Enviada: {fmtFecha(r.fecha)}
                                  {!r.respuesta && (
                                    <span className={`ml-2 font-semibold ${Math.floor((Date.now()-new Date(r.fecha+'T00:00:00').getTime())/86400000) > 15 ? 'text-red-500' : 'text-gray-400'}`}>
                                      · {Math.floor((Date.now()-new Date(r.fecha+'T00:00:00').getTime())/86400000)} días sin respuesta
                                    </span>
                                  )}
                                  {r.respuesta && r.fecha_respuesta && (
                                    <span className="ml-2 text-emerald-600 font-semibold">
                                      · Respondida en {Math.max(0, Math.floor((new Date(r.fecha_respuesta+'T00:00:00').getTime()-new Date(r.fecha+'T00:00:00').getTime())/86400000))}d
                                    </span>
                                  )}
                                </p>
                              )}
                            </div>
                            <div>
                              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">Respuesta</p>
                              {r.respuesta ? (
                                <p className="text-[12px] text-gray-600 leading-relaxed whitespace-pre-wrap">{r.respuesta}</p>
                              ) : (
                                <RespuestaInline registro={r} onUpdate={onUpdate}/>
                              )}
                              <div className="mt-3 pt-3 border-t border-[#1a2e4a]/10 space-y-2">
                                <DocNombreInline registro={r} onUpdate={onUpdate}/>
                                <DriveUrlInline registro={r} onUpdate={onUpdate}/>
                              </div>
                              {r.notas && (
                                <div className="mt-3 pt-3 border-t border-[#1a2e4a]/10">
                                  <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1.5">Notas internas</p>
                                  <p className="text-[12px] text-gray-500 leading-relaxed">{r.notas}</p>
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {showForm && (
        <FormNuevaSolicitud
          causa={grupo.causaInfo
            ? { ...grupo.causaInfo, rit: grupo.causa_rit, ruc: grupo.causa_ruc }
            : { rit: grupo.causa_rit, ruc: grupo.causa_ruc, cliente_nombre: clienteNombre, id: null, cliente_id: null }}
          causasInfo={causasInfo}
          globalMode={false}
          onSave={onAdd}
          onClose={() => setShowForm(false)}
        />
      )}

      <ConfirmDeleteModal
        open={!!deleteTarget}
        title={deleteTarget?.name}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      {showCargaMasiva && (
        <CargaMasivaModal
          modulo="siau"
          causaObj={{
            rit:            grupo.causaInfo?.rit   || grupo.causa_rit,
            ruc:            grupo.causaInfo?.ruc   || null,
            cliente_nombre: clienteNombre,
            id:             grupo.causaInfo?.id    || null,
            cliente_id:     grupo.causaInfo?.cliente_id || null,
            materia:        grupo.causaInfo?.materia || '',
          }}
          onClose={() => setShowCargaMasiva(false)}
          onSuccess={rows => rows.forEach(r => onAdd(mapRow(r)))}
        />
      )}
    </div>
  )
}

// ── CausaGroupRow: one row per causa, lazy-loads records on expand ────────────
function CausaGroupRow({ causa, metaRows, records, isLoading, isExpanded, onToggle, onUpdate, onAdd, onDelete, allCausas, onOpenCausa }) {
  const meta  = useMemo(() => metaRows.filter(m => m.causa_id === causa.id), [metaRows, causa.id])
  const total = meta.length
  const pend  = meta.filter(m => m.estado === 'Pendiente').length
  const urg   = meta.filter(m => m.estado === 'Urgente').length
  const ini   = (causa.cliente_nombre || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase()

  const grupo = useMemo(() => ({
    causa_rit:      causa.rit || null,
    causa_ruc:      causa.ruc || null,
    causa_key:      causa.id,
    causaInfo:      causa,
    cliente_nombre: causa.cliente_nombre || '',
  }), [causa])

  const localOnAdd = useCallback((newReg) => onAdd(causa.id, newReg), [causa.id, onAdd])

  return (
    <div className={`border border-gray-100 rounded-2xl overflow-hidden transition-shadow ${isExpanded ? 'shadow-sm' : ''}`}>
      <button onClick={() => onToggle(causa.id)}
        className={`w-full flex items-center gap-3 px-5 py-3.5 text-left transition-colors ${isExpanded ? 'bg-[#1a2e4a]/[0.04]' : 'bg-white hover:bg-gray-50'}`}>
        <div className="w-9 h-9 rounded-full flex items-center justify-center text-white text-[11px] font-bold bg-[#2570BA] flex-shrink-0 select-none">{ini}</div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[12px] text-gray-400 font-medium uppercase">{causa.cliente_nombre}</span>
            <CausaIdentChip rit={causa.rit} ruc={causa.ruc} size="sm" />
          </div>
          {causa.materia && <p className="text-[11px] text-gray-400 mt-0.5 truncate">{causa.materia}</p>}
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {urg  > 0 && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-100">{urg} urg.</span>}
          {pend > 0 && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-100">{pend} pend.</span>}
          <span className="text-[11px] text-gray-400 tabular-nums">{total} sol.</span>
          <button onDoubleClick={e => e.stopPropagation()}
            onClick={e => { e.stopPropagation(); onOpenCausa?.(causa) }}
            className="text-[10px] text-gray-300 hover:text-[#2570BA] transition-colors px-1">
            ↗
          </button>
          <ChevronDown size={15} className={`text-gray-400 transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`} />
        </div>
      </button>

      {isExpanded && (
        <div className="border-t border-gray-100">
          {isLoading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 size={18} className="animate-spin text-gray-300" />
            </div>
          ) : (
            <SolicitudesTable
              grupo={grupo}
              registrosAll={records}
              onUpdate={onUpdate}
              onAdd={localOnAdd}
              onDelete={onDelete}
              causasInfo={allCausas}
              onBack={() => {}}
              clienteNombre={causa.cliente_nombre || ''}
              embedded
            />
          )}
        </div>
      )}
    </div>
  )
}

// ── Bandeja: respuestas SIAU llegadas por Gmail sin causa ─────────────────────
function BandejaSinVincular({ allCausas, onVinculada }) {
  const [filas,   setFilas]   = useState([])
  const [open,    setOpen]    = useState(true)
  const [sel,     setSel]     = useState({})      // {siauId: causaId}
  const [saving,  setSaving]  = useState(null)
  const [err,     setErr]     = useState(null)

  useEffect(() => {
    supabase.from('siau').select('*')
      .is('causa_id', null).eq('origen', 'Gmail auto')
      .order('created_at', { ascending: false })
      .then(({ data }) => setFilas(data || []))
  }, [])

  async function vincular(fila) {
    const causaId = sel[fila.id]
    if (!causaId) return
    setSaving(fila.id); setErr(null)
    const { data, error } = await supabase.functions.invoke('siau-gmail-sync', {
      body: { accion: 'vincular', siau_id: fila.id, causa_id: causaId },
    })
    setSaving(null)
    if (error || data?.error) { setErr(data?.error || error.message); return }
    setFilas(prev => prev.filter(f => f.id !== fila.id))
    onVinculada(causaId, { ...fila, causa_id: causaId })
  }

  if (!filas.length) return null
  const fmt = iso => iso ? iso.split('-').reverse().join('-') : '—'

  return (
    <div className="max-w-3xl mb-5 rounded-xl border border-[#f5d9a8] bg-[#fef3e2] overflow-hidden">
      <button onClick={() => setOpen(v => !v)}
        className="w-full flex items-center gap-2.5 px-4 py-2.5 text-left hover:bg-[#fdebcf] transition-colors">
        <AlertCircle size={14} className="text-[#C8862B] flex-shrink-0"/>
        <span className="text-[13px] font-semibold text-[#8a5a17]">
          SIAU sin vincular ({filas.length}) — llegaron por Gmail y el RUC no calza con ninguna causa
        </span>
        <ChevronDown size={14} className={`ml-auto text-[#C8862B] transition-transform ${open ? 'rotate-180' : ''}`}/>
      </button>
      {open && (
        <div className="border-t border-[#f5d9a8] divide-y divide-[#f5d9a8] bg-white">
          {err && <p className="px-4 py-2 text-[11px] text-[#C0392B]">⚠ {err}</p>}
          {filas.map(f => (
            <div key={f.id} className="px-4 py-3 space-y-2">
              <div className="flex items-start gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-[12px] font-semibold text-gray-800">
                    {f.tipo_solicitud || 'Solicitud'}
                  </p>
                  <p className="text-[11px] text-gray-500 mt-0.5 flex items-center gap-1.5 flex-wrap">
                    <span>RUC {f.causa_ruc || 'no informado'}</span>
                    <span>· folio {f.folio || 's/n'}</span>
                    <span>· ingreso {fmt(f.fecha)}</span>
                    <span>· respuesta {fmt(f.fecha_respuesta)}</span>
                  </p>
                  {f.notas && <p className="text-[11px] text-[#2570BA] mt-0.5">{f.notas}</p>}
                  {f.respuesta && (
                    <p className="text-[11px] text-gray-600 mt-1 line-clamp-2">{f.respuesta}</p>
                  )}
                </div>
                <EstadoBadge estado={f.estado}/>
              </div>
              <div className="flex items-center gap-2">
                <select value={sel[f.id] || ''}
                  onChange={e => setSel(p => ({ ...p, [f.id]: e.target.value }))}
                  className="flex-1 max-w-md text-[12px] border border-[#E3E7EC] rounded-lg px-2 py-1.5 bg-white outline-none focus:border-[#2570BA]">
                  <option value="">Asignar a causa…</option>
                  {allCausas.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.cliente_nombre || 'Sin cliente'} · {c.ruc ? `RUC ${c.ruc}` : c.rit ? `RIT ${c.rit}` : c.materia || ''}
                    </option>
                  ))}
                </select>
                <button onClick={() => vincular(f)} disabled={!sel[f.id] || saving === f.id}
                  className="flex items-center gap-1 text-[11px] font-semibold bg-[#2570BA] text-white px-3 py-1.5 rounded-lg disabled:opacity-40">
                  {saving === f.id ? <Loader2 size={12} className="animate-spin"/> : <Check size={12}/>}
                  Vincular
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ── Main ──────────────────────────────────────────────────────────────────────
export default function SIAU() {
  const navigate  = useNavigate()
  const { activeCausa, setActiveCausa } = useNavigation()

  const [allCausas,   setAllCausas]   = useState([])
  const [metaRows,    setMetaRows]    = useState([])    // {id, causa_id, estado}
  const [recordsMap,  setRecordsMap]  = useState({})    // {causaId: SIAURow[]}
  const [loadingIds,  setLoadingIds]  = useState(new Set())
  const [cargando,    setCargando]    = useState(true)
  const [showForm,    setShowForm]    = useState(false)
  const [updateError, setUpdateError] = useState(null)
  const [search,      setSearch]      = useState('')

  const loadingRef = useRef(new Set())
  const loadedRef  = useRef(new Set())

  const [fSinResp15,  setFSinResp15]  = useState(false)

  const [expandedIds, setExpandedIds] = useState(() => {
    try { return new Set(JSON.parse(sessionStorage.getItem('siau.expandedIds') || '[]')) }
    catch { return new Set() }
  })

  // ── Mount ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    setCargando(true)
    Promise.all([
      supabase.from('causas')
        .select('id,rit,ruc,materia,area,fiscalia,tribunal,cliente_nombre,cliente_id,estado')
        .in('estado', ['Abierta', 'En tramitación'])
        .order('cliente_nombre'),
      supabase.from('siau').select('id,causa_id,estado,fecha,respuesta').order('fecha', { ascending: false }),
    ]).then(([{ data: cs }, { data: meta }]) => {
      setAllCausas(cs || [])
      setMetaRows((meta || []).filter(m => m.causa_id))
      setCargando(false)
    })
  }, [])

  useEffect(() => {
    const fn = () => { if (showForm) setShowForm(false) }
    window.addEventListener('modal:close', fn)
    return () => window.removeEventListener('modal:close', fn)
  }, [showForm])

  useEffect(() => {
    sessionStorage.setItem('siau.expandedIds', JSON.stringify([...expandedIds]))
  }, [expandedIds])

  // ── Auto-expand desde CausaView ────────────────────────────────────────────
  useEffect(() => {
    if (!activeCausa?.id || !allCausas.length) return
    setExpandedIds(prev => {
      if (prev.has(activeCausa.id)) return prev
      const next = new Set(prev)
      next.add(activeCausa.id)
      return next
    })
    ensureLoaded(activeCausa.id)
  }, [activeCausa?.id, allCausas.length]) // eslint-disable-line

  // ── Lazy load ──────────────────────────────────────────────────────────────
  async function ensureLoaded(causaId) {
    if (loadedRef.current.has(causaId) || loadingRef.current.has(causaId)) return
    loadingRef.current.add(causaId)
    setLoadingIds(prev => new Set([...prev, causaId]))
    const { data } = await supabase.from('siau').select('*')
      .eq('causa_id', causaId).order('fecha', { ascending: false })
    setRecordsMap(prev => ({ ...prev, [causaId]: (data || []).map(mapRow) }))
    loadingRef.current.delete(causaId)
    loadedRef.current.add(causaId)
    setLoadingIds(prev => { const n = new Set(prev); n.delete(causaId); return n })
  }

  function toggleCausa(causaId) {
    setExpandedIds(prev => {
      const next = new Set(prev)
      if (next.has(causaId)) { next.delete(causaId) }
      else { next.add(causaId); ensureLoaded(causaId) }
      return next
    })
  }

  // ── Handlers ───────────────────────────────────────────────────────────────
  const handleUpdate = useCallback(async (id, cambios) => {
    setRecordsMap(prev => {
      const next = {}
      for (const [cid, recs] of Object.entries(prev)) {
        next[cid] = recs.map(r => r.id === id ? { ...r, ...cambios } : r)
      }
      return next
    })
    if ('estado' in cambios) {
      setMetaRows(prev => prev.map(m => m.id === id ? { ...m, estado: cambios.estado } : m))
    }
    const dbCambios = Object.fromEntries(Object.entries(cambios).filter(([k]) => DB_FIELDS.has(k)))
    if (!Object.keys(dbCambios).length) return
    const { error } = await supabase.from('siau').update(dbCambios).eq('id', id)
    if (error) {
      console.error('Error actualizando SIAU:', error.message, error)
      setUpdateError(`No se pudo guardar: ${error.message}`)
      setTimeout(() => setUpdateError(null), 5000)
    }
  }, [])

  const handleAdd = useCallback((causaId, newReg) => {
    setRecordsMap(prev => ({ ...prev, [causaId]: [newReg, ...(prev[causaId] || [])] }))
    setMetaRows(prev => [{ id: newReg.id, causa_id: causaId, estado: newReg.estado }, ...prev])
  }, [])

  // handleAdd for global form (no causaId arg — newReg.causa_id carries it)
  const handleAddGlobal = useCallback((newReg) => {
    const cid = newReg.causa_id
    if (!cid) return
    setRecordsMap(prev => ({ ...prev, [cid]: [newReg, ...(prev[cid] || [])] }))
    setMetaRows(prev => [{ id: newReg.id, causa_id: cid, estado: newReg.estado }, ...prev])
    setExpandedIds(prev => { const n = new Set(prev); n.add(cid); return n })
    loadedRef.current.add(cid)
  }, [])

  // Desde la bandeja "SIAU sin vincular": la fila pasa a su causa
  const handleVinculada = useCallback((causaId, fila) => {
    setMetaRows(prev => [{ id: fila.id, causa_id: causaId, estado: fila.estado, fecha: fila.fecha, respuesta: fila.respuesta }, ...prev])
    loadedRef.current.delete(causaId)
    setRecordsMap(prev => { const n = { ...prev }; delete n[causaId]; return n })
  }, [])

  const handleDeleteReg = useCallback((id) => {
    setRecordsMap(prev => {
      const next = {}
      for (const [cid, recs] of Object.entries(prev)) {
        next[cid] = recs.filter(r => r.id !== id)
      }
      return next
    })
    setMetaRows(prev => prev.filter(m => m.id !== id))
  }, [])

  function handleOpenCausa(causa) {
    if (!causa?.id) return
    setActiveCausa({
      id:             causa.id,
      rit:            causa.rit || null,
      ruc:            causa.ruc || null,
      materia:        causa.materia || '',
      cliente_nombre: causa.cliente_nombre || '',
      cliente_id:     causa.cliente_id || null,
      causa_key:      causa.id,
    })
    navigate('/causas')
  }

  // ── Stats (from meta) ──────────────────────────────────────────────────────
  const stats = useMemo(() => ({
    solicitudes: metaRows.length,
    pendientes:  metaRows.filter(m => m.estado === 'Pendiente').length,
    respondidas: metaRows.filter(m => m.estado === 'Respondida').length,
    urgentes:    metaRows.filter(m => m.estado === 'Urgente').length,
  }), [metaRows])

  // ── Causas con SIAU (filter allCausas to those that have meta records) ─────
  const causaIds = useMemo(() => new Set(metaRows.map(m => m.causa_id).filter(Boolean)), [metaRows])

  const causasConSiau = useMemo(() =>
    allCausas.filter(c => causaIds.has(c.id))
  , [allCausas, causaIds])

  // ── Causas con al menos 1 solicitud sin respuesta y >15 días ──────────────
  const causamasWith15 = useMemo(() => {
    const hoy = Date.now()
    const ids = new Set()
    metaRows.forEach(m => {
      if (m.respuesta) return
      if (!m.fecha) return
      const dias = Math.floor((hoy - new Date(m.fecha + 'T00:00:00').getTime()) / 86400000)
      if (dias > 15) ids.add(m.causa_id)
    })
    return ids
  }, [metaRows])

  const sinRespuesta15Count = causamasWith15.size

  // ── Filter by search ───────────────────────────────────────────────────────
  const causasFiltradas = useMemo(() => {
    let base = causasConSiau
    if (fSinResp15) base = base.filter(c => causamasWith15.has(c.id))
    if (!search.trim()) return base
    const q = search.toLowerCase()
    return base.filter(c =>
      (c.cliente_nombre || '').toLowerCase().includes(q) ||
      (c.rit || '').toLowerCase().includes(q) ||
      (c.ruc || '').toLowerCase().includes(q) ||
      (c.materia || '').toLowerCase().includes(q)
    )
  }, [causasConSiau, search, fSinResp15, causamasWith15])

  // ── A-Z grouping ───────────────────────────────────────────────────────────
  const byLetter = useMemo(() => {
    const map = {}
    causasFiltradas.forEach(c => {
      const l = (c.cliente_nombre || '?').charAt(0).toUpperCase()
      if (!map[l]) map[l] = []
      map[l].push(c)
    })
    return Object.entries(map).sort(([a], [b]) => a.localeCompare(b))
  }, [causasFiltradas])

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col h-full bg-[#fafafa]">
      {updateError && (
        <div className="fixed top-4 right-4 z-50 px-4 py-2.5 bg-red-600 text-white text-[12px] font-medium rounded-xl shadow-lg">
          ⚠ {updateError}
        </div>
      )}

      {/* Header */}
      <div className="bg-white border-b border-gray-100 px-6 py-5 flex-shrink-0">
        <div className="flex items-center justify-between mb-4">
          <h1 className="text-lg font-bold text-[#1a2e4a]">SIAU</h1>
          <button onClick={() => setShowForm(true)}
            className="flex items-center gap-1.5 text-xs font-semibold bg-[#2570BA] text-white px-4 py-2 rounded-xl hover:bg-[#2570BA]/90 transition-colors shadow-sm">
            <Plus size={14}/> Nueva solicitud
          </button>
        </div>

        {!cargando && (
          <div className="grid grid-cols-4 gap-2.5 mb-4">
            {[
              { label: 'Solicitudes',  value: stats.solicitudes, bg: 'bg-gray-50',  ic: 'text-gray-500',  Icon: FileText     },
              { label: 'Pendientes',   value: stats.pendientes,  bg: 'bg-amber-50', ic: 'text-amber-500', Icon: Clock        },
              { label: 'Respondidas',  value: stats.respondidas, bg: 'bg-green-50', ic: 'text-green-500', Icon: CheckCircle2 },
              { label: 'Urgentes',     value: stats.urgentes,    bg: 'bg-red-50',   ic: 'text-red-500',   Icon: AlertCircle  },
            ].map(({ label, value, bg, ic, Icon }) => (
              <div key={label} className="bg-white border border-gray-100 rounded-xl px-4 py-3 flex items-center gap-3">
                <div className={`w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 ${bg}`}>
                  <Icon size={14} className={ic}/>
                </div>
                <div>
                  <p className="text-[22px] font-bold text-gray-900 leading-none tabular-nums">{value}</p>
                  <p className="text-[11px] text-gray-400 mt-0.5 leading-tight">{label}</p>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative max-w-sm flex-1">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-300"/>
            <input value={search} onChange={e => setSearch(e.target.value)}
              placeholder="Buscar cliente, RIT, materia…"
              className="w-full pl-8 pr-3 py-2 text-sm border border-gray-200 rounded-xl outline-none focus:border-[#2570ba] transition-all placeholder:text-gray-300 bg-white"/>
          </div>
          {sinRespuesta15Count > 0 && (
            <button onClick={() => setFSinResp15(f => !f)}
              className={`flex items-center gap-1.5 text-[11px] font-semibold px-3 py-1.5 rounded-xl border whitespace-nowrap transition-all no-touch-min ${
                fSinResp15
                  ? 'bg-red-600 text-white border-red-600'
                  : 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100'
              }`}>
              <Clock size={11}/>
              +15 días sin respuesta ({sinRespuesta15Count})
            </button>
          )}
        </div>
      </div>

      {/* List */}
      <div className="flex-1 overflow-y-auto px-6 py-5 fab-clear">
        {!cargando && <BandejaSinVincular allCausas={allCausas} onVinculada={handleVinculada}/>}
        {cargando ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 size={24} className="animate-spin text-gray-300"/>
          </div>
        ) : byLetter.length === 0 ? (
          <div className="text-center py-20">
            <p className="text-sm text-gray-400">{search ? `Sin resultados para "${search}"` : 'Sin solicitudes SIAU registradas'}</p>
          </div>
        ) : (
          <div className="space-y-6 max-w-3xl">
            {byLetter.map(([letra, causas]) => (
              <div key={letra}>
                <p className="text-[11px] font-bold text-gray-300 uppercase tracking-widest mb-2.5 px-1">{letra}</p>
                <div className="space-y-2">
                  {causas.map(causa => (
                    <CausaGroupRow
                      key={causa.id}
                      causa={causa}
                      metaRows={metaRows}
                      records={recordsMap[causa.id] || []}
                      isLoading={loadingIds.has(causa.id)}
                      isExpanded={expandedIds.has(causa.id)}
                      onToggle={toggleCausa}
                      onUpdate={handleUpdate}
                      onAdd={handleAdd}
                      onDelete={handleDeleteReg}
                      allCausas={allCausas}
                      onOpenCausa={handleOpenCausa}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {showForm && (
        <FormNuevaSolicitud
          causa={null} causasInfo={allCausas} globalMode
          onSave={handleAddGlobal}
          onClose={() => setShowForm(false)}
        />
      )}
    </div>
  )
}
