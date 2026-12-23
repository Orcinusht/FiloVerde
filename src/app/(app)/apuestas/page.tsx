import { Suspense } from 'react'
import Link from 'next/link'
import { PageHeader } from '@/components/page-header'
import { ListaApuestas } from '@/components/apuestas/lista-apuestas'
import { AvisoRecibidas } from '@/components/apuestas/aviso-recibidas'
import { TarjetaBankroll } from '@/components/apuestas/tarjeta-bankroll'
import { ChipPorResolver } from '@/components/apuestas/chip-por-resolver'

export const metadata = { title: 'Apuestas · Filoverde' }

export default function Page({ searchParams }: PageProps<'/apuestas'>) {
  return (
    <>
      <PageHeader
        title="Apuestas"
        accion={
          <div className="flex shrink-0 items-center gap-2">
            {/* Apuestas pendientes de resultado (no las capturas "sin revisar"). */}
            <Suspense fallback={null}>
              <ChipPorResolver />
            </Suspense>
            <Link
              href="/apuestas/nueva"
              className="flex h-11 items-center rounded-xl bg-brand px-4 text-sm font-semibold text-brand-foreground"
            >
              + Nueva
            </Link>
          </div>
        }
      />
      <TarjetaBankroll />
      <AvisoRecibidas />
      <Suspense fallback={<Cargando />}>
        <ListaApuestas searchParams={searchParams} />
      </Suspense>
    </>
  )
}

function Cargando() {
  return (
    <div className="space-y-2 px-4 pt-2" aria-busy="true">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-20 animate-pulse rounded-2xl bg-surface" />
      ))}
    </div>
  )
}
