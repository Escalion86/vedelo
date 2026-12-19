import AppButton from '@components/AppButton'
import copyToClipboard from '@helpers/copyToClipboard'
import useSnackbar from '@helpers/useSnackbar'

const jsonFunc = (data) => {
  const JSONModal = ({
    closeModal,
    setOnConfirmFunc,
    setOnDeclineFunc,
    setOnShowOnCloseConfirmDialog,
    setDisableConfirm,
    setDisableDecline,
  }) => {
    const json = JSON.stringify(data, null, 4)
    const { info } = useSnackbar()

    return (
      <div>
        <pre className="mb-3 max-h-[60dvh] overflow-auto rounded-xl bg-(--cabinet-paper) p-3 text-sm">
          <code>{json}</code>
        </pre>
        <AppButton
          variant="secondary"
          onClick={() => {
            info('Данные скопированы в буфер обмена')
            copyToClipboard(json)
          }}
        >
          Копировать в буфер обмена
        </AppButton>
      </div>
    )
  }

  return {
    title: `JSON`,
    declineButtonName: 'Закрыть',
    Children: JSONModal,
    showDecline: true,
  }
}

export default jsonFunc
