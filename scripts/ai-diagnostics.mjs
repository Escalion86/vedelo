#!/usr/bin/env node
import mongoose from 'mongoose'
import { open, unlink } from 'node:fs/promises'
import { resolve, isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  diagnosticPair, readDiagnosticAudio, readLatestDiagnostics, revokeDiagnostics,
} from '../server/aiDiagnostics.mjs'

const COMMANDS = {
  latest: ['tenant', 'user', 'back'],
  revoke: ['tenant', 'user', 'confirm'],
  'export-audio': ['tenant', 'user', 'entry', 'out', 'confirm'],
}
const REQUIRED = {
  latest: ['tenant', 'user'], revoke: ['tenant', 'user', 'confirm'],
  'export-audio': ['tenant', 'user', 'entry', 'out', 'confirm'],
}
export function parseDiagnosticArguments(argv) {
  const [command, ...args] = argv
  if (!Object.hasOwn(COMMANDS, command) || args.length % 2) throw new Error('Некорректная команда')
  const flags = {}
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index].slice(2), value = args[index + 1]
    if (!args[index].startsWith('--') || !COMMANDS[command].includes(name) || Object.hasOwn(flags, name) || !value || value.startsWith('--')) throw new Error('Некорректные аргументы')
    flags[name] = value
  }
  if (REQUIRED[command].some(name => !flags[name])) throw new Error('Недостаточно аргументов')
  diagnosticPair(flags.tenant, flags.user)
  if (Object.hasOwn(flags, 'back') && !/^(?:[0-9]|[1-5][0-9]|6[0-3])$/.test(flags.back)) throw new Error('Некорректный номер диалога')
  if (command === 'revoke' && flags.confirm !== 'УДАЛИТЬ_ДИАГНОСТИКУ') throw new Error('Нужно подтверждение удаления')
  if (command === 'export-audio' && (flags.confirm !== 'ЭКСПОРТИРОВАТЬ_АУДИО' || !isAbsolute(flags.out) || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(flags.entry))) throw new Error('Некорректный экспорт')
  return { command, flags }
}
export async function exportDiagnosticAudio(db, pair, entryId, filename) {
  const bytes = await readDiagnosticAudio(db, { ...pair, entryId })
  if (!bytes) throw new Error('Нет доступной записи')
  // wx: не перезаписывать файл, не следовать существующей символьной ссылке.
  const file = await open(filename, 'wx', 0o600)
  try {
    await file.chmod(0o600)
    await file.writeFile(bytes)
    await file.sync()
  } catch (error) {
    await file.close()
    await unlink(filename)
    throw error
  }
  await file.close()
}
export async function runDiagnosticCommand(argv, { db, output = process.stdout } = {}) {
  const { command, flags } = parseDiagnosticArguments(argv)
  // Текст разговора — только в интерактивный терминал оператора, не в перенаправленный журнал.
  if (command === 'latest' && !output.isTTY) throw new Error('Просмотр разрешён только в терминале')
  let connection
  try {
    if (!db) {
      if (!process.env.MONGODB_URI || !process.env.MONGODB_DBNAME) throw new Error('Нет явных настроек подключения')
      connection = await mongoose.createConnection(process.env.MONGODB_URI, {
        dbName: process.env.MONGODB_DBNAME, serverSelectionTimeoutMS: 1500, connectTimeoutMS: 1500,
        retryWrites: false, monitorCommands: false,
      }).asPromise()
      db = connection.db
    }
    const pair = { tenantId: flags.tenant, userId: flags.user }
    if (command === 'revoke') {
      await revokeDiagnostics(db, pair)
      output.write('Согласие отозвано, диагностические данные удалены.\n')
    } else if (command === 'latest') {
      output.write(JSON.stringify(await readLatestDiagnostics(db, { ...pair, back: Number(flags.back ?? 0) }), null, 2) + '\n')
    } else {
      await exportDiagnosticAudio(db, pair, flags.entry, flags.out)
      output.write('Аудио экспортировано в новый приватный файл.\n')
    }
  } finally { if (connection) await connection.close() }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runDiagnosticCommand(process.argv.slice(2)).catch(() => {
    // Не печатать исходное исключение: оно может содержать URI, путь или текст документа.
    process.stderr.write('Команда не выполнена. Проверьте аргументы, личное согласие, доступ и настройки по docs/AI_DIAGNOSTICS.md.\n')
    process.exitCode = 1
  })
}
