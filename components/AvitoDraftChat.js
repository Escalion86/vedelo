'use client'

import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAtomValue } from 'jotai'
import { modalsFuncAtom } from '@state/atoms'
import { queryKeys } from '@helpers/queryKeys'
import AppButton from '@components/AppButton'

// Только явное действие в конкретной старой заявке. Просмотр ничего не создаёт.
export default function AvitoDraftChat({ event, allowed }) {
  const queryClient = useQueryClient()
  const modals = useAtomValue(modalsFuncAtom)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const locking = useRef(false)
  const lead = event?.clientData?.lead
  if (
    !allowed ||
    !event?._id ||
    event.clientId ||
    event.status !== 'draft' ||
    lead?.source !== 'avito' ||
    !lead.avitoChatId
  )
    return null
  const link = async () => {
    if (locking.current) return
    locking.current = true
    setPending(true)
    setError('')
    try {
      const response = await fetch('/api/integrations/avito/link-client', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId: event._id }),
      })
      const result = await response.json()
      if (
        !response.ok ||
        !result?.success ||
        !result.data?.clientId ||
        !result.data?.conversationId
      ) {
        setError(
          result?.error?.message ||
            'Не удалось привязать клиента. Обновите заявку.'
        )
        return
      }
      const { clientId } = result.data
      for (const queryKey of [
        queryKeys.event(event._id),
        ['events'],
        ['clients'],
        queryKeys.client(clientId),
        queryKeys.clientRelations(clientId),
        queryKeys.messengerSummary,
      ]) {
        void queryClient.invalidateQueries({ queryKey })
      }
      modals.client.messenger(clientId, { avitoEventId: event._id })
    } catch {
      setError('Не удалось подтвердить привязку. Обновите заявку.')
    } finally {
      locking.current = false
      setPending(false)
    }
  }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <AppButton
        variant="secondary"
        className="min-h-11 whitespace-normal"
        disabled={pending}
        onClick={link}
      >
        {pending ? 'Проверяем чат…' : 'Привязать клиента и открыть чат Авито'}
      </AppButton>
      <small className="text-[var(--cabinet-muted)]">
        Если карточки ещё нет, Ведело создаст её. Клиенту ничего не отправится.
      </small>
      {error && (
        <span role="alert" className="text-sm text-[var(--cabinet-danger)]">
          {error}
        </span>
      )}
    </div>
  )
}
