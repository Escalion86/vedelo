'use client'

import loadingAtom from '@state/atoms/loadingAtom'
import errorAtom from '@state/atoms/errorAtom'
import PropTypes from 'prop-types'
import CardButtons from '@components/CardButtons'
import CardOverlay from '@components/CardOverlay'
import CardActions from '@components/CardActions'
import IconCheckBox from '@components/IconCheckBox'
import TariffFeatureLabel from '@components/TariffFeatureLabel'
import { formatAiIncludedRowLabel } from '@helpers/tariffFeatureHelp'
import { useAtomValue } from 'jotai'
import CardWrapper from '@components/CardWrapper'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import { formatAiIncludedSentence } from '@helpers/aiIncludedEstimate.mjs'
import { allowedTariffMonths, tariffMonthsLabel } from '@helpers/tariffMonths.mjs'

const formatPrice = (price) => {
  if (!price || Number(price) === 0) return 'Бесплатно'
  return `${Number(price).toLocaleString('ru-RU')} ₽/мес`
}

const joinMonths = new Intl.ListFormat('ru-RU', { type: 'disjunction' })

const formatPaymentTerms = (tariff) => {
  const months = allowedTariffMonths(tariff)
  if (!months.length) return 'Нет доступных сроков оплаты'
  if (months.length === 1) return months[0] === 1
    ? 'Только помесячная оплата'
    : `Оплата только за ${tariffMonthsLabel(months[0])}`
  return `Оплата за ${joinMonths.format(months.map(tariffMonthsLabel))}`
}

const formatEventsLimit = (limit, terms) => {
  if (!Number.isFinite(limit) || Number(limit) === 0) {
    return `Без ограничений по ${terms.pluralDative}`
  }
  return `До ${limit} ${terms.pluralGenitive} в месяц`
}

