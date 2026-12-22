'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { descartarCaptura, recuperarDescartada, separarUnida, terminarCola } from '@/app/(app)/apuestas/actions'
import { valoresVacios, type Opcion, type ValoresFormulario } from '@/lib/apuestas/formulario'
import type { MotivoRevision } from '@/lib/apuestas/estados'
import { MAX_FOTOS_UNIDAS, MAX_IMAGENES_LECTURA, pareceLaMisma } from '@/lib/apuestas/unir-capturas'
import type { ApuestaPendiente, InfoUnion, Revision } from '@/lib/apuestas/propuesta'
import type { Catalogo } from '@/lib/apuestas/catalogo'
import { ErrorImagen, reducirImagen } from '@/lib/navegador/reducir-imagen'
import { FormularioApuesta } from './formulario-apuesta'
import { conocidosDeTanda } from '@/lib/apuestas/partidos'
import { CASA_IA, TEXTO_CASA_IA, opcionesCasaTanda } from '@/lib/apuestas/casa-tanda'
import { MAX_INTENTOS, esperaAntesDeReintentar, pausaLoteTrasLimite } from '@/lib/apuestas/reintentos-ia'
import { VisorCaptura } from './visor-captura'
import { EleccionApuestas } from './eleccion-apuestas'
import { Recibidas, type ArchivoRecibido } from './recibidas'
import { borrarRecibidas } from './aviso-recibidas'
import { estadoCola, resumenCola, siguientePendiente, type EstadoItemCola, paraDescartarTodas } from '@/lib/apuestas/cola'

export const MAX_LOTE = 5

type Paso = 'esperando' | 'reduciendo' | 'subiendo' | 'leyendo' | 'eligiendo' | 'lista' | 'error' | 'manual'

// Cada elemento de la cola es una captura (mientras se lee o se eligen sus apuestas) o una
// apuesta a revisar. Una captura con varias apuestas se convierte en varios elementos.
type Item = {
  clave: string
  archivos?: File[] // una captura; varias si «Son la misma apuesta»
  recibidas?: string[] // vienen del Atajo del iPhone: se quitan del buzón cuando ya están leídas
  paso: Paso
  progreso?: string // «Captura 2 de 5»
  ruta?: string | null // imagen principal (la primera)
  // Todas las imágenes de la lectura si hay más de una, y de qué captura es cada una (los trozos de
  // una captura muy alta comparten número). `subidas`: las que ya están arriba si se corta a medias.
  rutas?: string[]
  fotos?: number[]
  subidas?: { ruta: string; foto: number }[]
  misma?: boolean // «Son la misma apuesta»
  // Dos capturas ya leídas que se unen: sus lecturas se descartan cuando la conjunta salga bien.
  sustituye?: { transcripcionId: string; indice: number }[]
  marcas?: { dudosos: Record<string, MotivoRevision>; union: InfoUnion } // lo ya decidido en una unida
  revision?: Revision
  transcripcionId?: string | null
  indice?: number // posición de la apuesta dentro de la captura (0, 1…)
  total?: number // cuántas apuestas válidas trae la captura (o cuántas se eligieron)
  posicion?: number // 1.ª, 2.ª… dentro de la captura
  elegidas?: boolean // vienen de la pantalla "¿Cuáles quieres guardar?"
  error?: string
  intento?: number // intento de lectura en curso (1-3)
  motivoReintento?: string // por qué se está reintentando
  temporal?: boolean // el último fallo fue temporal (saturación, límite…): queda pendiente de reintentar
  casaId?: string // casa elegida para la tanda al subir esta captura ('' = que la detecte la IA)
  // Revisión: pendiente, guardada (con su id y lo guardado) o descartada.
  estado?: EstadoItemCola
  apuestaId?: string
  guardado?: ValoresFormulario
  borrador?: ValoresFormulario // lo editado en la revisión (aún sin guardar): para las siguientes de la tanda
  // Captura con varias apuestas: las que se pueden elegir y cuántas se ignoraron (cortadas).
  opciones?: { indice: number; revision: Revision }[]
  ignoradas?: number
}

const TEXTO_PASO: Partial<Record<Paso, string>> = {
  esperando: 'En cola…',
  reduciendo: 'Preparando la imagen…',
  subiendo: 'Subiendo la captura…',
  leyendo: 'La IA está leyendo la captura…',
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))
const CLAVE_SESION = 'filoverde:cola'

