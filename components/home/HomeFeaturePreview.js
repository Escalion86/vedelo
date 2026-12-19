'use client'

import { useState } from 'react'
import CabinetIcon from '@components/CabinetIcon'
import styles from './HomeFeaturePreview.module.css'

// Только учебные данные. Для примеров на главной не нужны сессия или запросы в CRM.
const job = {
  customer: 'Анна Волкова',
  title: 'Свадьба',
  service: 'Ведение свадьбы',
  task: 'Согласовать программу',
  price: 25000,
  payment: 10000,
}
const money = (value) => value.toLocaleString('ru-RU') + '\u00a0₽'

function Order() {
  return (
    <div className={styles.order}>
      <div className={styles.row}>
        <strong>{job.title}</strong>
        <CabinetIcon name="dots" />
      </div>
      <div className={styles.muted}>{job.service}</div>
      <div className={styles.details}>
        <div className={styles.date}>
          <div>ср <b>14</b></div>
          <strong>июл</strong>
          <div>15:00</div>
        </div>
        <div className={styles.reminder}>
          <b>9 июл, 12:00</b>
          <div>{job.task}</div>
        </div>
        <div className={styles.cost}>
          <div className={styles.muted}>В работе</div>
          <b className={styles.received}>{money(job.payment)}</b>
          <b>из {money(job.price)}</b>
        </div>
      </div>
      <div className={styles.row}>
        <span>{job.customer}</span>
        <div className={styles.channels}>
          {['phone', 'whatsapp', 'send', 'max'].map((name) => (
            <span key={name}><CabinetIcon name={name} size={16} /></span>
          ))}
        </div>
      </div>
    </div>
  )
}

function Contact() {
  return (
    <div className={styles.contact}>
      <div className={styles.row}>
        <strong>{job.task}</strong>
        <span className={styles.deadline}>
          <CabinetIcon name="clock" size={16} /> Сегодня, 12:00
        </span>
      </div>
      <div className={styles.source}>
        {job.customer} · {job.title}
        <span><CabinetIcon name="date" size={16} />14 июл</span>
      </div>
      <div className={styles.muted}>Уточнить время первого танца</div>
    </div>
  )
}

function Payment() {
  return (
    <div className={styles.payment}>
      <div className={styles.totals}>
        <span>Стоимость<b>{money(job.price)}</b></span>
        <span>Получено<b className={styles.received}>{money(job.payment)}</b></span>
        <span>Осталось<b>{money(job.price - job.payment)}</b></span>
      </div>
      <div className={styles.track}>
        <div style={{ width: (100 * job.payment) / job.price + '%' }} />
      </div>
      <div className={styles.row}>
        <span className={styles.muted}>Ожидаемая прибыль</span>
        <b className={styles.received}>{money(job.price)}</b>
      </div>
    </div>
  )
}

const examples = [
  {
    label: 'Заказ',
    title: 'Заявка на свадьбу',
    text: 'Анна выбрала 14 июля. В карточке уже есть дата, услуга, сумма и способы связи.',
    description: `Ведение свадьбы стоит ${money(job.price)}. Написать Анне можно прямо из карточки.`,
    Preview: Order,
  },
  {
    label: 'Контакт',
    title: 'Следующий контакт',
    text: 'Запланируйте разговор с Анной, чтобы согласовать программу.',
    description: 'Позвонить нужно сегодня в 12:00. Рядом с задачей в «Важном» видна дата самой свадьбы.',
    Preview: Contact,
  },
  {
    label: 'Оплата',
    title: 'Оплата и остаток',
    text: 'Запишите задаток и проверьте, сколько осталось получить.',
    description: `Анна внесла ${money(job.payment)} из ${money(job.price)}. Осталось получить ${money(job.price - job.payment)}.`,
    Preview: Payment,
  },
]

export default function HomeFeaturePreview() {
  const [selected, setSelected] = useState(0)
  const [dark, setDark] = useState(false)
  const { Preview, description } = examples[selected]
  return (
    <div className={styles.layout}>
      <div className={styles.choices} role="group" aria-label="Этапы работы с заказом">
        {examples.map((item, index) => (
          <button
            key={item.label}
            type="button"
            aria-pressed={selected === index}
            aria-controls="home-product-proof"
            onClick={() => setSelected(index)}
          >
            <span className={styles.number} aria-hidden="true">0{index + 1}</span>
            <span className={styles.full}>
              <strong>{item.title}</strong>
              <span>{item.text}</span>
            </span>
            <span className={styles.short}>{item.label}</span>
            <CabinetIcon name="arrow" />
          </button>
        ))}
      </div>
      <div
        id="home-product-proof"
        className={`${styles.proof} ${dark ? 'cabinet-example-dark' : 'cabinet-example-light'}`}
      >
        <div className={styles.head}>
          Учебный пример
          <button type="button" onClick={() => setDark(!dark)}>
            <CabinetIcon name={dark ? 'sun' : 'moon'} size={18} />
            {dark ? 'Светлая тема' : 'Тёмная тема'}
          </button>
        </div>
        <div className={styles.frame}>
          <Preview />
        </div>
        <p className={styles.caption} aria-live="polite" aria-atomic="true">
          {description}
        </p>
      </div>
    </div>
  )
}
