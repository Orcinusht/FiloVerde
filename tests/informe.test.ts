// Pruebas del INFORME CON IA: paquete de datos (totales = Análisis en "Todo", sin ids ni emails),
// estadística, familias de mercado, medidas de tiempo (ráfagas, tras una pérdida, cambio de hora de
// marzo y octubre, mismo instante de registro), comprobación de cifras y el flujo completo con una
// API de Anthropic SIMULADA (pocas apuestas, una sola, datos vacíos, error de la API, informe a
// medias, límite diario, doble toque, reintento único y coste de cada intento).
// Ejecutar:  npm test

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resumen, porcentaje, type ApuestaAnalisis } from '../src/lib/analisis/calculos.ts'
import { benjaminiHochberg, fuerza, wilson, yieldConError } from '../src/lib/informe/estadistica.ts'
import { familiaDe, esDeJugador, SIN_FAMILIA } from '../src/lib/informe/familias.ts'
import { auditarRegistro, calcularTiempos, type ApuestaTiempo } from '../src/lib/informe/tiempos.ts'
import { construirPaquete, eurosSigno, paraIA, type ApuestaInforme } from '../src/lib/informe/paquete.ts'
import { limpiarInforme, problemaDeFrase, trozos, type InformeIA } from '../src/lib/informe/esquema.ts'
import { INSTRUCCIONES, VERSION_PROMPT, peticionLote } from '../src/lib/informe/prompt.ts'
import { avanzarInforme, crearInforme, MENSAJES, type Almacen, type FilaInforme, type Lotes, type ResultadoLote } from '../src/lib/informe/servicio.ts'

// ---------- Datos de prueba ----------
let sec = 0
type Sel = ApuestaInforme['selecciones'][number]
const sel = (x: Partial<Sel> = {}): Sel => ({
  deporte: 'Fútbol',
  liga: 'LaLiga',
  mercado: 'Jugador - Remates a puerta',
  estado: 'ganada',
  evento: 'Betis - Sevilla',
  orden: 0,
  pronostico: 'Isco más de 0,5',
  evento_fecha: '2026-11-08',
  evento_hora: '18:00',
  ...x,
})
function ap(x: Partial<ApuestaInforme> = {}): ApuestaInforme {
  sec++
  return {
    id: `00000000-0000-4000-8000-${String(sec).padStart(12, '0')}`,
    fecha: '2026-11-08T17:00:00.000Z',
    created_at: '2026-11-08T21:00:00.000Z',
    tipo: 'simple',
    estado: 'ganada',
    importe: 1000,
    divisa: 'EUR',
    cuota_total: 2,
    resultado_economico: 1000,
    casa: 'bet365',
    estrategia: null,
    deporte: 'Fútbol',
    en_directo: false,
    viendo_partido: false,
    precipitada: false,
    promo_tipo: null,
    recuperar_perdidas: false,
    selecciones: [sel()],
    ...x,
  }
}
// Un historial variado de 80 apuestas (días, horas, tipos, mercados, resultados, crédito, directo…).
function historial(n = 80): ApuestaInforme[] {
  return Array.from({ length: n }, (_, i) => {
    const dia = `2026-11-${String(1 + (i % 25)).padStart(2, '0')}`
    const hora = `${String(13 + (i % 9)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`
    const gana = i % 3 === 0
    const tipo = i % 5 === 0 ? 'mismo_partido' : i % 7 === 0 ? 'combinada' : 'simple'
    const credito = i === 11
    return ap({
      fecha: `${dia}T${hora}:00.000Z`,
      created_at: `${dia}T22:${String(i % 60).padStart(2, '0')}:00.000Z`,
      tipo,
      estado: i === 4 ? 'cash_out' : gana ? 'ganada' : 'perdida',
      importe: 500 + (i % 4) * 500,
      cuota_total: 1.4 + (i % 9) * 0.3,
      resultado_economico: credito ? 0 : i === 4 ? 200 : gana ? 800 : -(500 + (i % 4) * 500),
      promo_tipo: credito ? 'credito' : null,
      en_directo: i % 4 === 0,
      viendo_partido: i % 8 === 0,
      precipitada: i % 10 === 0,
      selecciones: [
        sel({ evento_fecha: dia, evento_hora: hora, mercado: i % 3 === 1 ? 'Resultado final' : 'Jugador - Remates a puerta', liga: i % 6 === 0 ? 'Premier League' : 'LaLiga' }),
        ...(tipo !== 'simple' ? [sel({ evento_fecha: dia, evento_hora: hora, mercado: 'Córners', orden: 1 })] : []),
      ],
    })
  })
}

