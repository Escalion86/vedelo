'use client'

import { useLayoutEffect, useRef, useState } from 'react'
import Input from './Input'
import ClipboardActionButton from './ClipboardActionButton'
import useSnackbar from '@helpers/useSnackbar'

// Только поля интеграций: вставка проходит через тот же onChange, что и ввод.
export default function IntegrationInput({ pasteScope, ...props }) {
  const { label, ariaLabel, value, disabled, maxLength, type, onChange } = props
  const root = useRef(null)
  const revision = useRef(0)
  const pending = useRef(false)
  const [reading, setReading] = useState(false)
  const snackbar = useSnackbar()

  useLayoutEffect(() => {
    revision.current += 1
    pending.current = false
    setReading(false)
    const cancelOutside = (event) => {
      if (!root.current?.contains(event.target)) {
        revision.current += 1
        pending.current = false
        setReading(false)
      }
    }
    document.addEventListener('focusin', cancelOutside)
    return () => {
      revision.current += 1
      pending.current = false
      document.removeEventListener('focusin', cancelOutside)
    }
  }, [value, disabled, label, ariaLabel, maxLength, type, pasteScope])

  const paste = async () => {
    if (disabled || pending.current) return
    const request = ++revision.current
    pending.current = true
    setReading(true)
    const current = () => revision.current === request && root.current?.isConnected
    try {
      if (typeof navigator.clipboard?.readText !== 'function') {
        if (current()) snackbar.error('Вставка недоступна в этом браузере — введите значение вручную')
        return
      }
      const text = await navigator.clipboard.readText()
      if (!current()) return
      const normalized = String(text ?? '').trim()
      if (!normalized) {
        snackbar.error('Буфер обмена пуст')
        return
      }
      if (normalized.length > (maxLength || 4096) || /[\r\n\u2028\u2029]/.test(normalized)) {
        snackbar.error('Вставьте одно значение допустимой длины без переносов строк')
        return
      }
      onChange(normalized)
    } catch {
      if (current()) snackbar.error('Не удалось прочитать буфер обмена — разрешите доступ или введите значение вручную')
    } finally {
      if (current()) {
        pending.current = false
        setReading(false)
      }
    }
  }

  return (
    <Input
      {...props}
      ref={root}
      ariaLabel={ariaLabel || label}
      className={`min-w-0 ${props.className || ''}`}
      inputClassName={`min-w-0 ${props.inputClassName || ''}`}
      onChange={(next) => {
        revision.current += 1
        pending.current = false
        setReading(false)
        onChange(next)
      }}
      postfix={
        <ClipboardActionButton
          action="paste"
          large
          title={`Вставить ${label}`}
          disabled={disabled || reading}
          loading={reading}
          onClick={paste}
        />
      }
    />
  )
}
