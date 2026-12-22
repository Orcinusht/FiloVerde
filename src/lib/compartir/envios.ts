// Capturas recibidas desde el iPhone (Atajo). Funciones puras: sin claves, sin React.

export const HORAS_BUZON = 24 // la base de datos borra las más antiguas
export const MAX_BUZON = 24

export type Recibida = { id: string; envio: string; created_at: string }
export type Envio = { envio: string; creado: string; ids: string[] }

// Las compartidas juntas van en el mismo envío, en el orden en que llegaron. El más reciente, primero.
export function agruparEnvios(filas: Recibida[], ahora = new Date()): Envio[] {
  const limite = ahora.getTime() - HORAS_BUZON * 3_600_000
  const grupos = new Map<string, Envio>()
  const orden = [...filas].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
  for (const f of orden) {
    if (new Date(f.created_at).getTime() <= limite) continue
    const g = grupos.get(f.envio)
    if (g) g.ids.push(f.id)
    else grupos.set(f.envio, { envio: f.envio, creado: f.created_at, ids: [f.id] })
  }
  return [...grupos.values()].sort((a, b) => b.creado.localeCompare(a.creado))
}

// Código personal: 32 bytes al azar. El prefijo ayuda a ver si se ha pegado otra cosa.
export const FORMATO_CODIGO = /^fv_[A-Za-z0-9_-]{43}$/

// Lo que se pega en el Atajo puede llevar espacios o «Bearer» delante.
export function limpiarCodigo(texto: string | null | undefined): string | null {
  const t = (texto ?? '').trim().replace(/^Bearer\s+/i, '')
  return FORMATO_CODIGO.test(t) ? t : null
}

// El número del envío que manda el Atajo (según el idioma puede llevar puntos: «123.456»).
export function limpiarEnvio(texto: string | null | undefined): string | null {
  const t = (texto ?? '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 40)
  return t || null
}

// Respuesta para el iPhone: una línea corta que el Atajo enseña tal cual.
export type FalloEnvio = 'codigo' | 'tamano' | 'formato' | 'lleno' | 'vacia' | 'envio' | 'otro'
export const RESPUESTA_FALLO: Record<FalloEnvio, { estado: number; texto: string }> = {
  codigo: { estado: 401, texto: '❌ No enviada: el código no vale. Crea otro en Filoverde → Ajustes → Compartir desde el iPhone y pégalo en el Atajo.' },
  tamano: { estado: 413, texto: '❌ No enviada: la imagen pesa demasiado. Súbela desde Filoverde → + Nueva, que la corta sola.' },
  formato: { estado: 415, texto: '❌ No enviada: no es una imagen que se pueda leer. Revisa en el Atajo el paso «Convertir imagen» (JPEG).' },
  lleno: { estado: 429, texto: `❌ No enviada: ya hay ${MAX_BUZON} capturas esperando. Ábrelas o descártalas en Filoverde y vuelve a compartir.` },
  vacia: { estado: 400, texto: '❌ No enviada: no ha llegado ninguna imagen. Revisa en el Atajo que el cuerpo sea «Archivo» con la imagen convertida.' },
  envio: { estado: 400, texto: '❌ No enviada: revisa en el Atajo la cabecera «envio».' },
  otro: { estado: 502, texto: '❌ No enviada: Filoverde ha fallado. Prueba otra vez en un minuto.' },
}
export const textoEnviada = (n: number) => `✅ Captura ${n} enviada`

export function falloDeHint(hint: unknown): FalloEnvio {
  return typeof hint === 'string' && Object.hasOwn(RESPUESTA_FALLO, hint) ? (hint as FalloEnvio) : 'otro'
}
