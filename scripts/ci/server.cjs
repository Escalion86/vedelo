'use strict'

// Запуск обязательных наборов: пропуски недопустимы, даже при нулевом коде node.
const { spawnSync } = require('node:child_process')
const { accessSync, constants, existsSync } = require('node:fs')
const path = require('node:path')

const passed = (output, status) => {
  const summary = output.match(/^# skipped (\d+)\s*$/m)
  const tests = output.match(/^# tests (\d+)\s*$/m)
  const todo = output.match(/^# todo (\d+)\s*$/m)
  return status === 0 && summary && Number(summary[1]) === 0 && tests && Number(tests[1]) > 0 && todo && Number(todo[1]) === 0 && !/^\s*ok\s+\d+.*#\s*(SKIP|TODO)\b/im.test(output)
}
module.exports = { passed }
if (require.main !== module) return

const binary = process.env.MONGOD_BINARY
if (!binary || !path.isAbsolute(binary)) throw Error('MONGOD_BINARY должен быть абсолютным путём к mongod')
accessSync(binary, constants.X_OK)
const version = spawnSync(binary, ['--version'], { stdio: 'ignore' })
if (version.status !== 0) throw Error('mongod не запускается')
const files = [
  'server/aiBilling.integration.test.mjs',
  'server/aiBilling.race.test.mjs',
  'server/aiBilling.recovery.test.mjs',
  'server/aiBilling.paidRecovery.test.mjs',
  'server/aiIncludedArbitration.test.mjs',
  'server/callTranscription.test.mjs',
  'tests/server/fetchPropsFlags.test.cjs',
  'tests/server/statisticsEquivalence.mongo.test.cjs',
  'tests/server/statisticsStatusFilter.mongo.test.cjs',
  'tests/components/cacheHydrationScope.test.cjs',
  'tests/components/queryCollectionBridge.test.cjs',
  'tests/components/servicesLocalOverlay.test.cjs',
  'tests/components/servicesLocalEditor.test.cjs',
  'tests/components/ledgerRouteRefresh.test.cjs',
  'helpers/cabinetStateHydration.test.mjs',
  'helpers/integrationCache.test.mjs',
  'helpers/eventQueryRollback.test.mjs',
  'helpers/exportSnapshot.test.mjs',
  'server/statisticsResponse.test.mjs',
  'tests/server/cabinetFlagsNormalization.test.cjs',
  'tests/server/templateList.mongo.test.cjs',
  'tests/server/templateListQuery.test.cjs',
  'server/mobile/syncMongo.integration.test.js',
  'tests/server/aiActions.test.cjs',
  'tests/server/aiEdit.test.cjs',
  'tests/server/aiDiagnostics.test.cjs',
  'tests/server/aiDiagnosticsConsent.test.cjs',
  'tests/server/aiDiagnosticsRaces.test.cjs',
  'tests/server/aiDiagnosticPlan.test.cjs',
  'tests/server/receiveDeposit.test.cjs',
  'tests/server/transactionAllocations.test.cjs',
]
for (const file of files) if (!existsSync(file)) throw Error(`Нет обязательного теста: ${file}`)
const env = { ...process.env, AI_EDIT_TEST_MONGOD: binary, DEPOSIT_TEST_MONGOD: binary, TRANSACTIONS_TEST_MONGOD: binary }
const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=tap', ...files], {
  env, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024,
})
if (result.stdout) process.stdout.write(result.stdout)
if (result.stderr) process.stderr.write(result.stderr)
if (result.error) throw result.error
if (!passed(result.stdout, result.status)) {
  console.error('Обязательные тесты не прошли полностью: ошибка, пропуск или отсутствует итог.')
  process.exit(1)
}
