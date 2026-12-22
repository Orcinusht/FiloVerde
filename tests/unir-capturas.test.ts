// Apuestas largas: varias capturas de la misma apuesta (unir selecciones, detectar datos que no
// cuadran, separar), corte de imágenes muy altas y "Hecha el".
// Ejecutar:  npm test

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ALTO_TROZO, ANCHO_TROZO, MAX_TROZOS, SOLAPE, cortar } from '../src/lib/apuestas/trocear.ts'
import {
  esquemaPartesIA,
  imagenesGuardadas,
  indicesADescartar,
  pareceLaMisma,
  partesConFoto,
  partesGuardadas,
  pendientesDeUnion,
  marcarRepetidas,
  quitarSeleccionDeUnion,
  revisionUnida,
  revisionesSeparadas,
  unirPartes,
  type Parte,
} from '../src/lib/apuestas/unir-capturas.ts'
import { resolverHechaEl } from '../src/lib/apuestas/fecha-evento.ts'
import { MAX_SELECCIONES, validarFormulario, validarHechaEl, valoresVacios } from '../src/lib/apuestas/formulario.ts'
import { apuestaARevision, completarPropuestaAntigua, esquemaPropuestaIA, type ApuestaIA } from '../src/lib/apuestas/propuesta.ts'

const REF = new Date('2026-12-22T12:00:00Z')
type Sel = Parte['selecciones'][number]
const sel = (evento: string | null, mercado: string | null, pronostico: string | null, extra: Partial<Sel> = {}): Sel => ({
  evento, liga: null, deporte: 'Fútbol', mercado, pronostico, cuota: null, estado: null, evento_fecha_texto: null, sustituto: null, cortada: false, ...extra,
})
const parte = (n: number, selecciones: Sel[], extra: Partial<Parte> = {}): Parte => ({
  imagen: n, foto: n, casa: null, casa_distinta: false, tipo: null, fecha: null, importe: null, cuota_total: null, ganancia_potencial: null,
  estado: null, importe_cobrado: null, promo_tipo: null, promo_cuota_original: null, promo_aumento: null, promo_credito: null,
  n_selecciones_indicadas: 0, dudosos: [], partido: null, selecciones, ...extra,
})
const unir = (...p: Parte[]) => unirPartes(p, REF)
const nombres = (r: ReturnType<typeof unir>) => r.apuesta.selecciones.map((s) => s.pronostico)

const A = sel('Real Madrid - Getafe', '1X2', 'Real Madrid', { cuota: '1.30' })
const B = sel('Betis - Sevilla', 'Más/menos goles', 'Más de 2,5', { cuota: '1.80' })
const C = sel('Lens - Lille', 'Ambos marcan', 'Sí', { cuota: '1.70' })
const D = sel('Inter - Milan', '1X2', 'Inter', { cuota: '2.00' })
const E = sel('Porto - Braga', '1X2', 'Porto', { cuota: '1.50' })

// ---------- unir ----------

test('3 capturas que se solapan: una apuesta, cada selección una vez y en orden', () => {
  const r = unir(
    parte(1, [A, B], { importe: 2, cuota_total: '14.32', tipo: 'combinada', n_selecciones_indicadas: 5 }),
    parte(2, [{ ...B, pronostico: 'mas de 2.5' }, C, D]),
    parte(3, [D, E], { ganancia_potencial: 28.64 }),
  )
  assert.deepEqual(nombres(r), ['Real Madrid', 'Más de 2,5', 'Sí', 'Inter', 'Porto'])
  assert.deepEqual([r.apuesta.importe, r.apuesta.cuota_total, r.apuesta.ganancia_potencial, r.apuesta.tipo], [2, '14.32', 28.64, 'combinada'])
  assert.equal(r.info.repetidas, 2)
  assert.deepEqual([r.info.conflictos, r.info.dudas, r.info.distintas, r.info.sinComun], [[], [], false, []])
})

