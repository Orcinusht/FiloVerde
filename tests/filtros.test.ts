// Pruebas de los filtros de Análisis, "Por promoción" (con su extra), "Desglosar por" y sus
// direcciones. Lo esencial: cada cifra sale de las MISMAS apuestas que su lista.
// Ejecutar:  npm test

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SEGMENTOS, detalle, extraPromo, metricas, porPromocion, resumen, segmentar, type ApuestaAnalisis, type FilaSegmento, type PeticionDetalle, type SeleccionAnalisis } from '../src/lib/analisis/calculos.ts'
import { DESGLOSES, DIRECTO, desglosar, desglosesPara, filtrarApuestas, filtrarSelecciones, leerFiltros, mezcladas, panelFiltros, type Condicion } from '../src/lib/analisis/filtros.ts'
import { enlaceAnalisis, enlaceCruce, enlaceDetalleAcierto, enlaceDetalleDia, enlaceDetalleGraficas, enlaceDetalleSegmento, leerDesglose, vueltaDetalle } from '../src/lib/analisis/direccion.ts'
import { rutaVueltaSegura } from '../src/lib/navegador/volver-a-lista.ts'

let n = 0
const sel = (liga: string | null, mercado: string | null, estado = 'ganada', deporte = 'Fútbol', pronostico: string | null = null): SeleccionAnalisis => ({ deporte, liga, mercado, estado, pronostico })
function ap(r: number | null, selecciones: SeleccionAnalisis[], extra: Partial<ApuestaAnalisis> = {}): ApuestaAnalisis {
  n++
  const f = new Date(Date.UTC(2026, 10, 1) + n * 3_600_000).toISOString()
  return {
    id: `a${String(n).padStart(3, '0')}`, fecha: f, created_at: f, tipo: selecciones.length > 1 ? 'combinada' : 'simple',
    estado: r == null ? 'pendiente' : r > 0 ? 'ganada' : 'perdida', importe: 1000, divisa: 'EUR', cuota_total: 1.8, resultado_economico: r,
    casa: 'bet365', estrategia: null, deporte: 'Fútbol', en_directo: false, viendo_partido: false, precipitada: false, promo_tipo: null, promo_aumento: null,
    selecciones, ...extra,
  }
}
const LIGA = 'futbol · laliga'
const datos = [
  ap(800, [sel('LaLiga', 'Remates a puerta')], { en_directo: true, viendo_partido: true }), // a001
  ap(-1000, [sel('LaLiga', 'Remates a puerta', 'perdida')], { en_directo: true }), // a002
  ap(500, [sel('laliga', 'Córners')]), // a003
  ap(2000, [sel('LaLiga', 'Remates a puerta'), sel('LaLiga', 'Córners')], { cuota_total: 3 }), // a004: mezcla mercados
  ap(-1000, [sel('LaLiga', 'Remates a puerta'), sel('Serie A', 'Remates a puerta', 'perdida')], { cuota_total: 4 }), // a005: mezcla ligas
  ap(700, [sel('ACB', 'Puntos', 'ganada', 'Baloncesto')], { deporte: 'Baloncesto', casa: null }), // a006
  ap(-1000, [sel('LaLiga', 'Más de 2,5 goles', 'perdida'), sel('ACB', 'Puntos', 'ganada', 'Baloncesto')], { deporte: 'Mixto' }), // a007
  ap(null, [sel('LaLiga', 'Remates a puerta', 'pendiente')]), // a008: pendiente
  ap(0, [sel('LaLiga', 'Remates a puerta', 'anulada')], { estado: 'anulada' }), // a009
]
const ids = (l: { id: string }[]) => l.map((a) => a.id).sort()

test('sin filtros no cambia nada; un filtro deja EXACTAMENTE las apuestas de su fila de «Por segmento»', () => {
  assert.equal(filtrarApuestas(datos, []), datos)
  for (const seg of Object.keys(SEGMENTOS) as (keyof typeof SEGMENTOS)[])
    for (const f of segmentar(datos, seg)) {
      const m = resumen(filtrarApuestas(datos, [{ seg, clave: f.clave }]))
      assert.deepEqual([m.n, m.beneficio, m.importe, m.yield, m.acierto], [f.n, f.beneficio, f.importe, f.yield, f.acierto], `${seg} ${f.etiqueta}`)
    }
})

