// "Son la misma apuesta": une lo leído en VARIAS capturas de UNA apuesta larga. La IA solo dice qué
// ve en cada imagen; TODO lo que se decide al unir está aquí, en funciones puras y probadas
// (tests/unir-capturas.test.ts):
//  · una selección que sale en dos capturas se guarda una vez: solo si coinciden evento, mercado y
//    pronóstico (sin mayúsculas, tildes ni espacios). Dos selecciones de la MISMA imagen nunca se unen;
//  · si se parecen pero no coinciden del todo, se conservan las dos, marcadas;
//  · si un dato de la apuesta no coincide entre capturas, NO se elige: sale con todos sus valores
//    para que decida el usuario (el campo queda vacío hasta entonces);
//  · si parecen apuestas distintas, se avisa (y se pueden separar sin volver a pagar la lectura).

import { z } from 'zod'
import { normalizar, type Catalogo } from './catalogo.ts'
import { clavePartido } from './catalogo-gestion.ts'
import type { CasaIndicada } from './casa-tanda.ts'
import { cuotaADecimal, cuotaATexto } from './cuotas.ts'
import { centimosATexto, eurosACentimos } from './dinero.ts'
import { MOTIVOS_DUDA, NOMBRE_ESTADO, NOMBRE_TIPO_LARGO, type EstadoApuesta, type MotivoRevision, type TipoApuesta } from './estados.ts'
import { resolverFechaEvento, resolverHechaEl } from './fecha-evento.ts'
import { formatoEvento } from './fechas.ts'
import { MAX_SELECCIONES } from './formulario.ts'
import {
  apuestaARevision,
  esApuestaValida,
  esquemaApuestaIA,
  esquemaSeleccionIA,
  type ApuestaIA,
  type Conflicto,
  type InfoUnion,
  type Revision,
} from './propuesta.ts'

export const MAX_FOTOS_UNIDAS = 8 // capturas de una misma apuesta en una sola lectura
export const MAX_IMAGENES_LECTURA = 24 // contando los trozos de las capturas muy altas

// ---------- lo que devuelve la IA: una entrada por IMAGEN ----------

export const esquemaSeleccionParte = esquemaSeleccionIA.extend({
  cortada: z.boolean().describe('true si el borde de la imagen corta esta selección y no se lee entera'),
})
export const esquemaParteIA = esquemaApuestaIA.omit({ incompleta: true, selecciones: true }).extend({
  imagen: z.number().int().describe('Número de la imagen (1, 2, 3…) a la que corresponde esta entrada'),
  partido: z
    .string()
    .nullable()
    .describe('Apuesta de UN solo partido: su nombre ("Equipo A - Equipo B") si está escrito en CUALQUIER parte de esta imagen (arriba, debajo de las selecciones, en el pie o junto al marcador); null si no está o si hay varios partidos'),
  selecciones: z.array(esquemaSeleccionParte).describe('Las selecciones que se ven en ESTA imagen, de arriba abajo'),
})
export const esquemaPartesIA = z.object({
  hay_apuestas: z.boolean().describe('false si ninguna imagen contiene un resguardo de apuesta deportiva'),
  motivo: z.string().nullable().describe('Si no hay apuestas, explica brevemente por qué (en español)'),
  imagenes: z.array(esquemaParteIA).describe('Una entrada por imagen, con SOLO lo que se ve en ella'),
})
export type PartesIA = z.infer<typeof esquemaPartesIA>

type SeleccionParte = z.infer<typeof esquemaSeleccionParte>
// `foto` = captura del usuario (varios trozos de una captura alta son la misma foto).
export const esquemaParte = esquemaParteIA.extend({
  foto: z.number().int().min(1),
  partido: z.string().nullable().default(null), // las lecturas guardadas antes de la v10 no lo traen
})
export type Parte = z.infer<typeof esquemaParte>

// Empareja cada entrada de la IA con su foto. fotos[i] = foto de la imagen i+1.
export function partesConFoto(p: PartesIA, fotos: number[]): Parte[] {
  return p.imagenes
    .filter((x) => fotos[x.imagen - 1] !== undefined)
    .sort((a, b) => a.imagen - b.imagen)
    .map((x) => ({ ...x, foto: fotos[x.imagen - 1] }))
}

