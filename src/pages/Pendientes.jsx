import { useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { Plus, X, Check, Pencil, ExternalLink, FileText, ArrowRight, CalendarDays, ClipboardList } from 'lucide-react'

// ── Utilidades fecha ──────────────────────────────────────────────────────────
function todayIso() { return new Date().toISOString().slice(0, 10) }
function tomorrowIso() {
  const d = new Date(); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10)
}

// ── Modal conversión a Tarea ──────────────────────────────────────────────────
function ModalTarea({ item, onConfirm, onClose }) {
  const [fecha, setFecha] = useState('')
  const [guardando, setGuardando] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()
    setGuardando(true)
    await onConfirm(item, fecha || null)
    setGuardando(false)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-sm mx-4 p-5 space-y-4" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ClipboardList size={14} className="text-[#2570BA]"/>
            <p className="text-sm font-semibold text-gray-800">Convertir en tarea</p>
          </div>
          <button onClick={onClose} className="text-gray-300 hover:text-gray-500"><X size={15}/></button>
        </div>
        <div className="px-3 py-2.5 bg-gray-50 rounded-lg">
          <p className="text-xs text-gray-700 leading-relaxed">{item.descripcion}</p>
        </div>
        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Fecha de vencimiento (opcional)</label>
            <input type="date" value={fecha} onChange={e => setFecha(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-gray-200 rounded-lg outline-none focus:border-[#2570ba] bg-white"/>
          </div>
          <div className="flex gap-2 pt-1">
            <button type="submit" disabled={guardando}
              className="flex-1 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-50"
              style={{ backgroundColor: '#2570BA' }}>
              {guardando ? 'Creando…' : 'Crear tarea'}
            </button>
            <button type="button" onClick={onClose}
              className="px-4 py-2 text-xs text-gray-500 rounded-lg hover:bg-gray-100">
              Cancelar
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

// ── Modal conversión a Agenda ─────────────────────────────────────────────────
function ModalAgenda({ item, onConfirm, onClose }) {
  const [guardando, setGuardando] = useState(false)

  async function handle(e) {
    e.preventDefault()
    setGuardando(true)
    await onConfirm(item)
    setGuardando(false)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-sm mx-4 p-5 space-y-4" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CalendarDays size={14} className="text-[#1E9E6A]"/>
            <p className="text-sm font-semibold text-gray-800">Pasar a Agenda</p>
          </div>
          <button onClick={onClose} className="text-gray-300 hover:text-gray-500"><X size={15}/></button>
        </div>
        <div className="px-3 py-2.5 bg-gray-50 rounded-lg">
          <p className="text-xs text-gray-700 leading-relaxed">{item.descripcion}</p>
        </div>
        <p className="text-[11px] text-gray-500">
          Se agregará a la lista de pendientes de Agenda. Desde ahí podés asignarle fecha y vincular causa.
        </p>
        <form onSubmit={handle} className="flex gap-2">
          <button type="submit" disabled={guardando}
            className="flex-1 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-50"
            style={{ backgroundColor: '#1E9E6A' }}>
            {guardando ? 'Pasando…' : 'Pasar a Agenda'}
          </button>
          <button type="button" onClick={onClose}
            className="px-4 py-2 text-xs text-gray-500 rounded-lg hover:bg-gray-100">
            Cancelar
          </button>
        </form>
      </div>
    </div>
  )
}

// ── Item de scratch ───────────────────────────────────────────────────────────
function ItemScratch({ item, onListo, onBorrar, onConvertirTarea, onConvertirAgenda, editando, onStartEdit, onSaveEdit }) {
  const [hover, setHover] = useState(false)
  const [editText, setEditText] = useState(item.descripcion)
  const editRef = useRef(null)

  useEffect(() => {
    if (editando) { setEditText(item.descripcion); editRef.current?.focus() }
  }, [editando, item.descripcion])

  function handleKeyDown(e) {
    if (e.key === 'Enter') { e.preventDefault(); onSaveEdit(item.id, editText) }
    if (e.key === 'Escape') onSaveEdit(item.id, item.descripcion)
  }

  return (
    <div
      className={`group flex items-start gap-3 px-4 py-3 rounded-xl border transition-all ${
        item.listo
          ? 'border-gray-100 bg-white opacity-40'
          : hover || editando
            ? 'border-[#2570BA]/20 bg-blue-50/30'
            : 'border-gray-100 bg-white'
      }`}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {/* Texto o input edición */}
      <div className="flex-1 min-w-0 pt-0.5">
        {editando ? (
          <textarea
            ref={editRef}
            value={editText}
            onChange={e => setEditText(e.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={() => onSaveEdit(item.id, editText)}
            rows={2}
            className="w-full text-xs text-gray-800 leading-relaxed bg-transparent outline-none resize-none"
          />
        ) : (
          <p
            className={`text-xs text-gray-800 leading-relaxed cursor-text ${item.listo ? 'line-through text-gray-400' : ''}`}
            onDoubleClick={() => !item.listo && onStartEdit(item.id)}
          >
            {item.descripcion}
          </p>
        )}
        {item.created_at && !editando && (
          <p className="text-[10px] text-gray-300 mt-0.5">
            {new Date(item.created_at).toLocaleDateString('es-CL', { day: '2-digit', month: 'short' })}
          </p>
        )}
      </div>

      {/* Acciones (hover) */}
      <div className={`flex items-center gap-1 flex-shrink-0 transition-opacity ${hover && !item.listo && !editando ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
        {/* Listo */}
        <button
          onClick={() => onListo(item)}
          title="Marcar listo"
          className="flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium text-[#1E9E6A] hover:bg-green-50 transition-colors">
          <Check size={11} strokeWidth={2.5}/> Listo
        </button>
        {/* → Tarea */}
        <button
          onClick={() => onConvertirTarea(item)}
          title="Convertir en tarea"
          className="flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium text-[#2570BA] hover:bg-blue-50 transition-colors">
          <ClipboardList size={11}/> Tarea
        </button>
        {/* → Agenda */}
        <button
          onClick={() => onConvertirAgenda(item)}
          title="Pasar a Agenda"
          className="flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium text-teal-600 hover:bg-teal-50 transition-colors">
          <CalendarDays size={11}/> Agenda
        </button>
        {/* Borrar */}
        <button
          onClick={() => onBorrar(item)}
          title="Borrar"
          className="p-1 rounded text-gray-300 hover:text-red-400 hover:bg-red-50 transition-colors">
          <X size={12}/>
        </button>
      </div>

      {/* Cuando está listo: solo el ícono ✓ */}
      {item.listo && (
        <div className="flex-shrink-0">
          <Check size={13} className="text-[#1E9E6A]" strokeWidth={2.5}/>
        </div>
      )}
    </div>
  )
}

// ── Vista completa (scratchpad) ───────────────────────────────────────────────
export default function Pendientes({ causaId: causaIdProp, causaFija, mostrarEncabezado = true }) {
  const navigate = useNavigate()

  // ── Estado embebido (causas) ────────────────────────────────────────────────
  const [pendientesCausa, setPendientesCausa] = useState([])
  const [cargandoCausa, setCargandoCausa] = useState(true)
  const [modalCausa, setModalCausa] = useState(null)

  // ── Estado scratchpad (página completa) ────────────────────────────────────
  const [items, setItems] = useState([])
  const [cargando, setCargando] = useState(true)
  const [input, setInput] = useState('')
  const [editandoId, setEditandoId] = useState(null)
  const [listoInfo, setListoInfo] = useState(null) // { id, timer }
  const [modal, setModal] = useState(null) // { tipo: 'tarea'|'agenda', item }
  const inputRef = useRef(null)

  // ── Cargar embebido ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!causaIdProp) return
    setCargandoCausa(true)
    supabase.from('pendientes')
      .select('*, causas(id, rit, ruc, cliente_nombre, cliente_id)')
      .eq('causa_id', causaIdProp)
      .order('created_at', { ascending: true })
      .then(({ data }) => {
        setPendientesCausa((data || []).map(p => ({ ...p, _causa: p.causas || null })))
        setCargandoCausa(false)
      })
  }, [causaIdProp])

  // ── Cargar scratchpad ───────────────────────────────────────────────────────
  useEffect(() => {
    if (!mostrarEncabezado) return
    setCargando(true)
    supabase.from('pendientes')
      .select('*')
      .is('causa_id', null)
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        setItems(data || [])
        setCargando(false)
      })
  }, [mostrarEncabezado])

  // ── Agregar item ────────────────────────────────────────────────────────────
  async function handleAdd() {
    const texto = input.trim()
    if (!texto) return
    const { data, error } = await supabase.from('pendientes')
      .insert([{ descripcion: texto, tipo: 'Gestión', asignada_a: 'MT', listo: false }])
      .select()
    if (error) {
      console.error('[pendientes] insert:', error)
      alert('Error al guardar: ' + error.message)
      return
    }
    setInput('')
    if (data?.[0]) setItems(prev => [data[0], ...prev])
    inputRef.current?.focus()
  }

  // ── Listo con undo ──────────────────────────────────────────────────────────
  async function handleListo(item) {
    if (listoInfo) { clearTimeout(listoInfo.timer) }
    setItems(prev => prev.map(x => x.id === item.id ? { ...x, listo: true } : x))
    await supabase.from('pendientes').update({ listo: true }).eq('id', item.id)
    const timer = setTimeout(async () => {
      setItems(prev => prev.filter(x => x.id !== item.id))
      await supabase.from('pendientes').delete().eq('id', item.id)
      setListoInfo(null)
    }, 3000)
    setListoInfo({ id: item.id, timer, item })
  }

  async function handleDeshacer() {
    if (!listoInfo) return
    clearTimeout(listoInfo.timer)
    setItems(prev => prev.map(x => x.id === listoInfo.id ? { ...x, listo: false } : x))
    await supabase.from('pendientes').update({ listo: false }).eq('id', listoInfo.id)
    setListoInfo(null)
  }

  // ── Borrar ──────────────────────────────────────────────────────────────────
  async function handleBorrar(item) {
    setItems(prev => prev.filter(x => x.id !== item.id))
    await supabase.from('pendientes').delete().eq('id', item.id)
  }

  // ── Edición inline ──────────────────────────────────────────────────────────
  async function handleSaveEdit(id, texto) {
    const trimmed = texto.trim()
    setEditandoId(null)
    if (!trimmed) return
    setItems(prev => prev.map(x => x.id === id ? { ...x, descripcion: trimmed } : x))
    await supabase.from('pendientes').update({ descripcion: trimmed }).eq('id', id)
  }

  // ── Convertir a Tarea ───────────────────────────────────────────────────────
  async function handleConvertirTarea(item, fecha) {
    await supabase.from('tareas').insert([{
      titulo: item.descripcion,
      estado: 'Pendiente',
      prioridad: 'Media',
      fecha_vencimiento: fecha || null,
    }])
    setItems(prev => prev.filter(x => x.id !== item.id))
    await supabase.from('pendientes').delete().eq('id', item.id)
    setModal(null)
  }

  // ── Convertir a Agenda ──────────────────────────────────────────────────────
  async function handleConvertirAgenda(item) {
    await supabase.from('agenda_pendientes').insert([{
      texto: item.descripcion,
      resuelto: false,
    }])
    setItems(prev => prev.filter(x => x.id !== item.id))
    await supabase.from('pendientes').delete().eq('id', item.id)
    setModal(null)
  }

  const pendientesActivos = items.filter(x => !x.listo)
  const pendientesListos  = items.filter(x => x.listo)

  // ════════════════════════════════════════════════════════════════════════════
  // Vista embebida en causa (sin cambios respecto a versión anterior)
  // ════════════════════════════════════════════════════════════════════════════
  if (!mostrarEncabezado) {
    return <EmbebidoCausa
      pendientes={pendientesCausa}
      setPendientes={setPendientesCausa}
      cargando={cargandoCausa}
      causaIdProp={causaIdProp}
      causaFija={causaFija}
      navigate={navigate}
    />
  }

  // ════════════════════════════════════════════════════════════════════════════
  // Vista scratchpad (página completa)
  // ════════════════════════════════════════════════════════════════════════════
  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center gap-3 px-6 pt-5 pb-4 border-b border-gray-100 flex-shrink-0">
        <h1 className="text-base font-semibold text-[#1A2E4A]">Pendientes</h1>
        {pendientesActivos.length > 0 && (
          <span className="px-2 py-0.5 bg-[#2570BA] text-white text-[10px] font-semibold rounded-full">
            {pendientesActivos.length}
          </span>
        )}
      </div>

      {/* Input de captura */}
      <div className="px-6 py-4 border-b border-gray-100 flex-shrink-0">
        <div className="flex gap-2">
          <textarea
            ref={inputRef}
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleAdd() }
            }}
            placeholder="Anotar algo… (Enter para guardar, Shift+Enter para nueva línea)"
            rows={2}
            className="flex-1 px-4 py-3 text-sm border border-gray-200 rounded-xl outline-none focus:border-[#2570BA] resize-none placeholder:text-gray-300 leading-relaxed"
            autoFocus
          />
          <button
            onClick={handleAdd}
            disabled={!input.trim()}
            className="flex items-center gap-1.5 px-4 text-xs font-semibold text-white rounded-xl disabled:opacity-40 self-stretch flex-shrink-0 transition-colors"
            style={{ backgroundColor: '#2570BA' }}>
            <Plus size={14}/> Agregar
          </button>
        </div>
        <p className="text-[10px] text-gray-300 mt-1.5 ml-1">
          Doble clic para editar · Hover para ver acciones
        </p>
      </div>

      {/* Lista */}
      <div className="flex-1 overflow-y-auto px-6 py-5">
        {cargando ? (
          <p className="text-xs text-gray-400">Cargando…</p>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <p className="text-sm text-gray-400">Sin pendientes anotados</p>
            <p className="text-xs text-gray-300 mt-1">Escribí arriba para empezar</p>
          </div>
        ) : (
          <div className="space-y-1.5 max-w-2xl">
            {pendientesActivos.map(item => (
              <ItemScratch
                key={item.id}
                item={item}
                onListo={handleListo}
                onBorrar={handleBorrar}
                onConvertirTarea={item => setModal({ tipo: 'tarea', item })}
                onConvertirAgenda={item => setModal({ tipo: 'agenda', item })}
                editando={editandoId === item.id}
                onStartEdit={id => setEditandoId(id)}
                onSaveEdit={handleSaveEdit}
              />
            ))}
            {pendientesListos.length > 0 && (
              <div className="mt-4 space-y-1.5">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-300 mb-2">Listos</p>
                {pendientesListos.map(item => (
                  <ItemScratch
                    key={item.id}
                    item={item}
                    onListo={() => {}}
                    onBorrar={handleBorrar}
                    onConvertirTarea={() => {}}
                    onConvertirAgenda={() => {}}
                    editando={false}
                    onStartEdit={() => {}}
                    onSaveEdit={() => {}}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Toast undo listo */}
      {listoInfo && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-2.5 bg-[#1A2E4A] text-white rounded-xl shadow-lg text-xs">
          <Check size={13} className="text-[#1E9E6A]"/>
          <span>Listo</span>
          <button onClick={handleDeshacer} className="font-semibold text-[#2570BA] hover:text-blue-300 transition-colors">
            Deshacer
          </button>
        </div>
      )}

      {/* Modales de conversión */}
      {modal?.tipo === 'tarea' && (
        <ModalTarea item={modal.item} onConfirm={handleConvertirTarea} onClose={() => setModal(null)}/>
      )}
      {modal?.tipo === 'agenda' && (
        <ModalAgenda item={modal.item} onConfirm={handleConvertirAgenda} onClose={() => setModal(null)}/>
      )}
    </div>
  )
}

// ════════════════════════════════════════════════════════════════════════════
// Vista embebida en causa (igual que antes)
// ════════════════════════════════════════════════════════════════════════════
const TIPOS   = ['Escrito', 'Revisión', 'Gestión', 'Envío', 'Otro']
const ASIGNA  = ['MT', 'AB']
const CHIP_T  = { Escrito: 'bg-blue-50 text-blue-700', Revisión: 'bg-violet-50 text-violet-700', 'Gestión': 'bg-teal-50 text-teal-700', Envío: 'bg-amber-50 text-amber-800', Otro: 'bg-gray-100 text-gray-600' }
const CHIP_A  = { MT: 'bg-orange-50 text-orange-700', AB: 'bg-purple-50 text-purple-700' }
// Alias de columnas reales: asignada_a → asignada (UI), link_drive → drive_url (UI)

function todayStr() { return new Date().toISOString().slice(0, 10) }

function ModalCausa({ initial, causaFija, onSave, onClose }) {
  const [form, setForm] = useState({
    descripcion:  initial?.descripcion  || '',
    tipo:         initial?.tipo         || 'Gestión',
    asignada_a:   initial?.asignada_a   || 'MT',
    fecha_limite: initial?.fecha_limite || '',
    link_drive:   initial?.link_drive   || '',
  })
  const [guardando, setGuardando] = useState(false)
  const ref = useRef(null)
  useEffect(() => { ref.current?.focus() }, [])

  async function handleSubmit(e) {
    e.preventDefault()
    if (!form.descripcion.trim()) return
    setGuardando(true)
    await onSave({ descripcion: form.descripcion.trim(), tipo: form.tipo, asignada_a: form.asignada_a, fecha_limite: form.fecha_limite || null, link_drive: form.link_drive.trim() || null })
    setGuardando(false)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md mx-4 p-5 space-y-4" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold text-gray-800">{initial ? 'Editar pendiente' : 'Nuevo pendiente'}</p>
          <button onClick={onClose} className="text-gray-300 hover:text-gray-500"><X size={15}/></button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Descripción *</label>
            <textarea ref={ref} value={form.descripcion} onChange={e => setForm(f => ({ ...f, descripcion: e.target.value }))}
              rows={3} placeholder="¿Qué hay que hacer?"
              className="w-full px-3 py-2 text-xs border border-gray-200 rounded-lg outline-none focus:border-[#2570ba] resize-none"/>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] text-gray-500 mb-1">Tipo</label>
              <select value={form.tipo} onChange={e => setForm(f => ({ ...f, tipo: e.target.value }))}
                className="w-full px-3 py-2 text-xs border border-gray-200 rounded-lg outline-none focus:border-[#2570ba] bg-white">
                {TIPOS.map(t => <option key={t}>{t}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[10px] text-gray-500 mb-1">Asignada</label>
              <div className="flex gap-2">
                {ASIGNA.map(a => (
                  <button key={a} type="button" onClick={() => setForm(f => ({ ...f, asignada_a: a }))}
                    className={`flex-1 py-2 text-xs font-semibold rounded-lg border transition-colors ${form.asignada_a === a ? (a === 'MT' ? 'bg-orange-500 text-white border-orange-500' : 'bg-purple-600 text-white border-purple-600') : 'border-gray-200 text-gray-500 hover:bg-gray-50'}`}>
                    {a}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Link de Drive</label>
            <input value={form.link_drive} onChange={e => setForm(f => ({ ...f, link_drive: e.target.value }))}
              placeholder="https://docs.google.com/…"
              className="w-full px-3 py-2 text-xs border border-gray-200 rounded-lg outline-none focus:border-[#2570ba]"/>
          </div>
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Fecha límite</label>
            <input type="date" value={form.fecha_limite} onChange={e => setForm(f => ({ ...f, fecha_limite: e.target.value }))}
              className="w-full px-3 py-2 text-xs border border-gray-200 rounded-lg outline-none focus:border-[#2570ba] bg-white"/>
          </div>
          <div className="flex gap-2 pt-1">
            <button type="submit" disabled={!form.descripcion.trim() || guardando}
              className="flex-1 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-50"
              style={{ backgroundColor: '#2570BA' }}>
              {guardando ? 'Guardando…' : initial ? 'Guardar' : 'Crear'}
            </button>
            <button type="button" onClick={onClose} className="px-4 py-2 text-xs text-gray-500 rounded-lg hover:bg-gray-100">
              Cancelar
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

function fechaCL(iso) {
  return iso ? iso.slice(0, 10).split('-').reverse().join('-') : ''
}

function EmbebidoCausa({ pendientes, setPendientes, cargando, causaIdProp, causaFija, navigate }) {
  const [modal, setModal] = useState(null)
  const [expandedId, setExpandedId] = useState(null)

  // Edición inline desde la vista expandida: guarda al instante; si falla, revierte.
  async function updateCampo(p, patch) {
    setPendientes(prev => prev.map(x => x.id === p.id ? { ...x, ...patch } : x))
    const { error } = await supabase.from('pendientes').update(patch).eq('id', p.id)
    if (error) {
      console.error('[pendientes] update:', error.message)
      setPendientes(prev => prev.map(x => x.id === p.id ? p : x))
    }
  }

  async function handleSave(payload) {
    if (causaIdProp && !payload.causa_id) payload.causa_id = causaIdProp
    if (modal === 'nuevo') {
      const { data } = await supabase.from('pendientes').insert([payload]).select('*, causas(id, rit, ruc, cliente_nombre, cliente_id)').single()
      if (data) setPendientes(prev => [...prev, { ...data, _causa: data.causas || null }])
    } else {
      const { data } = await supabase.from('pendientes').update(payload).eq('id', modal.id).select('*, causas(id, rit, ruc, cliente_nombre, cliente_id)').single()
      if (data) setPendientes(prev => prev.map(p => p.id === modal.id ? { ...data, _causa: data.causas || null } : p))
    }
    setModal(null)
  }

  async function handleToggle(p) {
    const listo = !p.listo
    setPendientes(prev => prev.map(x => x.id === p.id ? { ...x, listo } : x))
    await supabase.from('pendientes').update({ listo }).eq('id', p.id)
  }

  if (cargando) return <div className="text-xs text-gray-400 py-4">Cargando…</div>

  const activos = pendientes.filter(p => !p.listo)
  const listos  = pendientes.filter(p => p.listo)
  const today   = todayStr()

  return (
    <div className="space-y-1">
      <div className="flex justify-end mb-3">
        <button onClick={() => setModal('nuevo')}
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white rounded-lg"
          style={{ backgroundColor: '#2570BA' }}>
          <Plus size={12}/> Agregar
        </button>
      </div>

      {activos.map(p => {
        const abierto = expandedId === p.id
        return (
        <div key={p.id}
          className={`border rounded-xl transition-colors ${
            abierto ? 'border-gray-200 border-l-[3px] border-l-[#2570BA] bg-[#F5F6F8]' : 'border-gray-100 bg-white hover:border-gray-200'
          }`}>
          <div
            role="button" tabIndex={0}
            onClick={() => setExpandedId(abierto ? null : p.id)}
            onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) setExpandedId(abierto ? null : p.id) }}
            className="flex items-start gap-3 px-4 py-3 cursor-pointer outline-none"
            title={abierto ? 'Clic para cerrar' : 'Clic para ver el detalle'}>
            <button onClick={e => { e.stopPropagation(); handleToggle(p) }}
              className="mt-0.5 w-4 h-4 flex-shrink-0 rounded border border-gray-300 bg-white flex items-center justify-center hover:border-[#2570BA]">
            </button>
            <div className="flex-1 min-w-0">
              <p className={`text-xs text-gray-800 leading-relaxed ${abierto ? 'font-medium' : 'line-clamp-2'}`}>{p.descripcion}</p>
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${CHIP_T[p.tipo] || 'bg-gray-100 text-gray-600'}`}>{p.tipo}</span>
                <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${CHIP_A[p.asignada_a] || 'bg-gray-100 text-gray-600'}`}>{p.asignada_a}</span>
                {p.fecha_limite && (
                  <span className={`text-[10px] ${p.fecha_limite < today ? 'text-red-500 font-semibold' : 'text-gray-400'}`}>
                    {fechaCL(p.fecha_limite)}
                  </span>
                )}
                {p.link_drive && (
                  <a href={p.link_drive} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-50 text-emerald-700 hover:bg-emerald-100">
                    <FileText size={9}/> Drive <ExternalLink size={8}/>
                  </a>
                )}
              </div>
            </div>
            <button onClick={e => { e.stopPropagation(); setModal(p) }} className="text-gray-300 hover:text-gray-500 mt-0.5">
              <Pencil size={12}/>
            </button>
          </div>

          {abierto && (
            <div className="px-4 pb-4 pt-1 ml-7">
              <div className="grid grid-cols-2 gap-x-6 gap-y-3">
                <div>
                  <label className="block text-[10px] text-gray-500 mb-1">Tipo</label>
                  <select value={p.tipo || 'Gestión'} onChange={e => updateCampo(p, { tipo: e.target.value })}
                    className="w-full px-2 py-1.5 text-xs border border-gray-200 rounded-md outline-none focus:border-[#2570ba] bg-white">
                    {TIPOS.map(t => <option key={t}>{t}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-gray-500 mb-1">Asignada</label>
                  <div className="flex gap-2">
                    {ASIGNA.map(a => (
                      <button key={a} type="button" onClick={() => updateCampo(p, { asignada_a: a })}
                        className={`flex-1 py-1.5 text-xs font-semibold rounded-md border transition-colors ${p.asignada_a === a ? (a === 'MT' ? 'bg-orange-500 text-white border-orange-500' : 'bg-purple-600 text-white border-purple-600') : 'border-gray-200 bg-white text-gray-500 hover:bg-gray-50'}`}>
                        {a}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-[10px] text-gray-500 mb-1">Fecha límite</label>
                  <input type="date" value={p.fecha_limite || ''}
                    onChange={e => updateCampo(p, { fecha_limite: e.target.value || null })}
                    className="w-full px-2 py-1.5 text-xs border border-gray-200 rounded-md outline-none focus:border-[#2570ba] bg-white"/>
                </div>
                <div>
                  <label className="block text-[10px] text-gray-500 mb-1">Creado</label>
                  <p className="py-1.5 text-xs text-gray-600">{fechaCL(p.created_at)}</p>
                </div>
                <div className="col-span-2">
                  <label className="block text-[10px] text-gray-500 mb-1">Link de Drive</label>
                  <input defaultValue={p.link_drive || ''} placeholder="https://docs.google.com/…"
                    onBlur={e => { const v = e.target.value.trim() || null; if (v !== (p.link_drive || null)) updateCampo(p, { link_drive: v }) }}
                    className="w-full px-2 py-1.5 text-xs border border-gray-200 rounded-md outline-none focus:border-[#2570ba] bg-white"/>
                </div>
              </div>
              <div className="border-t border-dashed border-gray-300 mt-3 pt-3">
                <label className="block text-[10px] text-gray-500 mb-1">Descripción</label>
                <textarea defaultValue={p.descripcion} rows={4}
                  onBlur={e => { const v = e.target.value.trim(); if (v && v !== p.descripcion) updateCampo(p, { descripcion: v }) }}
                  className="w-full px-2.5 py-2 text-xs text-gray-700 leading-relaxed border border-gray-200 rounded-md outline-none focus:border-[#2570ba] bg-white resize-y"/>
              </div>
            </div>
          )}
        </div>
        )
      })}

      {listos.map(p => (
        <div key={p.id} className="flex items-start gap-3 px-4 py-3 border border-gray-100 rounded-xl bg-white opacity-50">
          <button onClick={() => handleToggle(p)}
            className="mt-0.5 w-4 h-4 flex-shrink-0 rounded border border-[#1E9E6A] bg-[#1E9E6A] flex items-center justify-center">
            <Check size={10} className="text-white" strokeWidth={3}/>
          </button>
          <p className="text-xs text-gray-400 line-through leading-relaxed flex-1">{p.descripcion}</p>
        </div>
      ))}

      {pendientes.length === 0 && (
        <p className="text-xs text-gray-400 py-4 text-center">Sin pendientes para esta causa</p>
      )}

      {modal && (
        <ModalCausa
          initial={modal === 'nuevo' ? null : { ...modal, _causa: modal._causa }}
          causaFija={causaFija}
          onSave={handleSave}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  )
}