test('filtros combinados: LaLiga en directo; el dinero exige que coincidan todas las selecciones', () => {
  const cs: Condicion[] = [{ seg: 'liga', clave: LIGA }, { seg: 'directo', clave: DIRECTO }]
  assert.deepEqual(ids(filtrarApuestas(datos, cs)), ['a001', 'a002'], 'viendo y sin ver, las dos')
  assert.equal(metricas(filtrarApuestas(datos, cs)).beneficio, -200)
  const liga: Condicion[] = [{ seg: 'liga', clave: LIGA }]
  assert.ok(!ids(filtrarApuestas(datos, liga)).includes('a005'), 'LaLiga + Serie A no es una apuesta de LaLiga')
  assert.equal(mezcladas(datos, liga), 2, 'a005 y a007 tienen selecciones de LaLiga mezcladas')
  assert.equal(mezcladas(datos, []), 0)
  assert.equal(mezcladas(datos, [{ seg: 'directo', clave: DIRECTO }]), 0)
})

test('aciertos con filtros: cuentan las selecciones de esa liga, también las de combinadas', () => {
  const s = filtrarSelecciones(datos, [{ seg: 'liga', clave: LIGA }])
  assert.ok(s.every((a) => a.selecciones.every((x) => x.liga!.toLowerCase() === 'laliga')))
  assert.deepEqual(ids(s), ['a001', 'a002', 'a003', 'a004', 'a005', 'a007', 'a008', 'a009'])
  // Dos filtros de selección a la vez: la MISMA selección tiene que cumplir los dos.
  const dos = filtrarSelecciones(datos, [{ seg: 'liga', clave: 'futbol · serie a' }, { seg: 'familia', clave: 'corners' }])
  assert.deepEqual(dos, [])
  // «Varios» es de la apuesta entera.
  assert.deepEqual(ids(filtrarSelecciones(datos, [{ seg: 'liga', clave: '#Varios' }])), ['a005', 'a007'])
  assert.deepEqual(ids(filtrarSelecciones(datos, [{ seg: 'deporte', clave: 'mixto' }])), ['a007'])
})

test('panel: valores del periodo con su recuento, Directo en dos y los que solo salen mezclados', () => {
  const cs: Condicion[] = [{ seg: 'liga', clave: 'futbol · premier league' }]
  const p = Object.fromEntries(panelFiltros(datos, cs).map((f) => [f.param, f]))
  assert.deepEqual(Object.keys(p), ['fliga', 'fdeporte', 'ffamilia', 'fmercado', 'fdirecto', 'fcuota', 'fpromo', 'fcasa'])
  assert.deepEqual(p.fdirecto.opciones.map((o) => [o.texto, o.n]), [['Pre-partido', 5], ['Directo', 2]])
  assert.equal(p.fliga.opciones.find((o) => o.clave === LIGA)!.n, 4)
  assert.equal(p.fliga.opciones.find((o) => o.texto === 'Fútbol · Serie A')!.n, 0, 'solo mezclada: 0 en dinero')
  assert.equal(p.fliga.textoValor, 'Futbol · premier league', 'un filtro que no está en el periodo se sigue viendo (y se puede quitar)')
  assert.ok(p.ffamilia.opciones.some((o) => o.texto === 'Remates a puerta' && o.n === 3))
  for (const f of Object.values(p)) for (const o of f.opciones.filter((x) => x.n > 0)) {
    const seg = { fliga: 'liga', fdeporte: 'deporte', ffamilia: 'familia', fmercado: 'mercado', fdirecto: 'directo', fcuota: 'cuota', fpromo: 'promo', fcasa: 'casa' }[f.param] as Condicion['seg']
    assert.equal(metricas(filtrarApuestas(datos, [{ seg, clave: o.clave }])).n, o.n, `${f.param} ${o.texto}`)
  }
})

