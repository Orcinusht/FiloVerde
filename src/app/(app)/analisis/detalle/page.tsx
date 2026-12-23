import { Suspense } from 'react'
import Link from 'next/link'
import { connection } from 'next/server'
import { PageHeader } from '@/components/page-header'
import { TarjetaApuesta } from '@/components/apuestas/tarjeta-apuesta'
import { createClient } from '@/lib/supabase/server'
import { registrarError, usuarioActual } from '@/lib/server/capturas'
import type { FilaApuesta } from '@/lib/server/datos'
import { leerApuestasAnalisis } from '@/lib/analisis/leer'
import { SEGMENTOS_TODOS, detalle, metricas, porcentaje, type ApuestaAnalisis, type Color, type Metricas, type PeticionDetalle } from '@/lib/analisis/calculos'
import { desglosar, desglosesPara, filtrarApuestas, filtrarSelecciones, leerFiltros, panelFiltros, type Condicion, type DesglosePor } from '@/lib/analisis/filtros'
import { enlaceCruce, enlaceDetalleAcierto, enlaceDetalleDia, enlaceDetalleSegmento, leerDesglose, leerPeticionDetalle, vueltaDetalle } from '@/lib/analisis/direccion'
import { fechaLarga, hoyEnEspana, navegacionPeriodo, rangoAnalisis, tituloPeriodo } from '@/lib/analisis/periodo'
import { esDiaValido, filaDia, rangoDia } from '@/lib/analisis/semana'
import { formatoImporte } from '@/lib/apuestas/dinero'
import { leerCasa } from '@/lib/graficas/series'
import { SelectorPeriodo } from '@/components/selector-periodo'
import { NOMBRE_TIPO, esTipoApuesta, type EstadoApuesta, type TipoApuesta } from '@/lib/apuestas/estados'
import { Selector } from '../controles'
import { Filtros } from '../filtros'
import { ListaSegmento, TablaAciertos } from '../tablas'

export const metadata = { title: 'Detalle · Análisis · Filoverde' }

// Detalle de una fila de Análisis: las apuestas que forman esa cifra. Todo va en la dirección
// (periodo, segmento, filtros y la fila), así que Atrás, recargar o volver de una apuesta deja
// al usuario en el mismo sitio.

type Busqueda = Promise<Record<string, string | string[] | undefined>>
const uno = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? ''
const POR_PAGINA = 50

export default function Page({ searchParams }: PageProps<'/analisis/detalle'>) {
  return (
    <>
      <PageHeader
        title="Detalle"
        accion={
          <Suspense fallback={<Volver href="/analisis" texto="← Análisis" />}>
            <VolverAAnalisis searchParams={searchParams} />
          </Suspense>
        }
      />
      <Suspense fallback={<Cargando />}>
        <DetalleAnalisis searchParams={searchParams} />
      </Suspense>
    </>
  )
}

// "← Análisis", o "← Gráficas" si el detalle se abrió desde allí.
async function VolverAAnalisis({ searchParams }: { searchParams: Busqueda }) {
  const sp = await searchParams
  await connection() // calcula periodos con la fecha de hoy: nunca se prerenderiza
  const v = vueltaDetalle(sp)
  return <Volver href={v.href} texto={v.texto} />
}

function Volver({ href, texto }: { href: string; texto: string }) {
  return (
    <Link href={href} className="flex h-11 items-center px-2 text-sm font-semibold text-muted">
      {texto}
    </Link>
  )
}

function Cargando() {
  return (
    <div className="space-y-2 px-4 pt-2" aria-busy="true">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-20 animate-pulse rounded-2xl bg-surface" />
      ))}
    </div>
  )
}

function Aviso({ children, volver }: { children: React.ReactNode; volver: string }) {
  return (
    <div role="alert" className="mx-4 mt-4 space-y-2 rounded-2xl border border-border bg-surface p-4 text-sm">
      <p>{children}</p>
      <Link href={volver} className="inline-flex h-11 items-center font-semibold text-brand">
        Volver
      </Link>
    </div>
  )
}

const plural = (n: number, una: string, varias: string) => `${n} ${n === 1 ? una : varias}`

