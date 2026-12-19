import isObject from '@helpers/isObject'
import Button from '@components/Button'
import AppButton from '@components/AppButton'
import Divider from '@components/Divider'
import LoadingSpinner from '@components/LoadingSpinner'

const ModalButtons = ({
  confirmName = 'Подтвердить',
  confirmVariant = 'primary',
  confirmName2 = 'Действие',
  declineName = 'Отмена',
  neutralName,
  closeButtonName = 'Закрыть',
  onConfirmClick,
  onConfirm2Click,
  onDeclineClick,
  onNeutralClick,
  // showConfirm = true,
  // showConfirm2,
  // showDecline,
  disableConfirm = false,
  disableDecline = false,
  confirmPending = false,
  confirmPendingName,
  children,
  closeButtonShow,
  declineButtonShow,
  focusDecline = false,
  closeModal,
  bottomLeftButton,
  bottomLeftComponent,
  declineButtonBgClassName = 'secondary',
}) => {
  if (
    !onConfirmClick &&
    !onConfirm2Click &&
    !onDeclineClick &&
    !onNeutralClick &&
    !closeButtonShow
  )
    return null
  const actionButtonClass = confirmVariant === 'danger'
    ? 'modal-action-button rounded min-h-10'
    : 'modal-action-button rounded'

  return (
    <>
      <Divider light thin />
      <div className="cabinet-dialog-footer tablet:px-3 tablet:pt-1 flex flex-wrap justify-between px-2 [&_button]:min-w-20">
        {children}
        <div className={focusDecline
          ? 'flex min-w-0 flex-1 flex-col gap-2'
          : 'tablet:gap-x-2 flex flex-1 flex-wrap justify-end gap-1'}>
          {isObject(bottomLeftButton) ? (
            <div className="flex-1">{<Button {...bottomLeftButton} />}</div>
          ) : null}
          {isObject(bottomLeftComponent) ? (
            <div className="flex-1">{bottomLeftComponent}</div>
          ) : null}
          {onConfirm2Click && (
            <AppButton
              variant="primary"
              size="md"
              className="modal-action-button rounded"
              onClick={onConfirm2Click}
              disabled={disableConfirm || confirmPending}
              aria-busy={confirmPending}
            >
              {confirmName2}
            </AppButton>
          )}
          {onConfirmClick && (
            <AppButton
              variant={confirmVariant}
              size="md"
              className={focusDecline ? actionButtonClass + ' discard-changes' : actionButtonClass}
              onClick={onConfirmClick}
              disabled={disableConfirm || confirmPending}
              aria-busy={confirmPending}
            >
              {confirmPending ? (
                <span className="flex items-center justify-center gap-1.5">
                  <span className="relative w-[30px] shrink-0 self-stretch">
                    <LoadingSpinner
                      size="xxs"
                      heightClassName="h-auto"
                      className="absolute left-0 top-1/2 max-h-none -translate-y-1/2"
                    />
                  </span>
                  <span>{confirmPendingName || confirmName}</span>
                </span>
              ) : (
                confirmName
              )}
            </AppButton>
          )}
          {declineButtonShow &&
          (onConfirmClick || onConfirm2Click || onDeclineClick) ? (
            <AppButton
              autoFocus={focusDecline}
              variant={
                focusDecline ? 'primary' : declineButtonBgClassName === 'bg-danger'
                  ? 'danger'
                  : 'secondary'
              }
              size="md"
              className={actionButtonClass}
              onClick={
                typeof onDeclineClick === 'function'
                  ? onDeclineClick
                  : closeModal
              }
              disabled={disableDecline}
            >
              {declineName}
            </AppButton>
          ) : (
            closeButtonShow && (
              <AppButton
                variant="secondary"
                size="md"
                className="modal-action-button rounded"
                onClick={closeModal}
                disabled={confirmPending}
              >
                {closeButtonName}
              </AppButton>
            )
          )}
          {onNeutralClick && (
            <AppButton
              variant="secondary"
              size="md"
              className="modal-action-button rounded"
              onClick={onNeutralClick}
              disabled={confirmPending}
            >
              {neutralName}
            </AppButton>
          )}
        </div>
      </div>
    </>
  )
}

export default ModalButtons
