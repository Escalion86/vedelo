# Ведело — правила работы в репозитории

Отвечай по-русски. Ведело (ранее ArtistCRM) — CRM для частных специалистов и малого бизнеса. Сохраняй цепочку «заявка → следующий контакт → заказ → деньги и документы» между веб-кабинетом, установленной веб-версией и Android.

## Перед изменениями

1. Проверь `git remote -v`, `git status -sb`, `git log -1 --oneline`. Рабочая линия `Escalion86/vedelo` — `codex`, не старый `main` и не репозиторий ArtistCRM. Перед синхронизацией сверь `git fetch origin codex` и `git rev-list --left-right --count origin/codex...HEAD`. Не переключай ветку и не включай чужие правки автоматически.
2. Открой [карту проекта](docs/AI_HANDOFF.md) и найди задачу в [плане](docs/ROADMAP.md) по коду или названию. Для плана приоритет у статуса задачи, для поведения — у текущего кода и тестов. Старые отчёты не задают рабочую ветку и не подтверждают выпуск.
3. Выбери нужный сценарий:
   - Заявка, «Важное», следующий контакт, КП, задаток — [переходы и проверки](.agents/skills/vedelo-crm-workflows/SKILL.md).
   - Интерфейс кабинета — [проектирование и приёмка](.agents/skills/vedelo-ui-design/SKILL.md) и [правила компонентов](docs/UI_CONVENTIONS.md). Для публичного лендинга — [дизайн](DESIGN.md) и [контракт](design-contract.md).
   - Сравнение Android и мобильного веба — [границы работ](docs/mobile-parity/CODEX-PROMPT-FINAL.md). Помощник, речь, импорт, расходы — раздел «ИИ внутри продукта» в карте.
4. Определи, кто вызывает изменяемый код, что сохраняется и как результат загружается повторно. При запросе на аудит ограничься выводами. Для реализации меняй только согласованный сценарий. Коммит, публикация, миграция и выкладка требуют поручения владельца.

## Неизменяемые контракты ребрендинга

- Не переименовывать внутренние `/api/events`, `eventId` и модели/коллекции Events только ради UI-терминологии. Новые приватные вложения событий и клиентов используют storage-префикс `vedelo`, а legacy-ключи `artistcrm` обязаны продолжать читаться и удаляться.
- Не менять Android/iOS package ID без решения владельца. Актуальный production package — `ru.escalion.vedelo` (EAS-проект `@escalion/vedelo`, `e7d84863-fe06-4058-a9c7-c381e5d3b98a`); пакет `ru.escalion.artistcrm` остаётся только у ранее опубликованной карточки Google Play, новые сборки под ним не выпускаются.
- Основной deep-link scheme — `vedelo://`; legacy `artistcrm://` продолжает приниматься.
- Технический заголовок service worker `X-ArtistCRM-Service-Worker` сохранён намеренно.
- База может продолжать называться `artistcrm`; исторические записи не переписывать без отдельного плана миграции.
- В этом репозитории нет экранов и API PartyCRM (`app/company`, `app/party`, `app/api/party` отсутствуют). В `proxy.js`/`productContext` могут оставаться legacy-ветки совместимости. Не добавляй и не меняй PartyCRM без явной задачи.

## Терминология «Мероприятия / Заказы»

- Настройка: `SiteSettings.custom.primaryEntityTerminology` со значениями `auto`, `events`, `orders`.
- Resolver: `helpers/workItemTerminology.mjs`; React hook: `helpers/useWorkItemTerminology.js`; mobile resolver/hook находятся в `mobile/src/shared/domain` и `mobile/src/shared/hooks`.
- В `auto`: специализация `events` → «мероприятия»; другие известные специализации → «заказы»; неизвестная/пустая → «мероприятия».
- Используй формы из resolver, не собирай склонения вручную и не делай глобальный поиск-замену внутренних идентификаторов.
- Публичный общий маркетинг говорит о заказах; артистические SEO-страницы могут говорить о мероприятиях.

## Tenant, безопасность и данные

- Каждый защищённый API обязан проверять сессию/tenant через `getTenantContext()` или mobile-эквивалент.
- Любой Mongo-фильтр пользовательских данных должен включать `tenantId`.
- Не доверяй `tenantId`, владельцу, служебным полям и Mongo-операторам из клиентского payload.
- Не логируй пароли, секреты, access/refresh токены, одноразовые migration-коды, персональные данные или полные webhook payload.
- Не читай и не публикуй содержимое `.env.local`; используй только `.env.example` и `.env.deploy.example` как справочник.
- Учитывай требования РФ по персональным данным.
- Для файлов повторно проверяй tenant, тариф и принадлежность события/клиента перед upload, signed URL и delete.

## Проверка и завершение

- Веб: функциональные компоненты, существующие элементы MUI и классы Tailwind, токены темы, `components/Notice.js` для полноразмерных уведомлений, `components/InputWrapper.js` для полей. Проверь состояния, `cursor: pointer`, реальный клик, консоль, узкий и широкий экраны в обеих темах. Бинарные материалы создавай только по запросу.
- Из корня: `npm run dev` для разработки, `npx eslint <файлы>` и `node --test <файлы тестов>` по затронутому пути. Для API проверь отказ с чужим идентификатором. Для PWA — оба домена, сервис-воркер, манифест и уведомления. Для Android в `mobile/` выполни отдельно `npm run typecheck` и `npm test`.
- Перед выпуском: `npm run build` до кода выхода 0. Не выдавай компиляцию за полную сборку, тест с подменой за реальный сервис, а проверку компонента за проверку на телефоне.
- При закрытии задачи обнови статус и короткую запись в «Выполнено» или журнале `docs/ROADMAP.md`. Повысь версию в `package.json`: исправление — patch, совместимый функциональный блок — minor, major только с явного согласия. Правка документации сама по себе не закрывает задачу. Не дублируй журнал в карте.
- Проверь `git diff --check`, состав изменённых и новых файлов. Не откатывай чужие изменения и не переписывай историю. В ответе отдели сделанное, результаты проверок и непроверенное.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
