import Link from 'next/link'
import type { ReactNode } from 'react'

// `volver`: enlace pequeño encima del título (pantallas que no están en la barra inferior).
export function PageHeader({ title, accion, volver }: { title: string; accion?: ReactNode; volver?: { href: string; texto: string } }) {
  return (
    <header className="pt-[env(safe-area-inset-top)]">
      {volver && (
        <Link href={volver.href} className="inline-flex h-11 items-center px-4 text-sm font-semibold text-muted">
          {volver.texto}
        </Link>
      )}
      <div className={`flex items-center justify-between gap-3 px-4 pb-2 ${volver ? '' : 'pt-6'}`}>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {accion}
      </div>
    </header>
  )
}
