const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const http = require('node:http')

test(
  'плашка «Что нового» оформлена как новый тост',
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
 import WhatsNewToast from './components/WhatsNewToast';
 window.calls=[];
 function App(){ return <>
   <div className="app-toast" id="reference"><span className="app-toast-icon">i</span><div className="app-toast-message">x</div><button className="app-toast-close">×</button></div>
   <WhatsNewToast/>
 </> }
 createRoot(document.getElementById('root')).render(<App/>);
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
      plugins: [
        {
          name: 'mocks',
          setup(build) {
            const mocks = {
              '@state/selectors/unreadNewsSelector':
                'import {atom} from "jotai"; export default atom([{_id:"n1",version:"1.71.1",title:"Новость",publishedAt:"2026-12-19T00:00:00Z"}])',
              '@state/atoms':
                'import {atom} from "jotai"; export const modalsFuncAtom=atom({whatsNew:{view(){window.calls.push("view")}}})',
            }
            build.onResolve({ filter: /.*/ }, (args) =>
              mocks[args.path]
                ? { path: args.path, namespace: 'mock' }
                : undefined
            )
            build.onLoad({ filter: /.*/, namespace: 'mock' }, (args) => ({
              contents: mocks[args.path],
              resolveDir: process.cwd(),
              loader: 'jsx',
            }))
            build.onResolve(
              { filter: /^@(state|layouts|components|helpers)\// },
              (args) => ({
                path: path.resolve(
                  args.path.slice(1) + (path.extname(args.path) ? '' : '.js')
                ),
              })
            )
          },
        },
      ],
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
      for (const width of [390, 1365])
        for (const dark of [false, true]) {
          const page = await browser.newPage({ viewport: { width, height: 850 } })
          const errors = []
          page.on('pageerror', error => errors.push(error.message))
          page.on('console', message => {
            if (message.type() === 'error') errors.push(message.text())
          })
          await page.goto(`http://127.0.0.1:${server.address().port}`)
          await page.evaluate(value => document.body.classList.toggle('theme-dark', value), dark)
          const toast = page.locator('aside.whats-new-toast')
          await toast.waitFor()
          const data = await page.evaluate(() => {
            const el = document.querySelector('aside.whats-new-toast')
            const ref = document.querySelector('#reference')
            const pick = node => {
              const style = getComputedStyle(node)
              return {
                background: style.backgroundColor,
                border: style.borderTopColor,
                radius: style.borderTopLeftRadius,
                shadow: style.boxShadow,
                color: style.color,
              }
            }
            const box = el.getBoundingClientRect()
            const icon = el.querySelector('.app-toast-icon').getBoundingClientRect()
            const close = el.querySelector('.app-toast-close').getBoundingClientRect()
            const action = el.querySelector('.whats-new-toast-action')
            const actionBox = action.getBoundingClientRect()
            const title = getComputedStyle(el.querySelector('.whats-new-toast-title'))
            const note = getComputedStyle(el.querySelector('.whats-new-toast-note'))
            return {
              toast: pick(el),
              reference: pick(ref),
              box: { x: box.x, y: box.y, width: box.width, height: box.height, bottom: box.bottom },
              icon: { width: icon.width, height: icon.height },
              close: { width: close.width, height: close.height },
              action: { height: actionBox.height, color: getComputedStyle(action).color },
              title: { color: title.color, size: title.fontSize },
              note: { color: note.color, size: note.fontSize },
              scrollWidth: el.scrollWidth,
              clientWidth: el.clientWidth,
            }
          })
          assert.deepEqual(data.toast, data.reference)
          assert.equal(data.icon.width, 32)
          assert.equal(data.icon.height, 32)
          assert.equal(data.close.height, width <= 640 ? 44 : 40)
          assert.ok(data.action.height >= 32)
          assert.notEqual(data.title.color, data.note.color)
          assert.ok(data.scrollWidth <= data.clientWidth)
          if (width <= 603) {
            assert.equal(Math.round(data.box.x), 12)
            assert.equal(Math.round(data.box.width), width - 24)
            assert.equal(Math.round(850 - data.box.bottom), 88)
          } else if (width >= 1024) {
            assert.equal(Math.round(data.box.x), width - 24 - 320)
            assert.equal(Math.round(data.box.width), 320)
            assert.equal(Math.round(850 - data.box.bottom), 24)
          }
          await toast.getByRole('button', { name: 'Подробнее' }).click()
          assert.deepEqual(await page.evaluate(() => window.calls), ['view'])
          await toast.getByRole('button', { name: 'Скрыть уведомление до следующего входа' }).click()
          await toast.waitFor({ state: 'detached' })
          assert.deepEqual(errors, [])
          await page.close()
        }
    } finally {
      await browser.close()
      await new Promise(resolve => server.close(resolve))
    }
  }
)
