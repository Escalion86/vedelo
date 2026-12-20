'use client'

import fieldHelp from '@helpers/fieldHelp.json'
import TelegramPushAudience from '@components/TelegramPushAudience'
import TelegramQuestionnaireSettings from '@components/TelegramQuestionnaireSettings'
import RadistSettings, { RadistGuide, useRadistStatus } from '@components/RadistSettings'
import { normalizeTelegramPushAudience } from '@helpers/telegramPushAudience.mjs'

import { ServiceRow, ServiceTabs, ServiceWorkspace } from './CabinetServices'
import styles from './CabinetServices.module.css'
import { Children, useCallback, useEffect, useMemo, useState } from 'react'
import CabinetIcon from '@components/CabinetIcon'
import Link from 'next/link'
import Image from 'next/image'
import { useAtom, useAtomValue } from 'jotai'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  faBookOpen,
  faPencilAlt,
  faTrash,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import Input from '@components/Input'
import CopyField from '@components/CopyField'
import Select from '@components/Select'
import AppButton from '@components/AppButton'
import IconCheckBox from '@components/IconCheckBox'
import IconActionButton from '@components/IconActionButton'
import CallCoachLineSettings from '@components/CallCoachLineSettings'
import { canUseCallCoach } from '@helpers/callCoachAccess'
import LocalAiSettings from '@components/LocalAiSettings'
import Notice from '@components/Notice'
import GoogleCalendarSettings from '@components/GoogleCalendarSettings'
import OzonPaySettings, { useOzonPaySettings } from '@components/OzonPaySettings'
import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import tariffsAtom from '@state/atoms/tariffsAtom'
import { modalsFuncAtom } from '@state/atoms'
import { postData } from '@helpers/CRUD'
import { apiJson } from '@helpers/apiClient'
import { resolveServerSyncDisabled } from '@helpers/serverSyncMode'
import useSnackbar from '@helpers/useSnackbar'
import { getUserTariffAccess } from '@helpers/tariffAccess'
import { formatMoney } from '@helpers/formatMoney'
import ReactMarkdown from 'react-markdown'

const getCustomValue = (custom, key) => {
  if (!custom) return undefined
  if (typeof custom.get === 'function') return custom.get(key)
  return custom[key]
}

const generateApiKey = () => {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return `lead_${crypto.randomUUID().replace(/-/g, '')}`
  }
  return `lead_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`
}

const generateApiKeyId = () => {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID()
  }
  return `key_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`
}

const generateNovofonSecret = () => {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return `novofon_${crypto.randomUUID().replace(/-/g, '')}`
  }
  return `novofon_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`
}

const generateVkSecret = () => {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return `vk_${crypto.randomUUID().replace(/-/g, '')}`
  }
  return `vk_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`
}

const generateVkCallbackSecret = () => {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return `vksec_${crypto.randomUUID().replace(/-/g, '')}`
  }
  return `vksec_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`
}

const normalizePublicLeadApiKeys = (customSettings) => {
  const list = getCustomValue(customSettings, 'publicLeadApiKeys')
  const keys = Array.isArray(list)
    ? list
        .map((item) => ({
          id: String(item?.id || generateApiKeyId()),
          name: String(item?.name || '').trim() || 'Источник API',
          key: String(item?.key || '').trim(),
          enabled: item?.enabled !== false,
        }))
        .filter((item) => item.key)
    : []

  const legacyKey = String(
    getCustomValue(customSettings, 'publicLeadApiKey') || ''
  ).trim()
  if (legacyKey && !keys.some((item) => item.key === legacyKey)) {
    keys.unshift({
      id: 'legacy',
      name: 'Основной API',
      key: legacyKey,
      enabled: true,
    })
  }

  return keys
}

