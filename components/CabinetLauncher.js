'use client'

import { useEffect, useId, useRef } from 'react'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import CabinetIcon from './CabinetIcon'
import styles from './CabinetLauncher.module.css'

const quickMethods = [
  ['voice', 'voice', 'Голосом'],
  ['photo', 'photo', 'По фото'],
  ['text', 'words', 'Текстом'],
]
const paymentMethods = [
  ['income', 'cashin', 'Доход'],
  ['expense', 'cashout', 'Расход'],
]
const personalMethods = [
  ['personal-task', 'task', 'Задача'],
  ['personal-event', 'date', 'Событие'],
]

export default function CabinetLauncher({
  items,
  anchor,
  mobile,
  onClose,
  date,
  tasksFirst,
  paymentsFirst,
}) {
  const panel = useRef(null)
  const descriptions = useId()
  const terms = useWorkItemTerminology()
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  }, [onClose])
  useEffect(() => {
    const trigger = anchor.current
    const node = panel.current
    const move = () => {
      if (!mobile && trigger) {
        const rect = trigger.getBoundingClientRect()
        node.style.left =
          Math.min(rect.right + 18, window.innerWidth - node.offsetWidth - 12) +
          'px'
        node.style.top =
          Math.max(
            12,
            Math.min(rect.top, window.innerHeight - node.offsetHeight - 12)
          ) + 'px'
      }
    }
    const buttons = () =>
      Array.from(node.querySelectorAll('button:not(:disabled)'))
    const key = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        closeRef.current()
        trigger?.focus({ preventScroll: true })
      }
      if (!['ArrowDown', 'ArrowUp', 'Tab', 'Home', 'End'].includes(e.key))
        return
      const options = buttons()
      if (!options.length) return
      e.preventDefault()
      const i = options.indexOf(document.activeElement)
      const delta =
        e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey) ? -1 : 1
      options[
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? options.length - 1
            : (i + delta + options.length) % options.length
      ].focus()
    }
    move()
    buttons()[0]?.focus({ preventScroll: true })
    document.addEventListener('keydown', key)
    window.addEventListener('resize', move)
    return () => {
      document.removeEventListener('keydown', key)
      window.removeEventListener('resize', move)
    }
  }, [anchor, mobile])

  const index = new Map(items.map((item) => [item.key, item]))
  const run = (item) => {
    onClose()
    item.onClick()
  }
  const main = (key, icon, label, subtitle) => {
    const item = index.get(key)
    return (
      item && (
        <button
          type="button"
          className={styles.main}
          aria-label={label}
          aria-describedby={descriptions + key}
          onClick={() => run(item)}
        >
          <span className={styles.key}>
            <CabinetIcon name={icon} size={22} />
          </span>
          <span className={styles.copy}>
            <strong>{label}</strong>
            <small id={descriptions + key}>{subtitle}</small>
          </span>
          <CabinetIcon name="next" size={15} />
        </button>
      )
    )
  }
  const choices = (title, methods, ai = false) => {
    const visible = methods.filter(([key]) => index.has(key))
    return (
      visible.length > 0 && (
        <section role="group" aria-label={title} className={styles.group}>
          <h3>
            {title}
            {ai && (
              <span>
                <CabinetIcon name="sparks" size={13} />
                ИИ
              </span>
            )}
          </h3>
          <div className={ai ? styles.triple : styles.pair}>
            {visible.map(([key, icon, label]) => {
              const item = index.get(key)
              return (
                <button
                  type="button"
                  key={key}
                  title={item.label}
                  aria-label={
                    ai
                      ? item.label + ' ИИ'
                      : item.group === 'personal'
                        ? item.label
                        : label
                  }
                  onClick={() => run(item)}
                >
                  <CabinetIcon
                    name={icon}
                    size={ai ? 22 : 20}
                    data-action={key}
                  />
                  {label}
                </button>
              )
            })}
          </div>
        </section>
      )
    )
  }
  const payments = choices('Транзакции', paymentMethods)
  const day =
    date &&
    new Date(date + 'T12:00:00').toLocaleDateString('ru-RU', {
      day: 'numeric',
      month: 'long',
    })
  return (
    <div
      className={styles.layer}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose()
          anchor.current?.focus()
        }
      }}
    >
      <div
        ref={panel}
        className={styles.panel + ' mobile-bottomnav-create-menu'}
        role="dialog"
        aria-label="Создать запись"
      >
        {paymentsFirst && payments}
        {tasksFirst && choices('Задачи и события', personalMethods)}
        <div role="group" aria-label={'Заявка или ' + terms.accusative}>
          {main(
            'request',
            'note',
            'Заявка',
            day ? day + ' · Дату можно убрать' : 'Дату можно уточнить позже'
          )}
          {main(
            'confirmed-work',
            'work',
            terms.labelCapitalized,
            day || 'Дата уже согласована'
          )}
        </div>
        {choices('Быстрый ввод', quickMethods, true)}
        {!tasksFirst && choices('Задачи и события', personalMethods)}
        {!paymentsFirst && payments}
      </div>
    </div>
  )
}
