#!/usr/bin/env bash
# Однократная проекция в чистую тестовую БД. Секреты остаются на VPS.
set -euo pipefail
umask 077
cd /srv/vedelo-dev
test "$(id -u)" = 0
test -e private/imported
test ! -e private/restored
test ! -e /etc/systemd/system/vedelo-dev.service
pid="$(systemctl show -p MainPID --value vedelo-dev-mongo)"
test "$pid" -gt 1
test "$(readlink /proc/1/ns/net)" != "$(readlink "/proc/$pid/ns/net")"
test "$(nsenter -t "$pid" -n ip -o link | wc -l)" = 1
nsenter -t "$pid" -n runuser -u vedelo-dev -- /usr/bin/node -e '
  const input=require("fs").readFileSync(0,"utf8").trim()
  if(input.length !== 40) process.exit(1)
  process.stdout.write(require("bcryptjs").hashSync(input,12))
' < private/crm > private/login.hash
cat > private/prepare.js <<'MONGO'
const secret = name => require("node:fs").readFileSync("private/"+name,"utf8").trim()
db.auth("stage_admin",secret("db-admin"))
const src = db.getSiblingDB("vedelo_import")
const dst = db.getSiblingDB("vedelo_dev")
if(dst.getCollectionNames().length) throw Error("non-empty target")
const largest = src.events.aggregate([{$match:{tenantId:{$type:"objectId"}}},{$group:{_id:"$tenantId",n:{$sum:1}}},{$sort:{n:-1,_id:1}},{$limit:1}]).toArray()[0]
if(!largest?._id) throw Error("missing workspace")
const ids=new Map()
function newid(key) {
  if(!key)return null
  const hash=String(key)
  if(!ids.has(hash)) ids.set(hash,new ObjectId())
  return ids.get(hash)
}
const owner = newid(largest._id)
const copy = (obj,fields) => Object.fromEntries(fields.filter(k => obj[k] instanceof Date || typeof obj[k] === "number" || typeof obj[k] === "boolean").map(k => [k,obj[k]]))
const allowed = (v,choices,def) => choices.includes(v)?v:def
const times = ["createdAt","updatedAt","syncVersion"]
const base = x => ({_id:newid(x._id),tenantId:newid(x.tenantId),...copy(x,times)})
const names=["Анна","Михаил","Вера","Максим","Мария","Николай","Елена","Леонид","Ольга","Евгений"]
const types=["День рождения","Выпускной","Семейная съёмка","Юбилей","Презентация","Свадьба","Деловой портрет","Корпоратив"]
const services=["Съёмка","Обработка","Консультация","Оформление","Видеозапись","Печать","Ретушь"]
const category=x=>allowed(x,["deposit","final_payment","tips","referral_in","referral_out","transport","materials","tax","commission","refund","other"],"other")
const safe = {
  clients: (x,i)=>({...base(x),firstName:names[i%names.length],secondName:"Тест "+(i+1),phone:70001000000+i,preferredContactChannel:"phone",...copy(x,["archive","lastActivityAt","prevActivityAt"])}),
  servicegroups: (x,i)=>({...base(x),title:"Группа "+(i+1)}),
  services: (x,i)=>({...base(x),title:services[i%services.length]+" "+(i+1),groupId:newid(x.groupId),...copy(x,["price","duration"])}),
  personalitems: (x,i)=>({...base(x),ownerUserId:newid(x.ownerUserId),title:"Задача "+(i+1),kind:allowed(x.kind,["event","task"],"task"),clientId:newid(x.clientId),status:allowed(x.status,["open","done","completed"],"open"),...copy(x,["startAt","endAt","completedAt","deletedAt"])}),
  events: (x,i)=>({
    ...base(x),clientId:newid(x.clientId),eventType:types[i%types.length],
    ...copy(x,["eventDate","dateEnd","requestCreatedAt","contractSum","waitDeposit","depositDueAt","depositExpectedAmount","isByContract","isTransferred"]),
    status:allowed(x.status,["draft","active","closed","canceled"],"draft"),
    servicesIds:(x.servicesIds||[]).map(newid),
    otherContacts:(x.otherContacts||[]).filter(c=>c?.clientId).map(c=>({clientId:newid(c.clientId),comment:"Организатор"})),
    additionalEvents:(x.additionalEvents||[]).filter(Boolean).map((t,j)=>({_id:newid(t._id)||new ObjectId(),title:j?"Уточнить детали":"Связаться с клиентом",googleSyncMode:"none",...copy(t,["date","done","doneAt"])}))
  }),
  transactions:x=>({
    ...base(x),eventId:newid(x.eventId),clientId:newid(x.clientId),...copy(x,["amount","date","creationDeletedAt"]),
    type:allowed(x.type,["income","expense"],"expense"),category:category(x.category),
    paymentMethod:allowed(x.paymentMethod,["transfer","cash","barter","account","obligation"],"transfer"),
    allocations:(x.allocations||[]).filter(a=>a?.eventId).map(a=>({eventId:newid(a.eventId),...copy(a,["amount"]),category:category(a.category)}))
  })
}
for (const [name,project] of Object.entries(safe)) {
  const filter={tenantId:largest._id}
  const count=src[name].countDocuments(filter)
  const cursor=src[name].find(filter).sort({_id:1})
  let batch=[],i=0
  while(cursor.hasNext()){
    batch.push(project(cursor.next(),i++))
    if(batch.length===200){dst[name].insertMany(batch);batch=[]}
  }
  if(batch.length)dst[name].insertMany(batch)
  if(count!==dst[name].countDocuments({}))throw Error("row count mismatch "+name)
  print(name+" "+count)
}
const now=new Date(),hash=secret("login.hash")
if(!hash.startsWith("$2")||hash.length!==60)throw Error("invalid login setup")
dst.users.insertOne({_id:owner,tenantId:owner,role:"user",firstName:"Тестовый",secondName:"Кабинет",phone:"70000000001",password:hash,createdAt:now,updatedAt:now,trialActivatedAt:now,trialEndsAt:new Date(now.valueOf()+90*86400000),trialUsed:true})
dst.sitesettings.insertOne({tenantId:owner,timeZone:"Asia/Krasnoyarsk",custom:{primaryEntityTerminology:"orders",onboardingActivityPreset:"events",firstRunWizardCompleted:true}})
if(dst.events.countDocuments({tenantId:owner})!==largest.n)throw Error("invalid tenant mapping")
if(src.getName()!=="vedelo_import"||db.adminCommand({getCmdLineOpts:1}).parsed.net.port!==27119)throw Error("wrong import database")
if(!src.dropDatabase().ok || db.adminCommand({listDatabases:1,nameOnly:true}).databases.some(d=>d.name===src.getName()))throw Error("import removal failed")
print("projection complete")
MONGO
nsenter -t "$pid" -n mongosh --quiet --norc 'mongodb://127.0.0.1:27119/admin?directConnection=true' --file private/prepare.js > private/projection.log 2>&1 || { echo 'check private/projection.log'; exit 1; }
grep -E '^[a-z]+ [0-9]+$|^projection complete$' private/projection.log
touch private/restored
