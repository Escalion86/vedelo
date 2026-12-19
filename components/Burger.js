import menuOpenAtom from '@state/atoms/menuOpen'
import { useAtom } from 'jotai'

const Burger = () => {
  const [menuOpen, setMenuOpen] = useAtom(menuOpenAtom)
  return (
    <button
      type="button"
      aria-label={menuOpen ? 'Свернуть меню' : 'Развернуть меню'}
      aria-expanded={menuOpen}
      className={'menu-btn' + (menuOpen ? ' open' : '')}
      onClick={() => setMenuOpen((state) => !state)}
    >
      <span className="menu-btn__burger" />
    </button>
  )
}

export default Burger