// Flujo: elegir 1–5 capturas → se preparan, suben y leen una detrás de otra (mientras revisas la
// primera, se van leyendo las siguientes) → (si una captura trae varias apuestas, eliges cuáles)
// → revisar con Anterior / Siguiente → guardar o descartar → resumen → Terminar.
// En una cola de varias apuestas las capturas se borran al Terminar (para poder volver atrás);
// con una sola, al guardar (como siempre). Si se cierra la app, las limpia el borrado de las 2 h.
export function RegistroCapturas({
  casas,
  estrategias,
  pendientes = [],
  catalogo: catalogoInicial,
  casaInicial = CASA_IA,
  abrirRecibidas = false,
}: {
  casas: Opcion[]
  estrategias: Opcion[]
  catalogo: Catalogo
  pendientes?: ApuestaPendiente[] // para retomar una revisión a medias
  casaInicial?: string // "Casa de esta tanda" preseleccionada ('' = que la detecte la IA)
  abrirRecibidas?: boolean // vienes del aviso «Has recibido N capturas del iPhone»
}) {
  // Casa de esta tanda: se elige antes de subir y viaja con cada captura a la lectura de la IA.
  const [casaTanda, setCasaTanda] = useState(casaInicial)
  const router = useRouter()
  const [items, setItems] = useState<Item[]>(() =>
    pendientes.map((p) => ({
      clave: `pendiente-${p.transcripcionId}-${p.indice}`,
      paso: 'lista' as const,
      estado: 'pendiente' as const,
      ruta: p.ruta,
      rutas: p.rutas,
      fotos: p.fotos,
      misma: p.misma,
      revision: p.revision,
      transcripcionId: p.transcripcionId,
      indice: p.indice,
      total: p.total,
      posicion: p.posicion,
    })),
  )
  // Dos o más capturas elegidas: antes de leerlas se pregunta si son la misma apuesta.
  const [porConfirmar, setPorConfirmar] = useState<File[] | null>(null)
  // Las que vienen del iPhone: su id en el buzón, en el mismo orden que `porConfirmar`.
  const [idsRecibidas, setIdsRecibidas] = useState<string[] | null>(null)
  const [abrirSola, setAbrirSola] = useState(abrirRecibidas) // solo la primera vez
  const [actual, setActual] = useState(0)
  // Partidos de las apuestas anteriores de la tanda (guardadas o editadas): rellenan el mismo partido.
  const clavesAnteriores = items
    .slice(0, actual)
    .map((it) => (estadoCola(it) === 'descartada' ? '' : JSON.stringify((it.guardado ?? it.borrador)?.selecciones ?? null)))
    .join('\u0001')
  const conocidosTanda = useMemo(
    () =>
      conocidosDeTanda(
        items
          .slice(0, actual)
          .filter((it) => estadoCola(it) !== 'descartada')
          .map((it) => it.guardado ?? it.borrador)
          .filter((v): v is ValoresFormulario => !!v),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo cambia si cambian esas selecciones
    [clavesAnteriores],
  )
  // Lo que se va editando en la apuesta actual (estable: no provoca bucles en el formulario).
  const claveActual = useRef<string | null>(null)
  const alCambiarValores = useCallback((v: ValoresFormulario) => {
    const c = claveActual.current
    if (!c) return
    const it = itemsRef.current.find((x) => x.clave === c)
    if (!it || it.borrador === v) return
    itemsRef.current = itemsRef.current.map((x) => (x.clave === c ? { ...x, borrador: v } : x))
    setItems(itemsRef.current)
  }, [])
  // En una apuesta unida, lo ya decidido se conserva al ir y volver en la cola.
  const alCambiarUnion = useCallback((marcas: NonNullable<Item['marcas']>) => {
    const c = claveActual.current
    const it = itemsRef.current.find((x) => x.clave === c)
    if (!it || (it.marcas?.dudosos === marcas.dudosos && it.marcas.union === marcas.union)) return
    itemsRef.current = itemsRef.current.map((x) => (x.clave === c ? { ...x, marcas } : x))
    setItems(itemsRef.current)
  }, [])
  const [verResumen, setVerResumen] = useState(false)
  const [descartadasAlElegir, setDescartadasAlElegir] = useState(0)
  const [aviso, setAviso] = useState<string | null>(null)
  const [opcionesCasas, setOpcionesCasas] = useState(casas)
  const [opcionesEstrategias, setOpcionesEstrategias] = useState(estrategias)
  // Lo creado en una apuesta (deporte, liga) sirve también para las siguientes.
  const [catalogo, setCatalogo] = useState(catalogoInicial)
  const itemsRef = useRef<Item[]>(items)
  const enMarcha = useRef(false)
  // Retry-after (s) del último 429 que agotó los intentos (-1 = sin cabecera); null = ninguno.
  const ultimoLimite = useRef<number | null>(null)
  const montado = useRef(false)
  const terminada = useRef(false)

  function actualizar(clave: string, cambios: Partial<Item>) {
    itemsRef.current = itemsRef.current.map((it) => (it.clave === clave ? { ...it, ...cambios } : it))
    setItems(itemsRef.current)
  }
  function poner(nuevos: Item[]) {
    itemsRef.current = nuevos
    setItems(nuevos)
  }

  // ---------- Persistencia en la pestaña (sobrevive a una recarga) ----------
  useEffect(() => {
    montado.current = true
    try {
      // Solo al RECARGAR la página: abrir "Nueva apuesta" de nuevo empieza una cola nueva.
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
      const recarga = nav?.type === 'reload' && new URL(nav.name).pathname === window.location.pathname
      const guardada = sessionStorage.getItem(CLAVE_SESION)
      if (!recarga) sessionStorage.removeItem(CLAVE_SESION)
      if (guardada && recarga) {
        const e = JSON.parse(guardada) as { items: Item[]; actual: number; descartadasAlElegir?: number }
        // Lo que se estaba subiendo o leyendo vuelve a la cola (la captura ya subida se reutiliza).
        const recuperados = e.items
          .filter((it) => it.ruta || !['esperando', 'reduciendo', 'subiendo'].includes(it.paso))
          .map((it) => (['esperando', 'reduciendo', 'subiendo', 'leyendo'].includes(it.paso) ? { ...it, paso: 'esperando' as const, intento: undefined } : it))
        if (recuperados.length) {
          // Tras el primer pintado (el servidor no conoce el almacenamiento de la pestaña).
          setTimeout(() => {
            poner(recuperados)
            setActual(Math.min(e.actual, recuperados.length - 1))
            setDescartadasAlElegir(e.descartadasAlElegir ?? 0)
            void procesarCola()
          }, 0)
        }
      }
    } catch {
      // Sin almacenamiento de la pestaña: se sigue sin persistencia.
    }
    return () => {
      montado.current = false
      // Salir de la cola (otra pantalla): se terminan las capturas. Se espera un instante por si
      // React vuelve a montar el componente enseguida (modo de desarrollo).
      setTimeout(() => {
        if (!montado.current) salirDeLaCola()
      }, 0)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (terminada.current) return
    try {
      if (items.length === 0) sessionStorage.removeItem(CLAVE_SESION)
      else {
        const sinArchivo = items.map((it) => ({ ...it, archivos: undefined }))
        sessionStorage.setItem(CLAVE_SESION, JSON.stringify({ items: sinArchivo, actual, descartadasAlElegir }))
      }
    } catch {
      // Lleno o no disponible: no pasa nada.
    }
  }, [items, actual, descartadasAlElegir])

  function rutasDeLaCola() {
    const vistas = new Set<string>()
    return itemsRef.current.map(rutasDe).filter((g) => g.length > 0 && !vistas.has(g[0]) && vistas.add(g[0]))
  }
  function salirDeLaCola() {
    const rutas = rutasDeLaCola()
    try {
      sessionStorage.removeItem(CLAVE_SESION)
    } catch {}
    if (rutas.length && !terminada.current) void terminarCola(rutas).catch(() => {})
  }

  // Avisa si se intenta salir con capturas sin revisar.
  const quedanPendientes = items.some((it) => estadoCola(it) !== 'guardada' && estadoCola(it) !== 'descartada')
  useEffect(() => {
    if (!quedanPendientes) return
    const avisar = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', avisar)
    return () => window.removeEventListener('beforeunload', avisar)
  }, [quedanPendientes])

  async function procesar(item: Item) {
    let ruta = item.ruta
    let rutas = item.rutas
    let fotos = item.fotos
    let codigoFallo: 'temporal' | 'otro' | undefined
    try {
      if (!ruta) {
        const archivos = item.archivos ?? []
        if (!archivos.length) throw new Error('Falta la imagen. Vuelve a elegirla.')
        // Cada captura por separado: si se corta a medias, «Reintentar» sigue por la que falta.
        const subidas = [...(item.subidas ?? [])]
        const total = archivos.length
        for (let k = subidas.length ? Math.max(...subidas.map((s) => s.foto)) : 0; k < total; k++) {
          const progreso = total > 1 ? `Captura ${k + 1} de ${total}` : undefined
          actualizar(item.clave, { paso: 'reduciendo', error: undefined, progreso })
          const trozos = await reducirImagen(archivos[k])
          if (subidas.length + trozos.length > MAX_IMAGENES_LECTURA) throw new Error('Son demasiadas capturas largas para una sola lectura. Prueba con menos capturas.')
          actualizar(item.clave, { paso: 'subiendo', progreso })
          const nuevas: string[] = []
          for (const trozo of trozos) {
            const datos = new FormData()
            datos.append('archivo', trozo, 'captura.jpg')
            const r = await fetch('/api/capturas', { method: 'POST', body: datos })
            const j = await r.json().catch(() => ({}))
            if (!r.ok || !j.ruta) {
              if (nuevas.length) void descartarCaptura({ ruta: nuevas[0], rutas: nuevas }).catch(() => null)
              throw new Error(j.error ?? 'No se ha podido subir la captura.')
            }
            nuevas.push(j.ruta as string)
          }
          subidas.push(...nuevas.map((r) => ({ ruta: r, foto: k + 1 })))
          actualizar(item.clave, { subidas: [...subidas] })
        }
        ruta = subidas[0].ruta
        if (subidas.length > 1) {
          rutas = subidas.map((s) => s.ruta)
          fotos = subidas.map((s) => s.foto)
        }
        actualizar(item.clave, { ruta, rutas, fotos, subidas: undefined, progreso: undefined })
      }
      // Lectura con hasta 3 intentos: solo se reintentan los errores temporales (saturación, límite
      // por minuto, tiempo agotado, conexión), con espera creciente o la que pida Anthropic.
      // Cada intento es una petición nueva con la MISMA captura ya subida (no se sube otra vez).
      let j: Record<string, unknown> = {}
      for (let intento = 1; ; intento++) {
        actualizar(item.clave, { paso: 'leyendo', error: undefined, intento })
        let temporal = false
        let reintentarEnS: number | null = null
        try {
          const r = await fetch('/api/capturas/transcribir', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ruta, intento, casaId: item.casaId ?? '', ...(rutas ? { rutas } : {}), ...(item.misma ? { misma: true, fotos: fotos ?? [1] } : {}) }),
          })
          j = await r.json().catch(() => ({ codigo: r.status >= 500 ? 'timeout' : 'desconocido' }))
          if (r.ok && Array.isArray(j.revisiones) && j.revisiones.length) break
          temporal = j.temporal === true || (!r.ok && r.status >= 500)
          reintentarEnS = typeof j.reintentarEnS === 'number' ? j.reintentarEnS : null
          if (!r.ok && r.status >= 500 && !j.error) j = { ...j, codigo: 'timeout', error: 'La lectura ha tardado demasiado. Pulsa «Reintentar» o rellénala a mano.' }
        } catch {
          // Sin respuesta (red): también es temporal.
          temporal = true
          j = { codigo: 'conexion', error: 'Sin conexión. Comprueba internet y pulsa «Reintentar».' }
        }
        const espera = temporal ? esperaAntesDeReintentar({ intento, retryAfterS: reintentarEnS }) : null
        if (espera == null) {
          if (j.codigo === 'limite') ultimoLimite.current = reintentarEnS ?? -1
          codigoFallo = temporal ? 'temporal' : 'otro'
          throw new Error((j.error as string) ?? 'No se ha podido leer la captura.')
        }
        actualizar(item.clave, {
          intento: intento + 1,
          motivoReintento:
            j.codigo === 'limite'
              ? 'Límite de lecturas por minuto: espero y lo intento de nuevo.'
              : j.codigo === 'saturado'
                ? 'La IA está saturada: lo intento de nuevo.'
                : 'Lo intento de nuevo.',
        })
        await esperar(espera)
      }
      const revisiones = j.revisiones as Revision[]
      const indices = Array.isArray(j.indices) ? (j.indices as number[]) : null
      const total = typeof j.total === 'number' ? j.total : revisiones.length
      const ignoradas = typeof j.ignoradas === 'number' ? j.ignoradas : 0
      const transcripcionId = (j.transcripcionId as string) ?? null
      await cerrarSustituidas(item)
      quitarDelBuzon(item)
      const imagenes = { ruta, rutas, fotos, misma: item.misma }
      const opciones = revisiones.map((revision, i) => ({ indice: indices?.[i] ?? i, revision }))
      // Con 2 o más apuestas válidas, primero se elige cuáles guardar.
      const nuevos: Item[] =
        opciones.length >= 2
          ? [{ clave: item.clave, paso: 'eligiendo', ...imagenes, transcripcionId, total, opciones, ignoradas }]
          : opciones.map((o, k) => ({
              clave: `${item.clave}-${o.indice}`,
              paso: 'lista',
              estado: 'pendiente',
              ...imagenes,
              casaId: item.casaId,
              revision: o.revision,
              transcripcionId,
              indice: o.indice,
              total,
              posicion: k + 1,
              ignoradas: k === 0 ? ignoradas : 0,
            }))
      itemsRef.current = itemsRef.current.flatMap((it) => (it.clave === item.clave ? nuevos : [it]))
      setItems(itemsRef.current)
    } catch (e) {
      const mensaje =
        e instanceof ErrorImagen || e instanceof Error
          ? e.message === 'Failed to fetch' || e.message === 'Load failed'
            ? 'Sin conexión. Comprueba internet y pulsa «Reintentar».'
            : e.message
          : 'Algo ha fallado. Pulsa «Reintentar».'
      actualizar(item.clave, { paso: 'error', error: mensaje, ruta, rutas, fotos, progreso: undefined, intento: undefined, motivoReintento: undefined, temporal: codigoFallo === 'temporal' })
    }
  }

  async function procesarCola() {
    if (enMarcha.current) return
    enMarcha.current = true
    try {
      for (;;) {
        const siguiente = itemsRef.current.find((it) => it.paso === 'esperando')
        if (!siguiente) break
        ultimoLimite.current = null
        await procesar(siguiente)
        // Si una captura acabó en el límite por minuto (429), el lote espera antes de la siguiente.
        if (ultimoLimite.current != null && itemsRef.current.some((it) => it.paso === 'esperando')) {
          await esperar(pausaLoteTrasLimite(ultimoLimite.current >= 0 ? ultimoLimite.current : null))
        }
      }
    } finally {
      enMarcha.current = false
    }
  }

  function elegir(lista: FileList | null) {
    if (!lista || lista.length === 0) return
    const archivos = Array.from(lista)
    setIdsRecibidas(null)
    if (archivos.length > 1) {
      setPorConfirmar(archivos)
      window.scrollTo({ top: 0 })
    } else empezar(archivos, false)
  }

  function abrirDelBuzon(lista: ArchivoRecibido[]) {
    setAbrirSola(false)
    setIdsRecibidas(lista.map((x) => x.id))
    setPorConfirmar(lista.map((x) => x.archivo))
    window.scrollTo({ top: 0 })
  }

  // `ids`: las del buzón del iPhone (se quitan de allí al leerlas).
  function empezar(archivos: File[], misma: boolean, ids: string[] | null = null) {
    const maximo = misma ? MAX_FOTOS_UNIDAS : MAX_LOTE
    setPorConfirmar(null)
    setAviso(archivos.length > maximo ? `Has elegido ${archivos.length}; se procesan las ${maximo} primeras.${misma ? '' : ' Las demás, en otra tanda.'}` : null)
    setIdsRecibidas(null)
    const usar = archivos.slice(0, maximo)
    const grupos = misma ? [usar] : usar.map((a) => [a])
    const nuevos: Item[] = grupos.map((g, i) => ({
      clave: `${Date.now()}-${i}`,
      archivos: g,
      paso: 'esperando',
      casaId: casaTanda,
      ...(misma ? { misma: true } : {}),
      ...(ids ? { recibidas: misma ? ids.slice(0, maximo) : [ids[i]] } : {}),
    }))
    terminada.current = false
    poner(nuevos)
    setActual(0)
    setVerResumen(false)
    setDescartadasAlElegir(0)
    void procesarCola()
  }

  const varias = () => itemsRef.current.length > 1 || descartadasAlElegir > 0

  // Tras guardar o descartar: la siguiente apuesta sin terminar; si no queda ninguna, el
  // resumen (cola de varias) o la lista (una sola apuesta, como siempre).
  function avanzar() {
    const lista = itemsRef.current
    const sig = siguientePendiente(lista.map(estadoCola), actual)
    if (sig != null) {
      setActual(sig)
      window.scrollTo({ top: 0 })
      return
    }
    if (varias()) {
      setVerResumen(true)
      window.scrollTo({ top: 0 })
    } else terminar()
  }

  function terminar() {
    const rutas = rutasDeLaCola()
    terminada.current = true
    try {
      sessionStorage.removeItem(CLAVE_SESION)
    } catch {}
    if (rutas.length && varias()) void terminarCola(rutas).catch(() => {})
    poner([])
    setVerResumen(false)
    router.push('/apuestas')
    router.refresh()
  }

  async function descartar(item: Item) {
    await cerrarSustituidas(item)
    quitarDelBuzon(item)
    // Si otras apuestas de esta captura siguen en la cola, la imagen no se borra
    // (el servidor lo comprueba: solo se borra cuando ya no la usa nadie).
    if (!item.ruta && item.subidas?.length) await descartarCaptura({ ruta: item.subidas[0].ruta, rutas: rutasDe(item) })
    else if (item.ruta || item.transcripcionId) {
      await descartarCaptura({
        ruta: item.ruta ?? null,
        rutas: rutasDe(item),
        transcripcionId: item.transcripcionId ?? null,
        indice: item.indice ?? null,
        conservarImagen: varias(),
      })
    }
    actualizar(item.clave, { estado: 'descartada', paso: item.paso === 'error' ? 'lista' : item.paso })
    avanzar()
  }

  // "Descartar todas": las sin guardar (como «Descartar» una a una) y se termina la cola.
  const [confirmarTodas, setConfirmarTodas] = useState(false)
  const [descartandoTodas, setDescartandoTodas] = useState(false)
  async function descartarTodas() {
    setDescartandoTodas(true)
    const { lista } = paraDescartarTodas(itemsRef.current)
    for (const x of lista) {
      const it = itemsRef.current.find((i) => i.clave === x.clave)
      if (!it) continue
      await cerrarSustituidas(it)
      quitarDelBuzon(it)
      for (const indice of x.indices) {
        if (it.ruta || it.transcripcionId) {
          await descartarCaptura({ ruta: it.ruta ?? null, rutas: rutasDe(it), transcripcionId: it.transcripcionId ?? null, indice, conservarImagen: true }).catch(() => null)
        }
      }
      actualizar(it.clave, { estado: 'descartada', paso: it.paso === 'error' || it.paso === 'eligiendo' ? 'lista' : it.paso })
    }
    setDescartandoTodas(false)
    setConfirmarTodas(false)
    terminar()
  }

  async function recuperar(item: Item) {
    if (item.transcripcionId && item.indice != null) await recuperarDescartada({ transcripcionId: item.transcripcionId, indice: item.indice })
    actualizar(item.clave, { estado: 'pendiente' })
  }

  // «Son apuestas distintas»: cada captura pasa a revisarse por su lado, con lo ya leído.
  async function separar(item: Item): Promise<boolean> {
    if (!item.transcripcionId) return false
    const r = await separarUnida({ transcripcionId: item.transcripcionId }).catch(() => ({ ok: false as const }))
    if (!r.ok) return false
    const nuevos: Item[] = r.apuestas.map((p) => ({
      clave: `${item.clave}-s${p.indice}`,
      paso: 'lista',
      estado: 'pendiente',
      ruta: item.ruta,
      rutas: item.rutas,
      fotos: item.fotos,
      misma: true,
      revision: p.revision,
      transcripcionId: p.transcripcionId,
      indice: p.indice,
      total: p.total,
      posicion: p.posicion,
    }))
    if (!nuevos.length) return false
    poner(itemsRef.current.flatMap((it) => (it.clave === item.clave ? nuevos : [it])))
    window.scrollTo({ top: 0 })
    return true
  }

  // Dos capturas leídas por separado que parecen la misma apuesta: solo se unen si lo pides (es otra
  // lectura, con las mismas imágenes ya subidas).
  function unirDos(a: Item, b: Item) {
    const [x, y] = itemsRef.current.indexOf(a) < itemsRef.current.indexOf(b) ? [a, b] : [b, a]
    const [rx, ry] = [rutasDe(x), rutasDe(y)]
    const nuevo: Item = {
      clave: `${x.clave}-u`,
      paso: 'esperando',
      misma: true,
      casaId: x.casaId ?? '',
      ruta: rx[0],
      rutas: [...rx, ...ry],
      fotos: [...rx.map(() => 1), ...ry.map(() => 2)],
      sustituye: [x, y].map((i) => ({ transcripcionId: i.transcripcionId as string, indice: i.indice ?? 0 })),
    }
    poner(itemsRef.current.flatMap((it) => (it.clave === x.clave ? [nuevo] : it.clave === y.clave ? [] : [it])))
    setActual(itemsRef.current.findIndex((it) => it.clave === nuevo.clave))
    window.scrollTo({ top: 0 })
    void procesarCola()
  }

  // Pantalla de elección (captura con varias apuestas): solo las marcadas pasan a la cola.
  async function elegidas(item: Item, marcadas: number[]) {
    const opciones = item.opciones ?? []
    const noElegidas = opciones.filter((o) => !marcadas.includes(o.indice))
    // Las no elegidas cuentan como descartadas (no vuelven a "sin revisar").
    for (const o of noElegidas) {
      await descartarCaptura({ ruta: item.ruta ?? null, transcripcionId: item.transcripcionId ?? null, indice: o.indice, conservarImagen: true })
    }
    setDescartadasAlElegir((n) => n + noElegidas.length)
    const nuevos: Item[] = opciones
      .filter((o) => marcadas.includes(o.indice))
      .map((o, k) => ({
        clave: `${item.clave}-${o.indice}`,
        paso: 'lista',
        estado: 'pendiente',
        ruta: item.ruta,
        rutas: item.rutas,
        fotos: item.fotos,
        revision: o.revision,
        transcripcionId: item.transcripcionId,
        indice: o.indice,
        total: marcadas.length,
        posicion: k + 1,
        elegidas: true,
        ignoradas: k === 0 ? item.ignoradas : 0,
      }))
    poner(itemsRef.current.flatMap((it) => (it.clave === item.clave ? nuevos : [it])))
    if (nuevos.length === 0) {
      // Ninguna elegida: como si se hubiera descartado la captura entera.
      setTimeout(() => {
        const sig = siguientePendiente(itemsRef.current.map(estadoCola), Math.max(0, actual - 1))
        if (sig != null) setActual(sig)
        else if (itemsRef.current.length) setVerResumen(true)
        else terminar()
      }, 0)
    }
  }

  if (porConfirmar) {
    return (
      <ConfirmarTanda
        archivos={porConfirmar}
        recibidas={idsRecibidas != null}
        casa={idsRecibidas ? <CasaDeLaTanda casas={casas} valor={casaTanda} onCambio={setCasaTanda} /> : null}
        onSeguir={(misma) => empezar(porConfirmar, misma, idsRecibidas)}
        onCancelar={() => setPorConfirmar(null)}
      />
    )
  }

  // ---------- Pantalla de elegir capturas ----------
  if (items.length === 0) {
    return (
      <div className="space-y-4 px-4 pt-2">
        <Recibidas abrirSola={abrirSola} onAbrir={abrirDelBuzon} />
        <p className="text-sm text-muted">
          Elige hasta {MAX_LOTE} capturas de tus apuestas. La IA las lee y tú revisas cada una antes de guardarla. ¿Una apuesta muy larga? Elige
          todas sus capturas juntas (hasta {MAX_FOTOS_UNIDAS}).
        </p>
        <CasaDeLaTanda casas={casas} valor={casaTanda} onCambio={setCasaTanda} />
        <BotonArchivo etiqueta="📷  Hacer una foto" captura onElegir={elegir} principal />
        <BotonArchivo etiqueta="🖼️  Elegir de la galería" multiple onElegir={elegir} />
        <Link
          href="/apuestas/nueva?manual=1"
          className="flex h-12 items-center justify-center rounded-xl text-sm font-semibold text-brand"
        >
          Registrar a mano, sin captura
        </Link>
      </div>
    )
  }

  // ---------- Resumen al terminar la cola ----------
  if (verResumen) {
    const r = resumenCola(items.map(estadoCola))
    const descartadas = r.descartadas + descartadasAlElegir
    return (
      <div className="space-y-4 px-4 pt-2">
        <div role="status" className="space-y-1 rounded-2xl border border-border bg-surface p-5 text-center">
          <p className="text-lg font-semibold">
            Has guardado {r.guardadas} {r.guardadas === 1 ? 'apuesta' : 'apuestas'}
            {descartadas > 0 ? `, descartado ${descartadas}` : ''}
          </p>
          {r.pendientes > 0 && <p className="text-sm text-muted">Quedan {r.pendientes} sin revisar.</p>}
        </div>
        <button
          type="button"
          onClick={() => {
            setVerResumen(false)
            setActual(items.length - 1)
          }}
          className="h-12 w-full rounded-xl border border-border text-base font-semibold"
        >
          Revisar anteriores
        </button>
        <button type="button" onClick={terminar} className="h-12 w-full rounded-xl bg-brand text-base font-semibold text-brand-foreground">
          Terminar
        </button>
      </div>
    )
  }

  const item = items[actual]
  if (!item) return null
  claveActual.current = item.clave
  const estados = items.map(estadoCola)
  const variasEnCaptura = (item.total ?? 1) > 1
  const estadoActual = estadoCola(item)
  const imagenesItem = imagenesDe(item)
  // ¿Otra captura de la tanda parece de esta misma apuesta? Solo se sugiere.
  const sola = (it: Item) => it.paso === 'lista' && it.estado === 'pendiente' && !it.misma && (it.total ?? 1) === 1 && !!it.transcripcionId && !!it.ruta
  const gemela = sola(item)
    ? items.findIndex((it, i) => i !== actual && sola(it) && rutasDe(it).length + rutasDe(item).length <= MAX_IMAGENES_LECTURA && pareceLaMisma({ ...item, valores: item.revision!.valores }, { ...it, valores: it.revision!.valores }))
    : -1

  return (
    <div className="space-y-3">
      <div className="space-y-2 px-4">
        {items.length > 1 && (
          <NavegacionCola
            actual={actual}
            estados={estados}
            leidasPorAdelantado={items.filter((it, i) => i > actual && it.paso === 'lista').length}
            onIr={(i) => {
              setActual(i)
              window.scrollTo({ top: 0 })
            }}
          />
        )}
        {(() => {
          const t = paraDescartarTodas(items)
          if (t.apuestas < 2) return null
          return confirmarTodas ? (
            <div role="alertdialog" aria-label="Descartar todas" className="space-y-2 rounded-xl border border-red-500/40 bg-red-500/5 p-3 text-sm">
              <p className="font-semibold">¿Descartar las {t.apuestas} apuestas sin guardar? No se puede deshacer.</p>
              <p className="text-xs text-muted">Las que ya has guardado no se tocan.</p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => setConfirmarTodas(false)} className="h-11 rounded-xl border border-border font-semibold">
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={descartandoTodas}
                  onClick={() => void descartarTodas()}
                  className="h-11 rounded-xl bg-red-600 font-semibold text-white disabled:opacity-60"
                >
                  {descartandoTodas ? 'Descartando…' : 'Descartar todas'}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-end gap-2">
              {t.leyendo && <span className="text-xs text-muted">Espera a que terminen de leerse las capturas.</span>}
              <button
                type="button"
                disabled={t.leyendo}
                onClick={() => setConfirmarTodas(true)}
                className="h-11 rounded-xl border border-red-500/40 px-3 text-sm font-semibold text-red-700 disabled:opacity-50 dark:text-red-400"
              >
                Descartar todas ({t.apuestas})
              </button>
            </div>
          )
        })()}
        {aviso && actual === 0 && (
          <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">{aviso}</p>
        )}
        {!!item.ignoradas && item.paso === 'lista' && (
          <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
            He ignorado {item.ignoradas} {item.ignoradas === 1 ? 'apuesta cortada o sin selección' : 'apuestas cortadas o sin selección'}.
          </p>
        )}
        {variasEnCaptura && item.misma && item.paso === 'lista' && (
          <p role="status" className="rounded-xl bg-sky-500/10 px-3 py-2 text-sm text-sky-800 dark:text-sky-300">
            Capturas separadas: esta es la apuesta de la <strong>captura {item.indice}</strong>.
          </p>
        )}
        {variasEnCaptura && !item.misma && item.paso === 'lista' && (
          <p role="status" className="rounded-xl bg-sky-500/10 px-3 py-2 text-sm text-sky-800 dark:text-sky-300">
            {item.elegidas ? (
              <>
                Has elegido <strong>{item.total} apuestas</strong> de esta captura. Esta es la {item.posicion ?? 1}.ª.
              </>
            ) : (
              <>
                He encontrado <strong>{item.total} apuestas</strong> en esta captura. Esta es la {item.posicion ?? (item.indice ?? 0) + 1}.ª.
              </>
            )}
          </p>
        )}
        {gemela >= 0 && (
          <div role="status" data-gemela="" className="space-y-2 rounded-xl bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
            <p>
              Esta captura y la de la apuesta {gemela + 1} <strong>parecen de la misma apuesta</strong>. Si lo son, únelas (es otra lectura de la IA); si no, sigue
              como siempre.
            </p>
            <button type="button" onClick={() => unirDos(item, items[gemela])} className="h-11 rounded-xl border border-amber-500/50 bg-surface px-3 text-sm font-semibold text-foreground">
              Son la misma apuesta: unirlas
            </button>
          </div>
        )}
        {estadoActual === 'guardada' && (
          <p role="status" className="rounded-xl bg-green-500/10 px-3 py-2 text-sm text-green-800 dark:text-green-300">
            ✓ Ya guardada. Si la cambias, «Guardar cambios» actualiza esta misma apuesta.
          </p>
        )}
      </div>

      {item.paso === 'eligiendo' && (
        <EleccionApuestas
          key={item.clave}
          rutas={imagenesItem.rutas}
          opciones={item.opciones ?? []}
          ignoradas={item.ignoradas ?? 0}
          casas={opcionesCasas}
          onElegir={(marcadas) => void elegidas(item, marcadas)}
        />
      )}

      {estadoActual === 'descartada' && (
        <div className="space-y-3 px-4">
          {item.ruta && <VisorCaptura {...imagenesItem} />}
          <div role="status" className="rounded-2xl border border-border bg-surface p-4 text-sm">
            Esta apuesta está <strong>descartada</strong>. Puedes recuperarla para revisarla y guardarla.
          </div>
          <button type="button" onClick={() => void recuperar(item)} className="h-12 w-full rounded-xl bg-brand text-base font-semibold text-brand-foreground">
            Recuperar esta apuesta
          </button>
        </div>
      )}

      {(item.paso === 'lista' || item.paso === 'manual') && estadoActual !== 'descartada' && (
        <FormularioApuesta
          key={`${item.clave}-${item.apuestaId ?? 'nueva'}`}
          // Al volver a una apuesta de la cola se recupera lo editado aunque no se guardara.
          inicial={item.guardado ?? item.borrador ?? item.revision?.valores ?? valoresVacios()}
          dudosos={item.guardado ? undefined : (item.marcas?.dudosos ?? item.revision?.dudosos)}
          casaDetectada={item.guardado ? null : item.revision?.casaDetectada}
          origenCasa={item.guardado ? undefined : item.revision?.casaIndicada ? 'tuya' : 'ia'}
          avisoCasa={item.guardado ? null : item.revision?.avisoCasa}
          casas={opcionesCasas}
          estrategias={opcionesEstrategias}
          catalogo={catalogo}
          onCatalogoCambiado={setCatalogo}
          imagen={item.ruta}
          imagenes={imagenesItem.rutas}
          fotos={imagenesItem.fotos}
          rutas={item.rutas}
          union={item.guardado ? undefined : (item.marcas?.union ?? item.revision?.union)}
          indicadas={item.guardado ? null : item.revision?.indicadas}
          sobran={item.guardado ? undefined : item.revision?.sobran}
          onSeparar={item.revision?.union && item.indice === 0 && item.revision.union.fotos > 1 ? () => separar(item) : undefined}
          onCambioUnion={alCambiarUnion}
          transcripcionId={item.transcripcionId}
          indice={item.indice}
          apuestaId={item.apuestaId ?? null}
          conservarImagen={items.length > 1 || descartadasAlElegir > 0}
          textoGuardar={
            item.apuestaId ? 'Guardar cambios' : siguientePendiente(estados, actual, { soloDespues: true }) != null ? 'Guardar y seguir' : 'Guardar'
          }
          onGuardada={(id, valores) => {
            void cerrarSustituidas(item)
            quitarDelBuzon(item)
            actualizar(item.clave, { estado: 'guardada', apuestaId: id, guardado: valores, paso: 'lista' })
            avanzar()
          }}
          onDescartar={() => descartar(item)}
          conocidosTanda={conocidosTanda}
          onCambioValores={alCambiarValores}
          onOpcionCreada={(tipo, o) => {
            // Lo creado en esta captura sirve también para las siguientes.
            const anadir = (l: Opcion[]) => (l.some((x) => x.id === o.id) ? l : [...l, o])
            if (tipo === 'casa') setOpcionesCasas(anadir)
            else setOpcionesEstrategias(anadir)
          }}
          extra={
            item.apuestaId ? undefined : (
              <button
                type="button"
                onClick={() => descartar(item)}
                className="h-11 w-full rounded-xl text-sm font-medium text-muted"
              >
                {variasEnCaptura || item.misma ? 'Descartar esta apuesta' : 'Descartar esta captura'}
              </button>
            )
          }
        />
      )}

      {TEXTO_PASO[item.paso] && (
        <div className="mx-4 flex flex-col items-center gap-3 rounded-2xl border border-border bg-surface p-8 text-center" aria-live="polite">
          <span className="size-8 animate-spin rounded-full border-4 border-brand/30 border-t-brand" aria-hidden="true" />
          {item.paso === 'leyendo' && (item.intento ?? 1) > 1 ? (
            <>
              <p className="font-medium">
                Reintentando… ({item.intento} de {MAX_INTENTOS})
              </p>
              {item.motivoReintento && <p className="text-sm text-muted">{item.motivoReintento}</p>}
            </>
          ) : (
            <>
              <p className="font-medium">{item.misma && item.paso === 'leyendo' ? 'La IA está leyendo las capturas…' : TEXTO_PASO[item.paso]}</p>
              {item.progreso && <p className="text-sm text-muted">{item.progreso}</p>}
              {item.paso === 'leyendo' && (
                <p className="text-sm text-muted">
                  {(item.rutas?.length ?? 1) > 1 ? 'Una apuesta larga puede tardar de 20 segundos a 2 minutos.' : 'Suele tardar entre 5 y 20 segundos.'}
                </p>
              )}
            </>
          )}
        </div>
      )}

      {item.paso === 'error' && (
        <div className="space-y-3 px-4">
          {item.ruta && <VisorCaptura {...imagenesItem} />}
          <div role="alert" className="rounded-2xl border border-red-500/40 bg-red-500/5 p-4 text-sm">
            {item.temporal && <p className="font-semibold">Pendiente de reintentar</p>}
            <p>{item.error}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              actualizar(item.clave, { paso: 'esperando' })
              void procesarCola()
            }}
            className="h-12 w-full rounded-xl bg-brand text-base font-semibold text-brand-foreground"
          >
            Reintentar
          </button>
          {item.ruta && (
            <button
              type="button"
              onClick={() => actualizar(item.clave, { paso: 'manual' })}
              className="h-12 w-full rounded-xl border border-border text-base font-semibold"
            >
              Rellenar a mano
            </button>
          )}
          <button type="button" onClick={() => descartar(item)} className="h-11 w-full rounded-xl text-sm font-medium text-muted">
            Descartar esta captura
          </button>
        </div>
      )}
    </div>
  )
}

