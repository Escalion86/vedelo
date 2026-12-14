import ModalSection from '@components/ModalSection'
import StatusChip from '@components/StatusChip'

const counterTones = {
  later: 'upcoming',
  withoutDate: 'neutral',
  completed: 'success',
}

const TaskGroupSection = ({ id, group, title, count, children }) => (
  <ModalSection
    id={id}
    className={`attention-section attention-section--${group}`}
    title={<h2 className="task-group-title" data-tone={group}>{title}</h2>}
    titleClassName="card-title"
    titleRight={<StatusChip tone={counterTones[group] ?? group}>{count}</StatusChip>}
  >
    {children}
  </ModalSection>
)

export default TaskGroupSection