test('Mismo partido: varias selecciones del mismo evento no son repetidas; solo si coinciden las tres cosas', () => {
  const ev = 'Barcelona - Atlético'
  const r = unir(
    parte(1, [sel(ev, 'Remates', 'Lamine Yamal - Más de 0,5'), sel(ev, 'Remates a puerta', 'Lamine Yamal - Más de 0,5'), sel(ev, 'Tarjetas', 'Más de 3,5')], { tipo: 'mismo_partido' }),
    parte(2, [sel(ev, 'Remates a puerta', 'Lamine Yamal - Más de 0,5'), sel(ev, 'Tarjetas', 'Más de 3,5'), sel(ev, 'Córners', 'Más de 3,5')]),
  )
  assert.equal(r.apuesta.selecciones.length, 4)
  assert.equal(r.info.repetidas, 2)
  assert.deepEqual(r.info.dudas, [], 'mercados parecidos que ya tienen su pareja no dan aviso')
})

test('Dos selecciones idénticas en la MISMA imagen no se unen', () => {
  assert.equal(unir(parte(1, [A, A]), parte(2, [A])).apuesta.selecciones.length, 2)
})

test('El orden de las capturas y repetir una entera no pierden ni duplican nada', () => {
  const p = [parte(1, [A, B]), parte(2, [B, C]), parte(3, [C, D, E])]
  for (const orden of [[0, 1, 2], [2, 1, 0], [1, 2, 0], [0, 0, 1, 2]]) {
    const r = unirPartes(orden.map((i, k) => ({ ...p[i], imagen: k + 1, foto: k + 1 })), REF)
    assert.deepEqual([...nombres(r)].sort(), ['Inter', 'Más de 2,5', 'Porto', 'Real Madrid', 'Sí'].sort())
  }
})

test('Si duda, conserva las dos y las marca', () => {
  const r = unir(
    parte(1, [A, sel('Celta - Alavés', 'Goleador', 'Iago Aspas')]),
    parte(2, [A, sel('Celta - Alavés', 'Goleador', 'Aspas')]),
  )
  assert.equal(r.apuesta.selecciones.length, 3)
  assert.deepEqual(r.info.dudas, [[1, 2]])
  assert.equal(r.marcas['selecciones.1.pronostico'], 'posible_repetida')
  assert.equal(r.marcas['selecciones.2.pronostico'], 'posible_repetida')
  // Con otro número o con otro partido, son otras selecciones: sin aviso.
  assert.deepEqual(unir(parte(1, [sel('X - Y', 'Goles', 'Más de 2,5')]), parte(2, [sel('X - Y', 'Goles', 'Más de 3,5')])).info.dudas, [])
  assert.deepEqual(unir(parte(1, [sel('X - Y', '1X2', 'Empate')]), parte(2, [sel('Z - W', '1X2', 'Empate')])).info.dudas, [])
})

test('Selección cortada por el borde: se completa con la entera (en los dos sentidos); suelta, se conserva y se marca', () => {
  const cortada = sel('Betis - Sevilla', 'Más/menos goles', null, { cortada: true })
  for (const r of [unir(parte(1, [A, cortada]), parte(2, [B, C])), unir(parte(1, [A, B]), parte(2, [{ ...cortada, evento: null, mercado: 'Más/menos goles', pronostico: 'Más de 2,5' }, C]))]) {
    assert.equal(r.apuesta.selecciones.length, 3)
    assert.equal(r.apuesta.selecciones[1].pronostico, 'Más de 2,5')
    assert.equal(r.apuesta.selecciones[1].evento, 'Betis - Sevilla')
    assert.equal(r.marcas['selecciones.1.pronostico'], undefined)
  }
  const sola = unir(parte(1, [A, sel('Niza - Mónaco', '1X2', 'Niza', { cortada: true })]), parte(2, [A, C]))
  assert.equal(sola.apuesta.selecciones.length, 3)
  assert.equal(sola.marcas['selecciones.1.pronostico'], 'cortada')
  // Solo asoma el nombre de un partido que se ve entero en otra captura: no es una selección más.
  assert.equal(unir(parte(1, [A, sel('Betis - Sevilla', null, null, { cortada: true })]), parte(2, [B])).apuesta.selecciones.length, 2)
})

