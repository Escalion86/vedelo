'use client'

import { useEffect } from 'react'
import { useSetAtom } from 'jotai'
import { useQueryClient } from '@tanstack/react-query'
import isSiteLoadingAtom from '@state/atoms/isSiteLoadingAtom'
import { hydrateCabinetQueries } from '@helpers/hydrateCabinetQueries'

// Никакого копирования Query → Jotai. Старые потребители читают адаптеры.
const useCabinetStateHydration = (props) => {
  const queryClient = useQueryClient()
  const setIsSiteLoading = useSetAtom(isSiteLoadingAtom)
  useEffect(() => {
    hydrateCabinetQueries(queryClient, props)
    setIsSiteLoading(false)
  }, [props, queryClient, setIsSiteLoading])
}

export default useCabinetStateHydration
