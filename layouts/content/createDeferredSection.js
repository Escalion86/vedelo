'use client'

import { useAtomValue } from 'jotai'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import { pages } from '@helpers/constants'
import Notice from '@components/Notice'
import { createDeferredResource, createDeferredView } from '../deferred/createDeferredView'

export default function createDeferredSection(page, importer) {
  const allowedRoles = pages.find((item) => item.href === page)?.accessRoles
  const View = createDeferredView(createDeferredResource(importer))
  return function DeferredSection(props) {
    const user = useAtomValue(loggedUserAtom)
    if (allowedRoles && !allowedRoles.includes(user?.role)) {
      return <Notice>Доступно только администраторам</Notice>
    }
    return <View {...props} />
  }
}