// ---------- comparar selecciones ----------

const txt = (t: string | null | undefined) => normalizar(t).replace(/(\d),(\d)/g, '$1.$2').replace(/\s+/g, ' ').trim()
const palabras = (t: string) => t.split(/[^a-z0-9.+-]+/).filter((x) => /[a-z0-9]/.test(x))
const numeros = (t: string) => (t.match(/\d+(?:\.\d+)?/g) ?? []).sort().join('|')

// Se parecen: todas las palabras de uno están en el otro y los números son los mismos.
function parecido(a: string, b: string): boolean {
  if (!a || !b || numeros(a) !== numeros(b)) return false
  const [x, y] = [palabras(a), palabras(b)]
  if (!x.length || !y.length) return false
  const [corto, largo] = x.length <= y.length ? [x, y] : [y, x]
  return corto.every((p) => largo.includes(p))
}

type Claves = { evento: string; mercado: string; pronostico: string }
const claves = (s: SeleccionParte): Claves => ({ evento: clavePartido(s.evento), mercado: txt(s.mercado), pronostico: txt(s.pronostico) })
const CAMPOS_CLAVE = ['evento', 'mercado', 'pronostico'] as const

const iguales = (a: Claves, b: Claves) => !!a.pronostico && CAMPOS_CLAVE.every((c) => a[c] === b[c])

// Una de las dos está cortada: lo que se lee de las tres cosas encaja (dos iguales y la otra vacía o a medias).
function encajaCortada(a: Claves, b: Claves): boolean {
  let igual = 0
  for (const c of CAMPOS_CLAVE) {
    if (a[c] && a[c] === b[c]) igual++
    else if (a[c] && b[c] && !a[c].startsWith(b[c]) && !b[c].startsWith(a[c])) return false
  }
  return igual >= 2
}

// ¿Podría ser la misma, sin estar seguros? Dos de las tres cosas iguales y la tercera parecida o sin leer.
function dudosa(a: Claves, b: Claves): boolean {
  const distintas = CAMPOS_CLAVE.filter((c) => a[c] !== b[c])
  if (distintas.length !== 1) return false
  const c = distintas[0]
  return !a[c] || !b[c] || parecido(a[c], b[c])
}

// La selección que corta el borde de una imagen suele salir entera en otra. Se reconoce por el SITIO:
// si su vecina también está en la otra imagen, es la que va justo antes (o después) de ella. Así se
// reconoce aunque solo se lea el mercado, o solo el nombre del sustituto. Devuelve las que sobran.
function cortadasQueYaEstan(partes: Parte[]): Set<SeleccionParte> {
  const sobran = new Set<SeleccionParte>()
  partes.forEach((p) => {
    p.selecciones.forEach((x, i) => {
      if (!x.cortada) return
      // Cortada por arriba: la vecina es la siguiente. Por abajo: la anterior.
      const lados = [...(i === 0 ? [1] : []), ...(i === p.selecciones.length - 1 ? [-1] : [])]
      const esta = lados.some((d) => {
        const vecina = p.selecciones[i + d]
        if (!vecina || vecina.cortada) return false
        return partes.some((q) => {
          if (q === p) return false
          const j = q.selecciones.findIndex((s) => iguales(claves(s), claves(vecina)))
          const entera = j < 0 ? undefined : q.selecciones[j - d]
          return !!entera && !entera.cortada && esTrozoDe(x, entera)
        })
      })
      if (esta) sobran.add(x)
    })
  })
  return sobran
}

// Nada de lo que se lee en la cortada contradice a la entera.
function esTrozoDe(x: SeleccionParte, entera: SeleccionParte): boolean {
  const [a, b] = [claves(x), claves(entera)]
  if (!b.pronostico || (a.evento && b.evento && a.evento !== b.evento)) return false
  if (a.mercado && b.mercado && !b.mercado.includes(a.mercado) && !a.mercado.includes(b.mercado)) return false
  if (x.estado && entera.estado && x.estado !== entera.estado) return false
  if (b.pronostico.startsWith(a.pronostico)) return true // también si no se lee nada
  // "Vinicius - 2+ remates" es "Arda Guler - 2+ remates" con Vinicius de sustituto.
  const deEntera = [...palabras(b.pronostico), ...palabras(txt(entera.sustituto))]
  return palabras(a.pronostico).every((t) => deEntera.includes(t))
}

