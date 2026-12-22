// Capturas MUY altas (capturas con desplazamiento, "página entera"…): si se redujeran como las
// normales (lado largo a 1.600 px), el texto no se leería. En su lugar se cortan en trozos de
// arriba abajo que se SOLAPAN (para no partir ninguna selección). Función pura, probada en
// tests/unir-capturas.test.ts; el corte de verdad lo hace el móvil (lib/navegador/reducir-imagen).

// Una pantalla de móvil normal mide hasta ~2,4 veces más de alto que de ancho.
export const PROPORCION_ALTA = 2.5
export const ANCHO_TROZO = 1080 // px: el texto se ve como en el móvil
const ANCHO_MINIMO = 640 // por debajo, el texto de una captura deja de leerse bien
export const ALTO_TROZO = 1900 // px ya reducidos (la IA trabaja con lados de hasta 2.576 px)
export const SOLAPE = 360 // px: más alto que la ficha de una selección
export const MAX_TROZOS = 10

export type Trozo = { y: number; alto: number } // en píxeles de la imagen ORIGINAL
export type Corte = { ancho: number; escala: number; trozos: Trozo[] }

// null = imagen normal (se reduce como siempre) · 'demasiado_alta' = ni cortándola se leería.
export function cortar(ancho: number, alto: number): Corte | null | 'demasiado_alta' {
  if (!(ancho > 0 && alto > 0) || alto / ancho <= PROPORCION_ALTA) return null
  const util = ALTO_TROZO - SOLAPE
  const altoMaximo = util * MAX_TROZOS + SOLAPE
  const escala = Math.min(1, ANCHO_TROZO / ancho, altoMaximo / alto)
  // Se reduce más solo si no cabe en el máximo de trozos, y nunca hasta dejar de leerse.
  if (escala < 1 && ancho * escala < Math.min(ANCHO_MINIMO, ancho)) return 'demasiado_alta'
  const h = alto * escala
  if (h > altoMaximo + 1) return 'demasiado_alta'
  const n = Math.max(1, Math.ceil((h - SOLAPE - 0.001) / util))
  // Trozos iguales, repartidos: el último acaba justo al final de la imagen.
  const altoTrozo = n === 1 ? h : (h + SOLAPE * (n - 1)) / n
  const trozos = Array.from({ length: n }, (_, i) => {
    const y = Math.round((i * (altoTrozo - SOLAPE)) / escala)
    const fin = i === n - 1 ? alto : Math.min(alto, Math.round((i * (altoTrozo - SOLAPE) + altoTrozo) / escala))
    return { y, alto: fin - y }
  })
  return { ancho: Math.max(1, Math.round(ancho * escala)), escala, trozos }
}
