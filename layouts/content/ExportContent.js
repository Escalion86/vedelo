'use client'

import { useMemo, useState } from 'react'
import { useAtomValue } from 'jotai'
import { useRouter } from 'next/navigation'
import Button from '@components/Button'
import EmptyState from '@components/EmptyState'
import SectionCard from '@components/SectionCard'
import tariffsAtom from '@state/atoms/tariffsAtom'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import { buildExportDatasets, downloadCsv } from '@helpers/csvExport'
import { getUserTariffAccess } from '@helpers/tariffAccess'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@helpers/apiClient'
import { loadExportSnapshot } from '@helpers/exportSnapshot.mjs'
import { queryKeys } from '@helpers/queryKeys'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
import styles from './CabinetServices.module.css'

const ExportContent = () => {
  const router = useRouter()
  const tariffs = useAtomValue(tariffsAtom)
  const loggedUser = useAtomValue(loggedUserAtom)
  const client = useQueryClient()
  const tenant = loggedUser?.tenantId || loggedUser?._id
  const owner = loggedUser?._id
  const statisticsQuery = useQuery({
    queryKey: ['exportSnapshot', tenant, owner],
    enabled: Boolean(owner && getUserTariffAccess(loggedUser, tariffs).allowStatistics),
    queryFn: async ({ signal }) => {
      const snapshot = await loadExportSnapshot({ read: apiJson, tenant, signal })
      const current = client.getQueryData(queryKeys.loggedUser)
      if (current?._id !== owner || (current?.tenantId || current?._id) !== tenant) throw new Error('Сессия изменилась')
      client.setQueryData(queryKeys.transactionsList, snapshot.transactions)
      return snapshot
    },
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnMount: 'always',
  })
  const terms = useWorkItemTerminology()
  const siteSettings = useAtomValue(siteSettingsAtom)
  const exportOptions = [
    { key: 'events', label: terms.pluralCapitalized },
    { key: 'requests', label: 'Заявки' },
    { key: 'transactions', label: 'Транзакции' },
  ]
  const [selected, setSelected] = useState({
    events: true,
    requests: true,
    transactions: true,
  })
  const access = getUserTariffAccess(loggedUser, tariffs)
  const hasSelection = Object.values(selected).some(Boolean)
  const datasets = useMemo(
    () => buildExportDatasets({ ...(statisticsQuery.data ?? {}), siteSettings }),
    [siteSettings, statisticsQuery.data]
  )

  const handleExport = async () => {
    const result = await statisticsQuery.refetch()
    if (result.isError || !result.data) return
    const current = client.getQueryData(queryKeys.loggedUser)
    if (current?._id !== owner || (current?.tenantId || current?._id) !== tenant) return
    const freshDatasets = buildExportDatasets({ ...result.data, siteSettings })
    const fileSuffix = 'all-all-with-requests'
    exportOptions.forEach(({ key }) => {
      if (!selected[key]) return
      const dataset = freshDatasets[key]
      downloadCsv(
        `vedelo-${key}-${fileSuffix}.csv`,
        dataset.headers,
        dataset.rows
      )
    })
  }

  if (!access.allowStatistics) {
    return (
      <div className="flex h-full flex-col p-4">
        <SectionCard className="flex min-h-0 flex-1 items-center justify-center px-4">
          <EmptyState bordered={false}>
            <div className="flex flex-col items-center gap-4 text-center text-gray-500">
              <div className="text-lg font-semibold text-gray-700">
                Экспорт доступен только на расширенном тарифе
              </div>
              <Button
                name="Сменить тариф"
                onClick={() => router.push('/cabinet/tariff-select')}
              />
            </div>
          </EmptyState>
        </SectionCard>
      </div>
    )
  }

  return (
    <div className={styles.export}>
        <div className={styles.stack}>
          <div>
            <h2 className={styles.heading}>Какие данные нужны?</h2>
          </div>
          <div className={styles.box}>
            {exportOptions.map(({ key, label }) => (
              <label className={styles.option} key={key}>
                <input type="checkbox" checked={selected[key]} onChange={() =>
                  setSelected(current => ({...current, [key]: !current[key]}))}
                />
                {label}
              </label>
            ))}
          </div>
        </div>
        <div className={styles.box + ' ' + styles.stack}>
          <h2 className={styles.title}>Экспорт в CSV</h2>
          <p className={styles.note}>Выгрузка за всё время по всем городам. Для каждого раздела будет создан отдельный файл.</p>
          {!statisticsQuery.isError && !statisticsQuery.isLoading && hasSelection &&
            <dl className={styles.data}>
              {exportOptions.filter(({ key }) => selected[key]).map(({ key, label }) =>
                <div key={key}><dt>{label}</dt><dd>{datasets[key].rows.length}</dd></div>)}
            </dl>}
          {statisticsQuery.isError ? (
            <div className="text-sm text-red-600">
              Не удалось загрузить данные для экспорта
              <Button name="Повторить загрузку" onClick={() => statisticsQuery.refetch()} />
            </div>
          ) : null}
          <div>
            <Button
              name="Экспортировать в CSV"
              onClick={statisticsQuery.isFetching ? undefined : handleExport}
              disabled={!hasSelection || !statisticsQuery.isSuccess || statisticsQuery.isFetching}
              loading={statisticsQuery.isFetching}
            />
          </div>
        </div>
    </div>
  )
}

export default ExportContent
