'use client'

import { useState } from 'react'

// Muestra la captura (o las varias de una misma apuesta) para comparar con el formulario. Al
// tocarla, pantalla completa: todas seguidas, de arriba abajo (se puede ampliar con los dedos).
export function VisorCaptura({ rutas, fotos }: { rutas: string[]; fotos?: number[] }) {
  const [grande, setGrande] = useState(false)
  const [fallos, setFallos] = useState<string[]>([])
  const visibles = rutas.map((r, i) => ({ r, foto: fotos?.[i], src: `/api/capturas/ver?ruta=${encodeURIComponent(r)}` })).filter((x) => !fallos.includes(x.r))
  const variasFotos = new Set(fotos ?? []).size > 1
  const etiqueta = (x: (typeof visibles)[number], i: number) => variasFotos && x.foto !== undefined && visibles[i - 1]?.foto !== x.foto

  if (visibles.length === 0) {
    return <p className="rounded-xl border border-border bg-surface p-4 text-sm text-muted">No se ha podido cargar la captura.</p>
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setGrande(true)}
        className="block w-full overflow-hidden rounded-2xl border border-border bg-surface"
        aria-label={visibles.length > 1 ? 'Ver las capturas en grande' : 'Ver la captura en grande'}
      >
        {visibles.length === 1 ? (
          // eslint-disable-next-line @next/next/no-img-element -- imagen privada servida por nuestra ruta
          <img src={visibles[0].src} alt="Captura de la apuesta" className="mx-auto max-h-72 w-auto object-contain" onError={() => setFallos([...fallos, visibles[0].r])} />
        ) : (
          <span className="flex gap-2 overflow-x-auto p-2">
            {visibles.map((x, i) => (
              <span key={x.r} className="relative shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={x.src} alt={`Captura de la apuesta, imagen ${i + 1}`} className="h-52 w-auto rounded-lg object-contain" onError={() => setFallos((f) => [...f, x.r])} />
                {etiqueta(x, i) && <span className="absolute left-1 top-1 rounded-full bg-black/70 px-2 py-0.5 text-xs font-semibold text-white">{x.foto}</span>}
              </span>
            ))}
          </span>
        )}
        <span className="block border-t border-border py-1.5 text-xs text-muted">Toca para ampliar</span>
      </button>
      {grande && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 overflow-auto bg-black/95 pt-[env(safe-area-inset-top)]"
          onClick={() => setGrande(false)}
        >
          <button
            type="button"
            className="fixed right-3 top-[calc(0.75rem+env(safe-area-inset-top))] z-10 h-11 rounded-full bg-white/15 px-4 text-sm font-semibold text-white"
          >
            Cerrar
          </button>
          {visibles.map((x, i) => (
            <div key={x.r}>
              {etiqueta(x, i) && <p className="px-3 py-2 text-sm font-semibold text-white">Captura {x.foto}</p>}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={x.src} alt="Captura de la apuesta" className="mx-auto w-full max-w-3xl" />
            </div>
          ))}
        </div>
      )}
    </>
  )
}
