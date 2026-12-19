import PropTypes from 'prop-types'
import cn from 'classnames'
import CabinetIcon from '@components/CabinetIcon'
import list from '@layouts/content/CardList.module.css'

const CabinetFilterChip = ({
  active,
  label,
  onClick,
  className,
  disabled = false,
}) => (
  <button
    type="button"
    className={cn(list.filterChip, className)}
    aria-pressed={Boolean(active)}
    onClick={onClick}
    disabled={disabled}
  >
    <CabinetIcon name="check" size={14} />
    {label}
  </button>
)

CabinetFilterChip.propTypes = {
  active: PropTypes.bool,
  label: PropTypes.string.isRequired,
  onClick: PropTypes.func,
  className: PropTypes.string,
  disabled: PropTypes.bool,
}

CabinetFilterChip.defaultProps = {
  active: false,
  onClick: undefined,
  className: '',
  disabled: false,
}

export default CabinetFilterChip
