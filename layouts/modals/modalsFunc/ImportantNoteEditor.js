import { useEffect, useRef, useState } from 'react'
import Section from '@components/CompactEventSection'
import CabinetIcon from '@components/CabinetIcon'
import Textarea from '@components/Textarea'
import { IMPORTANT_NOTE_MAX_LENGTH } from '@helpers/eventImportantNote.mjs'

export default function ImportantNoteEditor({ value, onChange, locked, compact = false }) {
  const [opened, setOpened] = useState(false)
  const editor = useRef(null)
  const moveFocus = useRef(false)
  const expanded = compact || opened || Boolean(value)
  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    editor.current?.querySelector(expanded ? 'textarea' : 'button')?.focus()
  }, [expanded])

  if (locked && !value) return null
  const pin = <CabinetIcon name="pushpin" size={16} />
  const action = 'inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-(--cabinet-accent) hover:bg-(--cabinet-selected) focus-visible:outline-2 focus-visible:outline-(--cabinet-accent)'
  const contents = (
    <div ref={editor} className="min-w-0 py-1">
      {expanded ? (
        <>
          <Textarea
            label={compact ? undefined : <span className="flex items-center gap-1.5 text-(--cabinet-accent)">{pin}Важно</span>}
            ariaLabel="Важно"
            disabled={locked}
            inputClassName="min-w-0 resize-y"
            value={value}
            onChange={(text) => {
              setOpened(true)
              onChange(text)
            }}
            maxLength={IMPORTANT_NOTE_MAX_LENGTH}
            fullWidth
            smallMargin
          />
          {!locked && (
            <div className="flex items-center justify-between gap-2">
              <span className="px-1 text-xs tabular-nums text-(--cabinet-muted)">
                {value.length} / {IMPORTANT_NOTE_MAX_LENGTH}
              </span>
              <button
                type="button"
                className={action}
                aria-label="Убрать важное"
                onClick={() => {
                  if (compact) {
                    const section = editor.current?.closest('details')
                    if (section) {
                      section.open = false
                      section.querySelector('summary')?.focus()
                    }
                  } else {
                    moveFocus.current = true
                  }
                  setOpened(false)
                  onChange('')
                }}
              >
                Убрать
              </button>
            </div>
          )}
        </>
      ) : (
        <button
          type="button"
          className={action}
          onClick={() => {
            moveFocus.current = true
            setOpened(true)
          }}
        >
          {pin}Добавить важное
        </button>
      )}
    </div>
  )
  if (!compact) return contents
  return (
    <Section
      title="Важное"
      icon="pushpin"
      summary={value.trim() ? <span className="font-medium text-(--cabinet-accent)">Есть заметка</span> : 'Добавить заметку'}
    >
      {contents}
    </Section>
  )
}
