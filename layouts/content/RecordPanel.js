'use client'

import { createElement, useEffect, useMemo, useRef, useState } from 'react'
import styles from './CardList.module.css'

// Боковая навигация меняет ширину рабочей области без изменения окна.
export function useRecordPane(records, enabled = true) {
  const ref = useRef(null)
  const [width, setWidth] = useState(0)
  const [chosenId, setChosenId] = useState(null)
  useEffect(() => {
    const element = ref.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.floor(entry.contentRect.width))
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const split = width >= 688 && enabled
  const selectedId = split
    ? (records.find((record) => record._id === chosenId)?._id ??
      records[0]?._id)
    : undefined
  return {
    ref,
    split,
    wideList: width >= 1100 && enabled,
    selectedId,
    select: setChosenId,
  }
}

export function RecordHeading({ title, count, label }) {
  return (
    <div className={styles.heading}>
      <h1>{title}</h1>
      <output aria-label={label}>{count}</output>
    </div>
  )
}

// Модальный просмотр и панель используют одни и те же запросы, права и действия.
// Повторный рендер списка не должен сбрасывать текущую вкладку и прокрутку.
export default function RecordPanel({ id, factory, label, empty, viewProps }) {
  const view = useMemo(
    () => id && factory(id, { embedded: true }).Children,
    [factory, id]
  )
  return (
    <aside key={id} className={styles.panel} aria-label={label}>
      {view ? (
        createElement(view, { ...viewProps, embedded: true })
      ) : (
        <div className={styles.emptyPanel}>{empty}</div>
      )}
    </aside>
  )
}
