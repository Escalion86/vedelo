import CabinetIcon from './CabinetIcon'

/** Единая отметка действий, использующих искусственный интеллект. */
const AiBadge = () => (
  <span className="ai-badge" title="Использует искусственный интеллект">
    <CabinetIcon name="sparks" size={13} style={{ color: 'inherit' }} />
    ИИ
  </span>
)

export default AiBadge
