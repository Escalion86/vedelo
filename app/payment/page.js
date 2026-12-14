import Link from 'next/link'

export const metadata = {
  title: 'Оплата и возвраты — Ведело',
  description:
    'Условия оплаты тарифов Ведело, пополнения баланса и возврата денежных средств.',
}

const legalName = process.env.NEXT_PUBLIC_LEGAL_NAME || 'Ведело'
const legalInn = process.env.NEXT_PUBLIC_LEGAL_INN || ''
const legalEmail =
  process.env.NEXT_PUBLIC_SUPPORT_EMAIL || 'vedelo@inbox.ru'

const PaymentPage = () => (
  <main className="min-h-screen bg-[#f5f6f8] px-6 py-10 text-gray-800">
    <div className="mx-auto max-w-3xl rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
      <p className="text-general text-xs font-semibold tracking-[0.2em] uppercase">
        Ведело
      </p>
      <h1 className="mt-3 text-3xl font-semibold text-gray-900">
        Оплата и возвраты
      </h1>

      <section className="mt-6 grid gap-3 text-sm leading-6">
        <h2 className="text-lg font-semibold text-gray-900">Продавец</h2>
        <p>{legalName}</p>
        {legalInn ? <p>ИНН: {legalInn}</p> : null}
        <p>
          Email для обращений:{' '}
          <a href={`mailto:${legalEmail}`} className="text-general">
            {legalEmail}
          </a>
        </p>
      </section>

      <section className="mt-6 grid gap-3 text-sm leading-6">
        <h2 className="text-lg font-semibold text-gray-900">
          Что оплачивается
        </h2>
        <p>
          Пользователь оплачивает доступ к онлайн-сервису Ведело по выбранному
          тарифу или пополняет внутренний баланс для последующей оплаты тарифа.
          Стоимость тарифов указана на странице выбора тарифа в личном кабинете.
          При оплате за 6 или 12 месяцев скидка применяется ко всему выбранному
          сроку. До оплаты видны итоговая сумма и экономия.
        </p>
      </section>

      <section className="mt-6 grid gap-3 text-sm leading-6">
        <h2 className="text-lg font-semibold text-gray-900">Способ оплаты</h2>
        <p>
          Оплата производится банковской картой и другими способами, доступными
          на странице одного из платёжных партнёров Ведело. Сервис работает с
          Точкой, Ozon Pay и ЮKassa.
          После успешной оплаты баланс пользователя пополняется автоматически.
          При оплате тарифа система пополняет баланс и списывает стоимость
          выбранного тарифа.
        </p>
      </section>

      <section className="mt-6 grid gap-3 text-sm leading-6">
        <h2 className="text-lg font-semibold text-gray-900">
          Продление тарифа
        </h2>
        <p>
          После покупки или досрочного продления включается автопродление.
          Когда оплаченный срок закончится, с внутреннего баланса спишется
          стоимость одного месяца по действующей цене. Если средств недостаточно,
          аккаунт может перейти на бесплатный тариф. С карты автоматически
          деньги не списываются.
        </p>
        <p>
          Автопродление можно отключить на странице выбора тарифа. Доступ
          сохранится до оплаченной даты. Если вы продлите подписку заранее,
          новый срок добавится к оплаченному и заменит запланированный переход.
        </p>
      </section>

      <section className="mt-6 grid gap-3 text-sm leading-6">
        <h2 className="text-lg font-semibold text-gray-900">Смена тарифа</h2>
        <p>
          Перейти на более дорогой тариф можно сразу. За оставшееся время
          действует актуальная цена нового тарифа со скидкой исходного периода.
          В зачёт идёт часть уплаченной суммы за то же время, даже если
          прежний тариф подорожал. Дата окончания подписки сохраняется.
          Более дешёвый тариф можно выбрать со следующего периода.
        </p>
      </section>

      <section className="mt-6 grid gap-3 text-sm leading-6">
        <h2 className="text-lg font-semibold text-gray-900">Возврат</h2>
        <p>
          На странице выбора тарифа можно досрочно прекратить подписку.
          До подтверждения вы увидите расчёт. Платный доступ прекратится сразу,
          а заявка на возврат поступит на проверку. За каждый оплаченный период
          мы умножаем фактически уплаченную сумму со скидкой на долю оставшегося
          времени. Будущие периоды учитываем полностью. Уже использованное
          время не пересчитываем по полной цене.
        </p>
        <p>
          Бонусы возвращаются на бонусный баланс. Денежную часть возвращаем
          на исходные способы оплаты после проверки платежей. Если источник
          оплаты не удалось установить автоматически, проверяем его вручную.
          По вопросам возврата, включая повторную или ошибочную оплату,
          можно написать на{' '}
          <a href={`mailto:${legalEmail}`} className="text-general">{legalEmail}</a>.
          Срок рассмотрения обращения — до 10 рабочих дней, если законом
          не предусмотрен более короткий срок.
        </p>
      </section>

      <section className="mt-6 grid gap-3 text-sm leading-6">
        <h2 className="text-lg font-semibold text-gray-900">
          Доступ к сервису
        </h2>
        <p>
          Доступ к оплаченным функциям предоставляется в электронном виде сразу
          после подтверждения платежа. Физическая доставка товаров не
          осуществляется.
        </p>
      </section>

      <div className="mt-8 flex flex-wrap gap-4 text-sm">
        <Link href="/terms" className="text-general">
          Пользовательское соглашение
        </Link>
        <Link href="/privacy" className="text-general">
          Политика конфиденциальности
        </Link>
        <Link href="/personal-data-consent" className="text-general">
          Согласие на обработку данных
        </Link>
        <Link href="/" className="text-general">
          На главную
        </Link>
      </div>
    </div>
  </main>
)

export default PaymentPage
