# Ведело: карта проекта для разработки

Ведело помогает частному специалисту не потерять заявку, договориться с клиентом, провести работу и получить деньги. Основной сценарий с телефона: входящее обращение → заявка → следующий контакт → предложение → задаток → работа → расчёт и документы. Это ориентир, а не обязательная последовательность: заказ возможен без КП, платёж — без заказа.

Правила изменений — [AGENTS.md](../AGENTS.md). Ниже пути от корня репозитория. Выбери нужную строку, проследи действие до записи и обратного чтения. Для статуса задачи найди её код или название в [плане](ROADMAP.md); поиск по всем частям: `rg -n 'КОД_ИЛИ_НАЗВАНИЕ' docs/ROADMAP*.md`. Архив не заменяет актуальный статус в треках. Если инструкция расходится с поведением, сверь обработчик, вызывающий экран и тест; отличай реализованное от запланированного и опубликованного.

## Как устроен кабинет

- **Регистрация.** В Web/PWA и Android сначала показываются три обязательных пункта о документах; только после их отметки и нажатия «Продолжить» доступны телефон и разрешённые способы регистрации. Возврат к документам сохраняет отметки; серверная логика согласий не менялась.
- **Вход и навигация.** `app/cabinet/page.js` и `helpers/cabinetStartPage.mjs` выбирают стартовый раздел (по умолчанию «Важное»). Выбор привязан к браузеру, пользователю и организации. Не перекрывай прямую ссылку или возврат из фона. `app/cabinet/[page]/page.js` → `app/cabinet/[page]/cabinet.js` → `layouts/content/contentsMap.js`. Права и названия — `helpers/constants.js`, видимость — `components/CabinetDock.js` и `layouts/content/SectionsContent.js`. Мобильный веб и нативное приложение — разные реализации.
- **Данные.** `server/fetchProps.js` выбирает наборы по разделу → `components/StateLoader.js` → TanStack Query (`helpers/queryKeys.js`, профильный хук). Список клиентов `null` не загружен, `[]` успешно пуст. Не помечай неполную выборку полной. Jotai хранит состояние интерфейса и поддерживает старые компоненты; проверь `state/itemsFuncGenerator.js` и обновление кэша после записи. Проверка: `helpers/cabinetStateHydration.test.mjs`.
- **Модальные окна.** `modalsAtom` → `layouts/modals/ModalsPortal.js` → `layouts/modals/modalsFuncGenerator.js`. В `layouts/modals/modalsFunc/` просмотр и изменение часто разделены. Проверь сохранение, отмену и повторное открытие.
- **Сервер.** Next.js → обработчик в `app/api/` → сервис в `server/` → Mongoose (`models/`, `schemas/`). Для веб-сессии — `server/getTenantContext.js`, для общих маршрутов — `server/getRequestContext.js`: при неверном Bearer нет перехода на веб-сессию. Отдельно проверяй роль, тариф и доступ к связанной записи.
- **Android.** Маршрут `mobile/app/` → функция `mobile/src/features/` → `mobile/src/shared/api/`. Смотри как `app/api/mobile/v1/` и `server/mobile/`, так и общие маршруты. При автономной записи проверь `mobile/src/shared/storage/outbox.ts` и `mobile/src/shared/sync/`: повтор после восстановления связи не должен создавать дубль. [Паритет](MOBILE_PWA_PARITY.md) · [приёмка кабинета](design/CABINET_ACCEPTANCE.md) · [выпуск](ANDROID_RELEASE_CHECKLIST.md).

## Что меняется вместе

