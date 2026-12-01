// Informe con IA: familias de mercado por palabras clave (función PURA). Se clasifica cada
// selección con su mercado y su pronóstico. Es una aproximación: el paquete lleva el % sin
// clasificar, los mercados más frecuentes sin familia y el texto real de cada mercado para que la IA
// pueda avisar de clasificaciones dudosas.

import { normalizar } from '../apuestas/catalogo.ts'

export const SIN_FAMILIA = 'Sin familia'

// Normaliza el texto (sin mayúsculas ni tildes) para buscar palabras.
const limpio = (s: string | null | undefined) => normalizar(s).replace(/\s+/g, ' ')

// Orden = prioridad (lo más concreto primero: "remates a puerta" antes que "remates" y "más de").
export const FAMILIAS: { nombre: string; patron: RegExp }[] = [
  { nombre: 'Remates a puerta', patron: /(remates?|tiros?|disparos?) a puerta|a puerta|on target/ },
  { nombre: 'Remates', patron: /remates?|tiros?\b|disparos?|\bshots?\b/ },
  { nombre: 'Córners', patron: /corners?|saques? de esquina/ },
  { nombre: 'Tarjetas', patron: /tarjetas?|amonestad|amarilla|\broja\b|booking|\bcards?\b/ },
  { nombre: 'Faltas', patron: /\bfaltas?\b|\bfouls?\b/ },
  { nombre: 'Goleador', patron: /goleador|anotara en cualquier momento|marcara en cualquier momento|anytime|primer goleador/ },
  { nombre: 'Estadísticas (puntos, rebotes, aces…)', patron: /\bpuntos\b|rebotes?|triples?|asistencias?|\baces?\b|paradas?|pases?\b/ },
  { nombre: 'Ambos marcan', patron: /ambos equipos (anotaran|marcaran|marcan|anotan)|ambos marcan|btts/ },
  { nombre: 'Hándicap', patron: /handicap|spread/ },
  { nombre: 'Juegos y sets', patron: /\bjuegos?\b|\bsets?\b|tie ?break|roturas? de servicio/ },
  { nombre: 'Goles (totales y por equipo)', patron: /goles|porteria a (0|cero)|mas de|menos de|\bover\b|\bunder\b/ },
  { nombre: 'Resultado', patron: /1x2|resultado|ganador|ganara|a ganar|doble oportunidad|empate|descanso|moneyline|vencedor/ },
]

// ¿Es un mercado de JUGADOR? (p. ej. "Jugador - Remates a puerta", "Goleador…", "Jugador B - Aces").
export function esDeJugador(mercado: string | null | undefined): boolean {
  return /\bjugador|goleador|anotara en cualquier momento|marcara en cualquier momento/.test(limpio(mercado))
}

export function familiaDe(mercado: string | null | undefined, pronostico?: string | null): string {
  const m = limpio(mercado)
  const texto = `${m} ${limpio(pronostico)}`.trim()
  if (!texto) return SIN_FAMILIA
  // Primero solo con el mercado (es lo más fiable); si no, con mercado + pronóstico.
  for (const t of m ? [m, texto] : [texto]) {
    const f = FAMILIAS.find((x) => x.patron.test(t))
    if (f) return f.nombre
  }
  return SIN_FAMILIA
}