test('Crear apuesta: las capturas de abajo no enseñan el partido y se completa (solo si hay uno)', () => {
  const r = unir(parte(1, [sel('Lens - Lille', 'Goles', 'Más de 1,5')]), parte(2, [sel(null, 'Goles', 'Más de 1,5'), sel(null, 'Córners', 'Más de 7,5')]))
  assert.deepEqual(r.apuesta.selecciones.map((s) => s.evento), ['Lens - Lille', 'Lens - Lille'])
  assert.equal(r.apuesta.tipo, 'mismo_partido')
  // Con dos partidos no se puede saber de cuál es: se conservan las dos y se marcan.
  const dos = unir(parte(1, [A, sel('Lens - Lille', 'Goles', 'Más de 1,5')]), parte(2, [sel(null, 'Goles', 'Más de 1,5')]))
  assert.equal(dos.apuesta.selecciones.length, 3)
  assert.deepEqual(dos.info.dudas, [[1, 2]])
})

// Caso real (2026-12-22): dos capturas de bet365 con el partido DEBAJO de las selecciones.
const real = (partido: string | null) => {
  const J = 'Jugador - '
  const s = (m: string | null, p: string | null, estado: 'ganada' | 'perdida', extra: Partial<Sel> = {}) => sel(null, m, p, { estado, ...extra })
  const diomande = s(`${J}Recibirá falta`, 'Yan Diomande - 4+ faltas recibidas', 'perdida', { sustituto: 'Denzel Dumfries' })
  const auba = s(`${J}Remates a puerta`, 'Pierre-Emerick Aubameyang - 2+ remates a puerta', 'perdida', { sustituto: 'Yeremay Hernandez' })
  return [
    parte(1, [
      s('Equipo visitante - 1ª mitad - Goles', 'Más de 1 goles en la 1ª mitad para el Real Madrid', 'perdida'),
      s(`${J}Faltas concedidas`, 'Eduardo Camavinga - 3+ faltas cometidas', 'perdida', { sustituto: 'Bernardo Silva' }),
      s(`${J}Faltas concedidas`, 'Adria Altimira - 3+ faltas cometidas', 'ganada'),
      diomande, auba,
      s(null, 'Vinicius Jr. - 2+ remates a puerta', 'perdida', { cortada: true }),
    ], { tipo: 'mismo_partido', importe: 3.1, cuota_total: '801.00', estado: 'perdida' }),
    parte(2, [
      s(`${J}Faltas concedidas`, null, 'ganada', { cortada: true, deporte: null }),
      diomande, auba,
      s(`${J}Remates a puerta`, 'Arda Guler - 2+ remates a puerta', 'perdida', { sustituto: 'Vinicius Jr.' }),
      s(`${J}Remates`, 'Yan Diomande - 4+ remates', 'perdida', { sustituto: 'Denzel Dumfries' }),
    ], { tipo: 'mismo_partido', importe: 3.1, estado: 'perdida', partido }),
  ]
}

test('Partido escrito debajo de las selecciones: vale para todas, y las cortadas no crean selecciones fantasma', () => {
  for (const orden of [[0, 1], [1, 0]]) {
    const p = real('Deportivo de A Coruña - Real Madrid')
    const r = revisionUnida(orden.map((i, k) => ({ ...p[i], imagen: k + 1, foto: k + 1 })), undefined, REF)!
    assert.equal(r.valores.selecciones.length, 7)
    assert.ok(r.valores.selecciones.every((s) => s.evento === 'Deportivo de A Coruña - Real Madrid' && s.pronostico && s.mercado))
    assert.ok(!r.valores.selecciones.some((s) => s.pronostico.startsWith('Vinicius')), 'el sustituto no es otra selección')
    assert.equal(r.valores.tipo, 'mismo_partido')
    assert.deepEqual([r.union!.dudas, r.union!.conflictos], [[], []])
    assert.equal(r.dudosos['selecciones.0.evento'], undefined)
  }
})

