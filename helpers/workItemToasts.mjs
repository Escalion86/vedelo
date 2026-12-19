import { resolveWorkItemTerminology } from './workItemTerminology.mjs'

export function workItemToasts(settings) {
  const { mode, labelCapitalized, accusative } = resolveWorkItemTerminology(settings)
  const result = (order, event, verb) => ({
    success: `${labelCapitalized} ${mode === 'orders' ? order : event}`,
    error: `Не удалось ${verb} ${accusative}`,
  })
  return {
    add: result('создан', 'создано', 'создать'),
    update: result('сохранён', 'сохранено', 'сохранить'),
    delete: result('удалён', 'удалено', 'удалить'),
    cancel: result('отменён', 'отменено', 'отменить'),
    close: result('закрыт', 'закрыто', 'закрыть'),
    activate: result('активирован', 'активировано', 'активировать'),
  }
}