// ---------- unir ----------

type Aparicion = { imagen: number; foto: number; sel: SeleccionParte; marcas: Record<string, MotivoRevision> }
type Unida = { apariciones: Aparicion[]; claves: Claves; cortada: boolean }

const CAMPOS_SEL = ['evento', 'liga', 'deporte', 'mercado', 'pronostico', 'cuota', 'estado', 'evento_fecha_texto', 'sustituto'] as const

function marcasDe(p: Parte): { apuesta: Record<string, MotivoRevision>; sel: Record<string, MotivoRevision>[] } {
  const apuesta: Record<string, MotivoRevision> = {}
  const sel: Record<string, MotivoRevision>[] = p.selecciones.map(() => ({}))
  for (const d of p.dudosos ?? []) {
    const c = d.campo.trim().replace(/\[(\d+)\]/g, '.$1').replace(/^casa_id$/, 'casa')
    const m = /^selecciones\.(\d+)\.(\w+)$/.exec(c)
    if (!m) apuesta[c] = d.motivo
    else if (sel[Number(m[1])]) sel[Number(m[1])][m[2] === 'evento_fecha' || m[2] === 'evento_hora' ? 'evento_fecha_texto' : m[2]] = d.motivo
  }
  return { apuesta, sel }
}

export type ResultadoUnion = { apuesta: ApuestaIA; info: InfoUnion; marcas: Record<string, MotivoRevision> }