// Ya leída (o descartada, o guardada a mano): fuera del buzón. Si falla, caduca sola a las 24 h.
function quitarDelBuzon(it: Item) {
  if (it.recibidas?.length) void borrarRecibidas(it.recibidas)
}

// Dos lecturas unidas en una: las sueltas se dan por descartadas (repetirlo no cambia nada), también si
// la conjunta falla y se descarta o se rellena a mano. Así no vuelven a «sin revisar».
async function cerrarSustituidas(it: Item) {
  for (const s of it.sustituye ?? []) {
    await descartarCaptura({ transcripcionId: s.transcripcionId, indice: s.indice, conservarImagen: true }).catch(() => null)
  }
}
// Todas las imágenes de una captura de la cola (la primera es la principal).
function rutasDe(it: Item): string[] {
  if (it.rutas?.length) return it.rutas
  if (it.ruta) return [it.ruta]
  return (it.subidas ?? []).map((s) => s.ruta)
}
// Las que se enseñan: en una apuesta separada, solo las de su captura.
function imagenesDe(it: Item): { rutas: string[]; fotos?: number[] } {
  const rutas = rutasDe(it)
  if (!it.misma || !it.indice || !it.fotos) return { rutas, fotos: it.fotos }
  return { rutas: rutas.filter((_, i) => it.fotos![i] === it.indice) }
}

