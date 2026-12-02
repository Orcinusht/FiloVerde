// Informe con IA: PAQUETE DE DATOS determinista (función PURA). El código calcula TODAS las cifras y
// las guarda con una referencia ("g.tipo.combinada.yield"); la IA solo interpreta y cita esas
// referencias, y el código pone los números al mostrar el informe. Mismas reglas que Análisis:
// solo resueltas con resultado; las de crédito suman al beneficio pero no entran en importe, yield
// ni acierto; hora de España. Sin ids, emails ni nombres de usuario: cada apuesta es "A1", "A2"…

import { normalizar } from '../apuestas/catalogo.ts'
import { NOMBRE_TIPO, type TipoApuesta } from '../apuestas/estados.ts'
import { isoALocal } from '../apuestas/fechas.ts'
import {
  NOMBRE_DIA,
  claveSegmento,
  compararFecha,
  esCredito,
  esResuelta,
  metricas,
  resumen,
  type ApuestaAnalisis,
  type SeleccionAnalisis,
} from '../analisis/calculos.ts'
import { aciertoFrenteACuotas, benjaminiHochberg, fuerza, mediana, pValor, wilson, yieldConError, type Fuerza } from './estadistica.ts'
import { SIN_FAMILIA, esDeJugador, familiaDe } from './familias.ts'
import { FRANJAS, auditarRegistro, calcularTiempos, type Tiempo } from './tiempos.ts'

export const VERSION_PAQUETE = 1

export type SeleccionInforme = SeleccionAnalisis & { evento_fecha: string | null; evento_hora: string | null; pronostico: string | null }
export type ApuestaInforme = Omit<ApuestaAnalisis, 'selecciones'> & { recuperar_perdidas: boolean; selecciones: SeleccionInforme[] }

// Grupos más pequeños que esto no entran (ni como anécdota).
export const N_MIN_GRUPO = 3
// Cruces de dos dimensiones: solo con al menos este número de apuestas.
export const N_MIN_CRUCE = 15

