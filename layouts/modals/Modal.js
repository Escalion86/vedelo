import Tooltip from '@components/Tooltip'
import ModalButtons from '@layouts/modals/ModalButtons'
import modalsAtom from '@state/atoms/modalsAtom'
import { modalsFuncAtom } from '@state/atoms'
import cn from 'classnames'
import { motion } from 'framer-motion'
import { useRouter } from 'next/navigation'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useAtomValue, useSetAtom } from 'jotai'

const focusTargets = 'a[href],button,input,select,textarea,summary,[contenteditable="true"],[tabindex]'

const isVisible = (node) =>
  !node.closest('[inert],[hidden]') &&
  node.getClientRects().length > 0 &&
  window.getComputedStyle(node).visibility !== 'hidden'

// Меню и календари могут отрисовываться отдельным порталом в body.
const hasPopup = (dialog) =>
  Array.from(document.querySelectorAll(
    '[role="menu"],[role="listbox"],[role="dialog"]:not(.cabinet-dialog),.MuiModal-root'
  )).some(node => node !== dialog && !node.contains(dialog) && isVisible(node))

const trapTab = (event, dialog) => {
  const items = Array.from(dialog.querySelectorAll(focusTargets)).filter(
    node => node.tabIndex >= 0 && !node.matches(':disabled') && isVisible(node)
  )
  const first = items[0]
  const last = items.at(-1)
  if (!first || event.target === dialog || event.target === document.body ||
      event.target === (event.shiftKey ? first : last)) {
    event.preventDefault()
    const next = (event.shiftKey ? last : first) || dialog
    next.focus()
  }
}