// Dos o más capturas elegidas: ¿cada una es una apuesta (como siempre) o son trozos de la misma?
// Con las recibidas del iPhone se elige aquí también la casa, y pasa por aquí aunque sea solo una.
function ConfirmarTanda({
  archivos,
  recibidas,
  casa,
  onSeguir,
  onCancelar,
}: {
  archivos: File[]
  recibidas: boolean
  casa: ReactNode
  onSeguir: (misma: boolean) => void
  onCancelar: () => void
}) {
  const [misma, setMisma] = useState(false)
  const [fotos, setFotos] = useState<string[]>([])
  useEffect(() => {
    const urls = archivos.map((a) => URL.createObjectURL(a))
    // eslint-disable-next-line react-hooks/set-state-in-effect -- las direcciones temporales solo existen en el navegador
    setFotos(urls)
    return () => urls.forEach((u) => URL.revokeObjectURL(u))
  }, [archivos])
  const maximo = misma ? MAX_FOTOS_UNIDAS : MAX_LOTE
  const n = Math.min(archivos.length, maximo)
  return (
    <div className="space-y-4 px-4 pt-2">
      <p className="text-base font-semibold">
        {recibidas ? 'Has recibido' : 'Has elegido'} {archivos.length} {archivos.length === 1 ? 'captura' : 'capturas'}
      </p>
      <ol className="flex gap-2 overflow-x-auto pb-1" aria-label="Capturas elegidas">
        {fotos.map((u, i) => (
          <li key={u} className={`relative shrink-0 ${i >= maximo ? 'opacity-30' : ''}`}>
            {/* eslint-disable-next-line @next/next/no-img-element -- vista previa local */}
            <img src={u} alt={`Captura ${i + 1}`} className="h-40 w-24 rounded-xl border border-border bg-surface object-cover object-top" />
            <span className="absolute left-1 top-1 rounded-full bg-black/70 px-2 py-0.5 text-xs font-semibold text-white">{i + 1}</span>
          </li>
        ))}
      </ol>
      {casa}
      {archivos.length > 1 && (
      <label className={`flex min-h-14 cursor-pointer items-start gap-3 rounded-2xl border p-4 ${misma ? 'border-brand bg-brand/5' : 'border-border bg-surface'}`}>
        <input type="checkbox" checked={misma} onChange={(e) => setMisma(e.target.checked)} className="mt-0.5 size-6 shrink-0 accent-[var(--brand)]" />
        <span className="min-w-0">
          <span className="block font-semibold">Son la misma apuesta</span>
          <span className="block text-sm text-muted">
            Márcalo si son trozos de una apuesta larga. Se leen juntas (hasta {MAX_FOTOS_UNIDAS}) y sale una sola apuesta, sin selecciones repetidas.
          </span>
        </span>
      </label>
      )}
      {archivos.length > maximo && (
        <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
          Se leerán las {maximo} primeras.{!misma && ' Las demás, en otra tanda.'}
        </p>
      )}
      <button type="button" onClick={() => onSeguir(misma)} className="h-14 w-full rounded-2xl bg-brand text-base font-semibold text-brand-foreground">
        {misma ? `Leer las ${n} como una apuesta` : n === 1 ? 'Leer la captura' : `Leer ${n} capturas`}
      </button>
      <button type="button" onClick={onCancelar} className="h-11 w-full rounded-xl text-sm font-medium text-muted">
        {recibidas ? 'Ahora no' : 'Elegir otras'}
      </button>
    </div>
  )
}

