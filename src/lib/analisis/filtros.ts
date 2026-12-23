// Filtros combinables de Análisis y desglose de una fila del detalle. Funciones PURAS (las prueba
// `npm test`). Un filtro es una condición "segmento = valor" con la MISMA clave que usa Por segmento,
// así que filtrar por LaLiga deja exactamente las apuestas de la fila LaLiga.
//
// Dos reglas, según lo que se mida:
//  · DINERO: la apuesta cuenta solo si TODAS sus selecciones coinciden (regla de siempre).
//  · ACIERTO POR SELECCIÓN: cuenta cada selección que coincide, también dentro de una combinada.

import { normalizar } from '../apuestas/catalogo.ts'
import {
  SEGMENTOS_TODOS,
  SIN_DATO,
  VARIOS,
  aciertos,
  claveSegmento,
  claveSeleccion,
  esResuelta,
  segmentar,
  type ApuestaAnalisis,
  type FilaAcierto,
  type FilaSegmento,
  type PeticionDetalle,
  type Segmento,
} from './calculos.ts'

export type Condicion = { seg: Segmento; clave: string }

// Parámetro de la dirección de cada filtro (en el orden del panel). Llevan "f" delante para no chocar
// con los de siempre ("casa" es la de Gráficas).
export const FILTROS = {
  fliga: 'liga',
  fdeporte: 'deporte',
  ffamilia: 'familia',
  fmercado: 'mercado',
  fdirecto: 'directo',
  fcuota: 'cuota',
  fpromo: 'promo',
  fcasa: 'casa',
} as const satisfies Record<string, Segmento>
export type ParamFiltro = keyof typeof FILTROS
export const PARAMS_FILTRO = Object.keys(FILTROS) as ParamFiltro[]

// Directo tiene tres filas en Por segmento (pre-partido, viendo, sin ver); el filtro, dos.
export const DIRECTO = '#Directo'

export function leerFiltros(valor: (k: string) => string): Condicion[] {
  return PARAMS_FILTRO.flatMap((k) => {
    const clave = valor(k)
    return clave && clave.length <= 300 ? [{ seg: FILTROS[k], clave }] : []
  })
}

const DE_SELECCION: Segmento[] = ['liga', 'deporte', 'familia', 'mercado']
// "Varios" y "Mixto" solo existen en la apuesta entera: una selección suelta nunca lo es.
const esDeSeleccion = (c: Condicion) => DE_SELECCION.includes(c.seg) && c.clave !== `#${VARIOS}` && c.clave !== normalizar('Mixto')

const coincide = (c: Condicion, clave: string) => (c.clave === DIRECTO ? clave.startsWith(DIRECTO) : clave === c.clave)

export const filtrarApuestas = (apuestas: ApuestaAnalisis[], cs: Condicion[]): ApuestaAnalisis[] =>
  cs.length ? apuestas.filter((a) => cs.every((c) => coincide(c, claveSegmento(a, c.seg).clave))) : apuestas

// Las apuestas con SOLO las selecciones que cumplen (para contar aciertos). Mismo id que la original.
export function filtrarSelecciones(apuestas: ApuestaAnalisis[], cs: Condicion[]): ApuestaAnalisis[] {
  if (!cs.length) return apuestas
  const deSel = cs.filter(esDeSeleccion)
  const deApuesta = filtrarApuestas(apuestas, cs.filter((c) => !esDeSeleccion(c)))
  if (!deSel.length) return deApuesta
  return deApuesta.flatMap((a) => {
    const selecciones = a.selecciones.filter((s) => deSel.every((c) => coincide(c, claveSeleccion(a, s, c.seg).clave)))
    return selecciones.length ? [{ ...a, selecciones }] : []
  })
}

// Resueltas que tienen alguna selección de las pedidas pero se quedan fuera del dinero por mezclar.
export function mezcladas(apuestas: ApuestaAnalisis[], cs: Condicion[]): number {
  const dentro = new Set(filtrarApuestas(apuestas, cs).map((a) => a.id))
  return filtrarSelecciones(apuestas, cs).filter((a) => esResuelta(a) && a.resultado_economico != null && !dentro.has(a.id)).length
}

