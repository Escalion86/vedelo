import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const dictionary = new URL('./cabinet.tokens.json', import.meta.url)
const { color, space, text, control, motionMs, gesture, layout } = JSON.parse(
  readFileSync(dictionary, 'utf8')
)

function luminance(hex) {
  assert.match(hex, /^#[0-9a-f]{6}$/i)
  const [r, g, b] = hex.slice(1).match(/../g).map((part) => {
    const value = Number.parseInt(part, 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return r * 0.2126 + g * 0.7152 + b * 0.0722
}

assert.deepEqual(Object.keys(color.light).sort(), Object.keys(color.dark).sort())
for (const theme of ['light', 'dark']) {
  const palette = color[theme]
  let pairs = 0
  let minimum = Infinity
  function check(foreground, background, target = 4.5) {
    const a = luminance(palette[foreground])
    const b = luminance(palette[background])
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    assert.ok(ratio >= target, `${theme} ${foreground}/${background}: ${ratio.toFixed(3)} < ${target}`)
    pairs += 1
    if (target === 4.5) minimum = Math.min(minimum, ratio)
  }
  for (const background of ['surface', 'paper', 'selected']) {
    for (const role of ['ink', 'muted', 'accent', 'info', 'success', 'danger']) {
      check(role, background)
    }
    check('primary', background, 3)
  }
  for (const role of ['info', 'success', 'danger']) {
    check(role, role + 'Soft')
    check('ink', role + 'Soft')
  }
  check('onPrimary', 'primary')
  console.log(`${theme} — проверено пар ${pairs}, минимальный контраст текста ${minimum.toFixed(2)}:1`)
}

const ascending = (list) => list.every((n, i) => n > (i ? list[i - 1] : 0))
assert.ok(ascending(space))
assert.ok(ascending([layout.min, layout.rail, layout.split, layout.wide]))
assert.ok(text.field[0] >= 16)
for (const [type, spec] of Object.entries(text)) {
  if (type !== 'family') assert.ok(spec[1] > spec[0], type)
}
assert.ok(control.touchWeb >= 44 && control.touchAndroid >= 48)
assert.ok(control.contactVisible <= control.touchWeb && control.icon <= control.contactVisible)
assert.ok(control.plus > control.touchAndroid && control.plusRise < control.plus / 2)
assert.ok(control.focusWidth >= 2 && control.focusGap >= 2)
assert.equal(motionMs.reduced, 0)
assert.ok(ascending([gesture.start, gesture.release, gesture.maxReveal]))
assert.ok(gesture.axisRatio > 1)
assert.deepEqual(gesture.actions.work, ['edit', 'statusPicker'])
for (const key of ['client', 'transaction', 'service']) {
  assert.deepEqual(gesture.actions[key], ['edit', 'confirmDelete'])
}
console.log('Геометрия, типографика, движение и действия в спецификации проверены.')
