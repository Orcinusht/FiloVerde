import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { BUCKET, detectarTipo, esRutaPropia, registrarError, usuarioActual } from '@/lib/server/capturas'
import { transcribirCaptura, transcribirMismaApuesta, VERSION_INSTRUCCIONES, type ImagenIA } from '@/lib/server/ia/transcribir'
import { leerCatalogo } from '@/lib/server/catalogo'
import { catalogoParaIA, catalogoVacio } from '@/lib/apuestas/catalogo'
import { MAX_APUESTAS_POR_CAPTURA, revisionesDeCaptura, type Revision } from '@/lib/apuestas/propuesta'
import { MAX_INTENTOS, esTemporal } from '@/lib/apuestas/reintentos-ia'
import { apuestasPendientes } from '@/lib/server/pendientes'
import {
  INDICE_UNIDA,
  MAX_FOTOS_UNIDAS,
  MAX_IMAGENES_LECTURA,
  imagenesGuardadas,
  marcarRepetidas,
  partesGuardadas,
  revisionUnida,
  unirPartes,
} from '@/lib/apuestas/unir-capturas'
import { casaParaIA, resolverCasaIndicada, type CasaIndicada } from '@/lib/apuestas/casa-tanda'

// Una petición = UN intento (máximo 60 s de IA; 170 s si son varias imágenes de una apuesta larga); los
// reintentos los pide el móvil.
export const maxDuration = 240

// Tope de seguridad para no disparar el gasto (p. ej. por un fallo que reintente sin parar).
const MAX_POR_HORA = 60

