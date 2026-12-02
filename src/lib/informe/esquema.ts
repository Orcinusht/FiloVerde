// Informe con IA: forma de la respuesta (zod) y comprobación de las cifras (funciones PURAS).
//
// La IA NO escribe números: cita referencias del paquete entre llaves ("{g.tipo.combinada.yield}")
// y apuestas como "[A12]". Al guardar, el código:
//  · quita (y cuenta) cada frase con una referencia que no existe o con una cifra escrita a mano;
//  · avisa en el propio informe de cuántas frases se quitaron;
//  · al mostrarlo, cambia cada referencia por su valor y cada [A12] por un enlace a la apuesta.

import { z } from 'zod'
import { fuerzaDeTexto } from './paquete.ts'

// Sin límites de longitud en el esquema (la API de salidas estructuradas no los admite todos): los
// recortes se hacen al limpiar (`limpiarInforme`).
const texto = z.string()
const evidencia = z.enum(['solida', 'indicio', 'anecdota'])
const hallazgo = z.object({
  titulo: z.string(),
  texto,
  evidencia,
  n_ref: z.string().describe('Referencia al número de apuestas que lo respalda, p. ej. "g.tipo.combinada.n"'),
})

export const esquemaInforme = z.object({
  resumen: z.array(texto).describe('3 a 6 frases cortas'),
  diagnostico: z.object({ texto, compatible_con_azar: z.enum(['si', 'no', 'no_se_sabe']) }),
  funciona: z.array(hallazgo).describe('Como mucho 6'),
  no_funciona: z.array(hallazgo).describe('Como mucho 6'),
  patrones: z.array(hallazgo).describe('Como mucho 8'),
  tiempos: z.object({
    aviso_registro: texto,
    hallazgos: z.array(hallazgo.extend({ medida: z.enum(['medido', 'estimado']) })).describe('Como mucho 8'),
    precipitacion_probable: texto,
    que_mejoraria: texto,
  }),
  reglas: z
    .array(
      z.object({
        regla: z.string(),
        dato: texto,
        n_ref: z.string().describe('Referencia al n que la respalda (p. ej. "g.orden_dia.1_a_del_dia.n" o "r.n")'),
        ambito: z.enum(['registro', 'conducta']).describe('registro = hábito de anotar mejor tus apuestas; conducta = cómo apuestas'),
        revisar_tras_apuestas: z.number().int().describe('Entre 10 y 1000'),
      }),
    )
    .describe('Como mucho 8'),
  experimentos: z.array(z.object({ idea: z.string(), como_medirlo: texto, apuestas_necesarias: z.number().int() })).describe('Como mucho 5'),
  limitaciones: z.array(texto).describe('Como mucho 8'),
  cambios_desde_anterior: texto.nullable(),
})
// Lo que se guarda: lo de la IA más lo que decide el código (regla firme o hipótesis).
export type InformeIA = Omit<z.infer<typeof esquemaInforme>, 'reglas'> & {
  reglas: (z.infer<typeof esquemaInforme>['reglas'][number] & { tipo?: 'regla' | 'hipotesis' })[]
}

// ---------- Comprobación de referencias y cifras ----------

const REF = /\{([a-z0-9_.]+)\}/g
const APUESTA = /\[A\d{1,5}\]/g

// ¿Una frase tiene un problema? (referencia que no existe o una cifra escrita sin referencia)
export function problemaDeFrase(frase: string, cifras: Record<string, string>, mapa: Record<string, string>): 'referencia' | 'cifra' | null {
  for (const m of frase.matchAll(REF)) if (!(m[1] in cifras)) return 'referencia'
  for (const m of frase.matchAll(APUESTA)) if (!(m[0].slice(1, -1) in mapa)) return 'referencia'
  const sin = frase.replace(REF, '').replace(APUESTA, '')
  return /\d/.test(sin) ? 'cifra' : null
}

// Divide en frases (punto, signo de cierre o salto de línea seguidos de espacio).
const frases = (t: string) => t.split(/(?<=[.!?…])\s+|\n+/).filter((f) => f.trim())

type Evidencia = 'solida' | 'indicio' | 'anecdota'
const ORDEN: Record<Evidencia, number> = { anecdota: 0, indicio: 1, solida: 2 }

