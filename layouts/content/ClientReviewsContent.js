'use client'

import { useId, useState } from 'react'
import AppButton from '@components/AppButton'
import FiltersButton from '@components/FiltersButton'
import InputWrapper from '@components/InputWrapper'
import PeriodPicker from '@components/PeriodPicker'
import ClientReviewsList from '@components/ClientReviewsList'
import Link from 'next/link'
import Notice from '@components/Notice'
import ClientReviewCard from '@components/ClientReviewCard'
import { REVIEW_STATUS_LABELS } from '@helpers/clientReviews.mjs'
import { ExtraRow, ExtraTabs, useSplitView } from './CabinetExtraWorkspace'
import s from './CabinetExtraWorkspace.module.css'
import styles from './ClientReviewsContent.module.css'

export default function ClientReviewsContent() {
  const [rating, setRating] = useState('')
  const [selected, setSelected] = useState('')
  const wide = useSplitView()
  const [unread, setUnread] = useState('')
  const [status, setStatus] = useState('')
  const [period, setPeriod] = useState({ from: '', to: '' })
  const { from, to } = period
  const [filtersOpen, setFiltersOpen] = useState(false)
  const filtersId = useId()
  const activeCount = [rating, unread, status, from, to].filter(Boolean).length
  const summary = [
    rating && `${rating} из 5`,
    unread && 'Непрочитанные',
    status && 'Ссылка истекла',
    from && `С ${from}`,
    to && `По ${to}`,
  ]
    .filter(Boolean)
    .join(' · ')
  const resetFilters = () => {
    setRating('')
    setUnread('')
    setStatus('')
    setPeriod({ from: '', to: '' })
  }
  const renderPage = ({ data, page, setPage }) => {
    const { items, total, allowClientReviews } = data
    const active = items.find(row => row._id === selected) || items[0]
    const scores = items.filter(row => row.rating > 0)
    const average = scores.length && items.length === total
      ? (scores.reduce((sum,row) => sum + Number(row.rating), 0) / scores.length).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) : null
    return <div className={s.grid} data-full={!wide || !active}>
      <section className={s.catalog} aria-label="Список отзывов">
        <div className={s.toolbar}>
          <div className={s.tally}>
            {average && <b>{average} / 5</b>}
            <span className={s.muted}>{activeCount ? 'Найдено' : 'Всего'} · {total}</span>
          </div>
          {allowClientReviews && <Link className={s.link} href="/cabinet/review-page">Оформление страницы</Link>}
        </div>
        {!allowClientReviews && <Notice tone="info">Полученные отзывы доступны. Для новых запросов нужен тариф с отзывами клиентов.</Notice>}
        {!total && <Notice tone="neutral">{activeCount ? 'Нет отзывов с такими параметрами.' : 'Отзывов пока нет. Запросить отзыв можно из просмотра выполненной работы.'}</Notice>}
        {wide ? <div className={s.list}>
          {items.map(row => {
            const fresh = !!row.submittedAt && !row.readAt
            return <ExtraRow key={row._id} icon="star" title={row.clientName || row.eventTitle || 'Отзыв'}
              selected={active === row} onClick={() => setSelected(row._id)}
              sub={[row.rating && row.rating + ' из 5', row.eventTitle, new Date(row.submittedAt || row.createdAt).toLocaleDateString('ru-RU')].filter(Boolean).join(' · ')}
              badge={fresh ? 'Новый' : REVIEW_STATUS_LABELS[row.status]} tone={fresh ? 'gold' : row.status === 'expired' ? 'warn' : 'ok'}>
              {row.comment && <small>{row.comment}</small>}
            </ExtraRow>
          })}
        </div> : items.map(row => <div key={row._id} className={s.panel}><ClientReviewCard review={row} /></div>)}
        {total > 30 && <div className={s.toolbar}>
          <AppButton variant="secondary" disabled={!page} onClick={() => setPage(page - 1)}>Назад</AppButton>
          <span>{page + 1} / {Math.ceil(total / 30)}</span>
          <AppButton variant="secondary" disabled={(page + 1) * 30 >= total} onClick={() => setPage(page + 1)}>Далее</AppButton>
        </div>}
      </section>
      {wide && active && <aside className={s.panel} aria-label="Выбранный отзыв">
        {items.map(row => <div key={row._id} hidden={row !== active}><ClientReviewCard review={row} /></div>)}
      </aside>}
    </div>
  }
  return (
    <div className={s.frame}>
        <h1 className="sr-only">Отзывы клиентов</h1>
        <div className={styles.panel}>
          <div className={styles.header}>
            <ExtraTabs label="Отзывы" value={unread} options={[[ '', 'Все'], ['true','Новые']]}
              onChange={value => { setUnread(value); if (value) setStatus('') }} />
            <FiltersButton
              active={activeCount > 0}
              count={activeCount}
              aria-expanded={filtersOpen}
              aria-controls={filtersId}
              onClick={() => setFiltersOpen((value) => !value)}
            />
            {activeCount ? (
              <AppButton
                variant="ghost"
                size="sm"
                className={styles.reset}
                aria-label="Сбросить фильтры"
                onClick={resetFilters}
              >
                Сбросить
              </AppButton>
            ) : null}
          </div>
          {activeCount ? (
            <div className={`card-muted ${styles.summary}`} title={summary}>
              {summary}
            </div>
          ) : null}
          <div id={filtersId} hidden={!filtersOpen}>
            {filtersOpen ? (
              <div className={styles.fields}>
                <InputWrapper
                  label="Статус отзыва"
                  noMargin
                  className="col-span-2 min-w-0"
                  wrapperClassName="min-w-0"
                  paddingY={false}
                >
                  <select
                    aria-label="Статус отзыва"
                    className="w-full min-w-0 cursor-pointer bg-transparent"
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                  >
                    <option value="">Все отзывы и запросы</option>
                    <option value="expired">Ссылка истекла</option>
                  </select>
                </InputWrapper>
                <InputWrapper
                  label="Оценка"
                  noMargin
                  className="min-w-0"
                  wrapperClassName="min-w-0"
                  paddingY={false}
                >
                  <select
                    aria-label="Оценка"
                    className="w-full min-w-0 cursor-pointer bg-transparent"
                    value={rating}
                    onChange={(e) => setRating(e.target.value)}
                  >
                    <option value="">Все оценки и запросы</option>
                    {[5, 4, 3, 2, 1].map((value) => (
                      <option key={value} value={value}>
                        {value} из 5
                      </option>
                    ))}
                  </select>
                </InputWrapper>
                <InputWrapper
                  label="Прочтение"
                  noMargin
                  className="min-w-0"
                  wrapperClassName="min-w-0"
                  paddingY={false}
                >
                  <select
                    aria-label="Прочтение"
                    className="w-full min-w-0 cursor-pointer bg-transparent"
                    value={unread}
                    onChange={(e) => setUnread(e.target.value)}
                  >
                    <option value="">Все</option>
                    <option value="true">Непрочитанные</option>
                  </select>
                </InputWrapper>
                <PeriodPicker
                  className="col-span-2"
                  label="Период запросов"
                  value={period}
                  onChange={setPeriod}
                />
              </div>
            ) : null}
          </div>
        </div>
        <ClientReviewsList
          key={`${rating}:${unread}:${status}:${from}:${to}`}
          filters={{ rating, unread, status, from, to }}
          renderPage={renderPage}
        />
    </div>
  )
}
