import { after, NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { registrarError, usuarioActual } from '@/lib/server/capturas'
import { borrarCaducadas, listarEnvios } from '@/lib/server/compartir'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const sinCache = { headers: { 'Cache-Control': 'no-store' } }

// GET /api/recibidas — tus capturas enviadas con el Atajo, agrupadas por envío (sin las imágenes).
export async function GET() {
  const supabase = await createClient()
  const userId = await usuarioActual(supabase)
  if (!userId) return NextResponse.json({ error: 'Tu sesión ha caducado. Vuelve a entrar.' }, { status: 401 })
  try {
    const envios = await listarEnvios(supabase, userId)
    after(async () => {
      const { error } = await borrarCaducadas(supabase, userId)
      if (error) registrarError('compartir:caducadas', error)
    })
    return NextResponse.json({ envios }, sinCache)
  } catch (e) {
    registrarError('compartir:listar', e)
    return NextResponse.json({ error: 'No se han podido consultar las capturas recibidas.' }, { status: 502 })
  }
}

// DELETE /api/recibidas { ids } — ya leídas o descartadas: fuera del buzón.
export async function DELETE(request: NextRequest) {
  const supabase = await createClient()
  const userId = await usuarioActual(supabase)
  if (!userId) return NextResponse.json({ error: 'Tu sesión ha caducado. Vuelve a entrar.' }, { status: 401 })
  const cuerpo = (await request.json().catch(() => null)) as { ids?: unknown } | null
  const ids = Array.isArray(cuerpo?.ids) ? cuerpo.ids.filter((x): x is string => typeof x === 'string' && UUID.test(x)).slice(0, 100) : []
  if (!ids.length) return NextResponse.json({ error: 'Faltan las capturas.' }, { status: 400 })
  const { error } = await supabase.from('capturas_recibidas').delete().eq('user_id', userId).in('id', ids)
  if (error) {
    registrarError('compartir:borrar', error)
    return NextResponse.json({ error: 'No se han podido borrar. Inténtalo de nuevo.' }, { status: 502 })
  }
  return NextResponse.json({ ok: true })
}
