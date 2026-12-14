'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import AppButton from '@components/AppButton'
import Notice from '@components/Notice'
import SectionCard from '@components/SectionCard'
import { apiJson } from '@helpers/apiClient'
import { formatMoney } from '@helpers/formatMoney'

const labels = {
  requested: 'Ждёт подтверждения',
  pending: 'Банк обрабатывает возврат',
  succeeded: 'Банк подтвердил возврат',
  reconciliation_required: 'Сверьте сумму и статус в банке',
  failed: 'Банк отклонил возврат. Проверьте операцию в банке',
}

function RefundPart({ item, part, submit, busy }) {
  const [confirm, setConfirm] = useState(false)
  const amount = formatMoney(part ? part.amountKopecks / 100 : item.manualAmount)
  const sync = part && part.status !== 'requested'
  const run = () => {
    setConfirm(false)
    submit({
      userId: item.userId, tenantId: item.tenantId, cancellationId: item.cancellationId,
      ...(part ? { action: sync ? 'sync' : 'start', paymentId: part.paymentId }
        : { action: 'resolveManual', confirmed: true }),
    })
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{amount} · {part ? labels[part.status] : 'Ручная сверка'}</p>
        <p className="break-all text-sm text-gray-500">
          {part ? 'Платёж ' + part.paymentId : 'Источник оплаты не записан. Проверьте документы и оформите возврат вручную.'}
        </p>
      </div>
      {part?.status === 'succeeded' ? null : confirm ? (
        <div className="flex w-full flex-wrap gap-2">
          <Notice tone="warning" className="w-full text-sm">
            {part ? 'Банк получит запрос на возврат ' + amount + ' на исходный способ оплаты.'
              : 'Подтверждайте только после возврата ' + amount + ' по результатам сверки. Эта кнопка не переводит деньги.'}
          </Notice>
          <AppButton size="sm" variant="danger" disabled={busy} onClick={run}>
            {part ? 'Подтвердить возврат' : 'Возврат выполнен вручную'}
          </AppButton>
          <AppButton size="sm" variant="secondary" disabled={busy} onClick={() => setConfirm(false)}>Отмена</AppButton>
        </div>
      ) : (
        <AppButton size="sm" variant="secondary" disabled={busy} onClick={sync ? run : () => setConfirm(true)}>
          {sync ? 'Проверить в банке' : part ? 'Вернуть ' + amount : 'Завершить сверку'}
        </AppButton>
      )}
    </div>
  )
}

export default function SubscriptionRefundQueue() {
  const client = useQueryClient()
  const [page, setPage] = useState(1)
  const query = useQuery({
    queryKey: ['subscriptionRefunds', page],
    queryFn: () => apiJson('/api/billing/cancellations?page=' + page),
    retry: false,
  })
  const mutation = useMutation({
    mutationFn: (body) => apiJson('/api/billing/cancellations', {
      method: 'POST', body: JSON.stringify(body),
    }),
    onSettled: () => Promise.all(['subscriptionRefunds', 'paymentOperations', 'paymentHistory', 'missingPaymentReceiptsCount']
      .map((key) => client.invalidateQueries({ queryKey: [key] }))),
  })
  const items = query.data?.data ?? []
  if (query.isError) return (
    <Notice tone="error">
      Не удалось загрузить заявки на возврат.{' '}
      <AppButton variant="secondary" size="sm" onClick={() => query.refetch()}>Повторить</AppButton>
    </Notice>
  )
  if (!items.length && page === 1 && !mutation.isSuccess) return null
  return (
    <SectionCard className="space-y-3 p-4">
      <h2 className="text-lg font-semibold">Возвраты за подписки</h2>
      {mutation.isError && <Notice tone="error">{mutation.error?.message || 'Проверьте статус возврата'}</Notice>}
      {mutation.isSuccess && mutation.data?.data?.status === 'succeeded' &&
        <Notice tone="success" role="status">Возврат завершён</Notice>}
      {items.map((item) => (
        <article key={item.cancellationId} className="min-w-0 space-y-3 border-t border-gray-200 pt-3">
          <div className="break-words">
            <h3 className="font-semibold">{item.name || item.userId} · {item.tariffTitle}</h3>
            <p className="break-all text-sm text-gray-500">
              {new Date(item.requestedAt).toLocaleDateString('ru-RU')} · {item.userId}
            </p>
            {item.bonusAmount > 0 && <p className="text-sm">Уже вернули бонусами {formatMoney(item.bonusAmount)}</p>}
          </div>
          {item.parts.map((part) => (
            <RefundPart key={part.paymentId} part={part} item={item} submit={mutation.mutate} busy={mutation.isPending} />
          ))}
          {item.manualAmount > 0 && <RefundPart item={item} submit={mutation.mutate} busy={mutation.isPending} />}
        </article>
      ))}
      {(page > 1 || query.data?.hasMore) && (
        <div className="flex flex-wrap gap-2">
          <AppButton size="sm" variant="secondary" disabled={page === 1 || mutation.isPending}
            onClick={() => setPage(page - 1)}>Назад</AppButton>
          <AppButton size="sm" variant="secondary" disabled={!query.data?.hasMore || mutation.isPending}
            onClick={() => setPage(page + 1)}>Дальше</AppButton>
        </div>
      )}
    </SectionCard>
  )
}
