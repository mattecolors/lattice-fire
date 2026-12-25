// Loads the city layers and talks to the simulation worker.
import wasm from './core.js'
export const W = 2680,
  H = 2360
export const PARAMS = [
  'seed',
  't0',
  't_end',
  'wind',
  'dir_a',
  'dir_b',
  't_change',
  'temp',
  'rh',
  'wall_fail',
  'remove',
  'ember_n',
  'ember_d',
  'house_catch',
  'house_embers',
  'fire_rated',
  'warn_km',
  'warn_delay',
  'drive',
  'depart_min',
  'lane_cap',
  'shield_catch',
  'lane_jump',
  'evac',
]
export const RESULTS = [
  'burnt_ha',
  'burnt_city_ha',
  'homes_ha',
  'shield_ha',
  'people_burnt',
  'embers',
  'embers_inside',
  'starts_inside',
  'first_inside',
  'crossed_contact',
  'starts_homes',
  'starts_bush',
  'starts_grass',
  'rooms_hit',
  'farthest_ember',
  'warned',
  'caught_home',
  'caught_road',
  'reached',
  'walked',
  'still_moving',
  'clear95',
  'courts_full',
  'worst_node',
  'worst_node_caught',
  'overflow',
  'edge_cells',
]
/* PNG used as a lossless box of bytes: three layers per file */
async function planes(url) {
  const b = await createImageBitmap(await (await fetch(url)).blob(), {
      colorSpaceConversion: 'none',
      premultiplyAlpha: 'none',
    }),
    c = document.createElement('canvas')
  c.width = b.width
  c.height = b.height
  const x = c.getContext('2d', { willReadFrequently: true })
  x.drawImage(b, 0, 0)
  return x.getImageData(0, 0, c.width, c.height).data
}
export async function loadCity(base = './', tick = () => {}) {
  let done = 0
  const step = async p => {
      const v = await p
      tick(++done / 7)
      return v
    },
    buf = u =>
      fetch(base + 'data/' + u).then(r => {
        if (!r.ok) throw Error(u + ' ' + r.status)
        return r.arrayBuffer()
      })
  const [a, b, lines, bl, gr, pins] = await Promise.all([
    step(planes(base + 'data/layers1.png')),
    step(planes(base + 'data/layers2.png')),
    step(planes(base + 'data/lines.png')),
    step(buf('buildings.bin')),
    step(buf('ground.bin')),
    step(fetch(base + 'data/pins.json').then(r => r.json())),
  ])
  const N = W * H,
    u8 = () => new Uint8Array(N),
    fuel = u8(),
    alt = u8(),
    part = u8(),
    cty = u8(),
    edge = u8(),
    wall = new Uint16Array(N)
  for (let i = 0, o = 0; i < N; i++, o += 4) {
    fuel[i] = a[o]
    alt[i] = a[o + 1]
    part[i] = a[o + 2] & 15
    cty[i] = (a[o + 2] >> 4) & 1
    wall[i] = (b[o] << 8) | b[o + 1]
    edge[i] = b[o + 2]
  }
  const e = 336 * 296 * 2,
    elev = new Int16Array(gr, 0, 336 * 296),
    pop = new Float32Array(gr, e, 168 * 148),
    courts = new Int32Array(gr, e + 168 * 148 * 4)
  return {
    fuel,
    alt,
    part,
    city: cty,
    edge,
    wall,
    elev,
    pop,
    courts,
    courtAt: new Set(courts),
    lines: new Uint8Array(lines.buffer),
    buildings: new Int16Array(bl),
    pins,
  }
}
export class Core {
  constructor(city, base = './') {
    this.n = 0
    this.wait = new Map()
    const { fuel, alt, part, city: c, wall, edge, pop, courts, elev } = city,
      bytes = Uint8Array.from(atob(wasm), ch => ch.charCodeAt(0))
    this.ready = (async () => {
      const src = await (await fetch(new URL('worker.js', import.meta.url))).text()
      this.w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })))
      await new Promise((ok, no) => {
        this.w.onerror = e => no(Error('The simulation could not start: ' + e.message))
        this.w.onmessage = ok
        this.w.postMessage({ wasm: bytes.buffer, init: { fuel, alt, part, city: c, wall, edge, pop, courts, elev } })
      })
      this.w.onmessage = ({ data }) => {
        this.wait.get(data.id)?.(data)
        this.wait.delete(data.id)
      }
    })()
  }
  /* params as in fire.h; cells = grid indexes to light; layers = edited fuel, part and wall, only when they changed */
  run({ params, cells, layers }) {
    return new Promise(ok => {
      const id = ++this.n
      this.wait.set(id, ok)
      this.w.postMessage({ id, params, cells, layers, names: PARAMS, results: RESULTS })
    })
  }
}
