const client = {
  clientName: 'Уточните имя клиента.', firstName: 'Уточните имя клиента.',
  secondName: 'Уточните фамилию клиента.', thirdName: 'Уточните отчество клиента.',
  phone: 'Уточните телефон клиента.', email: 'Уточните почту клиента.',
  whatsapp: 'Уточните номер клиента в WhatsApp.', viber: 'Уточните номер клиента в Viber.',
  telegram: 'Уточните контакт клиента в Телеграме.', instagram: 'Уточните контакт клиента в Инстаграме.',
  vk: 'Уточните контакт клиента во ВКонтакте.', comment: 'Уточните комментарий к карточке клиента.',
}
const transaction = {
  amount: 'Уточните сумму операции в рублях.', type: 'Уточните, это доход или расход?',
  date: 'Уточните дату и время операции.', paymentMethod: 'Уточните способ оплаты операции.',
  category: 'Уточните назначение операции.', comment: 'Уточните комментарий к операции.',
}
const personalItem = {
  title: 'Уточните название записи.', description: 'Уточните описание записи.',
  startAt: 'Укажите дату и время начала записи.', endAt: 'Уточните дату и время окончания записи.',
  remindAt: 'На какую дату и время поставить напоминание?', status: 'Уточните, нужно ли отметить запись выполненной.',
}
const event = {
  eventType: 'Уточните тип новой записи.', eventDate: 'Уточните дату и время начала.',
  dateEnd: 'Уточните дату и время окончания.', address: 'Уточните адрес новой записи.',
  contractSum: 'Уточните стоимость работы отдельно от суммы платежа.',
  additionalEvents: 'Уточните названия и сроки задач для новой заявки.',
  depositExpectedAmount: 'Уточните сумму ожидаемого задатка.', depositDueAt: 'Уточните срок ожидаемого задатка.',
  waitDeposit: 'Уточните, ожидается ли задаток.', isByContract: 'Уточните, нужна ли работа по договору.',
  description: 'Уточните описание новой записи.', financeComment: 'Уточните финансовый комментарий.',
  status: 'Уточните статус новой записи: заявка или подтверждённая запись?',
}
const questions = { client, transaction, personalItem, event }

export const draftQuestionFields = (entity, fields = Object.keys(questions[entity])) =>
  fields.filter(field => Object.hasOwn(questions[entity], field))

// A legacy prose question may pause preparation but never supplies display text.
export const hasAiDraftQuestion = proposal => Boolean(proposal?.questionField ||
  (typeof proposal?.question === 'string' && proposal.question.trim()))

export function aiDraftQuestion(field, entity, allowed = Object.keys(questions[entity])) {
  if (typeof field === 'string' && allowed.includes(field) && Object.hasOwn(questions[entity], field))
    return questions[entity][field]
  return ''
}

export const draftUserTurns = text => text.split(/\nУточнение:\s*/iu)
  .map(part => part.split(/\nВопрос помощника:/iu)[0].trim())

export const draftLastQuestion = text => text.split(/\nУточнение:/iu).at(-2)
  ?.split(/\nВопрос помощника:/iu)[1]?.trim()

// Old clients echo display text. Recover only a known hint for interpreting a
// short reply; the echoed text is not proof of what the server actually asked.
export const draftReplyField = (question, entity, fields) =>
  question && fields.find(field => aiDraftQuestion(field, entity, fields) === question)
