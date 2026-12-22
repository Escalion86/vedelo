// Проверка состояния в памяти. Запуск из корня снимка с помощью node --test.
const {test,before}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {createStore}=require('jotai')
const {QueryClient}=require('@tanstack/react-query')
const {loadBindings,transformSync}=require('next/dist/build/swc')
const cache=new Map()
function load(path) {
  if(cache.has(path))return cache.get(path)
  const {code}=transformSync(fs.readFileSync(path,'utf8'),{filename:path,jsc:{parser:{syntax:'ecmascript'}},module:{type:'commonjs'}})
  const mod={exports:{}}
  new Function('require','module','exports',code)(id=>id==='../queryCollectionBridge'?load('state/queryCollectionBridge.js'):require(id),mod,mod.exports)
  cache.set(path,mod.exports)
  return mod.exports
}
before(async()=>{await loadBindings()})
test('Удаление, подтверждение и очистка не создают полного каталога', () => {
 const store=createStore(), q=new QueryClient({defaultOptions:{queries:{gcTime:Infinity}}})
 const disconnect=load('state/queryCollectionBridge.js').bindQueryStore(store,q)
 const services=load('state/atoms/servicesAtom.js').default
 const key=load('helpers/queryKeys.js').queryKeys.services()
 try {
  const a={_id:'a',title:'Сервер'}, b={_id:'b',title:'Сосед'}
  store.set(services,[{...a,title:'Локально',_localOnly:true}])
  assert.equal(q.getQueryData(key),undefined,'Краткая локальная запись не полный ответ')
  q.setQueryData(key,[a,b]); assert.deepEqual(store.get(services).map(x=>x.title),['Локально','Сосед'])
  store.set(services,rows=>rows.filter(x=>x._id!=='a'))
  q.setQueryData(key,[a,{...b,title:'Свежий сосед'}])
  assert.deepEqual(store.get(services).map(x=>x.title),['Свежий сосед'])
  assert.equal(q.getQueryData(['localChanges','services']).find(x=>x.id==='a').row,null)
  // Явное подтверждение/восстановление записи очищает только её правку.
  const confirmed={...a,title:'Подтверждено'}
  store.set(services,rows=>[...rows,confirmed])
  assert.equal(q.getQueryData(['localChanges','services']),undefined)
  assert.deepEqual(store.get(services).map(x=>x.title),['Подтверждено','Свежий сосед'])
  q.clear();assert.deepEqual(store.get(services),[])
 } finally {disconnect();q.clear()}
})
for(const exists of [false,true]) test(`Локальная правка услуги при запоздалом чтении: ранее полный каталог ${exists}`,async()=>{
 const store=createStore(), q=new QueryClient({defaultOptions:{queries:{retry:false}}})
 const disconnect=fs.existsSync('state/queryCollectionBridge.js')?load('state/queryCollectionBridge.js').bindQueryStore(store,q):null
 const services=load('state/atoms/servicesAtom.js').default
 const key=load('helpers/queryKeys.js').queryKeys.services()
 const settings={custom:{disableServerSync:true}}
 const local={_id:'s1',title:'Локальная правка',_localOnly:true,_localUpdatedAt:'2026-12-22T03:00:00Z'}
 const initial={_id:'s1',title:'Исходная услуга'}
 const offline=load('helpers/serverSyncMode.js').resolveServerSyncDisabled(settings)
 assert.ok(offline)
 const unsubscribe=store.sub(services,()=>{})
 try {
  if(exists) q.setQueryData(key,[initial])
  const arrived=Promise.withResolvers(),started=Promise.withResolvers()
  const pending=q.fetchQuery({queryKey:key,staleTime:0,queryFn:()=>{started.resolve();return arrived.promise}})
  await started.promise
  store.set(services,[local]);assert.deepEqual(store.get(services),[local])
  arrived.resolve([initial]); await pending.catch(e=>{if(e.name!=='CancelledError')throw e})
  const rows=store.get(services)
  assert.deepEqual(rows,[local], 'Запоздалая выдача не вправе отменить локальную правку')
 } finally { unsubscribe();disconnect?.();q.clear() }
})
