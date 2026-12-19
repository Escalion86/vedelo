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
import { useStatisticsQuery } from '@helpers/useStatisticsQuery'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
import styles from './CabinetServices.module.css'

const ExportContent = () => {
  const router = useRouter()
  const tariffs = useAtomValue(tariffsAtom)
  const loggedUser = useAtomValue(loggedUserAtom)
  const statisticsQuery = useStatisticsQuery()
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

  const handleExport = () => {
    const fileSuffix = 'all-all-with-requests'
    exportOptions.forEach(({ key }) => {
      if (!selected[key]) return
      const dataset = datasets[key]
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
            </div>
          ) : null}
          <div>
            <Button
              name="Экспортировать в CSV"
              onClick={statisticsQuery.isLoading ? undefined : handleExport}
              disabled={!hasSelection || statisticsQuery.isError}
              loading={statisticsQuery.isLoading}
            />
          </div>
        </div>
    </div>
  )
}

export default ExportContent
