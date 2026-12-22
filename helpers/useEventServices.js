import { useAtom } from 'jotai'
import servicesAtom from '@state/atoms/servicesAtom'
import { resolveServerSyncDisabled } from '@helpers/serverSyncMode'
import AppButton from '@components/AppButton'
import Notice from '@components/Notice'
import { useServicesQuery } from '@helpers/useEntityQueries'

export default function useEventServices(siteSettings) {
  // Адаптер читает тот же Query, не зеркало. До полного чтения он также
  // сохраняет локальную правку, ожидающую синхронизации.
  const [localServices] = useAtom(servicesAtom)
  // История не загружает услуги на сервере. Пустой атом нельзя передавать
  // как initialData, иначе Query сочтёт его свежим каталогом.
  const { data, isError, refetch } = useServicesQuery()
  const services = resolveServerSyncDisabled(siteSettings) && (data !== undefined || localServices.length)
    ? localServices : data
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
