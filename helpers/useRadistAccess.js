'use client'

import { useAtomValue } from 'jotai'
import tariffsAtom from '@state/atoms/tariffsAtom'
import { getUserTariffAccess } from '@helpers/tariffAccess'
import { hasRadistAccess } from '@helpers/radistAccess'

export default function useRadistAccess(user) {
  const tariffs = useAtomValue(tariffsAtom)
  return hasRadistAccess(user, getUserTariffAccess(user, tariffs))
}
