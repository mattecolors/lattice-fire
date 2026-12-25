// CHROME=/path/to/chrome node tools/print.mjs docs/brief.html docs/brief.pdf      needs playwright-core
import { chromium } from 'playwright-core'
import path from 'path'
import { pathToFileURL } from 'url'
const [, , from, to] = process.argv
const browser = await chromium.launch({ executablePath: process.env.CHROME })
const page = await browser.newPage()
if (process.env.ROUTES) await (await import(process.env.ROUTES)).routes(page.context())
await page.goto(pathToFileURL(path.resolve(from)).href)
await page.evaluate(() => document.fonts.ready)
await page.pdf({ path: to, preferCSSPageSize: true, printBackground: true })
await browser.close()
