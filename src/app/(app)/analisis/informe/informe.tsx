import Link from 'next/link'
import type { ReactNode } from 'react'
import { connection } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { registrarError, usuarioActual } from '@/lib/server/capturas'
import {
  avanzar,
  configInforme,
  informeAnterior,
  leerInforme,
  listarInformes,
  previsualizarInforme,
  type ResumenInforme,
} from '@/lib/server/informe'
import { trozos } from '@/lib/informe/esquema'
import { POCAS_APUESTAS, type FilaInforme } from '@/lib/informe/servicio'
import type { InformeIA } from '@/lib/informe/esquema'
import { FUERZA_TXT, type Instantanea } from '@/lib/informe/paquete'
import { BorrarInforme, GenerarInforme, Generando } from './cliente'

type Busqueda = Promise<Record<string, string | string[] | undefined>>
const uno = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? ''
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const fecha = (iso: string) =>
  new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
const dia = (d: string | null) => (d ? new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`)) : '—')
const usd = (v: number | string | null) => (v == null ? '—' : `${new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 3 }).format(Number(v))} $`)

export async function PantallaInforme({ searchParams }: { searchParams: Busqueda }) {
  const sp = await searchParams
  await connection()
  const config = configInforme()
  if (!config.activo) {
    return (
      <Caja>
        <p data-informe-desactivado="">
          El informe con IA está desactivado: falta la variable ANTHROPIC_MODEL_ANALISIS en Vercel. Mira Ajustes → Informe con IA.
        </p>
      </Caja>
    )
  }

  let lista: ResumenInforme[] = []
  let elegido: FilaInforme | null = null
  let anterior: Awaited<ReturnType<typeof informeAnterior>> = null
  let previa: Awaited<ReturnType<typeof previsualizarInforme>> | null = null
  let sinSesion = false
  try {
    const supabase = await createClient()
    const userId = await usuarioActual(supabase)
    if (!userId) throw Object.assign(new Error('sin sesión'), { sinSesion: true })
    lista = await listarInformes(supabase, userId)
    // Si alguno sigue generándose, se consulta ahora (al volver a la app, nada se pierde).
    for (const f of lista.filter((x) => x.estado === 'generando')) {
      try {
        await avanzar(supabase, userId, f.id)
      } catch (e) {
        registrarError('informe:avanzar', e)
      }
    }
    lista = await listarInformes(supabase, userId)
    const id = UUID.test(uno(sp.id)) ? uno(sp.id) : (lista.find((x) => !x.borrado && x.estado !== 'error')?.id ?? null)
    if (id) elegido = await leerInforme(supabase, userId, id)
    if (elegido?.estado === 'listo' && !elegido.borrado) anterior = await informeAnterior(supabase, userId, elegido.created_at)
    previa = await previsualizarInforme(supabase, userId)
  } catch (e) {
    if ((e as { sinSesion?: boolean }).sinSesion) sinSesion = true
    else registrarError('informe:pantalla', e)
    lista = []
    previa = null
    elegido = null
  }
  if (sinSesion) return <Caja>Tu sesión ha caducado. Vuelve a entrar.</Caja>
  if (!previa) return <Caja>No se ha podido cargar el informe. Recarga la página en unos segundos.</Caja>

  const generando = lista.some((x) => x.estado === 'generando')
  const agotado = (previa?.hoy ?? 0) >= (previa?.limite ?? 3)
  const motivo = generando
    ? 'Hay un informe generándose: espera a que termine.'
    : agotado
      ? `Ya has generado ${previa?.limite} informes hoy. Podrás generar otro mañana.`
      : null

  return (
    <div className="space-y-5 px-4 pb-8 pt-2">
      <Caja>
        <p className="text-sm text-muted">
          Analiza TODAS tus apuestas resueltas con {config.modelo} y busca patrones que Análisis no enseña. No da pronósticos ni recomienda apuestas: describe tus propios datos.
        </p>
        {previa && (
          <dl className="mt-3 space-y-1 text-sm" data-informe-previa="">
            <Fila nombre="Apuestas resueltas que entran" valor={String(previa.n)} />
            <Fila nombre="Periodo" valor={previa.n ? `del ${dia(previa.desde)} al ${dia(previa.hasta)}` : '—'} />
            <Fila nombre="Coste aproximado" valor={`${usd(previa.costeEstimadoUsd)} (máximo, sin el descuento de lotes)`} />
            <Fila nombre="Informes hoy" valor={`${previa.hoy} de ${previa.limite}`} />
          </dl>
        )}
        {previa && previa.n > 0 && previa.n < POCAS_APUESTAS && (
          <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" data-aviso-pocas="">
            Solo hay {previa.n} apuestas resueltas (menos de {POCAS_APUESTAS}): casi todo saldrá como anécdota. Puedes generarlo igualmente.
          </p>
        )}
        <div className="mt-3">
          <GenerarInforme deshabilitado={generando || agotado || !previa?.n} motivo={!previa?.n ? 'Todavía no tienes apuestas resueltas.' : motivo} />
        </div>
      </Caja>

      {elegido && <Elegido f={elegido} anterior={anterior} />}

      {lista.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Informes anteriores</h2>
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface" data-historial="">
            {lista.map((x) => (
              <li key={x.id}>
                <Link href={`/analisis/informe?id=${x.id}`} className="flex min-h-12 items-center justify-between gap-3 px-4 py-3 text-sm">
                  <span className="min-w-0">
                    <span className="block font-medium">{fecha(x.created_at)}</span>
                    <span className="block text-muted">
                      {x.n_apuestas} apuestas · {usd(x.coste_usd)}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs font-semibold">
                    {x.borrado ? 'Borrado' : x.estado === 'listo' ? 'Listo' : x.estado === 'generando' ? 'Generando…' : 'Error'}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function Elegido({ f, anterior }: { f: FilaInforme; anterior: Awaited<ReturnType<typeof informeAnterior>> }) {
  if (f.borrado) return <Caja>Este informe está borrado. Su coste ({usd(f.coste_usd)}) sigue contando en Ajustes.</Caja>
  if (f.estado === 'generando') return <Generando id={f.id} desde={f.created_at} />
  if (f.estado === 'error' || !f.contenido || !f.cifras) {
    return (
      <Caja>
        <p className="font-semibold text-red-700 dark:text-red-400" data-informe-error="">
          {f.error ?? 'El informe no se ha podido completar.'}
        </p>
        <p className="mt-1 text-sm text-muted">Coste de los intentos: {usd(f.coste_usd)}.</p>
      </Caja>
    )
  }
  const inf = f.contenido.informe
  const { valores, mapa } = f.cifras
  const descriptores = f.cifras.descriptores ?? {}
  const T = (t: string) => <Texto t={t} cifras={valores} mapa={mapa} descriptores={descriptores} id={f.id} />
  return (
    <article className="space-y-5" data-informe-listo="">
      <Caja>
        <p className="text-xs text-muted">
          {fecha(f.created_at)} · {f.n_apuestas} apuestas resueltas (del {dia(f.desde)} al {dia(f.hasta)}) · {f.modelo} · instrucciones v{f.version_prompt}
          {f.intentos > 1 ? ' · 2 intentos' : ''}
        </p>
        <p className="mt-1 text-xs text-muted">
          Coste: {usd(f.coste_usd)} al precio normal de la API (con el descuento de lotes debería ser menor: se confirmará en la consola de Anthropic).
        </p>
        <AvisosLimpieza m={f.contenido.limpieza.motivos} />
        <ul className="mt-3 space-y-2">
          {inf.resumen.map((r, i) => (
            <li key={i} className="text-base leading-relaxed">
              {T(r)}
            </li>
          ))}
        </ul>
      </Caja>

      <Seccion titulo="Diagnóstico general">
        <p className="leading-relaxed">
          {T(inf.diagnostico.texto)}
        </p>
        <p className="mt-2 text-sm text-muted">
          ¿Compatible con el azar? {inf.diagnostico.compatible_con_azar === 'si' ? 'Sí' : inf.diagnostico.compatible_con_azar === 'no' ? 'No' : 'No se sabe'}
        </p>
      </Seccion>

      <Hallazgos
        titulo="Lo que funciona"
        xs={inf.funciona}
        T={T}
        valores={valores}
        vacio="Todavía no hay nada con evidencia suficiente a favor: ningún hábito ni grupo destaca para bien con tus datos."
      />
      <Hallazgos titulo="Lo que no funciona" xs={inf.no_funciona} T={T} valores={valores} />
      <Hallazgos titulo="Patrones ocultos" xs={inf.patrones} T={T} valores={valores} />

      <Seccion titulo="Tiempos y conducta">
        <p className="rounded-xl bg-sky-50 p-3 text-sm leading-relaxed text-sky-950 dark:bg-sky-950/40 dark:text-sky-100" data-aviso-registro="">
          {T(inf.tiempos.aviso_registro)}
        </p>
        <ul className="mt-3 space-y-3">
          {inf.tiempos.hallazgos.map((h, i) => (
            <li key={i}>
              <p className="font-semibold">
                {T(h.titulo)} <Etiqueta>{h.medida === 'medido' ? 'Medido' : 'Estimado'}</Etiqueta> <Fuerza f={h.evidencia} />
              </p>
              <p className="text-sm leading-relaxed">
                {T(h.texto)} <TamanoMuestra valores={valores} nRef={h.n_ref} />
              </p>
            </li>
          ))}
        </ul>
        <h3 className="mt-4 font-semibold">Precipitación probable no marcada (indicio)</h3>
        <p className="text-sm leading-relaxed">
          {T(inf.tiempos.precipitacion_probable)}
        </p>
        <h3 className="mt-4 font-semibold">Qué se mediría mejor registrando al apostar</h3>
        <p className="text-sm leading-relaxed">
          {T(inf.tiempos.que_mejoraria)}
        </p>
      </Seccion>

      <Seccion titulo="Reglas si siguieses apostando">
        <ol className="list-decimal space-y-3 pl-5">
          {inf.reglas.map((r, i) => (
            <li key={i}>
              <p className="font-semibold" data-tipo-regla={r.tipo ?? 'regla'}>
                <Etiqueta>{r.tipo === 'hipotesis' ? 'Hipótesis' : 'Regla'}</Etiqueta> {T(r.regla)}
              </p>
              <p className="text-sm leading-relaxed">
                {T(r.dato)}
              </p>
              <p className="text-xs text-muted">
                {r.tipo === 'hipotesis' ? 'Aún sin datos suficientes: compruébala y ' : ''}
                {r.tipo === 'hipotesis' ? 'revísala' : 'Revisar'} tras {r.revisar_tras_apuestas} apuestas más.
              </p>
            </li>
          ))}
        </ol>
      </Seccion>

      {inf.experimentos.length > 0 && (
        <Seccion titulo="Experimentos para comprobar los indicios">
          <ul className="space-y-3">
            {inf.experimentos.map((e, i) => (
              <li key={i}>
                <p className="font-semibold">
                  {T(e.idea)}
                </p>
                <p className="text-sm">
                  {T(e.como_medirlo)}
                </p>
                <p className="text-xs text-muted">Necesita unas {e.apuestas_necesarias} apuestas.</p>
              </li>
            ))}
          </ul>
        </Seccion>
      )}

      <Seccion titulo="Limitaciones y avisos">
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {inf.limitaciones.map((l, i) => (
            <li key={i}>
              {T(l)}
            </li>
          ))}
        </ul>
      </Seccion>

      <QueHaCambiado actual={f.cifras.instantanea} anterior={anterior} texto={inf.cambios_desde_anterior} T={T} />

      <BorrarInforme id={f.id} />
    </article>
  )
}

function QueHaCambiado({
  actual,
  anterior,
  texto,
  T,
}: {
  actual: Instantanea
  anterior: Awaited<ReturnType<typeof informeAnterior>>
  texto: string | null
  T: (t: string) => ReactNode
}) {
  const ant = anterior?.cifras?.instantanea
  if (!ant) return <Seccion titulo="Qué ha cambiado desde el último informe">Es tu primer informe (o los anteriores están borrados): no hay con qué comparar.</Seccion>
  const e = (c: number) => `${c > 0 ? '+' : c < 0 ? '−' : ''}${new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(c) / 100)} €`
  const p = (v: number | null) => (v == null ? '—' : `${new Intl.NumberFormat('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(v * 100)} %`)
  const cambiados = Object.entries(actual.grupos).filter(([k, g]) => ant.grupos[k] && ant.grupos[k].fuerza !== g.fuerza)
  return (
    <Seccion titulo="Qué ha cambiado desde el último informe">
      <p className="text-xs text-muted">Frente al informe del {fecha(anterior!.created_at)} (cifras calculadas por la app).</p>
      <dl className="mt-2 space-y-1 text-sm" data-que-ha-cambiado="">
        <Fila nombre="Apuestas resueltas" valor={`${ant.n} → ${actual.n} (${actual.n - ant.n >= 0 ? '+' : ''}${actual.n - ant.n})`} />
        <Fila nombre="Beneficio" valor={`${e(ant.beneficio)} → ${e(actual.beneficio)}`} />
        <Fila nombre="Yield" valor={`${p(ant.yield)} → ${p(actual.yield)}`} />
        <Fila nombre="Acierto" valor={`${p(ant.acierto)} → ${p(actual.acierto)}`} />
      </dl>
      {cambiados.length > 0 && (
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          {cambiados.slice(0, 10).map(([k, g]) => (
            <li key={k}>
              {g.etiqueta}: {FUERZA_TXT[ant.grupos[k].fuerza]} → {FUERZA_TXT[g.fuerza]}
            </li>
          ))}
        </ul>
      )}
      {texto && (
        <p className="mt-2 text-sm leading-relaxed">
          {T(texto)}
        </p>
      )}
    </Seccion>
  )
}

type Hallazgo = InformeIA['funciona'][number]
function Hallazgos({
  titulo,
  xs,
  T,
  valores,
  vacio = 'Nada que destacar con tus datos.',
}: {
  titulo: string
  xs: Hallazgo[]
  T: (t: string) => ReactNode
  valores: Record<string, string>
  vacio?: string
}) {
  return (
    <Seccion titulo={titulo}>
      {xs.length === 0 ? (
        <p className="text-sm text-muted" data-sin-hallazgos="">
          {vacio}
        </p>
      ) : (
        <ul className="space-y-3">
          {xs.map((h, i) => (
            <li key={i}>
              <p className="font-semibold">
                {T(h.titulo)} <Fuerza f={h.evidencia} />
              </p>
              <p className="text-sm leading-relaxed">
                {T(h.texto)} <TamanoMuestra valores={valores} nRef={h.n_ref} />
              </p>
            </li>
          ))}
        </ul>
      )}
    </Seccion>
  )
}

function Texto({
  t,
  cifras,
  mapa,
  descriptores,
  id,
}: {
  t: string
  cifras: Record<string, string>
  mapa: Record<string, string>
  descriptores: Record<string, string>
  id: string
}) {
  return (
    <>
      {trozos(t, cifras, mapa, descriptores).map((x, i) =>
        x.tipo === 'texto' ? (
          <span key={i}>{x.valor}</span>
        ) : x.tipo === 'cifra' ? (
          <strong key={i} className="font-semibold tabular-nums" data-cifra="">
            {x.valor}
          </strong>
        ) : x.id ? (
          <Link
            key={i}
            href={`/apuestas/${x.id}?volver=${encodeURIComponent(`/analisis/informe?id=${id}`)}`}
            className="font-medium text-green-700 underline dark:text-green-400"
            data-apuesta-ref={x.clave}
          >
            apuesta {x.clave}
            {x.descriptor ? <span data-apuesta-descriptor=""> · {x.descriptor}</span> : null}
          </Link>
        ) : (
          <span key={i}>{x.clave}</span>
        ),
      )}
    </>
  )
}

// Avisos de lo que el código quitó del texto de la IA (cada motivo por separado).
function AvisosLimpieza({ m }: { m: { referencia: number; cifra: number; vacio?: number; sin_evidencia?: number; a_limitaciones?: number } }) {
  const cifras = m.referencia + m.cifra
  const hallazgos = (m.vacio ?? 0) + (m.sin_evidencia ?? 0)
  const caja = 'mt-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200'
  return (
    <>
      {cifras > 0 && (
        <p className={caja} data-frases-quitadas="">
          Se han quitado {cifras} {cifras === 1 ? 'frase' : 'frases'} porque tenían cifras que no se podían comprobar con tus datos.
        </p>
      )}
      {hallazgos > 0 && (
        <p className={caja} data-hallazgos-quitados="">
          Se han quitado {hallazgos} {hallazgos === 1 ? 'hallazgo' : 'hallazgos'} sin explicación o sin datos que los respalden.
        </p>
      )}
      {(m.a_limitaciones ?? 0) > 0 && (
        <p className={caja} data-a-limitaciones="">
          Los datos que faltan (por ejemplo, apuestas sin casa anotada) están en «Limitaciones y avisos», no como patrones.
        </p>
      )}
    </>
  )
}

// "(5 apuestas frente a 3 del resto)" en los grupos; "(n = 6 apuestas)" en el resto. Siempre igual.
function TamanoMuestra({ valores, nRef }: { valores: Record<string, string>; nRef: string }) {
  const comp = valores[nRef.replace(/\.n$/, '.comparacion')]
  const n = valores[nRef]
  return (
    <span className="text-muted" data-tamano="">
      ({comp ?? (n ? `n = ${n} ${n === '1' ? 'apuesta' : 'apuestas'}` : 'n = —')})
    </span>
  )
}

function Fuerza({ f }: { f: 'solida' | 'indicio' | 'anecdota' }) {
  const estilo =
    f === 'solida'
      ? 'bg-green-100 text-green-900 dark:bg-green-900/50 dark:text-green-100'
      : f === 'indicio'
        ? 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100'
        : 'bg-zinc-200 text-zinc-800 dark:bg-zinc-700 dark:text-zinc-100'
  return <span className={`ml-1 inline-block rounded-full px-2 py-0.5 align-middle text-xs font-semibold ${estilo}`}>{f === 'solida' ? 'Sólida' : f === 'indicio' ? 'Indicio' : 'Anécdota'}</span>
}

function Etiqueta({ children }: { children: ReactNode }) {
  return <span className="ml-1 inline-block rounded-full border border-border px-2 py-0.5 align-middle text-xs font-medium">{children}</span>
}

function Seccion({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-4">
      <h2 className="mb-2 text-lg font-bold">{titulo}</h2>
      {children}
    </section>
  )
}

function Caja({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-border bg-surface p-4">{children}</div>
}

function Fila({ nombre, valor }: { nombre: string; valor: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted">{nombre}</dt>
      <dd className="text-right font-medium">{valor}</dd>
    </div>
  )
}
