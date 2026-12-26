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

const cssMocks = {}
for (const file of [
  'layouts/modals/modalsFunc/AdditionalEvent.module.css',
  'components/CardButtons.module.css',
]) {
  cssMocks[file] = {}
}

function load(filename, dependencies) {
  const absolute = path.resolve(filename)
  const { code } = transformSync(readFileSync(absolute, 'utf8'), {
    filename: absolute,
    jsc: {
      parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } },
    },
    module: { type: 'commonjs' },
  })
  const mod = { exports: {} }
  const resolve = (id) => {
    if (id in dependencies) return dependencies[id]
    if (id.endsWith('.module.css') || id.endsWith('.css')) return {}
    return require(id)
  }
  new Function('require', 'module', 'exports', code)(
    resolve,
    mod,
    mod.exports
  )
  return mod.exports
}

const Box = ({ children }) => React.createElement('div', null, children)

test.before(async () => loadBindings())
test.after(() => dom.window.close())

test('task editor lets choose task or event, hides done for event and saves kind', async () => {
  let opened
  const modalsFunc = {
    add: (config) => {
      opened = config
    },
  }
  const editor = load('layouts/modals/modalsFunc/eventAdditionalEventEditorModal.js', {
    '@helpers/fieldHelp.json': require('../../helpers/fieldHelp.json'),
    '@helpers/formatDateTime': () => '20 дек., 10:00',
    '@helpers/upcomingEventsOverview': await import('../../helpers/upcomingEventsOverview.js'),
    '@helpers/useWorkItemTerminology': () => ({ accusative: 'заказ' }),
    '@components/Notice': Box,
    '@state/atoms/loggedUserAtom': {},
    jotai: { useAtomValue: () => ({ role: 'user' }) },
    '@tanstack/react-query': { useQuery: () => ({ data: null, isLoading: false }) },
    '@helpers/googleTasksBeta.mjs': { isGoogleTasksDeveloper: () => false },
    '@components/ComboBox': ({ label, items, value, onChange }) =>
      React.createElement(
        'div',
        { role: 'group', 'aria-label': label },
        items.map((item) =>
          React.createElement(
            'button',
            {
              key: item.value,
              type: 'button',
              'aria-pressed': value === item.value,
              onClick: () => onChange(item.value),
            },
            item.name
          )
        )
      ),
    '@components/Input': ({ label, value, onChange }) =>
      React.createElement('input', {
        'aria-label': label,
        value: value ?? '',
        onChange: (event) => onChange(event.target.value),
      }),
    '@components/Textarea': ({ label, value, onChange }) =>
      React.createElement('textarea', {
        'aria-label': label,
        value: value ?? '',
        onChange: (event) => onChange(event.target.value),
      }),
    '@components/DateTimePicker': ({ label }) =>
      React.createElement('button', { type: 'button' }, label),
    '@components/QuickActionButtons': () => null,
    '@components/IconCheckBox': ({ label, checked, onClick }) =>
      React.createElement(
        'button',
        { type: 'button', 'aria-pressed': Boolean(checked), onClick },
        label
      ),
    '@components/Notice': ({ children }) => React.createElement('div', null, children),
    '@components/GoogleAdditionalSyncFields': () => null,
    '@helpers/additionalEvents': {
      getAdditionalEventEnd: (item) => {
        if (!item?.date) return null
        const duration = Number(item.googleDurationMinutes)
        const minutes = Number.isFinite(duration) && duration >= 5 && duration <= 1440 ? duration : 30
        return new Date(Date.parse(item.date) + minutes * 60000)
      },
    },
  }).default

  const saved = []
  let titleUpdate
  editor({
    modalsFunc,
    sourceItem: {
      title: 'Встреча гостей',
      date: '2026-12-20T10:00:00.000Z',
      done: true,
      doneAt: '2026-12-20T11:00:00.000Z',
    },
    onConfirm: async (item) => saved.push(item),
  })
  assert.equal(opened.title, 'Создание задачи')

  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  try {
    await React.act(async () => {
      root.render(
        React.createElement(opened.Children, {
          setOnConfirmFunc() {},
          closeModal() {},
          setDisableConfirm() {},
          setTitle: (value) => {
            titleUpdate = value
          },
        })
      )
    })
    const typeGroup = container.querySelector('[role="group"][aria-label="Тип"]')
    assert.ok(typeGroup, 'в редакторе должен быть выбор типа')
    assert.deepEqual(
      [...typeGroup.querySelectorAll('button')].map((button) => button.textContent),
      ['Задача', 'Событие']
    )
    assert.equal(
      typeGroup.querySelector('button[aria-pressed="true"]').textContent,
      'Задача'
    )
    const doneButton = [...container.querySelectorAll('button')]
      .find((button) => button.textContent === 'Сделано')
    assert.ok(doneButton, 'у задачи должна быть отметка «Сделано»')

    const eventButton = [...typeGroup.querySelectorAll('button')]
      .find((button) => button.textContent === 'Событие')
    await React.act(async () => eventButton.click())
    assert.equal(
      typeGroup.querySelector('button[aria-pressed="true"]').textContent,
      'Событие'
    )
    const doneButtons = [...container.querySelectorAll('button')]
      .filter((button) => button.textContent === 'Сделано')
    assert.equal(doneButtons.length, 0, 'у события не должно быть отметки «Сделано»')
    assert.equal(titleUpdate, 'Создание события')
    const endButton = [...container.querySelectorAll('button')]
      .find((button) => button.textContent === 'Дата и время окончания')
    assert.ok(endButton, 'у события должно быть поле даты и времени окончания')
    assert.equal(
      [...container.querySelectorAll('button')]
        .filter((button) => /Длительность события/.test(button.textContent)).length,
      0,
      'поля длительности события быть не должно'
    )

    await React.act(async () => opened.onConfirm())
    assert.equal(saved.length, 1)
    assert.equal(saved[0].kind, 'event')
    assert.equal(saved[0].dateEnd, '2026-12-20T10:30:00.000Z')
    assert.equal(saved[0].done, false)
    assert.equal(saved[0].doneAt, null)
  } finally {
    await React.act(async () => root.unmount())
    container.remove()
  }
})

