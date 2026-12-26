const test = require('node:test')
const assert = require('node:assert/strict')
const React = require('react')
const { JSDOM } = require('jsdom')

test('Единый таймер: граница минуты, фон, возврат, отключение и отписка', async t => {
  const dom = new JSDOM('<main></main>', { pretendToBeVisual: true })
  global.window = dom.window
  global.document = dom.window.document
  global.IS_REACT_ACT_ENVIRONMENT = true
  t.after(() => {
    dom.window.close()
    delete global.window
    delete global.document
    delete global.IS_REACT_ACT_ENVIRONMENT
  })
  const { createRoot } = require('react-dom/client')
  const { useEventClock } = await import('../../helpers/useEventClock.js')
  const root = createRoot(document.querySelector('main'))
  const timers = new Map()
  t.mock.timers.enable({ apis: ['Date'], now: 43700 })
  t.mock.method(global, 'setTimeout', (callback, delay) => {
    timers.set(callback, delay)
    return callback
  })
  t.mock.method(global, 'clearTimeout', id => timers.delete(id))
  let items
  function Clock({ enabled }) {
    const now = useEventClock(enabled, items)
    assert.ok(now instanceof Date)
    return React.createElement('span', null, now.getTime())
  }
  const render = enabled => React.act(() => root.render(
    Array.from({ length: 10 }, (_, key) => React.createElement(Clock, { key, enabled }))
  ))
  const values = () => new Set(Array.from(document.querySelectorAll('span'), el => Number(el.textContent)))
  await render(false)
  assert.equal(timers.size, 0)
  await render(true)
  assert.deepEqual([...timers.values()], [16301])
  assert.equal(global.setTimeout.mock.callCount(), 1)
  t.mock.timers.tick(16301)
  await React.act(() => timers.keys().next().value())
  assert.deepEqual(values(), new Set([60001]))
  assert.deepEqual([...timers.values()], [60000])
  const visibility = hidden => React.act(() => {
    Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
    document.dispatchEvent(new window.Event('visibilitychange'))
  })
  await visibility(true)
  assert.equal(timers.size, 0)
  t.mock.timers.tick(122100)
  await visibility(false)
  assert.deepEqual(values(), new Set([182101]))
  assert.deepEqual([...timers.values()], [57900])
  items = [{ kind: 'event', date: new Date(190500), dateEnd: new Date(196000) }]
  await render(true)
  assert.deepEqual([...timers.values()], [8399])
  t.mock.timers.tick(8399)
  await React.act(() => timers.keys().next().value())
  assert.deepEqual(values(), new Set([190500]))
  assert.deepEqual([...timers.values()], [5500])
  // Обновление подписчиков завершается позже начала минуты: проверяем срок
  // задач и задатков сразу, не откладывая его до следующей минуты.
  items = [{ kind: 'event', date: new Date(240000), dateEnd: new Date(300000) }]
  await render(true)
  t.mock.timers.tick(49500)
  const slow = t.mock.method(Date, 'now', () => 240002)
  await React.act(() => timers.keys().next().value())
  assert.deepEqual(values(), new Set([240000]))
  assert.deepEqual([...timers.values()], [0])
  slow.mock.restore()
  t.mock.timers.tick(2)
  await React.act(() => timers.keys().next().value())
  assert.deepEqual(values(), new Set([240002]))
  assert.deepEqual([...timers.values()], [59998])
  await React.act(() => root.unmount())
  await visibility(false)
  assert.equal(timers.size, 0)
})
