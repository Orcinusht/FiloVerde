'use client'

import { NOMBRE_TIPO_LARGO } from '@/lib/apuestas/estados'
import type { Conflicto, InfoUnion } from '@/lib/apuestas/propuesta'
import type { ValoresSeleccion } from '@/lib/apuestas/formulario'

// Varias capturas de la misma apuesta: qué se ha unido y lo que TÚ tienes que decidir (nada se
// elige solo). Los datos que no coinciden bloquean el guardado hasta elegir uno.

const NOMBRE_CAMPO: Record<string, string> = {
  importe: 'Importe',
  cuota_total: 'Cuota total',
  ganancia_potencial: 'Ganancia potencial',
  hecha_el: 'Fecha y hora de la apuesta',
  estado: 'Estado',
  tipo: 'Tipo',
  casa_id: 'Casa de apuestas',
}
const AMBAR = 'space-y-2 rounded-xl bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300'
const BOTON = 'min-h-11 rounded-xl border border-amber-500/50 bg-surface px-3 py-2 text-sm font-semibold text-foreground disabled:opacity-60'

const lista = (n: number[]) => (n.length === 1 ? `captura ${n[0]}` : `capturas ${n.slice(0, -1).join(', ')} y ${n.at(-1)}`)
const resumen = (s: ValoresSeleccion | undefined, i: number) =>
  [s?.pronostico, s?.mercado, s?.evento].filter((x) => x?.trim()).join(' · ') || `Selección ${i + 1}`

export function PanelUnion({
  union,
  porElegir,
  selecciones,
  onElegir,
  onQuitar,
  onDistintas,
  onSeparar,
  separando,
}: {
  union: InfoUnion
  porElegir: Conflicto[]
  selecciones: ValoresSeleccion[]
  onElegir: (campo: string, valor: string) => void
  onQuitar: (i: number) => void // la repetida
  onDistintas: (par: [number, number]) => void // son dos selecciones de verdad
  onSeparar?: () => void
  separando?: boolean
}) {
  const separar = onSeparar && (
    <button type="button" disabled={separando} onClick={onSeparar} className={BOTON}>
      {separando ? 'Separando…' : 'Son apuestas distintas: separar'}
    </button>
  )
  return (
    <section aria-label="Capturas unidas" data-union="" className="space-y-3 rounded-2xl border border-border bg-surface p-4 text-sm">
      <p role="status">
        He unido <strong>{union.fotos} capturas</strong> en una apuesta de <strong>{selecciones.length} {selecciones.length === 1 ? 'selección' : 'selecciones'}</strong>.
        {union.repetidas > 0 && ` ${union.repetidas === 1 ? 'Una salía' : `${union.repetidas} salían`} en más de una captura y se ${union.repetidas === 1 ? 'guarda' : 'guardan'} una sola vez.`}
      </p>

      {union.distintas && (
        <div role="alert" data-distintas="" className="space-y-2 rounded-xl border border-red-500/40 bg-red-500/5 px-3 py-2">
          <p className="font-semibold">Parecen apuestas distintas.</p>
          <p>Los datos de las capturas no cuadran entre sí. Si no son la misma, sepáralas: no hace falta volver a leerlas.</p>
          {separar}
        </div>
      )}

      {porElegir.map((c) => {
        const m = /^selecciones\.(\d+)\.(\w+)$/.exec(c.campo)
        const i = m ? Number(m[1]) : -1
        return (
          <div key={c.campo} role="group" aria-label={`Elegir ${c.campo}`} data-conflicto={c.campo} className={AMBAR}>
            <p>
              <strong>{m ? (m[2] === 'cuota' ? 'Cuota' : 'Estado') : (NOMBRE_CAMPO[c.campo] ?? c.campo)}</strong>
              {m && ` de «${resumen(selecciones[i], i)}»`}: no coincide entre las capturas. ¿Cuál es el bueno?
            </p>
            <div className="flex flex-wrap gap-2">
              {c.opciones.map((o) => (
                <button key={o.valor} type="button" onClick={() => onElegir(c.campo, o.valor)} className={BOTON}>
                  {c.campo === 'tipo' ? (NOMBRE_TIPO_LARGO[o.valor as keyof typeof NOMBRE_TIPO_LARGO] ?? o.texto) : o.texto}{' '}
                  <span className="font-normal text-muted">({lista(o.fotos)})</span>
                </button>
              ))}
            </div>
          </div>
        )
      })}

      {union.dudas.map(([a, b]) => (
        <div key={`${a}-${b}`} role="group" aria-label="Posible repetida" data-duda="" className={AMBAR}>
          <p>
            Las selecciones {a + 1} y {b + 1} pueden ser la misma. He dejado las dos:
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>{resumen(selecciones[a], a)}</li>
            <li>{resumen(selecciones[b], b)}</li>
          </ul>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => onQuitar(b)} className={BOTON}>
              Es la misma: quitar la {b + 1}
            </button>
            <button type="button" onClick={() => onDistintas([a, b])} className={BOTON}>
              Son distintas
            </button>
          </div>
        </div>
      ))}

      {union.vacias.length > 0 && <p className={AMBAR}>No he podido leer nada de la apuesta en {union.vacias.length === 1 ? 'la' : 'las'} {lista(union.vacias)}.</p>}
      {union.sinComun.length > 0 && !union.distintas && (
        <p data-sin-comun="" className={AMBAR}>
          {union.sinComun.length === 1 ? `La captura ${union.sinComun[0]} no comparte` : `Las ${lista(union.sinComun)} no comparten`} ninguna selección con las demás. Comprueba que no falte ninguna entre medias.
        </p>
      )}
      {!union.distintas && separar}
    </section>
  )
}
