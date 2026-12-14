const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const mongoose = require('mongoose')

// Each test process gets its own database. Never read or reuse the app's URI.
exports.startTestMongo = async (t, executable) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vedelo-test-mongo-'))
  const probe = net.createServer()
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve))
  const port = probe.address().port
  await new Promise(resolve => probe.close(resolve))
  const child = spawn(executable, [
    '--dbpath', dir, '--bind_ip', '127.0.0.1', '--port', String(port), '--quiet',
  ], { stdio: 'ignore', windowsHide: true })
  const exited = once(child, 'exit')
  t.after(async () => {
    await mongoose.disconnect()
    child.kill()
    await exited
    assert.equal(path.dirname(path.resolve(dir)), path.resolve(os.tmpdir()))
    assert.ok(path.basename(dir).startsWith('vedelo-test-mongo-'))
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  })
  await mongoose.connect('mongodb://127.0.0.1:' + port + '/vedelo_test')
}
