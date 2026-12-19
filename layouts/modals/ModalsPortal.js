'use client'

import modalsAtom from '@state/atoms/modalsAtom'
import { useAtomValue } from 'jotai'
import { useEffect, useLayoutEffect, useRef } from 'react'
import Modal from './Modal'

// Один шаг истории на весь стек. Закрытие формы вместе с подтверждением,
// замена окна и открытие вложенного диалога не должны тратить шаги страницы.
function useModalHistory(hasModals, dismissRef) {
  const active = useRef(false)
  const marker = useRef(null)
  const releasing = useRef(false)

  const protect = () => {
    const { history, location } = window
    // Сохраняем состояние маршрутизатора и не меняем URL.
    history.pushState({ ...history.state, vedeloDialog: marker.current }, '', location.href)
  }

  useLayoutEffect(() => {
    active.current = hasModals
    if (releasing.current) return
    if (hasModals && !marker.current) {
      marker.current = window.location.href
      protect()
    } else if (!hasModals && marker.current) {
      if (window.history.state?.vedeloDialog === marker.current &&
          window.location.href === marker.current) {
        releasing.current = true
        window.history.back()
      }
      marker.current = null
    }
  }, [hasModals])

  useLayoutEffect(() => {
    const onPopState = () => {
      if (releasing.current) {
        releasing.current = false
        // Между history.back() и popstate могла открыться следующая форма.
        if (active.current) {
          marker.current = window.location.href
          protect()
        }
        return
      }
      if (!active.current || marker.current !== window.location.href) return
      // Пока форма не закрылась, «Назад» должна оставаться безопасной
      // даже при повторном нажатии, сохранении или отказе от выхода.
      protect()
      dismissRef.current?.()
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [dismissRef])
}

function ModalsPortal() {
  const modals = useAtomValue(modalsAtom)
  const dismissRef = useRef(null)
  const hasModals = modals.length > 0
  useModalHistory(hasModals, dismissRef)

  useEffect(() => {
    if (!hasModals) return

    // Блокируем pull-to-refresh даже при жесте из заголовка/футера.
    // Один замок на весь стек: закрытие вложенного окна не разблокирует фон.
    const properties = ['overflow', 'overscroll-behavior-y']
    const savedStyles = [document.documentElement, document.body].map(
      (element) => ({
        element,
        values: properties.map((property) => ({
          property,
          value: element.style.getPropertyValue(property),
          priority: element.style.getPropertyPriority(property),
        })),
      })
    )

    for (const { element } of savedStyles) {
      element.style.setProperty('overflow', 'hidden')
      element.style.setProperty('overscroll-behavior-y', 'none')
    }

    return () => {
      for (const { element, values } of savedStyles) {
        for (const { property, value, priority } of values) {
          if (value) element.style.setProperty(property, value, priority)
          else element.style.removeProperty(property)
        }
      }
    }
  }, [hasModals])

  return (
    <div className="fixed top-0 z-50 w-full">
      {modals.map((entry, index) => (
        <Modal
          {...entry.props}
          id={entry.id}
          key={'modal' + entry.id}
          entry={entry}
          dismissRef={index === modals.length - 1 ? dismissRef : null}
          active={index === modals.length - 1}
        />
      ))}
    </div>
  )
}

export default ModalsPortal
