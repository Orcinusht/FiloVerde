import { Suspense, type ReactNode } from 'react'
import Link from 'next/link'
import { headers } from 'next/headers'
import { PageHeader } from '@/components/page-header'
import { formatoFecha } from '@/lib/apuestas/fechas'
import { HORAS_BUZON } from '@/lib/compartir/envios'
import { createClient } from '@/lib/supabase/server'
import { registrarError, usuarioActual } from '@/lib/server/capturas'
import { estadoCodigo } from '@/lib/server/compartir'
import { CodigoAtajo, Copiar } from './codigo'

export const metadata = { title: 'Compartir desde el iPhone · Filoverde' }

export default function Page() {
  return (
    <>
      <PageHeader
        title="Compartir desde el iPhone"
        accion={
          <Link href="/ajustes" className="flex h-11 shrink-0 items-center px-2 text-sm font-semibold text-muted">
            ← Ajustes
          </Link>
        }
      />
      <div className="space-y-5 px-4 pb-6 pt-2">
        <p className="text-sm text-muted">
          Con un Atajo del iPhone puedes mandar capturas desde Fotos (o desde cualquier app con «Compartir») sin abrir Filoverde. Llegan juntas y te esperan
          en Apuestas {HORAS_BUZON} horas. La IA no lee nada hasta que las abres.
        </p>
        <Suspense fallback={<div className="h-60 animate-pulse rounded-xl bg-surface" />}>
          <Contenido />
        </Suspense>
      </div>
    </>
  )
}

