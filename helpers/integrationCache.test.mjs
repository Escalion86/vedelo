import {QueryClient, MutationObserver} from '@tanstack/react-query'
import {writeEventQueries, optimisticEventOptions} from './eventQueryCache.js'
import {writeTransactionQueries} from './transactionQueryCache.js'
import assert from 'node:assert/strict'
import test from 'node:test'
const entry={_id:'a',status:'draft',eventDate:'2099-01-01'}
const key=scope=>['events',{scope}]
test('После подтверждения заказ исключается из выборки заявок',()=>{
 const q=new QueryClient();q.setQueryData(key('drafts'),{data:[entry]});writeEventQueries(q,{...entry,status:'active'});const rows=q.getQueryData(key('drafts')).data; console.log('В выборке заявок',rows.map(r=>r.status));assert.equal(rows.length,0)
})
test('Новый платёж немедленно попадает в загруженный журнал задач',()=>{
 const q=new QueryClient(),list=['transactions',{scope:'list'}],agenda=['transactions',{scope:'agenda',tenant:'t1',owner:'u1'}];q.setQueryData(list,[]);q.setQueryData(agenda,[]);writeTransactionQueries(q,{_id:'payment',tenantId:'t1',eventId:'a',category:'deposit',amount:5000});console.log('Число платежей: общий журнал, задачи',q.getQueryData(list).length,q.getQueryData(agenda).length);assert.deepEqual(q.getQueryData(agenda),q.getQueryData(list))
})
test('Два отказа сохранения подряд откатывают обе правки',async()=>{
 const q=new QueryClient();const rows=[entry,{...entry,_id:'b'}];q.setQueryData(key('all'),{data:rows});const opts=optimisticEventOptions(q);const reject=Promise.withResolvers(),snapshotted=Promise.withResolvers();const a=new MutationObserver(q,{...opts,mutationFn:()=>reject.promise}),b=new MutationObserver(q,{...opts,onMutate:async v=>{const out=await opts.onMutate(v);snapshotted.resolve();return out},mutationFn:async()=>{throw new Error('Второй отказ')}});
 const save=(o,id)=>o.mutate({item:{_id:id,status:'active'}}).catch(e=>e.message);const first=save(a,'a');await new Promise(r=>setImmediate(r));const second=save(b,'b');await snapshotted.promise;console.log('До отказов',q.getQueryData(key('all')).data.map(r=>r.status));reject.reject(new Error('Первый отказ'));assert.deepEqual(await Promise.all([first,second]),['Первый отказ','Второй отказ']);const result=q.getQueryData(key('all')).data;console.log('После отказов',result.map(r=>[r._id,r.status]));assert.deepEqual(result,rows)
})