export function unirPartes(entrada: Parte[], referencia: Date = new Date()): ResultadoUnion {
  const fotos = [...new Set(entrada.map((p) => p.foto))].sort((a, b) => a - b)
  const partes = rellenarEvento(entrada)
  const marcas = partes.map(marcasDe)
  const sobran = cortadasQueYaEstan(partes)

  // 1. Selecciones, en tres pasadas por imagen: idénticas, cortadas que encajan y dudosas.
  const lista: Unida[] = []
  const dudas: [Unida, Unida][] = []
  partes.forEach((p, ip) => {
    const nuevas = p.selecciones
      .map((sel, i) => ({ sel, c: claves(sel), marcas: marcas[ip].sel[i], lista: null as Unida | null }))
      .filter((x) => !sobran.has(x.sel) && (x.c.evento || x.c.mercado || x.c.pronostico))
    // Nunca se une con algo que ya salió en ESTA imagen (son selecciones distintas de verdad).
    const libre = (u: Unida) => !u.apariciones.some((a) => a.imagen === p.imagen)
    const unir = (u: Unida, x: (typeof nuevas)[number]) => {
      u.apariciones.push({ imagen: p.imagen, foto: p.foto, sel: x.sel, marcas: x.marcas })
      if (u.cortada && !x.sel.cortada) u.claves = x.c
      u.cortada = u.cortada && x.sel.cortada
      x.lista = u
    }
    for (const x of nuevas) {
      const u = lista.find((y) => libre(y) && iguales(y.claves, x.c))
      if (u) unir(u, x)
    }
    for (const x of nuevas) {
      if (x.lista) continue
      const candidatas = lista.filter((y) => libre(y) && (y.cortada || x.sel.cortada) && encajaCortada(y.claves, x.c))
      if (candidatas.length === 1) unir(candidatas[0], x)
    }
    for (const x of nuevas) {
      if (x.lista) continue
      // Solo asoma la cabecera del partido, y ese partido ya sale en otra imagen: no es una selección.
      if (x.sel.cortada && !x.c.pronostico && !x.c.mercado && partes.some((q) => q !== p && q.selecciones.some((s) => clavePartido(s.evento) === x.c.evento && txt(s.pronostico)))) continue
      const u: Unida = { apariciones: [{ imagen: p.imagen, foto: p.foto, sel: x.sel, marcas: x.marcas }], claves: x.c, cortada: x.sel.cortada }
      const parecida = lista.find((y) => libre(y) && (dudosa(y.claves, x.c) || ((y.cortada || x.sel.cortada) && encajaCortada(y.claves, x.c))))
      if (parecida) dudas.push([parecida, u])
      lista.push(u)
      x.lista = u
    }
  })

  const conflictos: Conflicto[] = []
  const marcasFinales: Record<string, MotivoRevision> = {}

  const selecciones = lista.map((u, i) => {
    const out = {} as Record<(typeof CAMPOS_SEL)[number], string | null>
    for (const c of CAMPOS_SEL) {
      const campo = `selecciones.${i}.${c === 'evento_fecha_texto' ? 'evento_fecha' : c}`
      const con = u.apariciones.filter((a) => (a.sel[c] ?? '').toString().trim())
      // Entre varias lecturas, primero la de una selección entera y sin marca de duda.
      const mejor = [...con].sort((a, b) => Number(a.sel.cortada) - Number(b.sel.cortada) || Number(!!a.marcas[c]) - Number(!!b.marcas[c]))[0]
      out[c] = mejor ? String(mejor.sel[c]) : null
      const marca = mejor ? mejor.marcas[c] : u.apariciones[0].marcas[c]
      if (marca) marcasFinales[campo] = marca
      if (con.length < 2) continue
      const seguras = con.filter((a) => a.marcas[c] !== 'deducido' && !a.sel.cortada)
      if (c === 'cuota') {
        const op = opciones(seguras, (a) => cuotaATexto(cuotaADecimal(a.sel.cuota)), (v) => v)
        if (op.length > 1) {
          conflictos.push({ campo, opciones: op })
          out.cuota = null
        }
      } else if (c === 'estado') {
        const op = opciones(seguras, (a) => a.sel.estado ?? '', (v) => NOMBRE_ESTADO[v as EstadoApuesta] ?? v)
        if (op.length > 1) {
          conflictos.push({ campo, opciones: op })
          out.estado = null
        }
      } else if (c === 'evento_fecha_texto') {
        const dias = new Set(seguras.map((a) => {
          const f = resolverFechaEvento(a.sel.evento_fecha_texto, referencia)
          return f.dia ? `${f.dia} ${f.hora ?? ''}`.trim() : ''
        }).filter(Boolean))
        // "8 nov" y "8 nov 21:00" son compatibles; dos días u horas distintos, no: a revisar.
        if ([...dias].some((d) => [...dias].some((e) => !d.startsWith(e) && !e.startsWith(d)))) marcasFinales[campo] = 'no_coincide'
      }
    }
    if (u.cortada) marcasFinales[`selecciones.${i}.pronostico`] = 'cortada'
    return out
  })
  const pares = dudas.map(([a, b]) => [lista.indexOf(a), lista.indexOf(b)] as [number, number])
  for (const [a, b] of pares) for (const i of [a, b]) marcasFinales[`selecciones.${i}.pronostico`] ??= 'posible_repetida'

  // 2. Datos de la apuesta: iguales → uno; distintos → a elegir (queda vacío).
  const conDato = <T>(f: (p: Parte) => T | null | undefined, campo: string) =>
    partes.map((p, i) => ({ foto: p.foto, valor: f(p), marca: marcas[i].apuesta[campo] })).filter((x) => x.valor != null && x.valor !== '') as { foto: number; valor: T; marca?: MotivoRevision }[]
  function dato<T>(campoIA: string, campo: string, f: (p: Parte) => T | null | undefined, clave: (v: T) => string, texto: (v: string) => string): T | null {
    const todos = conDato(f, campoIA)
    // Un valor que la IA solo ha deducido no compite con uno que se lee.
    const leidos = todos.filter((x) => x.marca !== 'deducido')
    const usar = leidos.length ? leidos : todos
    const op = opciones(usar, (x) => clave(x.valor), texto)
    if (op.length > 1) {
      conflictos.push({ campo, opciones: op })
      return null
    }
    const mejor = usar.find((x) => !x.marca) ?? usar[0]
    if (mejor?.marca) marcasFinales[campoIA] = mejor.marca
    return mejor ? mejor.valor : null
  }
  const euros = (v: number) => centimosATexto(eurosACentimos(v))
  const conEuro = (v: string) => `${v} €`

  // En «casa», el usuario puede tener la suya elegida: aquí solo cuentan las que se ven.
  const casa = dato('casa', 'casa_id', (p) => p.casa, (v) => normalizar(v), (v) => partes.find((p) => normalizar(p.casa) === v)?.casa?.trim() ?? v)
  if (casa === null) for (const c of conflictos) if (c.campo === 'casa_id') for (const o of c.opciones) o.valor = o.texto

  const nEventos = new Set(lista.map((u) => u.claves.evento).filter(Boolean)).size
  let tipo = dato('tipo', 'tipo', (p) => (p.tipo === 'simple' && lista.length > 1 ? null : p.tipo), (v) => v, (v) => NOMBRE_TIPO_LARGO[v as TipoApuesta])
  // Varios partidos no pueden ser «mismo partido» (ese tipo copia el partido a todas las selecciones).
  if (nEventos > 1 && tipo === 'mismo_partido') tipo = null
  if (tipo === null) {
    tipo = lista.length <= 1 ? 'simple' : nEventos === 1 && lista.every((_, i) => !selecciones[i].cuota) ? 'mismo_partido' : 'combinada'
    marcasFinales.tipo = 'deducido'
  }

  const importe = dato('importe', 'importe', (p) => p.importe, euros, conEuro)
  const cuota_total = dato('cuota_total', 'cuota_total', (p) => p.cuota_total, (v) => cuotaATexto(cuotaADecimal(v)) || v, (v) => v)
  const ganancia_potencial = dato('ganancia_potencial', 'ganancia_potencial', (p) => p.ganancia_potencial, euros, conEuro)
  const estado = dato('estado', 'estado', (p) => p.estado, (v) => v, (v) => NOMBRE_ESTADO[v as EstadoApuesta])
  let importe_cobrado: number | null = conDato((p) => p.importe_cobrado, 'importe_cobrado')[0]?.valor ?? null
  if (new Set(conDato((p) => p.importe_cobrado, 'importe_cobrado').map((x) => euros(x.valor))).size > 1) {
    // Lo cobrado no es un campo del formulario: queda sin dato y el resultado, a revisar.
    importe_cobrado = null
    marcasFinales.importe_cobrado = 'no_coincide'
  }

  // Fecha en que se hizo: el mismo día con y sin hora es compatible (vale la que lleva la hora).
  const hechas = conDato((p) => p.fecha, 'fecha').map((x) => {
    const h = resolverHechaEl(x.valor, referencia)
    return { ...x, clave: h.hechaEl || h.dia || '' }
  }).filter((x) => x.clave)
  const completas = hechas.filter((x) => !hechas.some((y) => y.clave.length > x.clave.length && y.clave.startsWith(x.clave)))
  const opFecha = opciones(completas, (x) => x.clave, (v) => formatoEvento(v.slice(0, 10), v.slice(11) || null))
  let fecha: string | null = completas[0]?.valor ?? conDato((p) => p.fecha, 'fecha')[0]?.valor ?? null
  if (opFecha.length > 1) {
    conflictos.push({ campo: 'hecha_el', opciones: opFecha })
    fecha = null
  } else if (completas[0]?.marca) marcasFinales.fecha = completas[0].marca

  // Promoción: el primer valor leído; si otra captura dice otra cosa, a revisar (en ámbar).
  const promo = <K extends 'promo_tipo' | 'promo_cuota_original' | 'promo_aumento' | 'promo_credito'>(campo: K): Parte[K] => {
    const v = conDato((p) => p[campo], campo)
    if (new Set(v.map((x) => String(x.valor))).size > 1) marcasFinales[campo] = 'no_coincide'
    else if (v[0]?.marca) marcasFinales[campo] = v[0].marca
    return (v[0]?.valor ?? null) as Parte[K]
  }

  for (const c of conflictos) marcasFinales[c.campo] = 'no_coincide'

  // 3. ¿Son de verdad la misma apuesta?
  const deFoto = (f: number) => lista.filter((u) => u.apariciones.some((a) => a.foto === f))
  const vacias = fotos.filter((f) => !partes.some((p) => p.foto === f && p.selecciones.length > 0) && !partes.some((p) => p.foto === f && (p.importe != null || p.cuota_total)))
  const conSelecciones = fotos.filter((f) => deFoto(f).length > 0)
  const sinComun = conSelecciones.length > 1 ? conSelecciones.filter((f) => deFoto(f).every((u) => u.apariciones.every((a) => a.foto === f))) : []
  const indicadas = conDato((p) => p.n_selecciones_indicadas, '').map((x) => x.valor).filter((n) => Number.isInteger(n) && n > 0)
  const recuentosDistintos = new Set(indicadas).size > 1
  const chocan = conflictos.filter((c) => ['importe', 'cuota_total', 'ganancia_potencial', 'casa_id', 'tipo', 'hecha_el'].includes(c.campo)).length + (recuentosDistintos ? 1 : 0)
  const distintas = chocan >= 2 || (chocan === 1 && sinComun.length > 0)

  const apuesta: ApuestaIA = {
    casa,
    // El aviso «La captura parece de otra casa» solo si alguna captura lo dice y no hay dos casas.
    casa_distinta: casa !== null && partes.some((p) => p.casa_distinta && p.casa),
    tipo,
    fecha,
    importe,
    cuota_total,
    ganancia_potencial,
    estado,
    importe_cobrado,
    promo_tipo: promo('promo_tipo'),
    promo_cuota_original: promo('promo_cuota_original'),
    promo_aumento: promo('promo_aumento'),
    promo_credito: promo('promo_credito'),
    selecciones: selecciones as ApuestaIA['selecciones'],
    // Estas dos las mira apuestaARevision ("Hecha el" y el aviso de otra casa).
    dudosos: (['fecha', 'casa'] as const).flatMap((campo) => {
      const motivo = MOTIVOS_DUDA.find((m) => m === marcasFinales[campo])
      return motivo ? [{ campo, motivo }] : []
    }),
    n_selecciones_indicadas: indicadas.length ? Math.max(...indicadas) : 0,
    incompleta: false,
  }
  const info: InfoUnion = {
    fotos: fotos.length,
    repetidas: lista.filter((u) => new Set(u.apariciones.map((a) => a.foto)).size > 1).length,
    // Lo que no cabe en el formulario tampoco se puede elegir.
    // Primero los de la apuesta, después los de cada selección.
    conflictos: conflictos
      .filter((c) => indiceDe(c.campo) < MAX_SELECCIONES)
      .sort((a, b) => Number(a.campo.startsWith('selecciones.')) - Number(b.campo.startsWith('selecciones.'))),
    dudas: pares.filter(([a, b]) => a < MAX_SELECCIONES && b < MAX_SELECCIONES),
    distintas,
    sinComun,
    vacias,
  }
  return { apuesta, info, marcas: marcasFinales }
}

