'use client'

import ContentHeader from '@components/ContentHeader'
import { useState } from 'react'
import Link from 'next/link'
import Icon from '@components/CabinetIcon'
import { ExtraRow, useSplitView } from './CabinetExtraWorkspace'
import s from './CabinetExtraWorkspace.module.css'
import EmptyState from '@components/EmptyState'
import SectionCard from '@components/SectionCard'
import TariffCard from '@layouts/cards/TariffCard'
import { modalsFuncAtom } from '@state/atoms'
import loggedUserActiveRoleSelector from '@state/selectors/loggedUserActiveRoleSelector'
import tariffsAtom from '@state/atoms/tariffsAtom'
import { useAtomValue } from 'jotai'

const TariffsContent = () => {
  const tariffs = useAtomValue(tariffsAtom)
  const [picked, setPicked] = useState('')
  const wide = useSplitView()
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const loggedUserActiveRole = useAtomValue(loggedUserActiveRoleSelector)
  const canEdit =
    loggedUserActiveRole?.dev || loggedUserActiveRole?.users?.setRole

  const sortedTariffs = [...tariffs].sort((a, b) => {
    const priceDiff = (a.price ?? 0) - (b.price ?? 0)
    if (priceDiff !== 0) return priceDiff
    return (a.title || '').localeCompare(b.title || '', 'ru')
  })

  if (!canEdit) {
    return (
      <div className="flex flex-col h-full gap-4">
        <ContentHeader />
        <SectionCard className="flex flex-1 min-h-0 items-center justify-center">
          <EmptyState text="Доступно только администраторам" bordered={false} />
        </SectionCard>
      </div>
    )
  }

  const selected = sortedTariffs.find(row => row._id === picked) || sortedTariffs[0]
  const card = row => <TariffCard key={row._id}
    tariff={row} onEdit={() => modalsFunc.tariff?.edit(row._id)} onDelete={() => modalsFunc.tariff?.delete(row._id)} />
  return <div className={s.frame}>
    <div className={s.grid + ' ' + s.admin}>
      <section className={s.catalog} aria-label="Список тарифов">
        <h2 className={s.label}>Тарифы в месяц · {sortedTariffs.length}</h2>
        {!selected && <EmptyState text="Тарифы не настроены" bordered={false} />}
        {wide && selected ? <div className={s.list}>
          {sortedTariffs.map(row => <ExtraRow key={row._id} title={row.title || 'Без названия'} icon="layers"
            badge={Number(row.price || 0).toLocaleString('ru-RU') + ' ₽'} tone="gold"
            sub={row.hidden ? 'Скрытый тариф' : 'Виден при выборе'}
            selected={selected === row} onClick={() => setPicked(row._id)} />)}
        </div> : sortedTariffs.map(card)}
        <div className={s.actions}>
          <button type="button" className={s.primary} aria-label="Добавить тариф"
            disabled={!modalsFunc.tariff?.add} onClick={() => modalsFunc.tariff.add()}>
            <Icon name="add" size={18} />Создать тариф
          </button>
          <Link className={s.action} href="/cabinet/registration-trial">Пробный период</Link>
        </div>
      </section>
      {wide && selected && <section key={selected._id} className={s.detail} aria-label="Параметры тарифа">
        {card(selected)}
        <div className={s.actions}>
          <button type="button" className={s.primary} onClick={() => modalsFunc.tariff?.edit(selected._id)}>
            <Icon name="edit" size={17} />Изменить тариф
          </button>
        </div>
      </section>}
    </div>
  </div>
}

export default TariffsContent
