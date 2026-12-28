const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const React = require('react')
const { JSDOM } = require('jsdom')
const { loadBindings, transformSync } = require('next/dist/build/swc')
const dom = new JSDOM('<!doctype html><html><body></body></html>')
global.window = dom.window
global.document = dom.window.document
global.IS_REACT_ACT_ENVIRONMENT = true
const { createRoot } = require('react-dom/client')
const h = React.createElement
let api, menu

function compile(file, resolve = require) {
  const filename = path.resolve(file)
  const { code } = transformSync(readFileSync(filename, 'utf8'), {
    filename,
    jsc: { parser: { syntax: 'ecmascript', jsx: true }, transform: { react: { runtime: 'automatic' } } },
    module: { type: 'commonjs' },
  })
  const output = {}
  new Function('require', 'exports', code)(resolve, output)
  return output
}
function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
function mount() {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  return {
    container,
    render: async (element) => React.act(async () => root.render(element)),
    close: async () => { await React.act(async () => root.unmount()); container.remove() },
  }
}
function uiResolve(id) {
  if (id === '@components/Notice') return compile('components/Notice.js').default
  if (id === '@components/AppButton') return compile('components/AppButton.js').default
  return require(id)
}
test.before(async () => {
  await loadBindings()
  menu = compile('helpers/constants.js', id => id === './clientTypes.mjs' ? {} : require(id))
  try {
    api = compile('layouts/deferred/createDeferredView.js', uiResolve)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
})
test.after(() => dom.window.close())

test('Общий незавершённый импорт, успех и повторное открытие из кэша', async () => {
  const pending = deferred()
  let imports = 0
  const resource = api.createDeferredResource(() => { imports++; return pending.promise })
  const View = api.createDeferredView(resource)
  assert.equal(imports, 0)
  const a = mount(), b = mount()
  try {
    await a.render(h(React.StrictMode, null, h(View, { value: 'А' })))
    await b.render(h(View, { value: 'Б' }))
    assert.equal(imports, 1)
    assert.equal(a.container.querySelector('[role=status]').textContent, 'Загрузка раздела…')
    await React.act(async () => pending.resolve({ default: ({ value }) => h('p', null, value) }))
    assert.equal(a.container.textContent, 'А')
    assert.equal(b.container.textContent, 'Б')
    await a.render(null)
    await a.render(h(View, { value: 'Возврат' }))
    assert.equal(a.container.textContent, 'Возврат')
    assert.equal(imports, 1)
  } finally { await a.close(); await b.close() }
})

test('Уход до ответа не заменяет новый экран и не монтирует покинутую форму', async () => {
  const pending = deferred()
  let mounts = 0
  const View = api.createDeferredView(api.createDeferredResource(() => pending.promise))
  const screen = mount()
  try {
    await screen.render(h(View))
    await screen.render(h('p', null, 'Другой экран'))
    await React.act(async () => pending.resolve({ default: () => {
      React.useEffect(() => { mounts++ }, [])
      return h('p', null, 'Поздний ответ')
    } }))
    assert.equal(screen.container.textContent, 'Другой экран')
    assert.equal(mounts, 0)
  } finally { await screen.close() }
})

test('Отказ: точный текст, повтор кнопкой и новый запрос после выхода', async () => {
  for (const kind of ['section', 'modal']) {
    const requests = []
    const resource = api.createDeferredResource(() => {
      const request = deferred(); requests.push(request); return request.promise
    })
    const View = api.createDeferredView(resource, kind)
    const screen = mount()
    const noun = kind === 'section' ? 'раздела' : 'окна'
    try {
      await screen.render(h(View))
      assert.equal(screen.container.querySelector('[role=status]').textContent, kind === 'section' ? 'Загрузка раздела…' : 'Загрузка окна…')
      await React.act(async () => requests[0].reject(new Error('Обрыв')))
      assert.ok(screen.container.querySelector('[role=alert]').textContent.includes(kind === 'section' ? 'Не удалось загрузить раздел.' : 'Не удалось загрузить окно.'))
      const button = screen.container.querySelector('button')
      assert.equal(button.getAttribute('aria-label'), `Повторить загрузку ${noun}`)
      assert.equal(button.type, 'button')
      await React.act(async () => button.click())
      assert.equal(requests.length, 2)
      await React.act(async () => requests[1].reject(new Error('Ещё обрыв')))
      await screen.render(null)
      await screen.render(h(View))
      assert.equal(requests.length, 3)
      await React.act(async () => requests[2].resolve({ default: () => h('p', null, 'Готово') }))
      assert.equal(screen.container.textContent, 'Готово')
    } finally { await screen.close() }
  }
})

test('Ошибки рендера не выдаются за отказ импорта', async () => {
  class Boundary extends React.Component {
    state = { error: null }
    static getDerivedStateFromError(error) { return { error } }
    render() { return this.state.error ? h('p', null, this.state.error.message) : this.props.children }
  }
  const View = api.createDeferredView(api.createDeferredResource(async () => ({ default: () => { throw new Error('Ошибка формы') } })))
  const screen = mount()
  const oldError = console.error
  console.error = () => {}
  try {
    await screen.render(h(Boundary, null, h(View)))
    assert.equal(screen.container.textContent, 'Ошибка формы')
    assert.equal(screen.container.querySelector('[role=alert]'), null)
  } finally { console.error = oldError; await screen.close() }
})

// SWC преобразует литеральные import() в отложенный require. Подменяем только
// границу модулей: регистрацию, разрешения, Suspense и повтор исполняет проект.
function registry() {
  const imports = []
  let role = 'user'
  const sectionResolve = id => {
    if (id === '../deferred/createDeferredView') return api
    if (id === '@helpers/constants') return menu
    if (id === '@state/atoms/loggedUserAtom') return 'user'
    if (id === 'jotai') return { useAtomValue: () => ({ role: role === 'as' ? 'dev' : role, impersonation: {active: role === 'as'} }) }
    return uiResolve(id)
  }
  const map = compile('layouts/content/contentsMap.js', id => {
    if (id === './createDeferredSection') return compile('layouts/content/createDeferredSection.js', sectionResolve)
    if (id === 'react/jsx-runtime') return require(id)
    imports.push(id)
    const Component = () => h('p', null, id)
    return { __esModule: true, default: Component, ServiceHeaderAction: Component }
  })
  return { map, imports, setRole: value => { role = value } }
}
test('Маппинг маршрутов: регистрация без импорта, проверка роли до загрузки', async () => {
  const routes = {
    learning: './LearningContent', 'site-news': './SiteNewsContent',
    integrations: './IntegrationsContent', import: './ImportExportContent',
    'ai-usage': './AiUsageAdminContent', 'service-analytics': './ServiceAnalyticsContent',
    'billing-operations': './BillingOperationsContent', dev: './DevContent',
    'radist-requests': './RadistRequestsContent',
    'promo-codes': './PromoCodesContent', 'site-referrals': './SiteReferralSettingsContent',
    'registration-trial': './RegistrationTrialSettingsContent',
    'site-contacts': './SiteContactsSettingsContent',
    'site-billing-provider': './SiteBillingProviderContent',
    'phone-auth': './PhoneAuthSettingsContent', tariffs: './TariffsContent',
  }
  for (const [route, module] of Object.entries(routes)) {
    const { map, imports, setRole } = registry()
    assert.equal(imports.includes(module), false, route)
    const screen = mount()
    const roles = menu.pages.find(item => item.href === route)?.accessRoles
    try {
      if (roles) {
        await screen.render(h(map.CONTENTS[route].Component))
        assert.equal(imports.includes(module), false, route + ' запрет')
        setRole('admin')
        await screen.render(h(map.CONTENTS[route].Component))
        assert.equal(imports.includes(module), roles.includes('admin'), route + ' администратор')
      }
      if (route === 'radist-requests') {
        setRole('as')
        await screen.render(h(map.CONTENTS[route].Component))
        assert.equal(imports.includes(module), false)
      }
      setRole('dev')
      await screen.render(h(map.CONTENTS[route].Component))
      assert.equal(screen.container.textContent, module)
      assert.equal(imports.filter(id => id === module).length, 1)
      assert.equal(imports.some(id => id.includes('newsFunc') || id.includes('NewsRichTextEditor')), false)
    } finally { await screen.close() }
  }
})

test('Окно новости: синхронное описание, роли, аргументы, подтверждение и сохранение ввода', async () => {
  const pending = deferred()
  let imports = 0, factoryCalls = 0, saved = 0
  const news = compile('layouts/modals/deferredNewsFunc.js', id => {
    if (id === '../deferred/createDeferredView') return {
      ...api,
      createDeferredResource: importer => api.createDeferredResource(() => {
        imports++
        return pending.promise.then(importer)
      }),
    }
    if (id === './modalsFunc/newsFunc') {
      return { __esModule: true, default: factory }
    }
    return require(id)
  })
  const args = []
  // Фабрика загружается тем же общим адаптером, без изменения внутренностей формы.
  const factory = (item, onSaved) => {
    factoryCalls++; args.push([item, onSaved])
    return { Children: function Form({ setOnConfirmFunc, setDisableConfirm }) {
      const [value, setValue] = React.useState(item?.title || '')
      React.useEffect(() => {
        setDisableConfirm(false)
        setOnConfirmFunc(onSaved)
      }, [setDisableConfirm, setOnConfirmFunc])
      return h('input', { value, onChange: event => setValue(event.target.value) })
    } }
  }
  // Проверка генератора с настоящим ленивым описанием, остальные окна — границы.
  const descriptions = []
  const generator = compile('layouts/modals/modalsFuncGenerator.js', id => {
    if (id === './deferredNewsFunc') return news
    if (id === '@state/storeHelpers') return { setAtomValue: (_atom, value) => descriptions.push(value) }
    if (id === '@state/selectors/addModalSelector') return {}
    if (id === '@helpers/workItemTerminology.mjs') return { resolveWorkItemTerminology: () => ({}) }
    if (id === '@helpers/serviceDeleteCheck') return {}
    if (id.startsWith('./modalsFunc/') || id === './confirmFunc') return () => ({})
    return require(id)
  }).default
  for (const role of ['user', 'admin', undefined]) {
    const funcs = generator({}, {}, { role })
    assert.equal(funcs.news.add(), null)
    assert.equal(funcs.news.edit({ _id: 'запрет' }), null)
  }
  assert.equal(descriptions.length, 0)
  assert.equal(imports, 0)
  const item = { _id: 'новость', title: 'Черновик' }
  const onSaved = () => { saved++ }
  const funcs = generator({}, {}, { role: 'dev' })
  funcs.news.add(onSaved)
  funcs.news.edit(item, onSaved)
  assert.equal(imports, 0)
  assert.equal(descriptions[0].title, 'Новая новость')
  const descriptor = descriptions[1]
  assert.equal(descriptor.title, 'Редактирование новости')
  assert.equal(descriptor.confirmButtonName, 'Сохранить')
  assert.equal(typeof descriptor.Children, 'function')
  assert.equal(descriptor.onConfirm, undefined)
  let confirm, disabled
  const props = { setOnConfirmFunc: value => { confirm = value }, setDisableConfirm: value => { disabled = value } }
  const screen = mount()
  try {
    await screen.render(h(descriptor.Children, props))
    assert.equal(confirm, undefined)
    assert.equal(disabled, true)
    assert.equal(imports, 1)
    await React.act(async () => pending.resolve())
    assert.equal(disabled, false)
    assert.deepEqual(args[0], [item, onSaved])
    const input = screen.container.querySelector('input')
    await screen.render(h(descriptor.Children, { ...props }))
    assert.equal(screen.container.querySelector('input'), input)
    assert.equal(factoryCalls, 1)
    await React.act(async () => confirm())
    assert.equal(saved, 1)
    await screen.render(null)
    await screen.render(h(descriptions[0].Children, props))
    assert.deepEqual(args[1], [null, onSaved])
    assert.equal(imports, 1)
  } finally { await screen.close() }
})

test('Ядро и частые действия не запускают ленивых импортов', async () => {
  const { map, imports } = registry()
  const initial = [...imports]
  const screen = mount()
  try {
    for (const route of ['attention', 'menu', 'tasks', 'events', 'clients', 'transactions', 'services', 'documents', 'proposals', 'statistics']) {
      await screen.render(h(map.CONTENTS[route].Component))
      assert.deepEqual(imports, initial)
    }
    const calls = []
    const funcs = compile('layouts/modals/modalsFuncGenerator.js', id => {
      if (id === './deferredNewsFunc') return () => { throw new Error('Лишняя загрузка') }
      if (id === '@state/storeHelpers') return { setAtomValue: (_atom, value) => calls.push(value) }
      if (id === '@state/selectors/addModalSelector' || id === '@helpers/serviceDeleteCheck') return {}
      if (id === '@helpers/workItemTerminology.mjs') return { resolveWorkItemTerminology: () => ({}) }
      if (id.startsWith('./modalsFunc/') || id === './confirmFunc') return (...args) => ({ id, args })
      return require(id)
    }).default({}, {}, { role: 'user' })
    funcs.event.create()
    funcs.event.edit('заказ')
    funcs.event.additionalEvents('контакт')
    funcs.client.add()
    funcs.client.edit('клиент')
    funcs.confirm({ title: 'Проверка' })
    funcs.error('Ошибка')
    assert.deepEqual(calls.map(call => call.id), [
      './modalsFunc/eventFunc', './modalsFunc/eventFunc', './modalsFunc/eventAdditionalEventsFunc',
      './modalsFunc/clientFunc', './modalsFunc/clientFunc', './confirmFunc', './modalsFunc/errorFunc',
    ])
  } finally { await screen.close() }
})

test('Серверный поток дожидается выбранного раздела и возвращает его содержимое', async () => {
  const { renderToPipeableStream } = require('react-dom/server')
  const { Writable } = require('node:stream')
  const pending = deferred()
  const View = api.createDeferredView(api.createDeferredResource(() => pending.promise))
  const chunks = []
  await new Promise((resolve, reject) => {
    const sink = new Writable({ write(chunk, _encoding, done) { chunks.push(chunk.toString()); done() } })
    sink.on('finish', resolve)
    sink.on('error', reject)
    const stream = renderToPipeableStream(h(View), {
      onAllReady() { stream.pipe(sink) },
      onError: reject,
    })
    pending.resolve({ default: () => h('p', null, 'Содержимое на сервере') })
  })
  assert.ok(chunks.join('').includes('Содержимое на сервере'))
})

test('Настоящие Modal и newsFunc: нет сохранения при загрузке и отказе, повтор и onSaved', async () => {
  const requests = [], writes = []
  let saved = 0, closed = 0
  const realNews = compile('layouts/modals/modalsFunc/newsFunc.js', id => {
    if (id === '@components/NewsRichTextEditor') return ({ value, onChange }) => h('button', {
      type: 'button', 'aria-label': 'Текст новости', onClick: () => onChange('<p>Новый текст</p>'),
    }, value)
    if (id === '@components/Input') return ({ label, value, onChange }) => h('button', {
      type: 'button', 'aria-label': label, onClick: () => onChange(value + ' правка'),
    }, value)
    if (id === '@components/FormWrapper') return ({ children }) => h('div', null, children)
    if (id === '@helpers/CRUD') return {
      putData: async (...args) => { writes.push(['put', ...args]); args[2]() },
      postData: async (...args) => { writes.push(['post', ...args]); args[2]() },
    }
    if (id === '@helpers/whatsNew.mjs') return require(path.resolve('helpers/whatsNew.mjs'))
    if (id === '@helpers/newsRichText.mjs') return require(path.resolve('helpers/newsRichText.mjs'))
    return uiResolve(id)
  })
  const news = compile('layouts/modals/deferredNewsFunc.js', id => {
    if (id === '../deferred/createDeferredView') return {
      ...api,
      createDeferredResource: importer => api.createDeferredResource(() => {
        const request = deferred(); requests.push(request)
        return request.promise.then(importer)
      }),
    }
    if (id === './modalsFunc/newsFunc') return realNews
    return require(id)
  }).default
  const buttons = compile('layouts/modals/ModalButtons.js', id => {
    if (id === '@helpers/isObject') return compile('helpers/isObject.js').default
    if (id === '@components/Divider') return () => h('hr')
    if (id === '@components/LoadingSpinner') return () => h('span', null, 'Загрузка')
    if (id === '@components/Button') return () => null
    return uiResolve(id)
  }).default
  const setModals = () => {}
  const router = { refresh() {} }
  const Modal = compile('layouts/modals/Modal.js', id => {
    if (id === '@components/Tooltip') return ({ children }) => children
    if (id === '@layouts/modals/ModalButtons') return buttons
    if (id === '@state/atoms/modalsAtom' || id === '@state/atoms') return {}
    if (id === 'jotai') return { useAtomValue: () => ({ confirm() {} }), useSetAtom: () => setModals }
    if (id === 'next/navigation') return { useRouter: () => router }
    if (id === 'framer-motion') return { motion: { div: 'div' } }
    return require(id)
  }).default
  const item = { _id: 'synthetic-news', title: 'Заголовок', contentHtml: '<p>Текст</p>' }
  const descriptor = news(item, () => { saved++ })
  const screen = mount()
  const saveButton = () => [...screen.container.querySelectorAll('button')].find(button => button.textContent === 'Сохранить')
  const enter = async () => React.act(async () => screen.container.querySelector('[role=dialog]').dispatchEvent(
    new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
  ))
  const renderModal = async () => screen.render(h(React.StrictMode, null, h(Modal, {
    ...descriptor, onClose: () => { closed++ },
  })))
  try {
    await renderModal()
    assert.equal(requests.length, 1)
    assert.equal(saveButton(), undefined)
    await enter()
    assert.equal(writes.length, 0)
    await React.act(async () => requests[0].reject(new Error('Обрыв')))
    assert.equal(saveButton(), undefined)
    await enter()
    assert.equal(writes.length, 0)
    await React.act(async () => screen.container.querySelector('[aria-label="Повторить загрузку окна"]').click())
    assert.equal(requests.length, 2)
    // Уходим до ответа; поздняя загрузка не оживляет закрытую форму.
    await screen.render(h('p', null, 'Другой экран'))
    await React.act(async () => requests[1].resolve())
    assert.equal(screen.container.textContent, 'Другой экран')
    await renderModal()
    assert.equal(requests.length, 2)
    assert.equal(saveButton(), undefined) // неизменённая новость
    const title = screen.container.querySelector('[aria-label="Заголовок"]')
    await React.act(async () => title.click())
    assert.equal(saveButton().disabled, false)
    await renderModal()
    assert.equal(screen.container.querySelector('[aria-label="Заголовок"]'), title)
    assert.equal(title.textContent, 'Заголовок правка')
    await React.act(async () => saveButton().click())
    assert.equal(writes.length, 1)
    assert.equal(writes[0][0], 'put')
    assert.equal(writes[0][1], '/api/news/synthetic-news')
    assert.equal(writes[0][2].title, 'Заголовок правка')
    assert.equal(saved, 1)
    assert.equal(closed, 1)
  } finally { await screen.close() }
})
