// Prueba EN LOCAL (simulador, sin internet) de los filtros de Análisis, «Por promoción», «Desglosar
// por», la pestaña IA y la tarjeta de Bankroll. Cada cifra se compara con la base de datos y con la
// lista de apuestas que la forma. Uso:  npm run probar:filtros

import { spawn, execSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

// Playwright viene preinstalado en el sistema (no es dependencia del proyecto).
const { chromium } = createRequire(import.meta.url)('playwright')

const ROOT = join(import.meta.dirname, '..')
const SALIDA = join(ROOT, '.prueba-filtros')
const APP = 'http://localhost:3100'
const ANA = { id: '00000000-0000-4000-8000-00000000000a', email: 'ana@prueba.local' }
const BETO = { id: '00000000-0000-4000-8000-00000000000b', email: 'beto@prueba.local' }

rmSync(SALIDA, { recursive: true, force: true })
mkdirSync(SALIDA, { recursive: true })

const env = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_simulador',
  ANTHROPIC_API_KEY: 'sk-ant-simulador',
  ANTHROPIC_BASE_URL: 'http://localhost:54322',
  ANTHROPIC_MODEL_ANALISIS: 'claude-opus-5-5', // informe con IA (API de lotes simulada)
  API_FOOTBALL_KEY: 'clave-api-futbol-simulada', // API-Football simulada (solo en local)
  API_FOOTBALL_BASE_URL: 'http://localhost:54323',
  FILOVERDE_MARGEN_CAPTURAS_MIN: '0', // en la prueba no hace falta esperar 2 horas para reintentar
  PORT: '3100',
}

