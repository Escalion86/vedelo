import { useState } from 'react'
import copyToClipboard from '@helpers/copyToClipboard'
import useSnackbar from '@helpers/useSnackbar'
import ClipboardActionButton from './ClipboardActionButton'
import InputWrapper from './InputWrapper'

export default function CopyField({ label, value, onChange, beforeCopy, copyLabel, help }) {
  const snackbar = useSnackbar()
  const [busy, setBusy] = useState(false)
  const copy = async () => {
    if (!value || busy) return
    setBusy(true)
    try {
      if (beforeCopy && !(await beforeCopy())) return
      await copyToClipboard(value)
      snackbar.success('Скопировано')
    } catch {
      snackbar.error('Не удалось скопировать. Выделите текст и скопируйте вручную.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <InputWrapper label={label} help={help} value={value} className="min-w-0" fullWidth noMargin paddingY={false}>
      <input
        type="text"
        className="mr-1 h-7 min-w-0 flex-1 bg-transparent px-1 text-black focus:outline-none"
        aria-label={label}
        readOnly={!onChange}
        autoComplete="off"
        spellCheck={false}
        value={value ?? ''}
        onChange={onChange ? event => onChange(event.target.value) : undefined}
      />
      <ClipboardActionButton
        action="copy"
        title={copyLabel || `Скопировать: ${label}`}
        disabled={busy || !value}
        loading={busy}
        onClick={copy}
      />
    </InputWrapper>
  )
}
