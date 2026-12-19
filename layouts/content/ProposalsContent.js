'use client'

import { useAtomValue } from 'jotai'
import Notice from '@components/Notice'
import ProposalTemplatesPanel from '@components/ProposalTemplatesPanel'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import tariffsAtom from '@state/atoms/tariffsAtom'
import { getUserTariffAccess } from '@helpers/tariffAccess'
import {
  canUseProposalBuilder,
  PROPOSAL_BUILDER_ACCESS_ERROR,
} from '@helpers/proposalAccess'

const ProposalsContent = () => {
  const loggedUser = useAtomValue(loggedUserAtom)
  const tariffs = useAtomValue(tariffsAtom)
  const allowed = canUseProposalBuilder(
    getUserTariffAccess(loggedUser, tariffs)
  )

  return allowed ? (
    <ProposalTemplatesPanel enabled />
  ) : (
    <div className="p-4">
      <Notice tone="warning">{PROPOSAL_BUILDER_ACCESS_ERROR}</Notice>
    </div>
  )
}
export default ProposalsContent
