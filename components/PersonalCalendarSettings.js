'use client'

import { useAtomValue } from 'jotai'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@helpers/apiClient'
import { queryKeys } from '@helpers/queryKeys'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import AppButton from './AppButton'
import Notice from './Notice'

const endpoint = '/api/google-calendar/personal-items'

const PersonalCalendarSettings = ({ status, onChange, busy, setBusy }) => {
  const user = useAtomValue(loggedUserAtom)
  const calendarId = status.calendarId || 'primary'
  const selected = Boolean(status.syncPersonalItems)
  const active = selected && status.enabled
  const client = useQueryClient()
  const key = queryKeys.personalCalendar(user?.tenantId || user?._id, user?._id, calendarId)
  const counts = useQuery({
    queryKey: key,
    enabled: active,
    queryFn: async ({ signal }) => (await apiJson(endpoint, { signal, cache: 'no-store' })).data,
    staleTime: 0,
    retry: 1,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => query.state.data?.pending > 0 ? 5000 : false,
  })
  const save = useMutation({
    mutationFn: async (syncPersonalItems) => {
      const result = await apiJson(endpoint, {
        method: 'POST',
        body: JSON.stringify({ calendarId, syncPersonalItems }),
      })
      if (result?.data?.syncPersonalItems !== syncPersonalItems) {
        throw new Error('Не удалось подтвердить настройку')
      }
      return syncPersonalItems
    },
    onMutate: () => setBusy(true),
    onSuccess: onChange,
    onError: (error, value) => {
      // The preference was committed, but starting the backfill failed.
      if (error.status === 503 && error.payload?.error) onChange(value)
    },
    onSettled: () => {
      setBusy(false)
      client.invalidateQueries({ queryKey: key })
    },
  })
  const disabled = busy || save.isPending
  const { pending, failed } = counts.data || {}
  return (
    <section aria-label="Задачи и события" className="p-3 mt-3 bg-white border border-gray-200 rounded">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-gray-800">Задачи и события</h3>
        <AppButton
          role="switch"
          aria-checked={selected}
          aria-label="Синхронизация задач и событий"
          aria-busy={save.isPending}
          variant={selected ? 'secondary' : 'primary'}
          disabled={disabled || (!status.enabled && !selected)}
          onClick={() => save.mutate(!selected)}
        >
          {selected ? 'Отключить' : 'Включить'}
        </AppButton>
      </div>
      <p className="mt-2 text-sm text-gray-700">
        В выбранном календаре появятся ваши открытые задачи и события с датой.
        Изменения передаются из Ведело в Google. После отключения записи останутся в календаре.
      </p>
      {!status.enabled && (
        <Notice tone="info" className="mt-2">Сначала включите синхронизацию Google Calendar.</Notice>
      )}
      {active && (
        <div className="flex flex-wrap items-center justify-between gap-2 mt-3">
          <span role="status" className="text-sm text-gray-700">
            {counts.isError ? 'Статус недоступен' : counts.isPending ? 'Проверяем очередь…' :
              pending ? `В очереди — ${pending}` : 'Синхронизация включена'}
          </span>
          <AppButton
            variant="secondary"
            disabled={disabled}
            aria-busy={save.isPending}
            onClick={() => save.mutate(true)}
          >
            Синхронизировать
          </AppButton>
        </div>
      )}
      {save.isError ? (
        <Notice tone="error" role="alert" className="mt-2">
          {save.error.payload?.error || 'Не удалось сохранить настройку. Повторите попытку.'}
        </Notice>
      ) : active && failed > 0 ? (
        <Notice tone="warning" role="status" className="mt-2">
          Не удалось передать записей — {failed}. Проверьте подключение и повторите синхронизацию.
        </Notice>
      ) : null}
    </section>
  )
}

export default PersonalCalendarSettings
