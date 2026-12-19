import CabinetIcon from './CabinetIcon'
import styles from './ImportantNote.module.css'

// Высота превью вместе с отступом до контактов в виртуальном списке.
export const IMPORTANT_NOTE_ROW_HEIGHT = 50

export default function ImportantNote({ text, preview = false, onOpen, className = '' }) {
  const content = typeof text === 'string' ? text.trim() : ''
  if (!content) return null

  const Element = onOpen ? 'button' : 'span'
  return (
    <Element
      className={`${styles.note} ${preview ? styles.preview : styles.full} ${className}`}
      type={onOpen ? 'button' : undefined}
      onClick={onOpen}
    >
      <CabinetIcon name="pushpin" size={17} />
      <span className={styles.copy}>
        <span className={preview ? 'sr-only' : styles.label}>Важно </span>
        <span className={styles.text}>{content}</span>
      </span>
    </Element>
  )
}
