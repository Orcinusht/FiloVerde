import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { casaIndicadaGuardada } from '@/lib/apuestas/casa-tanda'
import { completarPropuestaAntigua, esquemaPropuestaIA, revisionesDeCaptura, type ApuestaPendiente } from '@/lib/apuestas/propuesta'
import { fotosGuardadas, imagenesGuardadas, marcarRepetidas, partesGuardadas, pendientesDeUnion } from '@/lib/apuestas/unir-capturas'
import { BUCKET, registrarError } from './capturas'
import { leerCatalogo } from './catalogo'
import { catalogoVacio } from '@/lib/apuestas/catalogo'

// Apuestas que la IA propuso y que aún no se han guardado ni descartado.
// Permite retomar la revisión (sin volver a llamar a la IA) si se cerró la app a mitad.

export type { ApuestaPendiente }

type FilaTranscripcion = {
  id: string
  imagen: string | null
  propuesta: unknown
  descartadas: number[] | null
  n_apuestas: number | null
  created_at: string
}

export async function apuestasPendientes(
  supabase: SupabaseClient,
  // imagen/id: solo esa lectura · conImagen: solo las que aún tienen captura (para no borrarla)
  filtro: { imagen?: string; id?: string; conImagen?: boolean } = {},
): Promise<ApuestaPendiente[]> {
  // Las 50 lecturas MÁS RECIENTES. (Hasta el 2026-12-22 se miraban las 50 más antiguas: con más de
  // 50 lecturas, las nuevas sin revisar no salían y su captura se borraba a las 2 horas.)
  let q = supabase
    .from('transcripciones')
    .select('id, imagen, propuesta, descartadas, n_apuestas, created_at')
    .eq('resultado', 'ok')
    .gt('n_apuestas', 0)
    .order('created_at', { ascending: false })
    .limit(filtro.conImagen ? 500 : 50)
  if (filtro.imagen) q = q.eq('imagen', filtro.imagen)
  if (filtro.id) q = q.eq('id', filtro.id)
  if (filtro.conImagen) q = q.not('imagen', 'is', null)
  const { data, error } = await q
  if (error) throw error
  const filas = ((data ?? []) as FilaTranscripcion[]).reverse() // en orden, de la más antigua a la más nueva
  if (filas.length === 0) return []

  const { data: guardadas, error: e2 } = await supabase
    .from('apuestas')
    .select('transcripcion_id, transcripcion_indice')
    .in(
      'transcripcion_id',
      filas.map((f) => f.id),
    )
  if (e2) throw e2
  const catalogo = await leerCatalogo(supabase).catch(() => catalogoVacio())
  const hechas = new Set((guardadas ?? []).map((g) => `${g.transcripcion_id}:${g.transcripcion_indice}`))

  const pendientes: ApuestaPendiente[] = []
  for (const f of filas) {
    const imagenes = imagenesGuardadas(f.propuesta)
    const fotos = fotosGuardadas(f.propuesta)
    // La principal vacía = las imágenes ya se borraron.
    const varias = f.imagen && imagenes.length > 1 ? { rutas: imagenes, fotos } : {}
    const partes = partesGuardadas(f.propuesta)
    if (partes) {
      // "Son la misma apuesta": la unida (o, si el usuario la separó, cada captura por su lado).
      const lista = pendientesDeUnion(
        partes,
        {
          descartadas: new Set(f.descartadas ?? []),
          guardadas: new Set((guardadas ?? []).filter((g) => g.transcripcion_id === f.id).map((g) => g.transcripcion_indice as number)),
        },
        { catalogo, referencia: new Date(f.created_at), indicada: casaIndicadaGuardada(f.propuesta) },
      )
      lista.forEach(({ indice, revision }, k) =>
        pendientes.push({ transcripcionId: f.id, indice, total: lista.length, posicion: k + 1, ruta: f.imagen, ...varias, misma: true, revision }),
      )
      continue
    }
    const propuesta = esquemaPropuestaIA.safeParse(completarPropuestaAntigua(f.propuesta))
    if (!propuesta.success) continue
    // Solo las apuestas válidas (con selección legible); "Hoy"/"Mañana" respecto al día de la lectura.
    // Con la casa elegida para su tanda, si la tenía (v7).
    const { validas } = revisionesDeCaptura(propuesta.data, catalogo, new Date(f.created_at), casaIndicadaGuardada(f.propuesta))
    const descartadas = new Set(f.descartadas ?? [])
    validas.forEach(({ indice, revision }, k) => {
      if (!descartadas.has(indice) && !hechas.has(`${f.id}:${indice}`)) {
        pendientes.push({ transcripcionId: f.id, indice, total: validas.length, posicion: k + 1, ruta: f.imagen, ...varias, revision: imagenes.length > 1 ? marcarRepetidas(revision) : revision })
      }
    })
  }
  return pendientes
}

// Borra la captura del bucket SOLO si ya no la usa ninguna apuesta guardada ni
// queda ninguna apuesta de esa captura pendiente de revisar. Las transcripciones
// se conservan (son el registro de coste) y se les vacía el enlace a la imagen.
// `ruta` es la imagen principal: con ella se borran las demás de su lectura (varias capturas o
// trozos) y `otras` (subidas a la vez, si la lectura no llegó a guardarse).
export async function limpiarImagenSiNoSeUsa(supabase: SupabaseClient, ruta: string, otras: string[] = []): Promise<boolean> {
  const { count, error } = await supabase
    .from('apuestas')
    .select('id', { count: 'exact', head: true })
    .eq('imagen_origen', ruta)
  if (error) throw error
  if ((count ?? 0) > 0) return false

  const pendientes = await apuestasPendientes(supabase, { imagen: ruta })
  if (pendientes.length > 0) return false

  const { data: lecturas, error: eL } = await supabase.from('transcripciones').select('propuesta').eq('imagen', ruta)
  if (eL) throw eL
  const extra = [...otras, ...(lecturas ?? []).flatMap((l) => imagenesGuardadas(l.propuesta))]
  const { error: e2 } = await supabase.storage.from(BUCKET).remove([...new Set([ruta, ...extra])])
  if (e2) {
    // El enlace en la transcripción se mantiene: así el reintento sabe que falta borrarla.
    registrarError('capturas:borrar', e2)
    return false
  }
  const { error: e3 } = await supabase.from('transcripciones').update({ imagen: null }).eq('imagen', ruta)
  if (e3) registrarError('transcripciones:soltar-imagen', e3)
  return true
}