// POST /api/capturas/transcribir — la IA lee una captura ya subida:  { ruta }
// · captura muy alta, en trozos:      { ruta: 1.er trozo, rutas: [todos] }
// · "Son la misma apuesta":           { ruta: la 1.ª, rutas: [todas], fotos: [1,1,2…], misma: true }
// Si falla, la imagen sigue guardada: se puede reintentar o rellenar a mano.
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const userId = await usuarioActual(supabase)
  if (!userId) return responder(401, { error: 'Tu sesión ha caducado. Vuelve a entrar.' })

  const cuerpo = await request.json().catch(() => null)
  const ruta = cuerpo?.ruta
  if (!esRutaPropia(ruta, userId)) return responder(400, { error: 'Captura no válida.' })
  const rutas: string[] = cuerpo?.rutas === undefined ? [ruta] : cuerpo.rutas
  const misma = cuerpo?.misma === true
  if (
    !Array.isArray(rutas) || rutas[0] !== ruta || rutas.length > MAX_IMAGENES_LECTURA ||
    new Set(rutas).size !== rutas.length || !rutas.every((r) => esRutaPropia(r, userId))
  ) {
    return responder(400, { error: 'Capturas no válidas.' })
  }
  // De qué captura es cada imagen (los trozos de una muy alta comparten número).
  const fotos: number[] = misma ? cuerpo?.fotos : rutas.map(() => 1)
  if (!Array.isArray(fotos) || fotos.length !== rutas.length || !fotos.every((f) => Number.isInteger(f) && f >= 1 && f <= MAX_FOTOS_UNIDAS)) {
    return responder(400, { error: 'Capturas no válidas.' })
  }
  // Número de intento (1-3) para esta captura: más allá no se llama a la IA.
  const intento = cuerpo?.intento ?? 1
  if (!Number.isInteger(intento) || intento < 1 || intento > MAX_INTENTOS) {
    return responder(400, { codigo: 'demasiados_intentos', error: 'Demasiados intentos seguidos. Pulsa «Reintentar» más tarde o rellénala a mano.' })
  }

  // Si esta captura ya se leyó bien (p. ej. se perdió la respuesta y el móvil reintenta), se
  // devuelve esa lectura: ni se vuelve a pagar ni se crea otra fila.
  const { data: previa } = await supabase
    .from('transcripciones')
    .select('id, propuesta')
    .eq('imagen', ruta)
    .eq('resultado', 'ok')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  // (Solo si fue la misma petición: unir dos capturas ya leídas por separado es otra lectura.)
  const mismasImagenes = (g: string[]) => (g.length ? g : [ruta]).join() === rutas.join()
  if (previa?.id && !!partesGuardadas(previa.propuesta) === misma && mismasImagenes(imagenesGuardadas(previa.propuesta))) {
    const pendientes = await apuestasPendientes(supabase, { id: previa.id }).catch(() => [])
    if (pendientes.length) {
      return responder(200, { transcripcionId: previa.id, revisiones: pendientes.map((p) => p.revision), indices: pendientes.map((p) => p.indice), total: pendientes[0].total, reutilizada: true })
    }
  }

  const haceUnaHora = new Date(Date.now() - 3600_000).toISOString()
  const { count } = await supabase
    .from('transcripciones')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', haceUnaHora)
  if ((count ?? 0) >= MAX_POR_HORA) {
    return responder(429, {
      codigo: 'tope_hora',
      error: `Has llegado al máximo de ${MAX_POR_HORA} lecturas por hora. Espera un poco o rellénala a mano.`,
    })
  }

  const descargas = await Promise.all(rutas.map((r) => supabase.storage.from(BUCKET).download(r)))
  const imagenes: ImagenIA[] = []
  for (const { data: blob, error: e } of descargas) {
    if (e || !blob) {
      registrarError('capturas:descargar', e)
      return responder(404, { error: 'No se encuentra la imagen. Vuelve a subirla.' })
    }
    const bytes = Buffer.from(await blob.arrayBuffer())
    const tipo = detectarTipo(bytes)
    if (!tipo) return responder(415, { error: 'Formato de imagen no admitido.' })
    imagenes.push({ bytes, tipo })
  }

  // Catálogo del usuario (si fallara, se lee igualmente sin él).
  const catalogo = await leerCatalogo(supabase).catch((e) => {
    registrarError('catalogo:leer', e)
    return catalogoVacio()
  })
  // Casa de la tanda: solo si es una casa activa de ESTE usuario (leída con su sesión). Si no, se
  // lee como "Que la detecte la IA" y queda en el log (sin datos personales).
  let indicada: CasaIndicada | null = null
  if (typeof cuerpo?.casaId === 'string' && cuerpo.casaId) {
    const { data: casas, error: eCasas } = await supabase.from('casas_apuestas').select('id, nombre, archivada').eq('user_id', userId)
    if (eCasas) registrarError('capturas:casa-tanda', eCasas)
    indicada = resolverCasaIndicada(cuerpo.casaId, casas ?? [])
    if (!indicada && !eCasas) console.warn('[capturas:casa-tanda]', { motivo: 'casa no válida: se lee sin casa indicada' })
  }
  const casaIA = indicada ? casaParaIA(indicada.nombre) : null
  // Una sola imagen: como siempre. Varias: puede pasar del minuto, y Safari corta las peticiones que
  // no reciben nada; la respuesta va goteando espacios hasta el resultado (JSON los ignora).
  if (rutas.length === 1 && !misma) return leerYGuardar()
  return conLatido(leerYGuardar())

  async function leerYGuardar(): Promise<Response> {
    const ahora = new Date()
    const r = misma
      ? await transcribirMismaApuesta(imagenes, fotos, catalogoParaIA(catalogo), casaIA)
      : await transcribirCaptura(imagenes, catalogoParaIA(catalogo), casaIA)

    // Una captura = una transcripción = un coste, aunque traiga varias apuestas. Solo cuentan las
    // apuestas VÁLIDAS (selección legible con pronóstico); las cortadas se ignoran y se cuentan.
    let validas: { indice: number; revision: Revision }[] = []
    let ignoradas = 0
    let propuesta: object | null = rutas.length > 1 ? { apuestas: [] } : null
    if (r.ok && 'partes' in r.propuesta) {
      // Las capturas se unen aquí, en el código. Se guardan las partes para retomar o separar sin otra
      // lectura, y la unida como apuesta 0 (también la entiende la versión anterior de la app).
      const { partes, motivo } = r.propuesta
      const revision = partes.length ? revisionUnida(partes, catalogo, ahora, indicada) : null
      if (revision) validas = [{ indice: INDICE_UNIDA, revision }]
      propuesta = { hay_apuestas: !!revision, motivo, apuestas: revision ? [unirPartes(partes, ahora).apuesta] : [], partes }
    } else if (r.ok && 'apuestas' in r.propuesta) {
      ;({ validas, ignoradas } = revisionesDeCaptura(r.propuesta, catalogo, ahora, indicada))
      if (rutas.length > 1) validas = validas.map((v) => ({ ...v, revision: marcarRepetidas(v.revision) }))
      propuesta = { ...r.propuesta, apuestas: r.propuesta.apuestas.slice(0, MAX_APUESTAS_POR_CAPTURA) }
    }
    // Todas las imágenes de la lectura (la principal va en su columna): para verlas y para borrarlas.
    if (propuesta && rutas.length > 1) propuesta = { ...propuesta, imagenes: rutas, fotos }
    // La casa elegida para esta tanda (para retomar la revisión con ella).
    if (propuesta && r.ok && indicada) propuesta = { ...propuesta, casa_indicada: indicada }
    const noEsApuesta = r.ok && validas.length === 0
    let transcripcionId: string | null = null
    if (r.uso) {
      const { data, error: eLog } = await supabase
        .from('transcripciones')
        .insert({
          imagen: ruta,
          modelo: r.uso.modelo.slice(0, 100),
          resultado: r.ok ? (noEsApuesta ? 'no_es_apuesta' : 'ok') : 'error',
          error_codigo: r.ok ? null : r.codigo,
          tokens_entrada: r.uso.tokensEntrada,
          tokens_salida: r.uso.tokensSalida,
          coste_usd: r.uso.costeUsd,
          duracion_ms: r.uso.duracionMs,
          n_apuestas: r.ok ? validas.length : null,
          version_instrucciones: VERSION_INSTRUCCIONES,
          // Lo que propuso la IA (con los campos dudosos y su motivo): para diagnosticar
          // y para retomar la revisión sin volver a pagar otra lectura.
          propuesta,
        })
        .select('id')
        .single()
      if (eLog) registrarError('ia:registrar-coste', eLog)
      transcripcionId = data?.id ?? null
    }

    // Los errores temporales (saturación, límite, tiempo, conexión) se reintentan desde el móvil.
    if (!r.ok) {
      return responder(200, { codigo: r.codigo, error: r.mensaje, temporal: esTemporal(r.codigo), reintentarEnS: r.retryAfterS ?? null })
    }
    if (noEsApuesta) {
      const motivo = (r.propuesta.motivo ?? '').trim().slice(0, 200)
      return responder(200, {
        codigo: 'no_es_apuesta',
        error:
          ignoradas > 0
            ? `Solo he encontrado ${ignoradas === 1 ? 'una apuesta cortada o sin selección' : `${ignoradas} apuestas cortadas o sin selección`}. Haz la captura con la apuesta entera, o rellénala a mano.`
            : `Esta imagen no parece una apuesta${motivo ? `: ${motivo}` : '.'} Puedes descartarla o rellenarla a mano.`,
      })
    }
    return responder(200, {
      transcripcionId,
      revisiones: validas.map((v) => v.revision),
      indices: validas.map((v) => v.indice),
      total: validas.length,
      ignoradas,
    })
  }
}

