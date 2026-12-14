import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import AppButton from '@components/AppButton'
import Notice from '@components/Notice'
import { apiJson } from '@helpers/apiClient'
import { useEventActions } from '@helpers/useEventsQuery'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'

const dateFormat = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'short',
  timeStyle: 'short',
})

export default function PaymentCloseSuggestion({
  payment,
  currentEventId,
  onCurrentClosed,
  closeModal,
}) {
  const terms = useWorkItemTerminology()
  const events = useEventActions()
  const [closing, setClosing] = useState(false)
  const [failure, setFailure] = useState(null)
  const submitting = useRef(false)
  const paymentId = payment._id
  const paymentSyncVersion = payment.syncVersion ?? 1
  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: ['paymentCloseCandidates', paymentId, paymentSyncVersion],
    queryFn: async ({ signal }) => {
      const response = await apiJson(
        `/api/transactions/${paymentId}/close-candidates?syncVersion=${paymentSyncVersion}`,
        { signal, cache: 'no-store' }
      )
      if (!Array.isArray(response?.data)) throw new Error('Нет данных для проверки')
      return response.data
    },
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })

  useEffect(() => {
    if (!isFetching && !isError && data?.length === 0) closeModal()
  }, [closeModal, data, isError, isFetching])

  const closeSelected = async (selected) => {
    if (submitting.current) return
    submitting.current = true
    setClosing(true)
    const failed = []
    for (const event of selected) {
      try {
        await events.set({
          _id: event._id,
          status: 'closed',
          afterPayment: { paymentId, paymentSyncVersion, eventSyncVersion: event.syncVersion },
        })
      } catch {
        failed.push(event)
        continue
      }
      if (event._id === currentEventId) onCurrentClosed?.()
    }
    if (!failed.length) {
      closeModal()
      return
    }
    setFailure({ failed, completed: selected.length - failed.length })
    submitting.current = false
    setClosing(false)
  }

  const candidates = data ?? []
  const current = candidates.find((event) => event._id === currentEventId)
  const total = payment.allocations.length
  const multiple = candidates.length > 1
  const ready = !isFetching && !isError && !failure && candidates.length > 0
  const currentLabel = terms.mode === 'orders' ? 'Текущий заказ' : 'Текущее мероприятие'
  const closeLabel = !multiple
    ? `Закрыть ${terms.accusative}`
    : candidates.length === total ? 'Закрыть все' : 'Закрыть доступные'

  return (
    <div className="flex flex-col gap-3 py-3">
      {isFetching ? (
        <p role="status">Проверяем, какие {terms.plural} можно закрыть…</p>
      ) : isError ? (
        <Notice tone="warning" role="alert">
          Платёж сохранён. Не удалось проверить, какие {terms.plural} можно закрыть.
        </Notice>
      ) : failure ? (
        <Notice tone="warning" role="alert">
          Платёж сохранён. Закрыто — {failure.completed}. Не удалось подтвердить закрытие остальных.
        </Notice>
      ) : ready && (
        <p>Можно закрыть {candidates.length} из {total}. Проверьте список перед закрытием.</p>
      )}
      {!isFetching && !isError && (
        <ul className="border-input divide-input divide-y border-y">
          {(failure?.failed ?? candidates).map((event) => (
            <li className="break-words py-2" key={event._id}>
              <div className="font-medium">{event.title || terms.labelCapitalized}</div>
              <div className="text-sm">
                {Number.isFinite(Date.parse(event.eventDate)) && dateFormat.format(new Date(event.eventDate))}
                {event === current && <span className="ml-2 font-semibold">{currentLabel}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-2">
        {ready && (
          <AppButton disabled={closing} onClick={() => closeSelected(candidates)}>
            {closing ? 'Закрываем…' : closeLabel}
          </AppButton>
        )}
        {ready && multiple && current && (
          <AppButton variant="secondary" disabled={closing} onClick={() => closeSelected([current])}>
            Только {currentLabel.toLowerCase()}
          </AppButton>
        )}
        {!isFetching && (isError || failure) && (
          <AppButton onClick={() => { setFailure(null); void refetch() }}>
            Проверить ещё раз
          </AppButton>
        )}
        <AppButton variant="ghost" disabled={closing} onClick={closeModal}>
          Не закрывать
        </AppButton>
      </div>
    </div>
  )
}