test('Sin partido en ninguna captura: vacío y avisado (también en una lectura guardada sin el campo)', () => {
  const viejas = JSON.parse(JSON.stringify(real(null))).map((p: Record<string, unknown>) => { delete p.partido; return p })
  const r = revisionUnida(partesGuardadas({ partes: viejas })!, undefined, REF)!
  assert.equal(r.valores.selecciones.length, 7)
  assert.equal(r.valores.selecciones[0].evento, '')
  assert.equal(r.dudosos['selecciones.0.evento'], 'no_visible')
})

test('El partido suelto no se reparte en una combinada ni pisa otro partido', () => {
  const comb = unir(parte(1, [A], { tipo: 'combinada' }), parte(2, [sel(null, 'Goles', 'Más de 1,5')], { partido: 'Lens - Lille' }))
  assert.notEqual(comb.apuesta.selecciones[1].evento, 'Lens - Lille')
  const dos = unir(parte(1, [sel(null, 'Goles', 'Más de 1,5')], { partido: 'Lens - Lille' }), parte(2, [sel(null, 'Córners', 'Más de 7,5')], { partido: 'Betis - Sevilla' }))
  assert.deepEqual(dos.apuesta.selecciones.map((s) => s.evento), [null, null])
})

test('Una cortada que no encaja con la de su sitio se conserva', () => {
  const [x, y] = [sel('X - Y', 'Goles', 'Más de 1,5'), sel('X - Y', 'Córners', 'Más de 7,5')]
  const otra = sel('X - Y', 'Tarjetas', 'Más de 3,5', { cortada: true })
  assert.equal(unir(parte(1, [x, otra]), parte(2, [x, y])).apuesta.selecciones.length, 3)
  // Sin ninguna selección en común no se sabe dónde va: se conserva.
  assert.equal(unir(parte(1, [x, sel('X - Y', 'Córners', null, { cortada: true })]), parte(2, [y])).apuesta.selecciones.length >= 2, true)
})

test('Varios partidos nunca acaban en «mismo partido» (borraría los demás partidos)', () => {
  const r = revisionUnida([parte(1, [A], { tipo: 'mismo_partido' }), parte(2, [B], { tipo: 'mismo_partido' })], undefined, REF)!
  assert.equal(r.valores.tipo, 'combinada')
  assert.deepEqual(r.valores.selecciones.map((s) => s.evento), ['Real Madrid - Getafe', 'Betis - Sevilla'])
  assert.equal(r.dudosos.tipo, 'deducido')
})

// ---------- datos que no cuadran ----------

test('Datos que no coinciden: salen todos los valores con sus capturas, el campo queda vacío y nada se elige solo', () => {
  const r = revisionUnida(
    [
      parte(1, [A, B], { importe: 2, cuota_total: '14.32', ganancia_potencial: 28.64, casa: 'Bet365', estado: 'ganada', tipo: 'combinada', fecha: '03/12/2026 10:52:30' }),
      parte(2, [B, C], { importe: 5, cuota_total: '14,40', ganancia_potencial: 72, casa: 'Codere', estado: 'perdida', tipo: 'sistema', fecha: '04/12/2026 11:00' }),
      parte(3, [C, D], { importe: 2 }),
    ],
    undefined,
    REF,
  )!
  const c = Object.fromEntries(r.union!.conflictos.map((x) => [x.campo, x.opciones]))
  assert.deepEqual(Object.keys(c).sort(), ['casa_id', 'cuota_total', 'estado', 'ganancia_potencial', 'hecha_el', 'importe', 'tipo'])
  assert.deepEqual(c.importe, [{ valor: '2,00', texto: '2,00 €', fotos: [1, 3] }, { valor: '5,00', texto: '5,00 €', fotos: [2] }])
  assert.deepEqual(c.cuota_total.map((o) => o.valor), ['14,32', '14,40'])
  assert.deepEqual(c.estado.map((o) => o.valor), ['ganada', 'perdida'])
  assert.deepEqual(c.casa_id.map((o) => o.valor), ['Bet365', 'Codere'])
  assert.deepEqual(c.hecha_el.map((o) => o.valor), ['2026-12-03T10:52', '2026-12-04T11:00'])
  for (const campo of ['importe', 'cuota_total', 'ganancia_potencial', 'hecha_el', 'casa_id'] as const) assert.equal(r.valores[campo], '', campo)
  assert.equal(r.valores.estado, 'pendiente')
  assert.equal(r.dudosos.importe, 'no_coincide')
  assert.equal(r.union!.distintas, true)
})

