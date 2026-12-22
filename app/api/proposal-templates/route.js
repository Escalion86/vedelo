import { normalizeProposalAppearance } from '@helpers/proposalAppearance.mjs'
import getUserTariffAccess from '@server/getUserTariffAccess'
import { NextResponse } from 'next/server'
import ProposalTemplates from '@models/ProposalTemplates'
import Services from '@models/Services'
import dbConnect from '@server/dbConnect'
import getProposalRequestContext from '@server/proposalRequestContext'
import { prepareResourceCreation, withCreationErrors } from '@server/idempotentResourceCreation'
import {
  canUseProposalBuilder,
  PROPOSAL_BUILDER_ACCESS_ERROR,
} from '@helpers/proposalAccess'
import {
  materializeProposalTemplateDefaults,
  normalizeProposalBlocks,
  normalizeProposalMedia,
  normalizeProposalTemplateDefaults,
  proposalEditorProjection,
} from '@helpers/proposalContent'

const error = (message, status = 400, code = 'bad_request') =>
  NextResponse.json({ success: false, error: { code, message } }, { status })

export const GET = async (req) => {
  const { tenantId, user } = await getProposalRequestContext(req)
  if (!tenantId || !user?._id) return error('Не авторизован', 401, 'unauthorized')
  if (!canUseProposalBuilder(await getUserTariffAccess(user._id)))
    return error(PROPOSAL_BUILDER_ACCESS_ERROR, 403, 'proposal_tariff_required')
  await dbConnect()
  const items = await ProposalTemplates.find({ tenantId })
    .sort({ updatedAt: -1 })
    .lean()
  // Услуги нужны только для преобразования шаблонов старого формата.
  const serviceIds = [...new Set(items.flatMap((item) => {
    const defaults = normalizeProposalTemplateDefaults(item.defaults)
    return defaults.packages.length ? [] : defaults.servicesIds
  }))]
  const services = serviceIds.length
    ? await Services.find({ tenantId, _id: { $in: serviceIds } })
        .select('_id title description price')
        .lean()
    : []
  const data = items.map((item) => ({
    ...item,
    defaults: materializeProposalTemplateDefaults(item.defaults, services),
  }))
  return NextResponse.json({ success: true, data })
}

export const POST = withCreationErrors(async (req, { creationIntent } = {}) => {
  const { tenantId, user } = await getProposalRequestContext(req)
  if (!tenantId || !user?._id) return error('Не авторизован', 401, 'unauthorized')
  if (!canUseProposalBuilder(await getUserTariffAccess(user._id)))
    return error(PROPOSAL_BUILDER_ACCESS_ERROR, 403, 'proposal_tariff_required')
  const body = await req.json().catch(() => ({}))
  await dbConnect()
  const creation = await prepareResourceCreation({ model: ProposalTemplates, kind: 'proposal-template', context: { tenantId, user }, body })
  if (creationIntent === 'cancel') return NextResponse.json({ success: true, data: await creation.cancel() })
  if (creation.existing) return NextResponse.json({ success: true, data: { ...(creation.existing.toJSON?.() ?? creation.existing), ...proposalEditorProjection(creation.existing.blocks) } })
  const name = String(body?.name || '').trim().slice(0, 160)
  if (!name) return error('Укажите название шаблона', 400, 'name_required')
  const item = await creation.create({
    tenantId,
    name,
    status: body?.status === 'archived' ? 'archived' : 'active',
    blocks: normalizeProposalBlocks(body?.blocks),
    messageTemplate: String(body?.messageTemplate || '').trim().slice(0, 4000),
    appearance: normalizeProposalAppearance(body?.appearance, tenantId),
    media: normalizeProposalMedia(body?.media),
    defaults: normalizeProposalTemplateDefaults(body?.defaults),
  })
  return NextResponse.json({ success: true, data: { ...(item.toJSON?.() ?? item), ...proposalEditorProjection(item.blocks) } }, { status: 201 })
})