async function DetalleAnalisis({ searchParams }: { searchParams: Busqueda }) {
  const sp = await searchParams
  await connection() // datos del momento: nunca se prerenderizan
  const volver = vueltaDetalle(sp).href
  const casa = leerCasa(uno(sp.casa)) // solo desde Gráficas: '' = todas
  if (uno(sp.vista) === 'dia') return <DetalleDia sp={sp} volver={volver} />
  const peticion = leerPeticionDetalle(sp)
  if (!peticion) return <Aviso volver={volver}>Esta dirección no corresponde a ninguna fila del análisis.</Aviso>
  const hoy = hoyEnEspana()
  const rango = rangoAnalisis(uno(sp.periodo), { desde: uno(sp.desde), hasta: uno(sp.hasta), ref: uno(sp.ref) })
  const selector = <SelectorPeriodo nav={navegacionPeriodo(rango, hoy)} hoy={hoy} />
  if (peticion.vista === 'aciertos') peticion.tipo = esTipoApuesta(peticion.tipo) ? peticion.tipo : undefined
  const pagina = Math.max(0, Math.min(1000, Number.parseInt(uno(sp.pagina) || '0', 10) || 0))

  let apuestas: ApuestaAnalisis[] = []
  let fallo: 'sesion' | 'error' | null = null
  try {
    const supabase = await createClient()
    const userId = await usuarioActual(supabase)
    if (!userId) fallo = 'sesion'
    else apuestas = await leerApuestasAnalisis(supabase, userId, rango, casa)
  } catch (e) {
    registrarError('analisis:detalle', e)
    fallo = 'error'
  }
  if (fallo === 'sesion') return <Aviso volver={volver}>Tu sesión ha caducado. Vuelve a entrar para ver el detalle.</Aviso>
  if (fallo === 'error') return <Aviso volver={volver}>No se ha podido cargar el detalle. Recarga la página en unos segundos.</Aviso>

  // Mismo cálculo que la tabla de Análisis: la lista y la cifra no pueden diferir.
  const filtros = leerFiltros((k) => uno(sp[k]))
  const vistas = peticion.vista === 'aciertos' ? filtrarSelecciones(apuestas, filtros) : filtrarApuestas(apuestas, filtros)
  const filaAbierta = detalle(vistas, peticion)
  const { des: pedido, cruce } = leerDesglose(sp)
  const posibles = desglosesPara(peticion)
  const des = pedido && posibles.includes(pedido) ? pedido : null
  // Un cruce es una fila del desglose: sale de la misma función que la tabla.
  const d = !cruce ? filaAbierta : filaAbierta && des ? filaCruce(filaAbierta.titulo, apuestas, filtros, peticion, des, cruce) : null
  const esSel = peticion.vista === 'aciertos' || cruce?.cv === 'sel'
  const barraFiltros = <Filtros filtros={panelFiltros(apuestas, filtros)} />
  if (!d)
    return (
      <>
        <div className="space-y-3 px-4 pt-2">
          {selector}
          {barraFiltros}
        </div>
        <Aviso volver={volver}>No hay apuestas en esta fila con el periodo y los filtros elegidos.</Aviso>
      </>
    )

  const porId = new Map(apuestas.map((a) => [a.id, a]))
  const total = d.ids.length
  const visibles = d.ids.slice(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA).map((id) => porId.get(id)!)
  const enlace = (p: number, color?: Color) => {
    const base =
      peticion.vista === 'seg'
        ? enlaceDetalleSegmento(sp, peticion.seg, peticion.clave)
        : enlaceDetalleAcierto(sp, peticion.por, peticion.clave, color ?? peticion.color)
    const conDes = cruce ? enlaceCruce(base, cruce) : des ? `${base}&des=${des}` : base
    return p > 0 ? `${conDes}&pagina=${p}` : conDes
  }
  const actual = enlace(pagina)
  const periodoTxt = tituloPeriodo(rango, hoy)
  const color = peticion.vista === 'aciertos' && !cruce ? peticion.color : 'todas'
  const recuento =
    !esSel
      ? plural(total, 'apuesta', 'apuestas')
      : `${plural(d.selecciones ?? 0, color === 'verdes' ? 'selección verde' : color === 'rojas' ? 'selección roja' : 'selección', color === 'verdes' ? 'selecciones verdes' : color === 'rojas' ? 'selecciones rojas' : 'selecciones')} en ${plural(total, 'apuesta', 'apuestas')}`

  return (
    <div className="space-y-3 px-4 pb-6 pt-2">
      {selector}
      {barraFiltros}
      <div className="space-y-1 rounded-2xl border border-border bg-surface p-3">
        <p className="break-words text-base font-semibold" data-detalle="titulo">
          {d.titulo}
        </p>
        <p className="text-xs text-muted">
          {periodoTxt}
          {peticion.vista === 'aciertos' && peticion.tipo ? ` · ${NOMBRE_TIPO[peticion.tipo as TipoApuesta]}` : ''}
        </p>
        <p className="text-sm font-medium" data-detalle="recuento">
          {recuento}
        </p>
        {!esSel && d.metricas && <Cifras m={d.metricas} divisa={visibles[0]?.divisa ?? 'EUR'} />}
        <p className="text-xs text-muted">Solo las apuestas resueltas que cuentan en esta cifra (sin anuladas ni pendientes).</p>
      </div>

      {!cruce && (
        <Desglosar
          des={des}
          posibles={posibles}
          datos={des ? desglosar(apuestas, filtros, peticion, des) : null}
          enlace={(clave, cv) => enlaceCruce(enlaceSinColor(sp, peticion), { des: des!, clave, cv })}
          divisa={visibles[0]?.divisa ?? 'EUR'}
        />
      )}

      {peticion.vista === 'aciertos' && !cruce && (
        <nav aria-label="Color de las selecciones" className="grid grid-cols-3 gap-2">
          {(
            [
              ['todas', 'Todas'],
              ['verdes', 'Verdes'],
              ['rojas', 'Rojas'],
            ] as [Color, string][]
          ).map(([c, t]) => (
            <Link
              key={c}
              href={enlace(0, c)}
              replace
              aria-current={peticion.color === c ? 'page' : undefined}
              className={`flex h-11 items-center justify-center rounded-xl border text-sm font-semibold ${
                peticion.color === c ? 'border-brand bg-brand text-brand-foreground' : 'border-border bg-surface'
              }`}
            >
              {t}
            </Link>
          ))}
        </nav>
      )}

      {total === 0 ? (
        <p className="rounded-2xl border border-border bg-surface p-4 text-sm text-muted">Ninguna apuesta con este color.</p>
      ) : (
        <ul className="space-y-2" data-detalle="lista">
          {visibles.map((a) => (
            <li key={a.id}>
              <TarjetaApuesta a={paraTarjeta(a)} volver={actual} />
            </li>
          ))}
        </ul>
      )}

      {total > POR_PAGINA && (
        <nav className="flex items-center justify-between text-sm">
          {pagina > 0 ? (
            <Link href={enlace(pagina - 1)} className="flex h-11 items-center px-2 font-semibold text-brand">
              ← Más recientes
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted">
            {pagina * POR_PAGINA + 1}–{Math.min(total, (pagina + 1) * POR_PAGINA)} de {total}
          </span>
          {(pagina + 1) * POR_PAGINA < total ? (
            <Link href={enlace(pagina + 1)} className="flex h-11 items-center px-2 font-semibold text-brand">
              Más antiguas →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  )
}

const enlaceSinColor = (sp: Record<string, string | string[] | undefined>, p: PeticionDetalle) =>
  p.vista === 'seg' ? enlaceDetalleSegmento(sp, p.seg, p.clave) : enlaceDetalleAcierto(sp, p.por, p.clave)

type FilaDetalle = NonNullable<ReturnType<typeof detalle>>

// La lista de un cruce (p. ej. LaLiga · Remates), con el mismo cálculo que la fila del desglose.
function filaCruce(
  titulo: string,
  apuestas: ApuestaAnalisis[],
  filtros: Condicion[],
  p: PeticionDetalle | null,
  des: DesglosePor,
  cruce: { clave: string; cv: 'dinero' | 'sel' },
): FilaDetalle | null {
  const t = desglosar(apuestas, filtros, p, des)
  const poner = (etiqueta: string) => ({ etiqueta, titulo: `${titulo} · ${SEGMENTOS_TODOS[des]}: ${etiqueta}` })
  if (cruce.cv === 'sel') {
    const f = t.aciertos?.find((x) => x.clave === cruce.clave)
    return f ? { ...poner(f.etiqueta), ids: f.ids, n: f.n, selecciones: f.n } : null
  }
  const f = t.dinero?.find((x) => x.clave === cruce.clave)
  return f ? { ...poner(f.etiqueta), ids: f.ids, n: f.n, metricas: f } : null
}

// El dinero de las apuestas de la lista: para comprobar que es el mismo que el de la fila.
function Cifras({ m, divisa }: { m: Metricas; divisa: string }) {
  return (
    <p className="text-sm" data-detalle="cifras" data-beneficio={m.beneficio}>
      Beneficio {formatoImporte(m.beneficio, divisa, { conSigno: true })} · apostado {formatoImporte(m.importe, divisa)} · yield {porcentaje(m.yield)} ·
      acierto {porcentaje(m.acierto)}
    </p>
  )
}

const VISIBLES = 8

// "Desglosar por": reparte las apuestas de la lista. En liga, familia y mercado, además, el acierto
// por selección (que sí incluye las combinadas). Con muchas filas, el resto queda plegado.
function Desglosar({
  des,
  posibles,
  datos,
  enlace,
  divisa,
}: {
  des: DesglosePor | null
  posibles: DesglosePor[]
  datos: ReturnType<typeof desglosar> | null
  enlace: (clave: string, cv: 'dinero' | 'sel') => string
  divisa: string
}) {
  const dinero = (c: number | null, conSigno = false) => formatoImporte(c, divisa, { conSigno })
  const escala = Math.max(1, ...(datos?.dinero ?? []).map((f) => Math.abs(f.beneficio)))
  return (
    <section aria-label="Desglosar" className="space-y-2" data-seccion="desglose">
      <div className="grid grid-cols-[auto_1fr] items-center gap-3">
        <span className="text-sm font-medium">Desglosar por</span>
        <Selector
          nombre="des"
          etiqueta="Desglosar por"
          valor={des ?? ''}
          opciones={[['', 'Sin desglosar'], ...posibles.map((k) => [k, SEGMENTOS_TODOS[k]] as [string, string])]}
        />
      </div>
      {datos?.dinero && (
        <>
          {datos.aciertos && (
            <>
              <h3 className="pt-1 text-sm font-medium">Dinero</h3>
              <p className="text-xs text-muted">Solo cuentan las apuestas en las que todas sus selecciones coinciden; las demás van a «Varios».</p>
            </>
          )}
          <Plegado
            filas={datos.dinero}
            pinta={(filas) => <ListaSegmento tabla="desglose" filas={filas} dinero={dinero} escala={escala} enlace={(c) => enlace(c, 'dinero')} />}
          />
        </>
      )}
      {datos?.aciertos && (
        <>
          <h3 className="pt-1 text-sm font-medium">Acierto por selección</h3>
          <p className="text-xs text-muted">Cuenta cada selección, también las de combinadas. Sin dinero: el dinero es de la apuesta entera.</p>
          <Plegado filas={datos.aciertos} pinta={(filas) => <TablaAciertos filas={filas} enlace={(c) => enlace(c, 'sel')} />} />
        </>
      )}
      {des && <h3 className="pt-1 text-sm font-medium">Todas las apuestas de esta fila</h3>}
    </section>
  )
}

function Plegado<F>({ filas, pinta }: { filas: F[]; pinta: (f: F[]) => React.ReactNode }) {
  if (filas.length <= VISIBLES + 2) return pinta(filas)
  return (
    <>
      {pinta(filas.slice(0, VISIBLES))}
      <details>
        <summary className="flex h-11 cursor-pointer list-none items-center justify-center text-sm font-semibold text-brand [&::-webkit-details-marker]:hidden">
          Ver {filas.length - VISIBLES} más
        </summary>
        {pinta(filas.slice(VISIBLES))}
      </details>
    </>
  )
}

// Un día del balance semanal: sus apuestas resueltas, con la MISMA función que la fila
// (`filaDia`), así que la lista, el recuento y el beneficio no pueden diferir de la tarjeta.
async function DetalleDia({ sp, volver }: { sp: Record<string, string | string[] | undefined>; volver: string }) {
  const dia = uno(sp.dia)
  if (!esDiaValido(dia)) return <Aviso volver={volver}>Esta dirección no corresponde a ningún día.</Aviso>
  const pagina = Math.max(0, Math.min(1000, Number.parseInt(uno(sp.pagina) || '0', 10) || 0))
  let apuestas: ApuestaAnalisis[] = []
  let fallo: 'sesion' | 'error' | null = null
  try {
    const supabase = await createClient()
    const userId = await usuarioActual(supabase)
    if (!userId) fallo = 'sesion'
    else apuestas = await leerApuestasAnalisis(supabase, userId, rangoDia(dia))
  } catch (e) {
    registrarError('analisis:detalle-dia', e)
    fallo = 'error'
  }
  if (fallo === 'sesion') return <Aviso volver={volver}>Tu sesión ha caducado. Vuelve a entrar para ver el detalle.</Aviso>
  if (fallo === 'error') return <Aviso volver={volver}>No se ha podido cargar el detalle. Recarga la página en unos segundos.</Aviso>
  const hoy = hoyEnEspana()
  // Desglose del día: sin filtros (el balance no los usa).
  const { des: pedido, cruce } = leerDesglose(sp)
  const posibles = desglosesPara(null)
  const des = pedido && posibles.includes(pedido) ? pedido : null
  const d = cruce && des ? filaCruce(fechaLarga(dia, hoy), apuestas, [], null, des, cruce) : null
  if (cruce && !d) return <Aviso volver={volver}>No hay apuestas en este cruce.</Aviso>
  const deLaFila = filaDia(apuestas, dia)
  const fila = d ? { ids: d.ids, beneficio: metricas(apuestas.filter((a) => d.ids.includes(a.id))).beneficio } : deLaFila
  const porId = new Map(apuestas.map((a) => [a.id, a]))
  const total = fila.ids.length
  const visibles = fila.ids.slice(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA).map((id) => porId.get(id)!)
  const baseDia = enlaceDetalleDia(sp, dia)
  const base = cruce ? enlaceCruce(baseDia, cruce) : des ? `${baseDia}&des=${des}` : baseDia
  const enlace = (p: number) => (p > 0 ? `${base}&pagina=${p}` : base)
  const divisa = apuestas[0]?.divisa ?? 'EUR'
  return (
    <div className="space-y-3 px-4 pb-6 pt-2">
      <div className="space-y-1 rounded-2xl border border-border bg-surface p-3">
        <p className="break-words text-base font-semibold" data-detalle="titulo">
          {d?.titulo ?? fechaLarga(dia, hoy)}
        </p>
        <p className="text-xs text-muted">Balance de la semana · día en hora de España</p>
        <p className="text-sm font-medium" data-detalle="recuento" data-detalle-beneficio={fila.beneficio}>
          {d?.selecciones != null && `${plural(d.selecciones, 'selección', 'selecciones')} en `}
          {plural(total, 'apuesta', 'apuestas')}
          {total > 0 && d?.selecciones == null && <> · {formatoImporte(fila.beneficio, divisa, { conSigno: true })}</>}
        </p>
        <p className="text-xs text-muted">Solo las apuestas resueltas de ese día (por la fecha de la apuesta), sin anuladas ni pendientes.</p>
      </div>
      {!cruce && total > 0 && (
        <Desglosar
          des={des}
          posibles={posibles}
          datos={des ? desglosar(apuestas, [], null, des) : null}
          enlace={(clave, cv) => enlaceCruce(baseDia, { des: des!, clave, cv })}
          divisa={divisa}
        />
      )}
      {total === 0 ? (
        <p className="rounded-2xl border border-border bg-surface p-4 text-sm text-muted">Ese día no hay apuestas resueltas.</p>
      ) : (
        <ul className="space-y-2" data-detalle="lista">
          {visibles.map((a) => (
            <li key={a.id}>
              <TarjetaApuesta a={paraTarjeta(a)} volver={enlace(pagina)} />
            </li>
          ))}
        </ul>
      )}
      {total > POR_PAGINA && (
        <nav className="flex items-center justify-between text-sm">
          {pagina > 0 ? (
            <Link href={enlace(pagina - 1)} className="flex h-11 items-center px-2 font-semibold text-brand">
              ← Anteriores
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted">
            {pagina * POR_PAGINA + 1}–{Math.min(total, (pagina + 1) * POR_PAGINA)} de {total}
          </span>
          {(pagina + 1) * POR_PAGINA < total ? (
            <Link href={enlace(pagina + 1)} className="flex h-11 items-center px-2 font-semibold text-brand">
              Siguientes →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  )
}

// La misma tarjeta que la lista de Apuestas.
function paraTarjeta(a: ApuestaAnalisis): FilaApuesta {
  return {
    id: a.id,
    fecha: a.fecha,
    tipo: a.tipo as TipoApuesta,
    importe: a.importe,
    divisa: a.divisa,
    cuota_total: a.cuota_total,
    estado: a.estado as EstadoApuesta,
    resultado_economico: a.resultado_economico,
    casa: a.casa,
    deporte: a.deporte,
    en_directo: a.en_directo,
    precipitada: a.precipitada,
    promo_tipo: a.promo_tipo,
    n_selecciones: a.selecciones.length,
    primer_evento: a.selecciones[0]?.evento ?? null,
  }
}