test('El mismo dato escrito de otra forma no es un conflicto', () => {
  const r = unir(
    parte(1, [A, B], { importe: 2, cuota_total: '14.32', casa: 'bet365', fecha: '03/12/2026' }),
    parte(2, [B, C], { importe: 2.0, cuota_total: '14,32', casa: 'Bet365', fecha: '3 dic 2026, 10:52', tipo: 'simple' }),
  )
  assert.deepEqual(r.info.conflictos, [])
  assert.equal(r.apuesta.fecha, '3 dic 2026, 10:52', 'vale la que lleva la hora')
  assert.equal(r.apuesta.tipo, 'combinada', '«simple» leído en un trozo no choca con varias selecciones')
})

test('Un valor solo deducido por la IA no compite con uno que se lee', () => {
  const r = unir(parte(1, [A, B], { ganancia_potencial: 28.64 }), parte(2, [B], { ganancia_potencial: 30, dudosos: [{ campo: 'ganancia_potencial', motivo: 'deducido' }] }))
  assert.equal(r.apuesta.ganancia_potencial, 28.64)
  assert.deepEqual(r.info.conflictos, [])
})

test('Cuota o estado de una selección repetida que no coinciden: se guarda una vez y se elige', () => {
  const r = unir(parte(1, [A, B]), parte(2, [{ ...B, cuota: '1.95', estado: 'ganada' }]), parte(3, [{ ...B, estado: 'perdida' }]))
  assert.equal(r.apuesta.selecciones.length, 2)
  assert.deepEqual(r.info.conflictos.map((c) => [c.campo, c.opciones.map((o) => o.valor)]), [
    ['selecciones.1.cuota', ['1,80', '1,95']],
    ['selecciones.1.estado', ['ganada', 'perdida']],
  ])
  assert.equal(r.apuesta.selecciones[1].cuota, null)
})

test('Capturas de dos apuestas distintas: avisa; las de una misma, aunque no se solapen, no', () => {
  const x = parte(1, [A, B], { importe: 2, cuota_total: '2.34' })
  const y = parte(2, [C, D], { importe: 10, cuota_total: '3.40' })
  assert.equal(unir(x, y).info.distintas, true)
  assert.equal(unir(x, parte(2, [C, D], { importe: 2, cuota_total: '3.40' })).info.distintas, true, 'mismo importe, otra cuota y nada en común')
  const limpia = unir(x, parte(2, [C, D]))
  assert.equal(limpia.info.distintas, false)
  assert.deepEqual(limpia.info.sinComun, [1, 2], 'pero dice que no comparten nada')
})

test('Los trozos de una captura muy alta cuentan como una sola captura', () => {
  const r = unirPartes([{ ...parte(1, [A, B]), foto: 1 }, { ...parte(2, [B, C]), foto: 1 }, { ...parte(3, [C, D]), foto: 2 }], REF)
  assert.equal(r.info.fotos, 2)
  assert.equal(r.apuesta.selecciones.length, 4)
  assert.equal(r.info.repetidas, 1, 'el solape entre trozos no se anuncia como repetida')
})

