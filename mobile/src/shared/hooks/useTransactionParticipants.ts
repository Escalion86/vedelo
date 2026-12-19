import { useQuery } from '@tanstack/react-query'
import { api } from '../api/client'
import { getAuthSessionEpoch } from '../auth/tokenStore'

type ParticipantSupport = {
  success: boolean
  data?: { transactionParticipants?: boolean }
}

export function useTransactionParticipants(): boolean {
  const session = getAuthSessionEpoch()
  const query = useQuery({
    queryKey: ['transaction-participants', session],
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const result = await api.get<ParticipantSupport>('/mobile/v1/sync/participants')
      return result.success === true && result.data?.transactionParticipants === true
    },
  })
  return query.data === true
}