// ---------- Formato (español) ----------
const nf = (d: number) => new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d })
export const euros = (c: number) => `${nf(2).format(c / 100)} €`
export const eurosSigno = (c: number) => `${c > 0 ? '+' : c < 0 ? '−' : ''}${nf(2).format(Math.abs(c) / 100)} €`
export const pct = (v: number | null, d = 1) => (v == null ? '—' : `${nf(d).format(v * 100)} %`)
const puntos = (v: number | null) => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${nf(1).format(Math.abs(v) * 100)} puntos`)
const decimal = (v: number | null, d = 2) => (v == null ? '—' : nf(d).format(v))
const entero = (v: number) => nf(0).format(v)
const pTxt = (p: number | null) => (p == null ? '—' : p < 0.001 ? 'menos de 0,001' : nf(3).format(p))
const fechaTxt = (dia: string) => {
  const [y, m, d] = dia.split('-')
  return `${Number(d)}/${Number(m)}/${y}`
}

function slug(t: string): string {
  return (
    normalizar(t)
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'x'
  )
}
const limpio = (t: string | null | undefined, max = 60) => (t ?? '').replace(/[|\n\r]+/g, ' ').trim().slice(0, max)

// ---------- Datos derivados por apuesta ----------

export type Derivada = {
  a: ApuestaInforme
  clave: string
  t: Tiempo
  nSel: number
  familias: string[] // de sus selecciones (sin repetir)
  deJugador: boolean
  importeRel: number | null // importe / mediana de las 20 anteriores (sin crédito)
  fueraDePatron: string[] // motivos
  rasgosPrecipitacion: string[]
}

const cuentaAnalisis = (a: Pick<ApuestaAnalisis, 'estado' | 'resultado_economico'>) => esResuelta(a) && a.resultado_economico != null

export function derivar(apuestas: ApuestaInforme[]): Derivada[] {
  const res = apuestas.filter(cuentaAnalisis).sort((x, y) => compararFecha(x as unknown as ApuestaAnalisis, y as unknown as ApuestaAnalisis))
  const claves = res.map((_, i) => `A${i + 1}`)
  const tiempos = calcularTiempos(
    res.map((a, i) => ({ clave: claves[i], fecha: a.fecha, created_at: a.created_at, en_directo: a.en_directo, resultado: Number(a.resultado_economico), selecciones: a.selecciones })),
  )
  // Cuotas de "fuera de patrón": lo que pesa menos del 5 % de tus apuestas.
  const total = res.length
  const cuenta = (f: (a: ApuestaInforme) => string[]) => {
    const m = new Map<string, number>()
    for (const a of res) for (const v of new Set(f(a))) m.set(v, (m.get(v) ?? 0) + 1)
    return m
  }
  const ligas = (a: ApuestaInforme) => a.selecciones.map((s) => (normalizar(s.liga) ? `${normalizar(s.deporte)}·${normalizar(s.liga)}` : '')).filter(Boolean)
  const fams = (a: ApuestaInforme) => [...new Set(a.selecciones.map((s) => familiaDe(s.mercado, s.pronostico)))]
  const nLigas = cuenta(ligas)
  const nDeportes = cuenta((a) => [normalizar(a.deporte)].filter(Boolean))
  const nFamilias = cuenta(fams)
  const raro = (m: Map<string, number>, v: string) => total >= 20 && (m.get(v) ?? 0) / total < 0.05

  const previas: number[] = []
  return res.map((a, i) => {
    const t = tiempos[i]
    const familias = fams(a)
    const propias = previas.slice(-20)
    const med = propias.length >= 5 ? mediana(propias) : null
    const importeRel = !esCredito(a) && med ? Number(a.importe) / med : null
    if (!esCredito(a)) previas.push(Number(a.importe))
    const fuera: string[] = []
    if (ligas(a).some((l) => raro(nLigas, l))) fuera.push('liga poco habitual')
    if (normalizar(a.deporte) && raro(nDeportes, normalizar(a.deporte))) fuera.push('deporte poco habitual')
    if (familias.some((f) => f !== SIN_FAMILIA && raro(nFamilias, f))) fuera.push('mercado poco habitual')
    if (importeRel != null && importeRel >= 2) fuera.push('importe muy alto para ti')
    const rasgos: string[] = []
    if (t.trasPerdida) rasgos.push(t.trasPerdida === 'probable' ? 'tras una pérdida (probable)' : 'tras una pérdida (posible)')
    if (a.en_directo && !a.viendo_partido) rasgos.push('en directo sin ver el partido')
    if (importeRel != null && importeRel >= 1.5) rasgos.push('importe alto')
    if (fuera.length) rasgos.push('fuera de tu patrón')
    if (t.ordenEnDia >= 5) rasgos.push('5.ª o más del día')
    if (a.cuota_total != null && Number(a.cuota_total) >= 4) rasgos.push('cuota alta')
    return {
      a,
      clave: claves[i],
      t,
      nSel: a.selecciones.length,
      familias,
      deJugador: a.selecciones.some((s) => esDeJugador(s.mercado)),
      importeRel,
      fueraDePatron: fuera,
      rasgosPrecipitacion: rasgos,
    }
  })
}

// ---------- Dimensiones (agrupaciones) ----------

type Dimension = { id: string; nombre: string; valores: (d: Derivada) => string[] }

const tramoCuota = (c: number | null) =>
  c == null ? 'Sin cuota' : c <= 1.5 ? 'Hasta 1,50' : c <= 2 ? '1,51 – 2,00' : c <= 3 ? '2,01 – 3,00' : c <= 5 ? '3,01 – 5,00' : 'Más de 5,00'
const tramoNSel = (n: number) => (n <= 1 ? '1 selección' : n === 2 ? '2 selecciones' : n === 3 ? '3 selecciones' : n <= 5 ? '4-5 selecciones' : '6 o más selecciones')
const tramoImporte = (r: number | null) => (r == null ? 'Sin referencia (primeras o con crédito)' : r < 0.75 ? 'Bajo para ti (<0,75×)' : r < 1.5 ? 'Normal para ti' : 'Alto para ti (≥1,5×)')
const tramoOrden = (o: number) => (o === 1 ? '1.ª del día' : o <= 3 ? '2.ª-3.ª del día' : o <= 5 ? '4.ª-5.ª del día' : '6.ª o más del día')
const tramoDia = (n: number) => (n <= 2 ? 'Días con 1-2 apuestas' : n <= 5 ? 'Días con 3-5 apuestas' : n <= 9 ? 'Días con 6-9 apuestas' : 'Días con 10 o más')

export function dimensiones(conEstrategia: boolean): Dimension[] {
  const d: Dimension[] = [
    { id: 'tipo', nombre: 'Tipo de apuesta', valores: (x) => [NOMBRE_TIPO[x.a.tipo as TipoApuesta] ?? x.a.tipo] },
    { id: 'nsel', nombre: 'Número de selecciones', valores: (x) => [tramoNSel(x.nSel)] },
    { id: 'cuota', nombre: 'Cuota total', valores: (x) => [tramoCuota(x.a.cuota_total == null ? null : Number(x.a.cuota_total))] },
    { id: 'casa', nombre: 'Casa', valores: (x) => [claveSegmento(x.a as unknown as ApuestaAnalisis, 'casa').texto] },
    { id: 'deporte', nombre: 'Deporte', valores: (x) => [claveSegmento(x.a as unknown as ApuestaAnalisis, 'deporte').texto] },
    { id: 'liga', nombre: 'Liga', valores: (x) => [claveSegmento(x.a as unknown as ApuestaAnalisis, 'liga').texto] },
    { id: 'mercado', nombre: 'Mercado (texto)', valores: (x) => [claveSegmento(x.a as unknown as ApuestaAnalisis, 'mercado').texto] },
    { id: 'familia', nombre: 'Contiene una selección de la familia', valores: (x) => x.familias },
    { id: 'familia_unica', nombre: 'Familia de toda la apuesta', valores: (x) => [x.familias.length === 1 ? x.familias[0] : 'Varias familias'] },
    { id: 'jugador', nombre: 'Mercados de jugador', valores: (x) => [x.deJugador ? 'Con mercado de jugador' : 'Sin mercado de jugador'] },
    { id: 'directo', nombre: 'Directo', valores: (x) => [!x.a.en_directo ? 'Pre-partido' : x.a.viendo_partido ? 'Directo viendo' : 'Directo sin ver'] },
    { id: 'precipitada', nombre: 'Marcada como precipitada', valores: (x) => [x.a.precipitada ? 'Sí' : 'No'] },
    { id: 'promo', nombre: 'Promoción', valores: (x) => [x.a.promo_tipo ? `Promoción: ${x.a.promo_tipo}` : 'Sin promoción'] },
    { id: 'dia_semana', nombre: 'Día de la semana del partido', valores: (x) => [NOMBRE_DIA[new Date(`${x.t.dia}T12:00:00Z`).getUTCDay() || 7]] },
    { id: 'franja', nombre: 'Hora de inicio del (último) partido', valores: (x) => [x.t.franja ?? 'Sin hora'] },
    { id: 'importe_rel', nombre: 'Importe frente a tu mediana reciente', valores: (x) => [tramoImporte(x.importeRel)] },
    { id: 'orden_dia', nombre: 'Orden dentro del día (estimado)', valores: (x) => [tramoOrden(x.t.ordenEnDia)] },
    { id: 'apuestas_dia', nombre: 'Apuestas ese día', valores: (x) => [tramoDia(x.t.apuestasDia)] },
    {
      id: 'tras_perdida',
      nombre: 'Tras una pérdida (estimado)',
      valores: (x) => [x.t.trasPerdida === 'probable' ? 'Tras pérdida: probable' : x.t.trasPerdida === 'posible' ? 'Tras pérdida: posible' : 'No tras pérdida'],
    },
    {
      id: 'racha_previa',
      nombre: 'Racha justo antes (estimado)',
      valores: (x) => [x.t.rachaPrevia <= -2 ? 'Tras 2 o más perdidas seguidas' : x.t.rachaPrevia >= 2 ? 'Tras 2 o más ganadas seguidas' : 'Sin racha'],
    },
    { id: 'simultaneas', nombre: 'Partidos a la vez (±15 min)', valores: (x) => [x.t.simultaneas > 0 ? 'Con otras apuestas a la vez' : 'Sola a esa hora'] },
    { id: 'fuera_patron', nombre: 'Fuera de tu patrón habitual', valores: (x) => [x.fueraDePatron.length ? 'Fuera de patrón' : 'Dentro de patrón'] },
  ]
  if (conEstrategia) d.splice(4, 0, { id: 'estrategia', nombre: 'Estrategia', valores: (x) => [claveSegmento(x.a as unknown as ApuestaAnalisis, 'estrategia').texto] })
  return d
}

// Valores que NO son un patrón sino un problema de calidad de datos (falta el dato): no forman grupos;
// van al bloque de calidad para que la IA los ponga en Limitaciones.
export const SIN_DATO_POR_DIMENSION: Record<string, string[]> = {
  casa: ['Sin casa'],
  estrategia: ['Sin estrategia'],
  deporte: ['Sin dato'],
  liga: ['Sin dato'],
  mercado: ['Sin dato'],
  cuota: ['Sin cuota'],
  franja: ['Sin hora'],
  importe_rel: ['Sin referencia (primeras o con crédito)'],
  familia: [SIN_FAMILIA],
  familia_unica: [SIN_FAMILIA],
}
export const esSinDato = (dim: string, valor: string) => (SIN_DATO_POR_DIMENSION[dim] ?? []).includes(valor)

const min = (t: string) => t.charAt(0).toLowerCase() + t.slice(1)
const TIPO_FRASE: Record<string, string> = {
  Simple: 'apuestas simples',
  Combinada: 'apuestas combinadas',
  'Mismo partido': 'apuestas de mismo partido («crear apuesta»)',
  Sistema: 'apuestas de sistema',
}
const FRANJA_FRASE: Record<string, string> = {
  'Mañana (antes de 14:00)': 'partidos que empiezan antes de las 14:00',
  'Tarde (14:00-17:59)': 'partidos que empiezan entre las 14:00 y las 17:59',
  'Tarde-noche (18:00-20:59)': 'partidos que empiezan entre las 18:00 y las 20:59',
  'Noche (21:00 o más)': 'partidos que empiezan a las 21:00 o más tarde',
}

// Etiqueta en LENGUAJE NATURAL de un grupo (lo que lee el usuario). Nunca lleva el nombre interno de
// la dimensión. Ej.: ('apuestas_dia', 'Días con 3-5 apuestas') → "apuestas en días con 3 a 5 apuestas".
export function frase(dim: string, v: string): string {
  const rango = (t: string) => t.replace(/(\d+)-(\d+)/, '$1 a $2')
  switch (dim) {
    case 'tipo':
      return TIPO_FRASE[v] ?? `apuestas de tipo ${min(v)}`
    case 'nsel':
      return `apuestas de ${rango(v)}`
    case 'cuota':
      if (v.startsWith('Hasta ')) return `apuestas con cuota de hasta ${v.slice(6)}`
      if (v.startsWith('Más de ')) return `apuestas con cuota de más de ${v.slice(7)}`
      return `apuestas con cuota entre ${v.replace(' – ', ' y ')}`
    case 'casa':
      return `apuestas en ${v}`
    case 'estrategia':
      return `apuestas con la estrategia «${v}»`
    case 'deporte':
      return v === 'Mixto' ? 'apuestas que mezclan varios deportes' : `apuestas de ${min(v)}`
    case 'liga': {
      if (v === 'Varios') return 'apuestas que mezclan varias ligas'
      const [dep, liga] = v.split(' · ')
      return liga ? `apuestas de ${liga} (${min(dep)})` : `apuestas de ${v}`
    }
    case 'mercado':
      return v === 'Varios' ? 'apuestas que mezclan varios mercados' : `apuestas del mercado «${v}»`
    case 'familia':
      return `apuestas con alguna selección de ${min(v)}`
    case 'familia_unica':
      return v === 'Varias familias' ? 'apuestas que mezclan varios tipos de mercado' : `apuestas solo de ${min(v)}`
    case 'jugador':
      return v === 'Con mercado de jugador' ? 'apuestas con algún mercado de jugador' : 'apuestas sin mercados de jugador'
    case 'directo':
      return v === 'Pre-partido' ? 'apuestas hechas antes del partido' : v === 'Directo viendo' ? 'apuestas en directo viendo el partido' : 'apuestas en directo sin ver el partido'
    case 'precipitada':
      return v === 'Sí' ? 'apuestas que marcaste como precipitadas' : 'apuestas no marcadas como precipitadas'
    case 'promo':
      return v === 'Sin promoción' ? 'apuestas sin promoción' : `apuestas con promoción (${v.replace('Promoción: ', '')})`
    case 'dia_semana':
      return `apuestas de partidos en ${min(v)}`
    case 'franja':
      return `apuestas de ${FRANJA_FRASE[v] ?? min(v)}`
    case 'importe_rel':
      return v.startsWith('Bajo')
        ? 'apuestas con un importe bajo para ti (menos de 0,75 veces tu importe habitual)'
        : v.startsWith('Alto')
          ? 'apuestas con un importe alto para ti (1,5 veces tu importe habitual o más)'
          : 'apuestas con tu importe habitual'
    case 'orden_dia':
      return v.startsWith('1.ª')
        ? 'la primera apuesta de cada día'
        : v.startsWith('2.ª')
          ? 'la segunda o tercera apuesta del día'
          : v.startsWith('4.ª')
            ? 'la cuarta o quinta apuesta del día'
            : 'la sexta apuesta del día o posteriores'
    case 'apuestas_dia':
      return `apuestas en ${min(rango(v))}`
    case 'tras_perdida':
      return v.endsWith('probable')
        ? 'apuestas hechas probablemente justo después de una pérdida'
        : v.endsWith('posible')
          ? 'apuestas hechas posiblemente justo después de una pérdida'
          : 'apuestas no hechas justo después de una pérdida'
    case 'racha_previa':
      return v === 'Sin racha' ? 'apuestas sin racha previa' : `apuestas hechas ${min(v)}`
    case 'simultaneas':
      return v.startsWith('Con') ? 'apuestas con otros partidos tuyos a la misma hora' : 'apuestas sin otras tuyas a la misma hora'
    case 'fuera_patron':
      return v === 'Fuera de patrón' ? 'apuestas fuera de tu patrón habitual' : 'apuestas dentro de tu patrón habitual'
  }
  return min(v)
}

// Cruce: "apuestas de mismo partido («crear apuesta»), con alguna selección de remates a puerta".
export const fraseCruce = (a: string, va: string, b: string, vb: string) => `${frase(a, va)}, ${frase(b, vb).replace(/^apuestas /, '')}`

export const CRUCES: [string, string][] = [
  ['tipo', 'familia'],
  ['tipo', 'cuota'],
  ['directo', 'familia'],
  ['deporte', 'tipo'],
  ['jugador', 'tipo'],
  ['tipo', 'nsel'],
]

// ---------- Paquete ----------

export type Signo = 'a favor' | 'en contra' | 'sin diferencia'
// `etiqueta` en lenguaje natural; `n` del grupo y `nResto` de con quién se compara.
export type Grupo = { ref: string; etiqueta: string; n: number; nResto: number; fuerza: Fuerza; signo: Signo }
// Fuerza escrita para leer (la IA y la pantalla) ↔ código interno.
export const FUERZA_TXT: Record<Fuerza, string> = { solida: 'sólida', indicio: 'indicio', anecdota: 'anécdota' }
export const fuerzaDeTexto = (t: string | undefined): Fuerza | undefined =>
  t === 'sólida' || t === 'solida' ? 'solida' : t === 'indicio' ? 'indicio' : t === 'anécdota' || t === 'anecdota' ? 'anecdota' : undefined
export type Instantanea = { n: number; beneficio: number; yield: number | null; acierto: number | null; grupos: Record<string, { etiqueta: string; n: number; yield: number | null; fuerza: Fuerza }> }

export type Paquete = {
  version: number
  n: number
  desde: string | null // día de la primera apuesta resuelta (España)
  hasta: string | null
  cifras: Record<string, string>
  grupos: Grupo[]
  listas: Record<string, { texto: string; ref?: string }[]>
  avisos: string[] // datos que la IA debe tener en cuenta (sin cifras: las cifras van en `cifras`)
  tabla: string
  mapa: Record<string, string> // A1 → id de la apuesta (NO se envía a la IA; sirve para enlazar)
  descriptores: Record<string, string> // A1 → "Real Madrid - Barça · 5 nov" (NO se envía a la IA; solo pantalla)
  instantanea: Instantanea
}

type Stats = ReturnType<typeof estadisticas>
function estadisticas(lista: Derivada[]) {
  const m = metricas(lista.map((d) => d.a as unknown as ApuestaAnalisis))
  const propias = lista.filter((d) => !esCredito(d.a))
  const ye = yieldConError(propias.map((d) => ({ importe: Number(d.a.importe), resultado: Number(d.a.resultado_economico) })))
  return { m, ye, ic: wilson(m.ganadas, m.ganadas + m.perdidas) }
}

export function construirPaquete(apuestas: ApuestaInforme[], opciones: { anterior?: Instantanea | null } = {}): Paquete {
  const ds = derivar(apuestas)
  const cifras: Record<string, string> = {}
  const poner = (k: string, v: string) => {
    cifras[k] = v
  }
  const avisos: string[] = []
  const listas: Paquete['listas'] = {}

  // --- Totales (MISMA función que Análisis en "Todo") ---
  const r = resumen(ds.map((d) => d.a as unknown as ApuestaAnalisis))
  const dias = ds.map((d) => isoALocal(d.a.fecha).slice(0, 10)).sort()
  poner('t.n', entero(r.n))
  poner('t.importe', euros(r.importe))
  poner('t.beneficio', eurosSigno(r.beneficio))
  poner('t.yield', pct(r.yield))
  poner('t.acierto', pct(r.acierto))
  poner('t.ganadas', entero(r.ganadas))
  poner('t.perdidas', entero(r.perdidas))
  poner('t.cuota_media', decimal(r.cuotaMedia))
  poner('t.importe_medio', r.importeMedio == null ? '—' : euros(r.importeMedio))
  poner('t.n_credito', entero(r.nCredito))
  poner('t.beneficio_credito', eurosSigno(r.beneficioCredito))
  poner('t.mejor_racha', entero(r.rachas.mejor))
  poner('t.peor_racha', entero(r.rachas.peor))
  if (dias.length) {
    poner('t.desde', fechaTxt(dias[0]))
    poner('t.hasta', fechaTxt(dias.at(-1)!))
  }
  const totalStats = estadisticas(ds)
  if (totalStats.ye) {
    poner('t.yield_ic', totalStats.ye.se == null ? '—' : `de ${pct(totalStats.ye.y - 1.96 * totalStats.ye.se)} a ${pct(totalStats.ye.y + 1.96 * totalStats.ye.se)}`)
  }
  if (totalStats.ic) poner('t.acierto_ic', `de ${pct(totalStats.ic[0])} a ${pct(totalStats.ic[1])}`)

  // --- Acierto real frente al que implican tus cuotas (solo ganadas/perdidas, sin crédito) ---
  const az = aciertoFrenteACuotas(
    ds
      .filter((d) => !esCredito(d.a) && (d.a.estado === 'ganada' || d.a.estado === 'perdida') && d.a.cuota_total != null)
      .map((d) => ({ cuota: Number(d.a.cuota_total), ganada: d.a.estado === 'ganada' })),
  )
  poner('az.n', entero(az.n))
  poner('az.ganadas', entero(az.ganadas))
  poner('az.esperadas', decimal(az.esperadas, 1))
  poner('az.acierto_real', pct(az.n ? az.ganadas / az.n : null))
  poner('az.acierto_esperado', pct(az.n ? az.esperadas / az.n : null))
  poner('az.z', decimal(az.z, 2))
  // Frase COMPLETA (se cita sola, como una oración entera), nunca un "sí"/"no" suelto.
  poner(
    'az.conclusion',
    az.z == null
      ? 'Con estos datos no se puede comparar tu acierto con el que implican tus cuotas.'
      : Math.abs(az.z) < 1.96
        ? 'La diferencia entre tu acierto y el que implican tus cuotas está dentro de lo esperable por azar: con estos datos no se puede descartar la suerte.'
        : az.z > 0
          ? 'Aciertas más de lo que implican tus cuotas, y la diferencia es mayor de lo que suele explicar el azar.'
          : 'Aciertas menos de lo que implican tus cuotas, y la diferencia es mayor de lo que suele explicar el azar.',
  )
  avisos.push('Acierto esperado = suma de 1/cuota de las apuestas ganadas o perdidas (sin medias, cash out ni crédito). El margen de la casa hace que el esperado salga algo alto.')

  // --- Grupos por dimensión y cruces ---
  const conEstrategia = ds.some((d) => d.a.estrategia)
  if (!conEstrategia) avisos.push('Estrategia: ninguna apuesta tiene estrategia, así que no se puede analizar. Dilo en el informe en vez de analizarla.')
  const dims = dimensiones(conEstrategia)
  type Cand = { ref: string; etiqueta: string; etiquetaResto: string; dentro: Derivada[]; fuera: Derivada[] }
  const cands: Cand[] = []
  const valoresDe = new Map<string, Map<string, Derivada[]>>()
  for (const dim of dims) {
    const g = new Map<string, Derivada[]>()
    for (const d of ds) for (const v of new Set(dim.valores(d))) g.set(v, [...(g.get(v) ?? []), d])
    valoresDe.set(dim.id, g)
    const usados = new Set<string>()
    for (const [v, dentro] of g) {
      if (dentro.length < N_MIN_GRUPO || esSinDato(dim.id, v)) continue
      let s = slug(v)
      while (usados.has(s)) s += '_'
      usados.add(s)
      const set = new Set(dentro)
      cands.push({ ref: `g.${dim.id}.${s}`, etiqueta: frase(dim.id, v), etiquetaResto: 'el resto de tus apuestas', dentro, fuera: ds.filter((d) => !set.has(d)) })
    }
  }
  for (const [a, b] of CRUCES) {
    const ga = valoresDe.get(a)
    const gb = valoresDe.get(b)
    const da = dims.find((x) => x.id === a)
    const db = dims.find((x) => x.id === b)
    if (!ga || !gb || !da || !db) continue
    for (const [va, la] of ga)
      for (const [vb, lb] of gb) {
        if (esSinDato(a, va) || esSinDato(b, vb)) continue
        const setB = new Set(lb)
        const dentro = la.filter((d) => setB.has(d))
        if (dentro.length < N_MIN_CRUCE) continue
        // Comparación dentro de la misma fila de A (p. ej. mismo partido CON remates frente a SIN).
        const fuera = la.filter((d) => !setB.has(d))
        cands.push({ ref: `x.${a}_${b}.${slug(va)}__${slug(vb)}`, etiqueta: fraseCruce(a, va, b, vb), etiquetaResto: `el resto de ${frase(a, va)}`, dentro, fuera })
      }
  }
  const calc = cands.map((c) => {
    const s = estadisticas(c.dentro)
    const f = estadisticas(c.fuera)
    const dif = s.ye && f.ye ? s.ye.y - f.ye.y : null
    const se = s.ye?.se != null && f.ye?.se != null && c.dentro.length >= 5 && c.fuera.length >= 5 ? Math.sqrt(s.ye.se ** 2 + f.ye.se ** 2) : null
    return { c, s, f, dif, p: dif == null ? null : pValor(dif, se) }
  })
  const qs = benjaminiHochberg(calc.map((x) => x.p))
  const grupos: Grupo[] = []
  const inst: Instantanea = { n: r.n, beneficio: r.beneficio, yield: r.yield, acierto: r.acierto, grupos: {} }
  calc.forEach(({ c, s, f, dif, p }, i) => {
    const q = qs[i]
    const fz = fuerza(c.dentro.length, p, q)
    const k = c.ref
    const signo: Signo = dif == null || Math.abs(dif) < 0.0005 ? 'sin diferencia' : dif > 0 ? 'a favor' : 'en contra'
    poner(`${k}.etiqueta`, c.etiqueta)
    poner(`${k}.etiqueta_resto`, c.etiquetaResto)
    poner(`${k}.n`, entero(s.m.n))
    poner(`${k}.n_resto`, entero(f.m.n))
    // El MISMO n en todo el informe: el grupo frente a con quién se compara.
    poner(`${k}.comparacion`, `${entero(s.m.n)} ${s.m.n === 1 ? 'apuesta' : 'apuestas'} frente a ${entero(f.m.n)} del resto`)
    poner(`${k}.signo`, signo)
    poner(`${k}.importe`, euros(s.m.importe))
    poner(`${k}.beneficio`, eurosSigno(s.m.beneficio))
    poner(`${k}.yield`, pct(s.m.yield))
    if (s.ye?.se != null) poner(`${k}.yield_ic`, `de ${pct(s.ye.y - 1.96 * s.ye.se)} a ${pct(s.ye.y + 1.96 * s.ye.se)}`)
    poner(`${k}.acierto`, pct(s.m.acierto))
    if (s.ic) poner(`${k}.acierto_ic`, `de ${pct(s.ic[0])} a ${pct(s.ic[1])}`)
    poner(`${k}.yield_resto`, pct(f.m.yield))
    poner(`${k}.dif_yield`, puntos(dif))
    poner(`${k}.p`, pTxt(p))
    poner(`${k}.q`, pTxt(q))
    poner(`${k}.fuerza`, FUERZA_TXT[fz])
    grupos.push({ ref: k, etiqueta: c.etiqueta, n: s.m.n, nResto: f.m.n, fuerza: fz, signo })
    if (k.startsWith('g.')) inst.grupos[k] = { etiqueta: c.etiqueta, n: s.m.n, yield: s.m.yield, fuerza: fz }
  })
  avisos.push(
    `Cada grupo trae: etiqueta (en lenguaje natural: úsala con {….etiqueta} para nombrarlo), etiqueta_resto, n, n_resto, comparacion ("N apuestas frente a M del resto": úsala SIEMPRE que compares el grupo con el resto), signo (a favor, en contra o sin diferencia frente al resto), importe, beneficio, yield (con intervalo del 95 %), acierto (con intervalo), yield del resto, diferencia en puntos, p-valor, q-valor (corregido por ${calc.filter((x) => x.p != null).length} comparaciones) y fuerza (sólida, indicio o anécdota, calculada con reglas fijas). Los cruces "x." comparan dentro de la primera dimensión (p. ej. "Mismo partido con remates" frente a "Mismo partido sin remates").`,
  )

  // --- Familias de mercado: cobertura de la clasificación ---
  const sels = ds.flatMap((d) => d.a.selecciones)
  const sinFam = sels.filter((s) => familiaDe(s.mercado, s.pronostico) === SIN_FAMILIA)
  poner('f.selecciones', entero(sels.length))
  poner('f.sin_familia', entero(sinFam.length))
  poner('f.sin_familia_pct', pct(sels.length ? sinFam.length / sels.length : null))
  const topSin = new Map<string, number>()
  for (const s of sinFam) topSin.set(limpio(s.mercado) || '(vacío)', (topSin.get(limpio(s.mercado) || '(vacío)') ?? 0) + 1)
  listas.mercados_sin_familia = [...topSin]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([texto, n], i) => {
      poner(`f.sin_familia_top.${i + 1}`, entero(n))
      return { texto, ref: `f.sin_familia_top.${i + 1}` }
    })
  avisos.push('Las familias de mercado se asignan por palabras clave del texto del mercado: es una aproximación. Si ves una clasificación dudosa en la tabla, dilo.')

  // --- Calidad de los datos (NO son patrones: van en Limitaciones) ---
  const faltan: [string, string, (d: Derivada) => boolean][] = [
    ['sin_casa', 'apuestas sin casa anotada', (d) => !normalizar(d.a.casa)],
    ['sin_deporte', 'apuestas sin deporte anotado', (d) => !normalizar(d.a.deporte)],
    ['sin_liga', 'apuestas sin liga en ninguna selección', (d) => d.a.selecciones.every((x) => !normalizar(x.liga))],
    ['sin_mercado', 'apuestas sin mercado en alguna selección', (d) => d.a.selecciones.some((x) => !normalizar(x.mercado))],
    ['sin_cuota', 'apuestas sin cuota total', (d) => d.a.cuota_total == null],
    ['sin_hora', 'apuestas sin hora de partido', (d) => !d.t.horaUltimo],
  ]
  listas.calidad_de_datos = faltan.flatMap(([k, texto, f]) => {
    const n = ds.filter(f).length
    if (!n) return []
    poner(`q.${k}.n`, entero(n))
    poner(`q.${k}.etiqueta`, texto)
    return [{ texto, ref: `q.${k}.n` }]
  })
  avisos.push(
    'Calidad de datos (lista "calidad_de_datos", cifras q.*): son datos que faltan, NO patrones ni hábitos. Nunca los pongas en "funciona", "no_funciona", "patrones" ni en "tiempos": van en "limitaciones" (p. ej. "{q.sin_casa.n} {q.sin_casa.etiqueta}: anótala para poder compararlas").',
  )

  // --- Registro y tiempos ---
  const au = auditarRegistro(ds.map((d) => d.a), ds.map((d) => d.t))
  poner('r.n', entero(au.n))
  poner('r.con_hora', entero(au.conHora))
  poner('r.mediana_horas', au.medianaHorasTrasInicio == null ? '—' : `${decimal(au.medianaHorasTrasInicio, 1)} h`)
  poner('r.antes_del_inicio', entero(au.antesDelInicio))
  poner('r.mas_de_un_dia', entero(au.masDeUnDia))
  poner('r.tandas', entero(au.tandas))
  poner('r.mayor_tanda', entero(au.mayorTanda))
  poner('r.comparte_minuto', entero(au.comparteMinuto))
  avisos.push(
    'TIEMPOS. MEDIDO: día y hora de inicio de cada partido (r.con_hora apuestas los tienen), apuestas por día, partidos a la vez, directo/viendo/precipitada. ESTIMADO: fin del partido (inicio + duración típica: fútbol 1 h 55 min, baloncesto 2 h 15 min, tenis 2 h 30 min, otros 2 h 30 min), orden dentro del día, resultado de las apuestas anteriores, "tras una pérdida" (probable si la siguiente es en directo, porque se hizo tras empezar su partido; posible si es pre-partido) y rachas. NO SE PUEDE MEDIR: la hora a la que se hizo cada apuesta, los minutos entre apostar y el inicio, ni ráfagas de apuestas en pocos minutos: la fecha de la apuesta es la del último partido y el registro (created_at) suele hacerse horas después y por tandas (r.*).',
  )

  // Por día (MEDIDO: día del partido)
  const porDia = new Map<string, Derivada[]>()
  for (const d of ds) porDia.set(d.t.dia, [...(porDia.get(d.t.dia) ?? []), d])
  const diasLista = [...porDia.values()]
  poner('d.dias', entero(diasLista.length))
  poner('d.media_por_dia', decimal(diasLista.length ? ds.length / diasLista.length : null, 1))
  poner('d.max_por_dia', entero(Math.max(0, ...diasLista.map((l) => l.length))))
  poner('d.dias_negativos', entero(diasLista.filter((l) => l.reduce((s, d) => s + Number(d.a.resultado_economico), 0) < 0).length))

  // Cambios justo después de perder o de ganar (ESTIMADO: anterior conocida por su final estimado)
  const tras = (signo: 'G' | 'P') => ds.filter((d) => d.t.anteriores[0] === signo)
  for (const [k, lista] of [
    ['tras_p', tras('P')],
    ['tras_g', tras('G')],
  ] as const) {
    const rels = lista.map((d) => d.importeRel).filter((v): v is number => v != null)
    const s = estadisticas(lista)
    poner(`c.${k}.n`, entero(lista.length))
    poner(`c.${k}.importe_rel_medio`, rels.length ? `${decimal(rels.reduce((a, b) => a + b, 0) / rels.length)}×` : '—')
    poner(`c.${k}.pct_varias_selecciones`, pct(lista.length ? lista.filter((d) => d.nSel >= 2).length / lista.length : null))
    poner(`c.${k}.cuota_media`, decimal(lista.length ? lista.reduce((a, d) => a + Number(d.a.cuota_total ?? 0), 0) / lista.length : null))
    poner(`c.${k}.pct_directo`, pct(lista.length ? lista.filter((d) => d.a.en_directo).length / lista.length : null))
    poner(`c.${k}.pct_fuera_patron`, pct(lista.length ? lista.filter((d) => d.fueraDePatron.length).length / lista.length : null))
    poner(`c.${k}.yield`, pct(s.m.yield))
  }

  // Precipitación probable NO marcada (indicio): no marcadas con 2 o más rasgos
  const marcadas = ds.filter((d) => d.a.precipitada)
  const sospechosas = ds.filter((d) => !d.a.precipitada && d.rasgosPrecipitacion.length >= 2)
  const set = new Set([...marcadas, ...sospechosas])
  const normales = ds.filter((d) => !set.has(d))
  for (const [k, lista] of [
    ['marcadas', marcadas],
    ['sospechosas', sospechosas],
    ['normales', normales],
  ] as const) {
    const s = estadisticas(lista)
    poner(`pp.${k}.n`, entero(s.m.n))
    poner(`pp.${k}.beneficio`, eurosSigno(s.m.beneficio))
    poner(`pp.${k}.yield`, pct(s.m.yield))
    poner(`pp.${k}.acierto`, pct(s.m.acierto))
  }
  listas.precipitacion_probable = sospechosas
    .sort((a, b) => b.rasgosPrecipitacion.length - a.rasgosPrecipitacion.length || Number(a.a.resultado_economico) - Number(b.a.resultado_economico))
    .slice(0, 12)
    .map((d) => ({ texto: `[${d.clave}]: ${d.rasgosPrecipitacion.join(', ')}` }))
  avisos.push(
    'Precipitación probable: apuestas SIN la casilla "precipitada" con 2 o más rasgos (tras una pérdida, en directo sin ver el partido, importe alto, fuera de tu patrón, 5.ª o más del día, cuota alta). Es un indicio, nunca un hecho; la IA nunca cambia casillas.',
  )
  if (!ds.some((d) => d.a.recuperar_perdidas)) avisos.push('Ninguna apuesta tiene marcada la casilla "para recuperar pérdidas".')

  // Franjas con su orden (para que la IA las cite en orden)
  listas.franjas = FRANJAS.map((f) => ({ texto: f }))

  // --- Qué ha cambiado desde el último informe ---
  const ant = opciones.anterior
  if (ant) {
    poner('cambio.n_nuevas', entero(r.n - ant.n))
    poner('cambio.beneficio_antes', eurosSigno(ant.beneficio))
    poner('cambio.beneficio_dif', eurosSigno(r.beneficio - ant.beneficio))
    poner('cambio.yield_antes', pct(ant.yield))
    poner('cambio.yield_dif', puntos(ant.yield != null && r.yield != null ? r.yield - ant.yield : null))
    poner('cambio.acierto_antes', pct(ant.acierto))
    const cambiados = Object.entries(inst.grupos)
      .filter(([k, g]) => ant.grupos[k] && ant.grupos[k].fuerza !== g.fuerza)
      .map(([k, g]) => ({ texto: `${g.etiqueta}: antes ${ant.grupos[k].fuerza}, ahora ${g.fuerza}`, ref: `${k}.fuerza` }))
    listas.cambios_de_fuerza = cambiados.slice(0, 15)
  }

  // --- Tabla compacta (una fila por apuesta, sin ids) ---
  const cab =
    'clave|fecha|dia|tipo|n_sel|casa|deporte|ligas|mercados|familias|cuota|importe|importe_rel|resultado|estado|directo|viendo|precipitada|recuperar|promo|hora_inicio(medido)|orden_dia(estimado)|apuestas_dia|a_la_vez|anteriores(estimado)|tras_perdida(estimado)|racha_previa(estimado)|fuera_patron|rasgos_precipitacion'
  const si = (b: boolean) => (b ? 'sí' : 'no')
  const filas = ds.map((d) =>
    [
      d.clave,
      fechaTxt(d.t.dia),
      NOMBRE_DIA[new Date(`${d.t.dia}T12:00:00Z`).getUTCDay() || 7].slice(0, 3),
      d.a.tipo,
      d.nSel,
      limpio(d.a.casa, 25) || '-',
      limpio(d.a.deporte, 20) || '-',
      limpio([...new Set(d.a.selecciones.map((s) => limpio(s.liga, 30)).filter(Boolean))].join('; '), 60) || '-',
      limpio([...new Set(d.a.selecciones.map((s) => limpio(s.mercado, MAX_MERCADO)).filter(Boolean))].join('; '), MAX_MERCADOS_CELDA) || '-',
      d.familias.join('; '),
      d.a.cuota_total == null ? '-' : decimal(Number(d.a.cuota_total)),
      esCredito(d.a) ? `${euros(Number(d.a.importe))} (crédito)` : euros(Number(d.a.importe)),
      d.importeRel == null ? '-' : `${decimal(d.importeRel)}×`,
      eurosSigno(Number(d.a.resultado_economico)),
      d.a.estado,
      si(d.a.en_directo),
      si(d.a.viendo_partido),
      si(d.a.precipitada),
      si(d.a.recuperar_perdidas),
      d.a.promo_tipo ?? '-',
      d.t.horaUltimo ?? '-',
      d.t.ordenEnDia,
      d.t.apuestasDia,
      d.t.simultaneas,
      d.t.anteriores.join('') || '-',
      d.t.trasPerdida ?? 'no',
      d.t.rachaPrevia,
      d.fueraDePatron.join('; ') || '-',
      d.rasgosPrecipitacion.join('; ') || '-',
    ].join('|'),
  )

  return {
    version: VERSION_PAQUETE,
    n: r.n,
    desde: dias[0] ?? null,
    hasta: dias.at(-1) ?? null,
    cifras,
    grupos,
    listas,
    avisos,
    tabla: [cab, ...filas].join('\n'),
    mapa: Object.fromEntries(ds.map((d) => [d.clave, d.a.id])),
    descriptores: Object.fromEntries(ds.map((d) => [d.clave, descriptor(d)])),
    instantanea: inst,
  }
}

// Lo que recibe la IA: todo menos el mapa de ids, los descriptores (nombres de partidos) y la
// instantánea. Cada grupo va con su etiqueta en lenguaje natural (nunca el nombre interno).
export function paraIA(p: Paquete): string {
  const grupos = p.grupos.map((g) => ({ ref: g.ref, etiqueta: g.etiqueta, n: g.n, n_resto: g.nResto, fuerza: FUERZA_TXT[g.fuerza], signo: g.signo }))
  return JSON.stringify({ version: p.version, avisos: p.avisos, cifras: p.cifras, grupos, listas: p.listas, tabla: p.tabla })
}

// Texto de los mercados en la tabla: antes 40 caracteres por mercado y 90 por celda (se cortaban, p. ej.
// "Jugador - Faltas concedidas - Otras opciones"); ahora 120 y 300. Coste extra pequeño (ver pruebas).
export const MAX_MERCADO = 120
export const MAX_MERCADOS_CELDA = 300

// "Real Madrid - Barça · 5 nov" (+ "y 2 más" en combinadas). Solo para la pantalla del usuario.
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic']
export function descriptor(d: Pick<Derivada, 'a' | 't'>): string {
  const eventos = [...new Set(d.a.selecciones.map((s) => limpio(s.evento, 60)).filter(Boolean))]
  const [, m, dd] = d.t.dia.split('-').map(Number)
  const dia = m && dd ? `${dd} ${MESES_CORTOS[m - 1]}` : ''
  const ev = eventos.length ? `${eventos[0]}${eventos.length > 1 ? ` y ${eventos.length - 1} más` : ''}` : ''
  return [ev, dia].filter(Boolean).join(' · ')
}

export type { Stats }
