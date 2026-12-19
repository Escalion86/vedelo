export const IMPORTANT_NOTE_MAX_LENGTH = 500
export const IMPORTANT_NOTE_ERROR =
  `Важная заметка должна быть текстом до ${IMPORTANT_NOTE_MAX_LENGTH} символов.`

// null означает ошибку ввода. Очищаем заметку только пустой строкой.
export const normalizeImportantNote = (value = '') => {
  if (typeof value !== 'string') return null
  const note = value.trim()
  return note.length <= IMPORTANT_NOTE_MAX_LENGTH ? note : null
}

// lean() не заполняет значения по умолчанию у записей, созданных до добавления поля.
export const withEventImportantNote = (event) =>
  event.importantNote == null ? { ...event, importantNote: '' } : event
