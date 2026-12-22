// Compartir desde el iPhone: agrupar envíos, limpiar lo que manda el Atajo y mensajes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RESPUESTA_FALLO, agruparEnvios, falloDeHint, limpiarCodigo, limpiarEnvio, textoEnviada } from '../src/lib/compartir/envios.ts'
import { cortar } from '../src/lib/apuestas/trocear.ts'

const AHORA = new Date('2026-12-22T18:00:00Z')

test('Las compartidas juntas van juntas y en orden; el envío más reciente, primero; las de más de 24 h, fuera', () => {
  const f = (id: string, envio: string, h: string) => ({ id, envio, created_at: h })
  const r = agruparEnvios(
    [f('3', 'a', '2026-12-22T10:00:03Z'), f('1', 'a', '2026-12-22T10:00:01Z'), f('9', 'b', '2026-12-22T17:00:00Z'), f('2', 'a', '2026-12-22T10:00:02Z'), f('0', 'z', '2026-12-21T17:59:00Z')],
    AHORA,
  )
  assert.deepEqual(r.map((e) => [e.envio, e.ids]), [['b', ['9']], ['a', ['1', '2', '3']]])
  assert.deepEqual(agruparEnvios([], AHORA), [])
})

test('Código pegado con espacios o «Bearer»: vale; otra cosa, no', () => {
  const c = `fv_${'aB3-_'.repeat(8)}xyz`
  for (const t of [c, `  ${c}\n`, `Bearer ${c}`]) assert.equal(limpiarCodigo(t), c)
  for (const t of [null, '', 'fv_corto', c.slice(3), `${c}x`, `${c.slice(0, -1)}ñ`]) assert.equal(limpiarCodigo(t), null)
})

test('Número del envío: con separadores de miles vale igual; vacío, nada', () => {
  assert.equal(limpiarEnvio('123.456.789'), '123456789')
  assert.equal(limpiarEnvio('123 456'), '123456')
  assert.equal(limpiarEnvio(''), null)
  assert.equal(limpiarEnvio('9'.repeat(80))?.length, 40)
})

test('Los mensajes dicen siempre si se ha enviado o no', () => {
  assert.match(textoEnviada(2), /^✅ Captura 2 enviada$/)
  for (const x of Object.values(RESPUESTA_FALLO)) {
    assert.match(x.texto, /^❌ No enviada: /)
    assert.ok(x.estado >= 400)
  }
  assert.equal(falloDeHint('lleno'), 'lleno')
  for (const h of [undefined, 'toString', 'x']) assert.equal(falloDeHint(h), 'otro')
})

test('La captura más alta que se puede leer entera (iPhone, ~17.000 px) se corta en la app sin encoger por debajo de lo legible', () => {
  const c = cortar(1179, 17000)
  assert.ok(c && c !== 'demasiado_alta' && c.trozos.length <= 10 && c.ancho >= 900)
})
