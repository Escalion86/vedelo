import type { MobileUser } from '../auth/types'

export type CoachUser = Pick<MobileUser, '_id' | 'allowCallCoach' | 'archive' | 'impersonation' | 'registrationType'> &
  Partial<Pick<MobileUser, 'tenantId' | 'role'>>

export const canUseCallerCoach = (user: CoachUser | null | undefined) =>
  user?.allowCallCoach === true && typeof user._id === 'string' && !!user._id.trim() &&
  user.tenantId === user._id && user.registrationType !== 'demo' && !user.archive && !user.impersonation?.active

export const defaultCallerScript = [
  'Здравствуйте! Как я могу к вам обращаться? Чем могу помочь?',
  'К какому сроку всё должно быть готово? Где и в какое время?',
  'Что для вас особенно важно при выборе? Есть ли пожелания по бюджету?',
  'Коротко повторите пожелания клиента и предложите подходящий вариант.',
  'Если клиент сомневается, спросите, что его смущает и что стоит уточнить.',
  'Договоритесь, что и куда отправите. Уточните удобное время следующего звонка.',
].join('\n')

export const parseCallerScript = (text: string) => {
  const steps = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  let error = ''
  if (!steps.length) error = 'Добавьте хотя бы один шаг.'
  else if (steps.length > 12) error = 'Оставьте не больше 12 шагов.'
  else if (steps.some(step => step.length > 240)) error = 'Сократите каждый шаг до 240 символов.'
  return { steps, error }
}
