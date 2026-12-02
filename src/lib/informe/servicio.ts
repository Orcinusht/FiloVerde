// Informe con IA: el FLUJO completo (crear, avanzar, reintentar, guardar) sin claves ni base de
// datos concretas: recibe un "almacén" (la tabla informes_ia con la sesión del usuario) y unos
// "lotes" (la API de lotes de Anthropic). Así se prueba entero con una API simulada.
//
// Reglas:
//  · Un solo informe "generando" por usuario y 3 al día (lo impide también la base de datos).
//  · Lote de Anthropic: se envía una petición y se consulta hasta que termina; si cierras la app,
//    al volver a la pantalla se sigue consultando (nada se pierde).
//  · Nunca se cobra dos veces: avanzar es idempotente (cambios condicionados al lote actual).
//  · Como mucho UN reintento automático: si la respuesta no vale (rechazo, cortada, forma mala, error
//    del servidor de Anthropic) o si se quitaron muchas frases con cifras no comprobables. El coste de
//    cada intento se guarda.

import { esquemaInforme, limpiarInforme, QUITADAS_PARA_REINTENTAR, type InformeIA, type Limpieza } from './esquema.ts'
import { construirPaquete, type ApuestaInforme, type Instantanea, type Paquete } from './paquete.ts'
import { AVISO_REINTENTO, VERSION_PROMPT, peticionLote } from './prompt.ts'

export const MAX_INTENTOS = 2
export const LIMITE_DIARIO = 3
export const POCAS_APUESTAS = 50
export const CADUCA_HORAS = 25 // la API de lotes caduca a las 24 h

// ---------- Interfaces ----------

export type Uso = { entrada: number; salida: number; cacheEscritos: number; cacheLeidos: number }
export type ResultadoLote =
  | { tipo: 'en_curso' }
  | { tipo: 'ok'; modelo: string; texto: string | null; stop: string | null; uso: Uso }
  | { tipo: 'error'; reintentable: boolean; detalle: string }

export interface Lotes {
  crear(peticion: ReturnType<typeof peticionLote>): Promise<string> // id del lote
  consultar(loteId: string): Promise<ResultadoLote>
}

export type Intento = {
  lote: string
  resultado: string
  entrada: number
  salida: number
  coste_usd: number | null
  quitadas?: number
  // Diagnóstico de una respuesta con forma inesperada (solo lo ve el dueño; se vacía al borrar el informe):
  error_validacion?: string // p. ej. "reglas.0.ambito: invalid_value" o "json: no es JSON válido"
  fragmento?: string // los primeros 1.500 caracteres de la respuesta rechazada
}

export const MAX_FRAGMENTO = 1500

// Al borrar un informe: el detalle de cada intento se conserva (coste), pero sin el texto rechazado.
export const sinFragmentos = (xs: Intento[] | null | undefined): Intento[] =>
  (xs ?? []).map((x) => {
    const copia = { ...x }
    delete copia.fragmento
    return copia
  })

export type FilaInforme = {
  id: string
  created_at: string
  estado: 'generando' | 'listo' | 'error'
  borrado: boolean
  n_apuestas: number
  desde: string | null
  hasta: string | null
  modelo: string
  version_prompt: number
  lote_id: string | null
  intentos: number
  intentos_detalle: Intento[]
  tokens_entrada: number
  tokens_salida: number
  coste_usd: number | null
  contenido: ContenidoInforme | null
  cifras: CifrasGuardadas | null
  error: string | null
}

// Lo que se guarda al crear: el paquete que vio la IA (para comprobar y mostrar las cifras).
export type CifrasGuardadas = {
  valores: Record<string, string>
  mapa: Record<string, string>
  descriptores?: Record<string, string> // A1 → "Evento · 5 nov" (solo pantalla; desde v2)
  instantanea: Instantanea
  paquete: string
}
export type ContenidoInforme = { informe: InformeIA; limpieza: Limpieza }

export type ErrorAlmacen = 'generando' | 'limite_diario' | 'otro'
export interface Almacen {
  insertar(f: Pick<FilaInforme, 'n_apuestas' | 'desde' | 'hasta' | 'modelo' | 'version_prompt' | 'cifras'>): Promise<{ id: string } | { error: ErrorAlmacen }>
  leer(id: string): Promise<FilaInforme | null>
  // Cambia la fila SOLO si sigue "generando" con ese lote (evita dobles cobros y carreras).
  actualizarSi(id: string, loteActual: string | null, cambios: Partial<FilaInforme>): Promise<boolean>
  ultimaInstantanea(): Promise<Instantanea | null>
}

