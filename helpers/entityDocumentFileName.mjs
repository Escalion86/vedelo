// Восстанавливаем только целое Latin1-представление UTF-8 с несколькими
// кириллическими буквами. Одиночные неоднозначные «Ã©» и иностранные имена
// не угадываем; потерянные байты и смешанные кодировки оставляем как есть.
export const restoreEntityDocumentFileName = (value) => {
  const name = String(value ?? '')
  if (
    /[^\u0000-\u00ff]/.test(name) ||
    (name.match(/[\u00d0-\u00d3][\u0080-\u00bf]/g) || []).length < 2
  ) {
    return name
  }
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      Uint8Array.from(name, (character) => character.charCodeAt(0))
    )
  } catch {
    return name
  }
}