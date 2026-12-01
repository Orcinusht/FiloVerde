// Informe con IA: estadística sencilla y determinista (funciones PURAS, sin dependencias).
// Sirve para no "vender ruido como patrón": intervalos de incertidumbre, diferencia frente al resto
// con su p-valor y corrección por comparaciones múltiples (Benjamini-Hochberg). Lo calcula el código;
// la IA solo lo lee.

// Intervalo de Wilson (95 %) para una proporción k/n. null si n = 0.
export function wilson(k: number, n: number, z = 1.96): [number, number] | null {
  if (n <= 0) return null
  const p = k / n
  const d = 1 + (z * z) / n
  const centro = (p + (z * z) / (2 * n)) / d
  const radio = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d
  return [Math.max(0, centro - radio), Math.min(1, centro + radio)]
}

// Yield (beneficio / importe) con su error típico (estimador de razón, método delta). Cada
// elemento: importe y resultado (mismas unidades). null si no hay importe.
export type ConYield = { importe: number; resultado: number }
export function yieldConError(xs: ConYield[]): { y: number; se: number | null } | null {
  const imp = xs.reduce((s, x) => s + x.importe, 0)
  if (imp <= 0) return null
  const y = xs.reduce((s, x) => s + x.resultado, 0) / imp
  const n = xs.length
  if (n < 2) return { y, se: null }
  const ss = xs.reduce((s, x) => s + (x.resultado - y * x.importe) ** 2, 0)
  return { y, se: (Math.sqrt(ss) / imp) * Math.sqrt(n / (n - 1)) }
}

// Función de distribución de la normal estándar (Abramowitz-Stegun 7.1.26; error < 1,5e-7).
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2)
  const a = [0.254829592, -0.284496736, 1.421413741, -1.453152027, 1.061405429]
  const erf = 1 - ((((a[4] * t + a[3]) * t + a[2]) * t + a[1]) * t + a[0]) * t * Math.exp(-(z * z) / 2)
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf)
}

// p-valor bilateral de una diferencia con su error típico. null si no se puede calcular.
export function pValor(diferencia: number, se: number | null): number | null {
  if (se == null || !(se > 0)) return null
  return 2 * (1 - normalCdf(Math.abs(diferencia / se)))
}

// Benjamini-Hochberg: q-valores (tasa de falsos descubrimientos) en el mismo orden. Los null
// (sin p-valor) se quedan en null y no cuentan como comparación.
export function benjaminiHochberg(ps: (number | null)[]): (number | null)[] {
  const idx = ps.map((p, i) => [p, i] as const).filter((x): x is readonly [number, number] => x[0] != null)
  const m = idx.length
  const orden = [...idx].sort((a, b) => a[0] - b[0])
  const q: (number | null)[] = ps.map(() => null)
  let minimo = 1
  for (let r = m - 1; r >= 0; r--) {
    const [p, i] = orden[r]
    minimo = Math.min(minimo, (p * m) / (r + 1))
    q[i] = minimo
  }
  return q
}

// Fuerza de la evidencia con reglas fijas (la IA no puede subirla):
//  · sólida: q < 0,05 tras la corrección y n ≥ 30
//  · indicio: p < 0,10 y n ≥ 15
//  · anécdota: lo demás
export type Fuerza = 'solida' | 'indicio' | 'anecdota'
export function fuerza(n: number, p: number | null, q: number | null): Fuerza {
  if (q != null && q < 0.05 && n >= 30) return 'solida'
  if (p != null && p < 0.1 && n >= 15) return 'indicio'
  return 'anecdota'
}

// Acierto esperado según las cuotas (suma de 1/cuota) frente al real, con su z. Solo apuestas
// simples ganadas o perdidas (sin medias ni cash out), con cuota. El margen de la casa hace que el
// esperado salga algo ALTO (se avisa en el informe).
export function aciertoFrenteACuotas(xs: { cuota: number; ganada: boolean }[]): {
  n: number
  ganadas: number
  esperadas: number
  z: number | null
} {
  let esperadas = 0
  let varianza = 0
  let ganadas = 0
  for (const x of xs) {
    if (!(x.cuota > 1)) continue
    const p = 1 / x.cuota
    esperadas += p
    varianza += p * (1 - p)
    if (x.ganada) ganadas++
  }
  const n = xs.filter((x) => x.cuota > 1).length
  return { n, ganadas, esperadas, z: varianza > 0 ? (ganadas - esperadas) / Math.sqrt(varianza) : null }
}

export function mediana(xs: number[]): number | null {
  if (!xs.length) return null
  const o = [...xs].sort((a, b) => a - b)
  const m = Math.floor(o.length / 2)
  return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2
}
