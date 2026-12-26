'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useAtomValue } from 'jotai'
import { modalsFuncAtom } from '@state/atoms'
import itemsFuncAtom from '@state/atoms/itemsFuncAtom'
import { usePersonalMutation, personalError } from '@helpers/usePersonalItems'
import { movePersonalItem } from '@helpers/personalItems.mjs'
import getPersonFullName from '@helpers/getPersonFullName'
import useSnackbar from '@helpers/useSnackbar'
import openPersonalItem, { openAgendaMove } from '@layouts/modals/modalsFunc/personalItemFunc'
import openLinkedEditor from '@layouts/modals/modalsFunc/eventAdditionalEventEditorModal'
import receiveDepositFunc from '@layouts/modals/modalsFunc/receiveDepositFunc'
import { useEventBoundaries } from '@helpers/useEventClock'
import { buildAgenda, dayStart } from './WorkAgendaData.mjs'

const changed = 'Запись изменилась. Откройте её заново и проверьте данные.'

export function useWorkAgenda({ events, personal, clients, transactions, now }) {
  const modals = useAtomValue(modalsFuncAtom)
  const items = useAtomValue(itemsFuncAtom)
  const toast = useSnackbar()
  const { mutateAsync } = usePersonalMutation()
  const [busy, setBusy] = useState('')
  const writing = useRef(false)
  useEventBoundaries(events, now)
  const latest = useRef(events)
  useEffect(() => { latest.current = events }, [events])

  const contacts = useMemo(() => new Map(clients.map(client => [String(client._id), {
    client, name: getPersonFullName(client, { fallback: client.phone || 'Клиент' }),
  }])), [clients])
  const data = useMemo(() => buildAgenda({ personal, events, contacts, transactions, now }),
    [personal, events, contacts, transactions, now])

  // Окно редактора может пережить фоновое обновление списка. Не перезаписываем соседние задачи.
  const current = row => {
    const event = latest.current.find(item => item._id === row.event._id)
    if (!event || event.status !== row.event.status) throw new Error(changed)
    return event
  }

  const write = async (event, patch) => {
    const saved = await items?.event?.set({ _id: event._id, ...patch }, false, true)
    if (!saved?._id) throw new Error('Не удалось сохранить изменения. Повторите попытку.')
  }

  const patchTask = async (row, fields) => {
    const event = current(row)
    const tasks = [...(event.additionalEvents ?? [])]
    const index = row.task._id ? tasks.findIndex(item => item?._id === row.task._id) : row.index
    if (!tasks[index] || JSON.stringify(tasks[index]) !== JSON.stringify(row.task)) throw new Error(changed)
    if (fields) tasks[index] = { ...tasks[index], ...fields }
    else tasks.splice(index, 1)
    await write(event, { additionalEvents: tasks })
  }

  const save = async (row, fields) => {
    if (row.personal) {
      try {
        await mutateAsync({ item: row.personal, fields, remove: !fields })
      } catch (reason) { throw new Error(personalError(reason)) }
    } else if (row.kind === 'deposit') {
      const event = current(row)
      if (!event.waitDeposit || event.depositDueAt !== row.date) throw new Error(changed)
      await write(event, fields)
    } else await patchTask(row, fields)
  }

  const cancelDeposit = async row => {
    if (writing.current || row.kind !== 'deposit') return false
    writing.current = true
    setBusy(row.key)
    try {
      if (current(row).depositExpectedAmount !== row.event.depositExpectedAmount) throw new Error(changed)
      await save(row, { waitDeposit: false, depositDueAt: null, depositExpectedAmount: null })
      toast.success('Ожидание задатка отменено')
      return true
    } catch (error) {
      toast.error(error.message)
      return false
    } finally { writing.current = false; setBusy('') }
  }

  const toggle = async row => {
    if (writing.current) return false
    if (row.kind === 'event' && !row.personal) return false
    writing.current = true
    setBusy(row.key)
    try {
      await save(row, row.personal
        ? { status: row.done ? 'open' : 'completed' }
        : { done: !row.done, doneAt: row.done ? null : new Date().toISOString() })
      toast.success(row.done ? 'Запись возвращена в работу' : 'Отмечено как выполненное')
      return true
    } catch (error) {
      toast.error(error.message)
      return false
    } finally { writing.current = false; setBusy('') }
  }

  const remove = row => modals.add({
    title: row.kind === 'event' ? 'Удалить событие?' : 'Удалить задачу?',
    text: row.title, confirmButtonName: 'Удалить', confirmButtonVariant: 'danger',
    closeButtonName: 'Отмена', declineButtonBgClassName: 'bg-transparent', waitForConfirm: true,
    onConfirm: async () => {
      try { await save(row, null); toast.success('Запись удалена') }
      catch (error) { toast.error(error.message); throw error }
    },
  })
  const edit = row => row.personal ? openPersonalItem(modals, { item: row.personal })
    : openLinkedEditor({
        modalsFunc: modals,
        index: row.index,
        sourceItem: row.task,
        parentEvent: row.event,
        clientName: row.name,
        onConfirm: next => patchTask(row, next),
      })

  const move = row => openAgendaMove(modals, row, async next => {
    const date = next.toISOString()
    const fields = row.kind === 'deposit' ? { depositDueAt: date }
      : !row.personal ? { date }
        : row.personal.startAt ? movePersonalItem(row.personal, next)
          : row.personal.remindAt ? { remindAt: date } : { startAt: date }
    await save(row, fields)
    toast.success('Срок перенесён')
  })

  const schedule = row => {
    const date = dayStart(now, 1)
    date.setHours(11)
    openLinkedEditor({
      modalsFunc: modals, title: 'Следующий контакт по заявке', requireScheduled: true,
      sourceItem: { title: 'Связаться с клиентом', date: date.toISOString() },
      introText: 'Выберите, что и когда нужно сделать. Задача сохранится в заявке.',
      onConfirm: async next => {
        const event = current(row)
        await write(event, { additionalEvents: [...(event.additionalEvents ?? []), next] })
      },
    })
  }
  const receive = row => row.kind === 'deposit'
    ? modals.add(receiveDepositFunc(row.event))
    : modals.transaction.add(row.event._id, { initialValues: { type: 'income', category: 'final_payment', amount: row.amount } })

  const create = (kind, date) => openPersonalItem(modals, { kind, initialDate: date })
  const view = row => modals.event.view(row.event._id)
  const locked = row => row.event && ['closed', 'canceled'].includes(row.event.status)
  return { ...data, contacts, modals, busy, toggle, edit, move, remove, receive, cancelDeposit, create, view, schedule, locked }
}
