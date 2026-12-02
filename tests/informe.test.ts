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
import { MAX_MERCADO, construirPaquete, eurosSigno, frase, fuerzaDeTexto, paraIA, type ApuestaInforme } from '../src/lib/informe/paquete.ts'
import { limpiarInforme, problemaDeFrase, trozos, type InformeIA } from '../src/lib/informe/esquema.ts'
import { INSTRUCCIONES, VERSION_PROMPT, peticionLote } from '../src/lib/informe/prompt.ts'
import { avanzarInforme, crearInforme, interpretar, MAX_FRAGMENTO, MENSAJES, sinFragmentos, type Almacen, type FilaInforme, type Lotes, type ResultadoLote } from '../src/lib/informe/servicio.ts'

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
  for (const g of p.grupos) assert.equal(fuerzaDeTexto(p.cifras[`${g.ref}.fuerza`]), g.fuerza)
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

const cifras = { 't.yield': '-5,0 %', 't.n': '80', 'g.tipo.combinada.n': '12', 'g.tipo.combinada.signo': 'en contra', 'g.tipo.combinada.fuerza': 'indicio' }
const mapa = { A3: 'id-3' }
const informe = (x: Partial<InformeIA> = {}): InformeIA => ({
  resumen: ['Tu yield es {t.yield} en {t.n} apuestas.', 'Ganas 25 euros al mes.'],
  diagnostico: { texto: 'Mira la apuesta [A3]. Y la [A99].', compatible_con_azar: 'si' },
  funciona: [],
  no_funciona: [{ titulo: 'Combinadas', texto: 'Pierden {t.yield} frente al resto de tus apuestas.', evidencia: 'indicio', n_ref: 'g.tipo.combinada.n' }],
  patrones: [{ titulo: 'Inventado', texto: 'x', evidencia: 'solida', n_ref: 'g.no.existe.n' }],
  tiempos: { aviso_registro: 'Registras horas después.', hallazgos: [], precipitacion_probable: 'Nada {x.y}.', que_mejoraria: 'Registrar al apostar.' },
  reglas: [{ regla: 'Para tras dos pérdidas', dato: 'Con {t.n} apuestas.', n_ref: 't.n', ambito: 'conducta', revisar_tras_apuestas: 5000 }],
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
  assert.deepEqual(limpieza.motivos, { referencia: 3, cifra: 1, vacio: 0, sin_evidencia: 0, a_limitaciones: 0 })
})