const procesos = []
let registro = '' // lo que escribe el servidor (para comprobar que no hay errores)
function arrancar(cmd, args, listo) {
  return new Promise((ok, mal) => {
    const p = spawn(cmd, args, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
    procesos.push(p)
    const ver = (d) => {
      const t = d.toString()
      registro += t
      if (process.env.VERBOSE || /⨯|\[ia:|\[capturas|\[apuestas|\[exportar|\[informe/i.test(t)) process.stdout.write(`   │ ${t}`)
      if (listo.test(t)) ok(p)
    }
    p.stdout.on('data', ver)
    p.stderr.on('data', ver)
    p.on('exit', (c) => mal(new Error(`${cmd} terminó (${c})`)))
  })
}
const cerrar = () =>
  procesos.forEach((p) => {
    try {
      process.kill(-p.pid) // todo el grupo (npx arranca otros procesos)
    } catch {}
  })
process.on('exit', cerrar)
let paginaActual = null
process.on('uncaughtException', async (e) => {
  console.error(e)
  await paginaActual?.screenshot({ path: join(SALIDA, 'FALLO.png'), fullPage: true }).catch(() => {})
  console.error(`Pantalla en el momento del fallo: .prueba-filtros/FALLO.png (${paginaActual?.url()})`)
  cerrar()
  process.exit(1)
})

const paso = (t) => console.log(`\n▶ ${t}`)
const bien = (t) => console.log(`  ✅ ${t}`)

// ---------- arrancar ----------
paso('Arrancando simulador y compilando la app (1–2 min)…')
await arrancar('node', ['scripts/simulador.mjs'], /Simulador listo/)
execSync('npx next build', { cwd: ROOT, env, stdio: 'pipe' })
await arrancar('npx', ['next', 'start', '-p', '3100'], /Ready in/)
bien('App en marcha en ' + APP)

function cookieSesion(u) {
  const b64url = (s) => Buffer.from(s).toString('base64url')
  const ahora = Math.floor(Date.now() / 1000)
  // Mismo token que firma el simulador (HS256 con su secreto).
  const cab = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const carga = b64url(JSON.stringify({ sub: u.id, email: u.email, role: 'authenticated', aud: 'authenticated', iat: ahora, exp: ahora + 86400 }))
  const token = `${cab}.${carga}.${createHmac('sha256', 'secreto-solo-local').update(`${cab}.${carga}`).digest('base64url')}`
  const sesion = {
    access_token: token, refresh_token: 'simulado', token_type: 'bearer', expires_in: 86400, expires_at: ahora + 86400,
    user: { id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} },
  }
  return { name: 'sb-localhost-auth-token', value: `base64-${b64url(JSON.stringify(sesion))}`, domain: 'localhost', path: '/' }
}

const navegador = await chromium.launch()
const movil = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'es-ES', timezoneId: 'Europe/Madrid' }

const ctx = await navegador.newContext(movil)
await ctx.addCookies([cookieSesion(ANA)])
const pag = await ctx.newPage()
paginaActual = pag
const errores = []
pag.on('pageerror', (e) => errores.push(e.message))
const foto = (n, fullPage = true) => pag.screenshot({ path: join(SALIDA, `${n}.png`), fullPage })
const sql = async (q) => {
  const r = await (await fetch('http://localhost:54322/__sql', { method: 'POST', body: q })).json()
  assert.ok(Array.isArray(r), JSON.stringify(r))
  return r
}
const eur = (c, signo = false) => {
  const t = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', signDisplay: signo ? 'exceptZero' : 'auto' }).format(c / 100)
  return t.replace(/\s/g, ' ')
}
const hasta = async (f, que, ms = 10000) => {
  const fin = Date.now() + ms
  while (Date.now() < fin) {
    if (await f()) return
    await new Promise((r) => setTimeout(r, 150))
  }
  assert.fail(que)
}
const limpio = (t) => t.replace(/\s/g, ' ').trim()

paso('Datos: 60 apuestas de Ana (LaLiga y ACB, directo, promociones y combinadas) y 1 de Beto')
await sql(`insert into casas_apuestas (user_id, nombre) values ('${ANA.id}', 'Casa Filtro')`)
await sql(`do $$
declare i int; a uuid; t text; est text; res bigint; mix boolean; lig text; dep text; mer text; pro text;
begin
  for i in 1..60 loop
    mix := i % 5 = 0; dep := case when i % 4 = 0 then 'Baloncesto' else 'Fútbol' end;
    lig := case when i % 4 = 0 then 'ACB' else 'LaLiga' end;
    mer := case when i % 4 = 0 then 'Total de puntos' when i % 3 = 0 then 'Córners' else 'Remates a puerta' end;
    est := case when i % 3 = 1 then 'ganada' else 'perdida' end;
    pro := case i % 12 when 1 then 'superaumento' when 4 then 'superaumento' when 7 then 'aumento' when 3 then 'asegurada' when 10 then 'credito' else null end;
    res := case when est = 'ganada' then 900 + i when pro = 'credito' then 0 else -1000 end;
    insert into apuestas (user_id, tipo, fecha, importe, divisa, cuota_total, estado, resultado_economico, en_directo, promo_tipo, promo_base, promo_aumento, casa_id)
      values ('${ANA.id}', case when mix then 'combinada' else 'simple' end, now() - interval '1 hour' * i, 1000, 'EUR', 1.4 + (i % 4) * 0.7, est, res, i % 2 = 0, pro,
        case when pro in ('superaumento', 'aumento') and i <> 13 then 'aumento' end, case when pro in ('superaumento', 'aumento') and i <> 13 then 100 + i end,
        case when i % 2 = 0 then (select id from casas_apuestas where user_id = '${ANA.id}' and nombre = 'Casa Filtro') end)
      returning id into a;
    insert into selecciones (user_id, apuesta_id, orden, evento, deporte, liga, mercado, pronostico, estado) values ('${ANA.id}', a, 0, 'Partido ' || i, dep, lig, mer, 'Más', est);
    if mix then insert into selecciones (user_id, apuesta_id, orden, evento, deporte, liga, mercado, pronostico, estado) values ('${ANA.id}', a, 1, 'Otro ' || i, 'Fútbol', 'LaLiga', 'Córners', 'Más', 'ganada'); end if;
    update apuestas set deporte = case when mix and dep <> 'Fútbol' then 'Mixto' else dep end where id = a;
  end loop;
  insert into apuestas (user_id, tipo, fecha, importe, divisa, cuota_total, estado, resultado_economico, deporte) values ('${BETO.id}', 'simple', now() - interval '1 hour', 77700, 'EUR', 2, 'ganada', 77700, 'Fútbol');
end $$`)
const RES = `a.user_id = '${ANA.id}' and a.estado in ('ganada','perdida')`
const TODAS = (cond) => `not exists (select 1 from selecciones s where s.apuesta_id = a.id and not (${cond}))`
const bd = async (cond) => (await sql(`select count(*)::int n, coalesce(sum(resultado_economico), 0)::int b from apuestas a where ${RES} and ${cond}`))[0]
const tarjeta = async (t) => limpio(await pag.locator(`[data-tarjeta="${t}"]:visible p`).nth(1).innerText())
const filas = (t) => pag.locator(`[data-tabla="${t}"]:visible > li`)
const dato = async (f, n) => limpio(await f.locator('dt', { hasText: new RegExp(`^${n}$`) }).locator('xpath=following-sibling::dd').innerText())
async function filtrar(cambios) {
  await pag.locator('[data-abrir-filtros]:visible').click()
  const hoja = pag.locator('[data-hoja-filtros]')
  await hoja.waitFor()
  for (const [k, v] of Object.entries(cambios)) {
    const op = hoja.locator(`select[name="${k}"] option`, { hasText: v }).first()
    await hoja.locator(`select[name="${k}"]`).selectOption(await op.getAttribute('value'))
  }
  if (cambios.fliga) await foto('02-panel', false)
  await hoja.locator('[data-aplicar-filtros]').click()
  for (const k of Object.keys(cambios)) await pag.locator(`[data-filtro="${k}"]:visible`).waitFor()
}
// Abre una fila y comprueba que la lista y el dinero del detalle son los de la fila.
async function abrir(fila, conDinero = true) {
  const etiqueta = limpio(await fila.locator('p').first().innerText())
  const n = await dato(fila, conDinero ? 'Apuestas' : 'Total')
  const b = conDinero ? await dato(fila, 'Beneficio') : null
  await fila.locator('a').click()
  await pag.locator('[data-detalle="titulo"]:visible', { hasText: `: ${etiqueta}` }).waitFor()
  await pag.waitForFunction((e) => [...document.querySelectorAll('[data-detalle="titulo"]')].some((x) => x.checkVisibility() && x.textContent.trim().endsWith(e)), etiqueta)
  const rec = limpio(await pag.locator('[data-detalle="recuento"]:visible').innerText())
  const enLista = await pag.locator('[data-detalle="lista"]:visible > li').count()
  if (conDinero) {
    assert.equal(rec, n === '1' ? '1 apuesta' : `${n} apuestas`, etiqueta)
    assert.equal(enLista, Math.min(50, Number(n)))
    assert.ok(limpio(await pag.locator('[data-detalle="cifras"]:visible').innerText()).startsWith(`Beneficio ${b}`), etiqueta)
  } else {
    assert.ok(rec.startsWith(`${n} selecci`), `${rec} / ${n}`)
    assert.equal(enLista, Math.min(50, Number(/en (\d+)/.exec(rec)[1])))
  }
  return etiqueta
}

paso('Análisis: orden de los bloques, sin tarjeta del informe y aciertos plegado')
await pag.goto(`${APP}/analisis`)
await filas('promocion').first().waitFor()
assert.equal(await pag.locator('[data-tarjeta-informe]').count(), 0)
const orden = await pag.evaluate(() => ['segmentos', 'promocion'].map((t) => document.querySelector(`[data-tabla="${t}"]`).getBoundingClientRect().top).concat(document.querySelector('[data-desplegable="acab"]').getBoundingClientRect().top))
assert.ok(orden[0] < orden[1] && orden[1] < orden[2], 'segmentos → promoción → aciertos')
const plegado = pag.locator('[data-desplegable="acab"]:visible')
assert.equal(await plegado.getByRole('button').first().getAttribute('aria-expanded'), 'false')
assert.equal(await filas('aciertos').count(), 0)
await foto('01-analisis')
await plegado.getByRole('button').first().click()
await filas('aciertos').first().waitFor()
await pag.waitForURL(/acab=1/)
await pag.getByLabel('Agrupar aciertos por', { exact: true }).selectOption('liga')
await pag.waitForURL(/ac=liga/)
await pag.getByRole('heading', { name: /selección · Liga/ }).waitFor()
await filas('aciertos').first().waitFor()
await abrir(filas('aciertos').first(), false)
await pag.getByRole('link', { name: '← Análisis' }).click()
await pag.waitForURL(/\/analisis\?/)
await filas('aciertos').first().waitFor()
bien('Desplegable: cerrado al entrar; abierto al cambiar el selector y al volver del detalle')
await pag.locator('nav[aria-label="Navegación principal"]').getByRole('link', { name: 'Análisis' }).click()
await pag.waitForURL(`${APP}/analisis`)
await hasta(async () => (await filas('aciertos').count()) === 0, 'cerrado al volver a entrar')
bien('Y otra vez cerrado al entrar de nuevo')

paso('Por promoción: como la base de datos, con el extra y lo que falta')
for (const [nombre, tipo] of [['Superaumento', 'superaumento'], ['Aumento de ganancias', 'aumento'], ['Asegurada', 'asegurada'], ['Sin promoción', null]]) {
  const f = filas('promocion').filter({ hasText: nombre })
  const e = await bd(tipo ? `promo_tipo = '${tipo}'` : 'promo_tipo is null')
  assert.equal(await dato(f, 'Apuestas'), String(e.n), nombre)
  assert.equal(await dato(f, 'Beneficio'), eur(e.b, true), nombre)
}
const [ex] = await sql(`select sum(promo_aumento)::int x, count(*) filter (where promo_aumento is null)::int f, count(*)::int g from apuestas a where ${RES} and estado = 'ganada' and promo_tipo = 'superaumento'`)
const txtExtra = limpio(await filas('promocion').filter({ hasText: 'Superaumento' }).locator('[data-extra]').innerText())
assert.ok(ex.f > 0 && txtExtra.includes(eur(ex.x, true)) && txtExtra.includes(`falta el dato en ${ex.f} de ${ex.g} ganadas`), txtExtra)
assert.equal(await filas('promocion-credito').count(), 1, 'crédito aparte')
await abrir(filas('promocion').first())
await pag.getByRole('link', { name: '← Análisis' }).click()
await filas('promocion').first().waitFor()
bien(`Filas y extra correctos: «${txtExtra}»`)

paso('Filtros combinados: LaLiga en directo, en toda la pantalla')
const balance = limpio(await pag.locator('[data-balance-total]:visible').innerText())
const enJuego = await tarjeta('En juego')
await filtrar({ fliga: 'LaLiga', fdirecto: 'Directo' })
const LL = TODAS(`s.liga = 'LaLiga'`)
const e1 = await bd(`${LL} and a.en_directo`)
assert.ok(e1.n > 0)
await hasta(async () => (await tarjeta('Apuestas resueltas')) === String(e1.n), 'resumen filtrado')
assert.equal(await tarjeta('Beneficio neto'), eur(e1.b, true))
for (const t of ['meses', 'dias', 'segmentos']) {
  let suma = 0
  for (let i = 0; i < (await filas(t).count()); i++) suma += Number(await dato(filas(t).nth(i), 'Apuestas'))
  assert.equal(suma, e1.n, `${t} también filtrado`)
}
assert.equal(limpio(await pag.locator('[data-balance-total]:visible').innerText()), balance, 'el balance de la semana no cambia')
assert.equal(await tarjeta('En juego'), enJuego, 'ni «En juego»')
const [mz] = await sql(`select count(*)::int n from apuestas a where ${RES} and a.en_directo and not (${LL}) and exists (select 1 from selecciones s where s.apuesta_id = a.id and s.liga = 'LaLiga')`)
assert.ok(mz.n > 0)
assert.equal(await pag.locator('[data-aviso="mezcladas"]:visible').getAttribute('data-n'), String(mz.n))
await foto('03-filtrado')
await plegado.getByRole('button').first().click()
await pag.waitForURL(/acab=1/)
await filas('aciertos').first().waitFor()
let sels = 0
for (let i = 0; i < (await filas('aciertos').count()); i++) sels += Number(await dato(filas('aciertos').nth(i), 'Total'))
const [sb] = await sql(`select count(*)::int n from selecciones s join apuestas a on a.id = s.apuesta_id where ${RES} and a.en_directo and s.liga = 'LaLiga' and s.estado in ('ganada','perdida')`)
assert.equal(sels, sb.n, 'aciertos: todas las selecciones de LaLiga en directo, también en combinadas')
bien(`LaLiga + directo: ${e1.n} apuestas, ${eur(e1.b, true)}; ${sb.n} selecciones; ${mz.n} mezcladas avisadas; balance y «En juego», igual`)
await pag.locator('[data-tipo-periodo="mes"]:visible').click()
await pag.waitForURL(/periodo=mes/)
assert.match(pag.url(), /fliga=/)
await pag.locator('[data-tipo-periodo="todo"]:visible').click()
await pag.locator('[data-filtro="fdirecto"]:visible').click()
const e2 = await bd(LL)
await hasta(async () => (await tarjeta('Apuestas resueltas')) === String(e2.n), 'quitar un filtro con un toque')
await pag.goto(`${APP}/analisis?fliga=${encodeURIComponent('futbol · laliga')}&fcuota=${encodeURIComponent('#Sin dato')}`)
await pag.getByText('Ninguna apuesta resuelta del periodo cumple todos los filtros').waitFor()
await pag.locator('[data-quitar-filtros]:visible').click()
await pag.waitForURL(`${APP}/analisis`)
bien('Cambiar de periodo conserva los filtros; se quitan de uno en uno o todos; sin resultados lo dice')

paso('Desglosar por: LaLiga → mercado (dinero y acierto por selección) y cruces')
await pag.goto(`${APP}/analisis?seg=liga`)
await abrir(filas('segmentos').filter({ hasText: 'LaLiga' }))
await pag.getByLabel('Desglosar por', { exact: true }).selectOption('mercado')
await filas('desglose').first().waitFor()
const suma = await Promise.all((await filas('desglose').all()).map(async (f) => Number(await dato(f, 'Apuestas'))))
assert.equal(suma.reduce((a, b) => a + b, 0), e2.n, 'el desglose reparte todas')
await foto('04-desglose')
const rem = filas('desglose').filter({ hasText: 'Remates a puerta' })
const e3 = await bd(`${LL} and ${TODAS(`s.mercado = 'Remates a puerta'`)}`)
assert.equal(await dato(rem, 'Apuestas'), String(e3.n))
assert.equal(await dato(rem, 'Beneficio'), eur(e3.b, true))
await abrir(rem)
await foto('05-cruce')
await pag.locator('[data-detalle="lista"]:visible > li a').first().click()
await pag.waitForURL(/\/apuestas\//)
await pag.getByRole('link', { name: '← Análisis' }).click()
await pag.locator('[data-detalle="titulo"]:visible', { hasText: 'LaLiga · Mercado: Remates a puerta' }).waitFor()
await pag.getByRole('link', { name: '← Desglose' }).click()
const cor = filas('aciertos').filter({ hasText: 'Córners' })
await cor.waitFor()
const [cb] = await sql(`select count(*)::int n from selecciones s join apuestas a on a.id = s.apuesta_id where ${RES} and s.liga = 'LaLiga' and s.mercado = 'Córners' and s.estado in ('ganada','perdida')`)
assert.equal(await dato(cor, 'Total'), String(cb.n), 'incluye las combinadas')
await abrir(cor, false)
await pag.getByRole('link', { name: '← Desglose' }).click()
await cor.waitFor()
for (const d of ['familia', 'directo', 'cuota', 'promo']) {
  await pag.getByLabel('Desglosar por', { exact: true }).selectOption(d)
  await pag.waitForURL(new RegExp(`des=${d}`))
  await hasta(async () => (await filas('aciertos').count()) === 0 || d === 'familia', d)
  const f = filas('desglose').first()
  await f.waitFor()
  await pag.waitForLoadState('networkidle')
  assert.equal((await f.innerText()).includes('Muestra pequeña'), Number(await dato(f, 'Apuestas')) < 10)
  await abrir(f)
  await pag.getByRole('link', { name: '← Desglose' }).click()
  await filas('desglose').first().waitFor()
}
await pag.getByRole('link', { name: '← Análisis' }).click()
await pag.waitForURL(`${APP}/analisis?seg=liga`)
bien('Cada cruce: su cifra, su lista y la base de datos coinciden; se vuelve paso a paso al mismo sitio')
await pag.locator('[data-tabla="balance-semana"]:visible a').first().click()
await pag.locator('[data-detalle-beneficio]:visible').waitFor()
await pag.getByLabel('Desglosar por', { exact: true }).selectOption('directo')
await filas('desglose').first().waitFor()
const filaDia = filas('desglose').first()
const esperadoDia = `${await dato(filaDia, 'Apuestas')} apuestas · ${await dato(filaDia, 'Beneficio')}`
await filaDia.locator('a').click()
await pag.waitForURL(/cruce=/)
await pag.locator('[data-detalle="recuento"]:visible', { hasText: esperadoDia.split(' · ')[1] }).waitFor()
assert.equal(limpio(await pag.locator('[data-detalle="recuento"]:visible').innerText()), esperadoDia)
assert.equal(await pag.locator('[data-detalle="lista"]:visible > li').count(), Number(esperadoDia.split(' ')[0]))
bien('Un día del balance también se desglosa')

paso('Bankroll desde Apuestas y pestaña IA')
await pag.goto(`${APP}/apuestas`)
const cartera = pag.locator('[data-tarjeta-bankroll]:visible')
await cartera.waitFor()
const caja = await cartera.boundingBox()
assert.ok(caja.height >= 44 && caja.height <= 56, `tarjeta de ${caja.height} px`)
await pag.waitForLoadState('networkidle')
await foto('06-apuestas', false)
await cartera.click()
await pag.waitForURL(`${APP}/bankroll`)
await pag.getByRole('heading', { name: 'Bankroll', exact: true }).waitFor()
await foto('07-bankroll', false)
await pag.getByRole('link', { name: '← Apuestas' }).click()
await pag.waitForURL(`${APP}/apuestas`)
const barra = pag.locator('nav[aria-label="Navegación principal"] a')
assert.deepEqual(await barra.allInnerTexts(), ['Apuestas', 'Análisis', 'Gráficas', 'IA', 'Ajustes'])
await barra.nth(3).click()
await pag.waitForURL(`${APP}/ia`)
await pag.locator('[data-informe-previa]').waitFor()
assert.equal(await barra.nth(3).getAttribute('aria-current'), 'page')
await foto('08-ia', false)
await pag.goto(`${APP}/analisis/informe?id=00000000-0000-4000-8000-000000000001`)
assert.equal(pag.url(), `${APP}/ia?id=00000000-0000-4000-8000-000000000001`, 'enlace antiguo')
await pag.goto(`${APP}/graficas`)
assert.equal(await pag.getByLabel('Segmento', { exact: true }).locator('option').count(), 9, 'Gráficas sigue con sus 9')
await pag.locator('main [data-lista="series"]:visible > li a').first().click()
await pag.locator('[data-detalle="lista"]:visible').waitFor()
await pag.reload()
await pag.getByRole('link', { name: '← Gráficas' }).click()
await pag.waitForURL(/\/graficas/)
bien('Tarjeta fina, botón para volver, pestaña IA y enlace antiguo del informe')

paso('Beto no ve nada de Ana, ni con una dirección suya')
const ctxB = await navegador.newContext(movil)
await ctxB.addCookies([cookieSesion(BETO)])
const pB = await ctxB.newPage()
await pB.goto(`${APP}/analisis?fliga=${encodeURIComponent('futbol · laliga')}`)
await pB.getByText('Ninguna apuesta resuelta del periodo').waitFor()
await pB.goto(`${APP}/analisis/detalle?seg=liga&clave=${encodeURIComponent('futbol · laliga')}&des=mercado&cruce=corners&cv=sel`)
await pB.getByText('No hay apuestas en esta fila').waitFor()
await ctxB.close()
bien('Aislado')

paso('320 y 430 px, claro y oscuro')
const larga = `fliga=${encodeURIComponent('futbol · laliga')}&fdirecto=%23Directo&ffamilia=${encodeURIComponent('remates a puerta')}&fcasa=${encodeURIComponent('casa filtro')}`
await Promise.all([320, 430].flatMap((w) => ['light', 'dark'].map((t) => [w, t])).map(async ([w, tema]) => {
  const c = await navegador.newContext({ ...movil, viewport: { width: w, height: 800 }, colorScheme: tema })
  await c.addCookies([cookieSesion(ANA)])
  const p = await c.newPage()
  for (const [i, ruta] of ['/apuestas', '/bankroll', '/ia', `/analisis?acab=1&${larga}`, `/analisis/detalle?seg=liga&clave=${encodeURIComponent('futbol · laliga')}&des=mercado`, '/analisis?hoja=1'].entries()) {
    await p.goto(APP + ruta, { waitUntil: 'networkidle' })
    if (ruta.endsWith('hoja=1')) await p.locator('[data-abrir-filtros]:visible').click()
    const s = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert.ok(s <= 0, `${ruta} a ${w} px: ${s}px de más`)
    await p.screenshot({ path: join(SALIDA, `1${i}-${w}-${tema}.png`), fullPage: !ruta.endsWith('hoja=1') })
  }
  await c.close()
}))
bien('Sin desplazamiento horizontal')
assert.deepEqual(errores, [], 'sin errores en el navegador')
assert.ok(!/⨯|unstable value/.test(registro), 'sin errores en el servidor')
await navegador.close()
console.log('\n🎉 Todo OK. Capturas de pantalla en .prueba-filtros/\n')
cerrar()
process.exit(0)
