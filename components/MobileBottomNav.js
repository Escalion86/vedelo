'use client'

import CabinetDock, { usePhoneNavigation } from './CabinetDock'

export default function MobileBottomNav(props) {
  const mobile = usePhoneNavigation()
  return mobile ? <CabinetDock mobile {...props} /> : null
}
