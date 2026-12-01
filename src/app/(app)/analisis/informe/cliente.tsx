'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'

// Botón "Generar informe": un solo toque (se bloquea mientras se envía) y, si va bien, abre el
// informe en estado "generando".
export function GenerarInforme({ deshabilitado, motivo }: { deshabilitado: boolean; motivo: string | null }) {
  const router = useRouter()
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const enviado = useRef(false) // bloqueo del doble toque (antes de que React repinte)
  async function generar() {
    if (enviado.current) return
    enviado.current = true
    setEnviando(true)
    setError(null)
    const r = await fetch('/api/informe', { method: 'POST' })
      .then((x) => x.json())
      .catch(() => ({ ok: false, error: 'No se ha podido conectar. Revisa la conexión.' }))
    if (r.ok) {
      router.replace(`/analisis/informe?id=${r.id}`)
      router.refresh()
    } else {
      setError(r.error ?? 'No se ha podido empezar el informe.')
      enviado.current = false
    }
    setEnviando(false)
  }
  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={generar}
        disabled={deshabilitado || enviando}
        data-generar-informe=""
        className="h-12 w-full rounded-xl bg-green-700 text-base font-semibold text-white disabled:opacity-50 dark:bg-green-600"
      >
        {enviando ? 'Enviando…' : 'Generar informe'}
      </button>
      {motivo && <p className="text-sm text-muted">{motivo}</p>}
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  )
}

// Mientras se genera: consulta cada 10 s y recarga la pantalla cuando cambia el estado. Si cierras
// la app no pasa nada: al volver, la pantalla vuelve a consultar.
export function Generando({ id, desde }: { id: string; desde: string }) {
  const router = useRouter()
  // El contador se calcula solo en el móvil (en el servidor daría otra cifra y React avisaría).
  const [seg, setSeg] = useState<number | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  useEffect(() => {
    const calcular = () => setSeg(Math.max(0, Math.round((Date.now() - Date.parse(desde)) / 1000)))
    calcular()
    const reloj = setInterval(calcular, 1000)
    let vivo = true
    const consultar = async () => {
      const r = await fetch(`/api/informe/${id}`, { cache: 'no-store' })
        .then((x) => x.json())
        .catch(() => null)
      if (!vivo) return
      if (!r) setAviso('Sin conexión: se volverá a intentar.')
      else if (!r.ok) setAviso(r.error ?? null)
      else if (r.estado !== 'generando') router.refresh()
      else setAviso(r.intentos > 1 ? 'Segundo intento en marcha (el primero no salió bien).' : null)
    }
    const t = setInterval(consultar, 10_000)
    consultar()
    return () => {
      vivo = false
      clearInterval(reloj)
      clearInterval(t)
    }
  }, [id, router, desde])
  const min = Math.floor((seg ?? 0) / 60)
  return (
    <div role="status" data-informe-generando="" className="space-y-2 rounded-2xl border border-border bg-surface p-4">
      <p className="font-semibold">Generando el informe…</p>
      <p className="text-sm text-muted">
        {seg == null ? '' : `Lleva ${min > 0 ? `${min} min ` : ''}${seg % 60} s. `}Opus en la cola de lotes de Anthropic suele tardar varios minutos. Puedes salir de la app: al volver a esta pantalla seguirá donde estaba.
      </p>
      {aviso && <p className="text-sm text-amber-700 dark:text-amber-400">{aviso}</p>}
    </div>
  )
}

export function BorrarInforme({ id }: { id: string }) {
  const router = useRouter()
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function borrar() {
    if (!confirm('¿Borrar este informe? Se quita su contenido; su coste sigue contando. No se puede deshacer.')) return
    setOcupado(true)
    const r = await fetch(`/api/informe/${id}/borrar`, { method: 'POST' })
      .then((x) => x.json())
      .catch(() => ({ ok: false, error: 'No se ha podido conectar.' }))
    setOcupado(false)
    if (!r.ok) return setError(r.error ?? 'No se ha podido borrar.')
    router.replace('/analisis/informe')
    router.refresh()
  }
  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={borrar}
        disabled={ocupado}
        data-borrar-informe=""
        className="h-11 w-full rounded-xl border border-red-300 text-sm font-semibold text-red-700 disabled:opacity-50 dark:border-red-800 dark:text-red-400"
      >
        {ocupado ? 'Borrando…' : 'Borrar este informe'}
      </button>
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
    </div>
  )
}
