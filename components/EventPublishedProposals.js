'use client'

import { useRef, useState } from 'react'
import { useAtomValue } from 'jotai'
import { useQueryClient } from '@tanstack/react-query'
import { modalsFuncAtom } from '@state/atoms'
import dynamic from 'next/dynamic'
import IconActionButton from '@components/IconActionButton'
import { faPencilAlt } from '@fortawesome/free-solid-svg-icons/faPencilAlt'
import ProposalStatusChip from '@components/ProposalStatusChip'
import {
  getProposalStatus,
  isProposalExpired,
} from '@helpers/proposalStatus.mjs'
import SurfaceCard from '@components/SurfaceCard'
import AppButton from '@components/AppButton'
import Notice from '@components/Notice'
import { cacheEventProposal, useEventProposalsQuery } from '@helpers/useEventProposalsQuery'
import { apiJson } from '@helpers/apiClient'
import { formatMoney } from '@helpers/formatMoney'
import useSnackbar from '@helpers/useSnackbar'
import openProposalExpiryDateModal from '@layouts/modals/modalsFunc/proposalExpiryDateFunc'

const EventProposalsSection = dynamic(
  () => import('@components/EventProposalsSection'),
  { ssr: false }
)

export default function EventPublishedProposals({
  eventId,
  readOnly = false,
  includeAll = false,
}) {
  const {
    data = [],
    isPending,
    isError,
    refetch,
  } = useEventProposalsQuery(eventId)
  const [openingId, setOpeningId] = useState(null)
  const [actingId, setActingId] = useState(null)
  const editingInFlight = useRef(false)
  const expiryInFlight = useRef(false)
  const queryClient = useQueryClient()
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const snackbar = useSnackbar()
  const busy = Boolean(openingId || actingId)
  const visible = includeAll
    ? data
    : data.filter((item) => ['published', 'expired'].includes(item.status))

  const edit = async (proposal) => {
    if (editingInFlight.current || busy) return
    editingInFlight.current = true
    setOpeningId(proposal._id)
    try {
      const body = await apiJson(`/api/proposals/${proposal._id}`, {
        cache: 'no-store',
      })
      if (!body.data) throw new Error('missing_proposal')
      modalsFunc.add({
        title: 'Редактор коммерческого предложения',
        declineButtonBgClassName: 'bg-general',
        closeButtonName: 'Закрыть',
        declineButtonName: 'Закрыть',
        Children: EventProposalsSection,
        childrenProps: { eventId, initialProposal: body.data },
      })
    } catch {
      snackbar.error('Не удалось открыть предложение')
    } finally {
      editingInFlight.current = false
      setOpeningId(null)
    }
  }

  const editTerm = (proposal) => {
    if (readOnly || busy || expiryInFlight.current) return
    if (!['published', 'expired'].includes(proposal.status)) return
    expiryInFlight.current = true
    setActingId(proposal._id)
    openProposalExpiryDateModal({
      modalsFunc,
      mode: 'edit',
      title: proposal.title,
      currentValidUntil: proposal.validUntil,
      onClose: () => {
        expiryInFlight.current = false
        setActingId(null)
      },
      onConfirm: async (validUntil) => {
        const { data: current } = await apiJson(`/api/proposals/${proposal._id}`, {
          cache: 'no-store',
        })
        if (!current || !['published', 'expired'].includes(current.status))
          throw new Error('Предложение уже недоступно для изменения срока. Обновите список.')
        const { data: updated } = await apiJson(`/api/proposals/${proposal._id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            contentRevision: current.contentRevision || 0,
            validUntil,
          }),
        })
        if (!updated)
          throw new Error('Не удалось изменить срок. Попробуйте ещё раз.')
        await cacheEventProposal(queryClient, eventId, updated)
        if (updated.status !== 'published') throw new Error('Выберите будущую дату.')
        snackbar.success('Срок действия КП изменён')
      },
    })
  }

  const revoke = async (proposal) => {
    if (readOnly || busy || proposal.selectedPackageId) return
    if (!['published', 'expired'].includes(proposal.status)) return
    setActingId(proposal._id)
    try {
      const { data: updated } = await apiJson(`/api/proposals/${proposal._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'revoke' }),
      })
      if (!updated) throw new Error('Не удалось отозвать предложение')
      await cacheEventProposal(queryClient, eventId, updated)
      snackbar.success('Ссылка отозвана')
    } catch (error) {
      snackbar.error(error.message || 'Не удалось отозвать предложение')
    } finally {
      setActingId(null)
    }
  }

  const open = async (proposal) => {
    // Открываем вкладку внутри клика, чтобы браузер не блокировал её после fetch.
    if (busy) return
    const tab = window.open('about:blank', '_blank')
    if (tab) tab.opener = null
    if (!tab) {
      snackbar.error('Разрешите открытие новой вкладки и повторите')
      return
    }
    setOpeningId(proposal._id)
    try {
      const body = await apiJson(`/api/proposals/${proposal._id}`, {
        cache: 'no-store',
      })
      if (
        !body.data?.publicUrl ||
        !['published', 'expired'].includes(body.data.status)
      )
        throw new Error('unavailable_url')
      tab.location.replace(body.data.publicUrl)
    } catch {
      tab?.close()
      snackbar.error('Не удалось открыть предложение')
    } finally {
      setOpeningId(null)
    }
  }

  if (isPending) return null
  if (isError)
    return (
      <Notice tone="error">
        Не удалось загрузить коммерческие предложения
        <AppButton variant="secondary" size="sm" onClick={() => refetch()}>
          Повторить
        </AppButton>
      </Notice>
    )
  if (!visible.length) {
    if (!includeAll) return null
    return (
      <section
        className="event-published-proposals space-y-2"
        aria-label="Коммерческие предложения"
      >
        <h3>Коммерческие предложения</h3>
        <p className="text-sm text-(--cabinet-muted)">
          Коммерческих предложений пока нет
        </p>
      </section>
    )
  }

  return (
    <section
      className="event-published-proposals space-y-2"
      aria-label="Коммерческие предложения"
    >
      <h3>Коммерческие предложения</h3>
      <div className="space-y-2">
        {visible.map((proposal) => {
          const selected = proposal.packages?.find(
            (item) => item.id === proposal.selectedPackageId
          )
          const chipStatus = getProposalStatus(proposal)
          const statusLabel =
            proposal.status === 'draft'
              ? 'Черновик'
              : proposal.status === 'revoked'
                ? 'Отозвано'
                : isProposalExpired(proposal)
                  ? 'Срок истёк'
                  : 'Опубликовано'
          const canOpen = ['published', 'expired'].includes(proposal.status)
          const canManageTerm = !readOnly && canOpen
          return (
            <SurfaceCard key={proposal._id} className="published-proposal-card">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 break-words">
                  <div className="font-semibold">{proposal.title}</div>
                  <div className="mt-2">
                    {chipStatus ? (
                      <ProposalStatusChip status={chipStatus} />
                    ) : null}
                  </div>
                  <p className="mt-1 text-sm text-(--cabinet-muted)">
                    {statusLabel} · Версия {proposal.version}
                  </p>
                  {proposal.validUntil ? (
                    <p className="mt-1 text-sm text-(--cabinet-muted)">
                      Действует до{' '}
                      {new Date(proposal.validUntil).toLocaleDateString(
                        'ru-RU'
                      )}
                    </p>
                  ) : null}
                  {selected ? (
                    <p className="mt-2 text-sm">
                      Выбор клиента: {selected.title} ·{' '}
                      {formatMoney(selected.total)}
                    </p>
                  ) : null}
                </div>
                {!readOnly && (
                  <IconActionButton
                    icon={faPencilAlt}
                    variant="warning"
                    size="sm"
                    title="Редактировать предложение"
                    disabled={busy}
                    onClick={() => edit(proposal)}
                    className="shrink-0"
                  />
                )}
              </div>
              {(canOpen || canManageTerm) && (
                <div className="mt-3 flex flex-wrap justify-end gap-2">
                  {canOpen && (
                    <AppButton
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      aria-busy={openingId === proposal._id}
                      onClick={() => open(proposal)}
                    >
                      Открыть предложение
                    </AppButton>
                  )}
                  {canManageTerm && (
                    <>
                      <AppButton
                        variant="secondary"
                        size="sm"
                        disabled={busy}
                        aria-haspopup="dialog"
                        onClick={() => editTerm(proposal)}
                      >
                        Изменить срок
                      </AppButton>
                      <AppButton
                        variant="danger"
                        size="sm"
                        disabled={busy || Boolean(proposal.selectedPackageId)}
                        aria-busy={actingId === proposal._id}
                        title={
                          proposal.selectedPackageId
                            ? 'Принятое клиентом предложение нельзя отозвать'
                            : 'Закрыть доступ по ссылке'
                        }
                        onClick={() => revoke(proposal)}
                      >
                        Отозвать
                      </AppButton>
                    </>
                  )}
                </div>
              )}
            </SurfaceCard>
          )
        })}
      </div>
    </section>
  )
}