// ---------- recuento y tope ----------

test('Selecciones que la captura dice tener y tope de 60', () => {
  const r = revisionUnida([parte(1, [A, B], { n_selecciones_indicadas: 12 }), parte(2, [B, C])], undefined, REF)!
  assert.deepEqual([r.indicadas, r.valores.selecciones.length], [12, 3])
  assert.equal(MAX_SELECCIONES, 60)
  const muchas = (n: number, desde = 0) => Array.from({ length: n }, (_, i) => sel(`Local ${desde + i} - Visita ${desde + i}`, '1X2', `Local ${desde + i}`, { cuota: '1.10' }))
  const justa = revisionUnida([parte(1, muchas(30)), parte(2, muchas(32, 28))], undefined, REF)!
  assert.equal(justa.valores.selecciones.length, 60)
  assert.equal(justa.sobran, undefined)
  const v = validarFormulario({ ...justa.valores, importe: '1,00', cuota_total: '500' })
  assert.equal(v.ok, true)
  const pasada = revisionUnida([parte(1, muchas(63))], undefined, REF)!
  assert.deepEqual([pasada.valores.selecciones.length, pasada.sobran], [60, 3])
})

// ---------- guardar, separar y retomar ----------

test('Lo guardado en la lectura se recompone igual; al separar, cada captura por su lado sin otra lectura', () => {
  const partes = [parte(1, [A, B], { importe: 2, cuota_total: '2.34' }), parte(2, [C, D], { importe: 10, cuota_total: '3.40' })]
  const propuesta = JSON.parse(JSON.stringify({ hay_apuestas: true, motivo: null, apuestas: [unirPartes(partes, REF).apuesta], partes, imagenes: ['u/a.jpg', 'u/b.jpg', 3] }))
  assert.deepEqual(partesGuardadas(propuesta), partes)
  assert.deepEqual(imagenesGuardadas(propuesta), ['u/a.jpg', 'u/b.jpg'])
  assert.equal(partesGuardadas({ apuestas: [] }), null)
  // La versión publicada antes de este cambio puede leer la fila (ve una apuesta normal).
  assert.equal(esquemaPropuestaIA.safeParse(completarPropuestaAntigua(propuesta)).success, true)

  const sep = revisionesSeparadas(partes, undefined, REF)
  assert.deepEqual(sep.map((x) => [x.indice, x.revision.valores.importe, x.revision.valores.selecciones.length]), [[1, '2,00', 2], [2, '10,00', 2]])
  assert.equal(sep[0].revision.union, undefined)

  const pend = (d: number[], g: number[]) => pendientesDeUnion(partes, { descartadas: new Set(d), guardadas: new Set(g) }, { referencia: REF }).map((x) => x.indice)
  assert.deepEqual(pend([], []), [0], 'solo la unida')
  assert.deepEqual(pend([], [0]), [], 'guardada: nada pendiente')
  assert.deepEqual(pend([0], []), [1, 2], 'separada: las dos capturas')
  assert.deepEqual(pend([0, 2], [1]), [])
  assert.deepEqual(indicesADescartar(propuesta, 0), [0, 1, 2], 'descartar la unida no deja las sueltas pendientes')
  assert.deepEqual(indicesADescartar(propuesta, 2), [2])
  assert.deepEqual(indicesADescartar({ apuestas: [] }, 0), [0])
})

test('Respuesta de la IA → capturas: imágenes inventadas fuera y trozos con su foto', () => {
  const p = esquemaPartesIA.parse({ hay_apuestas: true, motivo: null, imagenes: [3, 1, 9].map((n) => { const { foto: _f, ...x } = parte(n, [A]); void _f; return x }) })
  assert.deepEqual(partesConFoto(p, [1, 1, 2]).map((x) => [x.imagen, x.foto]), [[1, 1], [3, 2]])
})

