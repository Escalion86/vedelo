import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import mongoose from 'mongoose'
import { renderCoachLine, writePrivateConfig } from './setup.mjs'
import { checkAsterisk } from './check.mjs'

// Local operator tool. No web request, SIP header or phone number can approve
// a binding. Only the exact version installed for a verified owner may go live.
class LineError extends Error {}

function ownerFilter(owner) {
  if (typeof owner !== 'string' || !/^[a-f\d]{24}$/i.test(owner))
    throw new LineError('Нужен ID владельца из 24 символов.')
  const tenantId = new mongoose.Types.ObjectId(owner)
  return { tenantId, userId: tenantId }
}

export async function provisionLine({
  collection,
  owner,
  action,
  dir,
  env = process.env,
  check = checkAsterisk,
}) {
  if (!['prepare', 'approve'].includes(action) || !dir)
    throw new LineError('Укажите действие и каталог конфигурации линии.')
  const filter = { ...ownerFilter(owner), enabled: true }
  const row = await collection.findOne(filter)
  if (
    !row ||
    !filter.tenantId.equals(row.tenantId) ||
    !filter.userId.equals(row.userId)
  )
    throw new LineError('У выбранного владельца нет включённой линии.')
  const files = await renderCoachLine(row)
  if (action === 'prepare') {
    await writePrivateConfig(dir, files)
    return 'Подготовлены два файла. Сверьте права на номера, установите маршрут и проверьте его в АТС.'
  }
  for (const [file, value] of Object.entries(files)) {
    if ((await readFile(join(dir, file), 'utf8')) !== value)
      throw new LineError(
        'Файлы отличаются от текущих настроек. Сформируйте маршрут заново.'
      )
  }
  // Confirm both the common ingress and this DID's dedicated egress endpoint.
  for (const settings of [
    env,
    {
      ...env,
      CALL_COACH_ARI_CHANNEL_PREFIX: 'PJSIP/novofon-out-' + row.did + '-',
    },
  ]) {
    const report = await check(settings)
    if (report.errors.length)
      throw new LineError(
        'АТС не подтвердила наличие необходимых узлов и модулей.'
      )
  }
  const { _id, did, mobile, callerId, displayMode, lineKey } = row
  const result = await collection.updateOne(
    { ...filter, _id, did, mobile, callerId, displayMode, lineKey },
    { $set: { approvedKey: lineKey }, $currentDate: { updatedAt: true } }
  )
  if (result.matchedCount !== 1)
    throw new LineError(
      'Линия изменилась во время проверки. Повторите подготовку.'
    )
  return 'Подключение помощника для выбранной линии подтверждено.'
}

async function main(args) {
  const usage =
    'npm run coach:line -- prepare|approve ID_владельца каталог_линии'
  if (args.length === 1 && args[0] === '--help') return console.log(usage)
  const [action, owner, dir] = args
  if (args.length !== 3 || !['prepare', 'approve'].includes(action) || !dir)
    throw new LineError(usage)
  ownerFilter(owner)
  if (!process.env.MONGODB_URI)
    throw new LineError('Передайте подключение к БД через серверное окружение.')
  const connection = mongoose.createConnection(process.env.MONGODB_URI, {
    dbName: process.env.MONGODB_DBNAME,
    serverSelectionTimeoutMS: 5000,
    autoIndex: false,
  })
  try {
    await connection.asPromise()
    console.log(
      await provisionLine({
        collection: connection.db.collection('callcoachlines'),
        owner,
        action,
        dir,
      })
    )
  } finally {
    await connection.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch((error) => {
    console.error(
      error instanceof LineError
        ? error.message
        : 'Не удалось обработать линию. Проверьте подключение к БД, путь и права на файлы.'
    )
    process.exitCode = 1
  })
