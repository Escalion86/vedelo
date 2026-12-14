import { useEffect } from 'react'
import { useAtom } from 'jotai'
import AppButton from '@components/AppButton'
import Notice from '@components/Notice'
import servicesAtom from '@state/atoms/servicesAtom'
import { resolveServerSyncDisabled } from '@helpers/serverSyncMode'
import { useServicesQuery } from '@helpers/useEntityQueries'

export default function useEventServices(siteSettings) {
  const [localServices, setLocalServices] = useAtom(servicesAtom)
  // История не загружает услуги на сервере. Пустой атом нельзя передавать
  // как initialData, иначе Query сочтёт его свежим каталогом.
  const { data, isError, refetch } = useServicesQuery()
  const keepLocal = localServices.length > 0 && resolveServerSyncDisabled(siteSettings)

  // Вложенные окна выбора и правки услуги читают Jotai. В локальном режиме
  // они же записывают туда изменения, которых ещё нет на сервере.
  useEffect(() => {
    if (data && !keepLocal) setLocalServices(data)
  }, [data, keepLocal, setLocalServices])

  const services = keepLocal ? localServices : data
  const servicesStatus = services ? null : isError ? (
    <Notice tone="error" role="alert" className="flex flex-wrap items-center gap-2">
      Не удалось загрузить услуги.
      <AppButton variant="secondary" size="sm" onClick={() => refetch()}>
        Повторить
      </AppButton>
    </Notice>
  ) : (
    <span role="status">Загружаем услуги…</span>
  )

  return { services, servicesStatus }
}
