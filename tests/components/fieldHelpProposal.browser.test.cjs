const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const { startHarness, artifactDir } = require('./periodPickerHarness.cjs')
const texts = require('../../helpers/fieldHelp.json')
const { normalizeProposalBlocks } = require('../../helpers/proposalContent.js')

const mocks = {
  '@state/atoms': 'export {default as modalsFuncAtom} from "./state/atoms/modalsFuncAtom"',
  'next/navigation': 'export const useRouter=()=>({refresh(){}})',
  '@helpers/useSnackbar': 'const s={success(){},error(){},warning(){},info(){}}; export default ()=>s',
  '@helpers/cloudinary': 'export const sendImage=async()=>null; export const sendFile=async()=>null',
}

test('Подсказки в редакторах КП и шаблона учитывают статус публикации', { timeout: 180000 }, async () => {
  const harness = await startHarness("import './tests/components/proposalEditor.fixture.jsx'", mocks)
  try {
    for (const [width, dark, kind, status] of [
      [320, true, 'proposal', 'published'],
      [390, false, 'proposal', 'draft'],
      [1365, false, 'proposal', 'published'],
      [1365, true, 'template', 'active'],
    ]) {
      const page = await harness.browser.newPage({ viewport: { width, height: 900 } })
      const errors = []
      const writes = []
      page.setDefaultTimeout(12000)
      page.on('pageerror', error => errors.push(error.message))
      await page.addInitScript(({ blocks, status }) => {
        window.fixtureProposal = {
          _id: 'p', eventId: 'event', version: 1, title: 'Пробный пакет', status,
          validUntil: '2031-12-10', blocksSnapshot: blocks, packages: [], mediaSnapshot: [],
          clientSnapshot: { firstName: 'Анна' },
        }
        window.fixtureTemplate = { _id: 't', name: 'Шаблон', blocks, defaults: { packages: [] }, media: [] }
      }, { blocks: normalizeProposalBlocks(), status })
      await page.route('**/*', route => {
        const request = route.request()
        const url = new URL(request.url())
        if (url.origin !== harness.origin) return route.abort()
        if (!url.pathname.startsWith('/api/')) return route.continue()
        if (request.method() !== 'GET') writes.push(url.pathname)
        return route.fulfill({ json: { success: true, data: [] } })
      })
      try {
        await page.goto(harness.origin + '/?kind=' + kind)
        await page.evaluate(value => document.body.classList.toggle('theme-dark', value), dark)
        const trigger = label => page.getByRole('button', { name: 'Подсказка: ' + label, exact: true })
        const blocks = trigger('Разделы страницы')
        const editing = trigger('Редактирование опубликованного предложения')
        await blocks.waitFor()
        assert.equal(await editing.count(), status === 'published' ? 1 : 0)
        const verify = async (button, key) => {
          await button.scrollIntoViewIfNeeded()
          await button.press('Enter')
          const tip = page.getByRole('tooltip', { name: texts[key], exact: true })
          await tip.waitFor()
          await tip.evaluate(async node => {
            await Promise.all(node.getAnimations({ subtree: true }).map(animation => animation.finished))
          })
          await page.getByRole('tooltip', { name: 'Закрыть', exact: true }).waitFor({ state: 'hidden' })
          assert.equal(await tip.textContent(), texts[key])
          const box = await tip.boundingBox()
          assert.ok(box.x >= 0 && box.x + box.width <= width)
          if (process.env.QA_OUTPUT_DIR) {
            const name = [key, width, dark ? 'dark' : 'light'].join('-') + '.png'
            await page.screenshot({ path: path.join(artifactDir, name) })
          }
          await button.press('Escape')
          await tip.waitFor({ state: 'hidden' })
          assert.ok(await button.isVisible())
        }
        if (status === 'published') await verify(editing, 'proposal.newVersion')
        await verify(blocks, 'proposal.blocks')
        assert.deepEqual(writes, [])
        assert.deepEqual(errors, [])
      } finally {
        await page.close()
      }
    }
  } finally {
    await harness.close()
  }
})
