import { handleCallCoach } from '@server/callCoach'
import { processEventAiDraft } from '@server/eventAiDraft'

export function POST(request) {
  return handleCallCoach(request, ({ transcript }, settings) =>
    processEventAiDraft({
      text: transcript.trim(),
      tenantId: settings.tenantId,
      userId: settings.userId,
      strict: true,
      deferClientCreation: true,
      aiSettings: settings,
    })
  )
}
