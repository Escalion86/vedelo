const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createLoader } = require('./loadWithAliases.cjs')

// Синтетический запрос, полностью локальная подмена распознавания.
async function probe(t, payload, {busy=false, covered=true, status=200}={}) {
  const calls = []
  const reservation = { usageId:'test', coveredByTariff:covered }
  t.mock.method(globalThis,'fetch',async()=>{calls.push('fetch');return Response.json(payload,{status})})
  const logs=[]
  t.mock.method(console,'error',(...args)=>logs.push(args))
  const loader = await createLoader({
    '@server/dbConnect':async()=>{}, '@server/getRequestContext':async()=>({tenantId:'tenant',user:{_id:'user'}}),
    '@server/rateLimit': { checkRateLimit: async () => ({ ok: true }) },
    '@server/getUserTariffAccess':async()=>({allowAi:true}), '@server/aiSettings':{getTenantAiSettings:async()=>({aiTranscriptionProvider:'artistcrm',tenantId:'tenant',userId:'user'})},
    '@server/aiBilling':{
      isAiBalanceError:()=>false,
      reservePlatformAiUsage:async()=>{calls.push('reserve');if(busy)throw Object.assign(new Error('private data'),{code:'AI_INCLUDED_BUSY'});return reservation},
      markPlatformAiDispatched:async()=>calls.push('dispatch'),
      rejectPlatformVoiceUsage:async()=>false,
      failPlatformAiUsage:async(r,code)=>{assert.equal(r,reservation); calls.push(code)},
      settlePlatformAiUsage:async(r,u)=>{assert.equal(r,reservation); calls.push(['cost',u.cost_rub])},
    }
  })
  const before=process.env.AITUNNEL_KEY
  process.env.AITUNNEL_KEY='test-only'
  t.after(()=>{if(before===undefined)delete process.env.AITUNNEL_KEY;else process.env.AITUNNEL_KEY=before})
  const {POST}=loader.load('app/api/events/voice-transcript/route.js')
  const data = new FormData();data.set('audio',new File(['test audio'],'sample.webm',{type:'audio/webm'}))
  const res=await POST(new Request('http://127.0.0.1/api/events/voice-transcript',{method:'POST',body:data}))
  const body=await res.json()
  assert.doesNotMatch(JSON.stringify([body,logs]),/private data|test-only|test audio/)
  return {body,calls,status:res.status}
}

test('резерв занят: понятное сообщение, никаких новых платных запросов',async t=>{
  const r=await probe(t,{}, {busy:true});assert.deepEqual(r.calls,['reserve']);assert.equal(r.status,409);assert.equal(r.body.code,'AI_INCLUDED_BUSY');assert.match(r.body.error,/предыдущ|сверк/i)
})
for(const cost of [0,'0.02'])test(`пустая речь, подтверждённая стоимость тарифа ${cost}: учесть один раз, не создавать черновик`,async t=>{
  const r=await probe(t,{text:' ',usage:{cost_rub:cost}});assert.deepEqual(r.calls,['reserve','dispatch','fetch',['cost',cost]]);assert.equal(r.status,422);assert.match(r.body.error,/речь/i);assert.equal(r.body.success,false)
})
test('неизвестную стоимость не обнулять; без платного повтора',async t=>{
  const r=await probe(t,{text:''});assert.deepEqual(r.calls,['reserve','dispatch','fetch','TRANSCRIPTION_EMPTY']);assert.equal(r.status,409);assert.match(r.body.error,/сверк/)
})
test('не взимать новую плату с баланса за пустой ответ',async t=>{
  const r=await probe(t,{text:'',usage:{cost_rub:0.02}}, {covered:false});assert.deepEqual(r.calls,['reserve','dispatch','fetch','TRANSCRIPTION_EMPTY']);assert.equal(r.status,409)
})
test('временный отказ после отправки не маскируется как сбой микрофона',async t=>{
  const r=await probe(t,{error:'private data'}, {status:503});assert.equal(r.status,409);assert.equal(r.body.code,'VOICE_PROVIDER_UNCONFIRMED');assert.deepEqual(r.calls,['reserve','dispatch','fetch','AI_PROVIDER_HTTP_503']);assert.match(r.body.error,/распознаван/i);assert.match(r.body.error,/Не отправляйте запись повторно/)
})
test('обычный ответ: одна отправка и прежний расчёт',async t=>{
  const r=await probe(t,{text:'Готово',usage:{cost_rub:0.05}});assert.equal(r.status,200);assert.equal(r.body.transcript,'Готово');assert.deepEqual(r.calls,['reserve','dispatch','fetch',['cost',0.05]])
})
