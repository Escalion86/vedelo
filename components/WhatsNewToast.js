'use client'

import { useAtom, useAtomValue } from 'jotai'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faBullhorn, faXmark } from '@fortawesome/free-solid-svg-icons'
import unreadNewsSelector from '@state/selectors/unreadNewsSelector'
import whatsNewToastDismissedAtom from '@state/atoms/whatsNewToastDismissedAtom'
import { modalsFuncAtom } from '@state/atoms'
import { buildNewsToastLabel } from '@helpers/whatsNew.mjs'

const WhatsNewToast = () => {
  const unreadNews = useAtomValue(unreadNewsSelector)
  const [dismissed, setDismissed] = useAtom(whatsNewToastDismissedAtom)
  const modalsFunc = useAtomValue(modalsFuncAtom)

  if (dismissed || unreadNews.length === 0) return null

  return (
    <aside
      className="app-toast whats-new-toast"
      aria-label="Новые возможности Ведело"
    >
      <span className="app-toast-icon" aria-hidden="true">
        <FontAwesomeIcon icon={faBullhorn} />
      </span>
      <div className="whats-new-toast-copy">
        <div className="whats-new-toast-title" role="status">
          Что нового
        </div>
        <div className="whats-new-toast-note">
          {buildNewsToastLabel(unreadNews.length, unreadNews[0]?.version)}
        </div>
        <button
          type="button"
          onClick={() => modalsFunc.whatsNew?.view()}
          className="whats-new-toast-action"
        >
          Подробнее
        </button>
      </div>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        className="app-toast-close"
        title="Скрыть до следующего входа"
        aria-label="Скрыть уведомление до следующего входа"
      >
        <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
      </button>
    </aside>
  )
}

export default WhatsNewToast
