/* eslint-disable @next/next/no-img-element */
'use client'

import loadingAtom from '@state/atoms/loadingAtom'
import errorAtom from '@state/atoms/errorAtom'
import PropTypes from 'prop-types'
import CardButtons from '@components/CardButtons'
import CardOverlay from '@components/CardOverlay'
import CardActions from '@components/CardActions'
import TextLinesLimiter from '@components/TextLinesLimiter'
import formatMinutes from '@helpers/formatMinutes'
import { modalsFuncAtom } from '@state/atoms'
import { useAtomValue } from 'jotai'
import CabinetIcon from '@components/CabinetIcon'
import css from '@layouts/content/CatalogWorkspace.module.css'
import CardWrapper from '@components/CardWrapper'

const ServiceCard = ({ service, style, onView, selected }) => {
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const loading = useAtomValue(loadingAtom('service' + service?._id))
  const error = useAtomValue(errorAtom('service' + service?._id))

  if (!service) return null

  const durationLabel = service.duration
    ? formatMinutes(service.duration)
    : 'Не указана'
  const priceLabel =
    service.price != null
      ? `${Number(service.price).toLocaleString('ru-RU')} ₽`
      : null
  const description = service.description || 'Описание отсутствует'
  const previewImage =
    Array.isArray(service.images) && service.images.length > 0
      ? service.images[0]
      : null

  return (
    <CardWrapper
      role="group"
      style={style}
      recordId={service._id}
      outerClassName={onView ? css.serviceWrap : undefined}
      onClick={() =>
        !loading &&
        (onView ? onView(service._id) : modalsFunc.service?.view(service._id))
      }
      onSwipeLeft={() => !loading && modalsFunc.service?.edit(service._id)}
      onSwipeRight={() => !loading && modalsFunc.service?.delete(service._id)}
      className={
        onView
          ? `${css.service} ${selected ? css.chosen : ''}`
          : 'card-body-pad group flex h-full w-full cursor-pointer p-4 text-left hover:border-gray-300'
      }
    >
      <CardOverlay loading={loading} error={error} />
      <CardActions className={onView ? css.serviceMenu : undefined}>
        <CardButtons
          item={service}
          compactTriggerClassName={
            onView ? undefined : 'card-menu-trigger h-8 min-h-8 w-8'
          }
          typeOfItem="service"
          minimalActions
          alwaysCompact
          onEdit={() => modalsFunc.service?.edit(service._id)}
        />
      </CardActions>

      {onView ? (
        <>
          {previewImage ? (
            <img src={previewImage} alt="" className={css.serviceThumb} />
          ) : (
            <CabinetIcon name="layers" size={18} />
          )}
          <span className={css.copy}>
            <button type="button" className={css.serviceTitle} data-card-open disabled={loading}>
              {service.title || 'Без названия'}
            </button>
            <small>
            {priceLabel && <>{priceLabel} · </>}
            {service.duration ? durationLabel : 'Длительность не указана'}
            </small>
          </span>
        </>
      ) : (
        <div className="flex h-full w-full gap-3">
          {previewImage && (
            <img
              src={previewImage}
              alt="service"
              className="h-16 w-16 min-w-[64px] rounded-lg object-cover"
            />
          )}
          <div className="flex h-full w-full flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button type="button" data-card-open className="card-title text-left text-base" disabled={loading}>
                {service.title || 'Без названия'}
              </button>
            </div>
            <div className="card-meta flex flex-wrap gap-3 text-sm">
              <div>
                <span className="font-medium">Продолжительность:</span>{' '}
                {durationLabel}
              </div>
              {priceLabel && (
                <div>
                  <span className="font-medium">Цена:</span> {priceLabel}
                </div>
              )}
            </div>
            <TextLinesLimiter className="card-muted text-sm" lines={3}>
              {description}
            </TextLinesLimiter>
          </div>
        </div>
      )}
    </CardWrapper>
  )
}

ServiceCard.propTypes = {
  onView: PropTypes.func,
  selected: PropTypes.bool,
  service: PropTypes.shape({
    _id: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    title: PropTypes.string,
    description: PropTypes.string,
    images: PropTypes.arrayOf(PropTypes.string),
    duration: PropTypes.number,
  }).isRequired,
  style: PropTypes.shape({}),
}

ServiceCard.defaultProps = {
  style: null,
}

export default ServiceCard
