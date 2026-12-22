import type { NextRequest } from 'next/server'
import { RESPUESTA_FALLO, falloDeHint, limpiarCodigo, limpiarEnvio, textoEnviada, type FalloEnvio } from '@/lib/compartir/envios'
import { MAX_BYTES_CAPTURA, detectarTipo, registrarError } from '@/lib/server/capturas'
import { recibirCaptura } from '@/lib/server/compartir'

export const maxDuration = 60

// POST /api/compartir — lo usa el Atajo del iPhone, SIN sesión: una imagen por petición (así varias
// a la vez no chocan con los ~4,5 MB de Vercel). Cabeceras: codigo (personal) y envio (el mismo
// número para las compartidas juntas). Responde una línea de texto que el Atajo enseña tal cual.
export async function POST(request: NextRequest) {
  const codigo = limpiarCodigo(request.headers.get('codigo') ?? request.headers.get('authorization'))
  if (!codigo) return fallo('codigo')
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BYTES_CAPTURA + 64 * 1024) return fallo('tamano')

  let imagen: Uint8Array
  try {
    imagen = await leerImagen(request)
  } catch {
    return fallo('vacia')
  }
  if (imagen.length === 0) return fallo('vacia')
  if (imagen.length > MAX_BYTES_CAPTURA) return fallo('tamano')
  if (!detectarTipo(imagen)) return fallo('formato')

  // Sin cabecera «envio», cada imagen llega por su lado.
  const envio = limpiarEnvio(request.headers.get('envio')) ?? crypto.randomUUID()
  try {
    const { data, error } = await recibirCaptura(codigo, envio, imagen)
    if (error) {
      const f = falloDeHint(error.hint)
      if (f === 'otro') registrarError('compartir:recibir', error)
      return fallo(f)
    }
    return texto(200, textoEnviada(Number(data) || 1))
  } catch (e) {
    registrarError('compartir:recibir', e)
    return fallo('otro')
  }
}

// Cuerpo «Archivo» (lo normal) o «Formulario» (si se eligió ese en el Atajo).
async function leerImagen(request: NextRequest): Promise<Uint8Array> {
  if (!/^multipart\/form-data/i.test(request.headers.get('content-type') ?? '')) return new Uint8Array(await request.arrayBuffer())
  for (const [, v] of await request.formData()) if (v instanceof Blob) return new Uint8Array(await v.arrayBuffer())
  return new Uint8Array()
}

const fallo = (f: FalloEnvio) => texto(RESPUESTA_FALLO[f].estado, RESPUESTA_FALLO[f].texto)

function texto(status: number, t: string) {
  return new Response(t, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
}
