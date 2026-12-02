import 'server-only'
import Anthropic from '@anthropic-ai/sdk'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getAnthropicApiKey, getAnthropicModelAnalisis, hayAnthropicApiKey } from '@/lib/server/env'
import { costeUsd } from '@/lib/server/ia/precios'
import { leerApuestasInforme } from '@/lib/informe/leer'
import { construirPaquete } from '@/lib/informe/paquete'
import { tokensEstimados } from '@/lib/informe/prompt'
import {
  avanzarInforme,
  crearInforme,
  LIMITE_DIARIO,
  sinFragmentos,
  type Almacen,
  type Intento,
  type FilaInforme,
  type Lotes,
  type ResultadoLote,
} from '@/lib/informe/servicio'

// Informe con IA en el servidor: la tabla informes_ia con la SESIÓN del usuario (RLS) y la API de
// lotes de Anthropic con la clave del servidor. Errores al log sin datos personales: `[informe:…]`.

export function configInforme(): { activo: boolean; modelo: string | null } {
  const modelo = getAnthropicModelAnalisis()
  return { activo: Boolean(modelo) && hayAnthropicApiKey(), modelo }
}

const COLS =
  'id, created_at, estado, borrado, n_apuestas, desde, hasta, modelo, version_prompt, lote_id, intentos, intentos_detalle, tokens_entrada, tokens_salida, coste_usd, contenido, cifras, error'

function almacen(supabase: SupabaseClient, userId: string): Almacen {
  return {
    async insertar(f) {
      const { data, error } = await supabase.from('informes_ia').insert({ ...f, estado: 'generando' }).select('id').single()
      if (error) {
        if (error.code === '23505') return { error: 'generando' }
        if (error.hint === 'limite_diario' || /3 informes hoy/.test(error.message ?? '')) return { error: 'limite_diario' }
        console.error('[informe:insertar]', { code: error.code, message: error.message?.slice(0, 200) })
        return { error: 'otro' }
      }
      return { id: (data as { id: string }).id }
    },
    async leer(id) {
      const { data, error } = await supabase.from('informes_ia').select(COLS).eq('user_id', userId).eq('id', id).maybeSingle()
      if (error) throw error
      return (data as FilaInforme | null) ?? null
    },
    async actualizarSi(id, loteActual, cambios) {
      let q = supabase.from('informes_ia').update(cambios).eq('user_id', userId).eq('id', id).eq('estado', 'generando')
      q = loteActual == null ? q.is('lote_id', null) : q.eq('lote_id', loteActual)
      const { data, error } = await q.select('id')
      if (error) throw error
      return (data ?? []).length > 0
    },
    async ultimaInstantanea() {
      const { data, error } = await supabase
        .from('informes_ia')
        .select('cifras')
        .eq('user_id', userId)
        .eq('estado', 'listo')
        .eq('borrado', false)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (error) throw error
      return (data as { cifras: FilaInforme['cifras'] } | null)?.cifras?.instantanea ?? null
    },
  }
}

function lotes(): Lotes {
  const client = new Anthropic({ apiKey: getAnthropicApiKey(), timeout: 30_000, maxRetries: 1 })
  return {
    async crear(peticion) {
      const lote = await client.messages.batches.create({ requests: [peticion as never] })
      console.info('[informe:lote]', { lote: lote.id, estado: lote.processing_status })
      return lote.id
    },
    async consultar(loteId): Promise<ResultadoLote> {
      const lote = await client.messages.batches.retrieve(loteId)
      if (lote.processing_status !== 'ended') return { tipo: 'en_curso' }
      for await (const r of await client.messages.batches.results(loteId)) {
        if (r.result.type === 'succeeded') {
          const m = r.result.message
          const texto = m.content.find((b) => b.type === 'text')
          const u = m.usage
          console.info('[informe:uso]', {
            modelo: m.model,
            entrada: u.input_tokens,
            salida: u.output_tokens,
            stop: m.stop_reason,
            bloques: m.content.map((b) => b.type).join(','), // diagnóstico: tipos de bloque (sin contenido)
          })
          return {
            tipo: 'ok',
            modelo: m.model,
            texto: texto && texto.type === 'text' ? texto.text : null,
            stop: m.stop_reason,
            uso: { entrada: u.input_tokens ?? 0, salida: u.output_tokens ?? 0, cacheEscritos: u.cache_creation_input_tokens ?? 0, cacheLeidos: u.cache_read_input_tokens ?? 0 },
          }
        }
        if (r.result.type === 'errored') {
          const e = (r.result.error as { error?: { type?: string; message?: string } }).error
          console.error('[informe:lote]', { lote: loteId, tipo: e?.type, mensaje: e?.message?.slice(0, 200) })
          // Errores del servidor de Anthropic: se puede reintentar. Petición mala: no.
          return { tipo: 'error', reintentable: e?.type === 'api_error' || e?.type === 'overloaded_error', detalle: e?.type ?? 'error' }
        }
        console.error('[informe:lote]', { lote: loteId, tipo: r.result.type })
        return { tipo: 'error', reintentable: false, detalle: r.result.type }
      }
      return { tipo: 'error', reintentable: false, detalle: 'sin resultados' }
    },
  }
}

