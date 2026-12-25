// Runs the C core (core.wasm) off the main thread. Same code as the batch runs, so results match them exactly.
let x, P, R, mem
const view = (T, k, n) => new T(mem.buffer, x.ptr(k), n)
onmessage = async ({ data: m }) => {
  if (m.init) {
    x = (await WebAssembly.instantiate(m.wasm, {})).instance.exports
    mem = x.memory
    x.init()
    const { fuel, alt, part, city, wall, edge, pop, courts, elev } = m.init
    const put = (k, a) => new Uint8Array(mem.buffer).set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), x.ptr(k))
    put(0, fuel)
    put(1, alt)
    put(2, part)
    put(3, city)
    put(4, wall)
    put(5, edge)
    put(6, pop)
    put(7, courts)
    const e = x.grab(elev.byteLength)
    new Uint8Array(mem.buffer).set(new Uint8Array(elev.buffer, elev.byteOffset, elev.byteLength), e)
    x.city(e, 336, 296, courts.length)
    return postMessage({ ready: 1 })
  }
  if (m.layers) {
    const { fuel, part, wall } = m.layers
    view(Uint8Array, 0, fuel.length).set(fuel)
    view(Uint8Array, 2, part.length).set(part)
    view(Uint16Array, 4, wall.length).set(wall)
    x.edited()
  }
  const t0 = performance.now()
  x.defaults()
  let p = view(Float32Array, 8, m.names.length)
  for (const k in m.params) p[m.names.indexOf(k)] = m.params[k]
  view(Int32Array, 22, m.cells.length).set(m.cells)
  x.run(m.cells.length)
  p = view(Float32Array, 8, m.names.length) // memory may have grown and moved the old view
  const N = 2680 * 2360,
    nt = x.count(1),
    ne = x.count(0),
    FR = 180,
    r = view(Float32Array, 9, m.results.length),
    out = {
      id: m.id,
      ms: performance.now() - t0,
      result: Object.fromEntries(m.results.map((n, i) => [n, r[i]])),
      params: Object.fromEntries(m.names.map((n, i) => [n, p[i]])),
    }
  out.arr = view(Float32Array, 10, N).slice()
  out.eff = view(Uint8Array, 11, N).slice()
  out.touched = view(Int32Array, 23, nt).slice()
  out.embers = view(Int32Array, 12, ne * 5).slice()
  out.wx = [18, 19, 20, 21].map(k => view(Float32Array, k, FR).slice())
  if (p[m.names.indexOf('evac')] > 0) {
    const S = 134 * 118,
      M = 168 * 148
    out.smoke = view(Uint8Array, 13, FR * S).slice()
    out.dir = view(Uint8Array, 14, FR * M).slice()
    out.move = view(Uint16Array, 15, FR * M).slice()
    out.safe = view(Uint16Array, 16, FR * M).slice()
    out.left = view(Uint16Array, 17, FR * M).slice()
  }
  postMessage(
    out,
    [out.arr, out.eff, out.touched, out.embers, out.smoke, out.dir, out.move, out.safe, out.left]
      .filter(Boolean)
      .map(a => a.buffer),
  )
}
