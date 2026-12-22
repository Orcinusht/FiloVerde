'use client'

import { useRef, useState } from 'react'
import type { Envio } from '@/lib/compartir/envios'
import { apertura, borrarRecibidas, useRecibidas } from './aviso-recibidas'

export type ArchivoRecibido = { id: string; archivo: File }

// En «Nueva apuesta»: un recuadro por envío, con Abrir y Descartar. Si vienes del aviso y solo hay
// uno, se abre directamente.
export function Recibidas({ abrirSola, onAbrir }: { abrirSola: boolean; onAbrir: (a: ArchivoRecibido[]) => void }) {
  const intentada = useRef(false)
  // Siempre con la lista recién leída (la de antes puede tener capturas que ya no están).
  const { envios, consultar } = useRecibidas((lista) => {
    if (!apertura.pedida && (!abrirSola || intentada.current)) return
    apertura.pedida = false
    intentada.current = true
    if (lista.length === 1) void abrir(lista[0])
  })
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [porDescartar, setPorDescartar] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function abrir(e: Envio) {
    setOcupado(e.envio)
    setError(null)
    try {
      const archivos: ArchivoRecibido[] = []
      for (const [i, id] of e.ids.entries()) {
        const r = await fetch(`/api/recibidas/${id}`, { cache: 'no-store' })
        if (!r.ok) throw new Error()
        const b = await r.blob()
        archivos.push({ id, archivo: new File([b], `recibida-${i + 1}`, { type: b.type }) })
      }
      onAbrir(archivos)
    } catch {
      setError('No se han podido abrir. Comprueba internet y vuelve a intentarlo: las capturas siguen guardadas.')
      void consultar()
    }
    setOcupado(null)
  }

  if (!envios?.length) return null
  return (
    <section aria-label="Recibidas del iPhone" className="space-y-2">
      <h2 className="text-sm font-semibold">Recibidas del iPhone</h2>
      {error && (
        <p role="alert" className="rounded-xl border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm">
          {error}
        </p>
      )}
      {envios.map((e) => (
        <div key={e.envio} data-envio="" className="space-y-2 rounded-2xl border border-green-600/40 bg-green-600/10 p-3 text-sm">
          <p>
            <strong>{e.ids.length === 1 ? '1 captura' : `${e.ids.length} capturas`}</strong> · {cuando(e.creado)}
          </p>
          {porDescartar === e.envio ? (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setPorDescartar(null)} className="h-11 rounded-xl border border-border bg-surface font-semibold">
                Conservar
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (!(await borrarRecibidas(e.ids))) setError('No se han podido descartar. Inténtalo de nuevo.')
                  setPorDescartar(null)
                  void consultar()
                }}
                className="h-11 rounded-xl bg-red-600 font-semibold text-white"
              >
                Sí, descartar
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setPorDescartar(e.envio)} className="h-11 rounded-xl border border-border bg-surface font-semibold">
                Descartar
              </button>
              <button
                type="button"
                disabled={ocupado != null}
                onClick={() => void abrir(e)}
                className="h-11 rounded-xl bg-brand font-semibold text-brand-foreground disabled:opacity-60"
              >
                {ocupado === e.envio ? 'Abriendo…' : 'Abrir'}
              </button>
            </div>
          )}
        </div>
      ))}
      <p className="text-xs text-muted">Se borran solas a las 24 horas de enviarlas.</p>
    </section>
  )
}

const cuando = (iso: string) =>
  new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
