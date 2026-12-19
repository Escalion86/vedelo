const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')

test('карточки новостей имеют адаптивный отступ от краёв списка', () => {
  const source = readFileSync(
    path.resolve('layouts/content/SiteNewsContent.js'),
    'utf8'
  )

  const css = readFileSync(path.resolve('layouts/content/CabinetExtraWorkspace.module.css'), 'utf8')
  assert.match(source, /className=\{s.frame\}/)
  assert.match(css, /\.frame, \.settings \{[^}]*padding: 7px clamp\(16px,2.4vw,36px\) 18px/)
  assert.match(css, /@media \(max-width:687px\)[\s\S]*?padding-inline: 17px/)
})
