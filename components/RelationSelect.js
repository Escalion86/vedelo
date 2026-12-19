import { useId } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faChevronRight } from '@fortawesome/free-solid-svg-icons/faChevronRight'
import { faEye } from '@fortawesome/free-solid-svg-icons/faEye'
import { faPencilAlt } from '@fortawesome/free-solid-svg-icons/faPencilAlt'
import { faEraser } from '@fortawesome/free-solid-svg-icons/faEraser'
import AddIconButton from './AddIconButton'
import IconActionButton from './IconActionButton'
import InputWrapper from './InputWrapper'
import ComboBox from './ComboBox'
import SelectActions from './SelectActions'
import CabinetIcon from './CabinetIcon'

export default function RelationSelect({
  value, disabled = false, items, onChange, onSelect, selectTitle, children,
  onView, viewTitle, onEdit, editTitle, onClear, clearTitle, onCreate, createTitle,
  compactOrder, ...field
}) {
  const descriptionId = useId()
  const actions = (onCreate || (value && (onView || onEdit || onClear))) ? (
    <SelectActions label={field.label} disabled={disabled}>
      {value && onView ? (
        <IconActionButton icon={faEye} variant="neutral" size="sm"
          title={viewTitle} onClick={onView} disabled={disabled} />
      ) : null}
      {value && onEdit ? (
        <IconActionButton icon={faPencilAlt} variant="warning" size="sm"
          title={editTitle} onClick={onEdit} disabled={disabled} />
      ) : null}
      {value && onClear ? (
        <IconActionButton icon={faEraser} variant="danger" size="sm"
          title={clearTitle} onClick={onClear} disabled={disabled} />
      ) : null}
      {onCreate ? (
        <AddIconButton size="sm" title={createTitle} onClick={onCreate} disabled={disabled} />
      ) : null}
    </SelectActions>
  ) : null
  const props = {
    ...field, value, disabled, fullWidth: true,
    // На мобильном справа всегда одна кнопка. На десктопе оставляем значению 10 rem.
    wrapperClassName: 'min-w-0 gap-1 [&>:first-child]:min-w-0 md:flex-wrap md:[&>:first-child]:basis-40',
    postfixClassName: 'ml-auto! shrink-0',
    postfix: actions,
  }
  if (items) return <ComboBox {...props} items={items} onChange={onChange} />
  return (
    <InputWrapper {...props} data-relation-field data-primary-client={compactOrder ? value ? 'chosen' : 'empty' : undefined} insetPostfix showDisabledIcon={false}>
      <button
        type="button"
        aria-label={selectTitle}
        aria-describedby={descriptionId}
        disabled={disabled}
        onClick={onSelect}
        className="flex min-h-9 flex-1 cursor-pointer items-center gap-2 self-stretch rounded text-left disabled:cursor-not-allowed"
      >
        {compactOrder && !value ? <CabinetIcon name="search" size={18} /> : null}
        <span id={descriptionId} className="min-w-0 flex-1">{children}</span>
        {compactOrder ? <CabinetIcon name="next" size={16}/> :
          <FontAwesomeIcon icon={faChevronRight} className="mr-1 shrink-0 text-xs text-gray-400" />}
      </button>
    </InputWrapper>
  )
}
