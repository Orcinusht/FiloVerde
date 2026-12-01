import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { registrarError, usuarioActual } from '@/lib/server/capturas'
import { empezarInforme } from '@/lib/server/informe'

// POST /api/informe — empieza un informe con IA (lote de Anthropic). Responde al momento con su id;
// el informe se genera en segundo plano y se consulta con GET /api/informe/[id].
export async function POST() {
  const supabase = await createClient()
  const userId = await usuarioActual(supabase)
  if (!userId) return NextResponse.json({ ok: false, error: 'Tu sesión ha caducado. Vuelve a entrar.' }, { status: 401 })
  try {
    return NextResponse.json(await empezarInforme(supabase, userId))
  } catch (e) {
    registrarError('informe:crear', e)
    return NextResponse.json({ ok: false, error: 'No se ha podido empezar el informe. Inténtalo de nuevo en unos minutos.' })
  }
}
