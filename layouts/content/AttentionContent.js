'use client'

import { UpcomingEventsOverview } from '@layouts/modals/modalsFunc/upcomingEventsOverviewFunc'
import FirstRequestPrompt from '@components/FirstRequestPrompt'
import ClientReviewsList from '@components/ClientReviewsList'
import LearningTip from '@components/LearningTip'


export default function AttentionContent() {
  return (
    <UpcomingEventsOverview
      page
      inboxFooter={<ClientReviewsList unread compact />}
      prompt={<FirstRequestPrompt />}
      tip={<LearningTip />}
    />
  )
}
