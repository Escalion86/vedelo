'use client'

import { useState } from 'react'
import dynamic from 'next/dynamic'
import { useAtomValue } from 'jotai'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import tariffsAtom from '@state/atoms/tariffsAtom'
import { getUserTariffAccess } from '@helpers/tariffAccess'
import Notice from '@components/Notice'
import GoogleCalendarImportSettings from '@components/GoogleCalendarImportSettings'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import { ServiceRow, ServiceWorkspace } from './CabinetServices'
import styles from './CabinetServices.module.css'

const FileImportSettings = dynamic(
  () => import('@components/FileImportSettings')
)

const ImportContent = () => {
  const [source, setSource] = useState('calendar')
  const [opened, setOpened] = useState(false)
  const [fileVisited, setFileVisited] = useState(false)
  const user = useAtomValue(loggedUserAtom)
  const tariffs = useAtomValue(tariffsAtom)
  const { allowAi } = getUserTariffAccess(user, tariffs)
  const terms = useWorkItemTerminology()
  if (!allowAi)
    return (
      <div className="p-2 sm:p-4">
        <Notice tone="info">
          Импорт {terms.pluralGenitive} использует ИИ и доступен только в тарифе с ИИ.
          Выберите подходящий тариф, чтобы загрузить файл или продолжить
          сохранённый импорт.
        </Notice>
      </div>
    )
  return (
    <ServiceWorkspace opened={opened} paneKey={source} onClose={() => setOpened(false)}
      backLabel="К источникам" list={<>
        <h2 className={styles.heading}>Откуда загрузить данные?</h2>
        <div className={styles.menu} role="group" aria-label="Источник импорта">
          <ServiceRow icon="date" title="Google Calendar" caption="Календарь и период"
            selected={source === 'calendar'} onClick={() => { setSource('calendar'); setOpened(true) }} />
          <ServiceRow icon="file" title="Из файла" caption="XLSX, CSV, TXT или DOCX"
            selected={source === 'file'} onClick={() => { setSource('file'); setOpened(true); setFileVisited(true) }} />
        </div>
      </>}>
        <div hidden={source !== 'calendar'}>
          <GoogleCalendarImportSettings />
        </div>
        {fileVisited ? (
          <div hidden={source !== 'file'}>
            <FileImportSettings />
          </div>
        ) : null}
    </ServiceWorkspace>
  )
}

export default ImportContent
