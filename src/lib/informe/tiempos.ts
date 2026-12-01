// Informe con IA: medidas de TIEMPO y de conducta (funciones PURAS). Las calcula el código y cada
// una viaja etiquetada como "medido" o "estimado"; la IA no calcula tiempos por su cuenta.
//
// Qué se sabe de verdad (auditoría del 2026-12-01, ver CLAUDE.md):
//  · MEDIDO: día y hora de inicio de cada partido (casi todas las selecciones la tienen).
//  · NO SE SABE: cuándo se hizo la apuesta. `apuestas.fecha` es la del último partido y `created_at`
//    es cuándo se REGISTRÓ (mediana ~3 h después del partido, por tandas).
//  · ESTIMADO: fin del partido = inicio + duración típica del deporte; con eso, qué apuestas ya
//    estaban resueltas antes de que empezara otra, el orden dentro del día y las rachas.

import { normalizar } from '../apuestas/catalogo.ts'
import { isoALocal, localAIso } from '../apuestas/fechas.ts'

// Duración típica (minutos, con descanso) por deporte. Es una APROXIMACIÓN.
export const DURACION_MIN: Record<string, number> = {
  futbol: 115,
  baloncesto: 135,
  tenis: 150,
  balonmano: 95,
  voleibol: 120,
  'futbol americano': 200,
  beisbol: 190,
  hockey: 150,
  'hockey hielo': 150,
  rugby: 105,
}
export const DURACION_POR_DEFECTO = 150
export const duracionMin = (deporte: string | null | undefined) => DURACION_MIN[normalizar(deporte)] ?? DURACION_POR_DEFECTO

// Ventana para "apuesta tras una pérdida": el partido de la siguiente empieza como mucho 4 h
// después del final estimado de la perdida.
export const VENTANA_TRAS_PERDIDA_H = 4
// Partidos "a la vez": inicios a ±15 min.
export const MINUTOS_SIMULTANEO = 15

export type SeleccionTiempo = { deporte: string | null; evento_fecha: string | null; evento_hora: string | null }
export type ApuestaTiempo = {
  clave: string // A1, A2… (sin ids)
  fecha: string // ISO (apuestas.fecha)
  created_at: string
  en_directo: boolean
  resultado: number // céntimos (resueltas)
  selecciones: SeleccionTiempo[]
}

export type Franja = 'Mañana (antes de 14:00)' | 'Tarde (14:00-17:59)' | 'Tarde-noche (18:00-20:59)' | 'Noche (21:00 o más)'
export const FRANJAS: Franja[] = ['Mañana (antes de 14:00)', 'Tarde (14:00-17:59)', 'Tarde-noche (18:00-20:59)', 'Noche (21:00 o más)']
export function franjaDe(hora: string | null): Franja | null {
  if (!hora) return null
  const h = Number(hora.slice(0, 2))
  return h < 14 ? FRANJAS[0] : h < 18 ? FRANJAS[1] : h < 21 ? FRANJAS[2] : FRANJAS[3]
}

export type Tiempo = {
  clave: string
  inicioPrimero: string | null // ISO del primer partido con hora (MEDIDO)
  inicioUltimo: string | null // ISO del último partido con hora (MEDIDO)
  horaUltimo: string | null // "HH:MM" en España (MEDIDO)
  franja: Franja | null
  dia: string // día del último partido en España (o el de la fecha de la apuesta)
  finEstimado: string | null // ESTIMADO
  ordenEnDia: number // 1, 2… por inicio del primer partido (ESTIMADO)
  apuestasDia: number // apuestas con el mismo día (MEDIDO)
  simultaneas: number // otras apuestas del día con inicio a ±15 min (MEDIDO)
  anteriores: ('G' | 'P' | '0')[] // 1-3 apuestas resueltas (estimado) ANTES del inicio de esta, la más reciente primero
  trasPerdida: null | 'probable' | 'posible' // ESTIMADO (probable = en directo: se hizo tras empezar)
  rachaPrevia: number // +k ganadas seguidas o −k perdidas seguidas justo antes (ESTIMADO)
  registroHoras: number | null // horas entre el inicio del último partido y el registro (MEDIDO)
}

const minutos = (iso: string) => Date.parse(iso) / 60000

function instante(s: SeleccionTiempo): string | null {
  const dia = (s.evento_fecha ?? '').slice(0, 10)
  const hora = (s.evento_hora ?? '').slice(0, 5)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || !/^\d{2}:\d{2}$/.test(hora)) return null
  return localAIso(`${dia}T${hora}`) ?? null
}

