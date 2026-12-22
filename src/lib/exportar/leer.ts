import type { SupabaseClient } from '@supabase/supabase-js'
import {
  COLUMNAS_APUESTAS,
  COLUMNAS_SELECCIONES,
  COLUMNAS_MOVIMIENTOS,
  generarCsv,
  leerTodo,
  ordenarSelecciones,
  type ApuestaExportar,
  type SeleccionExportar,
  type MovimientoExportar,
} from './csv.ts'

// Copia de seguridad en CSV: lecturas para /api/exportar/*. Sin claves: usa el cliente con la
// sesión del usuario que le pasa la ruta (RLS aplica) y, además, filtra por su id, que sale de la
// sesión en el servidor (nunca del navegador). Lee en tandas de 1000. Se prueba con un cliente falso.

const COLS_APUESTA =
  'id, fecha, casa_id, estrategia_id, tipo, deporte, importe, divisa, cuota_total, ganancia_potencial, estado, ' +
  'resultado_economico, notas, en_directo, viendo_partido, precipitada, recuperar_perdidas, precipitada_momento, ' +
  'promo_tipo, promo_cuota_original, promo_aumento, promo_base, promo_credito, created_at, updated_at, hecha_el'

const COLS_SELECCION =
  'id, apuesta_id, orden, evento, deporte, liga, mercado, pronostico, cuota, evento_fecha, evento_hora, estado, created_at, updated_at'

type FilaApuesta = Omit<ApuestaExportar, 'casa' | 'estrategia'> & { casa_id: string | null; estrategia_id: string | null }

export type Exportacion = { csv: string; filas: number }

async function nombres(supabase: SupabaseClient, tabla: 'casas_apuestas' | 'estrategias', userId: string) {
  const filas = await leerTodo<{ id: string; nombre: string }>(async (desde, hasta) => {
    const { data, error } = await supabase
      .from(tabla)
      .select('id, nombre')
      .eq('user_id', userId)
      .order('id')
      .range(desde, hasta)
    if (error) throw error
    return data ?? []
  })
  return new Map(filas.map((f) => [f.id, f.nombre]))
}

// Apuestas de la más antigua a la más reciente (fecha, luego creación, luego id: orden fijo
// para que las tandas no se salten ni repitan filas).
async function leerApuestas(supabase: SupabaseClient, userId: string): Promise<FilaApuesta[]> {
  return leerTodo<FilaApuesta>(async (desde, hasta) => {
    const { data, error } = await supabase
      .from('apuestas')
      .select(COLS_APUESTA)
      .eq('user_id', userId)
      .order('fecha')
      .order('created_at')
      .order('id')
      .range(desde, hasta)
    if (error) throw error
    return (data ?? []) as unknown as FilaApuesta[]
  })
}

export async function exportarApuestas(supabase: SupabaseClient, userId: string): Promise<Exportacion> {
  const filas = await leerApuestas(supabase, userId)
  if (filas.length === 0) return { csv: '', filas: 0 }
  const [casas, estrategias] = await Promise.all([
    nombres(supabase, 'casas_apuestas', userId),
    nombres(supabase, 'estrategias', userId),
  ])
  const apuestas: ApuestaExportar[] = filas.map(({ casa_id, estrategia_id, ...a }) => ({
    ...a,
    casa: casa_id ? (casas.get(casa_id) ?? null) : null,
    estrategia: estrategia_id ? (estrategias.get(estrategia_id) ?? null) : null,
  }))
  return { csv: generarCsv(COLUMNAS_APUESTAS, apuestas), filas: apuestas.length }
}

export async function exportarSelecciones(supabase: SupabaseClient, userId: string): Promise<Exportacion> {
  const apuestas = await leerTodo<{ id: string }>(async (desde, hasta) => {
    const { data, error } = await supabase
      .from('apuestas')
      .select('id')
      .eq('user_id', userId)
      .order('fecha')
      .order('created_at')
      .order('id')
      .range(desde, hasta)
    if (error) throw error
    return data ?? []
  })
  if (apuestas.length === 0) return { csv: '', filas: 0 }
  const selecciones = await leerTodo<SeleccionExportar>(async (desde, hasta) => {
    const { data, error } = await supabase
      .from('selecciones')
      .select(COLS_SELECCION)
      .eq('user_id', userId)
      .order('id')
      .range(desde, hasta)
    if (error) throw error
    return (data ?? []) as unknown as SeleccionExportar[]
  })
  const ordenadas = ordenarSelecciones(selecciones, apuestas.map((a) => a.id))
  return { csv: generarCsv(COLUMNAS_SELECCIONES, ordenadas), filas: ordenadas.length }
}

// Movimientos de bankroll, del más antiguo al más reciente (fecha, creación, id).
export async function exportarMovimientos(supabase: SupabaseClient, userId: string): Promise<Exportacion> {
  type Fila = Omit<MovimientoExportar, 'casa' | 'casa_destino'> & { casa_id: string; casa_destino_id: string | null }
  const filas = await leerTodo<Fila>(async (desde, hasta) => {
    const { data, error } = await supabase
      .from('movimientos_bankroll')
      .select('id, fecha, tipo, importe, casa_id, casa_destino_id, notas, created_at, updated_at')
      .eq('user_id', userId)
      .order('fecha')
      .order('created_at')
      .order('id')
      .range(desde, hasta)
    if (error) throw error
    return (data ?? []) as unknown as Fila[]
  })
  if (filas.length === 0) return { csv: '', filas: 0 }
  const casas = await nombres(supabase, 'casas_apuestas', userId)
  const movimientos: MovimientoExportar[] = filas.map(({ casa_id, casa_destino_id, ...m }) => ({
    ...m,
    casa: casas.get(casa_id) ?? null,
    casa_destino: casa_destino_id ? (casas.get(casa_destino_id) ?? null) : null,
  }))
  return { csv: generarCsv(COLUMNAS_MOVIMIENTOS, movimientos), filas: movimientos.length }
}