export type Coste = (modelo: string, uso: Uso) => number | null

// ---------- Mensajes ----------

export const MENSAJES = {
  generando: 'Ya hay un informe generándose. Espera a que termine.',
  limite_diario: `Ya has generado ${LIMITE_DIARIO} informes hoy. Podrás generar otro mañana.`,
  sin_apuestas: 'Todavía no tienes apuestas resueltas: no hay nada que analizar.',
  no_se_pudo: 'No se ha podido empezar el informe. Inténtalo de nuevo en unos minutos.',
  rechazo: 'La IA no ha querido hacer este informe. Prueba más tarde.',
  incompleto: 'El informe salió cortado.',
  forma: 'La respuesta de la IA no tenía la forma esperada.',
  caducado: 'El informe tardó demasiado y se canceló (la API de lotes lo deja a las 24 h).',
  lote: 'Anthropic no pudo procesar el informe.',
} as const

// ---------- Crear ----------

export async function crearInforme(
  o: { apuestas: ApuestaInforme[]; modelo: string; almacen: Almacen; lotes: Lotes },
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const anterior = await o.almacen.ultimaInstantanea()
  const paquete = construirPaquete(o.apuestas, { anterior })
  if (paquete.n === 0) return { ok: false, error: MENSAJES.sin_apuestas }
  const fila = await o.almacen.insertar({
    n_apuestas: paquete.n,
    desde: paquete.desde,
    hasta: paquete.hasta,
    modelo: o.modelo,
    version_prompt: VERSION_PROMPT,
    cifras: guardar(paquete),
  })
  if ('error' in fila) return { ok: false, error: fila.error === 'otro' ? MENSAJES.no_se_pudo : MENSAJES[fila.error] }
  try {
    const lote = await o.lotes.crear(peticionLote({ id: fila.id, modelo: o.modelo, paquete }))
    await o.almacen.actualizarSi(fila.id, null, { lote_id: lote })
    return { ok: true, id: fila.id }
  } catch (e) {
    // Sin lote no hay cobro: el informe queda como error (cuenta para el límite diario, como en la BD).
    await o.almacen.actualizarSi(fila.id, null, { estado: 'error', error: MENSAJES.no_se_pudo })
    throw e
  }
}

const guardar = (p: Paquete): CifrasGuardadas => ({
  valores: p.cifras,
  mapa: p.mapa,
  descriptores: p.descriptores,
  instantanea: p.instantanea,
  // El paquete exacto que vio la IA (texto), para el reintento sin volver a leer tus datos.
  paquete: JSON.stringify(p),
})

// ---------- Avanzar (consultar el lote y, si acabó, guardar) ----------

export type Interpretado = { ok: true; informe: InformeIA } | { ok: false; motivo: keyof typeof MENSAJES; error?: string }

// Qué falló, solo con NOMBRES de campos y tipos de error (nunca el texto): "reglas.0.ambito: invalid_value".
export function interpretar(texto: string | null, stop: string | null): Interpretado {
  if (stop === 'refusal') return { ok: false, motivo: 'rechazo' }
  if (stop === 'max_tokens') return { ok: false, motivo: 'incompleto' }
  if (!texto) return { ok: false, motivo: 'forma', error: 'sin texto en la respuesta' }
  let json: unknown
  try {
    json = JSON.parse(texto)
  } catch {
    return { ok: false, motivo: 'forma', error: 'json: no es JSON válido' }
  }
  const v = esquemaInforme.safeParse(json)
  if (v.success) return { ok: true, informe: v.data }
  const error = v.error.issues
    .slice(0, 8)
    .map((i) => `${i.path.join('.') || '(raíz)'}: ${i.code}`)
    .join('; ')
  return { ok: false, motivo: 'forma', error: error.slice(0, 500) }
}

