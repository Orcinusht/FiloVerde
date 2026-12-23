'use client'

import { useEffect, useId, useRef, type ReactNode } from 'react'

// Hoja que sale desde abajo (al alcance del pulgar): periodo y filtros de Análisis. Se cierra con
// «Cerrar», tocando fuera o con Escape; mientras está abierta, la pantalla de detrás no se mueve.
// `cerrar` debe ser estable (useCallback): si no, el foco volvería a «Cerrar» en cada cambio.
export function HojaInferior({
  titulo,
  cerrar,
  children,
  ...marca
}: { titulo: string; cerrar: () => void; children: ReactNode } & { [k: `data-${string}`]: string }) {
  const id = useId()
  const botonCerrar = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    botonCerrar.current?.focus()
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && cerrar()
    document.addEventListener('keydown', tecla)
    const antes = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', tecla)
      document.body.style.overflow = antes
    }
  }, [cerrar])
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" {...marca}>
      <button type="button" aria-label="Cerrar" tabIndex={-1} onClick={cerrar} className="absolute inset-0 bg-black/50" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        className="relative max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-border bg-background px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2"
      >
        <div aria-hidden="true" className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-border" />
        <div className="flex items-center justify-between gap-2">
          <h2 id={`${id}-t`} className="text-base font-semibold">
            {titulo}
          </h2>
          <button ref={botonCerrar} type="button" onClick={cerrar} className="flex h-11 items-center px-2 text-sm font-semibold text-muted">
            Cerrar
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}
