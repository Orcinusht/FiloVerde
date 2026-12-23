import { Suspense } from 'react'
import { PageHeader } from '@/components/page-header'
import { PantallaInforme } from './informe'

export const metadata = { title: 'Informe con IA · Filoverde' }

export default function Page({ searchParams }: PageProps<'/ia'>) {
  return (
    <>
      <PageHeader title="Informe con IA" />
      <Suspense fallback={<div className="mx-4 mt-2 h-40 animate-pulse rounded-2xl bg-surface" aria-busy="true" />}>
        <PantallaInforme searchParams={searchParams} />
      </Suspense>
    </>
  )
}
