import { connection } from 'next/server'
import { getAnthropicModelAnalisis, hayAnthropicApiKey } from '@/lib/server/env'
import { BotonComprobarLotes } from './boton-comprobar-lotes'
import { createClient } from '@/lib/supabase/server'
import { registrarError, usuarioActual } from '@/lib/server/capturas'
import { costeInformes } from '@/lib/server/informe'

// Ajustes → Informe con IA: si está activado (variable ANTHROPIC_MODEL_ANALISIS en Vercel) y con
// qué modelo. Nunca muestra claves.
export async function InformeIA() {
  await connection() // se lee la variable en el momento, no al compilar
  const modelo = getAnthropicModelAnalisis()
  const activo = Boolean(modelo) && hayAnthropicApiKey()
  let coste: { n: number; usd: number } | null = null
  try {
    const supabase = await createClient()
    const userId = await usuarioActual(supabase)
    if (userId) coste = await costeInformes(supabase, userId)
  } catch (e) {
    registrarError('informe:coste', e) // p. ej. si aún no se ha aplicado la migración
  }
  const usd = (v: number) => `${new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 3 }).format(v)} $`
  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Informe con IA</h2>
      <div className="rounded-xl border border-border bg-surface" data-ajustes-informe="">
        {!activo ? (
          <p className="px-4 py-3 text-sm text-muted" data-informe-desactivado="">
            Desactivado: falta la variable ANTHROPIC_MODEL_ANALISIS en Vercel (Settings → Environment Variables, Production y Preview) y volver a desplegar.
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
              <span className="text-muted">Modelo</span>
              <span className="text-right font-medium">{modelo}</span>
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-3 text-sm" data-coste-informes="">
              <span className="text-muted">Coste acumulado de informes</span>
              <span className="text-right font-medium">
                {coste ? `${usd(coste.usd)} · ${coste.n} ${coste.n === 1 ? 'informe' : 'informes'}` : '—'}
              </span>
            </div>
            <p className="border-t border-border px-4 py-3 text-xs text-muted">
              Al precio normal de la API (sin el descuento de lotes, que se confirmará con el primer informe real). Incluye los borrados y los intentos fallidos.
            </p>
            <BotonComprobarLotes />
          </>
        )}
      </div>
    </section>
  )
}