test('Sin marcar la casilla: solo sugiere si dos lecturas tienen el mismo importe y cuota', () => {
  const v = (importe: string, cuota_total: string, ganancia_potencial = '') => ({ importe, cuota_total, ganancia_potencial, selecciones: [] as { evento: string; mercado: string; pronostico: string }[] })
  const a = { transcripcionId: 'x', valores: v('2,00', '14,32') }
  assert.equal(pareceLaMisma(a, { transcripcionId: 'y', valores: v('2,00', '14,32', '28,64') }), true)
  assert.equal(pareceLaMisma(a, { transcripcionId: 'x', valores: v('2,00', '14,32') }), false, 'dos apuestas de una misma captura')
  assert.equal(pareceLaMisma(a, { transcripcionId: 'y', valores: v('5,00', '14,32') }), false)
  // Una captura con el importe y otra solo con selecciones: si comparten una, también.
  const s = (pronostico: string) => ({ evento: 'A - B', mercado: '1X2', pronostico })
  const con = (...x: string[]) => ({ transcripcionId: 'z', valores: { ...v('', ''), selecciones: x.map(s) } })
  assert.equal(pareceLaMisma({ transcripcionId: 'x', valores: { ...v('2,00', '14,32'), selecciones: [s('A'), s('Empate')] } }, con('empate', 'B')), true)
  assert.equal(pareceLaMisma({ transcripcionId: 'x', valores: { ...v('2,00', '14,32'), selecciones: [s('A')] } }, con('B')), false)
  assert.equal(pareceLaMisma({ ...a, valores: v('', '') }, { transcripcionId: 'y', valores: v('', '') }), false)
})

// ---------- capturas muy altas ----------

test('Corte de capturas altas: las normales no cambian; las altas se cubren enteras, con solape y legibles', () => {
  for (const [w, h] of [[1179, 2556], [1080, 2400], [1290, 2796], [750, 1334], [3000, 4000], [2556, 1179]]) assert.equal(cortar(w, h), null, `${w}×${h} normal`)
  for (const [w, h] of [[1179, 5000], [1179, 9000], [1080, 12000], [1290, 17000], [750, 6000], [390, 5000], [1170, 3000]]) {
    const c = cortar(w, h)
    assert.ok(c && c !== 'demasiado_alta', `${w}×${h}`)
    assert.ok(c.ancho <= ANCHO_TROZO && c.ancho >= Math.min(w, 640), `ancho legible en ${w}×${h}: ${c.ancho}`)
    assert.ok(c.trozos.length <= MAX_TROZOS)
    assert.equal(c.trozos[0].y, 0)
    assert.equal(c.trozos.at(-1)!.y + c.trozos.at(-1)!.alto, h, 'llega hasta el final')
    c.trozos.forEach((t, i) => {
      assert.ok(t.alto * c.escala <= ALTO_TROZO + 2, 'ningún trozo se pasa de alto')
      if (i) assert.ok((c.trozos[i - 1].y + c.trozos[i - 1].alto - t.y) * c.escala >= SOLAPE - 2, 'se solapan')
    })
  }
  assert.equal(cortar(1080, 60_000), 'demasiado_alta')
})

// ---------- Hecha el ----------

test('"Hecha el" se rellena solo si la captura muestra día y hora, y nunca se inventa', () => {
  const h = (t: string | null) => resolverHechaEl(t, REF)
  assert.deepEqual(h('03/12/2026 10:52:30'), { dia: '2026-12-03', hechaEl: '2026-12-03T10:52' })
  assert.deepEqual(h('2026-12-03T10:52'), { dia: '2026-12-03', hechaEl: '2026-12-03T10:52' }, 'lecturas de antes de la v9')
  assert.deepEqual(h('Hoy 09:15'), { dia: '2026-12-22', hechaEl: '2026-12-22T09:15', motivo: 'deducido' })
  assert.equal(h('03/12/2026').hechaEl, '', 'sin hora')
  assert.equal(h('10:52').hechaEl, '', 'sin día')
  assert.equal(h(null).hechaEl, '')
  assert.equal(h('25/12/2026 10:00').hechaEl, '', 'futura')

  const { imagen: _i, foto: _f, ...x } = parte(1, [A], { importe: 1, cuota_total: '1.30', fecha: '03/12/2026 10:52:30' })
  void _i; void _f
  const ia = { ...x, incompleta: false } as ApuestaIA
  assert.equal(apuestaARevision(ia, undefined, REF).valores.hecha_el, '2026-12-03T10:52')
  assert.equal(apuestaARevision(ia, undefined, REF).valores.fecha, '2026-12-03')
  assert.equal(apuestaARevision({ ...ia, dudosos: [{ campo: 'fecha', motivo: 'deducido' }] }, undefined, REF).valores.hecha_el, '', 'deducida por la IA: no')
})

