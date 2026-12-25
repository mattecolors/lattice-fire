// Films the page by stepping its clock, one mp4 per scene. Needs playwright-core and ffmpeg.
//   CHROME=/path/to/chrome node tools/film.mjs OUTDIR rim change map worst rated dusk
//   STILL=0.5 node tools/film.mjs OUTDIR rim      one frame, half way through, as OUTDIR/rim.png
import { chromium } from 'playwright-core'
import { spawn } from 'child_process'
import { once } from 'events'
import http from 'http'
import fs from 'fs'
import path from 'path'

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '../page')
const [, , out, ...names] = process.argv
const FPS = 30
const types = { '.js': 'text/javascript', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' }
const server = http
  .createServer((q, r) => {
    const f = path.join(root, path.normalize(decodeURIComponent(q.url.split('?')[0])))
    try {
      const b = fs.readFileSync(f)
      r.setHeader('content-type', types[path.extname(f)] || 'application/octet-stream')
      r.end(b)
    } catch {
      r.statusCode = 404
      r.end()
    }
  })
  .listen(0)
await once(server, 'listening')

// seconds, and which of the page's own shots of that fire to follow
const SCENES = {
  rim: { fire: 'rim', s: 5, cut: [[5, 0]] },
  change: { fire: 'rim', s: 6.5, cut: [[6.5, 2]] },
  map: { fire: 'rim', s: 5.5, map: true },
  worst: {
    fire: 'worst',
    s: 6,
    cut: [
      [2.6, 0],
      [3.4, 1],
    ],
  },
  rated: { fire: 'rated', s: 4, cut: [[4, 1]] },
  dusk: { fire: 'rim', s: 7, cut: [[7, 3]] },
}
const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
})
for (const name of names) {
  const sc = SCENES[name],
    page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
  page.on('pageerror', e => {
    console.error(e)
    process.exit(1)
  })
  if (process.env.ROUTES) await (await import(process.env.ROUTES)).routes(page.context())
  await page.goto(`http://localhost:${server.address().port}/index.html?film`)
  await page.waitForFunction(() => !document.getElementById('load'), null, { timeout: 300000 })
  const info = await page.evaluate(async sc => {
    const F = window.film
    for (const q of ['header', '#skip']) document.querySelector(q).style.display = 'none'
    const mix = (a, b, k) => a + (b - a) * k,
      soft = k => mix(k, k * k * (3 - 2 * k), 0.5)
    let shots,
      clock = 0
    if (sc.fire !== 'rim') {
      await F.worst(null)
      shots = F.direct(F.S.R)
      if (sc.fire === 'rated') await F.worst(F.search.options.find(o => o.id === 'rated'))
    } else shots = F.direct(F.S.R)
    if (sc.map) {
      F.setClock(() => clock)
      F.startHunt()
      F.hunt().from = 0
      F.jump({ x: 0, z: 20, d: 1900, az: 0, tilt: 1.12 })
    }
    window.frame = (sec, dt) => {
      if (sc.map) {
        clock = (sec / (sc.s - 1)) * F.search.seconds
        F.cam.d = F.want.d = mix(1980, 1800, sec / sc.s)
        F.step(dt)
      } else {
        let i = 0,
          q = sec
        while (i < sc.cut.length - 1 && q >= sc.cut[i][0]) q -= sc.cut[i++][0]
        const shot = shots[sc.cut[i][1]],
          k = Math.min(1, q / sc.cut[i][0]),
          v = {}
        for (const n in shot.a) v[n] = mix(shot.a[n], shot.b[n], soft(k))
        F.S.playing = false
        F.step(dt) /* moves the page's own shots along, so the time and camera of this one go in after it */
        F.S.t = Math.min(64800, mix(shot.t[0], shot.t[1], k))
        F.jump(v)
        F.view.setTime(F.S.t)
      }
      F.setFade(1)
      F.place()
      F.draw()
      if (!sc.map) {
        const g = document.getElementById('o').getContext('2d'),
          m = Math.round(F.S.t / 60) + 360,
          t = `${String((m / 60) | 0).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
        g.font = '700 64px Overpass'
        g.textAlign = 'left'
        g.shadowColor = 'rgba(0,0,0,.6)'
        g.shadowBlur = 16
        g.fillStyle = '#fff'
        g.fillText(t, 72, 128)
        g.shadowBlur = 0
      }
    }
    return { result: F.S.R.result, params: F.S.R.params }
  }, sc)
  fs.writeFileSync(`${out}/${name}.json`, JSON.stringify(info, null, 1))
  const n = Math.round(sc.s * FPS)
  if (process.env.STILL) {
    const at = +process.env.STILL * sc.s
    for (let i = 6; i >= 0; i--) await page.evaluate(s => frame(s, 1 / 30), Math.max(0, at - i / FPS))
    await page.screenshot({ path: `${out}/${name}.png`, timeout: 120000 })
  } else {
    const tmp = `${out}/.${name}.mp4`,
      ff = spawn(
        'ffmpeg',
        [
          '-y',
          '-loglevel',
          'error',
          '-f',
          'image2pipe',
          '-framerate',
          FPS,
          '-c:v',
          'mjpeg',
          '-i',
          '-',
          '-c:v',
          'libx264',
          '-crf',
          '14',
          '-preset',
          'veryfast',
          '-pix_fmt',
          'yuv420p',
          tmp,
        ],
        { stdio: ['pipe', 'inherit', 'inherit'] },
      )
    const t0 = Date.now()
    for (let i = 0; i < n; i++) {
      await page.evaluate(s => frame(s, 1 / 30), i / FPS)
      const b = await page.screenshot({ type: 'jpeg', quality: 92, timeout: 120000 })
      if (!ff.stdin.write(b)) await once(ff.stdin, 'drain')
      if (i % 30 === 0) console.log(name, i, '/', n, ((Date.now() - t0) / 1000 / (i + 1)).toFixed(1), 's a frame')
    }
    ff.stdin.end()
    const [code] = await once(ff, 'close')
    if (code) throw Error('ffmpeg ' + code)
    fs.renameSync(tmp, `${out}/${name}.mp4`)
  }
  await page.close()
}
await browser.close()
server.close()