const TariffCard = ({ tariff, style, onEdit, onDelete }) => {
  const loading = useAtomValue(loadingAtom('tariff' + tariff?._id))
  const error = useAtomValue(errorAtom('tariff' + tariff?._id))
  const terms = useWorkItemTerminology()
  if (!tariff) return null

  return (
    <CardWrapper
      style={style}
      onClick={() => !loading && onEdit?.()}
      onSwipeLeft={() => !loading && onEdit?.()}
      onSwipeRight={() => !loading && onDelete?.()}
      className="card-body-pad group flex w-full cursor-pointer p-4 text-left hover:border-gray-300"
    >
      <CardOverlay loading={loading} error={error} />
      <CardActions>
        <CardButtons
          item={tariff}
          compactTriggerClassName="card-menu-trigger h-10 min-h-10 w-10"
          typeOfItem="tariff"
          minimalActions
          alwaysCompact
          onEdit={onEdit}
          onDelete={onDelete}
        />
      </CardActions>
      <div className="flex w-full flex-col gap-3 pr-12 sm:pr-24">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="card-title text-base">
              {tariff.title || 'Без названия'}
            </div>
            <div className="card-muted mt-1 text-sm">
              {formatEventsLimit(tariff.eventsPerMonth, terms)}
            </div>
            {tariff.price > 0 && (
              <div className="card-muted mt-1 text-sm">
                {formatPaymentTerms(tariff)}
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {tariff.hidden && (
              <span className="rounded-full border border-gray-300 bg-gray-50 px-3 py-1 text-xs font-semibold text-gray-600">
                Скрытый
              </span>
            )}
            <div className="card-title text-lg font-semibold">
              {formatPrice(tariff.price)}
            </div>
          </div>
        </div>
        <div className="card-meta grid gap-2 text-sm sm:grid-cols-2">
          <IconCheckBox
            checked={tariff.allowCalendarSync}
            label={<TariffFeatureLabel label="Синхронизация с календарем" helpKey="allowCalendarSync" tariff={tariff} />}
            readOnly
            noMargin
          />
          <IconCheckBox
            checked={tariff.allowStatistics}
            label={<TariffFeatureLabel label="Просмотр статистики" helpKey="allowStatistics" tariff={tariff} />}
            readOnly
            noMargin
          />
          <IconCheckBox
            checked={tariff.allowDocuments}
            label={<TariffFeatureLabel label="Работа с документами" helpKey="allowDocuments" tariff={tariff} />}
            readOnly
            noMargin
          />
          <IconCheckBox
            checked={tariff.allowTelephony}
            label={<TariffFeatureLabel label="IP-телефония" helpKey="allowTelephony" tariff={tariff} />}
            readOnly
            noMargin
          />
          <IconCheckBox
            checked={tariff.allowCallCoach === true}
            label={<TariffFeatureLabel label="Помощник разговора" helpKey="allowCallCoach" tariff={tariff} />}
            readOnly
            noMargin
          />
          <IconCheckBox
            checked={tariff.allowAi}
            label={
              <TariffFeatureLabel
                label={formatAiIncludedRowLabel(tariff, 'ИИ-возможности')}
                helpKey="allowAi"
                tariff={tariff}
              />
            }
            readOnly
            noMargin
          />
          {tariff.aiIncludedEstimate?.enabled ? (
            <div className="text-xs leading-5 text-gray-500">
              * {formatAiIncludedSentence(tariff.aiIncludedEstimate)}.{' '}
              {tariff.aiIncludedEstimate.note}
            </div>
          ) : null}
          <IconCheckBox
            checked={tariff.allowAvitoIntegration}
            label={<TariffFeatureLabel label="Интеграция Avito" helpKey="allowAvitoIntegration" tariff={tariff} />}
            readOnly
            noMargin
          />
          <IconCheckBox
            checked={tariff.allowVkIntegration}
            label={<TariffFeatureLabel label="Интеграция VK" helpKey="allowVkIntegration" tariff={tariff} />}
            readOnly
            noMargin
          />
          <IconCheckBox
            checked={tariff.allowProposals ?? tariff.allowDocuments}
            label={<TariffFeatureLabel label="Коммерческие предложения" helpKey="allowProposals" tariff={tariff} />}
            readOnly
            noMargin
          />
          <IconCheckBox
            checked={tariff.allowClientReviews === true}
            label={<TariffFeatureLabel label="Отзывы клиентов" helpKey="allowClientReviews" tariff={tariff} />}
            readOnly
            noMargin
          />
          <IconCheckBox
            checked={tariff.allowTelegramIntegration}
            label={<TariffFeatureLabel label="Интеграция Telegram" helpKey="allowTelegramIntegration" tariff={tariff} />}
            readOnly
            noMargin
          />
          <IconCheckBox
            checked={tariff.allowOzonPayIntegration === true}
            label={<TariffFeatureLabel label="Интернет-эквайринг Ozon Pay" helpKey="allowOzonPayIntegration" tariff={tariff} />}
            readOnly
            noMargin
          />
          <IconCheckBox
            checked={tariff.allowPublicLeadApi}
            label={<TariffFeatureLabel label="Подключение сайта по API" helpKey="allowPublicLeadApi" tariff={tariff} />}
            readOnly
            noMargin
          />
        </div>
      </div>
    </CardWrapper>
  )
}

TariffCard.propTypes = {
  tariff: PropTypes.shape({
    _id: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    title: PropTypes.string,
    eventsPerMonth: PropTypes.number,
    price: PropTypes.number,
    allowedMonths: PropTypes.arrayOf(PropTypes.number),
    allowCalendarSync: PropTypes.bool,
    allowStatistics: PropTypes.bool,
    allowDocuments: PropTypes.bool,
    allowProposals: PropTypes.bool,
    allowClientReviews: PropTypes.bool,
    allowTelephony: PropTypes.bool,
    allowCallCoach: PropTypes.bool,
    allowAi: PropTypes.bool,
    aiIncludedRubPerMonth: PropTypes.number,
    aiIncludedEstimate: PropTypes.shape({
      enabled: PropTypes.bool,
      includedRub: PropTypes.number,
      note: PropTypes.string,
    }),
    allowAvitoIntegration: PropTypes.bool,
    allowVkIntegration: PropTypes.bool,
    allowTelegramIntegration: PropTypes.bool,
    allowOzonPayIntegration: PropTypes.bool,
    allowPublicLeadApi: PropTypes.bool,
    hidden: PropTypes.bool,
  }).isRequired,
  style: PropTypes.shape({}),
  onEdit: PropTypes.func.isRequired,
  onDelete: PropTypes.func.isRequired,
}

TariffCard.defaultProps = {
  style: null,
}

export default TariffCard
