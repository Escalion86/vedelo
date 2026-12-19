import fieldHelp from '@helpers/fieldHelp.json'
import ErrorsList from '@components/ErrorsList'
import FormWrapper from '@components/FormWrapper'
import Input from '@components/Input'
import IconCheckBox from '@components/IconCheckBox'
import { DEFAULT_TARIFF } from '@helpers/constants'
import { TARIFF_MONTHS, allowedTariffMonths, tariffMonthsLabel } from '@helpers/tariffMonths.mjs'
import { getTariffFeatureHelp } from '@helpers/tariffFeatureHelp'
import useErrors from '@helpers/useErrors'
import itemsFuncAtom from '@state/atoms/itemsFuncAtom'
import tariffSelector from '@state/selectors/tariffSelector'
import { useEffect, useRef, useState } from 'react'
import { useAtomValue } from 'jotai'

const tariffFunc = (tariffId, clone = false) => {
  const TariffModal = ({
    closeModal,
    setOnConfirmFunc,
    setOnShowOnCloseConfirmDialog,
    setDisableConfirm,
  }) => {
    const tariff = useAtomValue(tariffSelector(tariffId))
    const setTariff = useAtomValue(itemsFuncAtom).tariff.set

    const [title, setTitle] = useState(tariff?.title ?? DEFAULT_TARIFF.title)
    const [eventsPerMonth, setEventsPerMonth] = useState(
      tariff?.eventsPerMonth ?? DEFAULT_TARIFF.eventsPerMonth
    )
    const [price, setPrice] = useState(tariff?.price ?? DEFAULT_TARIFF.price)
    const paid = Number(price) > 0
    const originalMonths = Number(tariff?.price) > 0 ? allowedTariffMonths(tariff) : TARIFF_MONTHS
    const [allowedMonths, setAllowedMonths] = useState(originalMonths)
    const monthsChanged = paid && allowedMonths.join() !== originalMonths.join()
    const missingMonths = paid && !allowedMonths.length
    const [allowCalendarSync, setAllowCalendarSync] = useState(
      tariff?.allowCalendarSync ?? DEFAULT_TARIFF.allowCalendarSync
    )
    const [allowStatistics, setAllowStatistics] = useState(
      tariff?.allowStatistics ?? DEFAULT_TARIFF.allowStatistics
    )
    const [allowDocuments, setAllowDocuments] = useState(
      tariff?.allowDocuments ?? DEFAULT_TARIFF.allowDocuments
    )
    const [allowClientReviews, setAllowClientReviews] = useState(tariff?.allowClientReviews === true)
    const [allowProposals, setAllowProposals] = useState(
      tariff?.allowProposals ?? tariff?.allowDocuments ?? DEFAULT_TARIFF.allowProposals
    )
    const [allowTelephony, setAllowTelephony] = useState(
      tariff?.allowTelephony ?? DEFAULT_TARIFF.allowTelephony
    )
    const [allowCallCoach, setAllowCallCoach] = useState(
      tariff?.allowCallCoach === true
    )
    const [allowAi, setAllowAi] = useState(
      tariff?.allowAi ?? DEFAULT_TARIFF.allowAi
    )
    const [aiIncludedRubPerMonth, setAiIncludedRubPerMonth] = useState(
      tariff?.aiIncludedRubPerMonth ?? DEFAULT_TARIFF.aiIncludedRubPerMonth
    )
    const aiIncludedRubPerMonthValue = allowAi
      ? Math.max(0, Math.round(Number(aiIncludedRubPerMonth) || 0))
      : 0
    const [allowAvitoIntegration, setAllowAvitoIntegration] = useState(
      tariff?.allowAvitoIntegration ?? DEFAULT_TARIFF.allowAvitoIntegration
    )
    const [allowVkIntegration, setAllowVkIntegration] = useState(
      tariff?.allowVkIntegration ?? DEFAULT_TARIFF.allowVkIntegration
    )
    const [allowTelegramIntegration, setAllowTelegramIntegration] = useState(
      tariff?.allowTelegramIntegration ??
        DEFAULT_TARIFF.allowTelegramIntegration
    )
    const [allowOzonPayIntegration, setAllowOzonPayIntegration] = useState(
      tariff?.allowOzonPayIntegration === true
    )
    const [allowPublicLeadApi, setAllowPublicLeadApi] = useState(
      tariff?.allowPublicLeadApi ?? DEFAULT_TARIFF.allowPublicLeadApi
    )
    const [hidden, setHidden] = useState(
      tariff?.hidden ?? DEFAULT_TARIFF.hidden
    )

    const [errors, checkErrors, , removeError] = useErrors()
    const onClickConfirmRef = useRef(null)

    useEffect(() => {
      onClickConfirmRef.current = async () => {
        if (!missingMonths && !checkErrors({ title })) {
          closeModal()
          await setTariff(
            {
              _id: tariff?._id,
              title,
              eventsPerMonth,
              price,
              ...(paid ? { allowedMonths } : {}),
              allowCalendarSync,
              allowStatistics,
              allowDocuments,
              allowProposals,
              allowClientReviews,
              allowTelephony,
              allowCallCoach,
              allowAi,
              aiIncludedRubPerMonth: aiIncludedRubPerMonthValue,
              allowAvitoIntegration,
              allowVkIntegration,
              allowTelegramIntegration,
              allowOzonPayIntegration,
              allowPublicLeadApi,
              hidden,
            },
            clone
          )
        }
      }
    }, [
      allowCalendarSync,
      allowDocuments,
      allowProposals,
      allowClientReviews,
      allowAvitoIntegration,
      allowStatistics,
      allowTelephony,
      allowCallCoach,
      allowAi,
      aiIncludedRubPerMonthValue,
      allowVkIntegration,
      allowTelegramIntegration,
      allowOzonPayIntegration,
      allowPublicLeadApi,
      checkErrors,
      closeModal,
      eventsPerMonth,
      hidden,
      price,
      paid,
      allowedMonths,
      missingMonths,
      setTariff,
      tariff?._id,
      title,
    ])

    useEffect(() => {
      const isFormChanged =
        clone ||
        monthsChanged ||
        tariff?.title !== title ||
        tariff?.eventsPerMonth !== eventsPerMonth ||
        tariff?.price !== price ||
        tariff?.allowCalendarSync !== allowCalendarSync ||
        tariff?.allowStatistics !== allowStatistics ||
        tariff?.allowDocuments !== allowDocuments ||
        (tariff?.allowClientReviews === true) !== allowClientReviews ||
        (tariff?.allowProposals ?? tariff?.allowDocuments) !== allowProposals ||
        tariff?.allowTelephony !== allowTelephony ||
        (tariff?.allowCallCoach === true) !== allowCallCoach ||
        tariff?.allowAi !== allowAi ||
        (Number(tariff?.aiIncludedRubPerMonth ?? 0) || 0) !==
          aiIncludedRubPerMonthValue ||
        tariff?.allowAvitoIntegration !== allowAvitoIntegration ||
        tariff?.allowVkIntegration !== allowVkIntegration ||
        tariff?.allowTelegramIntegration !== allowTelegramIntegration ||
        (tariff?.allowOzonPayIntegration === true) !== allowOzonPayIntegration ||
        tariff?.allowPublicLeadApi !== allowPublicLeadApi ||
        tariff?.hidden !== hidden

      setOnConfirmFunc(
        isFormChanged ? () => onClickConfirmRef.current?.() : undefined
      )
      setOnShowOnCloseConfirmDialog(isFormChanged)
      setDisableConfirm(!isFormChanged || missingMonths)
    }, [
      allowCalendarSync,
      allowDocuments,
      allowProposals,
      allowClientReviews,
      allowAvitoIntegration,
      allowStatistics,
      allowTelephony,
      allowCallCoach,
      allowAi,
      aiIncludedRubPerMonthValue,
      allowVkIntegration,
      allowTelegramIntegration,
      allowOzonPayIntegration,
      allowPublicLeadApi,
      eventsPerMonth,
      hidden,
      price,
      monthsChanged,
      missingMonths,
      setDisableConfirm,
      setOnConfirmFunc,
      setOnShowOnCloseConfirmDialog,
      tariff?.allowCalendarSync,
      tariff?.allowAvitoIntegration,
      tariff?.allowDocuments,
      tariff?.allowProposals,
      tariff?.allowClientReviews,
      tariff?.allowTelephony,
      tariff?.allowCallCoach,
      tariff?.allowAi,
      tariff?.aiIncludedRubPerMonth,
      tariff?.allowStatistics,
      tariff?.allowVkIntegration,
      tariff?.allowTelegramIntegration,
      tariff?.allowOzonPayIntegration,
      tariff?.allowPublicLeadApi,
      tariff?.eventsPerMonth,
      tariff?.hidden,
      tariff?.price,
      tariff?.title,
      title,
    ])

    return (
      <>
        <FormWrapper className="cabinet-tariff-form">
          <Input
            label="Название тарифа"
            type="text"
            value={title}
            onChange={(value) => {
              removeError('title')
              setTitle(value)
            }}
            error={errors.title}
            required
          />
          <div className="grid min-w-0 gap-x-3 tablet:grid-cols-2">
            <Input
              label="Мероприятий в месяц"
              help={fieldHelp['admin.tariffMonthlyLimit']}
              type="number"
              value={eventsPerMonth}
              onChange={(value) => {
                removeError('eventsPerMonth')
                setEventsPerMonth(value)
              }}
              min={0}
              step={1}
              fullWidth
            />
            <Input
              label="Стоимость в месяц (₽)"
              type="number"
              value={price}
              onChange={(value) => {
                removeError('price')
                setPrice(value)
              }}
              min={0}
              step={100}
              fullWidth
            />
          </div>
          {paid && (
            <fieldset className="cabinet-feature-group @container">
              <legend className="text-sm font-semibold">Доступные сроки оплаты</legend>
              <div className="cabinet-periods grid grid-cols-2 @lg:grid-cols-4">
                {TARIFF_MONTHS.map((months) => {
                  const checked = allowedMonths.includes(months)
                  const label = tariffMonthsLabel(months)
                  return (
                    <button
                      key={months}
                      type="button"
                      role="checkbox"
                      aria-checked={checked}
                      aria-label={label}
                      onClick={() => setAllowedMonths((current) =>
                        TARIFF_MONTHS.filter((value) =>
                          value === months ? !current.includes(value) : current.includes(value)
                        )
                      )}
                      className="min-h-10 cursor-pointer text-sm"
                    >
                      <IconCheckBox checked={checked} label={label} noMargin />
                    </button>
                  )
                })}
              </div>
              {missingMonths ? (
                <p role="alert" className="text-danger text-sm">Выберите хотя бы один срок оплаты</p>
              ) : (
                <p className="text-sm text-gray-500">
                  {allowedMonths.length === 1 && allowedMonths[0] !== 1
                    ? `Тариф можно оплатить только за ${tariffMonthsLabel(allowedMonths[0])} сразу.`
                    : 'Пользователь сможет выбрать только отмеченные сроки.'}
                  {!allowedMonths.includes(1) && ' Без помесячной оплаты продление только вручную.'}
                </p>
              )}
            </fieldset>
          )}
          <fieldset className="cabinet-feature-group">
            <legend>Возможности тарифа</legend>
            <IconCheckBox
              interactive
              checked={allowClientReviews}
              onClick={() => setAllowClientReviews((prev) => !prev)}
              label="Отзывы клиентов"
              help={fieldHelp['admin.tariffReviews']}
              noMargin
            />
            <IconCheckBox
              interactive
              checked={allowCalendarSync}
              onClick={() => setAllowCalendarSync((prev) => !prev)}
              label="Синхронизация с календарем"
              noMargin
            />
            <IconCheckBox
              interactive
              checked={allowStatistics}
              onClick={() => setAllowStatistics((prev) => !prev)}
              label="Просмотр статистики"
              noMargin
            />
            <IconCheckBox
              interactive
              checked={allowDocuments}
              onClick={() => setAllowDocuments((prev) => !prev)}
              label="Работа с документами"
              noMargin
            />
            <IconCheckBox
              interactive
              checked={allowTelephony}
              onClick={() => setAllowTelephony((prev) => !prev)}
              label="IP-телефония"
              noMargin
            />
            <IconCheckBox
              interactive
              checked={allowCallCoach}
              onClick={() => setAllowCallCoach((prev) => !prev)}
              label="Помощник разговора"
              help={getTariffFeatureHelp('allowCallCoach')}
              noMargin
            />
            <IconCheckBox
              interactive
              checked={allowAi}
              onClick={() => setAllowAi((prev) => !prev)}
              label="ИИ-возможности"
              noMargin
            />
            {allowAi && (
              <div className="pl-6">
                <Input
                  label="ИИ включён на сумму (₽/мес)"
                  help="Сколько рублей себестоимости ИИ в месяц берёт на себя сервис. 0 — ИИ не включён, запросы оплачиваются с баланса пользователя. Свыше указанной суммы запросы тоже уходят на баланс."
                  type="number"
                  value={aiIncludedRubPerMonth}
                  onChange={(value) => setAiIncludedRubPerMonth(value)}
                  min={0}
                  step={100}
                  fullWidth
                />
              </div>
            )}
            <IconCheckBox
              interactive
              checked={allowProposals}
              onClick={() => setAllowProposals((prev) => !prev)}
              label="Коммерческие предложения"
              noMargin
            />
          </fieldset>
          <fieldset className="cabinet-feature-group">
            <legend>Интеграции</legend>
            <IconCheckBox
              interactive
              checked={allowAvitoIntegration}
              onClick={() => setAllowAvitoIntegration((prev) => !prev)}
              label="Интеграция Avito"
              noMargin
            />
            <IconCheckBox
              interactive
              checked={allowVkIntegration}
              onClick={() => setAllowVkIntegration((prev) => !prev)}
              label="Интеграция VK"
              noMargin
            />
            <IconCheckBox
              interactive
              checked={allowTelegramIntegration}
              onClick={() => setAllowTelegramIntegration((prev) => !prev)}
              label="Интеграция Telegram"
              noMargin
            />
            <IconCheckBox
              interactive
              checked={allowOzonPayIntegration}
              onClick={() => setAllowOzonPayIntegration((prev) => !prev)}
              label="Интернет-эквайринг Ozon Pay"
              help={getTariffFeatureHelp('allowOzonPayIntegration')}
              noMargin
            />
            <IconCheckBox
              interactive
              checked={allowPublicLeadApi}
              onClick={() => setAllowPublicLeadApi((prev) => !prev)}
              label="Подключение сайта по API"
              noMargin
            />
          </fieldset>
          <fieldset className="cabinet-feature-group">
            <legend>Видимость</legend>
            <IconCheckBox
              interactive
              checked={hidden}
              onClick={() => setHidden((prev) => !prev)}
              label="Скрытый тариф"
              noMargin
            />
          </fieldset>
        </FormWrapper>
        <ErrorsList errors={errors} />
      </>
    )
  }

  return {
    title: `${tariffId && !clone ? 'Редактирование' : 'Создание'} тарифа`,
    confirmButtonName: tariffId && !clone ? 'Применить' : 'Создать',
    Children: TariffModal,
  }
}

export default tariffFunc
