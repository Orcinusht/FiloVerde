import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { registrarError, usuarioActual } from '@/lib/server/capturas'
import { avanzar } from '@/lib/server/informe'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// GET /api/informe/[id] — estado del informe; si sigue generándose, consulta el lote de Anthropic
// (y, si ya terminó, lo guarda). Solo informes del usuario de la sesión.
export async function GET(_: Request, ctx: RouteContext<'/api/informe/[id]'>) {
  const { id } = await ctx.params
  if (!UUID.test(id)) return NextResponse.json({ ok: false, error: 'Informe no válido.' }, { status: 400 })
  const supabase = await createClient()
  const userId = await usuarioActual(supabase)
  if (!userId) return NextResponse.json({ ok: false, error: 'Tu sesión ha caducado. Vuelve a entrar.' }, { status: 401 })
  try {
    const f = await avanzar(supabase, userId, id)
    if (!f) return NextResponse.json({ ok: false, error: 'No se encuentra el informe.' }, { status: 404 })
    return NextResponse.json({ ok: true, estado: f.estado, intentos: f.intentos, error: f.error })
  } catch (e) {
    registrarError('informe:avanzar', e)
    return NextResponse.json({ ok: false, error: 'No se ha podido consultar el informe. Se reintentará solo.' })
  }
}
