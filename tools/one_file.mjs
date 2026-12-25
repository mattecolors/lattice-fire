// Packs the page into a single html file that opens with a double click, no server needed.
//   node tools/one_file.mjs OUT.html        needs esbuild and three@0.170.0
import { build } from 'esbuild'
import fs from 'fs'
import path from 'path'

const page = path.join(path.dirname(new URL(import.meta.url).pathname), '../page')
const files = { 'worker.js': 'text/javascript' }
for (const f of fs.readdirSync(page + '/data'))
  files['data/' + f] = { '.png': 'image/png', '.json': 'application/json' }[path.extname(f)] || 'application/octet-stream'
const packed = Object.fromEntries(
  Object.entries(files).map(([f, type]) => [
    path.basename(f),
    `data:${type};base64,` + fs.readFileSync(`${page}/${f}`).toString('base64'),
  ]),
)
const js = await build({
  entryPoints: [page + '/main.js'],
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2022',
  legalComments: 'inline',
  write: false,
  nodePaths: [path.resolve('node_modules')],
})
const own = `const PACKED=${JSON.stringify(packed)},net=window.fetch.bind(window);window.fetch=(u,o)=>{const f=PACKED[String(u).split('?')[0].split('/').pop()];return f?net(f):net(u,o)}`
const html = fs
  .readFileSync(page + '/index.html', 'utf8')
  .replace(/<script type="importmap">.*?<\/script>\n?/s, '')
  .replace('<script type="module" src="main.js"></script>', () => `<script>${own}</script>\n<script type="module">${js.outputFiles[0].text}</script>`)
fs.writeFileSync(process.argv[2], html)
