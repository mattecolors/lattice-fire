// The browser core and the native core must agree exactly on the same fires.
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
process.chdir(dirname(dirname(fileURLToPath(import.meta.url))))
const { exports: x } = (await WebAssembly.instantiate(readFileSync('page/core.wasm'), {})).instance
x.init()
const put = (f, k) => new Uint8Array(x.memory.buffer).set(readFileSync('data/' + f), x.ptr(k))
;['fuel.u8', 'alt.u8', 'part.u8', 'city.u8', 'wall.u16', 'edge.u8', 'pop.f32', 'courts.i32'].forEach(put)
const e = readFileSync('data/elev.i16'),
  at = x.grab(e.length)
new Uint8Array(x.memory.buffer).set(e, at)
x.city(at, 336, 296, readFileSync('data/courts.i32').length / 4)
const src = readFileSync('core/batch.c', 'utf8'),
  names = k =>
    src
      .match(new RegExp(k + '\\[\\] = \\{([^}]*)\\}'))[1]
      .replace(/"/g, '')
      .split(',')
      .map(s => s.trim()),
  P = names('PN'),
  R = names('RN')
const fires = [
  'a 1 402800 t0=10800/wind=60/wall_fail=0.1/evac=1',
  'b 2 2300500 t0=21600/wind=63/wall_fail=0.1/evac=1/remove=6',
  'c 3 1500900 t0=30000/wind=50/evac=1/fire_rated=0',
  'd 4 402800 t0=18000/wind=65/evac=1/remove=510',
]
const rows = spawnSync('build/batch', ['data', 'list'], {
  input: fires.join('\n') + '\n',
  encoding: 'utf8',
  maxBuffer: 1e8,
})
  .stdout.trim()
  .split('\n')
  .map(l => l.split(','))
const head = rows.shift()
let bad = 0
fires.forEach((f, i) => {
  const [, seed, cell, kv] = f.split(' ')
  x.defaults()
  const p = new Float32Array(x.memory.buffer, x.ptr(8), P.length)
  p[0] = +seed
  kv.split('/').forEach(s => {
    const [k, v] = s.split('=')
    p[P.indexOf(k)] = +v
  })
  new Int32Array(x.memory.buffer, x.ptr(22), 1)[0] = +cell
  const t = performance.now()
  x.run(1)
  const ms = performance.now() - t,
    r = new Float32Array(x.memory.buffer, x.ptr(9), R.length)
  R.forEach((n, k) => {
    if (n === 'rooms_hit') return
    const a = r[k],
      b = +rows[i][head.indexOf(n)]
    if (Math.abs(a - b) > 1e-5 * Math.max(1, Math.abs(b))) {
      bad++
      console.log('differs', f, n, a, b)
    }
  })
  console.log(`fire ${i + 1}: ${r[0].toFixed(0)} ha, wasm ${ms.toFixed(0)} ms`)
})
console.log(bad ? `FAIL: ${bad} values differ` : 'browser and native cores agree')
process.exit(bad ? 1 : 0)
