const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const http = require('node:http')

const LONG_TEXT = 'Длинный текст первой части новости. '.repeat(8)
const HIDDEN_TAIL = 'СКРЫТЫЙ ХВОСТ НОВОСТИ'

test(
  'блоки новостей платформы компактные и раскрываются по кнопке',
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
 import CabinetWrapper from './layouts/wrappers/CabinetWrapper';
 import ContentWrapper from './layouts/wrappers/ContentWrapper';
 import CabinetHeader from './layouts/CabinetHeader';
 import SiteNewsContent from './layouts/content/SiteNewsContent';
 window.fetch=async()=>({ok:true,json:async()=>({success:true,data:[
   {_id:'long',title:'Длинная новость',version:'1.71.1',isPublished:true,contentHtml:'<p>${LONG_TEXT}</p><p>${HIDDEN_TAIL}</p>',publishedAt:'2026-12-19T09:00:00Z'},
   {_id:'short',title:'Короткая новость',isPublished:false,contentHtml:'<p>Короткая новость целиком</p>',createdAt:'2026-12-18T09:00:00Z'}
 ]})});
 createRoot(document.getElementById('root')).render(<CabinetWrapper><CabinetHeader title="Настройки сайта / Новости платформы"/><ContentWrapper page="site-news"><SiteNewsContent/></ContentWrapper></CabinetWrapper>);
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
              '@components/MobileBottomNav': 'export default ()=>null',
              '@components/WhatsNewToast': 'export default ()=>null',
              '@state/selectors/windowDimensionsTailwindSelector':
                'import {atom} from "jotai"; export default atom(innerWidth < 768 ? "phoneV" : "desktop")',
              '@state/selectors/unreadNewsSelector':
                'import {atom} from "jotai"; export default atom([])',
              '@state/selectors/loggedUserActiveRoleSelector':
                'import {atom} from "jotai"; export default atom({dev:true})',
              '@state/atoms':
                'import {atom} from "jotai";export const modalsFuncAtom=atom({news:{add(){},edit(){}}})',
              '@layouts/SideBar': 'export default ()=>null',
              './UserMenu':
                'export default ()=> <button style={{width:40,flexShrink:0}}>Я</button>',
              'next/link':
                'export default ({children,...props})=><a {...props}>{children}</a>',
              '@helpers/CRUD':
                'export const putData=()=>{};export const deleteData=()=>{};',
              '@components/Tooltip': 'export default ({children})=>children',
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
          await page.goto(`http://127.0.0.1:${server.address().port}`)
          await page.evaluate(value => document.body.classList.toggle('theme-dark', value), dark)
          await page.locator('article').first().waitFor()

          const longArticle = width >= 688
            ? page.locator('article').first()
            : page.locator('article').filter({ hasText: 'Длинная новость' })
          await longArticle.getByText('Показать полностью').waitFor()
          assert.equal(await longArticle.getByText(HIDDEN_TAIL).count(), 0)
          await longArticle.getByRole('button', { name: /Показать полностью новость «Длинная новость»/ }).click()
          await longArticle.getByText(HIDDEN_TAIL).waitFor()
          assert.equal(await longArticle.locator('.news-rich-text-content').count(), 1)
          await longArticle.getByRole('button', { name: /Свернуть новость «Длинная новость»/ }).click()
          assert.equal(await longArticle.getByText(HIDDEN_TAIL).count(), 0)

          if (width >= 688) {
            await page.getByRole('button', { name: /Короткая новость/ }).first().click()
          }
          const shortArticle = width >= 688
            ? page.locator('article').first()
            : page.locator('article').filter({ hasText: 'Короткая новость' })
          await shortArticle.getByText('Короткая новость целиком').waitFor()
          assert.equal(await shortArticle.getByRole('button', { name: /Показать полностью/ }).count(), 0)

          const dims = await page.evaluate(() => ({
            viewport: innerWidth,
            document: document.documentElement.scrollWidth,
            cards: [...document.querySelectorAll('article')].map(el => ({
              right: el.getBoundingClientRect().right,
              width: el.clientWidth,
              scroll: el.scrollWidth,
            })),
          }))
          assert.ok(dims.document <= width, JSON.stringify(dims))
          for (const card of dims.cards) {
            assert.ok(card.right <= width, JSON.stringify(dims))
            assert.ok(card.scroll <= card.width, JSON.stringify(dims))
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
