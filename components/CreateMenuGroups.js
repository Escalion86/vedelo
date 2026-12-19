'use client'

import { useId } from 'react'
import { motion } from 'framer-motion'
import AiBadge from '@components/AiBadge'
import AppButton from '@components/AppButton'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'

export const groupCreateItems = (items, terms) => [
  {
    key: 'money',
    title: 'Транзакции',
    items: items.filter((item) => item.group === 'money'),
  },
  {
    key: 'work',
    title: `Заявка или ${terms.label}`,
    items: items
      .filter((item) => !item.group && !item.usesAi)
      .map((item) => item.key === 'confirmed-work'
        ? { ...item, label: terms.labelCapitalized }
        : item),
  },
  {
    key: 'quick',
    title: 'Быстрый ввод',
    items: items.filter((item) => item.usesAi),
  },
  {
    key: 'personal',
    title: 'Задачи и события',
    items: items.filter((item) => item.group === 'personal'),
  },
].filter((group) => group.items.length > 0)

const CreateMenuGroups = ({ items, onClose, autoFocus = false }) => {
  const id = useId()
  const terms = useWorkItemTerminology()
  return groupCreateItems(items, terms).map((group, index) => (
    <motion.section
      key={group.key}
      role="group"
      aria-labelledby={id + group.key}
      className="ui-surface-card create-menu-group w-full shrink-0 overflow-hidden rounded-2xl"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16, delay: index * 0.04 }}
    >
      <h3 id={id + group.key} className="create-menu-title text-sm font-bold">
        {group.title}
      </h3>
      <div className={['money', 'personal'].includes(group.key) ? 'grid grid-cols-2 gap-1 p-1' : 'p-1'}>
        {group.items.map((item, row) => (
          <AppButton
            key={item.key}
            variant="ghost"
            fullWidth
            autoFocus={autoFocus && index === 0 && row === 0}
            className="create-menu-action min-h-11 cursor-pointer justify-start gap-3 rounded-xl px-3 text-left"
            onClick={(event) => {
              event.stopPropagation()
              onClose?.()
              item.onClick()
            }}
          >
            <span className="create-menu-icon">
              {item.icon}
            </span>
            <span className="min-w-0 flex-1">{item.label}</span>
            {item.usesAi ? <AiBadge /> : null}
          </AppButton>
        ))}
      </div>
    </motion.section>
  ))
}

export default CreateMenuGroups
