import { useEffect, useRef } from 'react'
import CabinetIcon from './CabinetIcon'
import Input from './Input'
import styles from './CardListSearch.module.css'

export default function CardListSearch({
  label,
  placeholder,
  value,
  onChange,
  children,
  focusOnOpen = false,
}) {
  const box = useRef(null)
  useEffect(() => {
    if (focusOnOpen) box.current?.querySelector('input')?.focus()
  }, [focusOnOpen])
  return (
    <div className={styles.search} ref={box} role="search" aria-label={label}>
      <CabinetIcon name="search" size={18} />
      <Input
        ariaLabel={label}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        className={styles.field}
        inputClassName="min-w-0 w-full"
        noBorder
        noMargin
        paddingX={false}
      />
      {value && (
        <button
          type="button"
          aria-label="Очистить поиск"
          onClick={() => {
            onChange('')
            box.current?.querySelector('input')?.focus()
          }}
        >
          <CabinetIcon name="close" size={16} />
        </button>
      )}
      {children}
    </div>
  )
}
