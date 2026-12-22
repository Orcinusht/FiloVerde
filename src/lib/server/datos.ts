import 'server-only'
import { connection } from 'next/server'
import { createClient as crearClienteSupabase } from '@/lib/supabase/server'
import { apuestasPendientes, type ApuestaPendiente } from './pendientes'
import { leerCatalogo } from './catalogo'
import type { Catalogo } from '@/lib/apuestas/catalogo'
import type { EstadoApuesta, EstadoSeleccion, TipoApuesta } from '@/lib/apuestas/estados'

// Lecturas de la base de datos (siempre con la sesión del usuario: RLS aplica).

import type { Opcion } from '@/lib/apuestas/formulario'
import { leerUltimaCasa } from '@/lib/apuestas/casa-tanda'
import { registrarError, usuarioActual } from './capturas'
export type { Opcion }

export type FilaApuesta = {
  id: string
  fecha: string
  tipo: TipoApuesta
  importe: number
  divisa: string
  cuota_total: number | null
  estado: EstadoApuesta
  resultado_economico: number | null
  casa: string | null
  deporte: string | null // deporte resumen (o "Mixto")
  en_directo: boolean
  precipitada: boolean
  promo_tipo: string | null
  n_selecciones: number
  primer_evento: string | null
}

export type DetalleApuesta = {
  id: string
  casa_id: string | null
  estrategia_id: string | null
  tipo: TipoApuesta
  fecha: string
  hecha_el: string | null
  importe: number
  divisa: string
  cuota_total: number | null
  ganancia_potencial: number | null
  estado: EstadoApuesta
  resultado_economico: number | null
  notas: string | null
  imagen_origen: string | null
  en_directo: boolean
  viendo_partido: boolean
  precipitada: boolean
  recuperar_perdidas: boolean
  promo_tipo: string | null
  promo_cuota_original: number | null
  promo_aumento: number | null
  promo_credito: number | null
  promo_base: string | null
  selecciones: {
    evento: string | null
    liga: string | null
    deporte: string | null
    mercado: string | null
    pronostico: string | null
    cuota: number | null
    estado: EstadoSeleccion
    evento_fecha: string | null
    evento_hora: string | null
  }[]
}

// Estas lecturas son siempre del momento (datos del usuario): nunca se prerenderizan.
async function createClient() {
  await connection()
  return crearClienteSupabase()
}

const num = (v: unknown) => (v == null ? null : Number(v))

export async function listarCasas(): Promise<Opcion[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('casas_apuestas').select('id, nombre, archivada').order('nombre')
  if (error) throw error
  return data ?? []
}

export async function listarEstrategias(): Promise<Opcion[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('estrategias').select('id, nombre, archivada').order('nombre')
  if (error) throw error
  return data ?? []
}

export const POR_PAGINA = 50

export async function listarApuestas(filtros: {
  estado?: string
  casa?: string
  deporte?: string
  directo?: boolean
  precipitada?: boolean
  promo?: boolean
  pagina?: number
}) {
  const supabase = await createClient()
  const pagina = Math.max(0, filtros.pagina ?? 0)
  let q = supabase
    .from('apuestas')
    .select(
      'id, fecha, tipo, importe, divisa, cuota_total, estado, resultado_economico, deporte, en_directo, precipitada, promo_tipo, casas_apuestas(nombre), selecciones(evento, pronostico, orden)',
      { count: 'exact' },
    )
    .order('fecha', { ascending: false })
    .order('created_at', { ascending: false })
    .range(pagina * POR_PAGINA, pagina * POR_PAGINA + POR_PAGINA - 1)
  if (filtros.estado) q = q.eq('estado', filtros.estado)
  if (filtros.deporte) q = q.eq('deporte', filtros.deporte)
  if (filtros.directo) q = q.eq('en_directo', true)
  if (filtros.precipitada) q = q.eq('precipitada', true)
  if (filtros.promo) q = q.not('promo_tipo', 'is', null)
  if (filtros.casa === 'sin') q = q.is('casa_id', null)
  else if (filtros.casa) q = q.eq('casa_id', filtros.casa)

  const { data, error, count } = await q
  if (error) throw error
  const filas: FilaApuesta[] = (data ?? []).map((a) => {
    const casa = a.casas_apuestas as unknown as { nombre: string } | null
    const sels = ((a.selecciones ?? []) as { evento: string | null; pronostico: string | null; orden: number }[]).sort(
      (x, y) => x.orden - y.orden,
    )
    return {
      id: a.id,
      fecha: a.fecha,
      tipo: a.tipo,
      importe: Number(a.importe),
      divisa: a.divisa,
      cuota_total: num(a.cuota_total),
      estado: a.estado,
      resultado_economico: num(a.resultado_economico),
      casa: casa?.nombre ?? null,
      deporte: a.deporte ?? null,
      en_directo: a.en_directo === true,
      precipitada: a.precipitada === true,
      promo_tipo: a.promo_tipo ?? null,
      n_selecciones: sels.length,
      primer_evento: sels[0]?.evento ?? sels[0]?.pronostico ?? null,
    }
  })
  return { filas, total: count ?? filas.length }
}

