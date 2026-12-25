import { createScene, cellToWorld, W, H } from './scene.js'
import { loadCity, Core } from './city.js'
import { report } from './report.js'
const $ = i => document.getElementById(i),
  clamp = (v, a, b) => Math.max(a, Math.min(b, v)),
  mix = (a, b, k) => a + (b - a) * k,
  ease = k => k * k * (3 - 2 * k)
const nf = new Intl.NumberFormat('en-AU'),
  round = n =>
    nf.format(
      n < 100
        ? Math.round(n)
        : n < 1e4
          ? Math.round(n / 10) * 10
          : n < 1e6
            ? Math.round(n / 1e3) * 1e3
            : Math.round(n / 1e5) * 1e5,
    ),
  hhmm = t => {
    const m = Math.round(t / 60) + 360
    return `${String((m / 60) | 0).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  },
  hr = h => hhmm((h - 6) * 3600)
const quiet = matchMedia('(prefers-reduced-motion:reduce)').matches,
  phone = Math.min(innerWidth, innerHeight) < 700,
  query = new URLSearchParams(location.search),
  film = query.has('film') // ?film: no clock, frames are stepped from outside. ?quality=low, ?res=0.5: for slow machines

/* ---------- start-up */
const bar = k => {
  $('loadB').style.width = Math.round(k * 100) + '%'
}
let city, core, view, search
try {
  city = await loadCity('./', k => bar(k * 0.7))
  $('loadT').textContent = 'Starting the fire model'
  core = new Core(city)
  search = await (await fetch('data/search.json')).json()
  await core.ready
  bar(0.85)
  view = createScene($('c'), city, film ? 'film' : query.get('quality') || (phone ? 'low' : 'high'))
} catch (e) {
  $('loadT').textContent = /WebGL|context/i.test(e.message)
    ? 'This page needs WebGL 2. Try a current version of Chrome, Edge, Firefox or Safari.'
    : 'The page could not start. ' + e.message
  throw e
}

document.getElementById('sub').hidden = false
const base = { fuel: city.fuel.slice(), part: city.part.slice(), wall: city.wall.slice() },
  PARTS = [
    ['Farm belt', 192],
    ['Rim stack, 400 m', 2],
    ['Shield Rim, 300 m', 4],
    ['Fire Rivers', 8],
    ['Bulkheads', 16],
    ['Rings round the bush reserves', 32],
    ['20 m lanes between blocks', 256],
  ]
const S = {
  params: {
    seed: 1,
    t0: 28800,
    wind: 58,
    dir_a: 315,
    dir_b: 225,
    t_change: 41400,
    temp: 45,
    rh: 6,
    wall_fail: 0.1,
    fire_rated: 0.5,
    remove: 0,
    evac: 1,
  },
  cell: 0,
  R: null,
  t: 28800,
  playing: false,
  mode: 'hunt',
  tool: null,
  dirty: false,
  follow: true,
  busy: false,
  label: '',
}

/* ---------- camera: heavy, critically damped */
const cam = { x: 0, z: 0, d: 700, az: -0.5, tilt: 0.5 },
  want = { ...cam },
  vel = { x: 0, z: 0, d: 0, az: 0, tilt: 0 }
const big = film ? 1.6 : 1 // map lettering
const LOWEST = 3.75 // 150 m in the drawn height
function place() {
  const c = view.cam,
    h = view.heightAt(cam.x, cam.z),
    lx = Math.sin(cam.az),
    lz = -Math.cos(cam.az),
    x = cam.x - lx * cam.d * Math.cos(cam.tilt),
    z = cam.z - lz * cam.d * Math.cos(cam.tilt)
  const y = Math.max(h + cam.d * Math.sin(cam.tilt), view.heightAt(x, z) + LOWEST)
  c.position.set(x, y, z)
  c.lookAt(cam.x, h + (cam.up || 0), cam.z)
}
function settle(dt, stiff = 3.2) {
  for (const k in vel) {
    let e = want[k] - cam[k]
    if (k === 'az') e = Math.atan2(Math.sin(e), Math.cos(e))
    const a = stiff * stiff * e - 2 * stiff * vel[k]
    vel[k] += a * dt
    cam[k] += vel[k] * dt
  }
}
const jump = v => {
  Object.assign(want, v)
  Object.assign(cam, v)
  for (const k in vel) vel[k] = 0
}
const fit = () => (innerWidth > 820 ? 1 : 1.55)

/* ---------- running a fire */
let runs = 0
async function run({ cell = S.cell, params = {}, quietly } = {}) {
  Object.assign(S.params, params)
  S.cell = cell
  const id = ++runs
  S.busy = true
  document.body.style.cursor = 'progress'
  const R = await core.run({
    params: { ...S.params },
    cells: Array.isArray(cell) ? cell : [cell],
    layers: S.dirty ? { fuel: city.fuel, part: city.part, wall: city.wall } : undefined,
  })
  S.dirty = false
  if (id !== runs) return
  document.body.style.cursor = ''
  S.busy = false
  S.R = R
  digest(R)
  view.setFire(R)
  S.t = clamp(S.t, S.params.t0, 64800)
  if (!quietly) S.t = S.params.t0
  view.setTime(S.t)
  drawChart()
  tell()
  return R
}
/* what the sentences and the timeline need, every ten minutes */
function digest(R) {
  const n = 109,
    A = R.arr,
    T = R.touched,
    ha = new Float64Array(n),
    ppl = new Float64Array(n),
    near = new Float32Array(n).fill(9e3),
    ins = new Float64Array(n),
    den = new Float32Array(168 * 148),
    live = f => f === 8 || f === 9 || f === 12
  for (let i = 0; i < W * H; i++) if (live(R.eff[i])) den[(((i / W) | 0) >> 4) * 168 + ((i % W) >> 4)]++
  let head = null,
    hot = 1e9
  for (const c of T) {
    const k = Math.min(n - 1, Math.ceil(A[c] / 600)),
      f = R.eff[c]
    if (f === 13) continue
    ha[k] += 0.25
    if (live(f)) {
      const m = (((c / W) | 0) >> 4) * 168 + ((c % W) >> 4)
      ppl[k] += city.pop[m] / den[m]
    }
    const e = city.edge[c]
    if (e >= 100) near[k] = Math.min(near[k], (e - 100) * 50)
    if (city.city[c]) ins[k] += 0.25
    const q = e >= 100 ? (e - 100) * 50 : -e * 20
    if (q < hot - 1 || (q < 0 && !head?.inside)) {
      hot = q
      head = { c, t: A[c], inside: q < 0 }
    }
  }
  for (let k = 1; k < n; k++) {
    ha[k] += ha[k - 1]
    ppl[k] += ppl[k - 1]
    ins[k] += ins[k - 1]
    near[k] = Math.min(near[k], near[k - 1])
  }
  const f32 = new Float32Array(R.embers.buffer),
    over = new Float64Array(n)
  for (let i = 0; i < R.embers.length; i += 5) {
    const a = R.embers[i + 2],
      b = R.embers[i + 3]
    if (city.city[b] && !city.city[a]) over[clamp(Math.ceil(f32[i + 1] / 600), 0, n - 1)]++
  }
  for (let k = 1; k < n; k++) over[k] += over[k - 1]
  const told = new Float64Array(n),
    safe = new Float64Array(n)
  if (R.safe)
    for (let k = 0; k < n; k++) {
      let s = 0,
        l = 0
      for (let m = 0; m < 168 * 148; m++) {
        s += R.safe[k * 24864 + m]
        if (city.pop[m] > 1) l += Math.max(0, city.pop[m] - R.left[k * 24864 + m])
      }
      safe[k] = s
      told[k] = l
    }
  Object.assign(R, { ha, ppl, near, ins, over, told, safeN: safe, head })
}
const at = (a, t) => {
  const k = clamp(t / 600, 0, 108),
    i = k | 0
  return mix(a[i], a[Math.min(108, i + 1)], k - i)
}

function tell() {
  $('time').textContent = hhmm(S.t)
  $('chart').setAttribute('aria-valuenow', (6 + S.t / 3600).toFixed(2))
  $('chart').setAttribute('aria-valuetext', hhmm(S.t))
  if (!S.R) return
  const R = S.R,
    p = R.params,
    t = S.t,
    k = clamp((t / 600) | 0, 0, 179),
    out = []
  const ha = at(R.ha, t),
    inside = at(R.ins, t),
    ppl = at(R.ppl, t),
    near = R.near[clamp(Math.ceil(t / 600), 0, 108)],
    over = Math.floor(at(R.over, t)),
    safe = at(R.safeN, t)
  if (t <= p.t0 + 60)
    out.push(
      `${Math.round(R.wx[2][k])}°C, humidity ${Math.round(R.wx[3][k])}%, wind ${Math.round(R.wx[0][k])} km/h. The fire starts now.`,
    )
  else {
    out.push(
      inside > 0.1
        ? `<b>Fire is inside the wall.</b> ${ppl >= 1 ? `Blocks where ${round(ppl)} people live have caught.` : 'It is burning parkland and has not reached a home.'}`
        : near < 60
          ? '<b>The front is at the ring road.</b>'
          : near < 4900
            ? `The front is <b>${(near / 1000).toFixed(1)} km</b> from the ring road.`
            : city.city[S.cell]
              ? 'The fire has just started, inside the wall.'
              : `The fire has burnt ${round(ha)} hectares, more than 5 km from the city.`,
    )
    if (over && inside < 0.1)
      out.push(`${over === 1 ? 'One tracked ember has' : `${nf.format(over)} tracked embers have`} come down inside.`)
    if (t > p.t_change && t < p.t_change + 4500) out.push('The wind has swung to the south-west.')
    if (safe > 500) out.push(`${round(safe)} people have reached a refuge.`)
    if (t >= 64700)
      ((out.length = 0),
        out.push(
          `By midnight: ${round(ha)} hectares burnt, ${ppl < 1 ? 'no homes lost' : `blocks holding <b>${round(ppl)} people</b> lost`}, ${round(R.result.reached + R.result.walked)} people sheltered.`,
        ))
  }
  $('say').innerHTML = out.join(' ')
}

/* ---------- weather strip: the timeline is the day's forecast chart */
const cv = $('chart').firstElementChild
function drawChart() {
  const r = $('chart').getBoundingClientRect(),
    dpr = Math.min(2, devicePixelRatio || 1),
    w = r.width,
    h = r.height
  cv.width = w * dpr
  cv.height = h * dpr
  const g = cv.getContext('2d')
  g.scale(dpr, dpr)
  g.clearRect(0, 0, w, h)
  if (!S.R) return
  const R = S.R,
    small = w < 520,
    L = 8,
    X = t => L + ((w - L - 22) * t) / 64800,
    yb = h - 24,
    INK = '#161615'
  g.font = '400 13px Overpass, Arial, sans-serif'
  g.fillStyle = '#5c5b58'
  g.textAlign = 'center'
  for (let q = small ? 8 : 7; q <= 24; q += small ? 4 : 1) {
    if (!small && q % 2) continue
    g.fillText(hr(q).replace('24:00', '24:00'), clamp(X((q - 6) * 3600), 20, w - 20), h - 7)
    g.fillStyle = '#d3d1cc'
    g.fillRect(X((q - 6) * 3600), 8, 1, yb - 8)
    g.fillStyle = '#5c5b58'
  }
  const top = Math.max(1, R.ha[108])
  g.beginPath()
  g.moveTo(X(0), yb)
  for (let k = 0; k < 109; k++) g.lineTo(X(k * 600), yb - Math.sqrt(R.ha[k] / top) * (yb - 46))
  g.lineTo(X(64800), yb)
  g.fillStyle = '#e9e5de'
  g.fill()
  const Tm = v => yb - 6 - ((v - 12) / 38) * (yb - 44)
  g.beginPath()
  for (let k = 0; k < 108; k++) g.lineTo(X(k * 600 + 300), Tm(R.wx[2][k]))
  g.strokeStyle = '#c4261a'
  g.lineWidth = 2
  g.stroke()
  g.strokeStyle = INK
  g.fillStyle = INK
  g.lineWidth = 1.5
  for (let k = small ? 6 : 3; k < 108; k += small ? 12 : 6) {
    const u = R.wx[0][k],
      a = ((R.wx[1][k] + 180) * Math.PI) / 180,
      x = X(k * 600),
      y = 24,
      l = 5 + u * 0.16,
      dx = Math.sin(a),
      dy = -Math.cos(a)
    g.beginPath()
    g.moveTo(x - dx * l, y - dy * l)
    g.lineTo(x + dx * l, y + dy * l)
    g.stroke()
    g.beginPath()
    g.moveTo(x + dx * (l + 4), y + dy * (l + 4))
    g.lineTo(x + dx * l - dy * 3.6, y + dy * l + dx * 3.6)
    g.lineTo(x + dx * l + dy * 3.6, y + dy * l - dx * 3.6)
    g.fill()
  }
  const ch = R.params.t_change
  if (ch < 64800) {
    const x = X(ch)
    g.strokeStyle = g.fillStyle = '#1b4f8f'
    g.lineWidth = 2
    g.beginPath()
    g.moveTo(x, 40)
    g.lineTo(x, yb)
    g.stroke()
    for (let y = 46; y < yb - 8; y += 15) {
      g.beginPath()
      g.moveTo(x, y)
      g.lineTo(x + 7, y + 5)
      g.lineTo(x, y + 10)
      g.fill()
    }
    if (!small) {
      g.textAlign = 'left'
      g.font = '600 13px Overpass, Arial, sans-serif'
      g.fillText('wind change', x + 11, 52)
    }
  }
  if (!small) {
    g.textAlign = 'left'
    g.font = '600 13px Overpass, Arial, sans-serif'
    const mx = Math.max(...R.wx[2].slice(0, 108))
    g.fillStyle = '#c4261a'
    g.fillText(`${Math.round(mx)}°C`, X(9 * 3600) - 14, Tm(mx) - 7)
    g.fillStyle = '#5c5b58'
    const xe = X(64800) - 4
    g.textAlign = 'right'
    g.fillText(`${round(R.ha[108])} ha burnt`, xe, yb - (yb - 46) - 5)
  }
  {
    const x = X(R.params.t0)
    g.fillStyle = '#c4261a'
    g.beginPath()
    g.moveTo(x, yb - 11)
    g.lineTo(x + 5, yb)
    g.lineTo(x - 5, yb)
    g.fill()
  }
  const x = X(S.t)
  g.fillStyle = INK
  g.fillRect(x - 1, 6, 2.5, yb - 6)
  g.beginPath()
  g.moveTo(x - 6, 3)
  g.lineTo(x + 6.5, 3)
  g.lineTo(x + 0.2, 12)
  g.fill()
  drawChart.X = L
  drawChart.W = w - L - 22
}
function scrub(e) {
  const r = $('chart').getBoundingClientRect()
  S.t = clamp(((e.clientX - r.left - drawChart.X) / drawChart.W) * 64800, 0, 64800)
  shots = null
  view.setTime(S.t)
  drawChart()
  tell()
}
$('chart').addEventListener('pointerdown', e => {
  if (!S.R) return
  $('chart').setPointerCapture(e.pointerId)
  play(false)
  scrub(e)
})
$('chart').addEventListener('pointermove', e => e.buttons && S.R && scrub(e))
$('chart').addEventListener('keydown', e => {
  const d = { ArrowLeft: -600, ArrowRight: 600, PageDown: -3600, PageUp: 3600 }[e.key]
  if (d) {
    e.preventDefault()
    S.t = clamp(S.t + d, 0, 64800)
    view.setTime(S.t)
    drawChart()
    tell()
  }
})
function play(on) {
  if (on && S.t > 64700) S.t = S.params.t0
  S.playing = on
  $('play').innerHTML = on
    ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1h4v14H3zM9 1h4v14H9z"/></svg><span>Pause</span>'
    : '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1l11 7-11 7z"/></svg><span>Play</span>'
}
$('play').onclick = () => {
  if (S.R) play(!S.playing)
}

/* ---------- shots: worked out from where this fire first reaches the city */
let shots = null,
  shotT = 0,
  onEnd = null
function stage(R) {
  const [ix, iz] = cellToWorld(S.cell % W, (S.cell / W) | 0),
    h = R.head ? R.head.c : S.cell,
    [hx, hz] = cellToWorld(h % W, (h / W) | 0)
  let d = Math.hypot(hx - ix, hz - iz),
    az
  if (d < 12) {
    const a = ((S.params.dir_a + 180) * Math.PI) / 180
    az = a + Math.PI
  } else az = Math.atan2(ix - hx, -(iz - hz))
  return { ix, iz, hx, hz, d, az, arrive: R.head ? R.head.t : S.params.t0 + 3600 }
}
/* each shot: real seconds, model time from and to, camera from and to */
function direct(R) {
  const p = S.params,
    m = fit(),
    ch = Math.min(p.t_change, 60000),
    T = R.touched,
    A = R.arr,
    inside = city.city[S.cell]
  /* from the south-west, so that the smoke leans away from the camera before the change and after it */
  if (!inside) {
    const g = stage(R),
      P = { x: g.hx, z: g.hz },
      arr = clamp(g.arrive, p.t0 + 2400, 60000),
      mid = { x: (g.ix + P.x) / 2, z: (g.iz + P.z) / 2 },
      size = clamp(g.d, 45, 220) * m,
      turn = Math.max(ch, arr)
    return [
      {
        s: 6,
        t: [arr - 2100, arr + 900],
        a: { ...mid, d: size * 1.95, az: 0.8, tilt: 0.56, up: 0 },
        b: { ...mid, d: size * 1.6, az: 0.66, tilt: 0.5, up: 0 },
      },
      {
        s: 6,
        t: [arr + 600, Math.max(arr + 1800, ch - 900)],
        a: { ...P, d: 62 * m, az: 0.92, tilt: 0.62, up: 0 },
        b: { ...P, d: 46 * m, az: 0.74, tilt: 0.54, up: 0 },
      },
      {
        s: 8,
        t: [turn - 600, turn + 4500],
        a: { ...mid, d: size * 1.7, az: 0.54, tilt: 0.5, up: 0 },
        b: { ...mid, d: size * 1.35, az: 0.38, tilt: 0.43, up: 0 },
      },
      {
        s: 8,
        t: [turn + 3300, Math.min(64800, turn + 5100)],
        a: { ...P, d: size * 0.92, az: -0.6, tilt: 0.34, up: 0 },
        b: { ...P, d: size * 1.22, az: -0.78, tilt: 0.37, up: 0 },
      },
    ]
  }
  let x = 0,
    z = 0,
    r = 0
  for (const c of T) {
    const [a, b] = cellToWorld(c % W, (c / W) | 0)
    x += a
    z += b
  }
  x /= T.length || 1
  z /= T.length || 1
  for (const c of T) {
    const [a, b] = cellToWorld(c % W, (c / W) | 0)
    r = Math.max(r, Math.min(40, Math.hypot(a - x, b - z)))
  }
  r = Math.max(9, r)
  /* follow the fire while it is alive, then come back to the block after dark */
  const q = f => A[T[Math.min(T.length - 1, (T.length * f) | 0)]] || p.t0,
    mid = q(0.45),
    late = Math.max(q(0.95), mid + 1800),
    P = { x, z },
    blaze = { x: 0, z: 0 }
  let n = 0
  for (const c of T)
    if (A[c] < mid + 900 && A[c] > mid - 2400) {
      const [a, b] = cellToWorld(c % W, (c / W) | 0)
      blaze.x += a
      blaze.z += b
      n++
    }
  if (n) ((blaze.x /= n), (blaze.z /= n))
  else Object.assign(blaze, P)
  const down = ((p.dir_a + 180) * Math.PI) / 180,
    /* low and side-on to the wind, so the smoke leans across the picture and the towers give it a scale */
    list = [
      {
        s: 7,
        t: [Math.max(p.t0, mid - 2700), mid + 300],
        a: { ...blaze, d: Math.max(25, r * 2.7) * m, az: down - 1.2, tilt: 0.3, up: 0.8 },
        b: { ...blaze, d: Math.max(14.5, r * 1.6) * m, az: down - 0.92, tilt: 0.23, up: 0.8 },
      },
      {
        s: 8,
        t: [mid + 300, Math.max(mid + 1800, (mid + late) / 2)],
        a: { ...blaze, d: Math.max(13, r * 1.45) * m, az: down + 0.78, tilt: 0.2, up: 0.8 },
        b: { ...P, d: Math.max(19, r * 2.1) * m, az: down + 1.12, tilt: 0.25, up: 0.6 },
      },
    ]
  if (late > ch - 600)
    list.push({
      s: 7,
      t: [ch - 1500, Math.min(ch + 7200, 56000)],
      a: { ...P, d: r * 4.4 * m, az: 0.45, tilt: 0.46, up: 0 },
      b: { ...P, d: r * 3.6 * m, az: 0.28, tilt: 0.4, up: 0 },
    })
  list.push({
    s: 8,
    t: [Math.max(47400, late), 51300],
    a: { ...P, d: r * 1.7 * m, az: down - 0.4, tilt: 0.44, up: 0 },
    b: { ...P, d: r * 2.5 * m, az: down - 0.75, tilt: 0.4, up: 0 },
  })
  return list
}
const roll = (list, end) => {
  shots = list.map(s => ({ ...s, t: [Math.min(s.t[0], 64700), Math.min(64800, Math.max(s.t[1], s.t[0] + 600))] }))
  shotT = 0
  onEnd = end
  play(true)
  S.follow = false
}

/* ---------- the search, replayed from its log */
let hunt = null
const TR = search.trace
function huntAt(sec) {
  return clamp(Math.floor((sec / search.seconds) * TR.length), 0, TR.length)
}
function startHunt() {
  shots = null
  play(false)
  S.t = S.params.t0
  view.setTime(S.t)
  drawChart()
  $('time').textContent = hhmm(S.t)
  $('say').textContent = ''
  hunt = { from: performance.now() / 1000, n: 0, done: false }
  Object.assign(want, {
    x: 0,
    z: innerWidth > 820 ? 20 : -20,
    d:
      innerWidth > 820 ? Math.max(1980, (1980 * 1.45) / (innerWidth / innerHeight)) : (2180 * innerHeight) / innerWidth,
    az: 0,
    tilt: 1.12,
  })
  $('huntH').textContent = 'Searching for the worst fire'
  $('huntB').innerHTML = ''
  $('trace').style.display = ''
  $('traceN').textContent = search.source
  paintHunt()
}
function paintHunt() {
  const n = hunt ? hunt.n : TR.length,
    upto = TR.slice(0, n),
    best = upto.reduce((b, r) => (r[2] > b ? r[2] : b), 0)
  $('huntP').textContent =
    hunt && !hunt.done
      ? `${nf.format(n)} of ${nf.format(TR.length)} fires tried. Worst so far burns the blocks of ${round(best)} people.`
      : search.text
  const c = $('trace'),
    w = c.clientWidth || 300,
    h = 118,
    dpr = Math.min(2, devicePixelRatio || 1)
  c.width = w * dpr
  c.height = h * dpr
  const g = c.getContext('2d')
  g.scale(dpr, dpr)
  const top = Math.max(...search.best, ...search.randomBest) * 1.08,
    X = i => (i / TR.length) * (w - 74),
    Y = v => h - 18 - (v / top) * (h - 34)
  g.strokeStyle = '#161615'
  g.fillStyle = '#161615'
  g.lineWidth = 1
  g.beginPath()
  g.moveTo(0, h - 17.5)
  g.lineTo(w - 74, h - 17.5)
  g.stroke()
  g.font = '400 13px Overpass, Arial, sans-serif'
  g.fillStyle = '#5c5b58'
  g.fillText(`${nf.format(TR.length)} fires`, 0, h - 3)
  for (const [arr, col, name] of [
    [search.randomBest, '#8d8b86', 'random'],
    [search.best, '#c4261a', 'search'],
  ]) {
    g.strokeStyle = col
    g.lineWidth = 2
    g.beginPath()
    let y = Y(0)
    for (let i = 0; i < Math.max(1, n); i++) {
      const v = Y(arr[i] ?? 0)
      if (i === 0) g.moveTo(0, v)
      else (g.lineTo(X(i), y), g.lineTo(X(i), v))
      y = v
    }
    g.stroke()
    g.fillStyle = col === '#c4261a' ? '#c4261a' : '#5c5b58'
    g.font = '600 13px Overpass, Arial, sans-serif'
    g.fillText(name, X(n) + 5, y + 4)
  }
}
function huntButtons(kind) {
  const B = $('huntB')
  B.innerHTML = ''
  const add = (t, f, two) => {
    const b = document.createElement('button')
    b.className = 'go' + (two ? ' two' : '')
    b.textContent = t
    b.onclick = f
    B.append(b)
  }
  if (kind === 'found') add('Play the worst fire', () => worst(null))
  else {
    for (const o of search.options) if (o.id !== kind) add(o.button, () => worst(o))
    if (kind !== 'worst') add('Play it on the plan as drawn', () => worst(null), true)
  }
  add('Watch the search again', startHunt, true)
}
function edits(list) {
  city.fuel.set(base.fuel)
  city.part.set(base.part)
  city.wall.set(base.wall)
  if (list) for (const [i, n, v] of list) for (let k = i; k < i + n; k++) setCell(k, v)
  S.dirty = true
}
const setCell = (k, v) => {
  city.fuel[k] = v
  city.part[k] = v === 5 ? 4 : 0
  city.wall[k] = v === 5 ? 20000 + (((k / W) | 0) >> 4) * 168 + ((k % W) >> 4) : 0
}
async function worst(o, end) {
  hunt = null
  strokes = o?.cells.length ? o.lines : []
  $('huntB')
    .querySelectorAll('button')
    .forEach(b => (b.disabled = true))
  edits(o?.cells.length ? o.cells : null)
  const w = search.worst,
    q = o || w
  await run({ cell: o?.cell || w.cell, params: { ...w.params, remove: 0, evac: 1, ...(o ? o.params : {}) } })
  syncUI()
  $('huntH').textContent = q.title
  $('huntP').textContent = q.text
  $('trace').style.display = 'none'
  $('traceN').textContent = q.note
  huntButtons(o ? o.id : 'worst')
  lead ||= direct(S.R)
  roll(o ? lead : (lead = direct(S.R)), end)
}
let lead = null

/* ---------- controls */
const syncUI = () => {
  const p = S.params,
    set = (i, v, t) => {
      $('i-' + i).value = v
      $('v-' + i).textContent = t
    }
  set('t0', 6 + p.t0 / 3600, hhmm(p.t0))
  set('wind', p.wind, Math.round(p.wind) + ' km/h')
  set('temp', p.temp, Math.round(p.temp) + '°C')
  set('rh', p.rh, Math.round(p.rh) + '%')
  const ch = 6 + p.t_change / 3600
  set('ch', Math.min(24, ch), ch >= 24 ? 'never' : hhmm(p.t_change))
  set('fail', p.wall_fail * 100, Math.round(p.wall_fail * 100) + '%')
  document.querySelectorAll('[name=homes]').forEach(r => (r.checked = Math.abs(+r.value - p.fire_rated) < 0.06))
  $('parts')
    .querySelectorAll('input')
    .forEach(c => (c.checked = !(p.remove & c.value)))
}
PARTS.forEach(([n, b]) => {
  const l = document.createElement('label')
  l.className = 'c'
  l.innerHTML = `<input type="checkbox" value="${b}" id="k-${b}">`
  l.append(n)
  $('parts').append(l)
})
let later
const soon = f => {
    clearTimeout(later)
    later = setTimeout(f, 220)
  },
  again = o =>
    soon(async () => {
      if (!S.cell) return
      shots = null
      lead = null
      await run(o)
      play(true)
      S.follow = true
    })
for (const [i, f] of Object.entries({
  t0: v => ({ t0: (v - 6) * 3600 }),
  wind: v => ({ wind: v }),
  temp: v => ({ temp: v }),
  rh: v => ({ rh: v }),
  ch: v => ({ t_change: v >= 24 ? 90000 : (v - 6) * 3600 }),
  fail: v => ({ wall_fail: v / 100 }),
})) {
  $('i-' + i).oninput = e => {
    Object.assign(S.params, f(+e.target.value))
    syncUI()
  }
  $('i-' + i).onchange = () => i !== 'fail' && again()
}
document.querySelectorAll('[name=homes]').forEach(
  r =>
    (r.onchange = () => {
      S.params.fire_rated = +r.value
    }),
)
$('parts').onchange = () => {
  let m = 0
  $('parts')
    .querySelectorAll('input')
    .forEach(c => {
      if (!c.checked) m |= +c.value
    })
  S.params.remove = m
}
$('again').onclick = () => again({ params: { seed: 1 + Math.floor(Math.random() * 9999) } })
$('rerun').onclick = () => again()
const tools = { 'p-gap': 3, 'p-wall': 5, 'p-erase': -1 }
for (const k in tools)
  $(k).onclick = () => {
    S.tool = S.tool === tools[k] ? null : tools[k]
    for (const q in tools) $(q).setAttribute('aria-pressed', S.tool === tools[q])
    $('c').classList.toggle('aim', S.tool != null)
  }
$('p-clear').onclick = () => {
  strokes = []
  edits(null)
  show()
}
function show() {
  for (let i = 0; i < W * H; i++) {
    view.effD[i * 2] = city.fuel[i]
    view.effD[i * 2 + 1] = city.part[i] | (city.city[i] << 4) | (view.lawn.has(i) ? 32 : 0)
  }
  view.tEff.needsUpdate = true
}
let last = null,
  strokes = []
function brush(e) {
  const c = view.pick((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2)
  if (!c) return
  if (S.tool < 0)
    strokes = strokes
      .flatMap(q =>
        q.p.reduce(
          (o, w) => (Math.hypot(w[0] - c[0], w[1] - c[1]) > 5 ? o.at(-1).p.push(w) : o.push({ v: q.v, p: [] }), o),
          [{ v: q.v, p: [] }],
        ),
      )
      .filter(q => q.p.length)
  else if (last) strokes.at(-1).p.push(c)
  else strokes.push({ v: S.tool, p: [c] })
  const a = last || c,
    n = Math.max(Math.abs(c[0] - a[0]), Math.abs(c[1] - a[1]), 1),
    r = S.tool === 3 ? 4 : 2
  for (let i = 0; i <= n; i++) {
    const x = Math.round(mix(a[0], c[0], i / n)),
      y = Math.round(mix(a[1], c[1], i / n))
    for (let q = -r; q < r; q++)
      for (let p = -r; p < r; p++) {
        const X = x + p,
          Y = y + q
        if (X < 0 || Y < 0 || X >= W || Y >= H) continue
        const k = Y * W + X
        if (base.fuel[k] === 0 && !city.city[k]) continue
        if (S.tool < 0) {
          city.fuel[k] = base.fuel[k]
          city.part[k] = base.part[k]
          city.wall[k] = base.wall[k]
        } else setCell(k, S.tool)
        view.effD[k * 2] = city.fuel[k]
        view.effD[k * 2 + 1] = city.part[k] | (city.city[k] << 4) | (view.lawn.has(k) ? 32 : 0)
      }
  }
  last = c
  S.dirty = true
  view.tEff.needsUpdate = true
}
/* on a phone the menu lies over the map: swipe it down for the whole map, up to get it back */
const small = () => innerWidth <= 820,
  PEEK = 65
function fold(shut) {
  $('side').classList.toggle('shut', shut)
  document.body.classList.toggle('shut', shut)
  $('grip').setAttribute('aria-expanded', !shut)
  $('grip').setAttribute('aria-label', shut ? 'Show the menu' : 'Hide the menu')
}
const folded = () => $('side').classList.contains('shut')
$('grip').onclick = () => fold(!folded())
/* scrolling the menu with a finger that lands on a slider must not move the slider */
for (const r of document.querySelectorAll('#side input[type=range]')) {
  let was = null
  r.addEventListener('pointerdown', e => (was = e.pointerType === 'touch' ? r.value : null), true)
  r.addEventListener('pointercancel', () => {
    if (was === null || r.value === was) return
    r.value = was
    r.dispatchEvent(new Event('input'))
  })
}
{
  const side = $('side')
  let pull = null
  side.addEventListener(
    'touchstart',
    e => {
      if (!small() || e.touches.length > 1 || e.target.matches('input')) return (pull = null)
      const t = e.touches[0]
      pull = { x: t.clientX, y: t.clientY, at: e.timeStamp, last: t.clientY, v: 0, on: false, list: e.target.closest('section') }
    },
    { passive: true },
  )
  side.addEventListener(
    'touchmove',
    e => {
      if (!pull) return
      const t = e.touches[0],
        dx = t.clientX - pull.x,
        dy = t.clientY - pull.y,
        most = side.offsetHeight - PEEK
      if (!pull.on) {
        if (Math.hypot(dx, dy) < 7) return
        /* sideways, or a list that still has somewhere to scroll: not ours */
        if (Math.abs(dx) > Math.abs(dy) || (pull.list && (dy < 0 || pull.list.scrollTop > 0))) return (pull = null)
        pull.on = true
        side.classList.add('pull')
      }
      e.preventDefault()
      pull.v = mix(pull.v, (t.clientY - pull.last) / Math.max(1, e.timeStamp - pull.at), 0.6)
      pull.last = t.clientY
      pull.at = e.timeStamp
      pull.to = clamp((folded() ? most : 0) + dy, 0, most)
      side.style.transform = `translateY(${pull.to}px)`
    },
    { passive: false },
  )
  const drop = e => {
    if (pull?.on) {
      e.cancelable && e.preventDefault()
      const flick = e.timeStamp - pull.at < 90 && Math.abs(pull.v) > 0.35
      const shut = flick ? pull.v > 0 : pull.to > (side.offsetHeight - PEEK) / 2
      side.classList.remove('pull')
      side.style.transform = ''
      fold(shut)
    }
    pull = null
  }
  side.addEventListener('touchend', drop)
  side.addEventListener('touchcancel', drop)
}
const TABS = ['hunt', 'light', 'plan', 'read']
function tab(m) {
  if (m === 'read') {
    $('read').hidden = false
    $('close').focus()
    return
  }
  S.mode = m
  if (m !== 'plan') {
    S.tool = null
    for (const q in tools) $(q).setAttribute('aria-pressed', false)
  }
  if (m !== 'hunt' && hunt) hunt = null
  TABS.forEach(k => {
    $('t-' + k).setAttribute('aria-selected', k === m)
    if (k !== 'read') $(k).hidden = k !== m
  })
  $('c').classList.toggle('aim', m === 'light' || S.tool != null)
  fold(false)
  if (m === 'hunt' && $('trace').style.display !== 'none') paintHunt()
}
TABS.forEach((k, i) => {
  $('t-' + k).onclick = () => {
    if (small() && S.mode === k && k !== 'read') fold(!folded())
    else tab(k)
  }
  $('t-' + k).onkeydown = e => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
    if (d) {
      const b = $('t-' + TABS[(i + d + 4) % 4])
      b.focus()
    }
  }
})
$('close').onclick = () => {
  $('read').hidden = true
  $('t-read').focus()
}
addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('read').hidden) $('close').click()
  if (e.key === ' ' && e.target === $('c')) {
    e.preventDefault()
    $('play').click()
  }
})

/* ---------- pointer, touch, keys on the map */
const C = $('c'),
  pts = new Map()
let moved = 0,
  slop = 5,
  tapped = null,
  pinch = null
const take = () => {
  if (shots) {
    shots = null
    Object.assign(want, cam)
  }
  S.follow = false
}
C.addEventListener('contextmenu', e => e.preventDefault())
C.addEventListener('pointerdown', e => {
  C.setPointerCapture(e.pointerId)
  pts.set(e.pointerId, [e.clientX, e.clientY])
  moved = pts.size > 1 ? 99 : 0
  slop = e.pointerType === 'touch' ? 12 : 5 /* a finger is never quite still */
  last = null
  C.focus({ preventScroll: true })
  if (intro) return endIntro()
  if (S.tool != null && pts.size === 1 && e.button === 0) brush(e)
  if (pts.size === 2) {
    const [a, b] = [...pts.values()]
    pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), a: Math.atan2(b[1] - a[1], b[0] - a[0]), y: (a[1] + b[1]) / 2 }
  }
})
C.addEventListener('pointermove', e => {
  const p = pts.get(e.pointerId)
  if (!p) return
  const dx = e.clientX - p[0],
    dy = e.clientY - p[1]
  moved += Math.abs(dx) + Math.abs(dy)
  pts.set(e.pointerId, [e.clientX, e.clientY])
  if (moved < slop) return
  if (pts.size === 2) {
    take()
    const [a, b] = [...pts.values()],
      d = Math.hypot(a[0] - b[0], a[1] - b[1]),
      an = Math.atan2(b[1] - a[1], b[0] - a[0]),
      y = (a[1] + b[1]) / 2
    want.d = clamp((want.d * pinch.d) / d, 6, 3400)
    want.az -= an - pinch.a
    want.tilt = clamp(want.tilt + (y - pinch.y) * 0.004, 0.06, 1.5)
    pinch = { d, a: an, y }
    return
  }
  if (S.tool != null && !(e.buttons & 2)) return brush(e)
  take()
  C.classList.add('drag')
  if (e.buttons & 2 || e.shiftKey || e.ctrlKey) {
    want.az -= dx * 0.005
    want.tilt = clamp(want.tilt + dy * 0.004, 0.06, 1.5)
  } else {
    const k = (want.d / innerHeight) * 0.62,
      s = Math.sin(cam.az),
      c = Math.cos(cam.az),
      f = 1 / Math.max(0.35, Math.sin(cam.tilt))
    want.x = clamp(want.x - (dx * c - dy * f * -s * -1) * k, -670, 670)
    want.z = clamp(want.z - (dx * s + dy * f * c) * k, -590, 590)
  }
})
const up = e => {
  const had = pts.delete(e.pointerId)
  C.classList.remove('drag')
  if (!had || moved >= slop || e.type === 'pointercancel' || pts.size) return
  if (S.mode === 'light' && e.button === 0) {
    /* one finger also moves the map, so a fire takes two taps */
    if (e.pointerType === 'touch') {
      const was = tapped
      clearTimeout(was?.wait)
      if (!was || e.timeStamp - was.at > 400 || Math.hypot(e.clientX - was.x, e.clientY - was.y) > 40) {
        const at = { clientX: e.clientX, clientY: e.clientY }
        tapped = { at: e.timeStamp, x: e.clientX, y: e.clientY, wait: setTimeout(() => hint(at, 'Double tap to start a fire here.'), 420) }
        return
      }
      tapped = null
      $('tip').hidden = true
    }
    const c = view.pick((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2)
    if (!c) return
    const i = c[1] * W + c[0],
      f = city.fuel[i]
    if ([0, 1, 5, 9, 13].includes(f))
      return hint(
        e,
        {
          0: 'Water. Try land.',
          5: 'Wet lawn does not burn. Try a block or the bush.',
          9: 'Concrete Shield homes. Try beside them.',
        }[f] || 'Road. Try beside it.',
      )
    lead = null
    shots = null
    run({ cell: i }).then(() => {
      play(true)
      S.follow = true
    })
  }
}
C.addEventListener('pointerup', up)
C.addEventListener('pointercancel', up)
C.addEventListener(
  'wheel',
  e => {
    e.preventDefault()
    if (intro) return
    take()
    const f = Math.exp(clamp(e.deltaY, -240, 240) * 0.0011),
      c = f < 1 && view.pick((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2)
    want.d = clamp(want.d * f, 6, 3400)
    if (c) {
      const [x, z] = cellToWorld(...c)
      want.x = mix(want.x, x, 1 - f)
      want.z = mix(want.z, z, 1 - f)
    }
  },
  { passive: false },
)
C.addEventListener('keydown', e => {
  const k = want.d * 0.06,
    s = Math.sin(cam.az),
    c = Math.cos(cam.az),
    m = { ArrowUp: [s, -c], ArrowDown: [-s, c], ArrowLeft: [-c, -s], ArrowRight: [c, s] }[e.key]
  if (m) {
    e.preventDefault()
    take()
    want.x += m[0] * k
    want.z += m[1] * k
  }
  if (e.key === '+' || e.key === '=') {
    take()
    want.d *= 0.85
  }
  if (e.key === '-') {
    take()
    want.d = Math.min(3400, want.d * 1.18)
  }
})
let hinting
function hint(e, t) {
  const h = $('tip')
  h.textContent = t
  h.hidden = false
  h.style.left = clamp(e.clientX + 14, 8, innerWidth - 240) + 'px'
  h.style.top = e.clientY - 34 + 'px'
  clearTimeout(hinting)
  hinting = setTimeout(() => (h.hidden = true), 1900)
}

/* ---------- map marks */
const O = $('o'),
  PLACES = [
    ['Melbourne', -37.814, 144.963, 3],
    ['Geelong', -38.149, 144.361, 3],
    ['Melton', -37.683, 144.583, 2],
    ['Werribee', -37.9, 144.66, 2],
    ['Dandenong', -37.987, 145.215, 2],
    ['Frankston', -38.144, 145.126, 2],
    ['Craigieburn', -37.6, 144.945, 2],
    ['Sunbury', -37.577, 144.726, 1],
    ['Bacchus Marsh', -37.675, 144.439, 1],
    ['Lara', -38.022, 144.41, 1],
    ['Torquay', -38.33, 144.326, 1],
    ['Whittlesea', -37.513, 145.119, 1],
    ['Lilydale', -37.757, 145.354, 1],
    ['Pakenham', -38.071, 145.487, 1],
    ['Mornington', -38.218, 145.038, 1],
    ['Rosebud', -38.355, 144.907, 1],
    ['Kinglake', -37.532, 145.339, 1],
    ['You Yangs', -37.952, 144.422, 0],
    ['Port Phillip', -38.09, 144.85, 9],
    ['Bass Strait', -38.42, 144.62, 9],
    ['Western Port', -38.33, 145.32, 9],
  ].map(([n, la, lo, k]) => [
    n,
    ...cellToWorld((1372 + (lo - 144.963) * 8784 + 6700) / 5, (5900 - (1950 + (la + 37.814) * 11110)) / 5),
    k,
  ])
function marks(now) {
  const dpr = Math.min(2, devicePixelRatio || 1)
  if (O.width !== innerWidth * dpr || O.height !== innerHeight * dpr) {
    O.width = innerWidth * dpr
    O.height = innerHeight * dpr
  }
  const g = O.getContext('2d')
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  g.clearRect(0, 0, innerWidth, innerHeight)
  const P = (x, z, u) => {
      const p = view.project(x, z, u)
      return p && [((p[0] + 1) / 2) * innerWidth, ((1 - p[1]) / 2) * innerHeight]
    },
    halo = (t, x, y, col = '#fff') => {
      g.lineWidth = 3
      g.strokeStyle = 'rgba(20,14,10,.55)'
      g.lineJoin = 'round'
      g.strokeText(t, x, y)
      g.fillStyle = col
      g.fillText(t, x, y)
    }
  const high = (film && !hunt ? 0 : 1) * clamp((cam.d - 260) / 300, 0, 1) * (cam.tilt > 0.3 ? 1 : 0) * (intro ? 0 : 1)
  if (high > 0.02) {
    g.textAlign = 'center'
    for (const [n, x, z, k] of PLACES) {
      if ((k === 1 && cam.d > 1500 && !hunt) || (k < 2 && cam.d > 2300)) continue
      const p = P(x, z, 1)
      if (!p || p[0] < 0 || p[0] > innerWidth || p[1] < 60 || p[1] > innerHeight - 140) continue
      g.globalAlpha = high * (hunt ? 0.75 : 1)
      g.font =
        k === 9
          ? `italic 400 ${19 * big}px "Source Serif 4", Georgia, serif`
          : `${k > 2 ? 700 : 600} ${(k > 2 ? 17 : 14) * big}px Overpass, Arial, sans-serif`
      halo(n, p[0], p[1], k === 9 ? '#bfd6df' : '#fff')
    }
    g.globalAlpha = 1
  }
  if (hunt || (S.mode === 'hunt' && huntDone && !S.playing && !shots && S.t <= S.params.t0)) {
    const n = hunt ? hunt.n : TR.length
    let bi = -1
    for (let i = 0; i < n; i++) if (bi < 0 || TR[i][2] > TR[bi][2]) bi = i
    for (let i = 0; i < n; i++) {
      const [x, y, v] = TR[i],
        p = P(...cellToWorld(x, y), 0)
      if (!p) continue
      const age = ((n - i) / TR.length) * 26,
        fresh = clamp(1 - age / 1.3, 0, 1) * (hunt && !hunt.done ? 1 : 0),
        r = 1.4 + Math.sqrt(v / search.worst.score) * 11
      g.globalAlpha = v > 0 ? 0.34 + 0.6 * fresh : 0.16 + 0.5 * fresh
      g.strokeStyle = v > 0 ? '#ffb27a' : '#fff'
      g.lineWidth = 1 + fresh
      g.beginPath()
      g.arc(p[0], p[1], r + fresh * 6, 0, 7)
      g.stroke()
      if (fresh > 0.6) {
        g.fillStyle = '#fff'
        g.fillRect(p[0] - 1, p[1] - 1, 2, 2)
      }
    }
    g.globalAlpha = 1
    if (bi >= 0 && TR[bi][2] > 0) {
      const p = P(...cellToWorld(TR[bi][0], TR[bi][1]), 0)
      if (p) {
        g.strokeStyle = '#fff'
        g.lineWidth = 2
        const r = 17
        g.beginPath()
        g.arc(p[0], p[1], r, 0, 7)
        for (const [a, b] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          g.moveTo(p[0] + a * (r - 5), p[1] + b * (r - 5))
          g.lineTo(p[0] + a * (r + 9), p[1] + b * (r + 9))
        }
        g.stroke()
        g.font = `700 ${16 * big}px Overpass, Arial, sans-serif`
        const right = p[0] > innerWidth * 0.55
        g.textAlign = right ? 'right' : 'left'
        halo(`${round(TR[bi][2])} people`, p[0] + (right ? -30 : 30), p[1] + 5)
      }
    }
  } else if (S.R && !intro && !film) {
    const [x, z] = cellToWorld(S.cell % W, (S.cell / W) | 0),
      p = P(x, z, 0.2)
    if (p && cam.d > 40) {
      g.strokeStyle = '#fff'
      g.lineWidth = 2
      g.beginPath()
      g.moveTo(p[0] - 6, p[1] - 6)
      g.lineTo(p[0] + 6, p[1] + 6)
      g.moveTo(p[0] + 6, p[1] - 6)
      g.lineTo(p[0] - 6, p[1] + 6)
      g.stroke()
      if (S.t < S.params.t0 + 5400) {
        g.font = '600 14px Overpass, Arial, sans-serif'
        g.textAlign = 'left'
        halo(`starts ${hhmm(S.params.t0)}`, p[0] + 12, p[1] + 5)
      }
    }
  }
  /* what has been drawn on the plan, marked so it can be found from high up */
  if (!intro && !hunt && cam.d > 60)
    for (const { v, p } of strokes) {
      g.beginPath()
      p.forEach((c, i) => {
        const q = P(...cellToWorld(...c), 0.1)
        if (q) i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1] + 0.01)
      })
      if (p.length === 1) {
        const q = P(...cellToWorld(...p[0]), 0.1)
        if (q) g.lineTo(q[0] + 1, q[1])
      }
      g.lineCap = 'round'
      g.lineWidth = 7
      g.strokeStyle = 'rgba(20,14,10,.75)'
      g.stroke()
      g.lineWidth = 4
      g.strokeStyle = v === 5 ? '#8fd46a' : '#ff8a4a'
      g.stroke()
    }

  /* wind arrow, drawn the way it blows on the ground as seen from here */
  if (S.R && !intro && !hunt) {
    const k = clamp((S.t / 600) | 0, 0, 107),
      a = ((S.R.wx[1][k] + 180) * Math.PI) / 180 - cam.az,
      x = film ? innerWidth - 120 : innerWidth > 820 ? innerWidth - 352 - 62 : innerWidth - 44,
      y = film ? 112 : innerWidth > 820 ? 66 : 110,
      l = film ? 34 : 20,
      s = 0.55 + 0.45 * Math.sin(cam.tilt),
      dx = Math.sin(a),
      dy = -Math.cos(a) * s
    g.strokeStyle = g.fillStyle = '#fff'
    g.lineWidth = 2.5
    g.shadowColor = 'rgba(0,0,0,.5)'
    g.shadowBlur = 8
    g.beginPath()
    g.moveTo(x - dx * l, y - dy * l)
    g.lineTo(x + dx * l * 0.7, y + dy * l * 0.7)
    g.stroke()
    g.beginPath()
    g.moveTo(x + dx * l * 1.35, y + dy * l * 1.35)
    g.lineTo(x + dx * l * 0.55 - dy * 8, y + dy * l * 0.55 + dx * 8)
    g.lineTo(x + dx * l * 0.55 + dy * 8, y + dy * l * 0.55 - dx * 8)
    g.fill()
    g.shadowBlur = 0
    g.font = `600 ${film ? 26 : 14}px Overpass, Arial, sans-serif`
    g.textAlign = 'center'
    halo(`${Math.round(S.R.wx[0][k])} km/h`, x, y + (film ? 84 : 46))
  }
}

/* ---------- frame loop */
let intro = false,
  huntDone = false,
  before = performance.now(),
  slow = 0,
  drops = 0,
  since = 0,
  scale = +query.get('res') || 1,
  most = scale,
  clock = 0,
  fade = 1
function resize() {
  view.setScale(scale)
  view.resize(innerWidth, innerHeight)
  drawChart()
  if (S.mode === 'hunt') paintHunt()
}
addEventListener('resize', resize)
function front() {
  const R = S.R,
    T = R.touched
  let x = 0,
    z = 0,
    n = 0
  for (let i = R.upto - 1; i >= 0 && i > R.upto - 4000; i--) {
    const c = T[i]
    if (S.t - R.arr[c] > 1500) break
    const e = city.edge[c],
      w = e < 100 ? 6 : Math.exp(-(e - 100) / 25) + 0.02,
      [a, b] = cellToWorld(c % W, (c / W) | 0)
    x += a * w
    z += b * w
    n += w
  }
  return n ? [x / n, z / n] : null
}
function step(dt) {
  clock += dt
  if (hunt && !hunt.done) {
    const n = huntAt(clock0() - hunt.from)
    if (n !== hunt.n) {
      hunt.n = n
      paintHunt()
    }
    if (n >= TR.length) {
      hunt.done = huntDone = true
      $('huntH').textContent = search.title
      paintHunt()
      huntButtons('found')
    }
  }
  if (shots) {
    shotT += dt
    let q = shotT,
      i = 0
    while (i < shots.length && q > shots[i].s) q -= shots[i++].s
    if (i >= shots.length) {
      shots = null
      Object.assign(want, cam)
      play(false)
      S.t = 64800
      view.setTime(S.t)
      drawChart()
      tell()
      const f = onEnd
      onEnd = null
      f?.()
    } else {
      const s = shots[i],
        k = q / s.s,
        e = mix(k, ease(k), 0.5)
      for (const n in s.a) cam[n] = mix(s.a[n], s.b[n], e)
      for (const n in vel) ((want[n] = cam[n]), (vel[n] = 0))
      S.t = mix(s.t[0], s.t[1], k)
      fade = Math.min(1, Math.min(q, s.s - q) * 3.2 + (i === 0 && q < 1 ? 0 : 0.0))
      view.setTime(S.t)
      tell()
    }
  } else {
    fade = Math.min(1, fade + dt * 3)
    if (S.playing && S.R) {
      S.t = Math.min(64800, S.t + dt * 660)
      view.setTime(S.t)
      if (S.t >= 64800) play(false)
      tell()
      if (S.follow) {
        const f = front()
        if (f) {
          want.x = f[0]
          want.z = f[1]
          want.d = clamp(want.d, 70, 520)
        }
      }
    }
    cam.up = mix(cam.up || 0, 0, Math.min(1, dt * 2))
    settle(dt)
  }
}
let clock0 = () => performance.now() / 1000
/* keep the subject in the middle of what the panels leave uncovered */
const off = { x: 0, y: 0 }
function clear(dt) {
  const on = !document.body.classList.contains('film'),
    wide = innerWidth > 820,
    side = $('side'),
    x = on && wide ? 176 : 0,
    y = !on ? 0 : wide ? 66 : 52 + (folded() ? PEEK : side.offsetHeight) / 2,
    k = quiet ? 1 : Math.min(1, dt * 4)
  off.x += (x - off.x) * k
  off.y += (y - off.y) * k
  view.cam.setViewOffset(innerWidth, innerHeight, off.x, off.y, innerWidth, innerHeight)
}
function draw() {
  place()
  view.render({ x: cam.x, z: cam.z }, clock, fade)
  marks()
}
let tick = 0
function loop(now) {
  const dt = Math.min(0.1, (now - before) / 1000)
  before = now
  step(dt)
  clear(dt)
  if (S.playing && ++tick % 6 === 0) drawChart()
  if ($('read').hidden) draw()
  /* hold a steady frame rate by giving up resolution, never correctness */
  if (document.visibilityState === 'visible' && $('read').hidden) {
    slow = slow * 0.95 + dt * 1000 * 0.05
    if (clock > 4 && slow > 34 && scale > 0.5) {
      scale = Math.max(0.5, scale * 0.85)
      if (++drops > 2) most = scale
      slow = 24
      since = clock
      resize()
    } else if (slow < 19 && scale < most && clock - since > 2.5) {
      /* it was only a hitch while loading: take the sharpness back */
      scale = Math.min(most, scale / 0.85)
      since = clock
      resize()
    }
  }
  if (!film) requestAnimationFrame(loop)
}

/* ---------- opening: the worst fire comes at the rim, then you get the controls */
function endIntro() {
  if (!intro) return
  intro = false
  document.body.classList.remove('film')
  $('sub').textContent = 'A student model. Not for real fire or evacuation decisions.'
  shots = null
  tab('hunt')
  startHunt()
}
$('skip').onclick = endIntro
if (matchMedia('(pointer:coarse)').matches) $('how').textContent = 'Double tap'
if (!film) $('readIn').append(report(await (await fetch('data/findings.json')).json(), search))
syncUI()
$('traceN').textContent = search.source
resize()
await run({ cell: search.rim.cell, params: { ...search.rim.params, evac: 1 } })
syncUI()
bar(1)
if (film)
  window.film = {
    S,
    view,
    cam,
    want,
    step,
    draw,
    run,
    worst,
    startHunt,
    direct,
    roll,
    edits,
    setClock: f => {
      clock0 = f
    },
    cellToWorld,
    search,
    city,
    place,
    setFade: v => {
      fade = v
    },
    hunt: () => hunt,
    jump,
    front,
  }
else if (quiet) {
  intro = true
  endIntro()
  hunt.from -= 999
} else {
  intro = true
  roll([direct(S.R)[0], direct(S.R)[2]], endIntro)
}
place()
draw()
$('load').classList.add('off')
setTimeout(() => $('load').remove(), 1000)
if (!film) requestAnimationFrame(loop)
