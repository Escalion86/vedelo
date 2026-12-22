const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const http = require('node:http')

test('social auth UI: admin save, login visibility, automatic phone login, mobile and dark theme', { timeout: 120000 }, async () => {
  const esbuild = require('../../mobile/node_modules/esbuild')
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
  const mocks = {
    '@helpers/useSnackbar': 'const s={success:()=>{},error:()=>{}};export default ()=>s;',
    '@helpers/metrikaGoals': 'export const reachGoal=()=>{};export const reachGoalOnce=()=>{};',
    'next/link': 'export default function Link({children,...props}){return <a {...props}>{children}</a>}',
    'next/image': 'export default function Image({priority,fill,unoptimized,...props}){return <img {...props}/>}',
    'next-auth/react': 'export const signIn=async()=>{window.__signInCount=(window.__signInCount||0)+1;return location.search.includes("fail")?{error:"mock-error"}:{ok:true}}; export const signOut=async()=>{};',
  }
  const bundle = await esbuild.build({
    outdir: 'out',
    stdin: { contents: `
      import React from 'react';import {createRoot} from 'react-dom/client';
      import Admin from './layouts/content/PhoneAuthSettingsContent';
      import Login from './app/login/loginInputs';
      import Complete from './app/auth/yandex/complete/yandexComplete';
      const p=new URLSearchParams(location.search);
      createRoot(document.getElementById('root')).render(<React.StrictMode>{location.pathname==='/login'?<Login initialMode={p.get('mode')} initialPhone={p.has('registerYandex')?'79000000001':''} callbackUrl={p.get('callback')||'/cabinet'}/>:location.pathname.includes('/complete')?<Complete signedIn={p.has('signed')} phone={p.has('wrong')?'79000000002':'79000000001'}/>:<Admin/>}</React.StrictMode>);
    `, resolveDir: process.cwd(), loader: 'jsx' },
    bundle: true, write: false, format: 'iife', jsx: 'automatic', loader: { '.js': 'jsx' },
    define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
    plugins: [{
      name: 'test-boundaries', setup(build) {
        build.onResolve({ filter: /.*/ }, (args) => {
          if (Object.hasOwn(mocks, args.path)) return { path: args.path, namespace: 'mock' }
          if (/^@(state|layouts|components|helpers)\//.test(args.path))
            return { path: path.resolve(args.path.slice(1) + (path.extname(args.path) ? '' : '.js')) }
        })
        build.onLoad({ filter: /.*/, namespace: 'mock' }, (args) => ({ contents: mocks[args.path], loader: 'jsx', resolveDir: process.cwd() }))
      },
    }],
  })
  const globalCss = process.env.PERIOD_GLOBAL_CSS
    ? await fs.readFile(process.env.PERIOD_GLOBAL_CSS, 'utf8')
    : (await require('postcss')([require('@tailwindcss/postcss')()]).process(
      await fs.readFile('app/globals.css', 'utf8'), { from: path.resolve('app/globals.css') }
    )).css
  const css = globalCss + '\n' + bundle.outputFiles.find((file) => file.path.endsWith('.css')).text
  const logo = await fs.readFile('public/icons/yandex-id-original.png')
  const server = http.createServer((req, res) => {
    if (req.url === '/icons/yandex-id-original.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' })
      res.end(logo)
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(`<!doctype html><html><head><title>Social auth QA</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>${bundle.outputFiles[0].text.replaceAll('</script', '<\\/script')}</script></body></html>`)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    ? { headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, args: ['--no-sandbox'] }
    : { headless: true, channel: 'msedge' })
  const screenshots = process.env.QA_SCREENSHOT_DIR || path.join(os.tmpdir(), 'vedelo-social-auth-qa')
  await fs.mkdir(screenshots, { recursive: true })
  try {
    for (const width of [390, 1365]) for (const dark of [false, true]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } })
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()) })
      await page.addInitScript((dark) => {
        document.addEventListener('DOMContentLoaded', () => { if (dark) document.body.classList.add('theme-dark') })
      }, dark)
      let settings = { primaryMethod: 'call', vkEnabled: true, yandexEnabled: false, vkConfigured: true, yandexConfigured: true, callConfigured: true, smsConfigured: true, telefonipBalance: { status: 'unconfigured' } }
      let saved
      let linked = false
      let accountExists = false
      let postCount = 0
      let action
      await page.route('**/api/site/phone-auth', (route) => {
        if (route.request().method() === 'POST') {
          saved = route.request().postDataJSON()
          settings = { ...settings, ...saved }
        }
        return route.fulfill({ json: { success: true, data: settings } })
      })
      await page.route('**/api/global/auth/vk-status', (route) => route.fulfill({ json: { data: { allowVkAuth: settings.vkEnabled, allowYandexAuth: settings.yandexEnabled, appId: '12345' } } }))
      await page.route('https://unpkg.com/@vkid/**', (route) => route.fulfill({ contentType: 'application/javascript; charset=utf-8', body: `window.VKIDSDK={Config:{init(){}},ConfigResponseMode:{Callback:'callback'},ConfigSource:{LOWCODE:'lowcode'},WidgetEvents:{ERROR:'error'},OneTapInternalEvents:{LOGIN_SUCCESS:'success'},OneTap:class{render({container}){const button=document.createElement('button');button.type='button';button.textContent='Войти с VK ID';button.style.cssText='width:100%;min-height:44px;border-radius:8px;background:#0077ff;color:white;font-weight:600;cursor:pointer';container.appendChild(button);return this}on(){return this}}};` }))
      await page.route('**/api/yandex-id/complete', (route) => {
        if (route.request().method() === 'POST') {
          action = route.request().postDataJSON().action
          postCount++
          return route.fulfill({ json: { token: 'test-token' } })
        }
        return route.fulfill({ json: { linked, phone: "79000000001", accountExists } })
      })
      const origin = `http://127.0.0.1:${server.address().port}`
      await page.goto(`${origin}/cabinet/phone-auth`)
      assert.equal(await page.title(), 'Social auth QA')
      const vk = page.getByRole('switch', { name: 'Разрешить вход через VK ID', exact: true })
      const yandex = page.getByRole('switch', { name: 'Разрешить вход через Яндекс ID', exact: true })
      await vk.waitFor()
      await vk.click()
      await yandex.focus()
      await page.keyboard.press('Space')
      assert.equal(await yandex.isChecked(), true)
      await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('button[aria-busy="true"]') === null)
      assert.deepEqual(saved, { primaryMethod: 'call', vkEnabled: false, yandexEnabled: true })
      await page.reload()
      await yandex.waitFor()
      assert.equal(await yandex.isChecked(), true)
      assert.equal(await vk.isChecked(), false)
      await page.screenshot({ path: path.join(screenshots, `admin-${width}-${dark}.png`), fullPage: true })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      await page.goto(`${origin}/login`)
      await page.getByRole('link', { name: 'Войти с Яндекс ID' }).waitFor()
      assert.equal(await page.getByText('войти через ВКонтакте', { exact: true }).count(), 0)
      await page.getByText('войти через Яндекс', { exact: true }).waitFor()
      await page.getByText('войти по номеру телефона и паролю', { exact: true }).waitFor()
      const branded = page.getByRole('link', { name: 'Войти с Яндекс ID' })
      await branded.focus()
      assert.equal(await branded.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(26, 26, 26)')
      assert.equal(await branded.evaluate(el => getComputedStyle(el).color), 'rgb(255, 255, 255)')
      assert.equal((await branded.boundingBox()).height, 44)
      await page.waitForFunction(() => document.querySelector('.yandex-auth-button-logo')?.naturalWidth === 1280)
      await page.screenshot({ path: path.join(screenshots, `login-${width}-${dark}.png`), fullPage: true })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      settings.vkEnabled = true
      await page.goto(`${origin}/login?providers=both`)
      await page.getByRole('button', { name: 'Войти с VK ID', exact: true }).waitFor()
      const captions = [
        'войти через ВКонтакте',
        'войти через Яндекс',
        'войти по номеру телефона и паролю',
      ]
      const captionStyles = []
      for (const caption of captions) {
        const heading = page.getByText(caption, { exact: true })
        assert.equal(await heading.count(), 1)
        captionStyles.push(await heading.evaluate((node) => {
          const style = getComputedStyle(node)
          const dividers = [...node.parentElement.children].filter((child) => child !== node)
          return { font: style.fontSize, color: style.color, dividers: dividers.length, heights: dividers.map((child) => child.getBoundingClientRect().height) }
        }))
      }
      assert.deepEqual(captionStyles[0], captionStyles[1])
      assert.deepEqual(captionStyles[1], captionStyles[2])
      assert.equal(captionStyles[0].dividers, 2)
      assert.deepEqual(captionStyles[0].heights, [1, 1])
      const phone = page.getByRole('textbox', { name: 'Телефон', exact: true })
      const password = page.getByPlaceholder('Пароль', { exact: true })
      const phoneBorder = await phone.locator('..').locator('..').locator('..').boundingBox()
      const passwordLabel = await page.getByText('Пароль', { exact: true }).boundingBox()
      assert.ok(passwordLabel.y - phoneBorder.y - phoneBorder.height >= 11)
      assert.ok(passwordLabel.y - phoneBorder.y - phoneBorder.height <= 13)
      await phone.fill('79991234567')
      await password.fill('test-password')
      assert.equal(await password.inputValue(), 'test-password')
      assert.equal(await page.getByRole('button', { name: 'Войти', exact: true }).isEnabled(), true)
      assert.equal(await page.getByRole('button', { name: 'Войти с VK ID', exact: true }).isVisible(), true)
      await page.screenshot({ path: path.join(screenshots, `login-both-${width}-${dark}.png`), fullPage: true })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      await page.goto(`${origin}/login?mode=register`)
      const registerProvider = page.getByRole('link', { name: 'Войти с Яндекс ID' })
      assert.equal(await registerProvider.count(), 0)
      for (const checkbox of await page.getByRole('checkbox').all()) await checkbox.check()
      await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
      await registerProvider.waitFor()
      await page.getByText('зарегистрироваться через ВКонтакте', { exact: true }).waitFor()
      await page.getByText('зарегистрироваться через Яндекс', { exact: true }).waitFor()
      assert.equal(await registerProvider.getAttribute('href'), '/api/yandex-id/start')
      await page.screenshot({ path: path.join(screenshots, `register-provider-${width}-${dark}.png`), fullPage: true })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      settings.yandexEnabled = false
      await page.goto(`${origin}/login`)
      await page.getByRole('heading', { name: 'Вход в кабинет' }).waitFor()
      await page.waitForTimeout(150)
      assert.equal(await page.getByRole('link', { name: 'Войти с Яндекс ID' }).count(), 0)
      await page.goto(`${origin}/auth/yandex/complete`)
      const register = page.getByRole('link', { name: 'Зарегистрироваться через Яндекс', exact: true })
      await register.waitFor()
      assert.match(await register.getAttribute('href'), /mode=register/)
      assert.equal(postCount, 0)
      await page.goto(`${origin}/login?mode=register&registerYandex=1&callback=/auth/yandex/complete`)
      for (const checkbox of await page.getByRole('checkbox').all()) await checkbox.check()
      await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
      const phoneInput = page.locator('input[type="tel"]').first()
      await phoneInput.waitFor()
      assert.equal(await phoneInput.isDisabled(), true)
      assert.match(await phoneInput.inputValue(), /900/)
      await page.screenshot({ path: path.join(screenshots, `register-${width}-${dark}.png`), fullPage: true })
      await page.goto(`${origin}/auth/yandex/complete?signed=1&wrong=1`)
      await page.getByRole('button', { name: 'Перейти к регистрации с номером Яндекса' }).waitFor()
      accountExists = true
      // Both first and repeat login redirect without any confirmation click.
      for (const alreadyLinked of [false, true]) {
        linked = alreadyLinked
        const before = postCount
        await page.goto(`${origin}/auth/yandex/complete`)
        await page.waitForURL(`${origin}/cabinet`)
        assert.equal(action, 'login')
        assert.equal(postCount, before + 1)
      }
      await page.goto(`${origin}/auth/yandex/complete?fail=1`)
      await page.getByRole('alert').waitFor()
      assert.equal(await page.evaluate(() => window.__signInCount), 1)
      assert.equal(await page.getByRole('button', { name: 'Войти в кабинет', exact: true }).count(), 0)
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally {
    await browser.close()
    await new Promise((resolve) => server.close(resolve))
  }
})
