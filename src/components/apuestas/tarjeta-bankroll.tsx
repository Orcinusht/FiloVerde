import Link from 'next/link'

// Acceso a Bankroll desde Apuestas: una cartera pequeña (cosido, solapa y broche), en una sola línea
// para no empujar la lista hacia abajo.
export function TarjetaBankroll() {
  return (
    <Link
      href="/bankroll"
      data-tarjeta-bankroll=""
      className="relative mx-4 mb-2 mt-1 flex h-12 items-center overflow-hidden rounded-xl bg-gradient-to-br from-emerald-700 to-emerald-900 pl-4 text-white shadow-sm active:opacity-90 dark:from-emerald-800 dark:to-emerald-950"
    >
      <span aria-hidden="true" className="pointer-events-none absolute inset-1 rounded-lg border border-dashed border-white/35" />
      <span className="text-sm font-semibold tracking-wide">Bankroll</span>
      <span aria-hidden="true" className="absolute right-0 flex h-7 w-14 items-center rounded-l-full bg-emerald-600 pl-2 shadow dark:bg-emerald-700">
        <span className="h-3 w-3 rounded-full border-2 border-amber-200 bg-amber-400" />
        <span className="ml-2 text-base leading-none">›</span>
      </span>
    </Link>
  )
}
