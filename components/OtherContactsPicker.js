import { useEffect, useState } from 'react'
import { useAtomValue } from 'jotai'
import { faTrashAlt } from '@fortawesome/free-regular-svg-icons'
import { faPencilAlt } from '@fortawesome/free-solid-svg-icons'
import { modalsFuncAtom } from '@state/atoms'
import fieldHelp from '@helpers/fieldHelp.json'
import getPersonFullName from '@helpers/getPersonFullName'
import { formatPhoneWithPlus } from '@helpers/phoneUi'
import formatRecordPhone from '../layouts/cards/RecordPhone'
import { CardActionsMenu, CardMenuItem } from './CardButtons'
import CabinetIcon from './CabinetIcon'
import RelationSelect from './RelationSelect'
import Input from './Input'
import InputWrapper from './InputWrapper'
import AddIconButton from './AddIconButton'

function contactName(client, id) {
  if (!id) return 'Выберите клиента'
  if (!client) return 'Клиент недоступен'
  return getPersonFullName(client, {
    fallback: formatRecordPhone(formatPhoneWithPlus(client.phone)) ||
      client.email || 'Клиент без имени',
  })
}

function contactDialog({ contact, client, selectClient, onSave }) {
  const editing = Boolean(contact)
  function ContactDetails({ setOnConfirmFunc, setDisableConfirm }) {
    const [selected, setSelected] = useState(client)
    const [comment, setComment] = useState(contact?.comment ?? '')
    const id = selected?._id ?? contact?.clientId
    const name = contactName(selected, id)

    useEffect(() => {
      setDisableConfirm(!id)
      setOnConfirmFunc(() => onSave({ clientId: id, comment: comment.trim() }))
    }, [id, comment, setDisableConfirm, setOnConfirmFunc])

    return (
      <div className="flex min-w-0 flex-col gap-3 pb-2">
        {editing ? (
          <RelationSelect
            label="Контакт"
            value={id}
            selectTitle="Выбрать клиента"
            onSelect={() => selectClient(setSelected)}
            noMargin
          >
            <span className="block py-1 [overflow-wrap:anywhere]">{name}</span>
          </RelationSelect>
        ) : (
          <div className="flex items-center gap-2 text-[var(--cabinet-ink)]">
            <CabinetIcon name="user" size={19} className="shrink-0 text-[var(--cabinet-accent)]" />
            <span className="font-medium [overflow-wrap:anywhere]">{name}</span>
          </div>
        )}
        <Input
          label="Кем является"
          ariaLabel="Кем является"
          placeholder="Необязательно, например организатор"
          help={fieldHelp['event.contactRole']}
          value={comment}
          onChange={setComment}
          noMargin
          fullWidth
        />
      </div>
    )
  }

  return {
    title: editing ? 'Изменить контакт' : 'Дополнительный контакт',
    compactConfirm: true,
    Children: ContactDetails,
    confirmButtonName: editing ? 'Сохранить' : 'Добавить',
    closeButtonName: 'Отмена',
    waitForConfirm: true,
  }
}

export default function OtherContactsPicker({
  contacts = [],
  clients = [],
  clientId,
  onChangeContact,
  disabled,
  onRemoveContact,
  onAddContact,
  label = 'Прочие контакты',
  compactOrder = false,
}) {
  const modals = useAtomValue(modalsFuncAtom)

  function openContact(index) {
    const contact = contacts[index]
    const excludeIds = [
      clientId,
      ...contacts.filter((_, i) => i !== index).map((item) => item.clientId),
    ]
    const selectClient = (onPick) =>
      modals.client.select(onPick, 'Выбор клиента', { excludeIds, returnClient: true })

    const showDialog = (client) => modals.custom(contactDialog({
      contact,
      client,
      selectClient,
      onSave: contact ? (value) => onChangeContact(index, value) : onAddContact,
    }))
    if (contact) showDialog(clients.find((item) => item._id === contact.clientId))
    else selectClient(showDialog)
  }

  return (
    <InputWrapper
      label={compactOrder ? undefined : label}
      data-extra-clients={compactOrder || undefined}
      help={fieldHelp['event.otherContacts']}
      fullWidth
    >
      <div className="flex w-full min-w-0 flex-col">
        {contacts.map(({ clientId: id, comment }, index) => {
          const client = clients.find((item) => item._id === id)
          const name = contactName(client, id)
          return (
            <div
              key={`${id}-${index}`}
              data-extra-contact-row
              className="flex min-w-0 items-center gap-2 border-t border-[var(--cabinet-divider)] py-1"
            >
              <button
                type="button"
                className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg py-1 text-left disabled:cursor-default"
                disabled={!client}
                onClick={() => modals.client.view(id)}
                aria-label={`Открыть клиента · ${name}`}
              >
                <CabinetIcon name="user" size={17} className="shrink-0 text-[var(--cabinet-muted)]" />
                <span className="min-w-0 text-sm leading-5 [overflow-wrap:anywhere]">
                  <span className="block font-medium text-[var(--cabinet-ink)]">{name}</span>
                  {comment?.trim() && (
                    <span className="block text-[13px] text-[var(--cabinet-muted)]">{comment}</span>
                  )}
                </span>
              </button>
              {!disabled && (
                <CardActionsMenu label={`Действия контакта · ${name}`}>
                  <CardMenuItem icon={faPencilAlt} tooltipText="Редактировать" onClick={() => openContact(index)} />
                  <CardMenuItem icon={faTrashAlt} tooltipText="Удалить" destructive onClick={() => onRemoveContact(index)} />
                </CardActionsMenu>
              )}
            </div>
          )
        })}
        <div className="flex w-full justify-end">
          <AddIconButton
            onClick={() => openContact()}
            disabled={disabled}
            title="Добавить контакт"
            label={compactOrder ? 'Дополнительный контакт' : 'Добавить контакт'}
            size="sm"
            className="px-3"
          />
        </div>
      </div>
    </InputWrapper>
  )
}
