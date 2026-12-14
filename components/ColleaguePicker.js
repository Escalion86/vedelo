import { useAtomValue } from 'jotai'
import { modalsFuncAtom } from '@state/atoms'
import useSnackbar from '@helpers/useSnackbar'
import ClientPicker from './ClientPicker'

export default function ColleaguePicker({
  selectedColleague, selectedColleagueId, onChange, ...field
}) {
  const { client } = useAtomValue(modalsFuncAtom)
  const snackbar = useSnackbar()

  const createColleague = (done, options) => {
    client.add((created) => {
      if (!created?._id) return
      if (created.clientType !== 'colleague') {
        snackbar.warning('Выберите клиента с типом «Коллега»')
        return
      }
      done(created)
    }, { ...options, initialClientDraft: { clientType: 'colleague' } })
  }

  return (
    <ClientPicker
      {...field}
      colleague
      label="Коллега"
      selectedClient={selectedColleague}
      selectedClientId={selectedColleagueId}
      onChange={onChange}
      onSelect={() => client.select(onChange, 'Выбор коллеги', {
        clientTypes: ['colleague'], createClient: createColleague,
      })}
      onCreate={() => createColleague((created) => onChange(created._id))}
      onEdit={() => client.edit(selectedColleagueId, (saved) => {
        if (saved?._id) onChange(saved.clientType === 'colleague' ? saved._id : null)
      })}
      clearTitle="Очистить выбор коллеги"
    />
  )
}
