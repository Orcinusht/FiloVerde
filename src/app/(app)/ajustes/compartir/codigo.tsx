'use client'

import { useState, useTransition } from 'react'
import { nuevoCodigo, quitarCodigo } from './actions'

// Código personal del Atajo: crear, copiar (solo al crearlo) y anular.
export function CodigoAtajo({ activo }: { activo: { pista: string; creado: string; uso: string | null } | null }) {
  const [codigo, setCodigo] = useState<string | null>(null)
  const [confirmar, setConfirmar] = useState<'nuevo' | 'anular' | null>(null)
  const [mensaje, setMensaje] = useState<{ ok: boolean; texto: string } | null>(null)
  const [pendiente, iniciar] = useTransition()

  const crear = () =>
    iniciar(async () => {
      setMensaje(null)
      const r = await nuevoCodigo().catch(() => ({ ok: false as const, mensaje: 'Sin conexión. Inténtalo de nuevo.' }))
      setConfirmar(null)
      if (r.ok) setCodigo(r.codigo)
      else setMensaje({ ok: false, texto: r.mensaje })
    })
  const anular = () =>
    iniciar(async () => {
      const r = await quitarCodigo().catch(() => ({ ok: false, mensaje: 'Sin conexión. Inténtalo de nuevo.' }))
      setConfirmar(null)
      if (r.ok) setCodigo(null)
      setMensaje({ ok: r.ok, texto: r.mensaje })
    })

  return (
    <div className="space-y-3 rounded-2xl border border-border bg-surface p-4" data-codigo="">
      {codigo ? (
        <div className="space-y-2">
          <p className="text-sm font-semibold">Tu código (solo se enseña ahora)</p>
          <p className="break-all rounded-xl bg-background p-3 font-mono text-sm" data-codigo-nuevo="">
            {codigo}
          </p>
          <Copiar texto={codigo} etiqueta="Copiar el código" />
          <p className="text-xs text-muted">Pégalo solo en tu Atajo. Si lo pierdes, crea otro. No compartas el Atajo con nadie: lleva el código dentro.</p>
        </div>
      ) : activo ? (
        <p className="text-sm">
          Código activo, acaba en <strong className="font-mono">{activo.pista}</strong> · creado el {activo.creado} ·{' '}
          {activo.uso ? `último envío: ${activo.uso}` : 'aún sin usar'}.
        </p>
      ) : (
        <p className="text-sm text-muted">Todavía no tienes código.</p>
      )}

      {confirmar ? (
        <div role="alertdialog" aria-label="Confirmar" className="space-y-2 rounded-xl border border-red-500/40 bg-red-500/5 p-3">
          <p className="text-sm">
            {confirmar === 'nuevo'
              ? 'El código actual dejará de valer: tendrás que pegar el nuevo en el Atajo.'
              : 'El Atajo dejará de poder enviar capturas hasta que crees otro código.'}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setConfirmar(null)} className="h-12 rounded-xl border border-border text-sm font-semibold">
              Cancelar
            </button>
            <button
              type="button"
              disabled={pendiente}
              onClick={confirmar === 'nuevo' ? crear : anular}
              className="h-12 rounded-xl bg-red-600 text-sm font-semibold text-white disabled:opacity-60"
            >
              {confirmar === 'nuevo' ? 'Sí, crear otro' : 'Sí, anular'}
            </button>
          </div>
        </div>
      ) : activo || codigo ? (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setConfirmar('nuevo')} className="h-12 rounded-xl border border-border text-sm font-semibold">
            Crear otro
          </button>
          <button type="button" onClick={() => setConfirmar('anular')} className="h-12 rounded-xl border border-red-500/40 text-sm font-semibold text-red-600 dark:text-red-400">
            Anular
          </button>
        </div>
      ) : (
        <button type="button" disabled={pendiente} onClick={crear} className="h-12 w-full rounded-xl bg-brand text-base font-semibold text-brand-foreground disabled:opacity-60">
          {pendiente ? 'Creando…' : 'Crear mi código'}
        </button>
      )}
      {mensaje && (
        <p role="status" className={`text-sm ${mensaje.ok ? 'text-green-700 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
          {mensaje.texto}
        </p>
      )}
    </div>
  )
}

export function Copiar({ texto, etiqueta }: { texto: string; etiqueta: string }) {
  const [estado, setEstado] = useState<'' | 'ok' | 'mal'>('')
  return (
    <button
      type="button"
      onClick={() =>
        void navigator.clipboard
          .writeText(texto)
          .then(() => setEstado('ok'))
          .catch(() => setEstado('mal'))
      }
      className="h-11 w-full rounded-xl border border-border bg-surface text-sm font-semibold"
    >
      {estado === 'ok' ? '✓ Copiado' : estado === 'mal' ? 'Mantén pulsado el texto para copiarlo' : etiqueta}
    </button>
  )
}
