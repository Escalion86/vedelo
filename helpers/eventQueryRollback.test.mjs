// Настоящие MutationObserver: принадлежность спискам, позиция и конкурентный откат.
import {QueryClient, MutationObserver} from '@tanstack/react-query'
import {optimisticEventOptions, writeEventQueries} from './eventQueryCache.js'
import assert from 'node:assert/strict'
import test from 'node:test'
const entry={_id:'A',tenantId:'tenant',status:'draft',eventDate:'2099-01-01',comment:'База'}
const sibling={...entry,_id:'B'}
const key=scope=>['events',{scope}]
const detail=['event',entry._id]
const error=new Error('Управляемый отказ')
const cache=()=>{ const q=new QueryClient(); q.setQueryData(key('all'),{data:[entry,sibling]}); return q }
const options=q=>({...optimisticEventOptions(q),onSuccess:row=>writeEventQueries(q,row)})
test('Отказ не создаёт ранее не загруженную карточку из краткой строки списка',async()=>{
 const q=cache()
 try {
  const m=new MutationObserver(q,{...options(q),mutationFn:async()=>{throw error}})
  assert.equal(q.getQueryData(detail),undefined)
  await assert.rejects(m.mutate({item:{_id:'A',status:'active'}}),e=>e===error)
  assert.deepEqual(q.getQueryData(key('all')).data,[entry,sibling])
  assert.equal(q.getQueryData(detail),undefined)
 } finally { q.clear() }
})
test('Отказ не меняет порядок заявок и не добавляет строку в усечённый список',async()=>{
 const q=cache()
 try {
  q.setQueryData(detail, entry)
  q.setQueryData(key('drafts'),{data:[sibling,entry]})
  q.setQueryData(key('upcoming'),{data:[sibling],meta:{hasMore:true}})
  const m=new MutationObserver(q,{...options(q),mutationFn:async()=>{throw error}})
  await assert.rejects(m.mutate({item:{_id:'A',status:'active'}}),e=>e===error)
  assert.deepEqual({drafts:q.getQueryData(key('drafts')).data.map(x=>x._id),upcoming:q.getQueryData(key('upcoming')).data.map(x=>x._id)},{drafts:['B','A'],upcoming:['B']})
 } finally { q.clear() }
})
for(const target of ['A','B'])for(const success of ['none','first','second'])test(`Два сохранения: вторая запись ${target}, успех ${success}`,async()=>{
 const q=cache()
 try {
  q.setQueryData(detail,entry);q.setQueryData(['event','B'],sibling)
  const opts=options(q),started=Promise.withResolvers(),pending=Promise.withResolvers(),ready=Promise.withResolvers()
  const first={...entry,status:'active'},second={...(target==='A'?entry:sibling),comment:'Подтверждена'}
  const a=new MutationObserver(q,{...opts,mutationFn:()=>{started.resolve();return pending.promise}})
  const b=new MutationObserver(q,{...opts,onMutate:async v=>{const state=await opts.onMutate(v);ready.resolve();return state},mutationFn:async()=>{if(success!=='second')throw error;return second}})
  const save=(o,item)=>o.mutate({item}).catch(e=>{assert.equal(e,error);return null})
  const one=save(a,{_id:'A',status:'active'});await started.promise
  const two=save(b,{_id:target,comment:'Подтверждена'});await ready.promise
  if(success==='first')pending.resolve(first);else pending.reject(error)
  const responses=await Promise.all([one,two])
  const rows=[entry,sibling].map(row=>responses.find(x=>x?._id===row._id)||row)
  assert.deepEqual(q.getQueryData(key('all')).data,rows)
  for(const row of rows)assert.deepEqual(q.getQueryData(['event',row._id]),row)
 } finally { q.clear() }
})
