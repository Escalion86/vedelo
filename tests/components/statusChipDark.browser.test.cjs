const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const http = require('node:http')

test(
  'нейтральный статус-бейдж виден на карточке в тёмной теме',
  {
    timeout: 120000,
    skip: !process.env.ESBUILD_MODULE || !process.env.PLAYWRIGHT_MODULE,
  },
  async () => {
    const esbuild = require(process.env.ESBUILD_MODULE)
    const { chromium } = require(process.env.PLAYWRIGHT_MODULE)
    const result = await esbuild.build({
      stdin: {
        contents: `
 import React from 'react'; import {createRoot} from 'react-dom/client';
 import StatusChip from './components/StatusChip';
 createRoot(document.getElementById('root')).render(
   <div className="cabinet-canvas" style={{minHeight:'100vh',padding:'20px'}}>
     <div className="ui-surface-card" id="card" style={{padding:'16px'}}>
       <StatusChip tone="neutral">cigam</StatusChip>
     </div>
   </div>
 )
 `,
        resolveDir: process.cwd(),
        loader: 'jsx',
      },
      outdir: 'qa',
      bundle: true,
      write: false,
      platform: 'browser',
      jsx: 'automatic',
      loader: { '.js': 'jsx' },
      define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
    })
    const css = (
      await require('postcss')([require('@tailwindcss/postcss')()]).process(
        await fs.readFile('app/globals.css', 'utf8'),
        { from: path.resolve('app/globals.css') }
      )
    ).css + (result.outputFiles.find(file => file.path.endsWith('.css'))?.text || '')
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>${result.outputFiles[0].text.replaceAll('</script>', '<\\/script>')}</script></body></html>`
    const server = http.createServer((req, res) => res.end(html))
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const browser = await chromium.launch({
      headless: true,
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    })
    try {
      for (const dark of [false, true]) {
        const page = await browser.newPage({ viewport: { width: 390, height: 600 } })
        const errors = []
        page.on('pageerror', error => errors.push(error.message))
        await page.goto(`http://127.0.0.1:${server.address().port}`)
        await page.evaluate(value => document.body.classList.toggle('theme-dark', value), dark)
        const data = await page.evaluate(() => {
          const parse = value => {
            const srgb = value.match(/^color\(srgb\s+([^)]+)\)/)
            if (srgb) {
              const [r, g, b, a = 1] = srgb[1].trim().split(/\s+/).map(Number)
              return { r: r * 255, g: g * 255, b: b * 255, a }
            }
            const match = value.match(/rgba?\(([^)]+)\)/)
            if (!match) return null
            const [r, g, b, a = 1] = match[1].split(/[,\s/]+/).filter(Boolean).map(Number)
            return { r, g, b, a }
          }
          const luminance = ({ r, g, b }) => {
            const channel = value => {
              const v = value / 255
              return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
            }
            return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
          }
          const contrast = (a, b) => {
            const la = luminance(a), lb = luminance(b)
            return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
          }
          const card = getComputedStyle(document.querySelector('#card'))
          const chipNode = document.querySelector('.status-chip')
          const chip = getComputedStyle(chipNode)
          const box = chipNode.getBoundingClientRect()
          const chipBg = parse(chip.backgroundColor)
          const cardBg = parse(card.backgroundColor)
          const text = parse(chip.color)
          return {
            cardBg, chipBg, text,
            border: { width: parseFloat(chip.borderTopWidth), color: parse(chip.borderTopColor) },
            contrastBgCard: contrast(chipBg, cardBg),
            contrastText: contrast(text, chipBg),
            size: { width: box.width, height: box.height },
          }
        })
        if (dark) {
          assert.ok(data.border.width >= 1, JSON.stringify(data))
          assert.ok(data.border.color.a > 0, JSON.stringify(data))
          assert.ok(data.contrastBgCard >= 1.45, JSON.stringify(data))
          assert.ok(data.contrastText >= 4.5, JSON.stringify(data))
        } else {
          assert.ok(data.contrastText >= 4.5, JSON.stringify(data))
        }
        assert.deepEqual(errors, [])
        await page.close()
      }
    } finally {
      await browser.close()
      await new Promise(resolve => server.close(resolve))
    }
  }
)
