'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useAtomValue } from 'jotai'
import modalsFuncAtom from '@state/atoms/modalsFuncAtom'
import Notice from '@components/Notice'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import { getLearningArticles } from '@helpers/learningCatalog.mjs'
import { useLearning } from '@helpers/useLearning'
import useLearningAccess from '@helpers/useLearningAccess'
import { ExtraDetail, ExtraRow, useSplitView } from './CabinetExtraWorkspace'
import s from './CabinetExtraWorkspace.module.css'

export default function LearningContent() {
  const articles = getLearningArticles(useWorkItemTerminology())
  const getAccess = useLearningAccess()
  const categories = [...new Set(articles.map((item) => item.category))]
  const { data, isError, isPending, refetch, mutation } = useLearning()
  const modals = useAtomValue(modalsFuncAtom)
  const selectedId = useSearchParams().get('article')
  const [picked, setPicked] = useState('')
  const wide = useSplitView()
  const selectedRef = useRef(null)
  const current = articles.find(item => item.id === (picked || selectedId)) || articles[0]
  useEffect(() => {
    if (selectedRef.current) {
      selectedRef.current.open = true
      selectedRef.current.scrollIntoView({ block: 'start' })
      selectedRef.current
        .querySelector('summary')
        ?.focus({ preventScroll: true })
    }
  }, [selectedId, wide])
  const learned = new Set([...(data?.readIds || []), ...(data?.knownIds || [])])
  const tipsEnabled =
    mutation.isPending && mutation.variables?.action === 'preference'
      ? mutation.variables.enabled
      : (data?.enabled ?? false)
  const lesson = article => {
    const access = getAccess(article)
    return <>
      <p className={s.highlight}>{article.summary}</p>
      {!access.available && <Notice tone="neutral">
        {access.label}. Инструкцию можно изучить заранее. Для использования функции выберите тариф, в котором она включена.
      </Notice>}
      <ol className={s.steps}>
        {article.steps.map(step => <li key={step}>{step}</li>)}
      </ol>
      <div className={s.actions}>
        <Link href={access.available ? article.href : '/cabinet/tariff-select'} className={s.primary}>
          {access.available ? article.action : 'Посмотреть тарифы'}
        </Link>
        <button type="button" className={s.action} disabled={!data || mutation.isPending || learned.has(article.id)}
          onClick={() => mutation.mutate({ action: 'read', articleId: article.id })}>
          {learned.has(article.id) ? 'Изучено' : 'Отметить прочитанным'}
        </button>
      </div>
    </>
  }
  const done = articles.filter(item => learned.has(item.id)).length
  return <div className={s.frame}>
    <div className={s.grid}>
      <section className={s.catalog} aria-label="Уроки">
        <div className={s.toolbar}>
          <div className={s.caption}>
            <h2>От заявки до оплаты</h2>
            <p>{isPending ? 'Загружаем ваши отметки…' : data ? 'Изучено ' + done + ' из ' + articles.length : 'Отметки недоступны'}</p>
          </div>
          <Link className={s.link} href="/cabinet/feedback">Обратная связь</Link>
        </div>
        <div className={s.progress} aria-hidden="true"><span style={{ width: 100 * done / articles.length + '%' }} /></div>
        <button type="button" className={s.action} disabled={!modals.user?.firstRunTour} onClick={() => modals.user?.firstRunTour?.()}>
          Показать на примере
        </button>
        {isError && <Notice tone="error" role="alert">
          Не удалось загрузить ваши отметки. Материалы доступны.{' '}
          <button type="button" className={s.link} onClick={() => refetch()}>Повторить загрузку</button>
        </Notice>}
        {mutation.isError && <Notice tone="error" role="alert">Не удалось сохранить изменение. Повторите действие.</Notice>}
        {categories.map(category => <section key={category} aria-label={category}>
          <h3 className={s.label}>{category}</h3>
          <div className={s.list}>
            {articles.filter(item => item.category === category).map(article => {
              const access = getAccess(article)
              const meta = data?.knownIds.includes(article.id) ? 'Уже знаете'
                : data?.readIds.includes(article.id) ? 'Прочитано' : '1 минута · Короткая инструкция'
              const sub = meta + (!access.available ? ' · ' + access.label : '')
              return wide ? <ExtraRow key={article.id} icon={learned.has(article.id) ? 'check' : 'file'}
                title={article.title} sub={sub} selected={article === current} onClick={() => setPicked(article.id)} />
                : <details className={s.lesson} key={article.id} ref={article.id === selectedId ? selectedRef : undefined}>
                  <summary><strong>{article.title}</strong><small>{sub}</small></summary>
                  <div className={s.stack}>{lesson(article)}</div>
                </details>
            })}
          </div>
        </section>)}
        <label className={s.check}>
          <input type="checkbox" checked={tipsEnabled} disabled={!data || mutation.isPending}
            onChange={event => mutation.mutate({ action: 'preference', enabled: event.target.checked })} />
          Показывать полезные советы в «Важном»
        </label>
      </section>
      {wide && <ExtraDetail key={current.id} title={current.title} sub={'Урок ' + (articles.indexOf(current) + 1) + ' из ' + articles.length}>
        {lesson(current)}
      </ExtraDetail>}
    </div>
  </div>
}
