// Lays the captions over the filmed scenes and joins them, with music if a wav is given.
//   CHROME=/path/to/chrome node tools/film_cut.mjs SCENES_DIR OUT.mp4 [music.wav]
import { chromium } from 'playwright-core'
import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..')
const [, , dir, out, music] = process.argv
const F = JSON.parse(fs.readFileSync(`${root}/results/final.json`))
const S = JSON.parse(fs.readFileSync(`${root}/page/data/search.json`))
const say = v => new Intl.NumberFormat('en-AU').format(v < 1000 ? Math.round(v) : Math.round(v / 10) * 10)
const rim = JSON.parse(fs.readFileSync(`${dir}/rim.json`)).result
if (rim.people_burnt || rim.homes_ha || rim.shield_ha)
  throw Error('a home burned in the rim run, the caption would be wrong')

// scene, its length, and its captions: from second, to second, text
const CUT = [
  [
    'rim',
    5,
    [
      [0.6, 2.7, 'Lattice City, 2126.<br>A planned city of 14 million.'],
      [2.8, 5, 'A 45°C day. 60 km/h wind.<br>A bushfire reaches the rim.'],
    ],
  ],
  [
    'change',
    6.5,
    [
      [0.3, 2.9, 'At 19:00 the wind swings.'],
      [3.1, 6.5, 'The rim holds.<br>No home burns in this run.'],
    ],
  ],
  [
    'map',
    5.5,
    [[0.3, 5.5, `Then a search tried ${S.trace.length.toLocaleString('en-AU')} fires<br>to find the worst one.`]],
  ],
  [
    'worst',
    6,
    [
      [0.3, 2.6, 'It starts inside the wall,<br>on an ordinary block.'],
      [2.8, 6, `With timber homes, it burns the blocks<br>where about ${say(F['timber-worst'].people)} people live.`],
    ],
  ],
  ['rated', 4, [[0.2, 4, `Same fire, fire-rated homes:<br>about ${say(F['rated-worst'].people)} people.`]]],
  [
    'dusk',
    7,
    [
      [0.4, 3.9, 'The wall stops the bushfire.<br>What homes are built from decides the rest.'],
      [4.1, 6.5, 'Student model. Not for real<br>fire or evacuation decisions.'],
    ],
  ],
]
const browser = await chromium.launch({ executablePath: process.env.CHROME })
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
if (process.env.ROUTES) await (await import(process.env.ROUTES)).routes(page.context())
const list = []
for (const [name, len, caps] of CUT) {
  const args = ['-y', '-loglevel', 'error', '-i', `${dir}/${name}.mp4`]
  let graph = '',
    from = '0:v'
  for (const [i, [a, b, text]] of caps.entries()) {
    await page.setContent(
      `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Overpass:wght@700&display=swap"><body style="margin:0;height:100vh;background:linear-gradient(to top,rgba(0,0,0,.52),rgba(0,0,0,0) 34%)"><p style="position:absolute;left:72px;bottom:74px;margin:0;font:700 60px/1.16 Overpass;letter-spacing:-.012em;color:#fff;text-shadow:0 2px 24px rgba(0,0,0,.75),0 0 4px rgba(0,0,0,.55)">${text}</p>`,
    )
    await page.evaluate(() => document.fonts.ready)
    const png = `${dir}/.cap_${name}${i}.png`
    await page.screenshot({ path: png, omitBackground: true })
    args.push('-loop', '1', '-framerate', '30', '-t', String(len), '-i', png)
    const last = b >= len ? '' : `,fade=t=out:st=${b - 0.25}:d=0.25:alpha=1`
    graph += `[${i + 1}:v]format=rgba,fade=t=in:st=${a}:d=0.3:alpha=1${last}[c${i}];[${from}][c${i}]overlay=shortest=1[v${i}];`
    from = `v${i}`
  }
  const ends = name === 'rim' ? 'fade=t=in:st=0:d=0.5,' : name === 'dusk' ? `fade=t=out:st=${len - 0.7}:d=0.7,` : ''
  graph += `[${from}]${ends}format=yuv420p[out]`
  const part = `${dir}/.cut_${name}.mp4`
  execFileSync('ffmpeg', [
    ...args,
    '-filter_complex',
    graph,
    '-map',
    '[out]',
    '-r',
    '30',
    '-c:v',
    'libx264',
    '-crf',
    '20',
    '-maxrate',
    '16M',
    '-bufsize',
    '32M',
    '-preset',
    'medium',
    part,
  ])
  list.push(`file '${path.resolve(part)}'`)
}
await browser.close()
fs.writeFileSync(`${dir}/.list`, list.join('\n'))
const join = ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', `${dir}/.list`]
execFileSync(
  'ffmpeg',
  music
    ? [
        ...join,
        '-i',
        music,
        '-map',
        '0:v',
        '-map',
        '1:a',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-shortest',
        '-movflags',
        '+faststart',
        out,
      ]
    : [...join, '-c', 'copy', '-movflags', '+faststart', out],
)
