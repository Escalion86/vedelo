import CabinetIcon from '@components/CabinetIcon'
import CardButtons from '@components/CardButtons'
import ImageGallery from '@components/ImageGallery'
import Notice from '@components/Notice'
import formatMinutes from '@helpers/formatMinutes'
import { formatMoney } from '@helpers/formatMoney'
import serviceGroupsAtom from '@state/atoms/serviceGroupsAtom'
import styles from './RecordDetails.module.css'
import details from './ContactDetails.module.css'
import catalog from '../../content/CatalogWorkspace.module.css'
import serviceSelector from '@state/selectors/serviceSelector'
import { useEffect } from 'react'
import { useAtomValue } from 'jotai'
import { modalsFuncAtom } from '@state/atoms'

const CardButtonsComponent = ({ service, onEdit }) => (
  <CardButtons
    item={service}
    typeOfItem="service"
    minimalActions
    alwaysCompact
    onEdit={onEdit}
    dropDownPlacement="left"
  />
)

const serviceViewFunc = (serviceId) => {
  const ServiceViewModal = ({ setTopLeftComponent }) => {
    const service = useAtomValue(serviceSelector(serviceId))
    const group = useAtomValue(serviceGroupsAtom).find(
      (item) => item._id === service?.groupId
    )
    const { service: actions } = useAtomValue(modalsFuncAtom)

    useEffect(() => {
      if (setTopLeftComponent)
        setTopLeftComponent(() => (
          <CardButtonsComponent
            service={service}
            onEdit={() => actions?.edit?.(serviceId)}
          />
        ))
    }, [service, actions, setTopLeftComponent])

    if (!service || !serviceId)
      return <Notice tone="warning">Услуга не найдена</Notice>

    return (
      <div className={styles.view}>
        <div className={details.heading}>
          <h2 className="min-w-0 flex-1">{service.title || 'Без названия'}</h2>
          {!setTopLeftComponent && (
            <CardButtonsComponent
              service={service}
              onEdit={() => actions?.edit?.(serviceId)}
            />
          )}
        </div>
        <p className={catalog.muted}>{group?.title || 'Без группы'}</p>
        <ImageGallery images={service.images} />
        <div className={catalog.box}>
          <p className={catalog.muted}>Стоимость</p>
          <div className={catalog.amount}>
            {service.price != null ? formatMoney(service.price) : 'Не указана'}
          </div>
          <p className={catalog.muted}>
            {formatMinutes(Number(service.duration)) ||
              'Длительность не указана'}
          </p>
        </div>
        <p className={catalog.description}>
          {service.description || 'Описание отсутствует'}
        </p>
        {actions?.edit && (
          <button
            type="button"
            className={styles.action}
            onClick={() => actions.edit(serviceId)}
          >
            <CabinetIcon name="edit" size={17} /> Изменить
          </button>
        )}
        <p className={catalog.muted}>ID · {service._id}</p>
      </div>
    )
  }

  return {
    title: 'Услуга',
    confirmButtonName: 'Закрыть',
    showDecline: false,
    onConfirm: true,
    Children: ServiceViewModal,
  }
}

export default serviceViewFunc
