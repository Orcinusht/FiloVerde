import { Suspense } from 'react'
import Link from 'next/link'
import { PageHeader } from '@/components/page-header'
import { PantallaInforme } from './informe'

export const metadata = { title: 'Informe con IA · Filoverde' }

export default function Page({ searchParams }: PageProps<'/analisis/informe'>) {
  return (
    <>
      <PageHeader
        title="Informe con IA"
        accion={
          <Link href="/analisis" className="flex h-11 items-center rounded-xl px-2 text-sm font-medium text-muted">
            ← Análisis
          </Link>
        }
      />
      <Suspense fallback={<div className="mx-4 mt-2 h-40 animate-pulse rounded-2xl bg-surface" aria-busy="true" />}>
        <PantallaInforme searchParams={searchParams} />
      </Suspense>
    </>
  )
}
