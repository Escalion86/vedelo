'use client'

import { useLayoutEffect, useState } from 'react'
import { createDeferredResource, createDeferredView } from '../deferred/createDeferredView'

const resource = createDeferredResource(() => import('./modalsFunc/newsFunc').then((module) => ({
  default: function LoadedNewsModal({ newsArgs, ...props }) {
    // Фабрика создаёт тип Children. Он должен жить всё время открытия,
    // а не создаваться повторно при обновлении состояния родительского Modal.
    const [description] = useState(() => module.default(...newsArgs))
    const Content = description.Children
    return <Content {...props} />
  },
})))
const View = createDeferredView(resource, 'modal')

export default function deferredNewsFunc(newsItem = null, onSaved = null) {
  const newsArgs = [newsItem, onSaved]
  return {
    title: newsItem?._id ? 'Редактирование новости' : 'Новая новость',
    confirmButtonName: 'Сохранить',
    // Нет onConfirm: футер не предлагает сохранение до регистрации
    // настоящего обработчика формой, в том числе при отказе загрузки.
    Children: function DeferredNewsModal(props) {
      const { setDisableConfirm } = props
      useLayoutEffect(() => {
        setDisableConfirm(true)
      }, [setDisableConfirm])
      return <View {...props} newsArgs={newsArgs} />
    },
  }
}