// ---------- Opciones del panel ----------

export type OpcionFiltro = { clave: string; texto: string; n: number }
export type FiltroPanel = { param: ParamFiltro; nombre: string; valor: string; textoValor: string; opciones: OpcionFiltro[] }

// Texto de un valor que no está en el periodo elegido (la clave no lleva mayúsculas ni tildes).
const textoDeClave = (c: string) => {
  const t = c.replace(/^#/, '')
  return t.charAt(0).toUpperCase() + t.slice(1)
}

// Los valores que hay en las apuestas recibidas (el periodo, SIN filtrar), por nº de apuestas.
export function panelFiltros(apuestas: ApuestaAnalisis[], cs: Condicion[]): FiltroPanel[] {
  return PARAMS_FILTRO.map((param) => {
    const seg = FILTROS[param]
    let opciones: OpcionFiltro[] = segmentar(apuestas, seg, 'n').map((f) => ({ clave: f.clave, texto: f.etiqueta, n: f.n }))
    if (seg === 'directo') {
      const en = opciones.filter((o) => o.clave.startsWith(DIRECTO))
      opciones = opciones.filter((o) => !o.clave.startsWith(DIRECTO))
      if (en.length) opciones.push({ clave: DIRECTO, texto: 'Directo', n: en.reduce((s, o) => s + o.n, 0) })
    } else if (DE_SELECCION.includes(seg)) {
      // Las que solo aparecen mezcladas con otras: 0 en dinero, pero sí en aciertos.
      const ya = new Set(opciones.map((o) => o.clave))
      for (const f of aciertos(apuestas, seg)) if (!ya.has(f.clave) && f.clave !== `#${SIN_DATO}`) opciones.push({ clave: f.clave, texto: f.etiqueta, n: 0 })
    }
    const valor = cs.find((c) => c.seg === seg)?.clave ?? ''
    if (valor && !opciones.some((o) => o.clave === valor)) opciones.push({ clave: valor, texto: textoDeClave(valor), n: 0 })
    return { param, nombre: SEGMENTOS_TODOS[seg], valor, textoValor: opciones.find((o) => o.clave === valor)?.texto ?? '', opciones }
  })
}

// ---------- "Desglosar por" en el detalle ----------

export const DESGLOSES = ['liga', 'familia', 'mercado', 'directo', 'cuota', 'promo'] as const satisfies readonly Segmento[]
export type DesglosePor = (typeof DESGLOSES)[number]
export const esDesglose = (v: unknown): v is DesglosePor => (DESGLOSES as readonly unknown[]).includes(v)

// Agrupación de la fila abierta: no tiene sentido desglosarla por ella misma (ni un mercado por familia).
export function desglosesPara(p: PeticionDetalle | null): DesglosePor[] {
  const de = p ? (p.vista === 'seg' ? p.seg : p.por) : null
  return DESGLOSES.filter((d) => d !== de && !(de === 'mercado' && d === 'familia'))
}

export type Desglose = {
  dinero: FilaSegmento[] | null // las apuestas de la fila, repartidas (null: la fila es de aciertos)
  aciertos: FilaAcierto[] | null // selecciones de la fila, también las de combinadas
}

// `apuestas`: las del periodo SIN filtrar (o las del día del balance, con `p` = null y sin filtros).
export function desglosar(apuestas: ApuestaAnalisis[], cs: Condicion[], p: PeticionDetalle | null, por: DesglosePor): Desglose {
  if (p?.vista === 'aciertos') {
    const suyas = filtrarSelecciones(apuestas, [...cs, { seg: p.por, clave: p.clave }])
    return { dinero: null, aciertos: aciertos(suyas, por, p.tipo) }
  }
  const todas = p ? [...cs, { seg: p.seg, clave: p.clave }] : cs
  return {
    dinero: segmentar(filtrarApuestas(apuestas, todas), por, 'n'),
    aciertos: DE_SELECCION.includes(por) ? aciertos(filtrarSelecciones(apuestas, todas), por) : null,
  }
}
