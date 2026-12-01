'use client'

import { useState } from 'react'

// "Comprobar lotes": envía una petición mínima a la API de lotes de Anthropic con el modelo del
// informe y espera (consultando cada 5 s, hasta 10 min) a que responda.
export function BotonComprobarLotes() {
  const [ocupado, setOcupado] = useState(false)
  const [mensaje, setMensaje] = useState<{ error: boolean; texto: string } | null>(null)
  const llamar = (cuerpo?: object) =>
    fetch('/api/informe/comprobar-lotes', { method: 'POST', body: cuerpo ? JSON.stringify(cuerpo) : undefined })
      .then((x) => x.json())
      .catch(() => ({ ok: false, error: 'No se ha podido comprobar. Revisa la conexión.' }))

  async function comprobar() {
    setOcupado(true)
    setMensaje({ error: false, texto: 'Enviando una prueba mínima…' })
    const inicio = Date.now()
    let r = await llamar()
    while (r.ok && (r.estado === 'enviado' || r.estado === 'en_curso') && Date.now() - inicio < 10 * 60_000) {
      const seg = Math.round((Date.now() - inicio) / 1000)
      setMensaje({ error: false, texto: `En la cola de lotes de Anthropic… (${seg} s). Puedes esperar aquí.` })
      await new Promise((ok) => setTimeout(ok, 5000))
      r = await llamar({ id: r.id })
    }
    setOcupado(false)
    if (r.ok && r.estado === 'funciona') {
      setMensaje({ error: false, texto: `Funciona: ${r.modelo} responde en la API de lotes${r.segundos ? ` (tardó ${r.segundos} s)` : ''}.` })
    } else if (r.ok) {
      setMensaje({ error: true, texto: 'Sigue en cola tras 10 minutos. Vuelve a comprobarlo más tarde.' })
    } else setMensaje({ error: true, texto: r.error ?? 'No se ha podido comprobar.' })
  }

  return (
    <div className="space-y-2 border-t border-border px-4 py-3">
      <button
        type="button"
        disabled={ocupado}
        onClick={comprobar}
        className="h-11 w-full rounded-xl border border-border text-sm font-semibold disabled:opacity-60"
        data-comprobar-lotes=""
      >
        {ocupado ? 'Comprobando…' : 'Comprobar lotes'}
      </button>
      {mensaje && (
        <p role="status" className={`text-sm ${mensaje.error ? 'text-red-600 dark:text-red-400' : 'text-muted'}`}>
          {mensaje.texto}
        </p>
      )}
    </div>
  )
}
