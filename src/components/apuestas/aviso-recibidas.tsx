'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import type { Envio } from '@/lib/compartir/envios'

// Capturas enviadas con el Atajo del iPhone. Se consulta al entrar y cada vez que se vuelve a la app
// (lo normal es compartir y después abrir Filoverde, que ya estaba abierta detrás).
export function useRecibidas(alLlegar?: (lista: Envio[]) => void) {
  const avisar = useRef(alLlegar)
  useEffect(() => {
    avisar.current = alLlegar
  })
  const [envios, setEnvios] = useState<Envio[] | null>(null)
  const consultar = useCallback(async () => {
    const j = await fetch('/api/recibidas', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
    if (!Array.isArray(j?.envios)) return
    setEnvios(j.envios)
    avisar.current?.(j.envios)
  }, [])
  useEffect(() => {
    const alVolver = () => document.visibilityState === 'visible' && void consultar()
    // eslint-disable-next-line react-hooks/set-state-in-effect -- el estado cambia al llegar la respuesta
    void consultar()
    document.addEventListener('visibilitychange', alVolver)
    window.addEventListener('pageshow', alVolver)
    return () => {
      document.removeEventListener('visibilitychange', alVolver)
      window.removeEventListener('pageshow', alVolver)
    }
  }, [consultar])
  return { envios, consultar }
}

// Se ha tocado «Abrir» en el aviso. «Nueva apuesta» puede seguir viva detrás de otra visita, así que
// no basta con mirar la dirección.
export const apertura = { pedida: false }

export function borrarRecibidas(ids: string[]) {
  return fetch('/api/recibidas', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }), keepalive: true })
    .then((r) => r.ok)
    .catch(() => false)
}

export function AvisoRecibidas() {
  const { envios } = useRecibidas()
  const n = (envios ?? []).reduce((s, e) => s + e.ids.length, 0)
  if (!n) return null
  return (
    <Link
      href="/apuestas/nueva?recibidas=1"
      data-recibidas=""
      onClick={() => {
        apertura.pedida = true
      }}
      className="mx-4 mb-2 mt-1 flex min-h-12 items-center justify-between gap-3 rounded-2xl border border-green-600/40 bg-green-600/10 px-4 py-3 text-sm"
    >
      <span>
        Has recibido <strong>{n}</strong> {n === 1 ? 'captura' : 'capturas'} del iPhone.
      </span>
      <span className="shrink-0 font-semibold text-brand">Abrir →</span>
    </Link>
  )
}