// Cabecera de la cola: posición, estado de cada apuesta y Anterior / Siguiente.
const ESTILO_ESTADO: Record<EstadoItemCola, { texto: string; clase: string }> = {
  pendiente: { texto: 'pendiente', clase: 'border-border bg-surface text-muted' },
  guardada: { texto: 'guardada', clase: 'border-green-600 bg-green-600 text-white' },
  descartada: { texto: 'descartada', clase: 'border-border bg-zinc-500/30 text-muted line-through' },
  leyendo: { texto: 'leyendo', clase: 'border-dashed border-brand/50 text-brand' },
  error: { texto: 'pendiente de reintentar', clase: 'border-red-500 text-red-600 dark:text-red-400' },
  eligiendo: { texto: 'elegir apuestas', clase: 'border-sky-500 text-sky-700 dark:text-sky-300' },
}

function NavegacionCola({
  actual,
  estados,
  leidasPorAdelantado,
  onIr,
}: {
  actual: number
  estados: EstadoItemCola[]
  leidasPorAdelantado: number
  onIr: (i: number) => void
}) {
  return (
    <nav aria-label="Cola de revisión" className="space-y-2">
      <div className="flex items-center justify-between text-sm">
        <span className="font-semibold">
          Apuesta {actual + 1} de {estados.length}
          <span className="sr-only"> ({ESTILO_ESTADO[estados[actual]].texto})</span>
        </span>
        {leidasPorAdelantado > 0 && <span className="text-muted">Leídas por adelantado: {leidasPorAdelantado}</span>}
      </div>
      <ol className="flex flex-wrap gap-1" aria-label="Estado de cada apuesta">
        {estados.map((e, i) => (
          <li
            key={i}
            title={`${i + 1}: ${ESTILO_ESTADO[e].texto}`}
            aria-label={`Apuesta ${i + 1}: ${ESTILO_ESTADO[e].texto}`}
            aria-current={i === actual ? 'step' : undefined}
            className={`flex h-7 min-w-7 items-center justify-center rounded-full border px-1.5 text-xs font-semibold ${ESTILO_ESTADO[e].clase} ${
              i === actual ? 'ring-2 ring-brand ring-offset-1 ring-offset-background' : ''
            }`}
          >
            {e === 'guardada' ? '✓' : i + 1}
          </li>
        ))}
      </ol>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={actual === 0}
          onClick={() => onIr(actual - 1)}
          className="h-11 rounded-xl border border-border text-sm font-semibold disabled:opacity-40"
        >
          ‹ Anterior
        </button>
        <button
          type="button"
          disabled={actual >= estados.length - 1}
          onClick={() => onIr(actual + 1)}
          className="h-11 rounded-xl border border-border text-sm font-semibold disabled:opacity-40"
        >
          Siguiente ›
        </button>
      </div>
    </nav>
  )
}

