import { useId, useRef } from 'react'
import AppButton from '@components/AppButton'

export default function DocumentFilePicker({ current, file, onChange, disabled }) {
  const id = useId()
  const input = useRef(null)
  const label = current || file ? 'Заменить файл' : 'Выбрать файл'
  return (
    <div className="min-w-0 space-y-2 text-sm">
      <div id={id} className="text-(--cabinet-muted)">Файл до 5 МБ</div>
      {current && <div className="[overflow-wrap:anywhere]">Текущий файл: {current}</div>}
      <input
        ref={input}
        hidden
        type="file"
        aria-label={label}
        disabled={disabled}
        accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.jpg,.jpeg,.png,.webp"
        onChange={(event) => {
          const selected = event.target.files?.[0]
          if (selected) onChange(selected)
          event.target.value = ''
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <AppButton variant="secondary" disabled={disabled} aria-describedby={id} onClick={() => input.current?.click()}>
          {label}
        </AppButton>
        {file && <AppButton variant="secondary" disabled={disabled} onClick={() => onChange(null)}>
          {current ? 'Отменить замену' : 'Убрать файл'}
        </AppButton>}
      </div>
      <div aria-live="polite" className="[overflow-wrap:anywhere]">
        {file && <span>{current ? 'Новый файл: ' : ''}{file.name}</span>}
        {file && !file.size && <p role="alert">Файл пуст. Выберите другой.</p>}
        {file && file.size > 5 * 1024 * 1024 && <p role="alert">Выберите файл не больше 5 МБ.</p>}
      </div>
    </div>
  )
}
