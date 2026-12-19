// Подтверждения удаления и других операций передают собственный вопрос.
export default function confirmFunc({ title, text, onConfirm }) {
  if (title || text) return { title, text, onConfirm, compactConfirm: true }
  return {
    title: 'Несохранённые изменения',
    text: 'Если выйти сейчас, изменения в форме будут потеряны.',
    confirmButtonName: 'Выйти без сохранения',
    confirmButtonVariant: 'danger',
    declineButtonName: 'Продолжить редактирование',
    compactConfirm: true,
    focusDecline: true,
    onConfirm,
  }
}
