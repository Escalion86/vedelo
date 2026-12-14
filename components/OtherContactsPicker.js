import fieldHelp from '@helpers/fieldHelp.json'
import ClientPicker from './ClientPicker'
import Input from '@components/Input'
import InputWrapper from '@components/InputWrapper'
import AddIconButton from '@components/AddIconButton'
import { faTrashAlt } from '@fortawesome/free-solid-svg-icons'
import IconActionButton from '@components/IconActionButton'

const OtherContactsPicker = ({
  contacts = [],
  clients = [],
  onChangeContact,
  disabled,
  onRemoveContact,
  onAddContact,
  label = 'Прочие контакты',
}) => (
  <InputWrapper label={label} help={fieldHelp['event.otherContacts']} fullWidth>
    <div className="flex w-full flex-col gap-2">
      {contacts.map((contact, index) => {
        const contactClient = clients.find(
          (client) => client._id === contact.clientId
        )
        return (
          <div
            key={`other-contact-${index}`}
            className="flex min-w-0 flex-col gap-2 rounded border border-gray-200 bg-gray-50 p-2"
          >
            <ClientPicker
              selectedClient={contactClient}
              selectedClientId={contact.clientId}
              label="Контакт"
              placeholder="Выберите клиента"
              onChange={(clientId) => onChangeContact(index, { clientId })}
              disabled={disabled}
              noMargin
            />
            <div className="flex w-full min-w-0 items-end gap-2">
              <Input
                label="Кем является"
                help={fieldHelp['event.contactRole']}
                value={contact.comment}
                onChange={(comment) => onChangeContact(index, { comment })}
                disabled={disabled}
                className="min-w-0 flex-1"
                inputClassName="min-w-0"
                noMargin
                fullWidth
              />
              <div className="flex shrink-0 items-center gap-1.5 pb-0.5">
                <IconActionButton
                  icon={faTrashAlt}
                  disabled={disabled}
                  onClick={() => onRemoveContact?.(index)}
                  title="Удалить контакт"
                  variant="danger"
                  size="sm"
                />
              </div>
            </div>
          </div>
        )
      })}
      <div className="flex w-full justify-end">
        <AddIconButton
          onClick={onAddContact}
          disabled={disabled}
          title="Добавить контакт"
          label="Добавить контакт"
          size="sm"
          className="px-3"
        />
      </div>
    </div>
  </InputWrapper>
)

export default OtherContactsPicker
