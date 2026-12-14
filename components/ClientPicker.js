import { useAtomValue } from 'jotai'
import { modalsFuncAtom } from '@state/atoms'
import getPersonFullName from '@helpers/getPersonFullName'
import { formatPhoneWithPlus } from '@helpers/phoneUi'
import RelationSelect from './RelationSelect'

export default function ClientPicker({
  selectedClient, selectedClientId, onChange, clearTitle = 'Очистить выбор клиента',
  label = 'Клиент', placeholder = 'Не выбрано', showPhone = true,
  onSelect, onCreate, onEdit, colleague = false, ...field
}) {
  const { client } = useAtomValue(modalsFuncAtom)
  const name = getPersonFullName(selectedClient, { fallback: placeholder })
  return (
    <RelationSelect
      {...field}
      label={label}
      value={selectedClientId}
      selectTitle={colleague ? 'Выбрать коллегу' : 'Выбрать клиента'}
      onSelect={onSelect ?? (() => client.select(onChange))}
      viewTitle={colleague ? 'Просмотреть коллегу' : 'Просмотреть клиента'}
      onView={client?.view && (() => client.view(selectedClientId))}
      editTitle={colleague ? 'Редактировать коллегу' : 'Редактировать клиента'}
      onEdit={onEdit ?? (() => client.edit(selectedClientId))}
      clearTitle={clearTitle}
      onClear={() => onChange(null)}
      createTitle={colleague ? 'Создать нового коллегу' : 'Создать нового клиента'}
      onCreate={onCreate ?? (() => client.add((created) => {
        if (created?._id) onChange(created._id)
      }))}
    >
      <span className="block truncate" title={name}>{name}</span>
      {showPhone && selectedClient ? (
        <span className="block truncate text-sm text-gray-500">
          {formatPhoneWithPlus(selectedClient.phone) || 'Телефон не указан'}
        </span>
      ) : null}
    </RelationSelect>
  )
}