export async function avanzarInforme(o: { id: string; almacen: Almacen; lotes: Lotes; coste: Coste; ahora?: Date }): Promise<FilaInforme | null> {
  const f = await o.almacen.leer(o.id)
  if (!f || f.estado !== 'generando' || !f.lote_id || f.lote_id.startsWith('reintentando:')) return f
  const intentosHechos = Number(f.intentos ?? 1)
  const ahora = o.ahora ?? new Date()
  const r = await o.lotes.consultar(f.lote_id)
  if (r.tipo === 'en_curso') {
    if (ahora.getTime() - Date.parse(f.created_at) > CADUCA_HORAS * 3600_000) {
      await o.almacen.actualizarSi(f.id, f.lote_id, { estado: 'error', error: MENSAJES.caducado })
      return o.almacen.leer(o.id)
    }
    return f
  }

  const intentos = [...(f.intentos_detalle ?? [])]
  // La base de datos puede devolver los numéricos como texto ("0.304000"): siempre a número.
  let tokensE = Number(f.tokens_entrada ?? 0)
  let tokensS = Number(f.tokens_salida ?? 0)
  let coste = f.coste_usd == null ? null : Number(f.coste_usd)
  let motivoFallo: keyof typeof MENSAJES | null = null
  let reintentable = false
  let listo: ContenidoInforme | null = null

  if (r.tipo === 'error') {
    intentos.push({ lote: f.lote_id, resultado: `error: ${r.detalle}`.slice(0, 200), entrada: 0, salida: 0, coste_usd: 0 })
    motivoFallo = 'lote'
    reintentable = r.reintentable
  } else {
    const c = o.coste(r.modelo, r.uso)
    const entrada = r.uso.entrada + r.uso.cacheEscritos + r.uso.cacheLeidos
    tokensE += entrada
    tokensS += r.uso.salida
    coste = c == null ? coste : (coste ?? 0) + c
    const res = interpretar(r.texto, r.stop)
    if (!res.ok) {
      motivoFallo = res.motivo
      reintentable = true
      const diag =
        res.motivo === 'forma'
          ? { error_validacion: res.error ?? 'forma inesperada', ...(r.texto ? { fragmento: r.texto.slice(0, MAX_FRAGMENTO) } : {}) }
          : {}
      // Al registro de Vercel: solo el lote, el motivo y los nombres de los campos (sin texto ni datos).
      if (res.motivo === 'forma') console.error('[informe:forma]', { lote: f.lote_id, intento: intentosHechos, error: res.error, caracteres: r.texto?.length ?? 0 })
      intentos.push({ lote: f.lote_id, resultado: res.motivo, entrada, salida: r.uso.salida, coste_usd: c, ...diag })
    } else {
      const { informe, limpieza } = limpiarInforme(res.informe, f.cifras?.valores ?? {}, f.cifras?.mapa ?? {})
      intentos.push({ lote: f.lote_id, resultado: 'ok', entrada, salida: r.uso.salida, coste_usd: c, quitadas: limpieza.quitadas })
      listo = { informe, limpieza }
      // Solo las cifras no comprobables justifican pagar un reintento (los hallazgos vacíos o sin datos
      // a favor se quitan y se avisan, sin más).
      if (limpieza.motivos.referencia + limpieza.motivos.cifra >= QUITADAS_PARA_REINTENTAR && intentosHechos < MAX_INTENTOS) reintentable = true
    }
  }
  const comunes = { intentos_detalle: intentos, tokens_entrada: tokensE, tokens_salida: tokensS, coste_usd: coste }

  // ¿Un reintento? (como mucho uno). Primero se "reserva" el lote para que dos consultas a la vez no
  // creen dos lotes (y no se pague dos veces).
  if (reintentable && intentosHechos < MAX_INTENTOS && f.cifras?.paquete) {
    const reserva = `reintentando:${f.lote_id}`
    if (!(await o.almacen.actualizarSi(f.id, f.lote_id, { ...comunes, lote_id: reserva, intentos: intentosHechos + 1 }))) return o.almacen.leer(o.id)
    try {
      const paquete = JSON.parse(f.cifras.paquete) as Paquete
      const lote = await o.lotes.crear(peticionLote({ id: f.id, modelo: f.modelo, paquete, aviso: listo ? AVISO_REINTENTO : null }))
      await o.almacen.actualizarSi(f.id, reserva, { lote_id: lote })
    } catch {
      // No se pudo reintentar: se guarda lo que haya (el informe con frases quitadas) o el error.
      await o.almacen.actualizarSi(f.id, reserva, listo ? { estado: 'listo', contenido: listo } : { estado: 'error', error: textoError(motivoFallo) })
    }
    return o.almacen.leer(o.id)
  }

  await o.almacen.actualizarSi(f.id, f.lote_id, listo ? { ...comunes, estado: 'listo', contenido: listo } : { ...comunes, estado: 'error', error: textoError(motivoFallo) })
  return o.almacen.leer(o.id)
}

function textoError(m: keyof typeof MENSAJES | null): string {
  return `${MENSAJES[m ?? 'lote']} No se ha podido completar el informe; si se cobró algo, aparece en el coste.`
}
