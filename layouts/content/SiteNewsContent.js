'use client'

import { useCallback, useEffect, useState } from 'react'
import { useAtomValue } from 'jotai'
import ContentHeader from '@components/ContentHeader'
import Icon from '@components/CabinetIcon'
import NewsRichTextView from '@components/NewsRichTextView'
import { getNewsContentHtml, getNewsPlainText } from '@helpers/newsRichText.mjs'
import { ExtraRow, useSplitView } from './CabinetExtraWorkspace'
import s from './CabinetExtraWorkspace.module.css'
import EmptyState from '@components/EmptyState'
import MutedText from '@components/MutedText'
import Notice from '@components/Notice'
import SectionCard from '@components/SectionCard'
import { modalsFuncAtom } from '@state/atoms'
import loggedUserActiveRoleSelector from '@state/selectors/loggedUserActiveRoleSelector'
import { deleteData, putData } from '@helpers/CRUD'

const formatDate = (value) => {
  const date = value ? new Date(value) : null
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleDateString('ru-RU')
    : '—'
}

const NEWS_PREVIEW_LIMIT = 220

const NewsPreview = ({ item, stamp, onTogglePublish, onEdit, onDelete }) => {
  const [expanded, setExpanded] = useState(false)
  const content = getNewsContentHtml(item)
  const plainText = getNewsPlainText(item)
  const hasImage = /<img\b/i.test(content)
  const collapsible = hasImage || plainText.length > NEWS_PREVIEW_LIMIT
  const excerpt = plainText.length > NEWS_PREVIEW_LIMIT
    ? plainText.slice(0, NEWS_PREVIEW_LIMIT).trimEnd() + '…'
    : plainText
  const bodyId = 'news-preview-' + item._id

  return <article className={s.stack}>
    <div className={s.record}>
      <h3>{item.title}</h3>
      <p className={s.muted}>{stamp(item)} · {item.isPublished ? 'Опубликована' : 'Черновик'}</p>
      {content ? (collapsible && !expanded ? (
        <p id={bodyId} className={s.newsExcerpt}>{excerpt || 'Новость с изображением'}</p>
      ) : (
        <div id={bodyId}>
          <NewsRichTextView newsItem={item} />
        </div>
      )) : null}
      {collapsible ? (
        <button type="button" className={s.newsMore} aria-expanded={expanded} aria-controls={bodyId}
          aria-label={(expanded ? 'Свернуть новость «' : 'Показать полностью новость «') + item.title + '»'}
          onClick={() => setExpanded(value => !value)}>
          <Icon name={expanded ? 'up' : 'down'} size={15} />
          {expanded ? 'Свернуть' : 'Показать полностью'}
        </button>
      ) : null}
    </div>
    <div className={s.actions}>
      <button type="button" className={s.primary} onClick={() => onTogglePublish(item)}
        aria-label={(item.isPublished ? 'Снять с публикации' : 'Опубликовать') + ' новость «' + item.title + '»'}>
        <Icon name={item.isPublished ? 'back' : 'send'} size={17} />
        {item.isPublished ? 'Снять с публикации' : 'Опубликовать'}
      </button>
      <button type="button" className={s.action} aria-label={'Редактировать новость «' + item.title + '»'}
        onClick={() => onEdit(item)}>
        <Icon name="edit" size={17} />Изменить
      </button>
      <button type="button" className={s.action + ' ' + s.danger} aria-label={'Удалить новость «' + item.title + '»'}
        onClick={() => onDelete(item)}><Icon name="trash" size={17} /></button>
    </div>
  </article>
}

const SiteNewsContent = () => {
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const loggedUserActiveRole = useAtomValue(loggedUserActiveRoleSelector)
  const canEdit = loggedUserActiveRole?.dev === true
  const [newsList, setNewsList] = useState([])
  const [picked, setPicked] = useState('')
  const wide = useSplitView()
  const [isLoading, setIsLoading] = useState(true)
  const [errorText, setErrorText] = useState('')

  const loadNews = useCallback(async () => {
    setIsLoading(true)
    setErrorText('')
    try {
      const response = await fetch('/api/news?all=1')
      const json = await response.json().catch(() => null)
      if (response.ok && json?.success && Array.isArray(json.data)) {
        setNewsList(json.data)
      } else {
        setNewsList([])
        setErrorText(json?.error || 'Не удалось загрузить новости')
      }
    } catch {
      setNewsList([])
      setErrorText('Не удалось загрузить новости')
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!canEdit) return undefined

    const timeoutId = window.setTimeout(() => {
      void loadNews()
    }, 0)

    return () => window.clearTimeout(timeoutId)
  }, [canEdit, loadNews])

  const handleTogglePublish = (item) => {
    setErrorText('')
    void putData(
      `/api/news/${item._id}`,
      {
        title: item.title,
        version: item.version ?? '',
        items: item.items ?? [],
        contentHtml: item.contentHtml ?? '',
        isPublished: item.isPublished !== true,
      },
      loadNews,
      () => setErrorText('Не удалось изменить публикацию')
    )
  }

  const handleDelete = (item) => {
    modalsFunc.confirm({
      title: 'Удаление новости',
      text: `Удалить новость «${item.title}»? Действие необратимое.`,
      onConfirm: () =>
        deleteData(`/api/news/${item._id}`, loadNews, () =>
          setErrorText('Не удалось удалить новость')
        ),
    })
  }

  if (!canEdit) {
    return (
      <div className="flex h-full flex-col gap-4">
        <ContentHeader />
        <SectionCard className="flex min-h-0 flex-1 items-center justify-center">
          <EmptyState text="Доступно только администраторам" bordered={false} />
        </SectionCard>
      </div>
    )
  }

  const selected = newsList.find(item => item._id === picked) || newsList[0]
  const stamp = item => [item.version, formatDate(item.publishedAt || item.createdAt)].filter(Boolean).join(' · ')
  const preview = item => <NewsPreview key={item._id} item={item} stamp={stamp}
    onTogglePublish={handleTogglePublish} onDelete={handleDelete}
    onEdit={item => modalsFunc.news?.edit(item, loadNews)} />
  return <div className={s.frame}>
    {errorText && <Notice tone="error" role="alert">{errorText}{' '}
      <button type="button" className={s.link} onClick={loadNews}>Обновить</button>
    </Notice>}
    <div className={s.grid + ' ' + s.admin}>
      <section className={s.catalog} aria-label="Публикации">
        <div className={s.toolbar}>
          <span className={s.label}>Всего · {newsList.length}</span>
          <button type="button" className={s.action} onClick={() => modalsFunc.news?.add(loadNews)}
            disabled={!modalsFunc.news?.add} aria-label="Добавить новость">
            <Icon name="add" size={18} />Новость
          </button>
        </div>
        {isLoading ? <MutedText>Загрузка…</MutedText> :
          !selected ? <EmptyState text="Новостей пока нет" bordered={false} /> :
            wide ? <div className={s.list}>
              {newsList.map(item => <ExtraRow key={item._id} title={item.title} sub={stamp(item)}
                badge={item.isPublished ? 'В эфире' : 'Черновик'} tone={item.isPublished ? 'ok' : undefined}
                onClick={() => setPicked(item._id)} selected={selected === item} />)}
            </div> : newsList.map(preview)}
      </section>
      {wide && selected && !isLoading && <section key={selected._id} className={s.detail}>
        <h2 className={s.label}>Предпросмотр</h2>
        {preview(selected)}
      </section>}
    </div>
  </div>
}

export default SiteNewsContent