const indiceDe = (campo: string) => Number(/^selecciones\.(\d+)\./.exec(campo)?.[1] ?? 0)

// Valores distintos de un dato, en orden de aparición y con las capturas en las que sale cada uno.
function opciones<T extends { foto: number }>(lista: T[], clave: (x: T) => string, texto: (v: string) => string) {
  const m = new Map<string, number[]>()
  for (const x of lista) {
    const k = clave(x)
    if (!k) continue
    const f = m.get(k) ?? []
    if (!f.includes(x.foto)) f.push(x.foto)
    m.set(k, f)
  }
  return [...m].map(([valor, fotos]) => ({ valor, texto: texto(valor), fotos }))
}

// En «Crear apuesta» el partido se escribe una vez (arriba o debajo de las selecciones): solo sale en
// alguna de las capturas, suelto ("partido") o en una selección.
// Si en TODAS las capturas solo se ve un partido, es el de las selecciones sin partido.
function rellenarEvento(partes: Parte[]): Parte[] {
  const eventos = new Map<string, string>()
  for (const p of partes) for (const s of p.selecciones) if (clavePartido(s.evento)) eventos.set(clavePartido(s.evento), (s.evento ?? '').trim())
  // El suelto no cuenta en una combinada (sería el de una de sus selecciones, no el de todas).
  if (!partes.some((p) => p.tipo === 'combinada' || p.tipo === 'sistema')) {
    for (const p of partes) if (clavePartido(p.partido) && !eventos.has(clavePartido(p.partido))) eventos.set(clavePartido(p.partido), (p.partido ?? '').trim())
  }
  if (eventos.size !== 1) return partes
  const unico = [...eventos.values()][0]
  return partes.map((p) => ({ ...p, selecciones: p.selecciones.map((s) => (clavePartido(s.evento) ? s : { ...s, evento: unico })) }))
}

