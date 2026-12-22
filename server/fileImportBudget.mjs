import { FileImportError, getFileImportCharge } from '../helpers/fileImport.mjs'
import {
  debitWallet,
  releaseWalletHold,
  walletFields,
  walletFunding,
  walletSnapshot,
} from './billingWallet.mjs'

// All money movements and response checkpoints share one atomic Mongo document.
// This works on standalone MongoDB without multi-document transactions.
export const createFileImportBudgetStore = ({ users, ownerId }) => {
  const scope = { _id: ownerId, $or: [{ tenantId: ownerId }, { tenantId: null }] }
  const readWallet = () => users.findOne(scope, {
    projection: { balance: 1, bonusBalance: 1, walletSources: 1, billingRevision: 1 },
  })
  const pathFor = (id) => {
    if (!/^[a-f0-9]{24}_[ai]\d+$/.test(id))
      throw new Error('Invalid import budget id')
    return `aiFileImportBudgets.${id}`
  }
  const read = async (id) => {
    const path = pathFor(id)
    const user = await users.findOne(
      scope,
      { projection: { [path]: 1 } }
    )
    return user?.aiFileImportBudgets?.[id] || null
  }
  const reserve = async (
    id,
    {
      amountKopecks,
      markup,
      platform,
      feature,
      model,
      coveredProviderKopecks = 0,
      includedLock = null,
      includedMonth = null,
    }
  ) => {
    const path = pathFor(id)
    const existing = await read(id)
    if (existing) return existing
    if (!Number.isSafeInteger(amountKopecks) || amountKopecks < 0)
      throw new Error('Invalid import budget')
    const markupValue =
      Number.isFinite(Number(markup)) && Number(markup) > 0 ? Number(markup) : 1
    // Часть себестоимости может быть включена в тариф: её платит платформа,
    // поэтому баланс резервируется только на оставшуюся сумму.
    const coveredProvider =
      Number.isSafeInteger(coveredProviderKopecks) && coveredProviderKopecks > 0
        ? Math.min(amountKopecks, coveredProviderKopecks)
        : 0
    const coveredApplied = coveredProvider
      ? Math.min(amountKopecks, Math.ceil(coveredProvider * markupValue))
      : 0
    const holdKopecks = platform ? Math.max(0, amountKopecks - coveredApplied) : 0
    const budget = {
      amountKopecks,
      holdKopecks,
      includedLock,
      includedMonth,
      coveredProviderKopecks: coveredProvider,
      spentKopecks: 0,
      spentCoveredProviderKopecks: 0,
      markup,
      platform,
      feature,
      model,
      closed: false,
      operations: {},
      version: 0,
      createdAt: new Date(),
    }
    for (let attempt = 0; attempt < 8; attempt++) {
      const owner = await readWallet()
      const debit = owner && debitWallet(owner, holdKopecks)
      if (!debit) {
        const raced = await read(id)
        if (raced) return raced
        throw new FileImportError(
          'Недостаточно средств. Пополните баланс и продолжите импорт.',
          'AI_BALANCE_INSUFFICIENT',
          402
        )
      }
      const result = await users.updateOne(
        {
          ...scope,
          ...(holdKopecks ? walletSnapshot(owner) : {}),
          [path]: { $exists: false },
        },
        {
          ...(holdKopecks ? { $inc: { billingRevision: 1 } } : {}),
          $set: {
            ...(holdKopecks ? walletFields(debit) : {}),
            [path]: { ...budget, walletFunding: walletFunding(debit) },
          },
        }
      )
      if (result.matchedCount) return read(id)
      const raced = await read(id)
      if (raced) return raced
    }
    throw new FileImportError('Баланс изменился. Повторите запрос.', 'AI_BUDGET_BUSY', 409)
  }
  const execute = async (id, operationId, request) => {
    if (!/^[a-z0-9_]+$/.test(operationId))
      throw new Error('Invalid operation id')
    const path = pathFor(id)
    const budget = await read(id)
    const operationPath = `${path}.operations.${operationId}`
    const previous = budget?.operations?.[operationId]
    if (previous?.status === 'succeeded') return previous.result
    if (previous)
      throw new FileImportError(
        'Этот запрос уже выполнялся. Повтор доступен отдельным запуском с новой сметой.',
        'AI_OPERATION_INTERRUPTED'
      )
    if (!budget || budget.closed)
      throw new FileImportError(
        'Резерв закрыт. Рассчитайте стоимость повторно.',
        'AI_BUDGET_CLOSED'
      )
    if (Object.values(budget.operations || {}).some((operation) => !['succeeded', 'failed'].includes(operation.status)))
      throw new FileImportError('Требуется завершение или сверка предыдущей операции.', 'AI_RECONCILIATION_REQUIRED', 409)
    if (
      budget.platform &&
      budget.spentKopecks >= Number(budget.holdKopecks ?? budget.amountKopecks) &&
      (budget.spentCoveredProviderKopecks || 0) >=
        (budget.coveredProviderKopecks || 0)
    )
      throw new FileImportError(
        'Достигнут согласованный предел расходов. Рассчитайте стоимость оставшихся записей.',
        'AI_BUDGET_EXHAUSTED'
      )
    const claimed = await users.updateOne(
      {
        ...scope,
        [`${path}.version`]: budget.version,
        [`${path}.closed`]: false,
        [operationPath]: { $exists: false },
      },
      {
        $set: { [operationPath]: { status: 'prepared', startedAt: new Date() } },
        $inc: { [`${path}.version`]: 1 },
      }
    )
    if (!claimed.matchedCount)
      throw new FileImportError(
        'Запрос уже выполняется.',
        'AI_OPERATION_BUSY',
        409
      )
    let result
    try {
      // Транспорт обязан вызвать этот барьер непосредственно перед fetch.
      // Неудача до барьера доказанно не отправлена, после — требует сверки.
      result = await request(async () => {
        const marked = await users.updateOne(
          { ...scope, [`${path}.closed`]: false, [`${operationPath}.status`]: 'prepared' },
          { $set: { [`${operationPath}.status`]: 'running' }, $inc: { [`${path}.version`]: 1 } }
        )
        if (!marked.matchedCount) throw new FileImportError('Операция уже отправлена или закрыта.', 'AI_OPERATION_INTERRUPTED')
      })
      if (!result)
        throw new FileImportError('ИИ-провайдер недоступен.', 'AI_UNAVAILABLE')
      const saved = await reconcile(id, operationId, { result, evidence: 'provider-response' })
      if (saved.status !== 'succeeded')
        throw new FileImportError('Операция закрыта сверкой.', 'AI_OPERATION_INTERRUPTED')
      return saved.result
    } catch (error) {
      await users.updateOne(
        { ...scope, [`${operationPath}.status`]: 'prepared' },
        { $set: { [operationPath]: { status: 'failed', errorCode: error.code || 'AI_BEFORE_DISPATCH_FAILED', finishedAt: new Date() } },
          $inc: { [`${path}.version`]: 1 } }
      )
      await users.updateOne(
        { ...scope, [`${operationPath}.status`]: 'running' },
        {
          $set: {
            [operationPath]: {
              status: 'reconciliation',
              errorCode: error.code || 'AI_PROVIDER_FAILED',
              finishedAt: new Date(),
            },
          },
          $inc: { [`${path}.version`]: 1 },
        }
      )
      throw error
    }
  }
  const close = async (id) => {
    const path = pathFor(id)
    for (let attempt = 0; attempt < 5; attempt++) {
      const budget = await read(id)
      if (!budget || budget.closed) return budget
      if (Object.values(budget.operations || {}).some((operation) => !['succeeded', 'failed'].includes(operation.status)))
        throw new FileImportError('Требуется сверка незавершённой операции. Резерв сохранён.', 'AI_RECONCILIATION_REQUIRED', 409)
      // Only the job lease owner closes a budget, after its requests have stopped.
      const holdKopecks = Number(budget.holdKopecks ?? budget.amountKopecks ?? 0)
      const refund = holdKopecks > budget.spentKopecks
      const owner = refund ? await readWallet() : null
      if (refund && !owner) return null
      const restored = refund
        ? releaseWalletHold(owner, budget.walletFunding, holdKopecks, budget.spentKopecks)
        : {}
      const result = await users.updateOne(
        {
          ...scope,
          ...(refund ? walletSnapshot(owner) : {}),
          [`${path}.version`]: budget.version,
          [`${path}.closed`]: false,
        },
        {
          $inc: { ...(refund ? { billingRevision: 1 } : {}), [`${path}.version`]: 1 },
          $set: { ...restored, [`${path}.closed`]: true, [`${path}.closedAt`]: new Date() },
          $unset: { [`${path}.walletFunding`]: 1 },
        }
      )
      if (result.matchedCount) return read(id)
    }
    throw new FileImportError(
      'Не удалось освободить резерв. Повторите запрос.',
      'AI_REFUND_PENDING'
    )
  }
  // Внутреннее восстановление по точному бюджету и операции. Без сетевого
  // вызова и без смены идентичности/владельца. CAS защищает поздний ответ.
  const reconcile = async (id, operationId, { result, confirmedNoCharge = false, evidence } = {}) => {
    if (!/^[a-z0-9_]+$/.test(operationId) || !String(evidence || '').trim())
      throw new Error('Требуется точная операция и основание сверки')
    const path = pathFor(id)
    const operationPath = `${path}.operations.${operationId}`
    for (let attempt = 0; attempt < 8; attempt++) {
      const budget = await read(id)
      const operation = budget?.operations?.[operationId]
      if (!operation) throw new Error('Операция не найдена')
      if (['succeeded', 'failed'].includes(operation.status)) return operation
      if (budget.closed) throw new Error('Резерв закрыт')
      const charge = confirmedNoCharge || !budget.platform
        ? { charged: 0, uncovered: 0, coveredProviderKopecks: 0 }
        : getFileImportCharge(budget, result?.usage)
      if (!confirmedNoCharge && !result) throw new Error('Требуется подтверждённый результат')
      const saved = await users.updateOne(
        { ...scope, [`${path}.version`]: budget.version, [`${path}.closed`]: false,
          [`${operationPath}.status`]: operation.status },
        { $set: { [operationPath]: { status: confirmedNoCharge ? 'failed' : 'succeeded',
          ...(confirmedNoCharge ? { errorCode: 'AI_RECONCILED_NO_CHARGE' } : { result, ...charge }), finishedAt: new Date() } },
          $inc: { [`${path}.spentKopecks`]: charge.charged,
            [`${path}.spentCoveredProviderKopecks`]: charge.coveredProviderKopecks || 0, [`${path}.version`]: 1 } }
      )
      if (saved.matchedCount) return (await read(id)).operations[operationId]
    }
    throw new FileImportError('Сверка конфликтует с завершением операции.', 'AI_OPERATION_BUSY', 409)
  }
  return { read, reserve, execute, close, reconcile }
}
