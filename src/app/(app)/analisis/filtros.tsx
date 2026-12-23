'use client'

import { useCallback, useOptimistic, useState, useTransition, type ReactNode } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { HojaInferior } from '@/components/hoja-inferior'
import type { FiltroPanel } from '@/lib/analisis/filtros'

// Botón «Filtrar» (abre la hoja) y, al lado, los filtros puestos: cada uno se quita con un toque.
// Todo va en la dirección; cambiar un filtro vuelve a la primera página de la lista.
export function Filtros({ filtros }: { filtros: FiltroPanel[] }) {
  const router = useRouter()
  const sp = useSearchParams()
  const ruta = usePathname()
  const [ocupado, empezar] = useTransition()
  const [abierta, setAbierta] = useState(false)
  const [elegido, setElegido] = useState<Record<string, string>>({})
  const cerrar = useCallback(() => setAbierta(false), [])
  const puestos = filtros.filter((f) => f.valor)

  const aplicar = (cambios: Record<string, string>) => {
    const q = new URLSearchParams(sp.toString())
    for (const [k, v] of Object.entries({ ...cambios, pagina: '' })) {
      if (v) q.set(k, v)
      else q.delete(k)
    }
    const s = q.toString()
    empezar(() => router.replace(s ? `${ruta}?${s}` : ruta, { scroll: false }))
  }
  const ninguno = () => Object.fromEntries(filtros.map((f) => [f.param, '']))

  return (
    <div className={`flex flex-wrap items-center gap-2 ${ocupado ? 'opacity-60' : ''}`} aria-busy={ocupado} data-filtros={puestos.length}>
      <button
        type="button"
        aria-haspopup="dialog"
        data-abrir-filtros=""
        onClick={() => {
          setElegido(Object.fromEntries(filtros.map((f) => [f.param, f.valor])))
          setAbierta(true)
        }}
        className="flex h-11 items-center gap-2 rounded-xl border border-border bg-surface px-4 text-sm font-semibold"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M4 6h16M7 12h10M10 18h4" />
        </svg>
        Filtrar
      </button>
      {puestos.map((f) => (
        <button
          key={f.param}
          type="button"
          data-filtro={f.param}
          aria-label={`Quitar el filtro ${f.nombre}: ${f.textoValor}`}
          onClick={() => aplicar({ [f.param]: '' })}
          className="flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-xl border border-brand bg-brand/10 px-3 py-1 text-left text-sm font-medium"
        >
          <span className="min-w-0 break-words">{f.textoValor}</span>
          <span aria-hidden="true" className="shrink-0 text-base leading-none">
            ✕
          </span>
        </button>
      ))}
      {puestos.length > 1 && (
        <button type="button" data-quitar-filtros="" onClick={() => aplicar(ninguno())} className="flex h-11 items-center px-2 text-sm font-semibold text-brand">
          Quitar todos
        </button>
      )}
      {abierta && (
        <HojaInferior titulo="Filtrar" cerrar={cerrar} data-hoja-filtros="">
          <p className="text-xs text-muted">Se pueden combinar. Entre paréntesis, las apuestas resueltas del periodo elegido.</p>
          <div className="mt-3 space-y-2">
            {filtros.map((f) => (
              <label key={f.param} className="grid grid-cols-[6.5rem_1fr] items-center gap-3 text-sm">
                <span className="font-medium">{f.nombre}</span>
                <select
                  name={f.param}
                  value={elegido[f.param] ?? ''}
                  onChange={(e) => setElegido({ ...elegido, [f.param]: e.target.value })}
                  className="h-11 w-full min-w-0 rounded-xl border border-border bg-surface px-3"
                >
                  <option value="">Cualquiera</option>
                  {f.opciones.map((o) => (
                    <option key={o.clave} value={o.clave}>
                      {o.texto} ({o.n})
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <div className="sticky bottom-0 mt-3 grid grid-cols-[auto_1fr] gap-2 bg-background py-2">
            <button type="button" onClick={() => setElegido(ninguno())} className="h-12 rounded-xl border border-border bg-surface px-4 text-sm font-semibold">
              Vaciar
            </button>
            <button
              type="button"
              data-aplicar-filtros=""
              onClick={() => {
                setAbierta(false)
                aplicar(elegido)
              }}
              className="h-12 rounded-xl bg-brand text-sm font-semibold text-brand-foreground"
            >
              Aplicar
            </button>
          </div>
        </HojaInferior>
      )}
    </div>
  )
}

// Desplegable cuyo estado va en la dirección (`param`=1 si está abierto): cerrado al entrar y tal como
// estaba al cambiar sus selectores o al volver del detalle. Responde al toque sin esperar al servidor.
export function Desplegable({ param, titulo, children }: { param: string; titulo: string; children: ReactNode }) {
  const router = useRouter()
  const sp = useSearchParams()
  const ruta = usePathname()
  const [, empezar] = useTransition()
  const [abierto, setAbierto] = useOptimistic(sp.get(param) === '1')
  const cambiar = () =>
    empezar(() => {
      setAbierto(!abierto)
      const q = new URLSearchParams(sp.toString())
      if (abierto) q.delete(param)
      else q.set(param, '1')
      const s = q.toString()
      router.replace(s ? `${ruta}?${s}` : ruta, { scroll: false })
    })
  return (
    <section className="space-y-2" data-desplegable={param}>
      <h2>
        <button
          type="button"
          aria-expanded={abierto}
          onClick={cambiar}
          className="flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-2 text-left text-sm font-semibold uppercase tracking-wide text-muted"
        >
          {titulo}
          <span aria-hidden="true" className={`text-lg transition-transform ${abierto ? 'rotate-90' : ''}`}>
            ›
          </span>
        </button>
      </h2>
      {abierto && children}
    </section>
  )
}
