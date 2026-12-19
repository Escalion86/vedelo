import AppButton from '@components/AppButton'
import copyToClipboard from '@helpers/copyToClipboard'
import useSnackbar from '@helpers/useSnackbar'

function replaceErrors(key, value) {
  if (value instanceof Error) {
    var error = {}

    Object.getOwnPropertyNames(value).forEach(function (propName) {
      error[propName] = value[propName]
    })

    return error
  }

  return value
}

const errorFunc = (data) => {
  const ErrorModal = ({
    closeModal,
    setOnConfirmFunc,
    setOnDeclineFunc,
    setOnShowOnCloseConfirmDialog,
    setDisableConfirm,
    setDisableDecline,
  }) => {
    const json = JSON.stringify(data, replaceErrors, 4)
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
    title: `Ошибка`,
    declineButtonName: 'Закрыть',
    Children: ErrorModal,
    showDecline: true,
    showConfirm: false,
  }
}

export default errorFunc
