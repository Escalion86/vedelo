'use client'

import { faComments } from '@fortawesome/free-regular-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useAtomValue } from 'jotai'
import cn from 'classnames'
import { modalsFuncAtom } from '@state/atoms'
import { useMessengerSummaryQuery } from '@helpers/useMessengerSummary'

const UnreadBadge = ({ count }) => {
  if (count <= 0) return null
  return (
    <span className="absolute -top-2 -right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] leading-none font-bold text-white shadow-sm">
      {count > 99 ? '99+' : count}
    </span>
  )
}

const ClientChatButton = ({
  clientId,
  avitoEventId,
  preferredChannel,
  className,
  size = 'lg',
  withTitle = false,
}) => {
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const { data } = useMessengerSummaryQuery({
    enabled: Boolean(clientId),
  })

  const summary = data?.byClientId?.[String(clientId)]
  const conversationCount = Math.max(0, Number(summary?.conversationCount || 0))
  const count = avitoEventId
    ? summary?.avitoUnreadByEventId?.[avitoEventId]
    : summary?.unreadCount
  const unreadCount = Math.max(0, Number(count || 0))
  if (!clientId || (!conversationCount && !data?.hasChatIntegration)) return null

  const preferred = preferredChannel === 'avito' && summary?.hasAvito
  const label = avitoEventId
    ? 'Открыть чат Авито по заявке'
    : preferred
      ? 'Открыть чат. Основной канал — Авито'
      : 'Открыть чат с клиентом'
  const hint =
    unreadCount > 0
      ? `${label}. Непрочитанных сообщений: ${unreadCount}`
      : label
  const openChat = (event) => {
    event.stopPropagation()
    modalsFunc.client?.messenger(
      clientId,
      avitoEventId ? { avitoEventId } : undefined
    )
  }

  if (withTitle) {
    return (
      <button
        type="button"
        className={cn(
          'group flex cursor-pointer items-center gap-x-2 text-left',
          className
        )}
        aria-label={hint}
        data-preferred-contact={preferred ? 'true' : undefined}
        onClick={openChat}
      >
        <div className="relative flex w-6 items-center justify-center">
          <FontAwesomeIcon
            icon={faComments}
            className="text-general group-hover:text-toxic h-6 duration-300 group-hover:scale-115"
            size={size}
          />
          <UnreadBadge count={unreadCount} />
        </div>
        <span className="group-hover:text-toxic">
          {avitoEventId ? 'Чат Авито' : 'Чат'}
        </span>
      </button>
    )
  }

  return (
    <button
      type="button"
      className={cn(
        'text-general hover:text-toxic relative flex h-6 w-6 cursor-pointer items-center justify-center duration-300 hover:scale-110',
        className
      )}
      onClick={openChat}
      title={hint}
      aria-label={hint}
      data-preferred-contact={preferred ? 'true' : undefined}
    >
      <FontAwesomeIcon icon={faComments} size={size} />
      <UnreadBadge count={unreadCount} />
    </button>
  )
}

export default ClientChatButton
