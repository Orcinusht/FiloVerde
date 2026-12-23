import Link from 'next/link'
import type { ReactNode } from 'react'
import { porcentaje, type FilaAcierto, type FilaSegmento } from '@/lib/analisis/calculos'

// Tablas de Análisis, las mismas en la pantalla y en el desglose del detalle.

export type Dinero = (c: number | null, s?: boolean) => string

export const colorTono = (tono?: number) =>
  tono == null || tono === 0 ? '' : tono > 0 ? 'text-green-700 dark:text-green-400' : 'text-red-600 dark:text-red-400'

export function MuestraPequena() {
  return (
    <span className="shrink-0 rounded-full border border-amber-500/50 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">
      Muestra pequeña
    </span>
  )
}

// Fila pulsable: abre el detalle con las apuestas que la forman.
export function FilaEnlace({ href, children }: { href: string; children: ReactNode }) {
  return (
    <li>
      <Link href={href} className="flex items-center gap-2 p-3 active:bg-background">
        <div className="min-w-0 flex-1 space-y-1.5">{children}</div>
        <span aria-hidden="true" className="shrink-0 text-lg text-muted">
          ›
        </span>
      </Link>
    </li>
  )
}

// Barras horizontales de beneficio (verde positivo, rojo negativo) desde una línea central.
export function ListaSegmento<F extends FilaSegmento>({
  tabla,
  filas,
  dinero,
  enlace,
  pie,
  escala,
}: {
  tabla: string
  filas: F[]
  dinero: Dinero
  enlace: (clave: string) => string
  pie?: (f: F) => ReactNode
  escala?: number // beneficio que llena la barra (si la tabla va en dos partes)
}) {
  const max = escala ?? Math.max(1, ...filas.map((f) => Math.abs(f.beneficio)))
  return (
    <ul className="divide-y divide-border rounded-2xl border border-border bg-surface" data-tabla={tabla}>
      {filas.map((f) => {
        const ancho = `${(Math.abs(f.beneficio) / max) * 50}%`
        return (
          <FilaEnlace key={f.clave} href={enlace(f.clave)}>
            <div className="flex items-start justify-between gap-2">
              <p className="min-w-0 break-words text-sm font-medium">{f.etiqueta}</p>
              {f.muestraPequena && <MuestraPequena />}
            </div>
            <div className="relative h-3 rounded-full bg-border/40" aria-hidden="true">
              <div className="absolute inset-y-0 left-1/2 w-px bg-muted/60" />
              {f.beneficio !== 0 && (
                <div
                  className={`absolute inset-y-0 rounded-full ${f.beneficio > 0 ? 'left-1/2 bg-green-600 dark:bg-green-500' : 'right-1/2 bg-red-600 dark:bg-red-500'}`}
                  style={{ width: ancho }}
                />
              )}
            </div>
            <dl className="grid grid-cols-3 gap-x-2 gap-y-1 text-xs">
              <Dato n="Apuestas" v={String(f.n)} />
              <Dato n="Apostado" v={dinero(f.importe)} />
              <Dato n="Beneficio" v={dinero(f.beneficio, true)} tono={f.beneficio} />
              <Dato n="Yield" v={porcentaje(f.yield)} />
              <Dato n="Acierto" v={porcentaje(f.acierto)} />
              {f.nCredito > 0 && <Dato n="Con crédito" v={String(f.nCredito)} />}
            </dl>
            {pie?.(f)}
          </FilaEnlace>
        )
      })}
    </ul>
  )
}

function Dato({ n, v, tono, clase = '' }: { n: string; v: string; tono?: number; clase?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted">{n}</dt>
      <dd className={`truncate font-semibold tabular-nums ${clase || colorTono(tono)}`}>{v}</dd>
    </div>
  )
}

// Aciertos por selección (mercado o liga): verdes, rojas, % verdes y total. Sin dinero.
export function TablaAciertos({ filas, enlace }: { filas: FilaAcierto[]; enlace: (clave: string) => string }) {
  if (filas.length === 0) {
    return <p className="rounded-2xl border border-border bg-surface p-3 text-sm text-muted">No hay selecciones ganadas o perdidas con este filtro.</p>
  }
  return (
    <ul className="divide-y divide-border rounded-2xl border border-border bg-surface" data-tabla="aciertos">
      {filas.map((f) => (
        <FilaEnlace key={f.clave} href={enlace(f.clave)}>
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 break-words text-sm font-medium">{f.etiqueta}</p>
            {f.muestraPequena && <MuestraPequena />}
          </div>
          <div className="flex h-2.5 overflow-hidden rounded-full bg-border/40" aria-hidden="true">
            <div className="bg-green-600 dark:bg-green-500" style={{ width: `${(f.verdes / f.n) * 100}%` }} />
            <div className="bg-red-600 dark:bg-red-500" style={{ width: `${(f.rojas / f.n) * 100}%` }} />
          </div>
          <dl className="grid grid-cols-4 gap-x-2 text-xs">
            <Dato n="Verdes" v={String(f.verdes)} clase="text-green-700 dark:text-green-400" />
            <Dato n="Rojas" v={String(f.rojas)} clase="text-red-600 dark:text-red-400" />
            <Dato n="% verdes" v={porcentaje(f.pctVerdes)} />
            <Dato n="Total" v={String(f.n)} />
          </dl>
        </FilaEnlace>
      ))}
    </ul>
  )
}