// ---------- Paquete: totales = Análisis en "Todo" ----------

test('los totales del paquete coinciden EXACTAMENTE con Análisis en "Todo" (con crédito, cash out, anuladas y pendientes)', () => {
  const datos = [...historial(), ap({ estado: 'anulada', resultado_economico: 0 }), ap({ estado: 'pendiente', resultado_economico: null }), ap({ estado: 'ganada', resultado_economico: null })]
  const p = construirPaquete(datos)
  const r = resumen(datos as unknown as ApuestaAnalisis[])
  assert.equal(p.n, r.n)
  assert.equal(p.cifras['t.n'], String(r.n))
  assert.equal(p.cifras['t.beneficio'], eurosSigno(r.beneficio))
  assert.equal(p.cifras['t.yield'], porcentaje(r.yield))
  assert.equal(p.cifras['t.acierto'], porcentaje(r.acierto))
  assert.equal(p.cifras['t.n_credito'], '1')
  assert.equal(p.instantanea.beneficio, r.beneficio)
})

test('el paquete que ve la IA no lleva ids, emails ni nombres de usuario', () => {
  const datos = historial(30)
  const txt = paraIA(construirPaquete(datos))
  for (const a of datos) assert.ok(!txt.includes(a.id), 'sin ids de apuesta')
  assert.ok(!/@|user_id|email/i.test(txt))
  assert.match(txt, /"tabla":"clave\|fecha/)
  assert.match(txt, /A1\|/)
})

test('Estrategia sin datos: se avisa en vez de analizarla; grupos con fuerza calculada por el código', () => {
  const p = construirPaquete(historial())
  assert.ok(p.avisos.some((a) => a.startsWith('Estrategia: ninguna apuesta')))
  assert.ok(!p.grupos.some((g) => g.ref.startsWith('g.estrategia.')))
  for (const g of p.grupos) assert.equal(p.cifras[`${g.ref}.fuerza`], g.fuerza)
  assert.ok(p.grupos.some((g) => g.ref.startsWith('x.tipo_familia.')), 'cruce tipo × familia')
  assert.ok('f.sin_familia_pct' in p.cifras)
})

test('una sola apuesta y datos vacíos', () => {
  const uno = construirPaquete([ap()])
  assert.equal(uno.n, 1)
  assert.equal(uno.cifras['t.n'], '1')
  assert.equal(uno.grupos.length, 0, 'con 1 apuesta no hay grupos')
  const vacio = construirPaquete([])
  assert.equal(vacio.n, 0)
  assert.equal(vacio.cifras['t.yield'], '—')
})

// ---------- Estadística ----------

test('estadística: Wilson, yield con error, Benjamini-Hochberg y fuerza con reglas fijas', () => {
  const w = wilson(50, 100)!
  assert.ok(Math.abs(w[0] - 0.4038) < 0.001 && Math.abs(w[1] - 0.5962) < 0.001)
  assert.equal(wilson(0, 0), null)
  const y = yieldConError([
    { importe: 100, resultado: 100 },
    { importe: 100, resultado: -100 },
  ])!
  assert.equal(y.y, 0)
  assert.ok(y.se! > 0)
  assert.deepEqual(benjaminiHochberg([0.01, null, 0.04, 0.03]).map((q) => (q == null ? null : Math.round(q * 1000) / 1000)), [0.03, null, 0.04, 0.04])
  assert.equal(fuerza(40, 0.001, 0.01), 'solida')
  assert.equal(fuerza(20, 0.001, 0.01), 'indicio', 'sólida necesita n ≥ 30')
  assert.equal(fuerza(14, 0.001, 0.01), 'anecdota')
  assert.equal(fuerza(100, 0.3, 0.6), 'anecdota')
})

test('familias de mercado por palabras clave (con tus textos reales)', () => {
  assert.equal(familiaDe('Jugador - Remates a puerta'), 'Remates a puerta')
  assert.equal(familiaDe('Jugador - Remates'), 'Remates')
  assert.equal(familiaDe('Ambos equipos anotarán'), 'Ambos marcan')
  assert.equal(familiaDe('Ambos equipos recibirán una tarjeta'), 'Tarjetas')
  assert.equal(familiaDe('Jugador - Recibirá falta - Otras opciones'), 'Faltas')
  assert.equal(familiaDe('Equipo local - Total de goles'), 'Goles (totales y por equipo)')
  assert.equal(familiaDe('Ganador del encuentro'), 'Resultado')
  assert.equal(familiaDe('Algo rarísimo'), SIN_FAMILIA)
  assert.ok(esDeJugador('Jugador - Remates a puerta') && !esDeJugador('Resultado final'))
})

// ---------- Tiempos ----------

const t = (clave: string, x: Partial<ApuestaTiempo> & { dia?: string; hora?: string; deporte?: string }): ApuestaTiempo => ({
  clave,
  fecha: x.fecha ?? `${x.dia ?? '2026-11-08'}T12:00:00Z`,
  created_at: x.created_at ?? '2026-11-09T10:00:00Z',
  en_directo: x.en_directo ?? false,
  resultado: x.resultado ?? -100,
  selecciones: x.selecciones ?? [{ deporte: x.deporte ?? 'Fútbol', evento_fecha: x.dia ?? '2026-11-08', evento_hora: x.hora ?? '14:00' }],
})

test('tiempos: tras una pérdida (probable si en directo, posible si pre-partido), orden en el día y racha previa', () => {
  const ts = calcularTiempos([
    t('A1', { hora: '12:00', resultado: -100 }), // acaba ~13:55
    t('A2', { hora: '14:00', resultado: -100 }), // empieza después: tras pérdida (pre-partido → posible)
    t('A3', { hora: '16:15', resultado: 200, en_directo: true }), // tras la de las 14:00 (acaba ~15:55): probable
    t('A4', { hora: '23:30', resultado: 50 }), // más de 4 h después de la última: no
  ])
  assert.deepEqual(ts.map((x) => x.trasPerdida), [null, 'posible', 'probable', null])
  assert.deepEqual(ts.map((x) => x.ordenEnDia), [1, 2, 3, 4])
  assert.deepEqual(ts[2].anteriores, ['P', 'P'])
  assert.equal(ts[2].rachaPrevia, -2)
  assert.equal(ts[3].rachaPrevia, 1)
  assert.equal(ts[0].franja, 'Mañana (antes de 14:00)')
  assert.equal(ts[3].franja, 'Noche (21:00 o más)')
})

test('tiempos: ráfagas de partidos a la vez (±15 min) y apuestas del día', () => {
  const ts = calcularTiempos([t('A1', { hora: '21:00' }), t('A2', { hora: '21:10' }), t('A3', { hora: '21:15' }), t('A4', { hora: '21:40' })])
  assert.deepEqual(ts.map((x) => x.simultaneas), [2, 2, 2, 0])
  assert.ok(ts.every((x) => x.apuestasDia === 4))
})

test('tiempos: cambio de hora de marzo (02:30 no existe) y de octubre, en su día de España', () => {
  const marzo = calcularTiempos([t('A1', { dia: '2026-03-29', hora: '02:30' }), t('A2', { dia: '2026-03-29', hora: '01:30' })])
  assert.equal(marzo[0].dia, '2026-03-29')
  assert.equal(marzo[0].horaUltimo, '03:30', 'la hora inexistente pasa a la siguiente válida')
  assert.equal(marzo[1].inicioPrimero, '2026-03-29T00:30:00.000Z')
  // 25 de octubre de 2026: a las 03:00 vuelven a ser las 02:00. Un partido a las 01:00 acaba (fútbol,
  // 1 h 55 min) a las 01:55 de hora de verano = 23:55 UTC.
  const oct = calcularTiempos([t('A1', { dia: '2026-10-25', hora: '01:00' }), t('A2', { dia: '2026-10-25', hora: '23:30' })])
  assert.equal(oct[0].inicioPrimero, '2026-10-24T23:00:00.000Z')
  assert.equal(oct[0].finEstimado, '2026-10-25T00:55:00.000Z')
  assert.equal(oct[1].dia, '2026-10-25')
  assert.equal(oct[1].inicioPrimero, '2026-10-25T22:30:00.000Z', 'ya en hora de invierno (UTC+1)')
})

test('auditoría de registro: mismo instante, tandas y horas tras el partido', () => {
  const datos = [
    t('A1', { hora: '18:00', created_at: '2026-11-08T21:00:10Z' }),
    t('A2', { hora: '18:00', created_at: '2026-11-08T21:00:40Z' }), // mismo minuto
    t('A3', { hora: '18:00', created_at: '2026-11-08T21:05:00Z' }), // misma tanda
    t('A4', { hora: '20:00', created_at: '2026-11-08T18:30:00Z' }), // antes del inicio
  ]
  const a = auditarRegistro(datos, calcularTiempos(datos))
  assert.equal(a.comparteMinuto, 2)
  assert.equal(a.tandas, 2)
  assert.equal(a.mayorTanda, 3)
  assert.equal(a.antesDelInicio, 1)
  assert.equal(a.medianaHorasTrasInicio, 4)
})

// ---------- Cifras: referencias y frases ----------

const cifras = { 't.yield': '-5,0 %', 't.n': '80', 'g.tipo.combinada.n': '12' }
const mapa = { A3: 'id-3' }
const informe = (x: Partial<InformeIA> = {}): InformeIA => ({
  resumen: ['Tu yield es {t.yield} en {t.n} apuestas.', 'Ganas 25 euros al mes.'],
  diagnostico: { texto: 'Mira la apuesta [A3]. Y la [A99].', compatible_con_azar: 'si' },
  funciona: [],
  no_funciona: [{ titulo: 'Combinadas', texto: 'Pierden {t.yield}.', evidencia: 'indicio', n_ref: 'g.tipo.combinada.n' }],
  patrones: [{ titulo: 'Inventado', texto: 'x', evidencia: 'solida', n_ref: 'g.no.existe.n' }],
  tiempos: { aviso_registro: 'Registras horas después.', hallazgos: [], precipitacion_probable: 'Nada {x.y}.', que_mejoraria: 'Registrar al apostar.' },
  reglas: [{ regla: 'Para tras dos pérdidas', dato: 'Con {t.n} apuestas.', revisar_tras_apuestas: 5000 }],
  experimentos: [],
  limitaciones: [],
  cambios_desde_anterior: null,
  ...x,
})

test('se quitan (y se cuentan) las frases con cifras sin referencia o referencias que no existen', () => {
  assert.equal(problemaDeFrase('Tu yield es {t.yield}.', cifras, mapa), null)
  assert.equal(problemaDeFrase('Ganas 25 euros.', cifras, mapa), 'cifra')
  assert.equal(problemaDeFrase('Mira {no.existe}.', cifras, mapa), 'referencia')
  assert.equal(problemaDeFrase('Mira [A99].', cifras, mapa), 'referencia')
  const { informe: l, limpieza } = limpiarInforme(informe(), cifras, mapa)
  assert.deepEqual(l.resumen, ['Tu yield es {t.yield} en {t.n} apuestas.'])
  assert.equal(l.diagnostico.texto, 'Mira la apuesta [A3].')
  assert.equal(l.patrones.length, 0, 'hallazgo con n_ref inexistente: fuera')
  assert.equal(l.no_funciona.length, 1)
  assert.equal(l.tiempos.precipitacion_probable, '')
  assert.equal(l.reglas[0].revisar_tras_apuestas, 1000, 'plazo recortado a 1000')
  assert.equal(limpieza.quitadas, 4)
  assert.deepEqual(limpieza.motivos, { referencia: 3, cifra: 1 })
})

test('la IA no puede subir la fuerza que calculó el código (sí bajarla)', () => {
  const c = { ...cifras, 'g.tipo.combinada.fuerza': 'indicio', 'g.x.n': '40', 'g.x.fuerza': 'solida' }
  const { informe: l } = limpiarInforme(
    informe({
      no_funciona: [
        { titulo: 'Combinadas', texto: 'Pierden.', evidencia: 'solida', n_ref: 'g.tipo.combinada.n' },
        { titulo: 'Otro', texto: 'Algo.', evidencia: 'anecdota', n_ref: 'g.x.n' },
      ],
      patrones: [],
    }),
    c,
    mapa,
  )
  assert.deepEqual(l.no_funciona.map((h) => h.evidencia), ['indicio', 'anecdota'])
})

test('al mostrar: cada referencia se cambia por su cifra y [A3] por un enlace a la apuesta', () => {
  assert.deepEqual(trozos('Yield {t.yield}, ver [A3].', cifras, mapa), [
    { tipo: 'texto', valor: 'Yield ' },
    { tipo: 'cifra', valor: '-5,0 %' },
    { tipo: 'texto', valor: ', ver ' },
    { tipo: 'apuesta', clave: 'A3', id: 'id-3' },
    { tipo: 'texto', valor: '.' },
  ])
})

test('instrucciones: versionadas, sin pronósticos ni importes óptimos, cifras solo por referencia', () => {
  assert.equal(VERSION_PROMPT, 1)
  assert.match(INSTRUCCIONES, /No das pronósticos/)
  assert.match(INSTRUCCIONES, /No propones importes "óptimos"/)
  assert.match(INSTRUCCIONES, /NO escribas ningún número con dígitos/)
  assert.match(INSTRUCCIONES, /No inventes teléfonos/)
  const p = peticionLote({ id: 'x', modelo: 'claude-opus-5-5', paquete: construirPaquete(historial(20)) })
  assert.equal(p.params.model, 'claude-opus-5-5')
  assert.equal(p.params.output_config.format.type, 'json_schema')
  assert.ok(!('fallbacks' in p.params), 'la API de lotes no admite fallbacks')
})

// ---------- Flujo completo con una API de Anthropic simulada ----------

function almacenFalso() {
  const filas = new Map<string, FilaInforme>()
  let sigue = 0
  let hoy = 0
  const a: Almacen & { filas: Map<string, FilaInforme> } = {
    filas,
    async insertar(f) {
      if ([...filas.values()].some((x) => x.estado === 'generando')) return { error: 'generando' }
      if (hoy >= 3) return { error: 'limite_diario' }
      hoy++
      const id = `inf-${++sigue}`
      filas.set(id, {
        id,
        created_at: new Date().toISOString(),
        estado: 'generando',
        borrado: false,
        lote_id: null,
        intentos: 1,
        intentos_detalle: [],
        tokens_entrada: 0,
        tokens_salida: 0,
        coste_usd: null,
        contenido: null,
        error: null,
        ...f,
      })
      return { id }
    },
    async leer(id) {
      const f = filas.get(id)
      // Como Supabase: los numéricos pueden llegar como texto.
      return f ? (structuredClone({ ...f, coste_usd: f.coste_usd == null ? null : String(f.coste_usd) }) as unknown as FilaInforme) : null
    },
    async actualizarSi(id, lote, cambios) {
      const f = filas.get(id)
      if (!f || f.estado !== 'generando' || f.lote_id !== lote) return false
      filas.set(id, { ...f, ...cambios })
      return true
    },
    async ultimaInstantanea() {
      const l = [...filas.values()].filter((x) => x.estado === 'listo' && !x.borrado).at(-1)
      return l?.cifras?.instantanea ?? null
    },
  }
  return a
}

const uso = { entrada: 30000, salida: 9000, cacheEscritos: 0, cacheLeidos: 0 }
const bueno = (refN = 't.n') =>
  JSON.stringify({
    ...informe({ resumen: [`Tienes {${refN}} apuestas con un yield de {t.yield}.`], diagnostico: { texto: 'Compatible con el azar.', compatible_con_azar: 'si' } }),
    patrones: [],
  })
function lotesFalsos(respuestas: (ResultadoLote | 'falla')[]) {
  const creados: { id: string; aviso: boolean }[] = []
  const l: Lotes & { creados: typeof creados } = {
    creados,
    async crear(p) {
      if (respuestas[0] === 'falla') {
        respuestas.shift()
        throw new Error('Anthropic caído')
      }
      const id = `msgbatch_${creados.length + 1}`
      creados.push({ id, aviso: p.params.messages[0].content.length === 3 })
      return id
    },
    async consultar() {
      const r = respuestas.shift()
      return r && r !== 'falla' ? r : { tipo: 'en_curso' }
    },
  }
  return l
}
const coste = (_: string, u: typeof uso) => (u.entrada * 4 + u.salida * 20) / 1e6

test('flujo: crear → en curso → listo, con coste guardado; nadie cobra dos veces si se consulta a la vez', async () => {
  const almacen = almacenFalso()
  const lotes = lotesFalsos([{ tipo: 'en_curso' }, { tipo: 'ok', modelo: 'claude-opus-5-5', texto: bueno(), stop: 'end_turn', uso }, { tipo: 'ok', modelo: 'claude-opus-5-5', texto: bueno(), stop: 'end_turn', uso }])
  const c = await crearInforme({ apuestas: historial(), modelo: 'claude-opus-5-5', almacen, lotes })
  assert.ok(c.ok)
  const id = (c as { id: string }).id
  assert.equal((await avanzarInforme({ id, almacen, lotes, coste }))!.estado, 'generando')
  const [x, y] = await Promise.all([avanzarInforme({ id, almacen, lotes, coste }), avanzarInforme({ id, almacen, lotes, coste })])
  assert.equal(x!.estado, 'listo')
  assert.equal(y!.estado, 'listo')
  const f = almacen.filas.get(id)!
  assert.equal(f.intentos_detalle.length, 1, 'un solo intento guardado')
  assert.equal(f.coste_usd, coste('', uso))
  assert.equal(lotes.creados.length, 1, 'un solo lote')
  assert.equal(f.contenido!.informe.resumen[0], 'Tienes {t.n} apuestas con un yield de {t.yield}.')
})

test('flujo: datos vacíos, doble toque y límite diario', async () => {
  const almacen = almacenFalso()
  const lotes = lotesFalsos([])
  assert.deepEqual(await crearInforme({ apuestas: [], modelo: 'm', almacen, lotes }), { ok: false, error: MENSAJES.sin_apuestas })
  assert.ok((await crearInforme({ apuestas: [ap()], modelo: 'm', almacen, lotes })).ok, 'una sola apuesta: se permite')
  assert.deepEqual(await crearInforme({ apuestas: [ap()], modelo: 'm', almacen, lotes }), { ok: false, error: MENSAJES.generando })
  for (const f of almacen.filas.values()) f.estado = 'listo'
  await crearInforme({ apuestas: [ap()], modelo: 'm', almacen, lotes })
  for (const f of almacen.filas.values()) f.estado = 'listo'
  await crearInforme({ apuestas: [ap()], modelo: 'm', almacen, lotes })
  for (const f of almacen.filas.values()) f.estado = 'listo'
  assert.deepEqual(await crearInforme({ apuestas: [ap()], modelo: 'm', almacen, lotes }), { ok: false, error: MENSAJES.limite_diario })
})

test('flujo: error de la API al crear el lote → el informe queda en error y sin coste', async () => {
  const almacen = almacenFalso()
  await assert.rejects(crearInforme({ apuestas: historial(10), modelo: 'm', almacen, lotes: lotesFalsos(['falla']) }))
  const f = [...almacen.filas.values()][0]
  assert.equal(f.estado, 'error')
  assert.equal(f.coste_usd, null)
})

test('flujo: informe a medias (cortado) → UN reintento automático; el coste de los dos intentos se suma', async () => {
  const almacen = almacenFalso()
  const lotes = lotesFalsos([
    { tipo: 'ok', modelo: 'claude-opus-5-5', texto: '{"resumen": ["a', stop: 'max_tokens', uso },
    { tipo: 'ok', modelo: 'claude-opus-5-5', texto: bueno(), stop: 'end_turn', uso },
  ])
  const { id } = (await crearInforme({ apuestas: historial(), modelo: 'claude-opus-5-5', almacen, lotes })) as { id: string }
  let f = await avanzarInforme({ id, almacen, lotes, coste })
  assert.equal(f!.estado, 'generando')
  assert.equal(f!.intentos, 2)
  f = await avanzarInforme({ id, almacen, lotes, coste })
  assert.equal(f!.estado, 'listo')
  assert.equal(f!.intentos_detalle.length, 2)
  assert.deepEqual(f!.intentos_detalle.map((x) => x.resultado), ['incompleto', 'ok'])
  assert.equal(Number(f!.coste_usd), 2 * coste('', uso))
  assert.equal(lotes.creados.length, 2)
})

test('flujo: cortado dos veces → error claro (sin un tercer intento) y con el coste pagado', async () => {
  const almacen = almacenFalso()
  const corto: ResultadoLote = { tipo: 'ok', modelo: 'm', texto: null, stop: 'max_tokens', uso }
  const lotes = lotesFalsos([corto, corto])
  const { id } = (await crearInforme({ apuestas: historial(), modelo: 'm', almacen, lotes })) as { id: string }
  await avanzarInforme({ id, almacen, lotes, coste })
  const f = await avanzarInforme({ id, almacen, lotes, coste })
  assert.equal(f!.estado, 'error')
  assert.match(f!.error!, /cortado/)
  assert.equal(lotes.creados.length, 2)
  assert.equal(Number(f!.coste_usd), 2 * coste('', uso))
})

test('flujo: muchas frases con cifras no comprobables → un reintento con aviso; si vuelve a pasar, se guarda marcando lo quitado', async () => {
  const almacen = almacenFalso()
  const malo = JSON.stringify(informe({ resumen: ['Ganas 1.', 'Pierdes 2.', 'Haces 3.', 'Y 4.', 'Bien {t.n}.'] }))
  const lotes = lotesFalsos([
    { tipo: 'ok', modelo: 'm', texto: malo, stop: 'end_turn', uso },
    { tipo: 'ok', modelo: 'm', texto: malo, stop: 'end_turn', uso },
  ])
  const { id } = (await crearInforme({ apuestas: historial(), modelo: 'm', almacen, lotes })) as { id: string }
  await avanzarInforme({ id, almacen, lotes, coste })
  assert.equal(lotes.creados.length, 2)
  assert.ok(lotes.creados[1].aviso, 'el reintento lleva el aviso de las cifras')
  const f = await avanzarInforme({ id, almacen, lotes, coste })
  assert.equal(f!.estado, 'listo')
  assert.ok(f!.contenido!.limpieza.quitadas >= 4)
  assert.deepEqual(f!.contenido!.informe.resumen, ['Bien {t.n}.'])
})

test('flujo: error del lote no reintentable → error; el siguiente informe compara con el último listo', async () => {
  const almacen = almacenFalso()
  const lotes = lotesFalsos([
    { tipo: 'ok', modelo: 'm', texto: bueno(), stop: 'end_turn', uso },
    { tipo: 'error', reintentable: false, detalle: 'invalid_request_error' },
  ])
  const a = (await crearInforme({ apuestas: historial(60), modelo: 'm', almacen, lotes })) as { id: string }
  await avanzarInforme({ id: a.id, almacen, lotes, coste })
  const b = (await crearInforme({ apuestas: historial(80), modelo: 'm', almacen, lotes })) as { id: string }
  const fb = almacen.filas.get(b.id)!
  assert.ok(fb.cifras!.valores['cambio.n_nuevas'], 'trae "qué ha cambiado"')
  const f = await avanzarInforme({ id: b.id, almacen, lotes, coste })
  assert.equal(f!.estado, 'error')
  assert.equal(f!.coste_usd, null)
})

test('flujo: un informe que lleva más de 25 h en cola se cierra con error', async () => {
  const almacen = almacenFalso()
  const lotes = lotesFalsos([{ tipo: 'en_curso' }])
  const { id } = (await crearInforme({ apuestas: historial(10), modelo: 'm', almacen, lotes })) as { id: string }
  const f = await avanzarInforme({ id, almacen, lotes, coste, ahora: new Date(Date.now() + 26 * 3600_000) })
  assert.equal(f!.estado, 'error')
  assert.match(f!.error!, /24 h/)
})
