import { useId } from 'react'
import InputBase from '@mui/material/InputBase'
import MenuItem from '@mui/material/MenuItem'
import Select from '@mui/material/Select'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faTelegramPlane } from '@fortawesome/free-brands-svg-icons/faTelegramPlane'
import { faVk } from '@fortawesome/free-brands-svg-icons/faVk'
import { faWhatsapp } from '@fortawesome/free-brands-svg-icons/faWhatsapp'
import CabinetIcon from '@components/CabinetIcon'
import styles from './ClientMessengerChannelSelect.module.css'

const brandIcons = { telegram: faTelegramPlane, vk: faVk, whatsapp: faWhatsapp }

export const ChannelIcon = ({ icon, className = styles.brand }) => {
  const props = { className, 'aria-hidden': true, 'data-brand': icon }
  if (brandIcons[icon]) return <FontAwesomeIcon icon={brandIcons[icon]} {...props} />
  if (icon === 'avito') {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" {...props}>
        <circle cx="7" cy="16.7" r="6" />
        <circle cx="18" cy="7.8" r="4.8" />
        <circle cx="6.4" cy="5.1" r="3.4" />
        <circle cx="18" cy="18.7" r="2.6" />
      </svg>
    )
  }
  return <CabinetIcon name={icon} {...props} {...(icon === 'max' ? { fill: 'currentColor', fillRule: 'evenodd', stroke: 'none' } : {})} />
}

const Arrow = (props) => <CabinetIcon name="down" size={18} {...props} />

const ChannelLabel = ({ option }) => (
  <span className={styles.label} title={option.description}>
    <ChannelIcon icon={option.icon} />
    <span>{option.label}</span>
  </span>
)

export default function ClientMessengerChannelSelect({ label = 'Канал ответа', options, selected, placeholder, onChange, disabled }) {
  const labelId = useId()
  return (
    <div className={styles.field}>
      <span className={styles.caption} id={labelId}>{label}</span>
      <Select
        labelId={labelId}
        displayEmpty
        value={selected?.key || ''}
        disabled={disabled || !options.length}
        onChange={(event) => onChange(event.target.value)}
        input={<InputBase className={styles.input} />}
        IconComponent={Arrow}
        classes={{ select: styles.trigger, icon: styles.arrow }}
        renderValue={() => selected ? <ChannelLabel option={selected} /> : <span className={styles.placeholder}>{placeholder}</span>}
        MenuProps={{
          disableScrollLock: true,
          transitionDuration: 0,
          slotProps: { paper: { className: styles.menu }, list: { className: styles.list } },
        }}
      >
        {options.map((option) => (
          <MenuItem key={option.key} value={option.key} className={styles.option}>
            <ChannelLabel option={option} />
            {option.key === selected?.key && <CabinetIcon name="check" size={16} className={styles.check} />}
          </MenuItem>
        ))}
      </Select>
    </div>
  )
}