const IntegrationsApiGuide = () => {
  const [content, setContent] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    const load = async () => {
      setLoading(true)
      setError('')
      try {
        const response = await fetch('/api/public/docs/public-leads-api')
        if (!response.ok) throw new Error(String(response.status))
        const text = await response.text()
        if (!active) return
        setContent(text)
      } catch (loadError) {
        if (!active) return
        setError('Не удалось загрузить инструкцию API')
      } finally {
        if (active) setLoading(false)
      }
    }

    load()
    return () => {
      active = false
    }
  }, [])

  if (loading) return <div className="text-sm text-gray-600">Загрузка...</div>
  if (error) return <div className="text-sm text-(--cabinet-danger)">{error}</div>

  return (
    <div className="h-full overflow-y-auto text-sm leading-6 text-gray-800">
      <ReactMarkdown
        components={{
          a: ({ ...props }) => <a {...props} className="underline" target="_blank" rel="noreferrer" />,
          h1: ({ ...props }) => (
            <h1
              className="mb-3 text-xl font-semibold text-gray-900"
              {...props}
            />
          ),
          h2: ({ ...props }) => (
            <h2
              className="mt-4 mb-2 text-lg font-semibold text-gray-900"
              {...props}
            />
          ),
          h3: ({ ...props }) => (
            <h3
              className="mt-3 mb-2 text-base font-semibold text-gray-900"
              {...props}
            />
          ),
          p: ({ ...props }) => <p className="mb-2" {...props} />,
          ul: ({ ...props }) => (
            <ul className="mb-2 list-disc pl-5" {...props} />
          ),
          ol: ({ ...props }) => (
            <ol className="mb-2 list-decimal pl-5" {...props} />
          ),
          li: ({ ...props }) => <li className="mb-1" {...props} />,
          code: ({ className, children, ...props }) =>
            className ? (
              <code
                className={`block overflow-auto rounded-xl bg-(--cabinet-paper) p-3 text-xs text-(--cabinet-ink) ${className}`}
                {...props}
              >
                {children}
              </code>
            ) : (
              <code
                className="rounded bg-(--cabinet-paper) px-1 py-0.5 text-xs text-(--cabinet-ink)"
                {...props}
              >
                {children}
              </code>
            ),
          pre: ({ ...props }) => <pre className="mb-3" {...props} />,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}

const ApiKeyEditorModal = ({
  closeModal,
  setOnConfirmFunc,
  setConfirmButtonName,
  setDisableConfirm,
  initialApiKey,
  onSave,
}) => {
  const [name, setName] = useState(initialApiKey?.name ?? '')
  const [key, setKey] = useState(initialApiKey?.key ?? generateApiKey())
  const [enabled, setEnabled] = useState(initialApiKey?.enabled !== false)
  const trimmedName = name.trim()

  useEffect(() => {
    setConfirmButtonName(initialApiKey?.id ? 'Сохранить' : 'Создать ключ')
  }, [initialApiKey?.id, setConfirmButtonName])

  useEffect(() => {
    setDisableConfirm(!trimmedName || !key)
  }, [key, setDisableConfirm, trimmedName])

  useEffect(() => {
    setOnConfirmFunc(async () => {
      if (!trimmedName || !key) return
      await onSave({
        id: initialApiKey?.id || generateApiKeyId(),
        name: trimmedName,
        key,
        enabled,
      })
      closeModal()
    })
  }, [
    closeModal,
    enabled,
    initialApiKey?.id,
    key,
    onSave,
    setOnConfirmFunc,
    trimmedName,
  ])

  return (
    <div className="flex flex-col gap-3">
      <Input
        label="Название источника"
        help={fieldHelp['integrations.leadSource']}
        value={name}
        onChange={setName}
        noMargin
        fullWidth
      />
      <CopyField label="API key" value={key} copyLabel="Скопировать ключ" />
      <IconCheckBox
        label="Ключ активен"
        help={fieldHelp['integrations.leadKeyEnabled']}
        checked={enabled}
        onClick={() => setEnabled((value) => !value)}
        noMargin
      />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="action-icon-button action-icon-button--warning tablet:w-auto flex h-10 w-full cursor-pointer items-center justify-center rounded px-3 text-sm font-semibold"
          onClick={() => setKey(generateApiKey())}
        >
          Перегенерировать
        </button>
      </div>
    </div>
  )
}

const NovofonGuideImage = ({ src, alt, width, height }) => (
  <Image
    src={src}
    alt={alt}
    width={width}
    height={height}
    loading="lazy"
    className="h-auto w-full rounded-lg border border-gray-200 shadow-sm"
  />
)

const NovofonGuide = () => (
  <div className="flex flex-col gap-3 text-sm leading-6 text-gray-700">
    <div className="rounded-xl bg-(--cabinet-paper) p-3">
      <p className="font-semibold text-(--cabinet-ink)">
        Регистрация в Novofon
      </p>
      <p className="mt-1">
        Если аккаунта Novofon ещё нет, зарегистрируйтесь по партнёрской
        ссылке:{' '}
        <a
          href="https://novofon.ru?ref=kwgxyq9aaclknok6y22v1ddnzdgr11md"
          target="_blank"
          rel="noreferrer sponsored"
          className="break-all text-(--cabinet-accent) underline"
        >
          https://novofon.ru?ref=kwgxyq9aaclknok6y22v1ddnzdgr11md
        </a>
      </p>
      <p className="mt-2 font-medium text-(--cabinet-ink)">
        Важно регистрироваться именно по этой ссылке — так вы получите
        дополнительные привилегии.
      </p>
    </div>
    <p>
      Эта интеграция принимает HTTP-уведомления Novofon о звонках. После
      завершения разговора звонок появится в разделе Звонки, где можно сохранить
      заметку, распознать запись и подготовить черновик заявки.
    </p>
    <ol className="list-decimal space-y-2 pl-5">
      <li>
        В Ведело включите интеграцию Novofon. Если секретный ключ еще не
        создан, он появится автоматически.
      </li>
      <li>
        Скопируйте поле Адрес для уведомлений Novofon. В адрес уже добавлены данные доступа. Не публикуйте его и не отправляйте клиентам.
      </li>
      <li>
        В личном кабинете Novofon откройте <b>Интеграции → HTTP-уведомления</b>.
        <NovofonGuideImage
          src="/integrations/novofon/01-open-http-notifications.png"
          alt="В личном кабинете Novofon выбран раздел Интеграции и пункт HTTP-уведомления"
          width={475}
          height={375}
        />
      </li>
      <li>
        Нажмите <b>Добавить HTTP-уведомление</b>.
        <NovofonGuideImage
          src="/integrations/novofon/02-add-http-notification.png"
          alt="Кнопка Добавить HTTP-уведомление в Novofon"
          width={997}
          height={252}
        />
      </li>
      <li>
        Включите уведомление, задайте понятное название, например «Запись для
        Ведело», и выберите тип события <b>Записанный разговор</b>. Это
        обязательное уведомление: по нему Ведело получает ссылку на запись.
        <NovofonGuideImage
          src="/integrations/novofon/03-select-recorded-call.png"
          alt="Основные параметры HTTP-уведомления: включено уведомление и выбран тип Записанный разговор"
          width={626}
          height={370}
        />
      </li>
      <li>
        В блоке <b>Настройка HTTP</b> выберите <b>POST</b> и вставьте
        скопированный из Ведело адрес в поле URL. Не меняйте автоматически
        предложенное Novofon тело запроса: в нём передаются данные звонка и
        ссылка на запись.
        <NovofonGuideImage
          src="/integrations/novofon/04-set-post-and-url.png"
          alt="В настройке HTTP в Novofon выбран метод POST и указан URL Ведело"
          width={387}
          height={180}
        />
      </li>
      <li>
        Сохраните уведомление. Для журнала всех звонков рекомендуем создать
        второе HTTP-уведомление с типом <b>Завершение разговора</b>: используйте
        тот же метод POST, адрес и стандартное тело запроса. Если нужны только
        записи разговоров, это уведомление можно не добавлять.
      </li>
      <li>
        Переключатель Использовать ключи API в Novofon для приема уведомлений
        обычно не нужен. Поле Ключ Novofon в Ведело можно оставить пустым:
        текущий прием звонков защищен секретом в webhook-адресе.
      </li>
      <li>Позвоните с другого телефона, ответьте и завершите разговор. Откройте «Звонки» и проверьте номер и запись.</li>
    </ol>
    <p>
      <b>Звонок есть, но нет аудио?</b> В настройках АТС Novofon проверьте, что для нужного номера включена запись разговоров. Найдите запись в журнале Novofon. Если она там есть, проверьте уведомление «Записанный разговор» и адрес. Для расшифровки включите ИИ в «ИИ-провайдере».
    </p>
    <p>Для подсказок во время разговора отдельно настройте «Помощник разговора». Если обновили секретный ключ, замените адрес во всех уведомлениях Ведело в Novofon. При отключении интеграции выключите и эти уведомления в Novofon.
    </p>
    <p>
      Официальная инструкция Novofon:{' '}
      <a
        href="https://novofon.com/instructions/integration/own-crm/"
        target="_blank"
        rel="noreferrer"
        className="text-(--cabinet-accent) underline"
      >
        Интеграция собственной CRM и телефонии Novofon
      </a>
    </p>
  </div>
)

const CalendarGuide = () => (
  <div className="space-y-3">
    <p>Чтобы видеть работы из Ведело на телефоне, отправьте их в Google Календарь. Для обратной задачи — переноса старых событий из Google в Ведело — откройте «Импорт и экспорт».</p>
    <ol className="list-decimal space-y-2 pl-5">
      <li>Нажмите «Подключить Google Calendar», выберите рабочий аккаунт Google и разрешите доступ к календарю. Вернитесь в Ведело.</li>
      <li>Нажмите «Выбрать календарь», выберите нужный и нажмите «Сохранить». Если не хотите смешивать работу с личными делами, сначала создайте отдельный календарь в <a className="underline" href="https://calendar.google.com/" target="_blank" rel="noreferrer">Google Календаре</a>.</li>
      <li>В разделе «Что отправлять в Google Calendar» проверьте заголовок и описание. В общем календаре другие люди могут увидеть телефоны, суммы и комментарии. Снимите лишние отметки и нажмите «Сохранить состав синхронизации».</li>
      <li>Проверьте цвета, напоминания и правила для отменённых или переданных работ. Напоминания Google настраиваются отдельно от уведомлений Ведело.</li>
    </ol>
    <p><b>Проверка.</b> Сохраните одну тестовую работу с датой и временем. Откройте выбранный календарь и проверьте время и описание. Если события нет, сверьте аккаунт, видимость календаря и правила для статуса работы.</p>
    <p>Чтобы обновить сразу все подходящие работы, нажмите «Синхронизировать Google Calendar». Для остановки передачи нажмите «Отключить». Проверьте уже отправленные события отдельно в Google.</p>
  </div>
)

const GuideImage = ({ service, step, width, height, alt }) => {
  const src = `/integrations/${service}/${step}.png`
  return (
    <a href={src} target="_blank" rel="noreferrer" className="block w-fit max-w-full rounded-lg"
      aria-label={`Увеличить изображение: ${alt}`}>
      <Image src={src} width={width} height={height} alt={alt} loading="lazy"
        className="h-auto max-w-full rounded-lg" />
    </a>
  )
}

const OzonGuide = () => (
  <div className="space-y-3">
    <p>Подключение настраивает владелец рабочего пространства. Нужна опция «Интернет-эквайринг Ozon Pay» в тарифе Ведело. Если магазин уже принимает платежи, переходите к шагу 2. Чтобы увеличить снимок, нажмите на него.</p>

    <h3 className="font-semibold">1. Подайте заявку на интернет-эквайринг</h3>
    <p>В кабинете Ozon Банка для бизнеса откройте «Эквайринг» → «Магазины» → «Добавить» → «Интернет-магазин».</p>
    <GuideImage service="ozon" step={1} width={334} height={167} alt="В меню «Добавить» выделен пункт «Интернет-магазин»" />
    <p>Заполните форму своими данными. Укажите сайт или страницу в соцсети, проверьте требования банка и подтвердите доступность страницы. Введите фактический адрес и названия магазина для формы оплаты и СМС. Для СМС используйте латиницу. Выберите свой вид деятельности и категорию.</p>
    <GuideImage service="ozon" step={2} width={577} height={688} alt="Первая часть заявки: адрес страницы, данные магазина и вид деятельности" />
    <p>Укажите планируемое число операций и средний чек. Банк использует их для расчёта тарифа.</p>
    <p><b>Самозанятые и ИП на НПД.</b> Для доходов на этом режиме галочку «Подключить онлайн-чеки от Ozon Банка» ставить не обязательно. Услуга банка по 54-ФЗ не заменяет чек НПД. Если вы не настроили автоматическую выдачу чеков НПД, после оплаты вручную оформите продажу в «Мой налог» и отправьте чек клиенту. Если чек уже сформирован автоматически, не регистрируйте доход повторно.</p>
    <p>На другом налоговом режиме проверьте с бухгалтером, как будете выдавать кассовые чеки. Введите почту и телефон, ознакомьтесь с условиями, нажмите «Отправить» и дождитесь одобрения банка.</p>
    <GuideImage service="ozon" step={3} width={577} height={731} alt="Вторая часть заявки: для НПД онлайн-чеки необязательны. Ниже — почта, телефон и кнопка «Отправить»" />

    <h3 className="font-semibold">2. Создайте токен для Ведело</h3>
    <p>В «Магазинах» выберите нужный интернет-магазин со статусом «Принимает платежи». Откройте «Интеграция», а не «Выплаты и уведомления».</p>
    <GuideImage service="ozon" step={4} width={481} height={329} alt="В карточке магазина выделена строка «Интеграция»" />
    <p>Нажмите «Создать токен». Токен нужен, чтобы Ведело могло создавать ссылки на оплату именно в вашем магазине.</p>
    <GuideImage service="ozon" step={5} width={481} height={506} alt="Кнопка «Создать токен» под инструкциями банка" />
    <p>Придумайте название, например «Ведело». В поле «Тип интеграции» выберите «Самостоятельная интеграция». Появятся поля для адресов.</p>
    <GuideImage service="ozon" step={6} width={489} height={232} alt="Название токена и список «Тип интеграции»" />

    <h3 className="font-semibold">3. Перенесите два адреса из Ведело в банк</h3>
    <p>Откройте Ведело в соседней вкладке: «Интеграции» → «Ozon Банк». Используйте кнопки копирования рядом с адресами.</p>
    <ol className="list-decimal space-y-2 pl-5">
      <li><b>Для клиента.</b> Скопируйте «URL возврата после успешной или неуспешной оплаты» и вставьте один и тот же адрес в оба поля: успешной и неуспешной оплаты.</li>
      <li><b>Для Ведело.</b> Отметьте «Отправлять POST-нотификации». В появившееся активное поле вставьте «URL уведомлений об оплате» из своего кабинета. У каждого рабочего пространства он свой. По нему Ведело узнаёт об оплате.</li>
      <li>Проверьте все три поля и нажмите «Сохранить». На примере жёлтым показаны адреса возврата, бирюзовым — куда вставить ваш адрес уведомлений.</li>
    </ol>
    <GuideImage service="ozon" step={7} width={482} height={622} alt="Пример заполнения: одинаковые адреса возврата, включены POST-нотификации, ниже нужен ваш адрес уведомлений" />

    <h3 className="font-semibold">4. Перенесите ключи в Ведело</h3>
    <p>В окне банка «Данные для интеграции» копируйте значения по одному. Нажмите значок справа от строки и сразу вставьте значение в соответствующее поле Ведело. Кнопка «Скопировать всё» не нужна.</p>
    <GuideImage service="ozon" step={8} width={479} height={411} alt="В окне «Данные для интеграции» выделены три кнопки копирования. Под каждой строкой подписано поле Ведело." />
    <ol className="list-decimal space-y-1 pl-5">
      <li>«ID токена» → «Идентификатор токена (Access Key)».</li>
      <li>«Секретный ключ» → «Секретный ключ (Secret Key)».</li>
      <li>«Секретный ключ для нотификаций» → «Секрет уведомлений (Notification Secret Key)».</li>
    </ol>
    <p>Все три значения должны относиться к одному токену. Не отправляйте их клиентам или в поддержку.</p>
    <p>Выберите ставку НДС для услуги в чеке. Если не уверены, уточните у бухгалтера. Включите «Принимать оплату через Ozon Банк» и нажмите «Сохранить настройки». Банк проверит ключи при первом запросе, а не при сохранении.</p>
    <h3 className="font-semibold">5. Проверьте оплату</h3>
    <p>Для проверки используйте тестовый режим банка. В подтверждённой или закрытой работе откройте «Финансы» → «Ozon Pay» → «Создать ссылку на оплату». Укажите сумму, название услуги и свою почту для проверки. Убедитесь, что платёж тестовый, и используйте только тестовую карту банка. Статус должен обновиться без поступления в финансах.</p>
    <p>Для настоящих платежей переключитесь в банке на рабочий режим, обновите ключи в Ведело, если они изменились, и сохраните настройки. Создайте новую ссылку с почтой клиента. Ссылка действует 24 часа.</p>
    <p><b>Нет поступления?</b> Нажмите «Проверить оплату», сверьте режим и адрес уведомлений. Не просите платить повторно до проверки. Если подключены «Онлайн-чеки» банка, проверьте доставку на почту клиента. Для НПД проверьте чек в «Мой налог».</p>
    <p>Чтобы прекратить выпуск ссылок, выключите приём оплаты и сохраните настройки. Старые ссылки действуют до конца срока. Не отзывайте токен до завершения ожидающих оплат.</p>
  </div>
)

const CoachGuide = () => (
  <div className="space-y-3">
    <p>Обычная интеграция Novofon показывает звонок после разговора. Помощник даёт подсказки во время входящего звонка. Нужны приложение Ведело на Android, доступ к помощнику, включённый ИИ и отдельная настройка переадресации.</p>
    <ol className="list-decimal space-y-2 pl-5">
      <li>В «ИИ-провайдере» включите ИИ. Заранее уточните у оператора стоимость переадресации.</li>
      <li>«Входящий номер Novofon» — рабочий номер, на который звонят клиенты. «Мобильный для переадресации» — телефон, на котором вы отвечаете.</li>
      <li>АОН — номер, который определяется при звонке. Если отдельного номера компании нет, оставьте поле пустым. Выберите, что фактически видно на мобильном: номер клиента или компании. Этот выбор помогает найти звонок, но не меняет номер на экране.</li>
      <li>Нажмите «Включить помощника». Попросите того, кто обслуживает вашу телефонную станцию (АТС), настроить и подтвердить маршрут. Если не знаете, кто это, обратитесь в поддержку Ведело. Сообщите рабочий номер и статус линии, не передавайте пароли.</li>
      <li>Нажмите «Проверить статус». После подтверждения попросите позвонить на рабочий номер с другого телефона. Ответьте на мобильном, проверьте слышимость в обе стороны и откройте помощника в карточке клиента на Android.</li>
    </ol>
    <p><b>Звонок не дошёл?</b> Попросите администратора проверить переадресацию. Если звонок есть, но подсказок нет, сверьте определившийся номер и настройки ИИ. После изменения линии или повторного включения маршрут нужно подтвердить заново.</p>
    <p><b>«Отключить помощника» не отменяет переадресацию.</b> Чтобы остановить и её, обратитесь к администратору АТС.</p>
  </div>
)

const AIProviderGuide = () => (
  <div className="space-y-3">
    <p>Чтобы получить черновик из текста или распознать речь, включите «Включить ИИ-интеграцию» и выберите один вариант в поле «Провайдер ИИ».</p>
    <h3 className="font-semibold">Без отдельной регистрации — «ИИ Ведело»</h3>
    <p>Ключ не нужен. Если в тариф включена сумма на ИИ, сначала расходуется она, затем деньги с баланса. Проверьте остаток и ориентир стоимости нужной операции. Длинные записи могут стоить дороже.</p>
    <h3 className="font-semibold">Со своим счётом — «Свой AITunnel»</h3>
    <ol className="list-decimal space-y-2 pl-5">
      <li>Войдите в <a className="underline" href="https://aitunnel.ru/" target="_blank" rel="noreferrer">AITunnel</a>, проверьте баланс и создайте отдельный <a className="underline" href="https://aitunnel.ru/docs/keys" target="_blank" rel="noreferrer">ключ для Ведело</a>. Оплата идёт провайдеру, Ведело за эти запросы не списывает деньги.</li>
      <li>Вставьте его в «Ключ AITunnel». Для начала оставьте предложенные модели. Модель распознавания переводит запись в текст, модель анализа выделяет детали заказа.</li>
    </ol>
    <p><b>Проверка может стоить денег.</b> В «Быстром вводе» попробуйте фразу «Встреча завтра в 15:00». Проверьте дату и время в черновике. Не отправляйте лишние личные данные: выбранный сервис обрабатывает переданный текст или запись.</p>
    <p>Если черновик не появился, проверьте переключатель, доступную сумму и, для своего ключа, его действительность. Для обработки звонков нужна также опция «IP-телефония». Чтобы приостановить запросы, выключите интеграцию. Если ключ стал известен посторонним, отзовите его в AITunnel и замените в Ведело.</p>
  </div>
)

const AvitoGuide = () => (
  <div className="space-y-3">
    <p>Ведело создаёт черновик заявки из нового чата по объявлению. Войдите в Авито под профилем, где размещены объявления, а в соседней вкладке откройте «Интеграции» → «Avito» в Ведело. Каждый пользователь подключает свой профиль отдельно. Нажмите на снимок, чтобы увеличить его.</p>

    <h3 className="font-semibold">1. Проверьте доступ к чатам</h3>
    <p>Если в Авито Про уже есть ключи и доступ к переписке, переходите к шагу 2. Чтобы проверить возможности тарифа, откройте «Профессиональный план». В блоке подписки выберите «Автоматизация».</p>
    <GuideImage service="avito" step={1} width={470} height={114} alt="В меню Авито Про выделен «Профессиональный план», в подписке — вкладка «Автоматизация»" />
    <p>Проверьте две карточки: «Интеграция по API» нужна для подключения своей системы, «API мессенджера» — для переписки. Если видите замок или карточки нет, уточните у поддержки Авито, доступна ли работа с чатами на вашем тарифе.</p>
    <GuideImage service="avito" step={2} width={474} height={213} alt="Карточки «Интеграция по API» и «API мессенджера» на вкладке автоматизации" />

    <h3 className="font-semibold">2. Найдите ключи в Авито Про</h3>
    <p>В левом меню откройте «Профиль и настройки» → «Интеграции и API». Если у вас другое меню, попробуйте <a className="underline" href="https://www.avito.ru/professionals/api" target="_blank" rel="noreferrer">открыть настройки интеграций напрямую</a>.</p>
    <GuideImage service="avito" step={3} width={534} height={126} alt="Пункт «Интеграции и API» в меню «Профиль и настройки»" />
    <p>Прокрутите страницу ниже блока «Готовое решение». Нужен раздел <b>«Собственная разработка»</b>. Если в нём уже видны два значения, создавать новые ключи не нужно. Если вместо них предлагается подключить тариф, сначала уточните условия у Авито.</p>
    <GuideImage service="avito" step={4} width={655} height={274} alt="В разделе «Собственная разработка» рядом с названиями ключей указаны соответствующие поля Ведело" />

    <h3 className="font-semibold">3. Заполните три поля в Ведело</h3>
    <ol className="list-decimal space-y-2 pl-5">
      <li><b>Avito Client ID</b> — скопируйте значение «Client_id».</li>
      <li><b>Avito User ID</b> — укажите числовой номер своего профиля Авито. Это не «Client_id», не телефон и не номер объявления. Без него подключение может пройти, но ответить из Ведело не получится. Если номер не виден в профиле, уточните его в поддержке Авито.</li>
      <li><b>Avito Client Secret</b> — скопируйте значение «Client_secret» из того же профиля.</li>
    </ol>
    <p>Нажмите «Подключить». Ведело автоматически настраивает получение сообщений из Авито. Дождитесь статуса «Подключено». На снимке вместо личных данных показаны подсказки.</p>
    <GuideImage service="avito" step={5} width={501} height={448} alt="Пример подключения в Ведело: статус «Подключено», ключи и номер профиля" />
    <p>Не публикуйте секретный ключ. Если он раскрыт, замените его в Авито, обновите во всех подключённых сервисах и нажмите «Переподключить» в Ведело.</p>

    <h3 className="font-semibold">4. Проверьте переписку в обе стороны</h3>
    <p>Попросите человека, который ещё не писал вам, отправить сообщение по объявлению. Откройте новую заявку с источником Avito. В разделе «Клиент и контакты» нажмите значок чата, ответьте и уточните, пришёл ли ответ.</p>
    <p>Ведело создаст карточку даже без телефона и ссылки на профиль. Основным каналом связи будет Авито, если вы ещё не выбрали другой. Если клиент написал по нескольким объявлениям, из заявки откроется чат по нужному объявлению.</p>
    <p>Если в старой заявке нет клиента, нажмите «Привязать клиента и открыть чат Авито». Ведело проверит переписку и при необходимости создаст карточку. Само нажатие ничего не отправит.</p>
    <p><b>«Проверить» подтверждает доступ, но не доставку.</b> Если заявка не появилась, сверьте профиль и доступ к «API мессенджера». Если не удалось настроить получение сообщений, нажмите «Переподключить». При повторной ошибке обратитесь в поддержку Ведело. Если входящие есть, а ответ не отправляется, проверьте «Avito User ID».</p>
    <p>Чтобы остановить связь, нажмите «Отключить». Если адрес добавляли вручную, удалите и эту подписку в Авито.</p>
  </div>
)

const VkGuide = () => (
  <div className="space-y-3">
    <p>Подключайте сообщество, а не личную страницу. Нужен доступ к сообщениям и настройкам API. На компьютере откройте сообщество и «Ведело» → «Интеграции» → «VK» в соседних вкладках. Нажмите на снимок, чтобы увеличить его.</p>

    <h3 className="font-semibold">1. Включите сообщения сообщества</h3>
    <p>Справа на странице сообщества выберите «Управление». Не открывайте «Сообщения» прямо под ним: там переписка, а нам нужны настройки.</p>
    <GuideImage service="vk" step={1} width={342} height={117} alt="На странице сообщества выделен пункт «Управление»" />
    <p>В меню управления откройте «Сообщения». В строке «Сообщения сообщества» выберите «Включены». Если изменили настройку, нажмите «Сохранить». Приветствие и виджет для сайта настраивать не нужно.</p>
    <GuideImage service="vk" step={2} width={542} height={174} alt="В разделе «Сообщения» включены сообщения сообщества" />

    <h3 className="font-semibold">2. Создайте ключ доступа</h3>
    <p>В управлении выберите «Работа с API» → «Ключи доступа» → «Создать ключ». Не меняйте ключи других сервисов.</p>
    <GuideImage service="vk" step={3} width={536} height={164} alt="Пункт «Работа с API», вкладка «Ключи доступа» и кнопка «Создать ключ»" />
    <p>В окне «Создание ключа доступа» отметьте только второй пункт — «Разрешить приложению доступ к сообщениям сообщества». Нажмите «Создать» и подтвердите действие, если ВКонтакте попросит.</p>
    <GuideImage service="vk" step={6} width={548} height={425} alt="В окне создания ключа отмечен только доступ к сообщениям сообщества. Внизу справа выделена кнопка «Создать»." />
    <p>Скопируйте новый ключ целиком в поле «Токен сообщества VK» в Ведело. Кнопку «Подключить» пока не нажимайте.</p>

    <h3 className="font-semibold">3. Перенесите номер сообщества и строку подтверждения</h3>
    <p>Во ВКонтакте рядом с «Ключами доступа» откройте «Callback API» → «Настройки сервера». Справа вверху нажмите на название текущего сервера, например «Сервер 1».</p>
    <p>Если для Ведело уже есть отдельный сервер, выберите его. Иначе нажмите «Добавить сервер» внизу списка и назовите новый сервер «Ведело». Не меняйте адрес и секретный ключ сервера, который используется другим сервисом.</p>
    <GuideImage service="vk" step={7} width={557} height={213} alt="На вкладке Callback API раскрыт список серверов. Последний пункт — «Добавить сервер»." />
    <p>В пояснении под полем «Адрес» найдите два значения для Ведело:</p>
    <ol className="list-decimal space-y-2 pl-5">
      <li>Число после <code>group_id</code> → «VK Group ID». Скопируйте только цифры, без кавычек, запятых и скобок.</li>
      <li>Код после слов «Строка, которую должен вернуть сервер» → «Строка подтверждения Callback API». Это не секретный ключ.</li>
    </ol>
    <p>Теперь нажмите «Подключить» в Ведело. После сообщения «VK подключен» вернитесь к настройкам того же сервера во ВКонтакте.</p>
    <GuideImage service="vk" step={4} width={557} height={610} alt="Настройки сервера. В центре пояснения для Ведело, бирюзовым отмечены поля адреса и секретного ключа во ВКонтакте" />

    <h3 className="font-semibold">4. Подтвердите сервер во ВКонтакте</h3>
    <ol className="list-decimal space-y-2 pl-5">
      <li>Скопируйте из Ведело «Адрес webhook VK» в поле «Адрес» и нажмите «Подтвердить» во ВКонтакте.</li>
      <li>Скопируйте из Ведело «Secret key Callback API» в поле «Секретный ключ» и нажмите «Сохранить». Не публикуйте адрес и ключи.</li>
    </ol>
    <p>Если подтверждение не прошло, сверьте адрес, номер сообщества и строку подтверждения. Все данные должны относиться к одному сообществу и выбранному серверу.</p>

    <h3 className="font-semibold">5. Включите входящие сообщения</h3>
    <p>На том же сервере откройте «Типы событий» → «Сообщения» и отметьте «Входящее сообщение» (<code>message_new</code>). Для Ведело достаточно этой галочки. Сохраните изменения, если на странице есть кнопка сохранения.</p>
    <GuideImage service="vk" step={5} width={571} height={273} alt="В «Типах событий» отмечено «Входящее сообщение»" />
    <p><b>Проверка.</b> Попросите человека, который ещё не писал сообществу, отправить сообщение. Найдите в Ведело черновик с источником VK и ответьте из переписки. Следующие сообщения ищите в том же диалоге.</p>
    <p>Если сообщений нет, проверьте выбранный сервер, галочку «Входящее сообщение», совпадение секретного ключа и права токена. Чтобы прекратить обмен, нажмите «Отключить» в Ведело и удалите во ВКонтакте только сервер Ведело.</p>
  </div>
)

const TelegramBusinessGuide = () => (
  <div className="flex flex-col gap-3 text-sm leading-6 text-gray-700">
    <p>Чтобы отвечать клиентам из Ведело от своего имени, сначала создайте отдельного бота, затем подключите его к Ведело и к своему профилю Telegram. Клиенты будут писать вам, а не боту. Нажмите на снимок, чтобы увеличить его.</p>
    <div className="font-semibold text-gray-900">1. Создайте бота</div>
    <p>Откройте <a className="underline" href="https://t.me/BotFather" target="_blank" rel="noreferrer">официальный @BotFather</a> с синей галочкой и запустите мини-приложение. В разделе My bots нажмите «Create a New Bot» (создать бота). Если вы уже создали отдельного бота для Ведело, выберите его и переходите к шагу 2.</p>
    <GuideImage service="telegram" step={1} width={468} height={435} alt="В списке ботов выделена кнопка создания нового бота" />
    <ul className="list-disc space-y-1 pl-5">
      <li><b>Bot Name</b> — любое понятное вам название, например «Мои заявки».</li>
      <li><b>About (Optional)</b> — описание и фотографию можно пропустить.</li>
      <li><b>После t.me/</b> введите уникальное имя латинскими буквами, цифрами и знаком подчёркивания. Выберите имя с окончанием bot, например studio_2026_bot. Если оно занято, измените часть перед bot.</li>
    </ul>
    <p>Нажмите «Create Bot» (создать). Запомните имя после t.me/ — по нему вы найдёте бота на шаге 4. Если мини-приложение не открывается, отправьте в чат @BotFather команду /newbot и ответьте на вопросы об имени и названии.</p>
    <GuideImage service="telegram" step={2} width={470} height={578} alt="Форма создания: выделены название, уникальное имя и кнопка создания" />
    <div className="font-semibold text-gray-900">2. Включите «Режим секретаря»</div>
    <p>В карточке бота откройте «Bot Settings» (настройки бота). К синей кнопке «Copy» вернётесь на следующем шаге. Красная «Revoke» отзывает токен — для подключения она не нужна.</p>
    <GuideImage service="telegram" step={3} width={468} height={404} alt="В карточке бота выделены настройки Bot Settings и кнопка копирования токена Copy" />
    <p>В списке режимов включите <b>Secretary Mode</b> («Режим секретаря»). На снимке он пока выключен. Другие переключатели менять не нужно. Если пользуетесь чатом, отправьте /mybots, выберите бота и откройте его настройки. В старых версиях режим может называться Business Mode.</p>
    <GuideImage service="telegram" step={4} width={467} height={194} alt="Выключенный переключатель Secretary Mode справа от названия — его нужно включить" />
    <Notice tone="warning" className="rounded">Этот режим нужен для доступа к переписке. Сам по себе он не включает автоматические ответы клиентам.</Notice>
    <div className="font-semibold text-gray-900">3. Подключите бота к Ведело</div>
    <ol className="list-decimal space-y-2 pl-5">
      <li>Вернитесь в карточку бота и нажмите «Copy» под токеном. Токен — ключ управления ботом. Не отправляйте его в чат и не показывайте на снимках экрана.</li>
      <li>В Ведело откройте «Интеграции» → «Telegram Business». Вставьте токен в поле «Токен бота из BotFather» и нажмите «Подключить».</li>
      <li>Статус «Бот настроен» означает, что Ведело приняло токен. Осталось разрешить боту доступ к вашему профилю.</li>
    </ol>
    <div className="font-semibold text-gray-900">4. Добавьте бота в свой Telegram-аккаунт</div>
    <ol className="list-decimal space-y-2 pl-5">
      <li>На компьютере откройте в Telegram «Настройки» → «Telegram для бизнеса» → «Чат-боты». Откроется экран «Автоматизация чатов».
        <GuideImage service="telegram" step={5} width={468} height={272} alt="В настройках Telegram выделен пункт «Telegram для бизнеса»" />
        <GuideImage service="telegram" step={6} width={473} height={267} alt="Внизу раздела «Telegram для бизнеса» выделен пункт «Чат-боты»" />
      </li>
      <li>В поле «Ссылка или @имя бота» вставьте ссылку на бота или его имя с @ из шага 1. Выберите своего бота в результатах. Токен сюда вставлять не нужно.</li>
      <li>Выберите, какие чаты бот сможет видеть. Если вы пользуетесь личным аккаунтом, безопаснее начать с варианта «Только выбранные чаты» и добавить рабочие переписки. На снимке этот вариант выделен рамкой, но ещё не выбран.
        <GuideImage service="telegram" step={7} width={472} height={587} alt="Автоматизация чатов: поле для имени бота и вариант «Только выбранные чаты»" />
      </li>
      <li>Если хотите получать обращения от незнакомых людей, выберите «Все личные чаты, кроме…» → «Добавить исключения». Чтобы скрыть переписки с людьми из адресной книги, отметьте «Контакты» и нажмите «Сохранить». В этом случае бот не увидит и сообщения клиентов, записанных в контактах. Личные чаты с людьми, которых нет в адресной книге, добавьте в исключения отдельно.
        <GuideImage service="telegram" step={8} width={447} height={446} alt="В окне «Чаты не в папке» выделены категория «Контакты» и кнопка «Сохранить»" />
      </li>
      <li>В разделе «Разрешения для бота» раскройте «Управление сообщениями». Отметьте только <b>«Чтение сообщений»</b> и <b>«Ответы на сообщения»</b>. Рядом с названием группы должно быть «2/5». Отметки о прочтении, удаление сообщений и все остальные группы разрешений оставьте выключенными. Сохраните настройки.
        <GuideImage service="telegram" step={9} width={467} height={471} alt="Управление сообщениями: включены только чтение и ответы, остальные права выключены" />
      </li>
      <li>
        Решите, нужно ли создавать карточку для каждого нового
        Telegram-контакта. Для личного аккаунта не включайте эту настройку.
      </li>
      <li>
        Попросите клиента из разрешённого чата написать вам, а не боту. После этого диалог
        появится в Ведело. В блоке интеграции статус должен измениться на
        «Подключено к аккаунту».
      </li>
    </ol>
    <p><b>Проверка.</b> Ответьте из Ведело и убедитесь, что ответ пришёл собеседнику. Если видите «Бот настроен», но не «Подключено к аккаунту», проверьте, что ваш аккаунт позволяет подключать ботов, повторите шаг 4 и нажмите «Проверить». Если не приходит сообщение, проверьте, входит ли чат в разрешённые.</p>
    <p>Чтобы прекратить обмен, нажмите «Отключить» и уберите бота из подключённых в Telegram. Если токен попал к посторонним, отзовите его в @BotFather, получите новый и нажмите «Переподключить» с новым токеном в Ведело.</p>
    <p>
      Telegram разрешает Business Bot отвечать в течение 24 часов после
      входящего сообщения. Старая история до подключения автоматически не
      загружается, секретные чаты не поддерживаются.
    </p>
  </div>
)

const integrationGroups = [
  { title: 'Переписка', ids: ['telegram', 'vk-group', 'avito', 'radist'] },
  { title: 'Звонки и заявки', ids: ['telephony', 'coach', 'public-leads'] },
  { title: 'Приём оплаты', ids: ['ozon-pay'] },
  { title: 'Расписание', ids: ['google-calendar'] },
  { title: 'Искусственный интеллект', ids: ['ai'] },
]
const integrationIcons = {
  'google-calendar': 'date', 'ozon-pay': 'credit', 'public-leads': 'link',
  avito: 'chat', 'vk-group': 'chat', telegram: 'send', telephony: 'phone',
  coach: 'voice', ai: 'sparks', radist: 'chat',
}
const aliases = {
  radist: 'radist радист вк вконтакте личный профиль макс max vk телеграм телеграмм telegram whatsapp ватсап вацап авито avito dev разработчик',
  telegram: 'телеграм телеграмм бизнес', 'vk-group': 'вк вконтакте группа', avito: 'авито объявления',
  'ozon-pay': 'озон оплата платежи эквайринг', 'public-leads': 'формы тильда сайт',
  'google-calendar': 'гугл календарь расписание', telephony: 'новофон звонки', ai: 'ии анализ',
}
const connectionTabs = [{ value: false, name: 'Все' }, { value: true, name: 'Мои' }]
const normalizeSearch = text => text.toLowerCase().replaceAll('ё', 'е').trim()

function integrationTitle(title, devOnly) {
  return devOnly ? <span className="inline-flex flex-wrap items-center gap-2">
    {title}
    <span title="Только для разработчика" className="inline-flex items-center gap-1 rounded-full bg-(--cabinet-selected) px-2 py-1 text-xs font-medium text-(--cabinet-ink)">
      <CabinetIcon name="lock" size={14} /><span>dev</span><span className="sr-only"> · только для разработчика</span>
    </span>
  </span> : title
}

function IntegrationSection({ title, devOnly, description, guide: Guide, children }) {
  const modals = useAtomValue(modalsFuncAtom)
  return <section className={styles.stack}>
    <div><h2 className={styles.title}>{integrationTitle(title, devOnly)}</h2><p className={styles.note}>{description}</p></div>
    <InstructionButton onClick={() => modals.add({
      title: `Как подключить: ${title}`,
      showDecline: true,
      declineButtonName: 'Закрыть',
      Children: () => (
        <div className="min-w-0 overflow-y-auto text-sm leading-6 text-(--cabinet-ink) [overflow-wrap:anywhere]">
          <Guide />
        </div>
      ),
    })}>Как подключить</InstructionButton>
    <div className={styles.integration}>{children}</div>
  </section>
}

function IntegrationDirectory({ children }) {
  const [connectedOnly, setConnectedOnly] = useState(false)
  const [selected, setSelected] = useState(null)
  const blocks = Children.toArray(children)
  const all = blocks.filter(item => item.type === IntegrationSection)
  const [query, setQuery] = useState('')
  const terms = normalizeSearch(query).split(/[^а-яa-z0-9]+/).filter(Boolean)
  const byId = new Map(all.map(item => [item.props.serviceId, item]))
  // Не размонтируем форму во время проверки или при фильтрации на широком экране.
  const current = byId.get(selected)
  const groups = integrationGroups.map(({ title, ids }) => ({
    title,
    items: ids.map(id => byId.get(id)).filter(item => {
      if (!item) return false
      const p = item.props
      if (connectedOnly && !(p.connected || p.warning)) return false
      const words = normalizeSearch([p.title, p.description, aliases[p.serviceId]].join(' ')).split(/[^а-яa-z0-9]+/)
      return terms.every(term => words.some(word => word.startsWith(term)))
    }),
  })).filter(group => group.items.length)
  const searching = Boolean(terms.length)
  const showNotifications = !connectedOnly && (!searching || terms.every(term =>
    ['уведомления', 'подписки', 'сводка'].some(word => word.startsWith(term))))
  const attention = groups.flatMap(group => group.items).filter(item => item.props.warning)
  return <ServiceWorkspace opened={Boolean(current)} paneKey={selected}
    onClose={() => setSelected(null)} backLabel="К интеграциям"
    list={<>
      <ServiceTabs value={connectedOnly} options={connectionTabs} label="Показать интеграции"
        onChange={setConnectedOnly} />
      <input type="search" className={styles.integrationSearch} aria-label="Поиск интеграций"
        placeholder="Найти сервис или задачу" value={query} onChange={event => setQuery(event.target.value)} />
      {groups.map(group => <section key={group.title} aria-label={group.title}>
        <h2 className={styles.heading + ' mb-2'}>{group.title}</h2>
        <div className={styles.menu}>
          {group.items.map(({ props }) => <ServiceRow key={props.serviceId}
            icon={integrationIcons[props.serviceId]} title={integrationTitle(props.title, props.devOnly)}
            caption={props.warning && props.reason ? props.reason : props.description}
            value={props.loading ? 'Проверка…' : props.warning ? 'Настроить' : props.connected ? 'Подключено' : null}
            tone={props.loading ? 'quiet' : props.warning ? 'gold' : 'ok'}
            selected={selected === props.serviceId}
            onClick={() => setSelected(props.serviceId)} />)}
        </div>
      </section>)}
      {!groups.length && !showNotifications && <div className={styles.box}>
        <h2 className={styles.heading}>{searching ? 'Ничего не найдено' : connectedOnly ? 'Нет подключений' : 'Нет доступных интеграций'}</h2>
        {searching && <AppButton className="mt-3" variant="secondary" onClick={() => setQuery('')}>Сбросить поиск</AppButton>}
        {connectedOnly && <AppButton className="mt-3" variant="secondary" onClick={() => setConnectedOnly(false)}>Все сервисы</AppButton>}
      </div>}
      {blocks.filter(item => item.type !== IntegrationSection)}
      {showNotifications && <section>
        <h2 className={styles.heading + ' mb-2'}>Другие настройки</h2>
        <div className={styles.menu}>
        <Link className={styles.row} href="/cabinet/notifications">
          <span className={styles.icon}><CabinetIcon name="bell" size={19} /></span>
          <span className={styles.copy}><b>Уведомления</b><small>Устройства и сводка дня</small></span>
          <CabinetIcon name="next" size={16} />
        </Link>
        </div>
      </section>}
    </>}>
    {current || (groups.length > 0 && <div className={styles.stack}>
      <h2 className={styles.title}>Выберите интеграцию</h2>
      <p className={styles.note}>В разделе «Мои» остаются и работающие подключения, и те, где нужно завершить настройку.</p>
      {attention.length > 0 && <section>
        <h3 className={styles.heading + ' mb-2'}>Требуют внимания</h3>
        <div className={styles.menu}>
          {attention.map(({ props }) => <ServiceRow key={props.serviceId}
            title={integrationTitle(`Завершить настройку: ${props.title}`, props.devOnly)} caption={props.reason || props.description}
            onClick={() => setSelected(props.serviceId)} />)}
        </div>
      </section>}
    </div>)}
  </ServiceWorkspace>
}

const InstructionButton = ({ children, onClick }) => (
  <button
    type="button"
    className="action-icon-button action-icon-button--warning tablet:w-auto flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded px-3 text-sm font-semibold"
    onClick={onClick}
  >
    <FontAwesomeIcon icon={faBookOpen} className="h-4 w-4" />
    <span>{children}</span>
  </button>
)

const IntegrationsContent = () => {
  const [siteSettings, setSiteSettings] = useAtom(siteSettingsAtom)
  const loggedUser = useAtomValue(loggedUserAtom)
  const tariffs = useAtomValue(tariffsAtom)
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const snackbar = useSnackbar()
  const [isSaving, setIsSaving] = useState(false)
  const [avitoLoading, setAvitoLoading] = useState(false)
  const [vkLoading, setVkLoading] = useState(false)
  const [telegramLoading, setTelegramLoading] = useState(false)
  const [telegramBotToken, setTelegramBotToken] = useState('')
  const [telegramStatusData, setTelegramStatusData] = useState(null)
  const [googleCalendarConnected, setGoogleCalendarConnected] = useState(false)
  const [googleCalendarLoading, setGoogleCalendarLoading] = useState(false)
  const [aiUsage, setAiUsage] = useState(null)
  const [aiUsageLoading, setAiUsageLoading] = useState(false)
  const [editingDeveloperAiProvider, setEditingDeveloperAiProvider] = useState(null)
  const queryClient = useQueryClient()
  const aiAverageCosts = useMemo(() => {
    const quotes = new Map(
      (aiUsage?.quotes || []).map((quote) => [
        quote.feature,
        Number(quote.requiredBalance || 0),
      ])
    )

    return {
      voiceMessage: quotes.get('voice_transcription') || 0,
      phoneCall:
        (quotes.get('call_transcription') || 0) +
        (quotes.get('call_analysis') || 0),
    }
  }, [aiUsage?.quotes])

  const customSettings = useMemo(
    () => siteSettings?.custom ?? {},
    [siteSettings?.custom]
  )
  const apiKeys = useMemo(
    () => normalizePublicLeadApiKeys(customSettings),
    [customSettings]
  )
  const tariffAccess = useMemo(
    () => getUserTariffAccess(loggedUser, tariffs),
    [loggedUser, tariffs]
  )
  const canUseCalendar = Boolean(tariffAccess?.allowCalendarSync)
  const canUseTelephony = Boolean(tariffAccess?.allowTelephony)
  const canUseAi = Boolean(tariffAccess?.allowAi)
  const canUseAvito = Boolean(tariffAccess?.allowAvitoIntegration)
  const canUseVk = Boolean(tariffAccess?.allowVkIntegration)
  const canUseTelegram = Boolean(tariffAccess?.allowTelegramIntegration)
  const canUsePublicLeadApi = Boolean(tariffAccess?.allowPublicLeadApi)
  const ozonTenantId = loggedUser?.tenantId || loggedUser?._id
  const canManageOzonPay = Boolean(
    tariffAccess?.allowOzonPayIntegration &&
      loggedUser?._id && String(ozonTenantId) === String(loggedUser._id) &&
      !loggedUser.archive && !loggedUser.impersonation?.active
  )
  const ozonPaySettings = useOzonPaySettings(ozonTenantId, canManageOzonPay)
  const isDeveloper = loggedUser?.role === 'dev'
  const radist = useRadistStatus(loggedUser)
  const canManageLocalAi = Boolean(
    canUseAi && isDeveloper && loggedUser?._id &&
      String(loggedUser.tenantId || loggedUser._id) === String(loggedUser._id) &&
      !loggedUser.archive && !loggedUser.impersonation?.active
  )
  const canManageCoachLine =
    canUseCallCoach(loggedUser, loggedUser?.tenantId || loggedUser?._id, tariffAccess) &&
    !resolveServerSyncDisabled(siteSettings)
  const localAiQueryKey = ['local-ai-settings', loggedUser?._id]
  const localAiQuery = useQuery({
    queryKey: localAiQueryKey,
    enabled: canManageLocalAi,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const result = await apiJson('/api/ai/settings', { cache: 'no-store', signal })
      return result.data
    },
  })
  const isFu02Saved = canManageLocalAi && localAiQuery.data?.aiTranscriptionProvider === 'fu02'
  const isLocalAiSaved = canManageLocalAi && (
    localAiQuery.data?.aiAnalysisProvider === 'local' ||
    localAiQuery.data?.aiTranscriptionProvider === 'local'
  )
  const savedDeveloperAiProvider = isFu02Saved ? 'fu02' : isLocalAiSaved ? 'local' : null
  const developerAiProvider = canManageLocalAi && (editingDeveloperAiProvider || savedDeveloperAiProvider)
  const developerAiName = developerAiProvider === 'fu02' ? 'ИИ Ведело Fu02' : 'локального ИИ'
  const saveLocalAi = useMutation({
    gcTime: 0,
    mutationFn: (values) => apiJson('/api/ai/settings', {
      method: 'PATCH',
      body: JSON.stringify(values),
    }),
    onSuccess: (result, values) => {
      queryClient.setQueryData(localAiQueryKey, result.data)
      setEditingDeveloperAiProvider(null)
      if (values.aiAnalysisProvider && values.aiAnalysisProvider !== 'local') {
        setSiteSettings((current) => ({
          ...current,
          custom: {
            ...current?.custom,
            ...values,
          },
        }))
      }
    },
  })
  const isEnabled = getCustomValue(customSettings, 'publicLeadEnabled') === true
  const endpointUrl = useMemo(() => {
    if (typeof window === 'undefined') return '/api/public/lead'
    return `${window.location.origin}/api/public/lead`
  }, [])
  const novofonEnabled =
    getCustomValue(customSettings, 'novofonEnabled') === true
  const novofonApiKey = String(
    getCustomValue(customSettings, 'novofonApiKey') || ''
  )
  const novofonWebhookSecret = String(
    getCustomValue(customSettings, 'novofonWebhookSecret') || ''
  )
  const aitunnelKey = String(
    getCustomValue(customSettings, 'aitunnelKey') || ''
  )
  const deepseekKey = String(
    getCustomValue(customSettings, 'deepseekKey') || ''
  )
  const aiTranscriptionModel = String(
    getCustomValue(customSettings, 'aiTranscriptionModel') || 'whisper-1'
  )
  const aiTranscriptionProvider = String(
    getCustomValue(customSettings, 'aiTranscriptionProvider') || ''
  )
  const savedAiAnalysisProvider = String(
    getCustomValue(customSettings, 'aiAnalysisProvider') || ''
  )
  const aiAnalysisProvider =
    savedAiAnalysisProvider === 'local' || (savedAiAnalysisProvider === 'deepseek' && !isDeveloper)
      ? aitunnelKey
        ? 'aitunnel'
        : 'artistcrm'
      : savedAiAnalysisProvider ||
        (isDeveloper && deepseekKey
          ? 'deepseek'
          : aitunnelKey
            ? 'aitunnel'
            : 'artistcrm')
  const aiAnalysisModel = String(
    getCustomValue(customSettings, 'aiAnalysisModel') ||
      (aiAnalysisProvider === 'deepseek' ? 'deepseek-v4-flash' : 'gpt-4o-mini')
  )
  const aitunnelEnabled =
    getCustomValue(customSettings, 'aitunnelEnabled') === true ||
    aiTranscriptionProvider === 'aitunnel'
  const savedAiIntegrationEnabled = getCustomValue(
    customSettings,
    'aiIntegrationEnabled'
  )
  const aiIntegrationEnabled =
    typeof savedAiIntegrationEnabled === 'boolean'
      ? savedAiIntegrationEnabled
      : aiAnalysisProvider === 'artistcrm'
        ? true
        : aiAnalysisProvider === 'aitunnel'
          ? getCustomValue(customSettings, 'aitunnelEnabled') === true
          : Boolean(aiAnalysisProvider)
  const selectedAiKey =
    aiAnalysisProvider === 'deepseek' ? deepseekKey : aitunnelKey
  const isAiProviderConfigured =
    aiAnalysisProvider === 'artistcrm'
      ? Boolean(aiUsage?.platformConfigured)
      : Boolean(selectedAiKey)
  const isAiProviderConnected = aiIntegrationEnabled && isAiProviderConfigured
  const avitoEnabled = getCustomValue(customSettings, 'avitoEnabled') === true
  const avitoClientId = String(
    getCustomValue(customSettings, 'avitoClientId') || ''
  )
  const avitoClientSecret = String(
    getCustomValue(customSettings, 'avitoClientSecret') || ''
  )
  const avitoUserId = String(
    getCustomValue(customSettings, 'avitoUserId') || ''
  )

  const avitoStatus = String(
    getCustomValue(customSettings, 'avitoStatus') || ''
  )
  const avitoLastError = String(
    getCustomValue(customSettings, 'avitoLastError') || ''
  )
  const avitoLastWebhookAt = String(
    getCustomValue(customSettings, 'avitoLastWebhookAt') || ''
  )

  const avitoStatusText = (() => {
    if (!avitoEnabled && avitoStatus !== 'auth_error') return 'Отключено'
    if (avitoStatus === 'connected') return avitoUserId.trim() ? 'Подключено' : 'Для ответов укажите номер профиля Авито'
    if (avitoStatus === 'webhook_manual') return 'Получение сообщений не настроено'
    if (avitoStatus === 'auth_error') return 'Ошибка авторизации'
    if (avitoStatus === 'disabled') return 'Отключено'
    return 'Настраивается'
  })()
  const vkEnabled = getCustomValue(customSettings, 'vkGroupEnabled') === true
  const vkGroupId = String(getCustomValue(customSettings, 'vkGroupId') || '')
  const vkAccessToken = String(
    getCustomValue(customSettings, 'vkGroupAccessToken') || ''
  )
  const vkConfirmationCode = String(
    getCustomValue(customSettings, 'vkGroupConfirmationCode') || ''
  )
  const vkWebhookSecret = String(
    getCustomValue(customSettings, 'vkGroupWebhookSecret') || ''
  )
  const vkWebhookToken = String(
    getCustomValue(customSettings, 'vkGroupWebhookToken') || ''
  )
  const vkStatus = String(getCustomValue(customSettings, 'vkGroupStatus') || '')
  const vkLastError = String(
    getCustomValue(customSettings, 'vkGroupLastError') || ''
  )
  const vkLastWebhookAt = String(
    getCustomValue(customSettings, 'vkGroupLastWebhookAt') || ''
  )
  const vkWebhookUrl = useMemo(() => {
    const saved = String(
      getCustomValue(customSettings, 'vkGroupWebhookUrl') || ''
    )
    if (saved) return saved
    const token = vkWebhookToken || generateVkSecret()
    const relative = `/api/integrations/vk/webhook/${token}`
    if (typeof window === 'undefined') return relative
    return `${window.location.origin}${relative}`
  }, [customSettings, vkWebhookToken])
  const vkDisplayedWebhookToken = useMemo(() => {
    if (vkWebhookToken) return vkWebhookToken
    const match = vkWebhookUrl.match(/\/vk\/webhook\/([^/?#]+)/)
    return match?.[1] || ''
  }, [vkWebhookToken, vkWebhookUrl])
  const vkDisplayedWebhookSecret = useMemo(
    () => vkWebhookSecret || generateVkCallbackSecret(),
    [vkWebhookSecret]
  )
  const vkConnectedAt = getCustomValue(customSettings, 'vkGroupConnectedAt')
  const vkNeedsTest = vkEnabled && vkStatus === 'connected' && !(
    Date.parse(vkLastWebhookAt) >= (vkConnectedAt ? Date.parse(vkConnectedAt) : 0)
  )
  const vkStatusText = (() => {
    if (vkNeedsTest) return 'Доступ есть. Осталось проверить получение сообщений'
    if (!vkEnabled && vkStatus !== 'auth_error') return 'Отключено'
    if (vkStatus === 'connected') return 'Подключено'
    if (vkStatus === 'auth_error') return 'Ошибка авторизации'
    if (vkStatus === 'disabled') return 'Отключено'
    return 'Настраивается'
  })()
  const telegramEnabled = Boolean(telegramStatusData?.enabled)
  const telegramPushAudience = normalizeTelegramPushAudience(
    telegramStatusData?.pushAudience ??
      siteSettings?.custom?.telegramBusinessPushAudience
  )
  const telegramAutoCreateClients =
    telegramStatusData?.autoCreateClients === true
  const telegramStatus = String(telegramStatusData?.status || 'disabled')
  const telegramStatusText = (() => {
    if (telegramStatus === 'connected') return 'Подключено к аккаунту'
    if (telegramStatus === 'bot_ready') {
      return 'Бот настроен — добавьте его в разделе «Чат-боты» в Telegram'
    }
    if (telegramStatus === 'auth_error') return 'Ошибка подключения'
    return 'Отключено'
  })()
  const novofonWebhookUrl = useMemo(() => {
    const tenantId = loggedUser?.tenantId || loggedUser?._id || ''
    const path = '/api/telephony/novofon/webhook'
    if (!tenantId) return path
    const params = new URLSearchParams({ tenantId })
    if (novofonWebhookSecret) params.set('secret', novofonWebhookSecret)
    const relative = `${path}?${params.toString()}`
    if (typeof window === 'undefined') return relative
    return `${window.location.origin}${relative}`
  }, [loggedUser?._id, loggedUser?.tenantId, novofonWebhookSecret])

  const loadTelegramStatus = useCallback(async ({ showSuccess = false } = {}) => {
    setTelegramLoading(true)
    try {
      const response = await fetch('/api/integrations/telegram/status', {
        cache: 'no-store',
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok || result?.success === false) {
        if (showSuccess) {
          snackbar.error(result?.error?.message || 'Telegram не отвечает')
        }
        return false
      }
      setTelegramStatusData(result?.data || null)
      if (showSuccess) snackbar.success('Подключение Telegram проверено')
      return true
    } catch (error) {
      if (showSuccess) snackbar.error('Не удалось проверить Telegram')
      return false
    } finally {
      setTelegramLoading(false)
    }
  }, [snackbar])

  useEffect(() => {
    let active = true
    const loadGoogleCalendarStatus = async () => {
      setGoogleCalendarLoading(true)
      try {
        const response = await fetch('/api/google-calendar/status')
        const result = await response.json()
        if (!active) return
        setGoogleCalendarConnected(Boolean(result?.data?.connected))
      } catch (error) {
        if (active) setGoogleCalendarConnected(false)
      } finally {
        if (active) setGoogleCalendarLoading(false)
      }
    }

    if (canUseCalendar) loadGoogleCalendarStatus()
    return () => {
      active = false
    }
  }, [canUseCalendar])

  useEffect(() => {
    // Проверка внешнего подключения включает индикатор HTTP-запроса.
    if (canUseTelegram) loadTelegramStatus()
  }, [canUseTelegram, loadTelegramStatus])

  useEffect(() => {
    let active = true
    const loadAiUsage = async () => {
      setAiUsageLoading(true)
      try {
        const response = await fetch('/api/ai/usage', { cache: 'no-store' })
        const result = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(result?.error || 'AI usage failed')
        if (active) setAiUsage(result?.data || null)
      } catch (error) {
        if (active) setAiUsage(null)
      } finally {
        if (active) setAiUsageLoading(false)
      }
    }
    if (canUseAi) loadAiUsage()
    return () => {
      active = false
    }
  }, [canUseAi])

  const saveCustom = async (patch, options = {}) => {
    let saved = false
    setIsSaving(true)
    try {
      await postData(
        '/api/site',
        { custom: patch },
        (data) => {
          setSiteSettings(data)
          saved = true
        },
        () => snackbar.error('Не удалось сохранить настройки'),
        false,
        null
      )
      if (saved && options?.successMessage) {
        snackbar.success(options.successMessage)
      }
    } finally {
      setIsSaving(false)
    }
    return saved
  }

  const saveTelegramAutoCreateClients = async () => {
    if (isSaving) return
    const nextValue = !telegramAutoCreateClients
    const saved = await saveCustom(
      { telegramBusinessAutoCreateClients: nextValue },
      {
        successMessage: nextValue
          ? 'Автосоздание клиентов Telegram включено'
          : 'Автосоздание клиентов Telegram отключено',
      }
    )
    if (saved) {
      setTelegramStatusData((current) => ({
        ...(current || {}),
        autoCreateClients: nextValue,
      }))
    }
  }

  const saveTelegramPushAudience = async (nextValue) => {
    if (isSaving || telegramLoading || nextValue === telegramPushAudience) return
    const saved = await saveCustom(
      { telegramBusinessPushAudience: nextValue },
      { successMessage: 'Настройка уведомлений Telegram сохранена' }
    )
    if (saved) {
      setTelegramStatusData((current) => ({
        ...(current || {}),
        pushAudience: nextValue,
      }))
    }
  }

  const selectAiProvider = async (provider) => {
    if (isSaving || saveLocalAi.isPending) return
    if (provider === 'local' || provider === 'fu02') {
      if (canManageLocalAi) setEditingDeveloperAiProvider(provider)
      return
    }
    if (editingDeveloperAiProvider && !savedDeveloperAiProvider && provider === aiAnalysisProvider) {
      setEditingDeveloperAiProvider(null)
      return
    }
    const isDeepseek = provider === 'deepseek'
    const isPlatform = provider === 'artistcrm'
    const patch = {
      aiIntegrationEnabled: true,
      aiAnalysisProvider: provider,
      aiAnalysisModel: isDeepseek
        ? aiAnalysisProvider === 'deepseek' && aiAnalysisModel
          ? aiAnalysisModel
          : 'deepseek-v4-flash'
        : !isPlatform && aiAnalysisProvider === 'aitunnel' && aiAnalysisModel
          ? aiAnalysisModel
          : 'gpt-4o-mini',
      ...(isDeepseek
        ? ['local', 'fu02'].includes(localAiQuery.data?.aiTranscriptionProvider)
          ? { aiTranscriptionProvider: localAiQuery.data.aiTranscriptionFallbackProvider || '' }
          : {}
        : isPlatform
          ? {
              aiTranscriptionProvider: 'artistcrm',
              aiTranscriptionModel: 'whisper-1',
            }
          : {
              aitunnelEnabled: true,
              aiTranscriptionProvider: 'aitunnel',
              aiTranscriptionModel: aiTranscriptionModel || 'whisper-1',
            }),
    }
    const successMessage = `Выбран провайдер ${
      isDeepseek ? 'DeepSeek' : isPlatform ? 'ИИ Ведело' : 'AITunnel'
    }`
    if (savedDeveloperAiProvider) {
      try {
        await saveLocalAi.mutateAsync(patch)
        snackbar.success(successMessage)
      } catch (error) {
        snackbar.error(error.message || 'Не удалось выбрать облачного провайдера')
      }
      return
    }
    const saved = await saveCustom(patch, { successMessage })
    if (saved && canManageLocalAi) {
      setEditingDeveloperAiProvider(null)
      await queryClient.invalidateQueries({ queryKey: localAiQueryKey })
    }
  }

  const saveApiKeys = (nextApiKeys) => {
    const normalized = nextApiKeys.map((item) => ({
      id: item.id || generateApiKeyId(),
      name: String(item.name || '').trim() || 'Источник API',
      key: item.key,
      enabled: item.enabled !== false,
    }))
    return saveCustom({
      publicLeadApiKeys: normalized,
      publicLeadApiKey: normalized[0]?.key ?? '',
    })
  }

  const upsertApiKey = (apiKey) => {
    const exists = apiKeys.some((item) => item.id === apiKey.id)
    const nextApiKeys = exists
      ? apiKeys.map((item) => (item.id === apiKey.id ? apiKey : item))
      : [...apiKeys, apiKey]
    return saveApiKeys(nextApiKeys)
  }

  const openApiKeyEditor = (apiKey = null) => {
    modalsFunc.add({
      title: apiKey ? 'Редактирование API-ключа' : 'Новый API-ключ',
      Children: (props) => (
        <ApiKeyEditorModal
          {...props}
          initialApiKey={
            apiKey || {
              id: '',
              name: `Источник ${apiKeys.length + 1}`,
              key: generateApiKey(),
              enabled: true,
            }
          }
          onSave={upsertApiKey}
        />
      ),
    })
  }

  const deleteApiKey = (apiKey) => {
    modalsFunc.add({
      title: 'Удаление API-ключа',
      text: `Удалить ключ "${apiKey.name}"? Интеграции, которые используют этот ключ, перестанут отправлять заявки.`,
      confirmButtonName: 'Удалить',
      onConfirm: () =>
        saveApiKeys(apiKeys.filter((item) => item.id !== apiKey.id)),
    })
  }

  const connectAvito = async () => {
    setAvitoLoading(true)
    try {
      const response = await fetch('/api/integrations/avito/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: avitoClientId,
          clientSecret: avitoClientSecret,
          userId: avitoUserId,
        }),
      })
      const result = await response.json().catch(() => ({}))
      if (result?.data?.siteSettings) setSiteSettings(result.data.siteSettings)
      if (!response.ok || result?.success === false) {
        snackbar.error(result?.error?.message || 'Не удалось подключить Avito')
        return
      }
      if (result?.data?.avito?.webhookRegistered) {
        snackbar.success('Avito подключен')
      } else {
        snackbar.warning('Доступ есть, но получение сообщений не настроено. Нажмите «Переподключить».')
      }
    } catch (error) {
      snackbar.error('Не удалось подключить Avito')
    } finally {
      setAvitoLoading(false)
    }
  }

  const checkAvito = async () => {
    setAvitoLoading(true)
    try {
      const response = await fetch('/api/integrations/avito/status', {
        method: 'POST',
      })
      const result = await response.json().catch(() => ({}))
      if (result?.data?.siteSettings) setSiteSettings(result.data.siteSettings)
      if (!response.ok || result?.success === false) {
        snackbar.error(result?.error?.message || 'Avito не отвечает')
        return
      }
      snackbar.success('Доступ Avito проверен')
    } catch (error) {
      snackbar.error('Не удалось проверить Avito')
    } finally {
      setAvitoLoading(false)
    }
  }

  const disconnectAvito = async () => {
    setAvitoLoading(true)
    try {
      const response = await fetch('/api/integrations/avito/disconnect', {
        method: 'POST',
      })
      const result = await response.json().catch(() => ({}))
      if (result?.data?.siteSettings) setSiteSettings(result.data.siteSettings)
      if (!response.ok || result?.success === false) {
        snackbar.error('Не удалось отключить Avito')
        return
      }
      snackbar.success('Avito отключен')
    } catch (error) {
      snackbar.error('Не удалось отключить Avito')
    } finally {
      setAvitoLoading(false)
    }
  }

  const connectVk = async () => {
    setVkLoading(true)
    try {
      const response = await fetch('/api/integrations/vk/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          groupId: vkGroupId,
          accessToken: vkAccessToken,
          confirmationCode: vkConfirmationCode,
          webhookToken: vkDisplayedWebhookToken,
          webhookSecret: vkDisplayedWebhookSecret,
        }),
      })
      const result = await response.json().catch(() => ({}))
      if (result?.data?.siteSettings) setSiteSettings(result.data.siteSettings)
      if (!response.ok || result?.success === false) {
        snackbar.error(result?.error?.message || 'Не удалось подключить VK')
        return
      }
      snackbar.success('VK подключен')
    } catch (error) {
      snackbar.error('Не удалось подключить VK')
    } finally {
      setVkLoading(false)
    }
  }

  const checkVk = async () => {
    setVkLoading(true)
    try {
      const response = await fetch('/api/integrations/vk/status', {
        method: 'POST',
      })
      const result = await response.json().catch(() => ({}))
      if (result?.data?.siteSettings) setSiteSettings(result.data.siteSettings)
      if (!response.ok || result?.success === false) {
        snackbar.error(result?.error?.message || 'VK не отвечает')
        return
      }
      snackbar.success('Доступ VK проверен')
    } catch (error) {
      snackbar.error('Не удалось проверить VK')
    } finally {
      setVkLoading(false)
    }
  }

  const disconnectVk = async () => {
    setVkLoading(true)
    try {
      const response = await fetch('/api/integrations/vk/disconnect', {
        method: 'POST',
      })
      const result = await response.json().catch(() => ({}))
      if (result?.data?.siteSettings) setSiteSettings(result.data.siteSettings)
      if (!response.ok || result?.success === false) {
        snackbar.error('Не удалось отключить VK')
        return
      }
      snackbar.success('VK отключен')
    } catch (error) {
      snackbar.error('Не удалось отключить VK')
    } finally {
      setVkLoading(false)
    }
  }

  const connectTelegram = async () => {
    const botToken = telegramBotToken.trim()
    if (!botToken) return
    setTelegramLoading(true)
    try {
      const response = await fetch('/api/integrations/telegram/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botToken }),
      })
      const result = await response.json().catch(() => ({}))
      if (result?.data?.siteSettings) setSiteSettings(result.data.siteSettings)
      if (!response.ok || result?.success === false) {
        snackbar.error(
          result?.error?.message || 'Не удалось подключить Telegram'
        )
        return
      }
      setTelegramBotToken('')
      setTelegramStatusData(result?.data?.telegramBusiness || null)
      await loadTelegramStatus()
      snackbar.success('Бот настроен. В Telegram на компьютере откройте «Настройки» → «Telegram для бизнеса» → «Чат-боты».')
    } catch (error) {
      snackbar.error('Не удалось подключить Telegram')
    } finally {
      setTelegramLoading(false)
    }
  }

  const checkTelegram = async () => {
    setTelegramLoading(true)
    try {
      const response = await fetch('/api/integrations/telegram/status', {
        method: 'POST',
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok || result?.success === false) {
        snackbar.error(result?.error?.message || 'Telegram не отвечает')
        return
      }
      setTelegramStatusData(result?.data || null)
      snackbar.success('Подключение Telegram проверено')
    } catch (error) {
      snackbar.error('Не удалось проверить Telegram')
    } finally {
      setTelegramLoading(false)
    }
  }

  const disconnectTelegram = async () => {
    setTelegramLoading(true)
    try {
      const response = await fetch('/api/integrations/telegram/disconnect', {
        method: 'POST',
      })
      const result = await response.json().catch(() => ({}))
      if (result?.data?.siteSettings) setSiteSettings(result.data.siteSettings)
      if (!response.ok || result?.success === false) {
        snackbar.error('Не удалось отключить Telegram')
        return
      }
      setTelegramBotToken('')
      setTelegramStatusData(null)
      snackbar.success('Telegram отключен')
    } catch (error) {
      snackbar.error('Не удалось отключить Telegram')
    } finally {
      setTelegramLoading(false)
    }
  }

  return (
    <IntegrationDirectory key={loggedUser?._id || 'guest'}>
        {canUseCalendar ? (
          <IntegrationSection
            serviceId="google-calendar"
            title="Google Calendar"
            guide={CalendarGuide}
            description="Синхронизация мероприятий, уведомления, цвета и состав данных."
            connected={googleCalendarConnected}
            loading={googleCalendarLoading}
          >
            <GoogleCalendarSettings redirectPath="/cabinet/integrations" />
          </IntegrationSection>
        ) : null}

        {canManageOzonPay ? (
          <IntegrationSection
            serviceId="ozon-pay"
            title="Ozon Банк"
            guide={OzonGuide}
            description="Ссылки на оплату услуг и учёт поступлений в Ведело."
            connected={Boolean(ozonPaySettings.data?.enabled)}
            loading={ozonPaySettings.isFetching && !ozonPaySettings.data}
          >
            <OzonPaySettings key={ozonTenantId} tenantId={ozonTenantId} settingsQuery={ozonPaySettings} />
          </IntegrationSection>
        ) : null}

        {canUsePublicLeadApi ? (
          <IntegrationSection
            serviceId="public-leads"
            title="Входящие заявки API"
            guide={IntegrationsApiGuide}
            description="Ключи для сайта, Tilda и других источников заявок."
            connected={isEnabled && apiKeys.some((item) => item.enabled)}
          >
            <div className="flex flex-col gap-3">
              <div className="text-sm text-gray-600">
                Создайте отдельный ключ для каждого источника заявок. Название
                ключа будет показано на карточке заявки/мероприятия
              </div>

              <IconCheckBox
                label="Принимать заявки через API"
                checked={isEnabled}
                onClick={() => saveCustom({ publicLeadEnabled: !isEnabled })}
                noMargin
              />

              <CopyField label="Адрес для заявок с сайта" value={endpointUrl} />

              <div className="tablet:grid-cols-2 grid grid-cols-1 gap-2">
                {apiKeys.length === 0 ? (
                  <div className="tablet:col-span-2 rounded-xl bg-(--cabinet-paper) px-3 py-3 text-sm text-gray-600">
                    Ключей пока нет. Создайте первый ключ для сайта, Tilda или
                    другого источника заявок.
                  </div>
                ) : (
                  apiKeys.map((item) => (
                    <div
                      key={item.id}
                      className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl bg-(--cabinet-paper) p-3"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-gray-900">
                          {item.name}
                        </div>
                        <div className="mt-1 text-xs text-gray-500">
                          {item.key
                            ? `...${item.key.slice(-8)}`
                            : 'Ключ не задан'}
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span
                          className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                            item.enabled
                              ? 'border-transparent bg-(--cabinet-success-soft) text-(--cabinet-success)'
                              : 'border-transparent bg-(--cabinet-surface) text-(--cabinet-muted)'
                          }`}
                        >
                          {item.enabled ? 'Активен' : 'Отключен'}
                        </span>
                        <div className="flex shrink-0 justify-end gap-2">
                          <IconActionButton
                            icon={faPencilAlt}
                            size="sm"
                            variant="warning"
                            title="Настроить ключ"
                            onClick={() => openApiKeyEditor(item)}
                          />
                          <IconActionButton
                            icon={faTrash}
                            size="sm"
                            variant="danger"
                            title="Удалить ключ"
                            onClick={() => deleteApiKey(item)}
                            disabled={isSaving}
                          />
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="action-icon-button action-icon-button--success tablet:w-auto flex h-10 w-full cursor-pointer items-center justify-center rounded px-3 text-sm font-semibold"
                  onClick={() => openApiKeyEditor()}
                  disabled={isSaving}
                >
                  Добавить ключ
                </button>
              </div>
            </div>
          </IntegrationSection>
        ) : null}

        {radist.allowed ? (
          <IntegrationSection
            serviceId="radist"
            title="Радист"
            devOnly
            description="МАКС, ВК, личный Телеграм, WhatsApp и Авито. Правила задаются отдельно для каждого аккаунта."
            guide={RadistGuide}
            loading={radist.query.isLoading}
            connected={radist.connected}
            warning={radist.warning}
            reason={radist.reason}
          >
            <RadistSettings status={radist} />
          </IntegrationSection>
        ) : null}

        {canUseAvito ? (
          <IntegrationSection
            serviceId="avito"
            title="Avito"
            guide={AvitoGuide}
            description="Переписка по объявлениям. Новый чат создаёт черновик заявки."
            connected={avitoEnabled && avitoStatus !== 'auth_error'}
            warning={avitoStatus === 'auth_error' || (avitoEnabled && (avitoStatus !== 'connected' || !avitoUserId.trim()))}
            reason={avitoStatusText}
            loading={avitoLoading}
          >
            <div className="flex flex-col gap-3">
              <div className="text-sm text-gray-600">
                Подключение выполняется отдельно для вашего аккаунта Avito.
                Сообщения из новых чатов будут попадать в CRM как заявки со
                статусом Черновик.
              </div>

              <Notice
                tone={
                  avitoStatus === 'auth_error' ? 'error' :
                  avitoEnabled && (avitoStatus === 'webhook_manual' || !avitoUserId.trim()) ? 'warning' :
                  avitoEnabled ? 'success' : 'neutral'
                }
                className="rounded"
              >
                Статус: {avitoStatusText}
                {avitoLastWebhookAt ? (
                  <span className="block text-xs">
                    Последнее событие:{' '}
                    {new Date(avitoLastWebhookAt).toLocaleString()}
                  </span>
                ) : null}
                {avitoLastError ? (
                  <span className="block text-xs">
                    Ошибка: {avitoLastError}
                  </span>
                ) : null}
              </Notice>

              <div className="tablet:grid-cols-2 grid grid-cols-1 gap-3">
                <Input
                  label="Avito Client ID"
                  help={fieldHelp['integrations.avitoCredentials']}
                  value={avitoClientId}
                  onChange={(value) => saveCustom({ avitoClientId: value })}
                  noMargin
                  fullWidth
                />
                <Input
                  label="Avito User ID"
                  value={avitoUserId}
                  onChange={(value) => saveCustom({ avitoUserId: value })}
                  noMargin
                  fullWidth
                />
              </div>

              <Input
                label="Avito Client Secret"
                value={avitoClientSecret}
                onChange={(value) => saveCustom({ avitoClientSecret: value })}
                type="password"
                noMargin
                fullWidth
              />



              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="action-icon-button action-icon-button--success tablet:w-auto flex h-10 w-full cursor-pointer items-center justify-center rounded px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60"
                  onClick={connectAvito}
                  disabled={
                    avitoLoading || !avitoClientId || !avitoClientSecret
                  }
                >
                  {avitoEnabled ? 'Переподключить' : 'Подключить'}
                </button>
                <button
                  type="button"
                  className="action-icon-button action-icon-button--warning tablet:w-auto flex h-10 w-full cursor-pointer items-center justify-center rounded px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60"
                  onClick={checkAvito}
                  disabled={
                    avitoLoading || !avitoClientId || !avitoClientSecret
                  }
                >
                  Проверить
                </button>
                <button
                  type="button"
                  className="action-icon-button action-icon-button--danger tablet:w-auto flex h-10 w-full cursor-pointer items-center justify-center rounded px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60"
                  onClick={disconnectAvito}
                  disabled={avitoLoading || !avitoEnabled}
                >
                  Отключить
                </button>
              </div>
            </div>
          </IntegrationSection>
        ) : null}

        {canUseVk ? (
          <IntegrationSection
            serviceId="vk-group"
            title="VK — сообщество"
            guide={VkGuide}
            description="Ответы от имени сообщества, не с личной страницы."
            connected={vkEnabled && vkStatus !== 'auth_error'}
            warning={vkNeedsTest || vkStatus === 'auth_error' || (vkEnabled && vkStatus !== 'connected')}
            reason={vkStatusText}
            loading={vkLoading}
          >
            <div className="flex flex-col gap-3">
              <div className="text-sm text-gray-600">
                Подключение выполняется отдельно для вашей группы VK. Сообщения
                из новых диалогов будут попадать в CRM как заявки со статусом
                Черновик.
              </div>

              <Notice
                tone={
                  vkNeedsTest ? 'warning' : vkEnabled && vkStatus !== 'auth_error'
                    ? 'success'
                    : vkStatus === 'auth_error'
                      ? 'error'
                      : 'neutral'
                }
                className="rounded"
              >
                Статус: {vkStatusText}
                {vkNeedsTest && <span className="block">Попросите другого человека написать в сообщество, затем обновите страницу. Кнопка «Проверить» проверяет ключ, а не доставку.</span>}
                {vkLastWebhookAt ? (
                  <span className="block text-xs">
                    Последнее событие:{' '}
                    {new Date(vkLastWebhookAt).toLocaleString()}
                  </span>
                ) : null}
                {vkLastError ? (
                  <span className="block text-xs">Ошибка: {vkLastError}</span>
                ) : null}
              </Notice>

              <div className="tablet:grid-cols-2 grid grid-cols-1 gap-3">
                <Input
                  label="VK Group ID"
                  value={vkGroupId}
                  onChange={(value) => saveCustom({ vkGroupId: value })}
                  noMargin
                  fullWidth
                />
                <Input
                  label="Строка подтверждения Callback API"
                  help={fieldHelp['integrations.vkCallback']}
                  value={vkConfirmationCode}
                  onChange={(value) =>
                    saveCustom({ vkGroupConfirmationCode: value })
                  }
                  noMargin
                  fullWidth
                />
              </div>

              <Input
                label="Токен сообщества VK"
                help={fieldHelp['integrations.vkToken']}
                value={vkAccessToken}
                onChange={(value) => saveCustom({ vkGroupAccessToken: value })}
                type="password"
                noMargin
                fullWidth
              />

              <div className="tablet:grid-cols-2 grid grid-cols-1 gap-3">
                <CopyField
                  label="Адрес webhook VK"
                  help={fieldHelp['integrations.webhook']}
                  value={vkWebhookUrl}
                  beforeCopy={() => vkWebhookToken || !vkDisplayedWebhookToken ||
                    saveCustom({ vkGroupWebhookToken: vkDisplayedWebhookToken })}
                />
                <CopyField
                  label="Secret key Callback API"
                  value={vkDisplayedWebhookSecret}
                  onChange={value => saveCustom({ vkGroupWebhookSecret: value })}
                  beforeCopy={() => vkWebhookSecret ||
                    saveCustom({ vkGroupWebhookSecret: vkDisplayedWebhookSecret })}
                />
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="action-icon-button action-icon-button--success tablet:w-auto flex h-10 w-full cursor-pointer items-center justify-center rounded px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60"
                  onClick={connectVk}
                  disabled={
                    vkLoading ||
                    !vkGroupId ||
                    !vkAccessToken ||
                    !vkConfirmationCode
                  }
                >
                  {vkEnabled ? 'Переподключить' : 'Подключить'}
                </button>
                <button
                  type="button"
                  className="action-icon-button action-icon-button--warning tablet:w-auto flex h-10 w-full cursor-pointer items-center justify-center rounded px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60"
                  onClick={checkVk}
                  disabled={vkLoading || !vkGroupId || !vkAccessToken}
                >
                  Проверить
                </button>
                <button
                  type="button"
                  className="action-icon-button action-icon-button--danger tablet:w-auto flex h-10 w-full cursor-pointer items-center justify-center rounded px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60"
                  onClick={disconnectVk}
                  disabled={vkLoading || !vkEnabled}
                >
                  Отключить
                </button>
              </div>
            </div>
          </IntegrationSection>
        ) : null}

        {canUseTelegram ? (
          <IntegrationSection
            serviceId="telegram"
            title="Telegram — личный аккаунт"
            guide={TelegramBusinessGuide}
            description="Через бота. Клиенты пишут вам, ответить можно в течение 24 часов."
            connected={telegramStatus === 'connected'}
            warning={telegramStatus === 'auth_error' || (telegramEnabled && telegramStatus !== 'connected')}
            reason={telegramStatusText}
            loading={telegramLoading}
          >
            <div className="flex flex-col gap-3">
              <div className="text-sm text-gray-600">
                Подключите собственного Business Bot. Новые сообщения будут
                сохраняться в CRM, а отвечать можно из модального окна «Диалог
                с клиентом». Создание карточек для неизвестных контактов
                настраивается ниже.
              </div>

              <Notice
                tone={
                  telegramStatus === 'connected'
                    ? 'success'
                    : telegramStatus === 'auth_error'
                      ? 'error'
                      : telegramEnabled
                        ? 'warning'
                        : 'neutral'
                }
                className="rounded"
              >
                Статус: {telegramStatusText}
                {telegramStatusData?.botUsername ? (
                  <span className="block text-xs">
                    Бот: @{telegramStatusData.botUsername}
                  </span>
                ) : null}
                <span className="block text-xs">
                  Исходящие запросы:{' '}
                  {telegramStatusData?.proxyEnabled
                    ? `через ${String(
                        telegramStatusData.proxyType || 'HTTP'
                      ).toUpperCase()}-прокси`
                    : 'напрямую с сервера'}
                </span>
                {telegramStatusData?.lastMessageAt ? (
                  <span className="block text-xs">
                    Последнее сообщение:{' '}
                    {new Date(telegramStatusData.lastMessageAt).toLocaleString()}
                  </span>
                ) : null}
                {telegramStatusData?.lastError ? (
                  <span className="block text-xs">
                    Ошибка: {telegramStatusData.lastError}
                  </span>
                ) : null}
              </Notice>

              <Input
                label={
                  telegramStatusData?.hasBotToken
                    ? 'Новый токен бота для переподключения'
                    : 'Токен бота из BotFather'
                }
                value={telegramBotToken}
                onChange={setTelegramBotToken}
                type="password"
                noMargin
                fullWidth
              />

              <TelegramPushAudience
                value={telegramPushAudience}
                onChange={saveTelegramPushAudience}
                disabled={isSaving || telegramLoading}
              />

              <Notice tone="info" className="rounded text-xs leading-5">
                Сначала включите у бота Secretary Mode / «Режим секретаря» в
                настройках @BotFather. Затем добавьте его в Telegram: Настройки
                → Telegram для бизнеса → Чат-боты и выдайте права на чтение и
                ответы. Старые сообщения до подключения в CRM не загрузятся.
              </Notice>

              <div className="rounded-xl bg-(--cabinet-paper) px-3 py-3">
                <IconCheckBox
                  label="Создавать карточку клиента, если контакта Telegram нет в базе клиентов"
                  help={fieldHelp['integrations.telegramAutoClients']}
                  checked={telegramAutoCreateClients}
                  onClick={saveTelegramAutoCreateClients}
                  noMargin
                />
                <div className="mt-2 text-xs leading-5 text-gray-500">
                  Если выключить настройку, новые сообщения сохранятся как
                  непривязанные Telegram-диалоги. Их можно будет привязать к
                  клиенту вручную. При создании карточки Ведело отправит
                  уведомление, если уведомления включены.
                </div>
                <Notice
                  tone="warning"
                  className="mt-2 rounded text-xs font-medium leading-5"
                >
                  Важно: не включайте эту настройку, если бот подключён к вашему
                  личному Telegram-аккаунту. Иначе Ведело будет создавать
                  карточки для друзей, родственников и других личных контактов,
                  которые напишут вам в Telegram.
                </Notice>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="action-icon-button action-icon-button--success tablet:w-auto flex h-10 w-full cursor-pointer items-center justify-center rounded px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60"
                  onClick={connectTelegram}
                  disabled={telegramLoading || !telegramBotToken.trim()}
                >
                  {telegramEnabled ? 'Переподключить' : 'Подключить'}
                </button>
                <button
                  type="button"
                  className="action-icon-button action-icon-button--warning tablet:w-auto flex h-10 w-full cursor-pointer items-center justify-center rounded px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60"
                  onClick={checkTelegram}
                  disabled={
                    telegramLoading || !telegramStatusData?.hasBotToken
                  }
                >
                  Проверить
                </button>
                <button
                  type="button"
                  className="action-icon-button action-icon-button--danger tablet:w-auto flex h-10 w-full cursor-pointer items-center justify-center rounded px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60"
                  onClick={disconnectTelegram}
                  disabled={telegramLoading || !telegramEnabled}
                >
                  Отключить
                </button>
              </div>

              {isDeveloper && loggedUser?.impersonation?.active !== true && telegramEnabled ? (
                <TelegramQuestionnaireSettings
                  key={siteSettings?.tenantId ?? loggedUser?._id}
                  connected={telegramStatus === 'connected'}
                  disabled={telegramLoading}
                />
              ) : null}
            </div>
          </IntegrationSection>
        ) : null}

        {canUseTelephony ? (
          <IntegrationSection
            serviceId="telephony"
            title="Novofon IP-телефония"
            guide={NovofonGuide}
            description="Прием звонков в CRM и подготовка заявки после разговора."
            connected={novofonEnabled && Boolean(novofonApiKey)}
            warning={novofonEnabled && !novofonApiKey}
          >
            <div className="flex flex-col gap-3">
              <div className="text-sm text-gray-600">
                Подключите свой аккаунт Novofon, чтобы звонки попадали в CRM.
                После разговора можно будет открыть звонок, добавить заметку,
                распознать запись и подготовить черновик заявки.
              </div>

              <IconCheckBox
                label="Включить интеграцию Novofon"
                checked={novofonEnabled}
                onClick={() =>
                  saveCustom({
                    novofonEnabled: !novofonEnabled,
                    novofonWebhookSecret:
                      novofonWebhookSecret || generateNovofonSecret(),
                  })
                }
                noMargin
              />

              <Input
                label="Ключ Novofon"
                value={novofonApiKey}
                onChange={(value) => saveCustom({ novofonApiKey: value })}
                noMargin
                fullWidth
              />

              <CopyField label="Секретный ключ" value={novofonWebhookSecret} />
              <CopyField label="Адрес для уведомлений Novofon" value={novofonWebhookUrl} />

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="action-icon-button action-icon-button--warning tablet:w-auto flex h-10 w-full cursor-pointer items-center justify-center rounded px-3 text-sm font-semibold"
                  onClick={() =>
                    saveCustom({
                      novofonWebhookSecret: generateNovofonSecret(),
                    })
                  }
                  disabled={isSaving}
                >
                  Обновить секретный ключ
                </button>
              </div>
            </div>
          </IntegrationSection>
        ) : null}

        {canManageCoachLine ? (
          <IntegrationSection
            key={loggedUser._id}
            serviceId="coach"
            title="Помощник разговора"
            guide={CoachGuide}
            description="Переадресация звонков Novofon на ваш мобильный и подсказки в приложении."
          >
            {savedAiIntegrationEnabled === false && (
              <Notice tone="warning" className="mb-3">
                ИИ отключён. Для подсказок во время звонка{' '}
                {canUseAi
                  ? 'включите ИИ в разделе «ИИ-провайдер».'
                  : 'нужно включить ИИ. Настройка доступна с опцией «ИИ-возможности».'}
              </Notice>
            )}
            <CallCoachLineSettings ownerId={String(loggedUser._id)} />
          </IntegrationSection>
        ) : null}

        {canUseAi ? (
          <IntegrationSection
            serviceId="ai"
            title="ИИ-провайдер"
            guide={AIProviderGuide}
            description="ИИ Ведело с оплатой из баланса или ваш собственный AITunnel."
            connected={!developerAiProvider && isAiProviderConnected}
            warning={
              !developerAiProvider && aiIntegrationEnabled &&
              (!isAiProviderConfigured ||
                (aiAnalysisProvider === 'artistcrm' && !aiUsage?.available))
            }
          >
            <div className="flex flex-col gap-3">
              <div className="text-sm text-gray-600">
                Выберите сервис, который будет анализировать текст и заполнять
                черновики мероприятий. Для общего ИИ ключ не нужен. Сначала расходуется включённая в тариф сумма, если она есть, затем баланс. При собственном ключе списаний со стороны Ведело
                нет.
              </div>
              {!canUseTelephony && (
                <Notice tone="warning" className="rounded-md">
                  Для анализа записей из журнала звонков нужна опция «IP-телефония».
                </Notice>
              )}
              <IconCheckBox
                label="Включить ИИ-интеграцию"
                checked={aiIntegrationEnabled}
                disabled={isSaving || saveLocalAi.isPending}
                onClick={() => {
                  if (isSaving || saveLocalAi.isPending) return
                  saveCustom(
                    {
                      aiIntegrationEnabled: !aiIntegrationEnabled,
                    },
                    {
                      successMessage: !aiIntegrationEnabled
                        ? 'ИИ-интеграция включена'
                        : 'ИИ-интеграция приостановлена',
                    }
                  )
                }}
                noMargin
              />
              <Select
                label="Провайдер ИИ"
                aria-label="Провайдер ИИ"
                help={fieldHelp['integrations.aiProvider']}
                value={developerAiProvider || aiAnalysisProvider}
                onChange={selectAiProvider}
                disabled={isSaving || saveLocalAi.isPending || (canManageLocalAi && localAiQuery.isLoading)}
                options={[
                  { value: 'artistcrm', label: 'ИИ Ведело' },
                  ...(canManageLocalAi
                    ? [{ value: 'fu02', label: 'ИИ Ведело Fu02 (разработчик)' }]
                    : []),
                  { value: 'aitunnel', label: 'Свой AITunnel' },
                  ...(isDeveloper
                    ? [{ value: 'deepseek', label: 'DeepSeek (разработчик)' }]
                    : []),
                  ...(canManageLocalAi
                    ? [{ value: 'local', label: 'Локальный (тест)' }]
                    : []),
                ]}
                noMargin
                fullWidth
              />
              {developerAiProvider ? (
                localAiQuery.data ? (
                  <LocalAiSettings
                    key={`${loggedUser._id}:${developerAiProvider}`}
                    provider={developerAiProvider}
                    settings={localAiQuery.data}
                    onSave={async (values) => {
                      await saveLocalAi.mutateAsync(values)
                      snackbar.success(`Настройки ${developerAiName} сохранены`)
                    }}
                    saving={saveLocalAi.isPending}
                    disabled={isSaving}
                  />
                ) : localAiQuery.isError ? (
                  <Notice tone="error" role="alert" className="flex flex-wrap items-center gap-2">
                    Не удалось загрузить настройки {developerAiName}
                    <AppButton variant="secondary" onClick={() => localAiQuery.refetch()}>
                      Повторить
                    </AppButton>
                  </Notice>
                ) : (
                  <p role="status" className="text-sm text-[var(--ui-secondary-text)]">
                    Загружаем настройки {developerAiName}…
                  </p>
                )
              ) : aiAnalysisProvider === 'artistcrm' ? (
                <div className="ai-billing-card flex flex-col gap-3 rounded-xl bg-(--cabinet-paper) p-3">
                  {aiUsageLoading ? (
                    <div className="ai-billing-card__description text-sm text-(--cabinet-muted)">
                      Загружаем баланс и расходы...
                    </div>
                  ) : (
                    <>
                      <div className="tablet:grid-cols-3 grid grid-cols-1 gap-2">
                        <div>
                          <div className="ai-billing-card__label text-xs text-(--cabinet-muted)">
                            Баланс
                          </div>
                          <div className="ai-billing-card__value font-semibold text-(--cabinet-ink)">
                            {formatMoney(aiUsage?.balance || 0)}
                          </div>
                        </div>
                        <div>
                          <div className="ai-billing-card__label text-xs text-(--cabinet-muted)">
                            Макс. текущий порог
                          </div>
                          <div className="ai-billing-card__value font-semibold text-(--cabinet-ink)">
                            больше {formatMoney(aiUsage?.requiredBalance || 0)}
                          </div>
                        </div>
                        <div>
                          <div className="ai-billing-card__label text-xs text-(--cabinet-muted)">
                            Всего списано
                          </div>
                          <div className="ai-billing-card__value font-semibold text-(--cabinet-ink)">
                            {formatMoney(aiUsage?.summary?.charged || 0)} ·{' '}
                            {aiUsage?.summary?.operations || 0} операций
                          </div>
                        </div>
                      </div>
                      {aiUsage?.tariffIncluded?.enabled ? (
                        <div className="ai-billing-tariff rounded-xl bg-(--cabinet-surface) px-3 py-2">
                          <div className="ai-billing-card__label text-xs text-(--cabinet-muted)">
                            ИИ включён в тариф
                          </div>
                          <div className="ai-billing-card__value font-semibold text-(--cabinet-ink)">
                            Израсходовано{' '}
                            {formatMoney(aiUsage.tariffIncluded.usedRub || 0)} из{' '}
                            {formatMoney(aiUsage.tariffIncluded.includedRub || 0)}
                            {' · '}осталось{' '}
                            {formatMoney(aiUsage.tariffIncluded.remainingRub || 0)}
                          </div>
                          <div className="ai-billing-card__description text-xs text-(--cabinet-muted)">
                            {aiUsage.tariffIncluded.coveredByTariff
                              ? 'Запросы ИИ пока идут за счёт тарифа, баланс не расходуется. Сверх включённой суммы списания идут с баланса.'
                              : 'Включённая в тариф сумма на этот месяц исчерпана: запросы ИИ списываются с баланса.'}
                          </div>
                        </div>
                      ) : null}
                      <div className="tablet:grid-cols-2 grid grid-cols-1 gap-2">
                        <div className="ai-billing-estimate rounded-xl bg-(--cabinet-surface) px-3 py-2">
                          <div className="ai-billing-card__label text-xs text-(--cabinet-muted)">
                            Голосовое сообщение
                          </div>
                          <div className="ai-billing-card__value font-semibold text-(--cabinet-ink)">
                            ≈ {formatMoney(aiAverageCosts.voiceMessage)}
                          </div>
                          <div className="ai-billing-card__description text-xs text-(--cabinet-muted)">
                            Распознавание речи
                          </div>
                        </div>
                        <div className="ai-billing-estimate rounded-xl bg-(--cabinet-surface) px-3 py-2">
                          <div className="ai-billing-card__label text-xs text-(--cabinet-muted)">
                            Звонок из телефонии
                          </div>
                          <div className="ai-billing-card__value font-semibold text-(--cabinet-ink)">
                            ≈ {formatMoney(aiAverageCosts.phoneCall)}
                          </div>
                          <div className="ai-billing-card__description text-xs text-(--cabinet-muted)">
                            Расшифровка и анализ звонка
                          </div>
                        </div>
                      </div>
                      <div className="ai-billing-card__description text-xs text-(--cabinet-muted)">
                        Ориентир рассчитан по последним операциям. Длинные
                        записи могут стоить дороже.
                      </div>
                      {!aiUsage?.platformConfigured ? (
                        <Notice
                          tone="error"
                          role="alert"
                          className="ai-billing-card__danger rounded-md"
                        >
                          Общий ИИ временно не настроен администратором.
                        </Notice>
                      ) : !aiUsage?.available ? (
                        <Notice
                          tone="warning"
                          className="ai-billing-card__warning rounded-md"
                        >
                          Для части ИИ-операций недостаточно средств. Пополните
                          баланс так, чтобы он был больше средней стоимости
                          нужной операции, или подключите свой AITunnel.
                        </Notice>
                      ) : null}
                    </>
                  )}
                </div>
              ) : (
                <div className="tablet:grid-cols-2 grid grid-cols-1 gap-3">
                  {aiAnalysisProvider === 'deepseek' ? (
                    <Input
                      label="API-ключ DeepSeek"
                      type="password"
                      value={deepseekKey}
                      onChange={(value) => saveCustom({ deepseekKey: value })}
                      noMargin
                      fullWidth
                    />
                  ) : (
                    <Input
                      label="Ключ AITunnel"
                      type="password"
                      value={aitunnelKey}
                      onChange={(value) =>
                        saveCustom({
                          aitunnelKey: value,
                          aitunnelEnabled: Boolean(value),
                          aiTranscriptionProvider: value ? 'aitunnel' : '',
                        })
                      }
                      noMargin
                      fullWidth
                    />
                  )}
                  <Input
                    label="Модель AI-анализа"
                    help={fieldHelp['integrations.aiModels']}
                    value={aiAnalysisModel}
                    onChange={(value) =>
                      saveCustom({
                        aiAnalysisProvider,
                        aiAnalysisModel: value,
                      })
                    }
                    noMargin
                    fullWidth
                  />
                </div>
              )}
              {!developerAiProvider && aiAnalysisProvider === 'aitunnel' ? (
                <Input
                  label="Модель распознавания записей звонков"
                  value={aiTranscriptionModel}
                  onChange={(value) =>
                    saveCustom({
                      aiTranscriptionProvider: 'aitunnel',
                      aiTranscriptionModel: value,
                    })
                  }
                  noMargin
                  fullWidth
                />
              ) : !developerAiProvider && aiAnalysisProvider === 'deepseek' ? (
                <Notice tone="info" className="flex flex-col gap-3 rounded-md p-3">
                  <div>
                    DeepSeek доступен только разработчику и анализирует готовый
                    текст. Для расшифровки аудиозаписей звонков нужен отдельный
                    ключ AITunnel.
                  </div>
                  <div className="tablet:grid-cols-2 grid grid-cols-1 gap-3">
                    <Input
                      label="Ключ AITunnel для распознавания (необязательно)"
                      type="password"
                      value={aitunnelKey}
                      onChange={(value) =>
                        saveCustom({
                          aitunnelKey: value,
                          aitunnelEnabled: Boolean(value),
                          aiTranscriptionProvider: value ? 'aitunnel' : '',
                        })
                      }
                      noMargin
                      fullWidth
                    />
                    <Input
                      label="Модель распознавания"
                      value={aiTranscriptionModel}
                      onChange={(value) =>
                        saveCustom({
                          aiTranscriptionProvider: 'aitunnel',
                          aiTranscriptionModel: value,
                        })
                      }
                      disabled={!aitunnelKey}
                      noMargin
                      fullWidth
                    />
                  </div>
                </Notice>
              ) : null}
              {aiUsage?.recent?.length > 0 ? (
                <div className="rounded-xl bg-(--cabinet-paper) p-3">
                  <div className="mb-2 font-semibold text-gray-900">
                    Последние расходы ИИ Ведело
                  </div>
                  <div className="flex flex-col divide-y divide-(--cabinet-divider) text-sm">
                    {aiUsage.recent.slice(0, 5).map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-3 py-2"
                      >
                        <div>
                          <div className="text-gray-800">
                            {{
                              call_transcription: 'Расшифровка звонка',
                              call_analysis: 'Анализ звонка',
                              voice_transcription: 'Голосовой ввод',
                              event_draft: 'Черновик мероприятия',
                              calendar_import: 'Импорт Google Calendar',
                              file_analysis: 'Анализ файла',
                              file_import: 'Импорт из файла',
                            }[item.feature] || item.feature}
                          </div>
                          <div className="text-xs text-gray-500">
                            {new Date(item.createdAt).toLocaleString('ru-RU')}
                          </div>
                        </div>
                        <div className="font-semibold text-gray-900">
                          {item.status === 'succeeded'
                            ? formatMoney(item.charged || 0)
                            : 'Без списания'}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </IntegrationSection>
        ) : null}
        {!canUseCalendar &&
        !canManageCoachLine &&
        !canUseTelephony &&
        !canUseAi &&
        !canUseAvito &&
        !canUseVk &&
        !canUseTelegram ? (
          <Notice tone="warning" className="shrink-0 rounded px-4 py-3">
            Google Calendar, Avito, VK, Telegram, IP-телефония и
            AI-интеграции доступны только на тарифах с соответствующими
            опциями.
          </Notice>
        ) : null}
    </IntegrationDirectory>
  )
}

export default IntegrationsContent
