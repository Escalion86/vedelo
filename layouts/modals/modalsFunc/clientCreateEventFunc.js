import CreateMenuGroups from '@components/CreateMenuGroups'
import useEventCreateMenu from '@helpers/useEventCreateMenu'

const ClientCreateEventModal = ({ client, closeModal }) => {
  const { items, draftModals } = useEventCreateMenu(client, closeModal)

  return (
    <div className="mx-auto flex w-full max-w-sm flex-col gap-3 py-2">
      {draftModals}
      <CreateMenuGroups items={items} autoFocus />
    </div>
  )
}

const clientCreateEventFunc = (client, terms) => ({
  title: `Создать ${terms.accusative}, задачу или событие`,
  Children: ClientCreateEventModal,
  childrenProps: { client },
  onlyCloseButtonShow: true,
  closeButtonName: 'Отмена',
})

export default clientCreateEventFunc