test('"Hecha el": opcional, con día y hora, no futura, y al editar sin tocarla se conserva exacta', () => {
  assert.equal(validarHechaEl(''), null)
  assert.deepEqual(validarHechaEl('2026-12-03T10:52', '', REF), { iso: '2026-12-03T09:52:00.000Z' })
  assert.ok('error' in validarHechaEl('2026-12-03', '', REF)!)
  assert.ok('error' in validarHechaEl('T10:52', '', REF)!)
  assert.ok('error' in validarHechaEl('2026-12-23T10:52', '', REF)!)
  assert.deepEqual(validarHechaEl('2026-12-03T10:52', '2026-12-03T09:52:41.123Z', REF), { iso: '2026-12-03T09:52:41.123Z' })
  // Hora repetida del cambio de hora de octubre: editar otra cosa no la mueve.
  assert.deepEqual(validarHechaEl('2026-10-25T02:30', '2026-10-25T01:30:00Z', REF), { iso: '2026-10-25T01:30:00.000Z' })
  const base = { ...valoresVacios(), importe: '1,00', cuota_total: '2', fecha: '2026-12-05', selecciones: [{ ...valoresVacios().selecciones[0], evento: 'A - B', deporte: 'Fútbol' }] }
  const con = validarFormulario({ ...base, hecha_el: '2026-12-03T10:52' })
  assert.ok(con.ok && con.datos.hecha_el === '2026-12-03T09:52:00.000Z')
  assert.ok(con.ok && con.datos.fecha?.startsWith('2026-12-05'), 'no cambia la fecha de la apuesta')
  const sin = validarFormulario(base)
  assert.ok(sin.ok && sin.datos.hecha_el === null)
})

test('Quitar una selección desplaza lo que queda por decidir', () => {
  const u = { fotos: 2, repetidas: 0, distintas: false, sinComun: [], vacias: [], dudas: [[0, 1], [2, 3]] as [number, number][], conflictos: ['importe', 'selecciones.1.cuota', 'selecciones.3.cuota'].map((campo) => ({ campo, opciones: [] })) }
  const r = quitarSeleccionDeUnion(u, 1)
  assert.deepEqual(r.conflictos.map((c) => c.campo), ['importe', 'selecciones.2.cuota'])
  assert.deepEqual(r.dudas, [[1, 2]])
})

test('Captura muy alta (lectura normal): dos selecciones idénticas se marcan, no se quitan', () => {
  const r = marcarRepetidas(revisionUnida([parte(1, [A, B, A])], undefined, REF)!)
  assert.equal(r.valores.selecciones.length, 3)
  assert.deepEqual([0, 1, 2].map((i) => r.dudosos[`selecciones.${i}.pronostico`]), ['posible_repetida', undefined, 'posible_repetida'])
})

test('Lo cobrado que no coincide no se elige: queda a revisar', () => {
  const r = revisionUnida([parte(1, [A, B], { estado: 'ganada', importe: 2, importe_cobrado: 20 }), parte(2, [B], { importe_cobrado: 25 })], undefined, REF)!
  assert.equal(r.dudosos.resultado_economico, 'no_coincide')
  assert.deepEqual(r.union!.conflictos, [])
})