function BotonArchivo({
  etiqueta,
  onElegir,
  multiple,
  captura,
  principal,
}: {
  etiqueta: string
  onElegir: (f: FileList | null) => void
  multiple?: boolean
  captura?: boolean
  principal?: boolean
}) {
  return (
    <label
      className={`flex h-14 w-full cursor-pointer items-center justify-center rounded-xl text-base font-semibold ${
        principal ? 'bg-brand text-brand-foreground' : 'border border-border bg-surface'
      }`}
    >
      {etiqueta}
      <input
        type="file"
        accept="image/*,.heic,.heif"
        multiple={multiple}
        capture={captura ? 'environment' : undefined}
        className="sr-only"
        onChange={(e) => {
          onElegir(e.target.files)
          e.target.value = ''
        }}
      />
    </label>
  )
}

// "Casa de esta tanda": un desplegable grande, arriba, antes de elegir las capturas. La casa
// elegida se pasa a la IA y se pone en cada apuesta (editable); "Que la detecte la IA" = como antes.
function CasaDeLaTanda({ casas, valor, onCambio }: { casas: Opcion[]; valor: string; onCambio: (v: string) => void }) {
  const opciones = opcionesCasaTanda(casas)
  return (
    <label className="block space-y-1 rounded-2xl border border-border bg-surface p-3">
      <span className="block text-sm font-semibold">Casa de esta tanda</span>
      <select
        value={valor}
        onChange={(e) => onCambio(e.target.value)}
        className="h-12 w-full min-w-0 rounded-xl border border-border bg-background px-3 text-base"
      >
        {opciones.map((c) => (
          <option key={c.id} value={c.id}>
            {c.nombre}
          </option>
        ))}
        <option value={CASA_IA}>{TEXTO_CASA_IA}</option>
      </select>
      <span className="block text-xs text-muted">
        Se pone en todas las apuestas de la tanda (puedes cambiarla en cada una). Si la captura parece de otra casa, te avisa.
      </span>
    </label>
  )
}
