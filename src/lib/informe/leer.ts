// Informe con IA: lectura de TODAS tus apuestas (sin claves: cliente con la sesión del usuario,
// RLS, y además filtrando por su id). Parte de la MISMA lectura que Análisis en "Todo"
// (`leerApuestasAnalisis`), así los totales no pueden diferir, y le añade lo que el informe necesita:
// "para recuperar pérdidas" y, en cada selección, día y hora del partido y pronóstico.

import type { SupabaseClient } from '@supabase/supabase-js'
import { leerTodo } from '../exportar/csv.ts'
import { leerApuestasAnalisis } from '../analisis/leer.ts'
import type { ApuestaInforme } from './paquete.ts'

const LOTE_IDS = 150

type Extra = { apuesta_id: string; id: string; orden: number | null; evento_fecha: string | null; evento_hora: string | null; pronostico: string | null }

export async function leerApuestasInforme(supabase: SupabaseClient, userId: string): Promise<ApuestaInforme[]> {
  const base = await leerApuestasAnalisis(supabase, userId, { desde: null, hasta: null })
  if (!base.length) return []
  const ids = base.map((a) => a.id)
  const recuperar = new Map<string, boolean>()
  const extras = new Map<string, Extra[]>()
  for (let i = 0; i < ids.length; i += LOTE_IDS) {
    const lote = ids.slice(i, i + LOTE_IDS)
    const ap = await leerTodo<{ id: string; recuperar_perdidas: boolean }>(async (desde, hasta) => {
      const { data, error } = await supabase.from('apuestas').select('id, recuperar_perdidas').eq('user_id', userId).in('id', lote).order('id').range(desde, hasta)
      if (error) throw error
      return (data ?? []) as never
    })
    for (const a of ap) recuperar.set(a.id, Boolean(a.recuperar_perdidas))
    const sel = await leerTodo<Extra>(async (desde, hasta) => {
      const { data, error } = await supabase
        .from('selecciones')
        .select('apuesta_id, id, orden, evento_fecha, evento_hora, pronostico')
        .eq('user_id', userId)
        .in('apuesta_id', lote)
        .order('id')
        .range(desde, hasta)
      if (error) throw error
      return (data ?? []) as never
    })
    for (const s of sel) extras.set(s.apuesta_id, [...(extras.get(s.apuesta_id) ?? []), s])
  }
  return base.map((a) => {
    // Mismo orden que las selecciones de Análisis: por `orden` (estable sobre el orden por id).
    const ex = (extras.get(a.id) ?? []).sort((x, y) => (x.orden ?? 0) - (y.orden ?? 0) || (x.id < y.id ? -1 : 1))
    return {
      ...a,
      recuperar_perdidas: recuperar.get(a.id) ?? false,
      selecciones: a.selecciones.map((s, i) => ({
        ...s,
        evento_fecha: ex[i]?.evento_fecha ?? null,
        evento_hora: ex[i]?.evento_hora ?? null,
        pronostico: ex[i]?.pronostico ?? null,
      })),
    }
  })
}
