import getRequestContext from '@server/getRequestContext'
import { mobileError, mobileSuccess } from '@server/mobile/routeHelpers'

// Старый push мог проигнорировать новые поля и вернуть успешный ответ.
// Отдельный адрес не позволит потерять их при откате сервера.
export { POST } from '../push/route'

export async function GET(req) {
  const { user, tenantId } = await getRequestContext(req)
  if (!user?._id || !tenantId) {
    return mobileError('UNAUTHORIZED', 'Не авторизован', 401)
  }
  const response = mobileSuccess({ transactionParticipants: true })
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}
