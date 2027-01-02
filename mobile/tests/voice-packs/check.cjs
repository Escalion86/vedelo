const assert = require('node:assert/strict')
const fs = require('node:fs')
const https = require('node:https')
const { Readable } = require('node:stream')
const exec = require('node:util').promisify(require('node:child_process').execFile)
const { createLoader } = require('../../../tests/server/loadWithAliases.cjs')
async function main() {
  const dir = process.argv[2]
  process.env.VEDELO_SILERO_DEV_OWNER = 'test-owner'
  const { load } = await createLoader({
    '@server/getRequestContext': async req => {
      const token = req.headers.get('authorization')
      if (!token) return {}
      const id = token === 'Bearer denied' ? 'other' : 'test-owner'
      return { user: { _id: id, role: token === 'Bearer member' ? 'user' : 'dev' }, tenantId: id,
        mobileSessionId: token === 'Bearer legacy' ? null : 'session', authType: 'mobile' }
    },
    '@models/Users': {}, '@models/SiteSettings': {},
  })
  const route = 'app/api/mobile/v1/voice-packs/route.js'
  assert.ok(fs.existsSync(route), 'Нет маршрута загрузки')
  const { GET } = load(route)
  for (const [token, name, status] of [['', 'config.json', 401], ['legacy','config.json',401],
    ['trial','../config.json',404], ['member','ru55.pt',403], ['denied','ru55.pt',403]]) {
    assert.equal((await GET(new Request('https://localhost/?file='+name, {
      headers: token ? { authorization:'Bearer '+token } : {},
    }))).status, status)
  }
  let requests = 0
  const server = https.createServer({key:fs.readFileSync(dir+'/key'),cert:fs.readFileSync(dir+'/cert')}, async (req,res) => {
    const response = await GET(new Request('https://localhost'+req.url, {headers:req.headers}))
    res.writeHead(response.status,Object.fromEntries(response.headers))
    if (response.ok) requests++
    if (response.body) Readable.fromWeb(response.body).pipe(res)
    else res.end()
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  try {
    const result = await exec('java',['-ea','-Djava.io.tmpdir='+dir,'-Djavax.net.ssl.trustStore='+dir+'/store',
      '-Djavax.net.ssl.trustStorePassword=changeit','-cp',dir,'ru.escalion.vedelo.device.PackTest',
      'https://127.0.0.1:'+server.address().port+'/api/mobile/v1/voice-packs'])
    assert.equal(requests,9)
    console.log(result.stdout,requests,'файлов')
  } finally {server.close()}
}
main().catch(e=>{ console.error(e);process.exitCode=1 })