test('extra por promoción: solo ganadas; el dato que falta se cuenta y nunca es 0; el negativo no suma', () => {
  const s = [sel('LaLiga', '1X2')]
  const promo = [
    ap(1500, s, { promo_tipo: 'superaumento', promo_aumento: 300 }),
    ap(1200, s, { promo_tipo: 'superaumento', promo_aumento: null }),
    ap(900, s, { promo_tipo: 'superaumento', promo_aumento: -50 }),
    ap(-1000, s, { promo_tipo: 'superaumento', promo_aumento: 400 }),
    ap(600, s, { promo_tipo: 'superaumento', promo_aumento: 400, estado: 'cash_out' }),
    ap(700, s, { promo_tipo: 'aumento', promo_aumento: null }),
    ap(-1000, s, { promo_tipo: 'asegurada' }),
    ap(100, s, { promo_tipo: 'otra' }),
    ap(100, s),
    ap(850, s, { promo_tipo: 'credito' }),
  ]
  const { filas, credito } = porPromocion(promo)
  assert.deepEqual(filas.map((f) => f.etiqueta), ['Superaumento', 'Aumento de ganancias', 'Asegurada', 'Otra promoción', 'Sin promoción'])
  assert.deepEqual(filas[0].extra, { ganadas: 3, conDato: 1, extra: 300, faltan: 1, dudosas: 1 })
  assert.deepEqual(filas[1].extra, { ganadas: 1, conDato: 0, extra: null, faltan: 1, dudosas: 0 }, 'sin ningún dato: «—», no 0')
  assert.ok(filas.slice(2).every((f) => f.extra === null))
  assert.equal(credito!.n, 1)
  assert.equal(credito!.importe, 0, 'el crédito no entra en lo apostado')
  assert.equal(credito!.yield, null)
  assert.equal(filas.reduce((x, f) => x + f.n, 0) + credito!.n, resumen(promo).n)
  assert.equal(filas.reduce((x, f) => x + f.beneficio, 0) + credito!.beneficio, resumen(promo).beneficio)
  assert.equal(extraPromo([]).extra, null)
  assert.ok(filas.every((f) => f.muestraPequena))
  assert.ok(!('promo' in SEGMENTOS) && !('familia' in SEGMENTOS), 'Gráficas y «Por segmento» siguen con sus 9')
})

test('desglosar: el dinero reparte las apuestas de la fila sin perder ninguna', () => {
  for (const cs of [[], [{ seg: 'directo', clave: '#Pre-partido' }]] as Condicion[][])
    for (const seg of ['liga', 'mercado', 'casa', 'mes', 'dia', 'promo'] as const)
      for (const f of segmentar(filtrarApuestas(datos, cs), seg)) {
        const p: PeticionDetalle = { vista: 'seg', seg, clave: f.clave }
        for (const des of desglosesPara(p)) {
          const t: FilaSegmento[] = desglosar(datos, cs, p, des).dinero!
          assert.deepEqual(t.flatMap((x) => x.ids).sort(), [...f.ids].sort(), `${seg} ${f.etiqueta} por ${des}`)
          assert.equal(t.reduce((x, y) => x + y.beneficio, 0), f.beneficio)
          for (const x of t) assert.equal(metricas(datos.filter((a) => x.ids.includes(a.id))).beneficio, x.beneficio, 'cifra = su lista')
          assert.ok(t.every((x) => x.muestraPequena === x.n < 10))
        }
      }
})

