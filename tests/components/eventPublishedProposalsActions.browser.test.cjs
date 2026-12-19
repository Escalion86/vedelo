const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const http = require('node:http')

test('event view proposal actions change expiry and revoke the link', { timeout: 120000 }, async () => {
  process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
  const artifacts = process.env.QA_SCREENSHOT_DIR || await fs.mkdtemp(path.join(os.tmpdir(), 'vedelo-event-proposals-'))
  await fs.mkdir(artifacts, { recursive: true })
  const { js, css } = await require('./proposalEditorHarness.cjs').buildFixture(artifacts)
  const initial = {
    _id: 'published', eventId: 'event', title: 'КП для просмотра', version: 1,
    status: 'published', validUntil: '2030-01-05T12:00:00.000Z', contentRevision: 3,
    publicUrl: 'https://example.test/proposal/view',
    packages: [{ id: 'main', title: 'Основная программа', total: 50000, lines: [], manualTotal: true }],
    blocksSnapshot: [{ id: 'header', type: 'header', contentHtml: '<p>Предложение</p>', enabled: true }],
    mediaSnapshot: [], clientSnapshot: {}, artistSnapshot: {}, eventSnapshot: {},
    messageText: '',
  }
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"></head><body><div id="root"></div><script>window.fixtureProposal=${JSON.stringify(initial)}</script><script src="/bundle.js"></script></body></html>`
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', req.url === '/bundle.js' ? 'text/javascript; charset=utf-8' : req.url === '/styles.css' ? 'text/css; charset=utf-8' : 'text/html; charset=utf-8')
    res.end(req.url === '/bundle.js' ? js : req.url === '/styles.css' ? css : html)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const browser = await require('playwright').chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 850 } })
    await page.clock.setFixedTime(new Date('2026-11-05T09:00:00.000Z'))
    const errors = []
    const writes = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
    let proposal = structuredClone(initial)
    await page.route('**/api/**', async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      let data = []
      if (url.pathname === '/api/events/event/proposals') data = [proposal]
      else if (url.pathname === '/api/proposals/published') {
        if (req.method() === 'PATCH') {
          const patch = req.postDataJSON()
          writes.push(patch)
          proposal = patch.action === 'revoke'
            ? { ...proposal, status: 'revoked', publicUrl: null }
            : { ...proposal, ...patch, contentRevision: proposal.contentRevision + 1, status: 'published' }
        }
        data = proposal
      }
      await route.fulfill({ json: { success: true, data } })
    })
    await page.goto(`http://127.0.0.1:${server.address().port}/?kind=view`)
    const card = page.locator('.published-proposal-card')
    await card.waitFor()
    assert.equal(await page.locator('html').evaluate((node) => node.scrollWidth > innerWidth), false)
    const term = card.getByRole('button', { name: 'Изменить срок', exact: true })
    await term.click()
    const calendar = page.getByRole('group', { name: 'Новый срок действия КП', exact: true })
    await calendar.waitFor()
    assert.equal(await calendar.locator('button[aria-pressed="true"]').getAttribute('data-date'), '2030-01-05')
    await page.getByRole('button', { name: 'Следующий месяц' }).click()
    await calendar.locator('button[data-date="2030-02-10"]').click()
    await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
    await calendar.waitFor({ state: 'detached' })
    assert.deepEqual(writes, [{ contentRevision: 3, validUntil: '2030-02-10' }])
    assert.equal(proposal.validUntil, '2030-02-10')
    await card.getByText(/10\.02\.2030/).waitFor()
    const revoke = card.getByRole('button', { name: 'Отозвать', exact: true })
    await revoke.click()
    await page.locator('.published-proposal-card').waitFor({ state: 'detached' })
    assert.deepEqual(writes.at(-1), { action: 'revoke' })
    assert.equal(proposal.status, 'revoked')
    assert.deepEqual(errors, [])
    await page.close()
  } finally {
    await browser.close()
    await new Promise((resolve) => server.close(resolve))
  }
})
