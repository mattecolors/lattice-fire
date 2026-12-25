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
/* Some viewers, chat previews among them, refuse fetch and workers. The data is handed over directly, and the
   simulation runs in the page itself if it may not have a worker. */
const own = `const PACKED=${JSON.stringify(packed)};
const net = window.fetch.bind(window), Native = window.Worker
const open = d => {
  const [head, b] = d.split(','), type = head.slice(5).split(';')[0]
  return new Response(Uint8Array.from(atob(b), c => c.charCodeAt(0)), { headers: { 'content-type': type } })
}
window.fetch = async (u, o) => {
  const f = PACKED[String(u).split('?')[0].split('/').pop()]
  return f ? open(f) : net(u, o)
}
window.Worker = class {
  constructor(url) {
    this.sent = []
    try {
      this.w = new Native(url)
      this.w.onmessage = e => ((this.sent = null), this.onmessage?.(e))
      this.w.onerror = e => (this.sent ? this.here() : this.onerror?.(e))
    } catch {
      this.here()
    }
  }
  here() {
    this.w = null
    const src = atob(PACKED['worker.js'].split(',')[1]).replace('onmessage =', 'let onmessage =')
    const run = new Function('postMessage', src + ';return onmessage')(data => setTimeout(() => this.onmessage?.({ data })))
    this.chain = Promise.resolve()
    this.go = m => (this.chain = this.chain.then(() => new Promise(r => setTimeout(r, 30))).then(() => run({ data: m })).catch(e => this.onerror?.(e)))
    const waiting = this.sent
    this.sent = null
    for (const m of waiting) this.go(m)
  }
  postMessage(m, t) {
    if (this.go) return this.go(m)
    this.sent?.push(m)
    this.w.postMessage(m, t || [])
  }
}`
const html = fs
  .readFileSync(page + '/index.html', 'utf8')
  .replace(/<script type="importmap">.*?<\/script>\n?/s, '')
  .replace('<script type="module" src="main.js"></script>', () => `<script>${own}</script>\n<script type="module">${js.outputFiles[0].text}</script>`)
fs.writeFileSync(process.argv[2], html)