export type Limpieza = {
  quitadas: number
  motivos: { referencia: number; cifra: number; vacio?: number; sin_evidencia?: number; a_limitaciones?: number }
}

// Con menos apuestas resueltas que esto, las reglas de conducta son siempre hipótesis.
export const N_MIN_REGLAS = 30
// Un hallazgo necesita título y una explicación con contenido (no basta "(n = 6)").
const PALABRAS_MINIMAS = 4
const tieneContenido = (t: string) => t.replace(/\{[^}]*\}|\[A\d+\]/g, ' ').split(/\s+/).filter((w) => /\p{L}/u.test(w)).length >= PALABRAS_MINIMAS

// Limpia un texto: quita las frases con problemas y lo cuenta.
function limpiarTexto(t: string, cifras: Record<string, string>, mapa: Record<string, string>, l: Limpieza): string {
  const buenas: string[] = []
  for (const f of frases(t)) {
    const p = problemaDeFrase(f, cifras, mapa)
    if (p) {
      l.quitadas++
      l.motivos[p]++
    } else buenas.push(f.trim())
  }
  return buenas.join(' ')
}

// Recorre todo el informe; los campos numéricos de reglas y experimentos son plazos, no cifras
// de tus datos, y no se tocan. Además:
//  · un hallazgo sin título o sin explicación con contenido se quita (motivo "vacio");
//  · un hallazgo sobre DATOS QUE FALTAN (n_ref "q.…") no es un patrón: pasa a Limitaciones;
//  · "Lo que funciona" solo admite grupos con datos A FAVOR y evidencia de indicio o sólida;
//    "Lo que no funciona", solo grupos EN CONTRA (si no, fuera: motivo "sin_evidencia");
//  · la fuerza la pone el código (la IA nunca puede subirla);
//  · una regla de conducta respaldada solo por una anécdota, o con menos de 30 apuestas, es "hipótesis".
export function limpiarInforme(inf: InformeIA, cifras: Record<string, string>, mapa: Record<string, string>): { informe: InformeIA; limpieza: Limpieza } {
  const l: Limpieza = { quitadas: 0, motivos: { referencia: 0, cifra: 0, vacio: 0, sin_evidencia: 0, a_limitaciones: 0 } }
  const t = (s: string) => limpiarTexto(s.slice(0, 1500), cifras, mapa, l)
  const entre = (v: number, a: number, b: number) => Math.min(b, Math.max(a, Math.round(v)))
  const quitar = (motivo: keyof Limpieza['motivos']) => {
    l.quitadas++
    l.motivos[motivo] = (l.motivos[motivo] ?? 0) + 1
  }
  const deCalidad: string[] = []
  type Exigencia = 'a_favor' | 'en_contra' | null
  const h = <H extends { titulo: string; texto: string; n_ref: string }>(xs: H[], max: number, exige: Exigencia = null, grupo = false): H[] =>
    xs.slice(0, max).flatMap((x) => {
      const ref = x.n_ref.replace(/[{}]/g, '').trim()
      if (!(ref in cifras)) {
        quitar('referencia')
        return []
      }
      if (ref.startsWith('q.')) {
        // Dato que falta → Limitaciones (frase hecha por el código con sus referencias).
        const base = ref.replace(/\.n$/, '')
        deCalidad.push(`{${base}.n} {${base}.etiqueta}: complétalas para que el informe pueda compararlas.`)
        l.motivos.a_limitaciones = (l.motivos.a_limitaciones ?? 0) + 1
        return []
      }
      const base = ref.replace(/\.n$/, '')
      const esGrupo = /^[gx]\./.test(ref)
      const signo = cifras[`${base}.signo`]
      const delCodigo = fuerzaDeTexto(cifras[`${base}.fuerza`])
      if (grupo && !esGrupo) {
        quitar('sin_evidencia')
        return []
      }
      if (exige === 'a_favor' && (signo !== 'a favor' || !delCodigo || delCodigo === 'anecdota')) {
        quitar('sin_evidencia')
        return []
      }
      if (exige === 'en_contra' && signo !== 'en contra') {
        quitar('sin_evidencia')
        return []
      }
      const titulo = t(x.titulo)
      const cuerpo = t(x.texto)
      if (!titulo.trim() || !tieneContenido(cuerpo)) {
        quitar('vacio')
        return []
      }
      const ev = (x as unknown as { evidencia: Evidencia }).evidencia
      const evidencia = delCodigo && ORDEN[delCodigo] < ORDEN[ev] ? delCodigo : ev
      return [{ ...x, evidencia, n_ref: ref, titulo: titulo.slice(0, 140), texto: cuerpo }]
    })
  const nTotal = Number((cifras['t.n'] ?? '0').replace(/\./g, '')) || 0
  const informe: InformeIA = {
    resumen: inf.resumen.slice(0, 6).map(t).filter(Boolean),
    diagnostico: { ...inf.diagnostico, texto: t(inf.diagnostico.texto) },
    funciona: h(inf.funciona, 6, 'a_favor', true),
    no_funciona: h(inf.no_funciona, 6, 'en_contra', true),
    patrones: h(inf.patrones, 8, null, true),
    tiempos: {
      aviso_registro: t(inf.tiempos.aviso_registro),
      hallazgos: h(inf.tiempos.hallazgos, 8),
      precipitacion_probable: t(inf.tiempos.precipitacion_probable),
      que_mejoraria: t(inf.tiempos.que_mejoraria),
    },
    reglas: inf.reglas.slice(0, 8).flatMap((r) => {
      const regla = t(r.regla)
      const dato = t(r.dato)
      if (!regla) return []
      const ref = (r.n_ref ?? '').replace(/[{}]/g, '').trim()
      const fz = fuerzaDeTexto(cifras[ref.replace(/\.n$/, '.fuerza')])
      const tipo: 'regla' | 'hipotesis' =
        r.ambito === 'registro' ? 'regla' : nTotal < N_MIN_REGLAS || !fz || fz === 'anecdota' ? 'hipotesis' : 'regla'
      return [{ ...r, regla, dato, n_ref: ref, tipo, revisar_tras_apuestas: entre(r.revisar_tras_apuestas, 10, 1000) }]
    }),
    experimentos: inf.experimentos.slice(0, 5).flatMap((e) => {
      const idea = t(e.idea)
      return idea ? [{ ...e, idea, como_medirlo: t(e.como_medirlo), apuestas_necesarias: entre(e.apuestas_necesarias, 5, 2000) }] : []
    }),
    limitaciones: [...inf.limitaciones.slice(0, 8).map(t).filter(Boolean), ...[...new Set(deCalidad)].map(t).filter(Boolean)],
    cambios_desde_anterior: inf.cambios_desde_anterior == null ? null : t(inf.cambios_desde_anterior) || null,
  }
  // Reglas: primero las de hábito de registro cuando hay pocas apuestas.
  if (nTotal < N_MIN_REGLAS) informe.reglas.sort((a, b) => (a.ambito === 'registro' ? 0 : 1) - (b.ambito === 'registro' ? 0 : 1))
  return { informe, limpieza: l }
}

