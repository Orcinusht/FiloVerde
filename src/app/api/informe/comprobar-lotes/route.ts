import Anthropic from '@anthropic-ai/sdk'
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { registrarError, usuarioActual } from '@/lib/server/capturas'
import { getAnthropicApiKey, getAnthropicModelAnalisis, hayAnthropicApiKey } from '@/lib/server/env'

// POST /api/informe/comprobar-lotes — Ajustes → Informe con IA → "Comprobar lotes".
// Sin cuerpo: envía a la API de lotes (Batches) de Anthropic UNA petición mínima con el modelo de
// ANTHROPIC_MODEL_ANALISIS (unos pocos tokens: coste despreciable). Con { id }: consulta ese lote y,
// cuando acaba, dice si el modelo respondió. No envía datos del usuario.
const ID = /^msgbatch_[A-Za-z0-9]{8,80}$/

export async function POST(req: Request) {
  const supabase = await createClient()
  const userId = await usuarioActual(supabase)
  if (!userId) return NextResponse.json({ ok: false, error: 'Tu sesión ha caducado. Vuelve a entrar.' }, { status: 401 })
  const modelo = getAnthropicModelAnalisis()
  if (!modelo || !hayAnthropicApiKey()) {
    return NextResponse.json({ ok: false, error: 'Informe con IA desactivado: falta ANTHROPIC_MODEL_ANALISIS en Vercel.' })
  }
  const cuerpo = (await req.json().catch(() => ({}))) as { id?: unknown }
  const client = new Anthropic({ apiKey: getAnthropicApiKey(), timeout: 30_000, maxRetries: 1 })
  try {
    if (typeof cuerpo.id !== 'string') {
      const lote = await client.messages.batches.create({
        requests: [
          {
            custom_id: 'comprobacion',
            params: {
              model: modelo,
              max_tokens: 300,
              output_config: { effort: 'low' },
              messages: [{ role: 'user', content: 'Responde solo con la palabra OK.' }],
            },
          },
        ],
      })
      return NextResponse.json({ ok: true, estado: 'enviado', id: lote.id, modelo })
    }
    if (!ID.test(cuerpo.id)) return NextResponse.json({ ok: false, error: 'Comprobación no válida.' })
    const lote = await client.messages.batches.retrieve(cuerpo.id)
    if (lote.processing_status !== 'ended') return NextResponse.json({ ok: true, estado: 'en_curso', id: lote.id, modelo })
    for await (const r of await client.messages.batches.results(lote.id)) {
      if (r.result.type === 'succeeded') {
        const u = r.result.message.usage
        return NextResponse.json({
          ok: true,
          estado: 'funciona',
          modelo: r.result.message.model,
          segundos: Math.round((Date.parse(lote.ended_at ?? '') - Date.parse(lote.created_at)) / 1000) || null,
          tokens: { entrada: u.input_tokens, salida: u.output_tokens },
        })
      }
      if (r.result.type === 'errored') {
        const e = r.result.error as { error?: { type?: string; message?: string } }
        console.error('[informe:lotes]', { tipo: e.error?.type, mensaje: e.error?.message?.slice(0, 200) })
        return NextResponse.json({ ok: false, estado: 'error', error: `El lote no admite este modelo o la petición falló (${e.error?.type ?? 'error'}): ${e.error?.message?.slice(0, 200) ?? ''}` })
      }
      return NextResponse.json({ ok: false, estado: r.result.type, error: `El lote terminó como "${r.result.type}".` })
    }
    return NextResponse.json({ ok: false, error: 'El lote terminó sin resultados.' })
  } catch (e) {
    registrarError('informe:lotes', e)
    const st = (e as { status?: number }).status
    const msg = e instanceof Anthropic.APIError ? e.message.slice(0, 200) : ''
    return NextResponse.json({ ok: false, error: `No se ha podido usar la API de lotes${st ? ` (código ${st})` : ''}. ${msg}`.trim() })
  }
}
