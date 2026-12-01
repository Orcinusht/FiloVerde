import { connection } from 'next/server'
import { getAnthropicModelAnalisis, hayAnthropicApiKey } from '@/lib/server/env'
import { BotonComprobarLotes } from './boton-comprobar-lotes'

// Ajustes → Informe con IA: si está activado (variable ANTHROPIC_MODEL_ANALISIS en Vercel) y con
// qué modelo. Nunca muestra claves.
export async function InformeIA() {
  await connection() // se lee la variable en el momento, no al compilar
  const modelo = getAnthropicModelAnalisis()
  const activo = Boolean(modelo) && hayAnthropicApiKey()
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
            <BotonComprobarLotes />
          </>
        )}
      </div>
    </section>
  )
}
