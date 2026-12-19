// Сверяет справочники и документацию, без импорта клиентского кода.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'

const directory = new URL('./', import.meta.url)
const read = (file) => readFileSync(new URL(file, directory), 'utf8')
function keys(source, pattern) {
  const values = Array.from(source.matchAll(pattern), (match) => match[1])
  assert.ok(values.length, 'Изменился формат источника — проверьте извлечение ключей')
  return new Set(values)
}

const routes = keys(
  read('../../layouts/content/contentsMap.js').split('export const CONTENTS = Object.freeze(')[1],
  /^  ['"]?([\w-]+)['"]?:\s*\{/gm
)
const menu = keys(
  read('../../helpers/constants.js').split('export const pages = [')[1].split('export const pagesGroups')[0],
  /^\s*href:\s*['"]([\w-]+)['"]/gm
)
const core = keys(read('CABINET_CORE_PARITY.md'), /\/cabinet\/([\w-]+)\x60/g)
const other = keys(read('CABINET_EXTRA_PARITY.md'), /^\| \x60([\w-]+)\x60 · /gm)
const covered = new Set([...core, ...other])
const aliases = ['events', 'questionnaire']
const difference = (set, baseline) => [...set].filter((key) => !baseline.has(key))
const discrepancies = {
  undocumented: difference(routes, new Set([...covered, ...aliases])),
  unregistered: difference(new Set([...covered, ...aliases, ...menu]), routes),
  outsideMenu: difference(covered, new Set([...menu, 'tariff-select'])),
  duplicateSections: [...core].filter((key) => other.has(key)),
}
for (const [kind, unexpected] of Object.entries(discrepancies)) {
  assert.deepEqual(unexpected, [], kind + ' — ' + unexpected.join(', '))
}

let links = 0
for (const file of readdirSync(directory).filter((name) => /^CABINET_.*\.md$/.test(name))) {
  for (const [, ref] of read(file).matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
    if (/^https?:/.test(ref)) continue
    assert.ok(existsSync(new URL(ref, directory)), file + ' → ' + ref)
    links++
  }
}
console.log('Ключей CONTENTS —', routes.size, 'в общем меню —', menu.size)
console.log('Основные разделы —', core.size, 'дополнительные и служебные —', other.size)
console.log('Совместимые адреса —', aliases.join(', '), 'проверено локальных ссылок —', links)
