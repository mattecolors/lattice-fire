// The findings page. Every number is read from data/findings.json, which tools/figures.py computes from the CSVs.
const nf = new Intl.NumberFormat('en-AU')
export const say = n =>
  n < 1
    ? n.toFixed(1)
    : nf.format(n < 10 ? Math.round(n * 10) / 10 : n < 1000 ? Math.round(n) : Math.round(n / 10) * 10)
const el = (t, a = {}, ...k) => {
  const e = document.createElementNS(
    /^(svg|g|line|circle|path|text|rect|polyline|polygon)$/.test(t)
      ? 'http://www.w3.org/2000/svg'
      : 'http://www.w3.org/1999/xhtml',
    t,
  )
  for (const q in a) e.setAttribute(q, a[q])
  e.append(...k)
  return e
}
const INK = '#161615',
  SOFT = '#5c5b58',
  LINE = '#d3d1cc',
  FIRE = '#c4261a',
  tip = document.getElementById('tip')
const hover = (e, t) => {
  e.addEventListener('pointermove', v => {
    tip.textContent = t
    tip.hidden = false
    tip.style.left = Math.min(v.clientX + 14, innerWidth - 270) + 'px'
    tip.style.top = v.clientY + 16 + 'px'
  })
  e.addEventListener('pointerleave', () => (tip.hidden = true))
  return e
}

/* dots with 95% intervals on a log scale */
function dots(rows, { unit, lo, hi, w = 700 }) {
  const lab = w < 480 ? 186 : 236,
    rh = 38,
    h = rows.length * rh + 40,
    X = v =>
      lab + ((w - lab - 62) * (Math.log10(Math.max(v, lo)) - Math.log10(lo))) / (Math.log10(hi) - Math.log10(lo)),
    s = el('svg', {
      viewBox: `0 0 ${w} ${h}`,
      role: 'img',
      'aria-label': rows.map(r => `${r.name}: ${say(r.v[0])} ${unit}`).join('; '),
    })
  for (let d = Math.ceil(Math.log10(lo)); d <= Math.log10(hi) + 1e-9; d++) {
    const x = X(10 ** d)
    s.append(
      el('line', { x1: x, x2: x, y1: 0, y2: h - 30, stroke: LINE }),
      el(
        'text',
        { x, y: h - 12, 'text-anchor': 'middle', fill: SOFT, 'font-size': 13 },
        w < 480 && d % 2 ? '' : nf.format(10 ** d),
      ),
    )
  }
  rows.forEach((r, i) => {
    const y = i * rh + 18,
      c = r.hot ? FIRE : INK,
      g = el('g')
    g.append(
      el('rect', { x: 0, y: y - rh / 2, width: w, height: rh, fill: 'transparent' }),
      el('text', { x: 0, y: y + 5, fill: INK, 'font-size': 15, 'font-weight': r.hot ? 700 : 400 }, r.name),
      el('line', { x1: X(r.v[1]), x2: X(r.v[2]), y1: y, y2: y, stroke: c, 'stroke-width': 2 }),
      el('circle', { cx: X(r.v[0]), cy: y, r: 6, fill: c, stroke: '#fff', 'stroke-width': 2 }),
      el('text', { x: X(r.v[2]) + 10, y: y + 5, fill: INK, 'font-size': 15, 'font-weight': 600 }, say(r.v[0])),
    )
    s.append(
      hover(
        g,
        `${r.name}: ${say(r.v[0])} ${unit}, 95% interval ${say(r.v[1])} to ${say(r.v[2])}, ${nf.format(r.n)} fires`,
      ),
    )
  })
  return s
}
/* one or more lines with bands, named at their right ends */
function lines(series, { w = 700, h = 330, xt, x, yt, top }) {
  const L = 52,
    R = w < 480 ? 92 : 150,
    B = 46,
    xs = series[0].pts.map(p => p[0]),
    X = v => L + ((w - L - R) * (v - xs[0])) / (xs.at(-1) - xs[0]),
    Y = v => 10 + (h - B - 10) * (1 - v / top),
    s = el('svg', {
      viewBox: `0 0 ${w} ${h}`,
      role: 'img',
      'aria-label': series
        .map(q => q.name + ': ' + q.pts.map(p => `${p[0]} ${xt}: ${say(p[1][0])}`).join(', '))
        .join('; '),
    })
  for (let k = 0; k <= 4; k++) {
    const v = (top * k) / 4
    s.append(
      el('line', { x1: L, x2: w - R, y1: Y(v), y2: Y(v), stroke: k ? LINE : INK }),
      el('text', { x: L - 8, y: Y(v) + 5, 'text-anchor': 'end', fill: SOFT, 'font-size': 13 }, nf.format(v)),
    )
  }
  xs.forEach(
    v =>
      (x || xs).includes(v) &&
      s.append(el('text', { x: X(v), y: h - 26, 'text-anchor': 'middle', fill: SOFT, 'font-size': 13 }, String(v))),
  )
  s.append(el('text', { x: (L + w - R) / 2, y: h - 6, 'text-anchor': 'middle', fill: SOFT, 'font-size': 13 }, xt))
  for (const q of series) {
    const c = q.hot ? FIRE : q.grey ? '#8d8b86' : INK
    s.append(
      el('path', {
        d:
          'M' +
          q.pts.map(p => `${X(p[0])},${Y(p[1][2])}`).join('L') +
          'L' +
          q.pts
            .slice()
            .reverse()
            .map(p => `${X(p[0])},${Y(p[1][1])}`)
            .join('L') +
          'Z',
        fill: c,
        opacity: 0.13,
      }),
      el('polyline', {
        points: q.pts.map(p => `${X(p[0])},${Y(p[1][0])}`).join(' '),
        fill: 'none',
        stroke: c,
        'stroke-width': 2,
        ...(q.grey ? { 'stroke-dasharray': '5 4' } : {}),
      }),
      el(
        'text',
        {
          x: X(xs.at(-1)) + 12,
          y: Y(q.pts.at(-1)[1][0]) + 5 + (q.dy || 0),
          fill: INK,
          'font-size': 15,
          'font-weight': 600,
        },
        q.name,
      ),
    )
    for (const p of q.pts)
      s.append(
        hover(
          el('circle', { cx: X(p[0]), cy: Y(p[1][0]), r: 5, fill: c, stroke: '#fff', 'stroke-width': 2 }),
          `${q.name}, ${p[0]} ${xt}: ${say(p[1][0])} ${yt}, 95% interval ${say(p[1][1])} to ${say(p[1][2])}`,
        ),
      )
  }
  return s
}
const table = (head, rows) =>
  el(
    'details',
    {},
    el('summary', {}, 'The numbers'),
    el(
      'table',
      {},
      el('thead', {}, el('tr', {}, ...head.map(h => el('th', {}, h)))),
      el('tbody', {}, ...rows.map(r => el('tr', {}, ...r.map(c => el('td', {}, String(c)))))),
    ),
  )
export { dots, lines, table, el }