// Coste al PRECIO NORMAL de la API (sin el descuento de lotes: se comprobará con el primer informe real).
const coste = (modelo: string, u: { entrada: number; salida: number; cacheEscritos: number; cacheLeidos: number }) =>
  costeUsd(modelo, { sinCache: u.entrada, escritos: u.cacheEscritos, leidos: u.cacheLeidos }, u.salida)

export async function previsualizarInforme(supabase: SupabaseClient, userId: string) {
  const { modelo } = configInforme()
  const apuestas = await leerApuestasInforme(supabase, userId)
  const p = construirPaquete(apuestas)
  const t = tokensEstimados(p)
  const usd = modelo ? costeUsd(modelo, t.entrada, t.salida) : null
  const hoy = await informesDeHoy(supabase, userId)
  return { n: p.n, desde: p.desde, hasta: p.hasta, costeEstimadoUsd: usd, tokens: t, hoy, limite: LIMITE_DIARIO }
}

async function informesDeHoy(supabase: SupabaseClient, userId: string): Promise<number> {
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date())
  const desde = new Date(Date.now() - 36 * 3600_000).toISOString()
  const { data, error } = await supabase.from('informes_ia').select('created_at').eq('user_id', userId).gte('created_at', desde)
  if (error) throw error
  return (data ?? []).filter((f) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date(f.created_at as string)) === hoy).length
}

export async function empezarInforme(supabase: SupabaseClient, userId: string) {
  const { activo, modelo } = configInforme()
  if (!activo || !modelo) return { ok: false as const, error: 'Informe con IA desactivado: falta ANTHROPIC_MODEL_ANALISIS en Vercel.' }
  const apuestas = await leerApuestasInforme(supabase, userId)
  return crearInforme({ apuestas, modelo, almacen: almacen(supabase, userId), lotes: lotes() })
}

export async function avanzar(supabase: SupabaseClient, userId: string, id: string) {
  if (!configInforme().activo) return almacen(supabase, userId).leer(id)
  return avanzarInforme({ id, almacen: almacen(supabase, userId), lotes: lotes(), coste })
}

export type ResumenInforme = Pick<FilaInforme, 'id' | 'created_at' | 'estado' | 'borrado' | 'n_apuestas' | 'desde' | 'hasta' | 'modelo' | 'coste_usd' | 'error'>

export async function listarInformes(supabase: SupabaseClient, userId: string): Promise<ResumenInforme[]> {
  const { data, error } = await supabase
    .from('informes_ia')
    .select('id, created_at, estado, borrado, n_apuestas, desde, hasta, modelo, coste_usd, error')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) throw error
  return (data ?? []) as ResumenInforme[]
}

export async function leerInforme(supabase: SupabaseClient, userId: string, id: string) {
  return almacen(supabase, userId).leer(id)
}

// Informe anterior (listo y no borrado) a uno dado, para "Qué ha cambiado".
export async function informeAnterior(supabase: SupabaseClient, userId: string, antesDe: string) {
  const { data, error } = await supabase
    .from('informes_ia')
    .select('id, created_at, cifras')
    .eq('user_id', userId)
    .eq('estado', 'listo')
    .eq('borrado', false)
    .lt('created_at', antesDe)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return data as Pick<FilaInforme, 'id' | 'created_at' | 'cifras'> | null
}

// "Borrar": vacía el contenido y lo marca como borrado (la fila queda para el límite y el coste).
export async function borrarInforme(supabase: SupabaseClient, userId: string, id: string): Promise<boolean> {
  // También se vacía el texto rechazado guardado para diagnóstico (el coste de cada intento se conserva).
  const { data: actual, error: e1 } = await supabase.from('informes_ia').select('intentos_detalle').eq('user_id', userId).eq('id', id).maybeSingle()
  if (e1) throw e1
  const { data, error } = await supabase
    .from('informes_ia')
    .update({ borrado: true, contenido: null, cifras: null, intentos_detalle: sinFragmentos((actual as { intentos_detalle?: Intento[] } | null)?.intentos_detalle) })
    .eq('user_id', userId)
    .eq('id', id)
    .neq('estado', 'generando')
    .select('id')
  if (error) throw error
  return (data ?? []).length > 0
}

// Ajustes: coste acumulado de todos tus informes (también borrados y fallidos).
export async function costeInformes(supabase: SupabaseClient, userId: string): Promise<{ n: number; usd: number }> {
  const { data, error } = await supabase.from('informes_ia').select('coste_usd').eq('user_id', userId)
  if (error) throw error
  const filas = (data ?? []) as { coste_usd: number | string | null }[]
  return { n: filas.length, usd: filas.reduce((s, f) => s + Number(f.coste_usd ?? 0), 0) }
}
