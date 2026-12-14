import { coachError, handleCallCoach } from '@server/callCoach'
import { requestCallCoachTip } from '@server/callCoachAdvice'

export function POST(request) {
  return handleCallCoach(request, async (input, settings) => {
    const result = await requestCallCoachTip(input, settings)
    if (result.error) return coachError(result.status, result.error)
    return Response.json({ success: true, tip: result.tip })
  })
}