| Задача | Где начинать и что проверить |
| --- | --- |
| Заявка, заказ, мероприятие | `layouts/content/EventsContent.js`, `layouts/cards/EventCard.js`, `eventViewFunc.js` и `eventFunc.js` в каталоге модалок. Доступность классической и компактной форм — `helpers/eventFormVariant.mjs`. Создание — `app/api/events/route.js`, изменение и удаление — `app/api/events/[id]/route.js`. Статусы `draft`, `active`, `canceled`, `closed`; «Завершено» по времени не записывается отдельным статусом. |
| «Важное», задачи, напоминания | `helpers/pastRequests.js`, `helpers/additionalEvents.js`, `helpers/upcomingEventsOverview.js`, `mobile/src/features/attention/selectors.ts`. У заявки следующий шаг — невыполненная задача с датой в `additionalEvents[]`, в том числе просроченная. Не смешивай с личными записями. Сверь календарь, счётчик и `server/additionalEventsPushReminders.js` на границе дня. |
| Клиент, обращение, переписка | `helpers/useClientsQuery.js`, `app/api/clients/`, [публичные заявки](PUBLIC_LEADS_API.md), `layouts/content/IntegrationsContent.js`, [Радист](RADIST_INTEGRATION.md). Различай подключение канала, получение истории и право отправить сообщение. Проверь повтор входящего сообщения и конфликт контактов. В `layouts/modals/modalsFunc/clientMessengerFunc.js` различай просмотр ленты и адрес ответа. Для Авито проверяй и локальный счётчик, и квитанцию прямого подключения. |
| КП и документы | [КП](COMMERCIAL_PROPOSALS_GUIDE.md): `components/EventProposalsSection.js`, `server/proposals.js`. Ссылка, отправка, выбор и применение — разные состояния. [Документы](DOCX_DOCUMENTS_GUIDE.md): `server/webDocumentGeneration.js`, `server/entityDocumentRouteHandlers.js`. Проверь доступ после повторного чтения. |
| Деньги | `app/api/events/[id]/deposit/route.js`, `helpers/paymentSummary.mjs`, [контракт платежей](design/CABINET_PAYMENT_CONTRACT.md). Сумма договора, обещание (`obligation`) и поступление различны. Повтор задатка после потери ответа не должен удвоить оплату. Подписка на саму CRM — отдельный контур `app/api/billing/`. Управление действующей пробой после регистрации — `app/api/billing/preferences/route.js` и `server/personalTariffService.js`; не путай с подарочным продлением или предложением новым пользователям. |
| Календарь | Синхронизация — `server/CRUD.js`, `app/api/google-calendar/`; [импорт](GOOGLE_CALENDAR_AI_IMPORT.md) — отдельное подключение. Проверь часовой пояс, перенос, удаление и повтор. |
| Установленная веб-версия | `proxy.js`, `helpers/domainMigration.mjs`, `server/serviceWorkerScript.js`, [перенос домена](BRAND_AND_PWA_MIGRATION.md). Проверяй оба адреса скрипта: `/sw.js` и `/service-worker.js`. |

## ИИ внутри продукта

- **Ввод и правка:** [помощник](AI_ASSISTANT_PROPOSAL.md). `app/api/events/ai-draft/route.js` создаёт черновик; `app/api/events/ai-edit/route.js` различает намерение, подготовку и применение. Сверь `server/aiActions.js`, `server/aiWorkChain.js`, `helpers/aiTransactionRequest.mjs`. Проверяй полную фразу: сумма договора не означает оплату. При неоднозначности сохраняй контекст уточнения. Ручная правка снимает метку ИИ только у изменённого значения.
- **Голос, звонки, фото:** `app/api/events/voice-transcript/route.js`, `server/callTranscription.js`, [телефония](TELEPHONY_AI_INTEGRATION_PLAN.md), [фоточерновик](ai-photo-draft/README.md). [Локальный узел](LOCAL_AI_NODE.md) и [его проверка](LOCAL_AI_TEST.md) не подтверждают работу облачного провайдера.
- **Доступ и стоимость:** [тарификация](AI_BILLING.md), `server/aiBilling.js` — расчёт, резерв, завершение или обработка сбоя. [Импорт файла](FILE_AI_IMPORT.md) резервирует этап отдельно. После неопределённого ответа перечитай задание, не запускай оплату повторно. В тестах подменяй провайдера, отдельно отмечай реальные вызовы.

## Меню и общие настройки

`layouts/content/SectionsContent.js` — основное меню. «Уведомления», «Интеграции» и «Импорт и экспорт» доступны из него с учётом прав. В `layouts/content/SettingsContent.js` оставлены «Рабочее пространство», «Внешний вид» и «Синхронизация»: не восстанавливай дублирующий блок «Подключения». Внутри «Синхронизации» — отдельный блок «Копия данных» и сводка локальной очереди (`helpers/serverSyncQueue.js`): текущий кабинет отдельно, для старых записей без привязки разбор только разработчику вне подмены. Переписки открываются из «Важного», а не отдельным пунктом меню.

## Поддержка карты

Обновляй строку при изменении контракта или маршрута. Закрытые задачи и даты пиши в план, приёмку — в профильный документ. После сверки переноси локальные заметки в соответствующий контракт. [История до разделения](AI_HANDOFF_HISTORY.md) нужна только для поиска по версии или объяснения старого решения; её ветки, пути и статусы не являются инструкциями.