async function Contenido() {
  const cab = await headers()
  const host = cab.get('x-forwarded-host') ?? cab.get('host') ?? 'filo-verde.vercel.app'
  const direccion = `${/^localhost(:|$)/.test(host) ? 'http' : 'https'}://${host}/api/compartir`
  let estado: Awaited<ReturnType<typeof estadoCodigo>> = null
  let error = false
  try {
    const supabase = await createClient()
    const userId = await usuarioActual(supabase)
    if (userId) estado = await estadoCodigo(supabase, userId)
  } catch (e) {
    registrarError('compartir:estado', e) // p. ej. si aún no se ha aplicado la migración
    error = true
  }
  if (error)
    return (
      <p role="alert" className="rounded-2xl border border-red-500/40 bg-red-500/5 p-4 text-sm">
        No se ha podido consultar tu código. Recarga la página en unos segundos.
      </p>
    )
  return (
    <>
      <section className="space-y-2">
        <Titulo>1 · Tu código personal</Titulo>
        <p className="text-sm text-muted">Solo sirve para enviarte capturas: con él nadie puede ver ni cambiar tus apuestas.</p>
        <CodigoAtajo
          activo={estado ? { pista: estado.pista, creado: formatoFecha(estado.creado, { conHora: false }), uso: estado.ultimoUso ? formatoFecha(estado.ultimoUso) : null } : null}
        />
      </section>

      <section className="space-y-2">
        <Titulo>2 · Crear el Atajo (una sola vez, unos 5 minutos)</Titulo>
        <p className="text-sm text-muted">Los nombres pueden variar un poco según tu versión de iOS. Para añadir cada acción, escribe su nombre en el buscador de abajo.</p>
        <ol className="space-y-2">
          <Paso n={1}>
            Abre la app <B>Atajos</B> y pulsa <B>+</B> (arriba a la derecha). Toca el nombre de arriba → <B>Renombrar</B> → escribe <B>Enviar a Filoverde</B>.
          </Paso>
          <Paso n={2}>
            Pulsa el botón de información <B>ⓘ</B> y activa <B>Mostrar en la hoja para compartir</B>. Vuelve. Arriba aparece «Recibir … de Hoja para compartir»:
            toca la lista de tipos, deja marcado solo <B>Imágenes</B>.
          </Paso>
          <Paso n={3}>
            Añade la acción <B>Número aleatorio</B>. Pon mínimo <B>1</B> y máximo <B>999999999</B>. (Sirve para que las que compartas juntas lleguen juntas.)
          </Paso>
          <Paso n={4}>
            Añade <B>Repetir con cada</B>. En el hueco debe poner <B>Entrada del atajo</B>; si pone otra cosa, tócalo → <B>Seleccionar variable</B> → el bloque de
            arriba del todo. Las dos acciones siguientes van <B>dentro</B>, entre «Repetir» y «Fin de repetir» (arrástralas si hace falta).
          </Paso>
          <Paso n={5}>
            Añade <B>Convertir imagen</B>: convertir <B>Elemento repetido</B> a <B>JPEG</B>. Si aparece «Calidad», déjala hacia el <B>80 %</B>. No añadas «Redimensionar».
          </Paso>
          <Paso n={6}>
            Añade <B>Obtener contenido de URL</B>. En «URL» pega esta dirección:
            <span className="mt-2 block break-all rounded-xl bg-background p-3 font-mono text-xs" data-direccion="">
              {direccion}
            </span>
            <span className="mt-2 block">
              <Copiar texto={direccion} etiqueta="Copiar la dirección" />
            </span>
          </Paso>
          <Paso n={7}>
            En esa misma acción pulsa la flecha (<B>Mostrar más</B>):
            <ul className="mt-1 list-disc space-y-1 pl-5">
              <li>
                <B>Método</B>: POST.
              </li>
              <li>
                <B>Cabeceras</B> → añade una: clave <B>codigo</B> (sin tilde), texto: pega <B>tu código</B>.
              </li>
              <li>
                Añade otra: clave <B>envio</B>, texto: toca el hueco y elige la variable <B>Número aleatorio</B>, encima del teclado.
              </li>
              <li>
                <B>Cuerpo de la solicitud</B>: elige <B>Archivo</B> y, en «Archivo», la variable <B>Imagen convertida</B>.
              </li>
            </ul>
          </Paso>
          <Paso n={8}>
            Debajo de «Fin de repetir», añade <B>Mostrar alerta</B>. Borra su texto y pon la variable <B>Resultados de la repetición</B>. Pulsa <B>OK</B>: ya está.
          </Paso>
        </ol>
      </section>

      <section className="space-y-2">
        <Titulo>3 · Usarlo</Titulo>
        <ol className="space-y-2">
          <Paso n={1}>
            En <B>Fotos</B>, selecciona una o varias capturas (en orden) → <B>Compartir</B> → <B>Enviar a Filoverde</B>. La primera vez, el iPhone pide permiso para
            conectar: <B>Permitir siempre</B>.
          </Paso>
          <Paso n={2}>Sale una línea por captura: «✅ Captura 1 enviada», o «❌ No enviada» con el motivo.</Paso>
          <Paso n={3}>
            Abre Filoverde: en Apuestas verás «Has recibido 3 capturas». Al abrirlas, marca <B>Son la misma apuesta</B> si son trozos de una larga.
          </Paso>
        </ol>
      </section>

      <section className="space-y-2">
        <Titulo>Si algo falla</Titulo>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          <li>
            «El código no vale»: revisa que la clave de la cabecera sea <B>codigo</B>, o crea otro código y pégalo.
          </li>
          <li>
            «Request Entity Too Large»: esa imagen pesa más de 4 MB. Baja la calidad del paso 5 o súbela desde Filoverde → + Nueva, que la corta sola.
          </li>
          <li>Las que comparto juntas llegan separadas: falta la cabecera <B>envio</B>, o el Número aleatorio está dentro del «Repetir» en vez de encima.</li>
          <li>Aviso del iPhone de que no hay conexión: no se ha enviado. Vuelve a compartir cuando tengas internet.</li>
          <li>El Atajo no sale al compartir: baja en la lista de Compartir → «Editar acciones», o revisa el paso 2.</li>
        </ul>
      </section>
    </>
  )
}

const B = ({ children }: { children: ReactNode }) => <strong className="font-semibold text-foreground">{children}</strong>
const Titulo = ({ children }: { children: ReactNode }) => <h2 className="text-base font-semibold">{children}</h2>
function Paso({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3 rounded-2xl border border-border bg-surface p-3 text-sm">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand/15 text-xs font-bold text-brand" aria-hidden="true">
        {n}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  )
}
