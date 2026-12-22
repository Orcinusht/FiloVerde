// Prueba EN LOCAL (simulador, sin internet) de las apuestas largas: varias capturas de la misma
// apuesta, capturas muy altas, datos que no cuadran, separar, unir y "Hecha el". Más corta que
// probar-local.mjs. Uso:  npm run probar:varias

import { spawn, execSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

// Playwright viene preinstalado en el sistema (no es dependencia del proyecto).
const { chromium } = createRequire(import.meta.url)('playwright')

const ROOT = join(import.meta.dirname, '..')
const SALIDA = join(ROOT, '.prueba-varias')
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
function arrancar(cmd, args, listo) {
  return new Promise((ok, mal) => {
    const p = spawn(cmd, args, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
    procesos.push(p)
    const ver = (d) => {
      const t = d.toString()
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
  console.error(`Pantalla en el momento del fallo: .prueba-varias/FALLO.png (${paginaActual?.url()})`)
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

const cola = (lista) => fetch('http://localhost:54322/__cola', { method: 'POST', body: JSON.stringify(lista) })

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


paso('Capturas de prueba')
const gen = await navegador.newPage()
async function dibujar(nombre, titulo, alto = 2400) {
  await gen.setViewportSize({ width: 1080, height: alto })
  await gen.setContent(`<body style="margin:0;font:44px sans-serif;background:#0b3d2e;color:#fff;padding:50px"><h1>${titulo}</h1>${Array.from({ length: Math.floor(alto / 220) }, (_, i) => `<p style="height:150px">Selección ${i + 1} de ${titulo}</p>`).join('')}</body>`)
  await gen.screenshot({ path: join(SALIDA, nombre) })
  return join(SALIDA, nombre)
}
const caps = []
for (let i = 1; i <= 8; i++) caps.push(await dibujar(`cap-${i}.png`, `Captura ${i}`))
const capAlta = await dibujar('cap-alta.png', 'Captura larga', 9000)
await gen.close()

const ctx = await navegador.newContext(movil)
await ctx.addCookies([cookieSesion(ANA)])
const pag = await ctx.newPage()
paginaActual = pag
const errores = []
pag.on('pageerror', (e) => errores.push(e.message))
const foto = (n) => pag.screenshot({ path: join(SALIDA, `${n}.png`), fullPage: true })
const sql = async (q) => (await fetch('http://localhost:54322/__sql', { method: 'POST', body: q })).json()
const archivos = async () => (await fetch('http://localhost:54322/__archivos')).json()
const llamadas = async () => (await fetch('http://localhost:54322/__llamadas')).json()
const hasta = async (f, que, ms = 10000) => {
  const fin = Date.now() + ms
  while (Date.now() < fin) {
    if (await f()) return
    await new Promise((r) => setTimeout(r, 150))
  }
  assert.fail(que)
}
const boton = (name, exact = true) => pag.getByRole('button', { name, exact })
const valor = (e, n = 0) => pag.getByLabel(e, { exact: true }).nth(n).inputValue()
const union = pag.locator('[data-union]')
const nSel = () => pag.getByLabel('Pronóstico', { exact: true }).count()
async function elegir(lista, { misma = null, modos = [], casa = 'Que la detecte la IA' } = {}) {
  await cola(modos)
  await pag.goto(`${APP}/apuestas/nueva`)
  await pag.getByLabel('Casa de esta tanda').selectOption({ label: casa })
  await pag.locator('input[type=file][multiple]').setInputFiles(lista)
  if (misma === null) return
  const casilla = pag.getByRole('checkbox', { name: /Son la misma apuesta/ })
  await casilla.waitFor()
  assert.equal(await casilla.isChecked(), false, 'sin marcar por defecto')
  if (misma) await casilla.check()
  await pag.getByRole('button', { name: /^Leer/ }).click()
}
const enLista = () => pag.waitForURL((u) => u.pathname === '/apuestas', { timeout: 20000 })
const sinDesborde = async (que) => assert.equal(await pag.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `${que}: no se sale de la pantalla`)

paso('3 capturas que se solapan, marcadas: UNA apuesta, sin repetidas')
await elegir(caps.slice(0, 3), { modos: ['larga_3'] })
await pag.getByText('Has elegido 3 capturas').waitFor()
await foto('01-casilla')
await pag.getByRole('checkbox', { name: /Son la misma apuesta/ }).check()
await foto('02-casilla-marcada')
await boton('Leer las 3 como una apuesta').click()
await union.waitFor({ timeout: 30000 })
await pag.waitForTimeout(800)
await foto('03-unida')
let ll = await llamadas()
assert.equal(ll.length, 1, 'una sola lectura')
assert.deepEqual([ll[0].nImagenes, ll[0].mismaApuesta], [3, true])
assert.ok(ll[0].medidas.every(([w, h]) => Math.max(w, h) <= 1600), 'capturas normales: como siempre, 1.600 px')
assert.equal(await nSel(), 5)
assert.match(await union.innerText(), /3 capturas en una apuesta de 5 selecciones.*2 salían en más de una captura/s)
assert.equal(await pag.locator('[data-faltan]').count(), 0)
assert.equal(await valor('Hecha el (opcional)'), '2026-12-10')
assert.deepEqual([await valor('Hora en que la hiciste'), await valor('Minuto en que la hiciste')], ['10', '52'])
assert.equal(await valor('Día de la apuesta'), '2026-12-13', 'la fecha sigue siendo la del último partido')
await sinDesborde('unida')
await boton('Ver las capturas en grande').click()
await pag.getByText('Captura 3', { exact: true }).waitFor()
await boton('Cerrar').click()
await boton('Guardar').click()
await enLista()
const [a1] = await sql(`select a.id, a.importe::int, a.tipo, a.fecha, a.hecha_el, count(s.*)::int n, count(distinct s.evento)::int eventos from apuestas a join selecciones s on s.apuesta_id = a.id group by a.id`)
assert.deepEqual([a1.importe, a1.tipo, a1.n, a1.eventos], [200, 'combinada', 5, 5])
assert.equal(new Date(a1.hecha_el).toISOString(), '2026-12-10T09:52:00.000Z')
const tr = await sql(`select n_apuestas, version_instrucciones, coste_usd::float, resultado from transcripciones`)
assert.equal(tr.length, 1)
assert.ok(tr[0].coste_usd > 0 && tr[0].n_apuestas === 1 && tr[0].version_instrucciones === 10)
await hasta(async () => (await archivos()).length === 0, 'las 3 imágenes se borran al guardar')
await pag.goto(`${APP}/apuestas`)
assert.equal(await pag.getByText(/sin revisar/).count(), 0)
bien('1 lectura y 1 coste · 5 selecciones · "Hecha el" de la captura · imágenes borradas · nada pendiente')

paso('Datos que no coinciden: no se elige nada solo y no deja guardar')
await elegir(caps.slice(0, 2), { misma: true, modos: ['larga_conflicto'] })
await union.waitFor({ timeout: 30000 })
assert.equal(await valor('Importe (€)'), '')
assert.equal(await pag.locator('[data-conflicto]').count(), 2)
await foto('04-conflicto')
await boton('Guardar').click()
await pag.getByText('Hay 2 datos que no coinciden', { exact: false }).waitFor()
assert.equal((await sql('select count(*)::int n from apuestas'))[0].n, 1)
await pag.locator('[data-conflicto="importe"]').getByRole('button', { name: /^4,00 €/ }).click()
await pag.locator('[data-conflicto="selecciones.1.cuota"]').getByRole('button', { name: /^1,45/ }).click()
assert.equal(await pag.locator('[data-conflicto]').count(), 0)
assert.deepEqual([await valor('Importe (€)'), await valor('Cuota', 1)], ['4,00', '1,45'])
await boton('Guardar').click()
await enLista()
assert.equal((await sql(`select count(*)::int n from apuestas where importe = 400`))[0].n, 1)
bien('Importe y cuota: se ven los dos valores con su captura; se guarda el elegido')

paso('Faltan selecciones; salir a medias y retomar; descartar')
await elegir(caps.slice(0, 2), { misma: true, modos: ['larga_faltan'] })
await pag.locator('[data-faltan]').waitFor({ timeout: 30000 })
assert.match(await pag.locator('[data-faltan]').innerText(), /tiene 12 y hay 3.*las 9 que faltan/s)
await foto('05-faltan')
const antes = (await llamadas()).length
// 60 lecturas antiguas ya cerradas no deben esconder la que está a medias (fallo corregido).
await sql(`insert into transcripciones (user_id, modelo, resultado, n_apuestas, propuesta, descartadas, created_at) select '${ANA.id}', 'x', 'ok', 1, (select propuesta from transcripciones where n_apuestas = 1 limit 1), '{0,1,2,3}', now() - interval '20 days' from generate_series(1, 60)`)
pag.once('dialog', (d) => d.accept())
await pag.goto(`${APP}/apuestas`)
await pag.waitForTimeout(1500) // el reintento de borrados (margen 0 en la prueba) no debe tocarla
assert.equal((await archivos()).length, 2, 'las 2 imágenes siguen')
await pag.goto(`${APP}/apuestas/nueva?pendientes=1`)
await union.waitFor()
assert.equal(await nSel(), 3)
assert.equal((await llamadas()).length, antes, 'sin otra lectura')
await boton('Descartar esta apuesta').click()
await enLista()
await hasta(async () => (await archivos()).length === 0, 'al descartar se borran todas sus imágenes')
await pag.goto(`${APP}/apuestas`)
await pag.waitForLoadState('networkidle')
assert.equal(await pag.getByText(/sin revisar/).count(), 0, 'descartar la unida no deja sus capturas sueltas')
bien('Avisa, se retoma sin pagar otra lectura y al descartar no queda nada')

paso('Crear apuesta: el partido está escrito debajo de las selecciones, en la segunda captura')
await elegir(caps.slice(0, 2), { misma: true, modos: ['larga_partido'] })
await union.waitFor({ timeout: 30000 })
assert.equal(await valor('Evento'), 'Deportivo de A Coruña - Real Madrid')
assert.equal(await nSel(), 5, 'las dos cortadas no son selecciones más')
for (let i = 0; i < 5; i++) assert.notEqual(await valor('Pronóstico', i), '')
await foto('05b-partido-debajo')
await boton('Descartar esta apuesta').click()
await enLista()
await elegir(caps.slice(0, 2), { misma: true, modos: ['larga_sin_partido'] })
await union.waitFor({ timeout: 30000 })
assert.equal(await pag.getByLabel(/^Evento/).first().inputValue(), '')
await pag.getByText(/revisar · no visible/).first().waitFor()
await foto('05c-sin-partido')
await boton('Descartar esta apuesta').click()
await enLista()
await hasta(async () => (await archivos()).length === 0, 'imágenes borradas')
bien('El partido sale en toda la apuesta, sin selecciones de más; si no se ve, avisa en ámbar')

paso('Capturas de dos apuestas distintas, marcadas: avisa y se separan sin otra lectura')
await elegir(caps.slice(3, 5), { misma: true, modos: ['larga_distintas'] })
await pag.locator('[data-distintas]').waitFor({ timeout: 30000 })
await foto('06-distintas')
await boton('Guardar').click()
await pag.getByText(/datos que no coinciden/).first().waitFor()
const l0 = (await llamadas()).length
await boton('Son apuestas distintas: separar').click()
await pag.getByText('Apuesta 1 de 2').waitFor()
assert.equal((await llamadas()).length, l0)
assert.deepEqual([await valor('Importe (€)'), await valor('Evento'), await nSel()], ['6,00', 'Jaén - Úbeda', 2])
await foto('07-separadas')
await boton('Guardar y seguir').click()
await pag.getByText('Apuesta 2 de 2').waitFor()
await hasta(async () => (await valor('Importe (€)')) === '9,00', 'la segunda')
await boton('Guardar').click()
await boton('Terminar').click()
await enLista()
assert.equal((await sql(`select count(*)::int n from apuestas where importe in (600, 900)`))[0].n, 2)
await hasta(async () => (await archivos()).length === 0, 'imágenes borradas')
bien('Aviso claro, dos apuestas guardadas, sin otra lectura')

paso('Dos apuestas distintas SIN marcar: dos apuestas, como siempre')
const l1 = (await llamadas()).length
await elegir([caps[0], caps[1]], { misma: false, modos: ['unica', 'resuelta'] })
await pag.getByText('Apuesta 1 de 2').waitFor()
await boton('Guardar y seguir').waitFor({ timeout: 30000 })
await hasta(async () => (await llamadas()).length === l1 + 2, 'dos lecturas')
ll = (await llamadas()).slice(l1)
assert.ok(ll.every((x) => x.nImagenes === 1 && !x.mismaApuesta && x.maxTokens === 16000 && x.orden === 'catalogo,imagen,texto'))
assert.equal(await union.count(), 0)
assert.equal(await pag.locator('[data-gemela]').count(), 0)
await boton('Guardar y seguir').click()
await pag.getByText('Apuesta 2 de 2').waitFor()
await pag.waitForTimeout(500)
await boton('Guardar').click()
await boton('Terminar').click()
await enLista()
bien('Dos lecturas normales, dos apuestas')

paso('Sin marcar, pero parecen la misma: solo lo sugiere; al pulsar, se unen')
await elegir([caps[0], caps[1]], { misma: false, modos: ['trozo_a', 'trozo_b', 'larga_unida'] })
await pag.locator('[data-gemela]').waitFor({ timeout: 30000 })
await foto('08-sugerencia')
await boton('Son la misma apuesta: unirlas').click()
await union.waitFor({ timeout: 30000 })
assert.deepEqual([await valor('Importe (€)'), await nSel()], ['7,00', 3])
await boton('Guardar').click()
await enLista()
await hasta(async () => (await archivos()).length === 0, 'imágenes borradas')
await pag.goto(`${APP}/apuestas`)
assert.equal(await pag.getByText(/sin revisar/).count(), 0)
assert.equal((await sql(`select count(*)::int n from apuestas where importe = 700 and cuota_total = 4`))[0].n, 1)
bien('Una apuesta de 3 selecciones; las lecturas sueltas no quedan pendientes')

paso('Unir dos sugeridas, la lectura conjunta falla y se descarta: no queda nada suelto')
await elegir([caps[0], caps[1]], { misma: false, modos: ['trozo_a', 'trozo_b', 'error401'] })
await pag.locator('[data-gemela]').waitFor({ timeout: 30000 })
await boton('Son la misma apuesta: unirlas').click()
await boton('Reintentar').waitFor({ timeout: 30000 })
await pag.getByRole('button', { name: /^Descartar/ }).first().click()
await enLista()
await hasta(async () => (await archivos()).length === 0, 'imágenes borradas')
await pag.goto(`${APP}/apuestas`)
await pag.waitForLoadState('networkidle')
assert.equal(await pag.getByText(/sin revisar/).count(), 0)
bien('Las dos lecturas sueltas también quedan descartadas')

paso('Captura muy alta: se corta en trozos legibles y cuenta como una captura')
await elegir(capAlta, { modos: ['alta'] })
await pag.getByLabel('Pronóstico', { exact: true }).first().waitFor({ timeout: 30000 })
const alta = (await llamadas()).at(-1)
assert.equal(alta.mismaApuesta, false)
assert.ok(alta.nImagenes >= 5 && alta.medidas.every(([w, h]) => w === 1080 && h <= 1901), JSON.stringify(alta.medidas))
assert.match(alta.textoPeticion, /UNA sola captura muy alta/)
assert.equal(await nSel(), 5)
await foto('09-alta')
await boton('Guardar').click()
await enLista()
await hasta(async () => (await archivos()).length === 0, 'todos los trozos se borran')
bien(`${alta.nImagenes} trozos a 1080 px de ancho (sin encoger); una lectura, un coste`)

paso('60 selecciones en 8 capturas; lectura lenta (25 s) y un fallo temporal por medio')
await elegir(caps, { modos: ['error500', 'larga_60@25000'], misma: true })
await pag.getByText('Reintentando… (2 de 3)').waitFor({ timeout: 30000 })
await union.waitFor({ timeout: 60000 })
assert.equal(await nSel(), 60)
assert.equal((await llamadas()).at(-1).nImagenes, 8)
assert.equal(await pag.locator('[data-faltan], [data-sobran]').count(), 0)
await boton('Guardar').click()
await enLista()
assert.equal((await sql(`select count(*)::int n from selecciones s join apuestas a on a.id = s.apuesta_id where a.importe = 100`))[0].n, 60)
bien('Entran las 60; la espera larga no corta la conexión y el reintento no vuelve a subir')

paso('«Hecha el» a mano: Ahora, sin inventar, editar y quitar')
await cola(['unica'])
await elegir(caps[0], { modos: ['unica'] })
await boton('Ahora').waitFor({ timeout: 30000 })
assert.equal(await valor('Hecha el (opcional)'), '', 'la captura no la muestra: vacía')
await boton('Ahora').click()
assert.match(await valor('Hecha el (opcional)'), /^\d{4}-\d\d-\d\d$/)
const incluir = boton('Incluir de nuevo')
await boton('Guardar').click()
if (await incluir.waitFor({ timeout: 2500 }).then(() => true, () => false)) await incluir.click()
await enLista()
const [ah] = await sql(`select id, hecha_el, fecha from apuestas order by created_at desc limit 1`)
assert.ok(Math.abs(new Date(ah.hecha_el) - Date.now()) < 180_000)
await pag.goto(`${APP}/apuestas/${ah.id}`)
await pag.getByRole('button', { name: /^Editar apuesta/ }).click()
await pag.getByLabel('Hora en que la hiciste').waitFor()
await pag.getByLabel('Notas').fill('otra cosa')
await boton('Guardar cambios').click()
await enLista()
let [ed] = await sql(`select hecha_el, fecha, notas from apuestas where id = '${ah.id}'`)
assert.deepEqual([ed.hecha_el, ed.fecha, ed.notas], [ah.hecha_el, ah.fecha, 'otra cosa'], 'editar otra cosa no la mueve')
await pag.goto(`${APP}/apuestas/${ah.id}`)
await pag.getByRole('button', { name: /^Editar apuesta/ }).click()
await boton('Quitar fecha y hora').click()
await boton('Guardar cambios').click()
await enLista()
;[ed] = await sql(`select hecha_el, fecha from apuestas where id = '${ah.id}'`)
assert.deepEqual([ed.hecha_el, ed.fecha], [null, ah.fecha])
const csv = await (await pag.request.get(`${APP}/api/exportar/apuestas`)).text()
const [cab, ...filas] = csv.replace('\ufeff', '').trim().split('\r\n').map((l) => l.split(';'))
assert.equal(cab.at(-1), 'hecha_el')
assert.equal(filas.filter((f) => f.at(-1) === '2026-12-10 10:52').length >= 1, true)
bien('«Ahora», conservar, quitar y columna en el CSV')

paso('Compartir desde el iPhone (Atajo): código, envío sin sesión, buzón y lectura')
const URL_ATAJO = `${APP}/api/compartir`
await pag.goto(`${APP}/ajustes/compartir`)
await boton('Crear mi código').click()
const codigo = (await pag.locator('[data-codigo-nuevo]').innerText()).trim()
assert.match(codigo, /^fv_[\w-]{43}$/)
assert.equal((await pag.locator('[data-direccion]').innerText()).trim(), URL_ATAJO)
await sinDesborde('instrucciones del Atajo')
await foto('20-atajo-instrucciones')
const filaCodigo = await sql(`select huella, pista from codigos_subida`)
assert.equal(JSON.stringify(filaCodigo).includes(codigo), false, 'en la base de datos solo está la huella')
await pag.reload()
await pag.getByText('Código activo, acaba en').waitFor()
assert.equal((await pag.content()).includes(codigo), false, 'el código no se vuelve a enseñar')

// Como lo haría el iPhone: una petición por imagen, en JPEG, sin cookies.
const jpg = async (ruta) => {
  const p = await navegador.newPage()
  const b64 = await p.evaluate(async (src) => {
    const i = new Image()
    i.src = src
    await i.decode()
    const c = Object.assign(document.createElement('canvas'), { width: i.naturalWidth, height: i.naturalHeight })
    c.getContext('2d').drawImage(i, 0, 0)
    return c.toDataURL('image/jpeg', 0.8).split(',')[1]
  }, `data:image/png;base64,${readFileSync(ruta).toString('base64')}`)
  await p.close()
  return Buffer.from(b64, 'base64')
}
const enviar = async (body, cab = {}) => {
  const r = await fetch(URL_ATAJO, { method: 'POST', redirect: 'manual', headers: { codigo, envio: '111', 'Content-Type': 'image/jpeg', ...cab }, body })
  return [r.status, await r.text()]
}
const fotosEnvio = [await jpg(caps[0]), await jpg(caps[1]), await jpg(caps[2])]
await pag.goto(`${APP}/apuestas`)
await pag.waitForLoadState('networkidle')
assert.equal(await pag.locator('[data-recibidas]').count(), 0)
for (const [i, f] of fotosEnvio.entries()) assert.deepEqual(await enviar(f), [200, `✅ Captura ${i + 1} enviada`])
const antesIA = (await sql(`select count(*)::int n from transcripciones`))[0].n
// Al volver a la app (ya abierta detrás) sale el aviso sin recargar.
await pag.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
await pag.getByText('Has recibido 3 capturas del iPhone.').waitFor()
await foto('21-aviso-recibidas')
await cola(['larga_3'])
await pag.locator('[data-recibidas]').click()
await pag.getByText('Has recibido 3 capturas', { exact: true }).waitFor()
await pag.getByLabel('Casa de esta tanda').selectOption({ label: 'Que la detecte la IA' })
await foto('22-recibidas-casilla')
// «Ahora no»: siguen en el buzón y no se vuelven a abrir solas.
await boton('Ahora no').click()
await pag.locator('[data-envio]').getByText('3 capturas').waitFor()
await pag.waitForTimeout(400)
await boton('Abrir').waitFor()
assert.equal((await sql(`select count(*)::int n from transcripciones`))[0].n, antesIA, 'la IA no lee nada hasta que se abre')
await foto('23-buzon')
await boton('Abrir').click()
await pag.getByRole('checkbox', { name: /Son la misma apuesta/ }).check()
await boton('Leer las 3 como una apuesta').click()
await union.waitFor({ timeout: 30000 })
assert.equal((await sql(`select count(*)::int n from transcripciones`))[0].n, antesIA + 1, 'una lectura, un coste')
await hasta(async () => (await sql(`select count(*)::int n from capturas_recibidas`))[0].n === 0, 'el buzón queda vacío al leerlas')
await boton('Descartar esta apuesta').click()
await enLista()
bien('Código que solo se ve una vez · 3 enviadas y agrupadas · aviso al volver · casilla · una lectura · buzón vacío')

paso('Atajo: captura muy alta, una sola, y elegir de la galería sin mezclar')
const altaJpg = await jpg(capAlta)
assert.deepEqual(await enviar(altaJpg, { envio: '222' }), [200, '✅ Captura 1 enviada'])
const guardada = (await sql(`select encode(imagen, 'base64') b from capturas_recibidas`))[0].b.replace(/\s/g, '')
assert.equal(guardada, altaJpg.toString('base64'), 'llega tal cual, sin encoger')
await cola(['alta'])
await pag.goto(`${APP}/apuestas/nueva?recibidas=1`)
await pag.getByText('Has recibido 1 captura', { exact: true }).waitFor()
await boton('Ahora no').click()
// Una elegida a mano no vacía el buzón.
await pag.locator('input[type=file][multiple]').setInputFiles(caps[4])
await pag.getByLabel('Pronóstico', { exact: true }).first().waitFor({ timeout: 30000 })
await pag.waitForTimeout(500)
assert.equal((await sql(`select count(*)::int n from capturas_recibidas`))[0].n, 1, 'la del iPhone sigue esperando')
await pag.getByRole('button', { name: /^Descartar esta/ }).last().click()
await enLista()
await cola(['alta'])
await pag.locator('[data-recibidas]').click()
await boton('Leer la captura').click()
await pag.getByLabel('Pronóstico', { exact: true }).first().waitFor({ timeout: 30000 })
assert.ok((await llamadas()).at(-1).nImagenes >= 5, 'cortada en trozos')
await hasta(async () => (await sql(`select count(*)::int n from capturas_recibidas`))[0].n === 0, 'fuera del buzón')
await pag.getByRole('button', { name: /^Descartar esta/ }).last().click()
await enLista()
bien('La alta llega entera y se corta en la app; las del buzón y las de la galería no se mezclan')

paso('Atajo: errores claros y seguridad')
const de = (r, estado, que) => (assert.equal(r[0], estado, r[1]), assert.match(r[1], que))
de(await enviar(fotosEnvio[0], { codigo: 'otra cosa' }), 401, /❌ No enviada: el código no vale/)
de(await enviar(fotosEnvio[0], { codigo: `fv_${'x'.repeat(43)}` }), 401, /el código no vale/)
de(await enviar(Buffer.from('hola')), 415, /Convertir imagen/)
de(await enviar(Buffer.alloc(0)), 400, /no ha llegado ninguna imagen/)
de(await enviar(Buffer.concat([fotosEnvio[0], Buffer.alloc(4.2 * 1024 * 1024)])), 413, /pesa demasiado/)
const formu = new FormData()
formu.append('file', new Blob([fotosEnvio[0]], { type: 'image/jpeg' }), 'x.jpg')
assert.equal((await fetch(URL_ATAJO, { method: 'POST', headers: { codigo, envio: '333' }, body: formu })).status, 200, 'también vale «Formulario»')
const [rec] = await sql(`select id from capturas_recibidas`)
// Con el código no se puede leer nada, y otro usuario no ve ni borra el buzón de Ana.
assert.equal((await fetch(URL_ATAJO, { headers: { codigo } })).status, 405)
for (const u of [`${APP}/api/recibidas`, `${APP}/api/recibidas/${rec.id}`]) assert.equal((await fetch(u, { headers: { codigo }, redirect: 'manual' })).status, 307)
const ctxAtajoB = await navegador.newContext(movil)
await ctxAtajoB.addCookies([cookieSesion(BETO)])
assert.deepEqual(await (await ctxAtajoB.request.get(`${APP}/api/recibidas`)).json(), { envios: [] })
assert.equal((await ctxAtajoB.request.get(`${APP}/api/recibidas/${rec.id}`)).status(), 404)
await ctxAtajoB.request.delete(`${APP}/api/recibidas`, { data: { ids: [rec.id] } })
assert.equal((await sql(`select count(*)::int n from capturas_recibidas`))[0].n, 1)
await ctxAtajoB.close()
await pag.goto(`${APP}/apuestas/nueva`)
await pag.locator('[data-envio]').getByRole('button', { name: 'Descartar' }).click()
await boton('Sí, descartar').click()
await hasta(async () => (await sql(`select count(*)::int n from capturas_recibidas`))[0].n === 0, 'descartada')
await pag.goto(`${APP}/ajustes/compartir`)
await boton('Anular').click()
await boton('Sí, anular').click()
await pag.getByText('Código anulado').waitFor()
de(await enviar(fotosEnvio[0]), 401, /el código no vale/)
bien('Cada fallo dice qué hacer; el código solo sube; anulado, deja de valer; Beto no ve nada de Ana')

paso('Seguridad y pantallas estrechas')
const ctxB = await navegador.newContext(movil)
await ctxB.addCookies([cookieSesion(BETO)])
const deAna = [1, 2].map((n) => `${ANA.id}/00000000-0000-4000-8000-00000000000${n}.jpg`)
const deBeto = `${BETO.id}/00000000-0000-4000-8000-000000000003.jpg`
for (const data of [{ ruta: deAna[0], rutas: deAna, fotos: [1, 2], misma: true }, { ruta: deBeto, rutas: [deBeto, deAna[0]], fotos: [1, 2], misma: true }, { ruta: deBeto, rutas: [deBeto, deAna[0]] }, { ruta: deBeto, rutas: [deBeto], fotos: [9], misma: true }])
  assert.equal((await ctxB.request.post(`${APP}/api/capturas/transcribir`, { data })).status(), 400)
bien('Beto no puede meter imágenes de Ana en su lectura')
for (const [w, tema] of [[320, 'light'], [430, 'dark']]) {
  await pag.setViewportSize({ width: w, height: 800 })
  await pag.emulateMedia({ colorScheme: tema })
  await elegir(caps.slice(0, 2), { modos: ['larga_distintas'] })
  await pag.getByText('Has elegido 2 capturas').waitFor()
  await sinDesborde(`casilla ${w}`)
  await foto(`10-casilla-${w}`)
  await pag.getByRole('checkbox').check()
  await pag.getByRole('button', { name: /^Leer/ }).click()
  await pag.locator('[data-distintas]').waitFor({ timeout: 30000 })
  await sinDesborde(`unida ${w}`)
  await foto(`11-unida-${w}`)
  await boton('Descartar esta apuesta').click()
  await enLista()
}
bien('320 y 430 px, claro y oscuro')
assert.deepEqual(errores, [], 'sin errores en el navegador')
await navegador.close()
console.log('\n🎉 Todo OK. Capturas de pantalla en .prueba-varias/\n')
cerrar()
process.exit(0)
