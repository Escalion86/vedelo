'use client'

import CabinetDock, { usePhoneNavigation } from '@components/CabinetDock'

export default function SideBar(props) {
  const mobile = usePhoneNavigation()
  return mobile ? null : <CabinetDock {...props} />
}
