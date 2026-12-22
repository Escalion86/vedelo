'use client'

import { lazy, Suspense, useState } from 'react'
import AppButton from '@components/AppButton'
import Notice from '@components/Notice'

const messages = {
  section: {
    loading: 'Загрузка раздела…',
    error: 'Не удалось загрузить раздел.',
    retry: 'Повторить загрузку раздела',
  },
  modal: {
    loading: 'Загрузка окна…',
    error: 'Не удалось загрузить окно.',
    retry: 'Повторить загрузку окна',
  },
}

const LoadFailure = ({ loadKind, retryLoad }) => (
  <Notice tone="error" role="alert">
    <p>{messages[loadKind].error}</p>
    <AppButton
      type="button"
      variant="secondary"
      className="mt-3 cursor-pointer"
      aria-label={messages[loadKind].retry}
      onClick={retryLoad}
    >
      Повторить
    </AppButton>
  </Notice>
)

// Кэшируется только модуль, не данные формы. Отказ сбрасывает и запрос,
// и React.lazy: следующий вход или явный повтор создаёт новую попытку.
export function createDeferredResource(importer) {
  let pending
  let Component
  const load = () => {
    if (!pending) {
      pending = Promise.resolve().then(importer).catch((error) => {
        pending = undefined
        Component = undefined
        throw error
      })
    }
    return pending
  }
  return {
    load,
    getComponent() {
      if (!Component) {
        Component = lazy(() => load().then(
          (module) => ({
            default: function Loaded({ loadKind: _loadKind, retryLoad: _retryLoad, ...props }) {
              const Content = module.default
              return <Content {...props} />
            },
          }),
          // Перехватываем только отказ импорта, не ошибки рендера/хуков.
          () => ({ default: LoadFailure })
        ))
      }
      return Component
    },
  }
}

export function createDeferredView(resource, kind = 'section') {
  return function DeferredView(props) {
    const [Component, setComponent] = useState(() => resource.getComponent())
    return (
      <Suspense fallback={<div role="status">{messages[kind].loading}</div>}>
        <Component
          {...props}
          loadKind={kind}
          retryLoad={() => setComponent(() => resource.getComponent())}
        />
      </Suspense>
    )
  }
}
