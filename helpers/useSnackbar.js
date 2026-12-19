import { useSnackbar as notistackUseSnackbar } from 'notistack'
import { useMemo } from 'react'

const variants = ['default', 'error', 'success', 'warning', 'info']

const useSnackbar = () => {
  const { enqueueSnackbar } = notistackUseSnackbar()
  return useMemo(() => {
    const result = {}
    variants.forEach((variant) => {
      result[variant] = (text, props = {}) => {
        enqueueSnackbar(text, { variant, ...props })
      }
    })
    return result
  }, [enqueueSnackbar])
}

export default useSnackbar
