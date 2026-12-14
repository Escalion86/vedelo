import fieldHelp from '@helpers/fieldHelp.json'
import FieldHelp from '@components/FieldHelp'
import ErrorsList from '@components/ErrorsList'
import FormWrapper from '@components/FormWrapper'
import Input from '@components/Input'
import IconCheckBox from '@components/IconCheckBox'
import { DEFAULT_TARIFF } from '@helpers/constants'
import { TARIFF_MONTHS, allowedTariffMonths } from '@helpers/tariffMonths.mjs'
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
        <FormWrapper>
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
          <FormWrapper twoColumns>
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
            />
          </FormWrapper>
          {paid && (
            <fieldset className="mb-3 min-w-0">
              <legend className="text-sm font-semibold">Доступные сроки оплаты</legend>
              <div className="flex flex-wrap gap-x-3">
                {TARIFF_MONTHS.map((months) => {
                  const checked = allowedMonths.includes(months)
                  const label = months === 1 ? '1 месяц' : months + ' месяцев'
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
                      className="min-h-10 cursor-pointer rounded text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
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
                    ? `Тариф можно оплатить только за ${allowedMonths[0]} месяцев сразу.`
                    : 'Пользователь сможет выбрать только отмеченные сроки.'}
                  {!allowedMonths.includes(1) && ' Без помесячной оплаты продление только вручную.'}
                </p>
              )}
            </fieldset>
          )}
          <div className="grid gap-2">
            <div className="flex items-center gap-1">
            <button
              type="button"
              role="checkbox"
              aria-checked={allowClientReviews}
              onClick={() => setAllowClientReviews((prev) => !prev)}
              className="cursor-pointer rounded text-left focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              <IconCheckBox checked={allowClientReviews} label="Отзывы клиентов" noMargin />
            </button>
            <FieldHelp text={fieldHelp['admin.tariffReviews']} label="Отзывы клиентов" />
            </div>
            <IconCheckBox
              checked={allowCalendarSync}
              onClick={() => setAllowCalendarSync((prev) => !prev)}
              label="Синхронизация с календарем"
              noMargin
            />
            <IconCheckBox
              checked={allowStatistics}
              onClick={() => setAllowStatistics((prev) => !prev)}
              label="Просмотр статистики"
              noMargin
            />
            <IconCheckBox
              checked={allowDocuments}
              onClick={() => setAllowDocuments((prev) => !prev)}
              label="Работа с документами"
              noMargin
            />
            <IconCheckBox
              checked={allowTelephony}
              onClick={() => setAllowTelephony((prev) => !prev)}
              label="IP-телефония"
              noMargin
            />
            <div className="flex items-center gap-1">
              <button
                type="button"
                role="checkbox"
                aria-label="Помощник разговора"
                aria-checked={allowCallCoach}
                onClick={() => setAllowCallCoach((prev) => !prev)}
                className="cursor-pointer rounded text-left focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                <IconCheckBox checked={allowCallCoach} label="Помощник разговора" noMargin />
              </button>
              <FieldHelp text={getTariffFeatureHelp('allowCallCoach')} label="Помощник разговора" />
            </div>
            <IconCheckBox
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
                />
              </div>
            )}
            <IconCheckBox
              checked={allowProposals}
              onClick={() => setAllowProposals((prev) => !prev)}
              label="Коммерческие предложения"
              noMargin
            />
            <IconCheckBox
              checked={allowAvitoIntegration}
              onClick={() => setAllowAvitoIntegration((prev) => !prev)}
              label="Интеграция Avito"
              noMargin
            />
            <IconCheckBox
              checked={allowVkIntegration}
              onClick={() => setAllowVkIntegration((prev) => !prev)}
              label="Интеграция VK"
              noMargin
            />
            <IconCheckBox
              checked={allowTelegramIntegration}
              onClick={() => setAllowTelegramIntegration((prev) => !prev)}
              label="Интеграция Telegram"
              noMargin
            />
            <div className="flex items-center gap-1">
              <button
                type="button"
                role="checkbox"
                aria-label="Интернет-эквайринг Ozon Pay"
                aria-checked={allowOzonPayIntegration}
                onClick={() => setAllowOzonPayIntegration((prev) => !prev)}
                className="cursor-pointer rounded text-left focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                <IconCheckBox checked={allowOzonPayIntegration} label="Интернет-эквайринг Ozon Pay" noMargin />
              </button>
              <FieldHelp text={getTariffFeatureHelp('allowOzonPayIntegration')} label="Интернет-эквайринг Ozon Pay" />
            </div>
            <IconCheckBox
              checked={allowPublicLeadApi}
              onClick={() => setAllowPublicLeadApi((prev) => !prev)}
              label="Подключение сайта по API"
              noMargin
            />
            <IconCheckBox
              checked={hidden}
              onClick={() => setHidden((prev) => !prev)}
              label="Скрытый тариф"
              noMargin
            />
          </div>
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
