const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs/promises')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const esbuild = require(process.env.ESBUILD_MODULE || '../../mobile/node_modules/esbuild')

// Внутренние окна и состояние настоящие. Только маршрутизатор, данные формы
// и подсказка заменены локальными фикстурами. Сервер не запускается.
const fixture = `
  import { StrictMode } from 'react'
  import { createRoot } from 'react-dom/client'
  import { Provider, createStore } from 'jotai'
  import { modalsFuncAtom, modalsAtom } from '@state/atoms'
  import addModal from './state/selectors/addModalSelector'
  import ModalsPortal from './layouts/modals/ModalsPortal'
  import confirmFunc from './layouts/modals/confirmFunc'
  import DropDown from './components/DropDown'
  import AddressSuggestField from './components/AddressSuggestField'
  const store = createStore()
  const add = props => store.set(addModal, props)
  const confirm = props => add(confirmFunc(props))
  store.set(modalsFuncAtom, { confirm, add })
  window.saved = 0
  window.closeCount = 0
  const nested = () => add({
    title: 'Выбор клиента',
    Children: () => <input aria-label="Поиск" autoFocus />,
  })
  function Form({setOnShowOnCloseConfirmDialog}) {
    return <>
      <input aria-label="Имя" onChange={event => setOnShowOnCloseConfirmDialog(!!event.target.value)}/>
      <AddressSuggestField placeholder="Адрес" address={{}} onChange={()=>{}}/>
      <button onClick={nested}>Клиент</button>
      <div onClick={event => event.stopPropagation()}>
        <DropDown trigger={() => <button>Действия</button>} renderInPortal>
          <button>Пункт</button>
        </DropDown>
      </div>
      <button onClick={() => confirm({title: 'Удалить задачу?', text: 'Проверка', onConfirm: () => {}})}>Удалить</button>
      <button hidden>Скрыто</button>
    </>
  }
  const open = () => add({
    title: 'Заказ', Children: Form,
    confirmButtonName: 'Сохранить', waitForConfirm: true,
    onConfirm: () => new Promise(resolve => { window.saved++; window.release = resolve }),
    onClose: () => {window.closeCount++}
  })
  history.replaceState({page: 'предыдущая'}, '', '/previous')
  history.pushState({page: 'заказы', __NA:true}, '', '/orders')
  createRoot(document.querySelector('main')).render(<StrictMode><Provider store={store}>
    <button onClick={open}>Создать</button>
    <ModalsPortal />
    <button>Фоновая команда</button>
  </Provider></StrictMode>)
`

