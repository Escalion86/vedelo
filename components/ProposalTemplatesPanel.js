'use client'

import { useCallback, useEffect, useState } from 'react'
import { useAtomValue } from 'jotai'
import {
  CatalogTabs,
  CatalogWorkspace,
  CatalogHeading,
  CatalogRow,
  CatalogAction,
  useCatalogSelection,
} from '@layouts/content/CatalogWorkspace'
import css from '@layouts/content/CatalogWorkspace.module.css'
import CatalogOrders from '@layouts/content/CatalogOrders'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import Notice from '@components/Notice'
import useSnackbar from '@helpers/useSnackbar'
import modalsFuncAtom from '@state/atoms/modalsFuncAtom'

const ProposalTemplatesPanel = ({ enabled }) => {
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const snackbar = useSnackbar()
  const selection = useCatalogSelection(null)
  const terms = useWorkItemTerminology()
  const [tab, setTab] = useState(0)
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(false)
  const [deletingId, setDeletingId] = useState('')
  const [message, setMessage] = useState(null)

  const load = useCallback(async () => {
    if (!enabled) return
    setMessage(null)
    setLoading(true)
    try {
      const response = await fetch('/api/proposal-templates', {
        cache: 'no-store',
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok)
        throw new Error(body?.error?.message || 'Не удалось загрузить шаблоны')
      setItems(body.data || [])
    } catch (error) {
      setMessage({ tone: 'error', text: error.message })
    } finally {
      setLoading(false)
    }
  }, [enabled])

  useEffect(() => {
    // Первичная загрузка шаблонов с сервера, включая состояние loading.
    load()
  }, [load])

  const remove = async (item) => {
    if (
      !window.confirm(
        `Удалить шаблон «${item.name}»? Использованный шаблон будет архивирован.`
      )
    )
      return
    setDeletingId(item._id)
    try {
      const response = await fetch(`/api/proposal-templates/${item._id}`, {
        method: 'DELETE',
      })
      if (!response.ok) throw new Error('Не удалось удалить шаблон')
      snackbar.success('Шаблон удалён')
      await load()
      selection.back()
    } catch (error) {
      setMessage({ tone: 'error', text: error.message })
    } finally {
      setDeletingId('')
    }
  }

  if (!enabled)
    return (
      <Notice tone="warning">
        Коммерческие предложения недоступны на текущем тарифе.
      </Notice>
    )
  const tabs = (
    <CatalogTabs
      label="Коммерческие предложения"
      options={['Шаблоны', `По ${terms.pluralDative}`]}
      value={tab}
      onChange={(value) => {
        selection.back()
        setTab(value)
      }}
    />
  )
  if (tab) return <CatalogOrders mode="proposals" tabs={tabs} />
  const active = items.find((item) => item._id === selection.key) || items[0]
  const blocks =
    active?.blocks?.filter((block) => block.enabled !== false) || []
  const list = (
    <>
      {tabs}
      <CatalogHeading
        action={
          <CatalogAction
            icon="add"
            tone="primary"
            disabled={!modalsFunc?.proposalTemplate?.add}
            onClick={() => modalsFunc.proposalTemplate.add(load)}
          >
            Шаблон
          </CatalogAction>
        }
      >
        Мои шаблоны
      </CatalogHeading>
      {message && !selection.open && (
        <Notice tone={message.tone}>
          {message.text}{' '}
          <button type="button" onClick={load}>
            Повторить
          </button>
        </Notice>
      )}
      {loading ? (
        <p className={css.muted}>Загружаем шаблоны…</p>
      ) : items.length ? (
        <div className={css.group}>
          {items.map((item) => (
            <CatalogRow
              key={item._id}
              icon="send"
              name={item.name}
              active={active === item}
              description={`Блоков ${item.blocks?.filter((block) => block.enabled !== false).length || 0} · Медиа ${item.media?.length || 0}`}
              badge={item.status === 'archived' ? 'Архив' : 'Активен'}
              onClick={() => {
                setMessage(null)
                selection.select(item._id)
              }}
            />
          ))}
        </div>
      ) : (
        !message && <p className={css.muted}>У вас пока нет шаблонов.</p>
      )}
      <p className={css.muted}>
        Шаблон задаёт текст, услуги, фото и видео. В редакторе {terms.genitive}{' '}
        укажите цены и варианты, опубликуйте предложение и отправьте клиенту
        ссылку.
      </p>
    </>
  )
  return (
    <CatalogWorkspace
      list={list}
      selection={selection}
      title="Шаблон предложения"
    >
      {message && selection.open && (
        <Notice tone={message.tone}>
          {message.text}{' '}
          <button type="button" onClick={load}>
            Повторить
          </button>
        </Notice>
      )}
      {active ? (
        <>
          <h2 className={css.title}>{active.name}</h2>
          <div className={css.box}>
            <CatalogRow
              name={
                active.status === 'archived'
                  ? 'Архивный шаблон'
                  : 'Активный шаблон'
              }
              description={`Услуг ${active.defaults?.servicesIds?.length || 0} · Медиа ${active.media?.length || 0}`}
              icon="send"
            />
          </div>
          {!!blocks.length && (
            <>
              <CatalogHeading>Содержание</CatalogHeading>
              <div className={css.group}>
                {blocks.map((block, index) => (
                  <CatalogRow
                    key={block.id || index}
                    icon="layers"
                    name={block.title || `Блок ${index + 1}`}
                  />
                ))}
              </div>
            </>
          )}
          <div className={css.bar}>
            <CatalogAction
              icon="edit"
              tone="primary"
              aria-label={`Редактировать шаблон «${active.name}»`}
              disabled={!modalsFunc?.proposalTemplate?.edit}
              onClick={() => modalsFunc.proposalTemplate.edit(active, load)}
            >
              Изменить
            </CatalogAction>
            <CatalogAction
              icon="trash"
              tone="danger"
              aria-label={`Удалить шаблон «${active.name}»`}
              disabled={Boolean(deletingId)}
              onClick={() => remove(active)}
            >
              Удалить
            </CatalogAction>
          </div>
          <div className={css.group}>
            <CatalogRow
              icon="work"
              name={`Выбрать ${terms.accusative}`}
              description="Открыть предложения в редакторе"
              onClick={() => {
                selection.back()
                setTab(1)
              }}
            />
          </div>
        </>
      ) : (
        !loading && <p className={css.muted}>Создайте шаблон предложения.</p>
      )}
    </CatalogWorkspace>
  )
}

export default ProposalTemplatesPanel
