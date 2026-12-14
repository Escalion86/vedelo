import { useId, useRef } from 'react'
import DropDown from '@components/DropDown'
import FiltersButton from '@components/FiltersButton'

const ListFiltersMenu = ({ label, active, count, onReset, children }) => {
  const menuId = useId()
  const button = useRef(null)
  const panel = useRef(null)

  return (
    <DropDown
      renderInPortal
      turnOffAutoClose="inside"
      placement="right"
      menuPadding={false}
      menuClassName="filter-menu w-[min(340px,calc(100vw-24px))] flex-col items-stretch p-3"
      className="min-w-0"
      trigger={(open) => (
        <FiltersButton
          ref={button}
          active={active}
          count={count}
          aria-label={active ? `${label}, есть активные фильтры` : label}
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          onKeyDown={(event) => {
            if (!open || event.key !== 'Tab' || event.shiftKey) return
            // Меню находится в портале, за пределами обычного порядка обхода.
            const first = panel.current?.querySelector(
              'button:enabled, input:enabled, select:enabled, [tabindex="0"]'
            )
            if (!first) return
            event.preventDefault()
            first.focus()
          }}
        />
      )}
    >
      <div
        ref={panel}
        id={menuId}
        className="flex w-full flex-col gap-3"
        onKeyDown={(event) => {
          if (event.key === 'Escape') button.current?.focus()
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="text-sm font-semibold text-gray-800">Фильтры</div>
          {active ? (
            <button
              type="button"
              className="text-general -my-2 min-h-10 cursor-pointer text-xs font-semibold hover:underline"
              onClick={onReset}
            >
              Сбросить
            </button>
          ) : null}
        </div>
        {children}
      </div>
    </DropDown>
  )
}

export default ListFiltersMenu
