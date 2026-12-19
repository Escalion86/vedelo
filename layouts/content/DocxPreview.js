'use client'

import { useEffect, useState } from 'react'
import { useEventsQuery } from '@helpers/useEventsQuery'
import { useClientsQuery } from '@helpers/useClientsQuery'
import { useServicesQuery } from '@helpers/useEntityQueries'
import { getContractTemplateVariablesMap } from '@helpers/generateContractTemplate'
import { getActTemplateVariablesMap } from '@helpers/generateActTemplate'
import {
  toDocxtemplaterData,
  toDocxTemplateKey,
} from '@helpers/exportDocxFromTemplate'
import getPersonFullName from '@helpers/getPersonFullName'
import Notice from '@components/Notice'
import { CatalogAction } from './CatalogWorkspace'
import css from './CatalogWorkspace.module.css'

const MAX_XML = 2 * 1024 * 1024

// Читаем единственный текстовый файл. Не извлекаем изображения, внешние связи
// или вложения и не доверяем заявленному объёму распакованного архива.
async function documentText(base64) {
  if (!base64 || base64.length > 7 * 1024 * 1024) throw Error()
  const file = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
  const view = new DataView(file.buffer)
  const word = (offset) => view.getUint16(offset, true)
  const dword = (offset) => view.getUint32(offset, true)
  let end = file.length - 22
  const limit = Math.max(0, end - 65535)
  while (end >= limit && dword(end) !== 0x06054b50) end--
  if (end < limit || word(end + 10) > 2048) throw Error()
  let entry = dword(end + 16)
  const decoder = new TextDecoder('utf-8', { fatal: true })
  for (let n = 0; n < word(end + 10); n++) {
    if (entry >= end || dword(entry) !== 0x02014b50) throw Error()
    const length = word(entry + 28)
    const start = entry + 46
    const next = start + length + word(entry + 30) + word(entry + 32)
    if (
      length === 17 &&
      decoder.decode(file.subarray(start, start + length)) ===
        'word/document.xml'
    ) {
      const offset = dword(entry + 42)
      const method = word(entry + 10)
      const packed = dword(entry + 20)
      const size = dword(entry + 24)
      if (
        word(entry + 8) & 1 ||
        size > MAX_XML ||
        dword(offset) !== 0x04034b50 ||
        ![0, 8].includes(method)
      )
        throw Error()
      const from = offset + 30 + word(offset + 26) + word(offset + 28)
      if (from + packed > dword(end + 16)) throw Error()
      let stream = new Blob([file.subarray(from, from + packed)]).stream()
      if (method === 8)
        stream = stream.pipeThrough(new DecompressionStream('deflate-raw'))
      const reader = stream.getReader()
      const bytes = new Uint8Array(size)
      let used = 0
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (used + value.byteLength > size) {
          await reader.cancel()
          throw Error()
        }
        bytes.set(value, used)
        used += value.byteLength
      }
      if (used !== size) throw Error()
      const xml = decoder.decode(bytes)
      if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error()
      const doc = new DOMParser().parseFromString(xml, 'application/xml')
      if (
        doc.documentElement.localName !== 'document' ||
        doc.querySelector('parsererror')
      )
        throw Error()
      const parts = []
      for (const node of doc.getElementsByTagName('*')) {
        if (node.localName === 'p' || node.localName === 'br') parts.push('\n')
        if (node.localName === 't' && !node.childElementCount)
          parts.push(node.textContent)
      }
      const text = parts.join('').trim()
      if (!text) throw Error()
      return text
    }
    entry = next
  }
  throw Error()
}

function fillSample(text, data) {
  let remaining = 128 * 1024
  return text.replace(/\{([^{}\n]{1,120})\}/g, (tag, key) => {
    const field = toDocxTemplateKey(key)
    if (!Object.hasOwn(data, field)) return tag
    const value = String(data[field])
    if (value.length > remaining) return tag
    remaining -= value.length
    return value
  })
}

function Example({ template, user, settings, terms, text }) {
  const [id, setId] = useState('')
  const events = useEventsQuery({ scope: 'all' })
  const clients = useClientsQuery()
  const services = useServicesQuery()
  const records = events.data?.data || []
  const people = new Map((clients.data || []).map((item) => [item._id, item]))
  const event = records.find((item) => item._id === id)
  const variables =
    template.type === 'act'
      ? getActTemplateVariablesMap
      : getContractTemplateVariablesMap
  const data = event
    ? toDocxtemplaterData(
        variables({
          event,
          client: people.get(event.clientId),
          siteSettings: settings,
          performerName: getPersonFullName(user),
          serviceTitles: (event.servicesIds || [])
            .map((sid) => services.data?.find((s) => s._id === sid)?.title)
            .filter(Boolean),
        })
      )
    : {}
  const filled = fillSample(text, data)
  return (
    <>
      <label className={css.muted}>
        Данные для примера
        <select
          className={css.example}
          value={id}
          onChange={(e) => setId(e.target.value)}
        >
          <option value="">Без подстановки</option>
          {records.map((row) => (
            <option key={row._id} value={row._id}>
              {[
                row.eventType || terms.labelCapitalized,
                getPersonFullName(people.get(row.clientId), {
                  fallback: 'Без клиента',
                }),
                row.eventDate
                  ? new Date(row.eventDate).toLocaleDateString('ru-RU')
                  : 'Без даты',
              ].join(' · ')}
            </option>
          ))}
        </select>
      </label>
      {events.isError || clients.isError || services.isError ? (
        <Notice tone="warning">
          Не удалось загрузить все данные для примера.
        </Notice>
      ) : null}
      <article
        tabIndex={0}
        aria-label="Текст документа"
        className={css.preview}
      >
        {filled}
      </article>
    </>
  )
}

function Content(props) {
  const [text, setText] = useState(null)
  const [useExample, setUseExample] = useState(false)
  const source = props.template.templateBase64
  useEffect(() => {
    let current = true
    documentText(source).then(
      (value) => {
        if (current) setText(value)
      },
      () => {
        if (current) setText('')
      }
    )
    return () => {
      current = false
    }
  }, [source])
  if (text === null) return <p role="status">Читаем шаблон…</p>
  if (!text)
    return (
      <Notice tone="warning">
        Не удалось показать текст. Скачайте шаблон и откройте его в Word.
      </Notice>
    )
  return (
    <div className={css.stack}>
      <p className={css.muted}>
        Текст без оформления Word. Если значение неизвестно, в примере останется
        поле шаблона или прочерк.
      </p>
      {useExample ? (
        <Example {...props} text={text} />
      ) : (
        <>
          {['contract', 'act'].includes(props.template.type) && (
            <CatalogAction icon="work" onClick={() => setUseExample(true)}>
              Данные для примера
            </CatalogAction>
          )}
          <article
            tabIndex={0}
            aria-label="Текст документа"
            className={css.preview}
          >
            {text}
          </article>
        </>
      )}
    </div>
  )
}
export default function DocxPreview(props) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <CatalogAction
        icon="document"
        tone="soft"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? 'Скрыть образец' : 'Предпросмотр'}
      </CatalogAction>
      {open && <Content {...props} />}
    </>
  )
}