// Envía espacios cada 10 s mientras se lee y, al final, el JSON. El estado HTTP ya ha salido (200):
// el móvil mira el contenido, que es igual que siempre (revisiones, o codigo + error).
function conLatido(trabajo: Promise<Response>): Response {
  const texto = new TextEncoder()
  let latido: ReturnType<typeof setInterval> | undefined
  const cuerpo = new ReadableStream<Uint8Array>({
    async start(c) {
      let cerrado = false
      const enviar = (t: string) => {
        if (cerrado) return
        try {
          c.enqueue(texto.encode(t))
        } catch {
          cerrado = true // el móvil se ha ido: la lectura sigue y queda guardada para retomarla
        }
      }
      enviar(' ')
      latido = setInterval(() => enviar(' '), 10_000)
      try {
        enviar(await (await trabajo).text())
      } catch (e) {
        registrarError('capturas:transcribir-varias', e)
        enviar(JSON.stringify({ codigo: 'desconocido', error: 'Algo ha fallado al leer las capturas. Pulsa «Reintentar».', temporal: false }))
      } finally {
        clearInterval(latido)
        try {
          c.close()
        } catch {}
      }
    },
    cancel() {
      clearInterval(latido)
    },
  })
  return new Response(cuerpo, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' } })
}

function responder(status: number, cuerpo: object) {
  return NextResponse.json(cuerpo, { status, headers: { 'Cache-Control': 'no-store' } })
}
