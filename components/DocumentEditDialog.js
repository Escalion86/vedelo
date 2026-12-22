'use client'

import { useEffect, useRef, useState } from 'react'
import ComboBox from '@components/ComboBox'
import DocumentFilePicker from '@components/DocumentFilePicker'
import DocumentLinkInput from '@components/DocumentLinkInput'
import Input from '@components/Input'
import Notice from '@components/Notice'
import {
  DOCUMENT_TYPE_OPTIONS,
  getDocumentDefaultTitle,
  getDocumentTitleAfterTypeChange,
} from '@helpers/documentTypes'
import ReceiptPaymentPicker from '@components/ReceiptPaymentPicker'

export default function DocumentEditDialog({
  document,
  canReplaceFile = false,
  eventId,
  onOpenPayment,
  onSave,
  closeModal,
  setOnConfirmFunc,
  setDisableConfirm,
}) {
  const [type, setType] = useState(document.type || 'other')
  const [title, setTitle] = useState(
    document.title ||
      getDocumentDefaultTitle(document.type, document.customTypeName)
  )
  const [customTypeName, setCustomTypeName] = useState(
    document.customTypeName || ''
  )
  const [url, setUrl] = useState(document.url || '')
  const [transactionId, setTransactionId] = useState(
    document.transactionId || ''
  )
  const [replacement, setReplacement] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const confirmRef = useRef(null)
  const inFlight = useRef(false)

  useEffect(() => {
    confirmRef.current = async () => {
      if (inFlight.current) return
      inFlight.current = true
      setBusy(true)
      setError('')
      try {
        const nextTitle = title.trim()
        if (!nextTitle) throw new Error('Укажите название документа')
        let nextUrl = url.trim()
        if (document.url) {
          try {
            nextUrl = new URL(nextUrl).toString()
          } catch {
            throw new Error('Введите полную ссылку https://…')
          }
          if (!['https:', 'http:'].includes(new URL(nextUrl).protocol)) {
            throw new Error('Допустимы только ссылки HTTP/HTTPS')
          }
        }
        if (replacement && !replacement.size) throw new Error('Нельзя загрузить пустой файл')
        if (replacement?.size > 5 * 1024 * 1024) throw new Error('Файл не должен превышать 5 МБ')
        await onSave({
          type,
          title: nextTitle,
          customTypeName: type === 'other' ? customTypeName.trim() : '',
          url: nextUrl,
          transactionId: type === 'receipt' ? transactionId : '',
        }, replacement)
        closeModal()
      } catch (reason) {
        setError(reason?.message || 'Не удалось изменить документ')
      } finally {
        setBusy(false)
        inFlight.current = false
      }
    }
  }, [
    type,
    title,
    customTypeName,
    url,
    transactionId,
    document.url,
    replacement,
    onSave,
    closeModal,
  ])

  useEffect(() => {
    setOnConfirmFunc(() => confirmRef.current?.())
  }, [setOnConfirmFunc])

  useEffect(() => {
    setDisableConfirm(busy)
  }, [busy, setDisableConfirm])

  return (
    <div className="document-edit-dialog flex flex-col gap-3">
      {error ? <Notice tone="error">{error}</Notice> : null}
      <ComboBox
        label="Тип документа"
        items={DOCUMENT_TYPE_OPTIONS}
        value={type}
        onChange={(value) => {
          const nextType = value || 'other'
          setTitle((currentTitle) =>
            getDocumentTitleAfterTypeChange({
              title: currentTitle,
              previousType: type,
              nextType,
              previousCustomTypeName: customTypeName,
              nextCustomTypeName: customTypeName,
            })
          )
          setType(nextType)
          setError('')
        }}
        noMargin
        fullWidth
      />
      <Input
        label="Название"
        value={title}
        onChange={setTitle}
        noMargin
        fullWidth
      />
      {type === 'other' ? (
        <Input
          label="Название типа"
          value={customTypeName}
          onChange={(value) => {
            setTitle((currentTitle) =>
              getDocumentTitleAfterTypeChange({
                title: currentTitle,
                previousType: type,
                nextType: type,
                previousCustomTypeName: customTypeName,
                nextCustomTypeName: value,
              })
            )
            setCustomTypeName(value)
          }}
          noMargin
          fullWidth
        />
      ) : null}
      {canReplaceFile && !document.url && document.file?.storageKey && (
        <DocumentFilePicker
          current={document.file.name}
          file={replacement}
          disabled={busy}
          onChange={(value) => { setReplacement(value); setError('') }}
        />
      )}
      {document.url ? <DocumentLinkInput value={url} onChange={setUrl} /> : null}
      {type === 'receipt' && eventId ? (
        <ReceiptPaymentPicker
          eventId={eventId}
          value={transactionId}
          onChange={setTransactionId}
          onOpenPayment={onOpenPayment}
          disabled={busy}
        />
      ) : null}
    </div>
  )
}