export async function obtenerApuesta(id: string): Promise<DetalleApuesta | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('apuestas')
    .select(
      'id, casa_id, estrategia_id, tipo, fecha, hecha_el, importe, divisa, cuota_total, ganancia_potencial, estado, resultado_economico, notas, imagen_origen, en_directo, viendo_partido, precipitada, recuperar_perdidas, promo_tipo, promo_cuota_original, promo_aumento, promo_credito, promo_base, selecciones(evento, liga, deporte, mercado, pronostico, cuota, estado, evento_fecha, evento_hora, orden)',
    )
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  if (!data) return null
  const sels = [...((data.selecciones ?? []) as (DetalleApuesta['selecciones'][number] & { orden: number })[])].sort(
    (x, y) => x.orden - y.orden,
  )
  return {
    ...data,
    importe: Number(data.importe),
    cuota_total: num(data.cuota_total),
    ganancia_potencial: num(data.ganancia_potencial),
    resultado_economico: num(data.resultado_economico),
    promo_cuota_original: num(data.promo_cuota_original),
    promo_aumento: num(data.promo_aumento),
    promo_credito: num(data.promo_credito),
    selecciones: sels.map((s) => ({ ...s, cuota: num(s.cuota) })),
  } as DetalleApuesta
}

export type ResumenCosteIA = {
  totalLecturas: number
  totalUsd: number
  mesLecturas: number
  mesUsd: number
  medioUsd: number | null
  fallidas: number // fallos que sí se cobraron (no cuentan como lecturas)
  fallidasUsd: number
  modelos: string[]
  // Coste medio por versión de las instrucciones (1 = antes del catálogo de deportes).
  porVersion: { version: number; lecturas: number; medioUsd: number | null }[]
}

export async function resumenCosteIA(): Promise<ResumenCosteIA> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('transcripciones')
    .select('modelo, resultado, coste_usd, created_at, version_instrucciones')
    .order('created_at', { ascending: false })
    .limit(5000)
  if (error) throw error
  const todas = data ?? []
  // Lecturas = las que la IA llegó a hacer bien (también "no es una apuesta"). Los fallos que
  // Anthropic SÍ cobra (respuesta cortada, rechazo, datos rotos) se cuentan aparte; los intentos
  // saturados o con límite no se cobran ni se guardan.
  const filas = todas.filter((f) => f.resultado !== 'error')
  const fallos = todas.filter((f) => f.resultado === 'error')
  const ahora = new Date()
  const inicioMes = new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), 1)).toISOString()
  const coste = (f: { coste_usd: unknown }) => Number(f.coste_usd ?? 0)
  const delMes = filas.filter((f) => f.created_at >= inicioMes)
  const conCoste = filas.filter((f) => f.coste_usd != null)
  const totalUsd = todas.reduce((s, f) => s + coste(f), 0)
  return {
    totalLecturas: filas.length,
    totalUsd,
    mesLecturas: delMes.length,
    mesUsd: todas.filter((f) => f.created_at >= inicioMes).reduce((s, f) => s + coste(f), 0),
    medioUsd: conCoste.length ? conCoste.reduce((s, f) => s + coste(f), 0) / conCoste.length : null,
    fallidas: fallos.length,
    fallidasUsd: fallos.reduce((s, f) => s + coste(f), 0),
    modelos: [...new Set(filas.slice(0, 50).map((f) => f.modelo))],
    porVersion: [...new Set(filas.map((f) => f.version_instrucciones ?? 1))]
      .sort((a, b) => a - b)
      .map((version) => {
        const de = filas.filter((f) => (f.version_instrucciones ?? 1) === version)
        const con = de.filter((f) => f.coste_usd != null)
        return {
          version,
          lecturas: de.length,
          medioUsd: con.length ? con.reduce((x, f) => x + coste(f), 0) / con.length : null,
        }
      }),
  }
}

// Apuestas leídas por la IA que quedaron sin revisar (p. ej. se cerró la app a mitad).
export async function listarPendientes(): Promise<ApuestaPendiente[]> {
  const supabase = await createClient()
  return apuestasPendientes(supabase)
}

// Catálogo de deportes y ligas del usuario.
export async function obtenerCatalogo(): Promise<Catalogo> {
  return leerCatalogo(await createClient())
}

// Casa de la última apuesta guardada (para preseleccionar la "Casa de esta tanda"). Si falla, null:
// el selector queda en "Que la detecte la IA" y el error va al log.
export async function ultimaCasaUsada(): Promise<string | null> {
  // Fuera del try: la sesión (y el aviso de Next al prerenderizar) siguen su curso normal.
  const supabase = await createClient()
  const userId = await usuarioActual(supabase)
  if (!userId) return null
  try {
    return await leerUltimaCasa(supabase, userId)
  } catch (e) {
    registrarError('apuestas:ultima-casa', e)
    return null
  }
}

// Cuántas apuestas están PENDIENTES DE RESULTADO ("Por resolver"; no confundir con las capturas
// "sin revisar"). Solo las del usuario de la sesión (RLS). Si falla, 0 (el chip no sale).
export async function contarPorResolver(): Promise<number> {
  const supabase = await createClient()
  const { count, error } = await supabase.from('apuestas').select('id', { count: 'exact', head: true }).eq('estado', 'pendiente')
  if (error) {
    registrarError('apuestas:por-resolver', error)
    return 0
  }
  return count ?? 0
}
