import CabinetIcon from './CabinetIcon'

/** Единая отметка действий, использующих искусственный интеллект. */
const AiBadge = ({ title = 'Использует искусственный интеллект' }) => (
  <span className="ai-badge" title={title}>
    <CabinetIcon name="sparks" size={13} style={{ color: 'inherit' }} />
    ИИ
  </span>
)

export default AiBadge
