'use client'

import Fade from '@mui/material/Fade'
import useMediaQuery from '@mui/material/useMediaQuery'
import { SnackbarProvider } from 'notistack'
import AppToast from './AppToast'

const components = {
  default: AppToast,
  success: AppToast,
  info: AppToast,
  warning: AppToast,
  error: AppToast,
}

const AppSnackbarProvider = ({ children }) => {
  const narrow = useMediaQuery('(max-width: 640px), (max-height: 500px)')
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  return (
    <SnackbarProvider
      Components={components}
      classes={{ containerRoot: 'app-toast-stack' }}
      TransitionComponent={Fade}
      transitionDuration={reduced ? 0 : { enter: 180, exit: 140 }}
      maxSnack={narrow ? 2 : 4}
      autoHideDuration={3500}
      preventDuplicate
      anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
    >
      {children}
    </SnackbarProvider>
  )
}

export default AppSnackbarProvider