// ---------- de las partes a la revisión ----------

// Al quitar una selección del formulario, lo que quede por decidir se desplaza con ella.
export function quitarSeleccionDeUnion(u: InfoUnion, i: number): InfoUnion {
  const mover = (n: number) => (n > i ? n - 1 : n)
  return {
    ...u,
    conflictos: u.conflictos.flatMap((c) => {
      const m = /^selecciones\.(\d+)\.(.+)$/.exec(c.campo)
      if (!m) return [c]
      return Number(m[1]) === i ? [] : [{ ...c, campo: `selecciones.${mover(Number(m[1]))}.${m[2]}` }]
    }),
    dudas: u.dudas.filter((d) => !d.includes(i)).map(([a, b]) => [mover(a), mover(b)]),
  }
}

// La apuesta unida es el índice 0 de la lectura; si el usuario la separa, la captura k es el índice k.
export const INDICE_UNIDA = 0

function aRevision(partes: Parte[], catalogo: Catalogo | undefined, referencia: Date, indicada: CasaIndicada | null) {
  const u = unirPartes(partes, referencia)
  const revision = apuestaARevision(u.apuesta, catalogo, referencia, indicada)
  // Las marcas de la unión mandan (también las de campos que han quedado vacíos a la espera de elegir).
  const dudosos = { ...revision.dudosos }
  for (const [k, m] of Object.entries(u.marcas)) {
    if (k === 'casa') {
      if (!indicada) dudosos.casa_id = m
      continue
    }
    const clave = k === 'importe_cobrado' ? 'resultado_economico' : k
    if (indiceDe(clave) >= MAX_SELECCIONES) continue
    // «nueva» (deporte o liga fuera del catálogo) dice más que la marca de la IA.
    if (dudosos[clave] !== 'nueva' || m === 'no_coincide') dudosos[clave] = m
  }
  return { ...revision, dudosos, union: u.info } satisfies Revision
}