const Modal = ({
  Children,
  childrenProps,
  id,
  active = true,
  dismissRef,
  entry,
  compactConfirm = false,
  focusDecline = false,
  // onClose = () => {},
  // onDelete = null,
  // twoCols = false,
  // noPropsToChildren = false,
  // editMode = null,
  // setEditMode = null,
  title,
  text,
  subModalText = null,
  // modals = null,
  onClose,
  onConfirm,
  onConfirm2,
  onDecline,
  confirmButtonName,
  confirmButtonPendingName,
  confirmButtonVariant,
  confirmButtonName2,
  declineButtonName,
  neutralButtonName,
  closeButtonName,
  // showConfirm,
  // showConfirm2,
  // showDecline,
  closeButtonShow = true,
  declineButtonShow = true,
  onlyCloseButtonShow,
  TopLeftComponent,
  headerActionsPlacement = 'left',
  headerActionsClassName,
  bottomLeftButtonProps,
  bottomLeftComponent,
  declineButtonBgClassName,
  crossShow = true,
  crossActsAsDecline = true,
  waitForConfirm = false,
  contentClassName,
  frameless = false,
}) => {
  // const [rendered, setRendered] = useState(false)
  // const [preventCloseFunc, setPreventCloseFunc] = useState(null)
  const [titleState, setTitleState] = useState(title)
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const [disableConfirm, setDisableConfirm] = useState(false)
  const [disableDecline, setDisableDecline] = useState(false)
  const [confirmPending, setConfirmPending] = useState(false)
  const [confirmButtonNameState, setConfirmButtonNameState] =
    useState(confirmButtonName)
  const [confirmButtonName2State, setConfirmButtonName2State] =
    useState(confirmButtonName2)
  const [onShowOnCloseConfirmDialog, setOnShowOnCloseConfirmDialog] =
    useState(false)
  const [onConfirmFunc, setOnConfirmFunc] = useState(null)
  const [onConfirm2Func, setOnConfirm2Func] = useState(null)
  const [onDeclineFunc, setOnDeclineFunc] = useState(null)
  const [onCloseButtonFunc, setOnCloseButtonFunc] = useState(null)
  const setModals = useSetAtom(modalsAtom)
  const [close, setClose] = useState(false)
  const [ComponentInFooter, setComponentInFooter] = useState(null)
  const [closeButtonShowState, setCloseButtonShowState] =
    useState(closeButtonShow)
  const [declineButtonShowState, setDeclineButtonShowState] =
    useState(declineButtonShow)
  const [onlyCloseButtonShowState, setOnlyCloseButtonShowState] =
    useState(onlyCloseButtonShow)
  const [TopLeftComponentState, setTopLeftComponentState] =
    useState(TopLeftComponent)
  const [bottomLeftButton, setBottomLeftButton] = useState(
    bottomLeftButtonProps
  )
  const [bottomLeftComponentState, setBottomLeftComponent] =
    useState(bottomLeftComponent)
  const contentRef = useRef(null)
  const confirmLockRef = useRef(false)
  const closingRef = useRef(false)

  const setOnConfirmFuncSafe = useCallback(
    (value) => {
      setOnConfirmFunc(typeof value === 'function' ? () => value : value)
    },
    [setOnConfirmFunc]
  )

  const setOnConfirm2FuncSafe = useCallback(
    (value) => {
      setOnConfirm2Func(typeof value === 'function' ? () => value : value)
    },
    [setOnConfirm2Func]
  )

  const setOnDeclineFuncSafe = useCallback(
    (value) => {
      setOnDeclineFunc(typeof value === 'function' ? () => value : value)
    },
    [setOnDeclineFunc]
  )

  const setOnCloseButtonFuncSafe = useCallback(
    (value) => {
      setOnCloseButtonFunc(typeof value === 'function' ? () => value : value)
    },
    [setOnCloseButtonFunc]
  )

  const closeModal = useCallback(() => {
    if (closingRef.current) return
    closingRef.current = true
    onClose && typeof onClose === 'function' && onClose()
    setClose(true)
    if (id == null) return
    setTimeout(() => {
      setModals((modals) => modals.filter(modal => entry ? modal !== entry : modal.id !== id))
    }, 200)
  }, [id, entry, onClose, setModals])

  const router = useRouter()

  const refreshPage = useCallback(() => {
    router.refresh()
  }, [router])

  const resetHorizontalScroll = useCallback(() => {
    const contentNode = contentRef.current
    if (contentNode) contentNode.scrollLeft = 0
    const parentNode = contentNode?.parentElement
    if (parentNode) parentNode.scrollLeft = 0
    if (typeof window !== 'undefined') {
      window.scrollTo(
        window.scrollX > 0 ? 0 : window.pageXOffset,
        window.scrollY
      )
    }
  }, [])

  const handleContentFocusCapture = useCallback(
    (event) => {
      const target = event?.target
      const tagName = target?.tagName?.toLowerCase?.()
      if (!['input', 'textarea', 'select'].includes(tagName)) return

      requestAnimationFrame(() => {
        resetHorizontalScroll()
      })
      setTimeout(() => {
        resetHorizontalScroll()
      }, 80)
    },
    [resetHorizontalScroll]
  )

  // const onConfirmClick = () => {
  //   if (onConfirmFunc) return onConfirmFunc(refreshPage)
  //   onConfirm && typeof onConfirm === 'function' && onConfirm(refreshPage)
  //   closeModal()
  // }

  const confirmHandler =
    typeof onConfirmFunc === 'function'
      ? onConfirmFunc
      : typeof onConfirm === 'function'
        ? onConfirm
        : null

  const runConfirm = useCallback(
    async (
      handler,
      { closeImmediately = false, closeAfterSuccess = false } = {}
    ) => {
      if (confirmLockRef.current || closingRef.current) return

      confirmLockRef.current = true
      setConfirmPending(true)
      try {
        const result = handler(refreshPage)
        if (closeImmediately) closeModal()
        await result
        if (closeAfterSuccess) closeModal()
      } finally {
        confirmLockRef.current = false
        setConfirmPending(false)
      }
    },
    [closeModal, refreshPage]
  )

  const onConfirmClick = confirmHandler
    ? () =>
        runConfirm(confirmHandler, {
          closeImmediately:
            !waitForConfirm && typeof onConfirmFunc !== 'function',
          closeAfterSuccess: waitForConfirm,
        })
    : undefined

  const confirm2Handler =
    typeof onConfirm2Func === 'function'
      ? onConfirm2Func
      : typeof onConfirm2 === 'function'
        ? onConfirm2
        : null

  const onConfirm2Click = confirm2Handler
    ? () =>
        runConfirm(confirm2Handler, {
          closeImmediately:
            !waitForConfirm && typeof onConfirm2Func !== 'function',
          closeAfterSuccess: waitForConfirm,
        })
    : undefined

  const onCloseButtonClick =
    typeof onCloseButtonFunc === 'function'
      ? () => onCloseButtonFunc(refreshPage)
      : closeModal

  // const onConfirm2Click = () => {
  //   if (onConfirm2Func) return onConfirm2Func(refreshPage)
  //   onConfirm2 && typeof onConfirm2 === 'function' && onConfirm2(refreshPage)
  //   closeModal()
  // }

  const onDeclineClick =
    onShowOnCloseConfirmDialog ||
    typeof onDeclineFunc === 'function' ||
    typeof onDecline === 'function'
      ? () => {
          const decline =
            typeof onDeclineFunc === 'function'
              ? () => onDeclineFunc()
              : typeof onDecline === 'function'
                ? () => {
                    onDecline(refreshPage)
                    closeModal()
                  }
                : undefined

          if (onShowOnCloseConfirmDialog) {
            modalsFunc.confirm({
              onConfirm: () => {
                if (typeof decline === 'function') decline()
                else closeModal()
                // setOnShowOnCloseConfirmDialog(false)
              },
            })
          } else {
            decline()
          }
        }
      : undefined

  const onCrossClick = crossActsAsDecline
    ? onDeclineClick || onCloseButtonClick
    : onCloseButtonClick
  const inlineHeader = headerActionsPlacement === 'inline'
  const [headerActionsTarget, setHeaderActionsTarget] = useState(null)
  const dialogRef = useRef(null)
  const lastFocus = useRef(null)
  // Запоминаем точку входа до монтирования дочерних полей с autoFocus.
  const [opener] = useState(() => typeof document !== 'undefined' ? document.activeElement : null)
  const canDismiss = active && crossShow && !disableDecline && !confirmPending && !close
  const dismiss = () => {
    if (canDismiss && !closingRef.current && !confirmLockRef.current) onCrossClick()
  }

  useLayoutEffect(() => {
    if (!dismissRef) return
    dismissRef.current = () => {
      if (hasPopup(dialogRef.current)) {
        document.activeElement?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        )
        return
      }
      dismiss()
    }
    return () => { dismissRef.current = null }
  })

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!active || !dialog) return
    // Удаление активной строки или блокировка «Сохранить» сбрасывают
    // фокус в body. В этом случае событие не дойдёт до самого диалога.
    const handleLostFocus = (event) => {
      if (event.target !== document.body || event.defaultPrevented ||
          event.isComposing || !['Tab', 'Escape'].includes(event.key) || hasPopup(dialog)) return
      if (event.key === 'Tab') trapTab(event, dialog)
      else if (!event.repeat) {
        event.preventDefault()
        dismiss()
      }
    }
    document.addEventListener('keydown', handleLostFocus)
    return () => document.removeEventListener('keydown', handleLostFocus)
  })

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!active || !dialog || dialog.contains(document.activeElement)) return
    const saved = lastFocus.current
    const target = saved?.isConnected && !saved.matches(':disabled') && isVisible(saved)
      ? saved
      : dialog.querySelector('.cabinet-record-back,.cabinet-dialog-close')
    const initial = target || dialog
    initial.focus({ preventScroll: true })
  }, [active])

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    return () => {
      // Даём React снять inert с родителя и завершить одновременное
      // удаление редактора и подтверждения выхода.
      queueMicrotask(() => {
        if (dialog?.isConnected || !opener?.isConnected || opener.closest('[inert]')) return
        if (document.activeElement === document.body) opener.focus?.({ preventScroll: true })
      })
    }
  }, [opener])

  const handleKeys = (event) => {
    const dialog = event.currentTarget
    if (!active || event.defaultPrevented || event.nativeEvent.isComposing ||
        !dialog.contains(event.target) || !['Tab', 'Escape'].includes(event.key)) return
    if (event.key === 'Escape') {
      if (hasPopup(dialog)) return
      event.stopPropagation()
      event.preventDefault()
      if (!event.repeat) dismiss()
    } else {
      trapTab(event, dialog)
    }
  }

  if (frameless)
    return close ? null : (
      <Children {...childrenProps} closeModal={closeModal} />
    )

  const crossButton = crossShow && (
    <Tooltip title="Закрыть">
      <button
        type="button"
        aria-label="Закрыть окно"
        className="cabinet-dialog-close"
        onClick={dismiss}
        disabled={!canDismiss}
      >
        <svg
          aria-hidden="true"
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        >
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </Tooltip>
  )
  const dialogTitle = titleState && (
    <div
      id={'cabinet-modal-' + id}
      className={cn(
        'cabinet-dialog-title whitespace-pre-line',
        TopLeftComponentState &&
          (headerActionsPlacement === 'right' ? 'with-actions-right' : 'with-actions-left')
      )}
    >
      {titleState}
    </div>
  )

  return (
    <motion.div
      inert={!active}
      className={
        cn(
          'cabinet-overlay tablet:items-center fixed inset-0 z-50 flex w-full justify-center overflow-y-auto overscroll-y-contain duration-200',
          subModalText ? 'tablet:pb-5 tablet:pt-10 py-0' : 'tablet:py-5 py-0'
        )
        //  + (rendered ? ' opacity-100' : ' opacity-0')
      }
      initial={{ opacity: 0 }}
      animate={{ opacity: close ? 0 : 1 }}
      transition={{ duration: 0.1 }}
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget || event.button !== 0 || !canDismiss) return
        if (hasPopup(dialogRef.current)) return
        event.preventDefault()
        dismiss()
      }}
    >
      <motion.div
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
        aria-modal={active}
        aria-describedby={compactConfirm && text ? 'cabinet-message-' + id : undefined}
        aria-labelledby={titleState ? 'cabinet-modal-' + id : undefined}
        aria-label={!titleState ? 'Диалог' : undefined}
        className={
          cn(
            'relative flex min-w-0 flex-col border-l border-primary bg-white pb-1 duration-300',
            compactConfirm
              ? 'mx-3 max-h-[calc(100dvh-3rem)] w-full max-w-md self-center overflow-y-auto rounded-[20px]'
              : 'laptop:w-9/12 tablet:my-auto tablet:h-auto tablet:min-h-0 tablet:max-h-[calc(100dvh-2.5rem)] tablet:w-[95%] tablet:min-w-156 tablet:rounded-lg tablet:pb-2 tablet:overflow-visible h-[100dvh] min-h-[100dvh] w-full overflow-hidden',
            'cabinet-dialog',
            inlineHeader
              ? 'cabinet-record-dialog'
              : titleState
                ? 'pt-3'
                : 'pt-12'
          )
          // + (rendered ? '' : ' scale-50')
        }
        initial={{ opacity: 0 }}
        animate={{ opacity: close ? 0 : 1 }}
        transition={{ duration: 0.1 }}
        // onClick={(e) => e?.stopPropagation()}
        onMouseDown={(e) => e?.stopPropagation()}
        onFocusCapture={event => {
          if (event.currentTarget.contains(event.target)) lastFocus.current = event.target
        }}
        onKeyDown={handleKeys}
      >
        {subModalText && (
          <div className="absolute -top-9 left-0 flex w-full justify-center">
            <div className="rounded-md bg-white px-2 py-0.5">
              {subModalText}
            </div>
          </div>
        )}
        {inlineHeader && (
          <div className="cabinet-record-heading">
            {crossShow && (
              <button
                type="button"
                className="cabinet-record-back"
                aria-label="Закрыть окно"
                onClick={dismiss}
                disabled={!canDismiss}
              >
                <svg
                  width="21"
                  height="21"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M15 5l-7 7 7 7" />
                </svg>
              </button>
            )}
            <span id={'cabinet-modal-' + id}>{titleState}</span>
            {TopLeftComponentState}
          </div>
        )}
        {!inlineHeader && TopLeftComponentState && (
          <div
            className={cn(
              'absolute top-2 [&_.card-buttons-compact-trigger]:rounded-full',
              headerActionsPlacement === 'right' ? 'right-12' : 'left-2'
            )}
          >
            {TopLeftComponentState}
          </div>
        )}
        {!inlineHeader && (headerActionsClassName && titleState ? (
          <div className={headerActionsClassName}>
            {dialogTitle}
            <div ref={setHeaderActionsTarget} />
            {crossButton}
          </div>
        ) : <>{crossButton}{dialogTitle}</>)}
        {text && <div
          id={'cabinet-message-' + id}
          className="mb-3 px-[var(--form-inset)] text-[15px] leading-5 whitespace-pre-line [overflow-wrap:anywhere]"
        >{text}</div>}
        {/* {editMode && onDelete && (
          <FontAwesomeIcon
            className="absolute w-5 h-5 text-red-700 duration-200 transform cursor-pointer top-4 left-4 hover:scale-110"
            icon={faTrash}
            size="1x"
            onClick={() => {
              onDelete(closeModal)
            }}
          />
        )} */}
        {/* {!editMode && editMode !== null && (
          <FontAwesomeIcon
            className="absolute w-5 h-5 duration-200 transform cursor-pointer text-primary top-4 left-4 hover:scale-110"
            icon={faPencilAlt}
            size="1x"
            onClick={
              setEditMode
                ? () => {
                    setEditMode(true)
                  }
                : null
            }
          />
        )} */}
        {/* {noPropsToChildren
          ? children
          : cloneElement(children, { onClose: closeModal, setBeforeCloseFunc })} */}
        <div
          ref={contentRef}
          className={cn(
            'cabinet-dialog-body tablet:px-3 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain px-2',
            contentClassName
          )}
          onFocusCapture={handleContentFocusCapture}
        >
          {Children && (
            <Children
              {...childrenProps}
              {...(headerActionsClassName && { headerActionsTarget })}
              closeModal={closeModal}
              setOnConfirmFunc={setOnConfirmFuncSafe}
              setOnConfirm2Func={setOnConfirm2FuncSafe}
              setOnDeclineFunc={setOnDeclineFuncSafe}
              setOnCloseButtonFunc={setOnCloseButtonFuncSafe}
              setOnShowOnCloseConfirmDialog={setOnShowOnCloseConfirmDialog}
              setDisableConfirm={setDisableConfirm}
              setDisableDecline={setDisableDecline}
              setComponentInFooter={setComponentInFooter}
              setOnlyCloseButtonShow={setOnlyCloseButtonShowState}
              setTopLeftComponent={setTopLeftComponentState}
              setBottomLeftButtonProps={setBottomLeftButton}
              setBottomLeftComponent={setBottomLeftComponent}
              setCloseButtonShow={setCloseButtonShowState}
              setDeclineButtonShow={setDeclineButtonShowState}
              setConfirmButtonName={setConfirmButtonNameState}
              setConfirmButtonName2={setConfirmButtonName2State}
              setTitle={setTitleState}
            />
          )}
        </div>

        {(confirmHandler ||
          confirm2Handler ||
          // showConfirm ||
          closeButtonShowState ||
          // showDecline ||
          ComponentInFooter ||
          onlyCloseButtonShowState ||
          bottomLeftButton ||
          bottomLeftComponentState) && (
          <ModalButtons
            focusDecline={focusDecline}
            closeButtonShow={
              onlyCloseButtonShowState ||
              (!onDeclineClick && closeButtonShowState)
            }
            declineButtonShow={declineButtonShowState}
            confirmName={confirmButtonNameState}
            confirmVariant={confirmButtonVariant}
            confirmName2={confirmButtonName2State}
            declineName={declineButtonName}
            neutralName={neutralButtonName}
            closeButtonName={closeButtonName}
            onConfirmClick={!onlyCloseButtonShowState && onConfirmClick}
            onConfirm2Click={!onlyCloseButtonShowState && onConfirm2Click}
            onDeclineClick={!onlyCloseButtonShowState && onDeclineClick}
            onNeutralClick={
              !onlyCloseButtonShowState && neutralButtonName
                ? onCloseButtonClick
                : undefined
            }
            // showConfirm={!onlyCloseButtonShow && showConfirm}
            // showConfirm2={!onlyCloseButtonShow && showConfirm2}
            // showDecline={!onlyCloseButtonShowState && showDecline}
            disableConfirm={disableConfirm}
            disableDecline={disableDecline || confirmPending}
            confirmPending={confirmPending}
            confirmPendingName={confirmButtonPendingName}
            closeModal={onCloseButtonClick}
            bottomLeftButton={bottomLeftButton}
            bottomLeftComponent={bottomLeftComponentState}
            declineButtonBgClassName={declineButtonBgClassName}
          >
            {ComponentInFooter}
          </ModalButtons>
        )}
      </motion.div>
    </motion.div>
  )
}

export default Modal
