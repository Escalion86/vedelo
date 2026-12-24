// Синтетическое личное решение через тот же сервис, что используют оба API.
// Создаём только тестовую личность; ручного операторского grant больше нет.
async function allowDiagnostics(diagnostic, db, pair, { audio = false } = {}) {
  const ids = diagnostic.diagnosticPair(pair.tenantId, pair.userId)
  await db.collection('users').updateOne({ _id: ids.userId, tenantId: ids.tenantId }, { $setOnInsert: ids }, { upsert: true })
  const change = async action => {
    const { revision } = await diagnostic.getDiagnosticConsent(db, pair)
    return diagnostic.changeDiagnosticConsent(db, pair, { action, version: '1', revision })
  }
  await change('allow')
  if (audio) await change('audio-on')
}
module.exports = { allowDiagnostics }