export function calcularTiempos(apuestas: ApuestaTiempo[]): Tiempo[] {
  const base = apuestas.map((a) => {
    const conHora = a.selecciones
      .map((s) => ({ s, t: instante(s) }))
      .filter((x): x is { s: SeleccionTiempo; t: string } => x.t != null)
      .sort((x, y) => minutos(x.t) - minutos(y.t))
    const primero = conHora[0]?.t ?? null
    const ultimo = conHora.at(-1)?.t ?? null
    const fin = conHora.length
      ? Math.max(...conHora.map((x) => minutos(x.t) + duracionMin(x.s.deporte)))
      : null
    const diaSel = a.selecciones.map((s) => (s.evento_fecha ?? '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().at(-1)
    const dia = ultimo ? isoALocal(ultimo).slice(0, 10) : (diaSel ?? isoALocal(a.fecha).slice(0, 10))
    return {
      a,
      primero,
      ultimo,
      fin: fin == null ? null : new Date(fin * 60000).toISOString(),
      dia,
      // Ancla para ordenar: inicio del primer partido; sin hora, la fecha de la apuesta.
      ancla: primero ? minutos(primero) : minutos(a.fecha),
    }
  })

  // Orden y recuentos por día.
  const porDia = new Map<string, typeof base>()
  for (const b of base) porDia.set(b.dia, [...(porDia.get(b.dia) ?? []), b])
  const ordenDia = new Map<string, number>()
  for (const lista of porDia.values()) {
    ;[...lista].sort((x, y) => x.ancla - y.ancla || minutos(x.a.created_at) - minutos(y.a.created_at)).forEach((b, i) => ordenDia.set(b.a.clave, i + 1))
  }

  // Resueltas conocidas por su final estimado (para "anteriores", "tras pérdida" y rachas).
  const conFin = base.filter((b) => b.fin).sort((x, y) => minutos(x.fin!) - minutos(y.fin!))
  const signo = (r: number): 'G' | 'P' | '0' => (r > 0 ? 'G' : r < 0 ? 'P' : '0')

  return base.map((b) => {
    const delDia = porDia.get(b.dia) ?? []
    let anteriores: ('G' | 'P' | '0')[] = []
    let trasPerdida: Tiempo['trasPerdida'] = null
    let rachaPrevia = 0
    if (b.primero) {
      const inicio = minutos(b.primero)
      const previas = conFin.filter((x) => x !== b && minutos(x.fin!) <= inicio)
      anteriores = previas.slice(-3).reverse().map((x) => signo(x.a.resultado))
      const ultimaPrevia = previas.at(-1)
      if (ultimaPrevia && ultimaPrevia.a.resultado < 0 && inicio - minutos(ultimaPrevia.fin!) <= VENTANA_TRAS_PERDIDA_H * 60) {
        trasPerdida = b.a.en_directo ? 'probable' : 'posible'
      }
      // Racha justo antes (los 0 ni rompen ni suman, como en Análisis).
      for (let i = previas.length - 1; i >= 0; i--) {
        const s = signo(previas[i].a.resultado)
        if (s === '0') continue
        if (rachaPrevia === 0) rachaPrevia = s === 'G' ? 1 : -1
        else if ((rachaPrevia > 0) === (s === 'G')) rachaPrevia += rachaPrevia > 0 ? 1 : -1
        else break
      }
    }
    const simultaneas = b.primero
      ? delDia.filter((x) => x !== b && x.primero && Math.abs(minutos(x.primero) - minutos(b.primero!)) <= MINUTOS_SIMULTANEO).length
      : 0
    const horaUltimo = b.ultimo ? isoALocal(b.ultimo).slice(11, 16) : null
    return {
      clave: b.a.clave,
      inicioPrimero: b.primero,
      inicioUltimo: b.ultimo,
      horaUltimo,
      franja: franjaDe(horaUltimo),
      dia: b.dia,
      finEstimado: b.fin,
      ordenEnDia: ordenDia.get(b.a.clave) ?? 1,
      apuestasDia: delDia.length,
      simultaneas,
      anteriores,
      trasPerdida,
      rachaPrevia,
      registroHoras: b.ultimo ? Math.round(((minutos(b.a.created_at) - minutos(b.ultimo)) / 60) * 10) / 10 : null,
    }
  })
}

// Cómo se registran las apuestas (MEDIDO con created_at): para avisar de qué medidas son estimadas.
export type AuditoriaRegistro = {
  n: number
  conHora: number // apuestas con hora de inicio del partido
  medianaHorasTrasInicio: number | null
  antesDelInicio: number // registradas antes de empezar su último partido
  masDeUnDia: number // registradas más de 24 h después
  tandas: number // grupos de registros separados por menos de 10 min
  mayorTanda: number
  comparteMinuto: number // apuestas que comparten el minuto de registro con otra
}

export function auditarRegistro(apuestas: { created_at: string }[], tiempos: Tiempo[]): AuditoriaRegistro {
  const horas = tiempos.map((t) => t.registroHoras).filter((h): h is number => h != null).sort((a, b) => a - b)
  const med = horas.length ? (horas.length % 2 ? horas[(horas.length - 1) / 2] : (horas[horas.length / 2 - 1] + horas[horas.length / 2]) / 2) : null
  const creados = apuestas.map((a) => minutos(a.created_at)).sort((a, b) => a - b)
  let tandas = 0
  let actual = 0
  let mayor = 0
  creados.forEach((t, i) => {
    if (i === 0 || t - creados[i - 1] > 10) {
      tandas++
      actual = 1
    } else actual++
    mayor = Math.max(mayor, actual)
  })
  const porMinuto = new Map<number, number>()
  for (const t of creados) porMinuto.set(Math.floor(t), (porMinuto.get(Math.floor(t)) ?? 0) + 1)
  return {
    n: apuestas.length,
    conHora: horas.length,
    medianaHorasTrasInicio: med,
    antesDelInicio: horas.filter((h) => h < 0).length,
    masDeUnDia: horas.filter((h) => h > 24).length,
    tandas,
    mayorTanda: mayor,
    comparteMinuto: [...porMinuto.values()].filter((v) => v > 1).reduce((s, v) => s + v, 0),
  }
}
