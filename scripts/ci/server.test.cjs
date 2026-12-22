'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { passed } = require('./server.cjs')

test('пропущенный обязательный тест не считается успехом', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vedelo-ci-check-'))
  try {
    const file = path.join(dir, 'skip.test.cjs')
    writeFileSync(file, "require('node:test')('обязательная проверка', { skip: true }, () => {})\n")
    const env = { ...process.env }
    delete env.NODE_TEST_CONTEXT
    const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', file], { encoding: 'utf8', env })
    assert.equal(run.status, 0)
    assert.match(run.stdout, /# skipped 1/)
    assert.ok(!passed(run.stdout, run.status))
    assert.ok(!passed('', 0))
    assert.ok(!passed(run.stdout, 1))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