async function buildPage() {
  const mocks = {
    '@state/atoms': `import {atom} from 'jotai'
      export {default as modalsAtom} from './state/atoms/modalsAtom'
      export const modalsFuncAtom = atom({})`,
    'next/navigation': 'export const useRouter = () => ({refresh(){}})',
    '@components/Tooltip': 'export default ({children}) => children',
  }
  const bundle = await esbuild.build({
    stdin: { contents: fixture, loader: 'jsx', resolveDir: process.cwd() },
    bundle: true, write: false, jsx: 'automatic', loader: {'.js': 'jsx'},
    define: {'process.env.NODE_ENV':'"development"', 'process.env':'{}'},
    plugins: [{
      name: 'local-dialog-fixture',
      setup(build) {
        build.onResolve({filter: /.*/}, ({path: name}) => {
          if (Object.hasOwn(mocks, name)) return {path:name, namespace:'fixture'}
          if (/^@(components|state|layouts|helpers)\//.test(name))
            return {path:path.resolve(name.slice(1) + (path.extname(name) ? '' : '.js'))}
        })
        build.onLoad({filter: /.*/, namespace:'fixture'}, ({path: name}) => ({
          contents: mocks[name], resolveDir: process.cwd(), loader:'jsx'
        }))
      }
    }]
  })
  const from = path.resolve('app/globals.css')
  const styles = (await fs.readFile(from, 'utf8'))
    .replace(/^@source .+;$/gm, '')
    .replace("@import 'tailwindcss';", `@import 'tailwindcss' source(none);
      @source '../layouts/modals/*.js';
      @source '../components/{AppButton,Divider,AddressSuggestField,DropDown}.js';`)
  const {css} = await require('postcss')([require('@tailwindcss/postcss')()]).process(styles, {from})
  return '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>' +
    css + '</style><main></main><script>' + bundle.outputFiles[0].text.replaceAll('</script','<\\/script') + '</script>'
}

test('Диалоги — вложенность, фокус, системный возврат и несохранённые данные', {timeout: 90000}, async () => {
  const html = await buildPage()
  const browser = await chromium.launch({channel: 'chrome', headless: true})
  try {
    for (const width of [390, 1365]) {
      const touch = width === 390
      const page = await browser.newPage({
        viewport: {width, height: 800}, isMobile: touch, hasTouch: touch, serviceWorkers: 'block'
      })
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      page.setDefaultTimeout(4500)
      await page.route('**/*', route => {
        if (route.request().url() === 'https://vedelo.test/fixture') {
          return route.fulfill({contentType:'text/html', body:html})
        }
        if (route.request().url() === 'https://vedelo.test/brand/vedelo-mark.svg') {
          return route.fulfill({path:'public/brand/vedelo-mark.svg'})
        }
        errors.push('Неожиданный запрос ' + route.request().url())
        return route.abort()
      })
      await page.goto('https://vedelo.test/fixture')
      if (touch) await page.evaluate(() => document.body.classList.add('theme-dark'))
      const button = name => page.getByRole('button', {name, exact:true})
      const top = page.locator('.cabinet-dialog').last()
      const name = page.getByLabel('Имя', {exact:true})
      const back = () => page.evaluate(() => history.back())
      const press = key => page.keyboard.press(key)
      const focus = async locator => locator.evaluate(el => el === document.activeElement)
      const count = n => page.waitForFunction(n => document.querySelectorAll('.cabinet-dialog').length === n, n)
      const restored = () => page.waitForFunction(() => history.state?.page === 'заказы' &&
        history.state.__NA && !history.state.vedeloDialog)
      const start = button('Создать')
      await start.focus()
      await press('Enter')
      await count(1)
      assert.ok(await focus(button('Закрыть окно')))
      await press('Shift+Tab')
      assert.ok(await focus(button('Отмена')))
      await press('Tab')
      assert.ok(await focus(button('Закрыть окно')))
      await page.getByPlaceholder('Адрес').focus()
      await press('Escape')
      await button('Действия').click()
      await page.getByRole('menu').waitFor()
      await press('Escape')
      await page.getByRole('menu').waitFor({state:'detached'})
      await name.fill('Тест')
      const client = button('Клиент')
      await client.click()
      await count(2)
      assert.ok(await focus(page.getByLabel('Поиск')))
      await back()
      await count(1)
      assert.ok(await focus(client))
      await button('Удалить').click()
      await button('Подтвердить').waitFor()
      assert.equal(await button('Выйти без сохранения').count(), 0)
      await press('Escape')
      await count(1)
      await name.focus()
      await back()
      await count(2)
      const stay = button('Продолжить редактирование')
      assert.ok(await focus(stay))
      const size = await top.boundingBox()
      assert.ok(size.height < 400 && size.width < Math.min(width, 480))
      assert.ok(await top.evaluate(node => node.scrollWidth <= node.clientWidth))
      await back()
      await count(1)
      assert.equal(await name.inputValue(), 'Тест')
      assert.ok(await focus(name))
      await press('Escape')
      if (touch) await stay.tap()
      else await stay.click()
      await count(1)
      assert.equal(await name.inputValue(), 'Тест')
      await button('Закрыть окно').click()
      await button('Выйти без сохранения').click()
      await count(0)
      await restored()
      assert.ok(await focus(start), 'После выхода фокус должен вернуться к созданию')
      assert.equal(await page.evaluate(() => window.closeCount), 1)
      await start.click()
      await name.fill('Тест 2')
      await button('Сохранить').click()
      await press('Tab')
      assert.ok(await top.evaluate(node => node.contains(document.activeElement)))
      await back()
      await press('Escape')
      await page.waitForFunction(() => history.state.vedeloDialog && window.saved === 1)
      await page.evaluate(() => window.release())
      await count(0)
      await restored()
      assert.equal(await page.evaluate(() => window.closeCount), 2)
      await start.click()
      await count(1)
      if (touch) await back()
      else await page.mouse.click(4, 300)
      await count(0)
      await restored()
      await back()
      await page.waitForFunction(() => history.state?.page === 'предыдущая')
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally {
    await browser.close()
  }
})

