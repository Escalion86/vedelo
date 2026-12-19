import { useCallback, useEffect, useRef } from 'react'
import useSnackbar from '@helpers/useSnackbar'

export const copyTextToClipboard = async (text) => {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }

  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.select()
  const copied = document.execCommand('copy')
  document.body.removeChild(textarea)
  if (!copied) throw new Error('Не удалось скопировать')
}

export const LONG_PRESS_COPY_MS = 500

/**
 * Долгое нажатие на кнопку контакта копирует номер или ссылку и показывает
 * уведомление. Возвращает обработчики для кнопки и обёртку для onClick,
 * которая гасит обычный клик после срабатывания копирования.
 */
export const useLongPressCopy = (payload) => {
  const snackbar = useSnackbar()
  const timerRef = useRef(null)
  const pointerTypeRef = useRef('mouse')
  const copiedRef = useRef(false)
  const resetRef = useRef(null)

  const cancelTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (resetRef.current) {
      clearTimeout(resetRef.current)
      resetRef.current = null
    }
  }, [])

  useEffect(() => cancelTimer, [cancelTimer])

  const copy = useCallback(async () => {
    if (!payload?.value) return
    copiedRef.current = true
    try {
      await copyTextToClipboard(payload.value)
      snackbar.success(payload.message || 'Скопировано')
    } catch {
      copiedRef.current = false
      snackbar.warning('Не удалось скопировать')
    }
  }, [payload, snackbar])

  const handlePointerUp = useCallback(() => {
    cancelTimer()
    if (copiedRef.current) {
      // Клик приходит сразу после pointerup — сбрасываем флаг следующим тиком.
      resetRef.current = setTimeout(() => {
        copiedRef.current = false
        resetRef.current = null
      }, 0)
    }
  }, [cancelTimer])

  const longPressProps = {
    onPointerDown: (event) => {
      pointerTypeRef.current = event.pointerType || 'mouse'
      if (!payload?.value) return
      if (event.pointerType === 'mouse' && event.button !== 0) return
      copiedRef.current = false
      cancelTimer()
      timerRef.current = setTimeout(() => {
        timerRef.current = null
        void copy()
      }, LONG_PRESS_COPY_MS)
    },
    onPointerUp: handlePointerUp,
    onPointerLeave: cancelTimer,
    onPointerCancel: cancelTimer,
    onContextMenu: (event) => {
      if (pointerTypeRef.current !== 'mouse' && payload?.value) {
        event.preventDefault()
      }
    },
  }

  const guardClick = (handler) => (event) => {
    if (copiedRef.current) {
      copiedRef.current = false
      event.preventDefault()
      event.stopPropagation()
      return
    }
    handler?.(event)
  }

  return { longPressProps, guardClick }
}
