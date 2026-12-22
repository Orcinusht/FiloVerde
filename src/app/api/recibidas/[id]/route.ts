import { createClient } from '@/lib/supabase/server'
import { registrarError, usuarioActual } from '@/lib/server/capturas'
import { leerRecibida } from '@/lib/server/compartir'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// GET /api/recibidas/[id] — una imagen de TU buzón (el móvil la prepara y la sube como siempre).
export async function GET(_: Request, ctx: RouteContext<'/api/recibidas/[id]'>) {
  const { id } = await ctx.params
  const supabase = await createClient()
  const userId = await usuarioActual(supabase)
  if (!userId) return new Response('Sin sesión', { status: 401 })
  if (!UUID.test(id)) return new Response('No encontrada', { status: 404 })
  try {
    const r = await leerRecibida(supabase, userId, id)
    if (!r) return new Response('No encontrada', { status: 404 })
    return new Response(new Uint8Array(r.bytes), {
      headers: { 'Content-Type': r.tipo, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
    })
  } catch (e) {
    registrarError('compartir:ver', e)
    return new Response('No disponible', { status: 502 })
  }
}