test('la IA no puede subir la fuerza que calculó el código (sí bajarla)', () => {
  const c = { ...cifras, 'g.tipo.combinada.fuerza': 'indicio', 'g.x.n': '40', 'g.x.fuerza': 'sólida', 'g.x.signo': 'en contra' }
  const { informe: l } = limpiarInforme(
    informe({
      no_funciona: [
        { titulo: 'Combinadas', texto: 'Pierden más que el resto de tus apuestas.', evidencia: 'solida', n_ref: 'g.tipo.combinada.n' },
        { titulo: 'Otro', texto: 'Algo pasa con este grupo concreto.', evidencia: 'anecdota', n_ref: 'g.x.n' },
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
  assert.equal(VERSION_PROMPT, 2)
  assert.match(INSTRUCCIONES, /No das pronósticos/)
  assert.match(INSTRUCCIONES, /No propones importes "óptimos"/)
  assert.match(INSTRUCCIONES, /NO escribas ningún número con dígitos/)
  assert.match(INSTRUCCIONES, /No inventes teléfonos/)
  const p = peticionLote({ id: 'x', modelo: 'claude-opus-5-5', paquete: construirPaquete(historial(20)) })
  assert.equal(p.params.model, 'claude-opus-5-5')
  assert.equal(p.params.output_config.format.type, 'json_schema')
  assert.ok(!('fallbacks' in p.params), 'la API de lotes no admite fallbacks')
})

// ---------- v2: pulido del informe (una prueba por punto) ----------

test('1. etiquetas en lenguaje natural: nunca el nombre interno de la agrupación', () => {
  assert.equal(frase('apuestas_dia', 'Días con 3-5 apuestas'), 'apuestas en días con 3 a 5 apuestas')
  assert.equal(frase('cuota', '1,51 – 2,00'), 'apuestas con cuota entre 1,51 y 2,00')
  assert.equal(frase('cuota', 'Hasta 1,50'), 'apuestas con cuota de hasta 1,50')
  assert.equal(frase('orden_dia', '1.ª del día'), 'la primera apuesta de cada día')
  const p = construirPaquete(historial())
  const internos = /Apuestas ese día|Cuota total|Orden dentro del día|Tipo de apuesta|Número de selecciones|Contiene una selección|Mercados de jugador|^Directo:|:\s/
  const etiquetas = Object.entries(p.cifras).filter(([k]) => /\.etiqueta(_resto)?$/.test(k))
  assert.ok(etiquetas.length > 20)
  for (const [k, v] of etiquetas) assert.ok(!internos.test(v), `${k} = "${v}"`)
  assert.ok(etiquetas.some(([, v]) => v === 'apuestas con cuota entre 1,51 y 2,00'))
  const ia = JSON.parse(paraIA(p))
  assert.ok(ia.grupos.every((g: Record<string, unknown>) => !('dimension' in g) && typeof g.etiqueta === 'string'))
  assert.match(INSTRUCCIONES, /Nunca escribas el nombre interno de una agrupación/)
})

test('2. hallazgos vacíos fuera; "sin casa anotada" va a Limitaciones, nunca como patrón', () => {
  const p = construirPaquete([...historial(40), ...Array.from({ length: 6 }, () => ap({ casa: null }))])
  assert.ok(!Object.keys(p.cifras).some((k) => k.startsWith('g.casa.sin')), 'no hay grupo "sin casa"')
  assert.equal(p.cifras['q.sin_casa.n'], '6')
  assert.ok(p.listas.calidad_de_datos.some((x) => x.ref === 'q.sin_casa.n'))
  const c = { ...p.cifras }
  const g = p.grupos[0].ref
  const { informe: l, limpieza } = limpiarInforme(
    informe({
      resumen: [],
      diagnostico: { texto: '', compatible_con_azar: 'si' },
      reglas: [],
      no_funciona: [],
      patrones: [
        { titulo: 'Casa sin anotar', texto: '', evidencia: 'anecdota', n_ref: 'q.sin_casa.n' },
        { titulo: 'Algo', texto: '(n)', evidencia: 'anecdota', n_ref: `${g}.n` },
        { titulo: '', texto: 'Explicación larga pero sin título alguno.', evidencia: 'anecdota', n_ref: `${g}.n` },
      ],
      limitaciones: [],
    }),
    c,
    p.mapa,
  )
  assert.equal(l.patrones.length, 0)
  assert.equal(limpieza.motivos.vacio, 2)
  assert.equal(limpieza.motivos.a_limitaciones, 1)
  assert.deepEqual(l.limitaciones, ['{q.sin_casa.n} {q.sin_casa.etiqueta}: complétalas para que el informe pueda compararlas.'])
})

test('3. la conclusión del azar es una frase completa (sin "sí"/"no" suelto)', () => {
  const p = construirPaquete(historial())
  assert.equal(p.cifras['az.compatible_azar'], undefined)
  assert.match(p.cifras['az.conclusion'], /^[A-ZÁÉÍÓÚ].*\.$/)
  assert.ok(!/^(sí|no)\b/i.test(p.cifras['az.conclusion']))
  for (const [k, v] of Object.entries(p.cifras)) assert.ok(!/^(sí|no) ?[(:]/.test(v), `${k} = "${v}"`)
  assert.match(INSTRUCCIONES, /\{az\.conclusion\} es una frase COMPLETA/)
})

test('4. el n de cada comparación es único: "N apuestas frente a M del resto" (y N + M = total)', () => {
  const p = construirPaquete(historial())
  const total = p.n
  for (const g of p.grupos.filter((x) => x.ref.startsWith('g.'))) {
    assert.equal(p.cifras[`${g.ref}.comparacion`], `${g.n} ${g.n === 1 ? 'apuesta' : 'apuestas'} frente a ${g.nResto} del resto`)
    assert.equal(g.n + g.nResto, total, g.ref)
  }
  const primera = p.grupos.find((x) => x.etiqueta === 'la primera apuesta de cada día')!
  const otra = p.grupos.find((x) => x.ref.startsWith('g.orden_dia.') && x !== primera)!
  assert.equal(primera.n + primera.nResto, otra.n + otra.nResto, 'misma base en las dos caras')
  assert.match(INSTRUCCIONES, /\{….comparacion\}/)
})

test('5. "Lo que funciona": solo grupos a favor con indicio o sólida; si no hay, queda vacía', () => {
  const c = {
    't.n': '80',
    'g.a.n': '40', 'g.a.signo': 'a favor', 'g.a.fuerza': 'indicio',
    'g.b.n': '40', 'g.b.signo': 'a favor', 'g.b.fuerza': 'anécdota',
    'g.c.n': '40', 'g.c.signo': 'sin diferencia', 'g.c.fuerza': 'sólida',
    'r.n': '80',
  }
  const hz = (n_ref: string) => ({ titulo: 'Algo', texto: 'Este grupo va mejor que el resto de tus apuestas.', evidencia: 'indicio' as const, n_ref })
  const { informe: l, limpieza } = limpiarInforme(informe({ funciona: [hz('g.a.n'), hz('g.b.n'), hz('g.c.n'), hz('r.n')], no_funciona: [hz('g.a.n')], patrones: [] }), c, {})
  assert.deepEqual(l.funciona.map((h) => h.n_ref), ['g.a.n'])
  assert.equal(l.no_funciona.length, 0, 'un grupo a favor no puede estar en "no funciona"')
  assert.equal(limpieza.motivos.sin_evidencia, 4)
  const vacio = limpiarInforme(informe({ funciona: [hz('g.b.n')], patrones: [] }), c, {}).informe
  assert.equal(vacio.funciona.length, 0)
})

test('6. reglas: con menos de 30 apuestas, las de conducta son hipótesis y van detrás de las de registro', () => {
  const regla = (ambito: 'registro' | 'conducta', n_ref = 'g.a.n') => ({ regla: `Regla de ${ambito}`, dato: 'Con {t.n} apuestas.', n_ref, ambito, revisar_tras_apuestas: 20 })
  const pocas = { 't.n': '8', 'g.a.n': '5', 'g.a.fuerza': 'sólida', 'r.n': '8' }
  const l1 = limpiarInforme(informe({ reglas: [regla('conducta'), regla('registro', 'r.n')], patrones: [] }), pocas, {}).informe
  assert.deepEqual(l1.reglas.map((r) => [r.ambito, r.tipo]), [['registro', 'regla'], ['conducta', 'hipotesis']])
  assert.equal(l1.reglas[1].revisar_tras_apuestas, 20, 'se mantiene "revisar tras N"')
  const muchas = { 't.n': '80', 'g.a.n': '40', 'g.a.fuerza': 'sólida', 'g.b.n': '5', 'g.b.fuerza': 'anécdota' }
  const l2 = limpiarInforme(informe({ reglas: [regla('conducta'), regla('conducta', 'g.b.n')], patrones: [] }), muchas, {}).informe
  assert.deepEqual(l2.reglas.map((r) => r.tipo), ['regla', 'hipotesis'])
  assert.match(INSTRUCCIONES, /HIPÓTESIS/)
})

test('7. [A1] lleva un descriptor puesto por el código (evento y día) que NO va a la IA', () => {
  const datos = [ap({ selecciones: [sel({ evento: 'Real Madrid - Barça', evento_fecha: '2026-11-05', evento_hora: '21:00' })] })]
  const p = construirPaquete(datos)
  assert.equal(p.descriptores.A1, 'Real Madrid - Barça · 5 nov')
  assert.ok(!paraIA(p).includes('Real Madrid'), 'el nombre del partido no se envía a la IA')
  const [, , apuesta] = trozos('Mira la [A1].', {}, p.mapa, p.descriptores) as { tipo: string; descriptor?: string }[]
  assert.equal(apuesta?.descriptor, undefined)
  const t = trozos('Mira [A1].', {}, p.mapa, p.descriptores)
  assert.deepEqual(t[1], { tipo: 'apuesta', clave: 'A1', id: datos[0].id, descriptor: 'Real Madrid - Barça · 5 nov' })
  const comb = construirPaquete([ap({ tipo: 'combinada', selecciones: [sel({ evento: 'A - B' }), sel({ evento: 'C - D', orden: 1 })] })])
  assert.equal(comb.descriptores.A1, 'A - B y 1 más · 8 nov')
})

test('8. el texto del mercado ya no se corta en la tabla (y el coste extra es pequeño)', () => {
  const largo = 'Jugador - Faltas concedidas - Otras opciones - Más de 1,5 en la primera parte'
  const p = construirPaquete([ap({ selecciones: [sel({ mercado: largo })] })])
  assert.ok(p.tabla.includes(largo), 'mercado completo')
  assert.ok(MAX_MERCADO >= 100)
  // Con tus mercados reales (≤ 45 caracteres) la tabla no crece: el límite solo evita cortar los largos.
  const normal = paraIA(construirPaquete(historial()))
  assert.ok(normal.length < 120_000)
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

test('diagnóstico: una respuesta con forma inesperada guarda el campo que falló y un fragmento; un solo reintento', async () => {
  // Falta "ambito" en una regla y "evidencia" tiene un valor que no existe.
  const roto = JSON.parse(bueno())
  delete roto.reglas[0].ambito
  roto.no_funciona[0].evidencia = 'muy fuerte'
  const largo = JSON.stringify({ ...roto, relleno: 'x'.repeat(3000) })
  const i = interpretar(largo, 'end_turn')
  assert.equal(i.ok, false)
  assert.match((i as { error: string }).error, /reglas\.0\.ambito: invalid_value/)
  assert.match((i as { error: string }).error, /no_funciona\.0\.evidencia: invalid_value/)
  assert.ok(!(i as { error: string }).error.includes('Pierden'), 'solo nombres de campos, sin texto')
  assert.equal((interpretar('{"resumen": [', 'end_turn') as { error: string }).error, 'json: no es JSON válido')
  assert.equal((interpretar(null, 'end_turn') as { error: string }).error, 'sin texto en la respuesta')

  const almacen = almacenFalso()
  const malo: ResultadoLote = { tipo: 'ok', modelo: 'm', texto: largo, stop: 'end_turn', uso }
  const lotes = lotesFalsos([malo, malo])
  const errores: unknown[] = []
  const original = console.error
  console.error = (...a: unknown[]) => errores.push(a)
  try {
    const { id } = (await crearInforme({ apuestas: historial(), modelo: 'm', almacen, lotes })) as { id: string }
    await avanzarInforme({ id, almacen, lotes, coste })
    const f = await avanzarInforme({ id, almacen, lotes, coste })
    assert.equal(f!.estado, 'error', 'mal dos veces: error, sin tercer intento')
    assert.equal(lotes.creados.length, 2)
    assert.equal(f!.intentos_detalle.length, 2)
    for (const x of f!.intentos_detalle) {
      assert.equal(x.resultado, 'forma')
      assert.match(x.error_validacion!, /reglas\.0\.ambito/)
      assert.equal(x.fragmento!.length, MAX_FRAGMENTO)
      assert.equal(x.fragmento, largo.slice(0, MAX_FRAGMENTO))
    }
    assert.equal(Number(f!.coste_usd), 2 * coste('', uso), 'el coste de los dos intentos se guarda')
    // Al registro de Vercel: solo el motivo y los nombres de los campos (sin el texto).
    const log = JSON.stringify(errores)
    assert.match(log, /\[informe:forma\]/)
    assert.match(log, /reglas\.0\.ambito/)
    assert.ok(!log.includes('Pierden') && !log.includes('xxxx'))
    // Al borrar el informe, el texto rechazado se vacía (el coste se conserva).
    const borrado = sinFragmentos(f!.intentos_detalle)
    assert.ok(borrado.every((x) => !('fragmento' in x) && x.error_validacion && x.coste_usd != null))
  } finally {
    console.error = original
  }
})
