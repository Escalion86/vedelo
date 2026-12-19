import { useLayoutEffect, useRef, useState } from 'react'
import DropDown from '@components/DropDown'
import styles from './EventCard.module.css'

// Меряем целые подписи с разделителями и счётчик нужной разрядности.
// Размеры меняются при подгрузке шрифта и изменении ширины колонки.
export default function EventCardServices({ titles }) {
  const box = useRef(null)
  const measure = useRef(null)
  const [visible, setVisible] = useState(0)
  useLayoutEffect(() => {
    if (!titles.length) return
    const container = box.current
    const ruler = measure.current
    const fit = () => {
      const width = container.getBoundingClientRect().width
      const children = ruler.children
      let used = 0
      let count = 0
      for (let i = 0; i < titles.length; i++) {
        used += children[i].getBoundingClientRect().width
        if (used > width) break
        const remaining = titles.length - i - 1
        const reserve = remaining
          ? children[
              titles.length + String(remaining).length - 1
            ].getBoundingClientRect().width
          : 0
        if (used + reserve <= width) count = i + 1
      }
      setVisible(count)
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(container)
    observer.observe(ruler)
    return () => observer.disconnect()
  }, [titles])

  if (!titles.length)
    return <div className={styles.services}>Услуга не указана</div>
  const hidden = titles.length - visible
  const service = (title, i) => (
    <span key={i} className={styles.service}>
      {title}
    </span>
  )
  return (
    <div
      className={styles.services}
      ref={box}
      onClick={(event) => {
        if (event.target.closest('[data-prevent-parent-click]'))
          event.stopPropagation()
      }}
    >
      <div className={styles.ruler} aria-hidden="true" ref={measure}>
        {titles.map(service)}
        {Array.from({ length: String(titles.length).length }, (_, i) => (
          <span key={i}>
            <span className={styles.count}>+{10 ** i}</span>
          </span>
        ))}
      </div>
      {titles.slice(0, visible).map(service)}
      {hidden > 0 && (
        <DropDown
          renderInPortal
          placement="right"
          menuClassName={styles.serviceMenu}
          trigger={
            <button
              type="button"
              className={styles.count}
              aria-label={`Все услуги, скрыто ${hidden} из ${titles.length}`}
            >
              +{hidden}
            </button>
          }
        >
          <ul>
            {titles.map((title, i) => (
              <li key={i}>{title}</li>
            ))}
          </ul>
        </DropDown>
      )}
    </div>
  )
}
