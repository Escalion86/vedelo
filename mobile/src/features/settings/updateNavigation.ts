import { createContext } from 'react'

export const UpdateAvailableContext = createContext(false)
export const UpdateMenuContext = createContext((_open: boolean) => {})
