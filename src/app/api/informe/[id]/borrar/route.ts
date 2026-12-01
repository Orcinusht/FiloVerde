import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { registrarError, usuarioActual } from '@/lib/server/capturas'
import { borrarInforme } from '@/lib/server/informe'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// POST /api/informe/[id]/borrar — vacía el informe (el coste y el límite diario se conservan).
export async function POST(_: Request, ctx: RouteContext<'/api/informe/[id]/borrar'>) {
  const { id } = await ctx.params
  if (!UUID.test(id)) return NextResponse.json({ ok: false, error: 'Informe no válido.' }, { status: 400 })
  const supabase = await createClient()
  const userId = await usuarioActual(supabase)
  if (!userId) return NextResponse.json({ ok: false, error: 'Tu sesión ha caducado. Vuelve a entrar.' }, { status: 401 })
  try {
    const ok = await borrarInforme(supabase, userId, id)
    return NextResponse.json(ok ? { ok: true } : { ok: false, error: 'No se puede borrar (¿aún se está generando?).' })
  } catch (e) {
    registrarError('informe:borrar', e)
    return NextResponse.json({ ok: false, error: 'No se ha podido borrar el informe.' })
  }
}
