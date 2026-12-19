import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const original = readFileSync(resolve(root, 'docs/field-help/APPROVED.json'))
if (createHash('sha256').update(original).digest('hex') !== 'f13c42dc7a18aa5459e28bea41741e92f80a78c9d0615da8e17d38fdc6ec922c') {
  throw new Error('Исходный каталог APPROVED.json изменился. Уточнения вносятся в REVISIONS.json.')
}
const approved = JSON.parse(original.toString('utf8'))
const revisions = JSON.parse(readFileSync(resolve(root, 'docs/field-help/REVISIONS.json'), 'utf8'))
const matrix = JSON.parse(readFileSync(resolve(root, 'docs/field-help/MATRIX.json'), 'utf8'))
for (const [key, revision] of Object.entries(revisions)) {
  if (!Object.hasOwn(matrix, key)) throw new Error(`Уточнение для неизвестного ключа: ${key}`)
  for (const field of ['reason', 'text']) {
    if (typeof revision?.[field] !== 'string' || !revision[field].trim()) {
      throw new Error(`Не заполнено уточнение: ${key} / ${field}`)
    }
  }
}
const entries = Object.entries(matrix)
if (approved.length !== 94 || entries.length !== 94) {
  throw new Error('Каталог должен содержать ровно 94 согласованные записи')
}
const matched = new Set()
const texts = Object.fromEntries(entries.map(([key, target]) => {
  if (!/^[a-z][a-zA-Z]*\.[a-z][a-zA-Z]*$/.test(key)) throw new Error(`Нестабильный ключ: ${key}`)
  const matches = approved.filter((entry) => entry.source === target.source && entry.field === target.field)
  if (matches.length !== 1 || matched.has(matches[0])) throw new Error(`Неоднозначная запись: ${key}`)
  matched.add(matches[0])
  return [key, revisions[key]?.text ?? matches[0].text]
}))
const content = `${JSON.stringify(texts, null, 2)}\n`
const targets = ['helpers/fieldHelp.json', 'mobile/src/shared/domain/fieldHelp.generated.json']
for (const target of targets) {
  const path = resolve(root, target)
  if (process.argv.includes('--check')) {
    if (readFileSync(path, 'utf8') !== content) throw new Error(`Каталог устарел: ${target}`)
  } else {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
}
console.log(`Каталог: ${matched.size} записей; обе копии ${process.argv.includes('--check') ? 'проверены' : 'сгенерированы'}`)