export function revisionUnida(partes: Parte[], catalogo?: Catalogo, referencia: Date = new Date(), indicada: CasaIndicada | null = null): Revision | null {
  const u = unirPartes(partes, referencia)
  return esApuestaValida(u.apuesta) ? aRevision(partes, catalogo, referencia, indicada) : null
}

// "Son apuestas distintas": cada captura por su lado, con lo ya leído (sin otra lectura de la IA).
export function revisionesSeparadas(partes: Parte[], catalogo?: Catalogo, referencia: Date = new Date(), indicada: CasaIndicada | null = null): { indice: number; revision: Revision }[] {
  return [...new Set(partes.map((p) => p.foto))].sort((a, b) => a - b).flatMap((foto) => {
    const suyas = partes.filter((p) => p.foto === foto)
    const r = revisionUnida(suyas, catalogo, referencia, indicada)
    if (!r) return []
    const conflictos = r.union?.conflictos.length ? r.union : undefined
    return [{ indice: foto, revision: { ...r, union: conflictos } }]
  })
}

// Las partes guardadas dentro de la lectura (transcripciones.propuesta.partes) o null si no es de varias.
export function partesGuardadas(propuesta: unknown): Parte[] | null {
  const p = (propuesta as { partes?: unknown } | null)?.partes
  if (!Array.isArray(p)) return null
  const r = z.array(esquemaParte).safeParse(p)
  return r.success && r.data.length ? r.data : null
}