test('task cards label task/event and hide the done toggle for events', async () => {
  const Card = load('layouts/modals/modalsFunc/AdditionalEventCard.js', {
    '@components/DropDown': Box,
    '@components/SwipeableCard': Box,
    '@components/CabinetIcon': () => null,
    '@components/CardButtons.module.css': {},
    '@helpers/formatDateTime': () => '20 дек., 10:00',
    '@helpers/formatEventDateRange.mjs': { formatEventDateRange: (start, end) =>
      end ? '20 дек., 10:00 - 11:00' : '20 дек., 10:00' },
    '@helpers/useWorkItemTerminology': () => ({ accusative: 'заказ' }),
    '@helpers/additionalEvents': await import('../../helpers/additionalEvents.js'),
    '@helpers/useEventClock': { useEventClock: () => new Date('2026-12-20T08:00:00Z') },
  }).default

  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  try {
    await React.act(async () => {
      root.render(
        React.createElement(Card, {
          index: 0,
          item: { title: 'Позвонить', date: '2026-12-20T10:00:00.000Z' },
        })
      )
    })
    assert.match(container.textContent, /Задача/)
    assert.match(container.textContent, /Позвонить/)
    assert.equal(
      container.querySelectorAll('button[aria-label="Отметить как выполнено"]').length,
      1
    )

    await React.act(async () => {
      root.render(
        React.createElement(Card, {
          index: 1,
          item: {
            title: 'Встреча гостей',
            kind: 'event',
            date: '2026-12-21T12:00:00.000Z',
            dateEnd: '2026-12-21T13:00:00.000Z',
            done: true,
            doneAt: '2026-12-21T13:00:00.000Z',
          },
        })
      )
    })
    assert.match(container.textContent, /Событие/)
    assert.match(container.textContent, /Встреча гостей/)
    assert.match(container.textContent, /10:00 - 11:00/)
    assert.doesNotMatch(container.textContent, /Выполнено/)
    assert.equal(
      container.querySelectorAll('button[aria-label="Отметить как выполнено"]').length,
      0
    )
    assert.equal(
      container.querySelectorAll('button[aria-label="Отметить как не выполнено"]').length,
      0
    )
  } finally {
    await React.act(async () => root.unmount())
    container.remove()
  }
})
