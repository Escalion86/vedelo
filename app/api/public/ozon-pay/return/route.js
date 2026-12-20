export const GET = () => new Response(`<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>Оплата через Ozon Pay</title>
</head>
<body>
  <main>
    <h1>Оплата через Ozon Pay</h1>
    <p>Если у исполнителя подключены «Онлайн-чеки» Ozon Банка, после оплаты банк отправит чек на электронную почту. В остальных случаях чек выдаёт исполнитель.</p>
    <p>Уточнить статус оплаты можно у исполнителя.</p>
  </main>
</body>
</html>`, {
  headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex',
  },
})