// Todas las imágenes de una lectura (propuesta.imagenes), además de la principal. Solo rutas de texto.
export function imagenesGuardadas(propuesta: unknown): string[] {
  const l = (propuesta as { imagenes?: unknown } | null)?.imagenes
  return Array.isArray(l) ? l.filter((x): x is string => typeof x === 'string') : []
}

export function fotosGuardadas(propuesta: unknown): number[] {
  const l = (propuesta as { fotos?: unknown } | null)?.fotos
  return Array.isArray(l) ? l.filter((x): x is number => Number.isInteger(x)) : []
}

// Lectura normal de una captura MUY alta (varios trozos que se solapan): la IA tiene orden de no
// repetir lo del solape. Por si acaso, dos selecciones idénticas se marcan (no se quita ninguna).
export function marcarRepetidas(r: Revision): Revision {
  const vistas = new Map<string, number>()
  const dudosos = { ...r.dudosos }
  r.valores.selecciones.forEach((s, i) => {
    const k = [clavePartido(s.evento), txt(s.mercado), txt(s.pronostico)].join('|')
    if (!txt(s.pronostico)) return
    const otra = vistas.get(k)
    if (otra === undefined) return void vistas.set(k, i)
    for (const j of [otra, i]) dudosos[`selecciones.${j}.pronostico`] ??= 'posible_repetida'
  })
  return { ...r, dudosos }
}

// Índices que hay que apuntar como descartados al descartar la unida: ella y cada captura suelta
// (si no, volverían como "sin revisar"). Con varias normales, solo el suyo.
export function indicesADescartar(propuesta: unknown, indice: number): number[] {
  const partes = partesGuardadas(propuesta)
  if (!partes || indice !== INDICE_UNIDA) return [indice]
  return [INDICE_UNIDA, ...new Set(partes.map((p) => p.foto))]
}

// Lo que queda por revisar de una lectura de varias capturas. Sin separar: solo la unida. Separada
// (unida descartada y capturas no): las capturas sueltas.
export function pendientesDeUnion(
  partes: Parte[],
  hecho: { descartadas: Set<number>; guardadas: Set<number> },
  ctx: { catalogo?: Catalogo; referencia?: Date; indicada?: CasaIndicada | null } = {},
): { indice: number; revision: Revision }[] {
  if (hecho.guardadas.has(INDICE_UNIDA)) return []
  if (!hecho.descartadas.has(INDICE_UNIDA)) {
    const r = revisionUnida(partes, ctx.catalogo, ctx.referencia, ctx.indicada ?? null)
    return r ? [{ indice: INDICE_UNIDA, revision: r }] : []
  }
  return revisionesSeparadas(partes, ctx.catalogo, ctx.referencia, ctx.indicada ?? null).filter((x) => !hecho.descartadas.has(x.indice) && !hecho.guardadas.has(x.indice))
}

// ---------- sin marcar la casilla: ¿parecen la misma? (solo se sugiere) ----------

// Ningún dato leído se contradice y, además, comparten una selección o el importe y la cuota.
type Comparable = {
  transcripcionId?: string | null
  valores: { importe: string; cuota_total: string; ganancia_potencial: string; selecciones: { evento: string; mercado: string; pronostico: string }[] }
}
export function pareceLaMisma(a: Comparable, b: Comparable): boolean {
  if (!a.transcripcionId || !b.transcripcionId || a.transcripcionId === b.transcripcionId) return false
  const [x, y] = [a.valores, b.valores]
  if ((['importe', 'cuota_total', 'ganancia_potencial'] as const).some((c) => x[c] && y[c] && x[c] !== y[c])) return false
  if (x.importe && y.importe && x.cuota_total && y.cuota_total) return true
  const k = (s: (typeof x.selecciones)[number]) => (txt(s.pronostico) ? [clavePartido(s.evento), txt(s.mercado), txt(s.pronostico)].join('|') : '')
  const deX = new Set(x.selecciones.map(k).filter(Boolean))
  return y.selecciones.some((s) => deX.has(k(s)))
}
