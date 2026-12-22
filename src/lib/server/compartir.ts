import 'server-only'
import { createHash, randomBytes } from 'node:crypto'
import { createClient as createSupabaseClient, type SupabaseClient } from '@supabase/supabase-js'
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from '@/lib/supabase/config'
import { HORAS_BUZON, agruparEnvios, type Envio, type Recibida } from '@/lib/compartir/envios'

// Compartir desde el iPhone. El Atajo no tiene sesión: entra con un código personal que SOLO sirve
// para dejar imágenes en el buzón de su dueño (función recibir_captura de la base de datos).
// Todo lo demás (ver, abrir, borrar, crear o anular el código) va con la sesión del usuario (RLS).

// Sin sesión y sin cookies: el rol «anon», que no puede leer ninguna tabla.
export async function recibirCaptura(codigo: string, envio: string, imagen: Uint8Array) {
  const anonimo = createSupabaseClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  return anonimo.rpc('recibir_captura', { p_codigo: codigo, p_envio: envio, p_imagen: Buffer.from(imagen).toString('base64') })
}

export async function listarEnvios(supabase: SupabaseClient, userId: string): Promise<Envio[]> {
  const { data, error } = await supabase.from('capturas_recibidas').select('id, envio, created_at').eq('user_id', userId).order('created_at', { ascending: true })
  if (error) throw error
  return agruparEnvios((data ?? []) as Recibida[])
}

export async function borrarCaducadas(supabase: SupabaseClient, userId: string) {
  const limite = new Date(Date.now() - HORAS_BUZON * 3_600_000).toISOString()
  return supabase.from('capturas_recibidas').delete().eq('user_id', userId).lt('created_at', limite)
}

export async function leerRecibida(supabase: SupabaseClient, userId: string, id: string): Promise<{ tipo: string; bytes: Buffer } | null> {
  const { data, error } = await supabase.from('capturas_recibidas').select('tipo, imagen').eq('user_id', userId).eq('id', id).maybeSingle()
  if (error) throw error
  if (!data) return null
  // Supabase devuelve los bytes como texto: \x seguido de hexadecimal.
  return { tipo: data.tipo as string, bytes: Buffer.from(String(data.imagen).replace(/^\\x/, ''), 'hex') }
}

export type EstadoCodigo = { pista: string; creado: string; ultimoUso: string | null }

export async function estadoCodigo(supabase: SupabaseClient, userId: string): Promise<EstadoCodigo | null> {
  const { data, error } = await supabase.from('codigos_subida').select('pista, created_at, ultimo_uso').eq('user_id', userId).maybeSingle()
  if (error) throw error
  return data ? { pista: data.pista as string, creado: data.created_at as string, ultimoUso: data.ultimo_uso as string | null } : null
}

export async function anularCodigo(supabase: SupabaseClient, userId: string) {
  const { error } = await supabase.from('codigos_subida').delete().eq('user_id', userId)
  if (error) throw error
}

// El código solo se ve ahora: en la base de datos queda su huella. El anterior deja de valer.
export async function crearCodigo(supabase: SupabaseClient, userId: string): Promise<string> {
  const codigo = `fv_${randomBytes(32).toString('base64url')}`
  await anularCodigo(supabase, userId)
  const { error } = await supabase
    .from('codigos_subida')
    .insert({ huella: createHash('sha256').update(codigo).digest('hex'), pista: codigo.slice(-4) })
  if (error) throw error
  return codigo
}