test('LaLiga por mercado: dinero solo con apuestas enteras; acierto por selección también con combinadas', () => {
  const p: PeticionDetalle = { vista: 'seg', seg: 'liga', clave: LIGA }
  const t = desglosar(datos, [], p, 'mercado')
  assert.deepEqual(Object.fromEntries(t.dinero!.map((f) => [f.etiqueta, [f.n, f.beneficio]])), { 'Remates a puerta': [2, -200], 'Córners': [1, 500], Varios: [1, 2000] })
  const rem = t.aciertos!.find((f) => f.etiqueta === 'Remates a puerta')!
  assert.deepEqual([rem.verdes, rem.rojas, rem.n], [3, 1, 4], 'a001, a002, a004 y a005 (no la de Serie A)')
  assert.deepEqual([...rem.ids].sort(), ['a001', 'a002', 'a004', 'a005'])
  assert.equal(desglosar(datos, [], p, 'cuota').aciertos, null, 'en cuota, directo y promoción no hace falta')
})

test('desglosar una fila de aciertos: sin dinero, y sus selecciones suman las de la fila', () => {
  const p: PeticionDetalle = { vista: 'aciertos', por: 'liga', clave: LIGA, color: 'todas' }
  const fila = detalle(datos, p)!
  for (const des of desglosesPara(p)) {
    const t = desglosar(datos, [], p, des)
    assert.equal(t.dinero, null)
    assert.equal(t.aciertos!.reduce((x, f) => x + f.n, 0), fila.n, des)
  }
  const m: PeticionDetalle = { vista: 'aciertos', por: 'mercado', clave: 'remates a puerta', color: 'todas', tipo: 'combinada' }
  assert.equal(desglosar(datos, [], m, 'liga').aciertos!.reduce((x, f) => x + f.n, 0), detalle(datos, m)!.n, 'respeta el tipo')
  assert.ok(!desglosesPara(m).includes('mercado') && !desglosesPara(m).includes('familia'))
  assert.deepEqual(desglosesPara(null), [...DESGLOSES])
})

test('direcciones: filtros, desplegable y cruce van y vuelven; Gráficas no recibe los filtros', () => {
  const sp = { periodo: 'mes', seg: 'liga', ac: 'liga', acab: '1', fliga: LIGA, fdirecto: DIRECTO, bsem: '-1' }
  const base = enlaceDetalleSegmento(sp, 'mercado', 'córners & más')
  const u = new URL(enlaceCruce(base, { des: 'liga', clave: 'fútbol · a&b', cv: 'sel' }), 'http://x').searchParams
  assert.deepEqual(leerFiltros((k) => u.get(k) ?? ''), [{ seg: 'liga', clave: LIGA }, { seg: 'directo', clave: DIRECTO }])
  assert.deepEqual(leerDesglose(u), { des: 'liga', cruce: { des: 'liga', clave: 'fútbol · a&b', cv: 'sel' } })
  for (const p of [u, Object.fromEntries(u)]) {
    const v = vueltaDetalle(p)
    assert.equal(v.texto, '← Desglose')
    const q = new URL(v.href, 'http://x').searchParams
    assert.equal(q.get('des'), 'liga')
    assert.equal(q.get('clave'), 'córners & más')
    assert.ok(!q.has('cruce') && !q.has('cv'))
    const fin = new URL(vueltaDetalle(q).href, 'http://x')
    assert.equal(fin.pathname, '/analisis')
    assert.equal(fin.searchParams.get('acab'), '1')
    assert.equal(fin.searchParams.get('fliga'), LIGA)
    assert.ok(!fin.searchParams.has('des'))
  }
  assert.ok(enlaceAnalisis(sp).includes('acab=1'))
  for (const e of [enlaceDetalleAcierto(sp, 'liga', 'x'), enlaceDetalleDia(sp, '2026-11-01')]) assert.ok(e.includes('fdirecto='), 'se conservan para volver')
  assert.ok(!enlaceDetalleGraficas(sp, 'liga', 'x', '/graficas').includes('fliga'))
  assert.deepEqual(leerDesglose({ des: 'inventado', cruce: 'x' }), { des: null, cruce: null })
  assert.deepEqual(leerFiltros(() => 'x'.repeat(301)), [])
  assert.equal(rutaVueltaSegura('/ia?id=1'), '/ia?id=1')
  for (const malo of ['/iax', '/ia@evil.com', '//ia', '/ia\\x']) assert.equal(rutaVueltaSegura(malo), '/apuestas')
})
