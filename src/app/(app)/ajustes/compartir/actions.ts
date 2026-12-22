'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { registrarError, usuarioActual } from '@/lib/server/capturas'
import { anularCodigo, crearCodigo } from '@/lib/server/compartir'

// Crea el código del Atajo (anula el anterior). Es la única vez que se enseña.
export async function nuevoCodigo(): Promise<{ ok: true; codigo: string } | { ok: false; mensaje: string }> {
  try {
    const supabase = await createClient()
    const userId = await usuarioActual(supabase)
    if (!userId) return { ok: false, mensaje: 'Tu sesión ha caducado. Vuelve a entrar.' }
    const codigo = await crearCodigo(supabase, userId)
    revalidatePath('/ajustes/compartir')
    return { ok: true, codigo }
  } catch (e) {
    registrarError('compartir:crear-codigo', e)
    return { ok: false, mensaje: 'No se ha podido crear el código. Inténtalo de nuevo.' }
  }
}

export async function quitarCodigo(): Promise<{ ok: boolean; mensaje: string }> {
  try {
    const supabase = await createClient()
    const userId = await usuarioActual(supabase)
    if (!userId) return { ok: false, mensaje: 'Tu sesión ha caducado. Vuelve a entrar.' }
    await anularCodigo(supabase, userId)
    revalidatePath('/ajustes/compartir')
    return { ok: true, mensaje: 'Código anulado: el Atajo ya no puede enviar nada.' }
  } catch (e) {
    registrarError('compartir:anular-codigo', e)
    return { ok: false, mensaje: 'No se ha podido anular. Inténtalo de nuevo.' }
  }
}