// ¿Merece la pena el reintento automático (como mucho uno)? Si se han quitado muchas frases.
export const QUITADAS_PARA_REINTENTAR = 4

// ---------- Para mostrar ----------

export type Trozo = { tipo: 'texto'; valor: string } | { tipo: 'cifra'; valor: string } | { tipo: 'apuesta'; clave: string; id: string | null; descriptor?: string }

// Parte un texto ya limpio en trozos: texto normal, cifras (resueltas) y enlaces a apuestas.
export function trozos(t: string, cifras: Record<string, string>, mapa: Record<string, string>, descriptores: Record<string, string> = {}): Trozo[] {
  const out: Trozo[] = []
  const re = /\{([a-z0-9_.]+)\}|\[(A\d{1,5})\]/g
  let i = 0
  for (const m of t.matchAll(re)) {
    if (m.index! > i) out.push({ tipo: 'texto', valor: t.slice(i, m.index) })
    if (m[1]) out.push({ tipo: 'cifra', valor: cifras[m[1]] ?? '—' })
    else out.push({ tipo: 'apuesta', clave: m[2], id: mapa[m[2]] ?? null, ...(descriptores[m[2]] ? { descriptor: descriptores[m[2]] } : {}) })
    i = m.index! + m[0].length
  }
  if (i < t.length) out.push({ tipo: 'texto', valor: t.slice(i) })
  return out
}
