import { NextResponse } from 'next/server'
import SiteSettings from '@models/SiteSettings'
import dbConnect from '@server/dbConnect'
import getTenantContext from '@server/getTenantContext'
import getUserTariffAccess from '@server/getUserTariffAccess'
import { getProtectedCustomAccessFailures } from '@server/integrationAccess'
import { sanitizeTelegramSiteSettings } from '@server/telegramBusiness'
import { canChooseEventForm, filterEventFormSetting } from '@helpers/eventFormVariant.mjs'
import {
  hasLocalAiCustomPatch,
  mergeSiteSettingsCustom,
  sanitizeLocalAiSiteSettings,
} from '@helpers/siteSettingsCustom.mjs'
import { isTelegramPushAudience } from '@helpers/telegramPushAudience.mjs'
import { clearTenantWorkItemTerminologyCache } from '@server/tenantTerminology'
import { allowLegacyActivitySelection, normalizeActivityPreset } from '@helpers/activityProfile.mjs'

const normalizeTowns = (towns = []) =>
  Array.from(
    new Set(
      towns
        .map((town) => (typeof town === 'string' ? town.trim() : ''))
        .filter(Boolean)
    )
  )

const normalizeAddress = (address) => {
  if (!address || typeof address !== 'object') return null
  return {
    town: String(address.town ?? '').trim(),
    street: String(address.street ?? '').trim(),
    house: String(address.house ?? '').trim(),
    entrance: String(address.entrance ?? '').trim(),
    floor: String(address.floor ?? '').trim(),
    flat: String(address.flat ?? '').trim(),
    comment: String(address.comment ?? '').trim(),
    link2Gis: String(address.link2Gis ?? '').trim(),
    linkYandexNavigator: String(address.linkYandexNavigator ?? '').trim(),
    latitude: String(address.latitude ?? '').trim(),
    longitude: String(address.longitude ?? '').trim(),
  }
}

const readCustom = (custom, key) =>
  typeof custom?.get === 'function' ? custom.get(key) : custom?.[key]

const settingsForUser = (user, settings) =>
  filterEventFormSetting(user, sanitizeLocalAiSiteSettings(sanitizeTelegramSiteSettings(settings)))

export const GET = async () => {
  const { tenantId, user } = await getTenantContext()
  if (!tenantId) {
    return NextResponse.json(
      { success: false, error: 'Не авторизован' },
      { status: 401 }
    )
  }
  await dbConnect()
  const siteSettings = await SiteSettings.findOne({ tenantId }).lean()
  return NextResponse.json(
    {
      success: true,
      data: settingsForUser(user, siteSettings ?? {}),
    },
    { status: 200 }
  )
}

export const POST = async (req) => {
  const body = await req.json().catch(() => ({}))
  const { tenantId, user } = await getTenantContext()
  if (!tenantId) {
    return NextResponse.json(
      { success: false, error: 'Не авторизован' },
      { status: 401 }
    )
  }
  if (hasLocalAiCustomPatch(body?.custom)) {
    return NextResponse.json(
      { success: false, error: 'Локальный ИИ настраивается через /api/ai/settings владельцем с ролью разработчика' },
      { status: 403 }
    )
  }
  const customKeys = Object.keys(body?.custom ?? {})
  const restrictedForm = customKeys.includes('eventFormVariant') && !canChooseEventForm(user)
  if (restrictedForm) {
    // Старые клиенты могут отправить весь custom при сохранении других настроек.
    delete body.custom.eventFormVariant
    if (customKeys.length === 1) delete body.custom
  } else if (
    customKeys.includes('eventFormVariant') &&
    !['classic', 'compact'].includes(body.custom.eventFormVariant)
  ) {
    return NextResponse.json(
      { success: false, error: 'Неизвестный вариант формы' },
      { status: 400 }
    )
  }
  await dbConnect()

  const versioned = body.custom !== undefined || body.timeZone !== undefined
  const existingSiteSettings =
    versioned
      ? await SiteSettings.findOne({ tenantId }).lean()
      : null
  if (body.custom !== undefined) {
    body.custom =
      body.custom && typeof body.custom === 'object' && !Array.isArray(body.custom)
        ? body.custom
        : {}
    const legacyPreset = normalizeActivityPreset(body.custom.onboardingActivityPreset)
    delete body.custom.onboardingActivityPreset
    delete body.custom.onboardingActivityOtherDescription
    delete body.custom.onboardingActivityProfileVersion
    if (customKeys.length > 1) delete body.custom.primaryEntityTerminology
    if (legacyPreset && allowLegacyActivitySelection(existingSiteSettings, { user, tenantId }))
      body.custom.onboardingActivityPreset = legacyPreset
    if (
      Object.hasOwn(body.custom, 'telegramBusinessPushAudience') &&
      !isTelegramPushAudience(body.custom.telegramBusinessPushAudience)
    ) {
      return NextResponse.json(
        { success: false, error: 'Некорректная аудитория уведомлений Telegram' },
        { status: 400 }
      )
    }
    const existingCustom = existingSiteSettings?.custom ?? {}
    const normalizedExistingCustom =
      typeof existingCustom?.get === 'function'
        ? Object.fromEntries(existingCustom)
        : existingCustom
    const protectedTelegramKeys = [
      'telegramBusinessBotToken',
      'telegramBusinessWebhookToken',
      'telegramBusinessWebhookSecret',
      'telegramBusinessWebhookUrl',
      'telegramBusinessConnectionId',
      'telegramBusinessAccountUserId',
      'telegramBusinessRights',
    ]
    for (const key of protectedTelegramKeys) {
      if (
        readCustom(body.custom, key) === undefined &&
        normalizedExistingCustom?.[key] !== undefined
      ) {
        body.custom[key] = normalizedExistingCustom[key]
      }
    }
    const nextCustom = mergeSiteSettingsCustom(existingCustom, body.custom)
    const nextProvider = String(
      readCustom(nextCustom, 'aiAnalysisProvider') || ''
    )
      .trim()
      .toLowerCase()
    const previousProvider = String(
      readCustom(existingSiteSettings?.custom, 'aiAnalysisProvider') || ''
    )
      .trim()
      .toLowerCase()
    const previousDeepseekKey = String(
      readCustom(existingSiteSettings?.custom, 'deepseekKey') || ''
    )
    const nextDeepseekKey = String(readCustom(nextCustom, 'deepseekKey') || '')
    if (
      user?.role !== 'dev' &&
      ((nextProvider === 'deepseek' && previousProvider !== 'deepseek') ||
        nextDeepseekKey !== previousDeepseekKey)
    ) {
      return NextResponse.json(
        {
          success: false,
          error: 'Интеграция DeepSeek пока доступна только разработчику',
        },
        { status: 403 }
      )
    }
    const access = await getUserTariffAccess(tenantId)
    const failures = getProtectedCustomAccessFailures({
      existingCustom: existingSiteSettings?.custom,
      nextCustom,
      access,
    })
    if (failures.length > 0) {
      return NextResponse.json(
        {
          success: false,
          error: `Недоступно по тарифу: ${failures.join(', ')}`,
        },
        { status: 403 }
      )
    }
    body.custom = nextCustom
  }

  const update = {}
  if (body.eventsTags !== undefined) update.eventsTags = body.eventsTags ?? []
  if (body.towns !== undefined) update.towns = normalizeTowns(body.towns)
  if (body.defaultTown !== undefined)
    update.defaultTown = body.defaultTown ?? ''
  if (body.custom !== undefined) update.custom = body.custom
  if (body.fabMenu !== undefined) update.fabMenu = body.fabMenu ?? []
  if (body.supervisor !== undefined) update.supervisor = body.supervisor ?? {}
  if (body.dateStartProject !== undefined)
    update.dateStartProject = body.dateStartProject ?? null
  if (body.headerInfo !== undefined) update.headerInfo = body.headerInfo ?? {}
  if (body.codeSendService !== undefined)
    update.codeSendService = body.codeSendService ?? 'telefonip'
  if (body.email !== undefined) update.email = body.email ?? null
  if (body.phone !== undefined) update.phone = body.phone ?? null
  if (body.whatsapp !== undefined) update.whatsapp = body.whatsapp ?? null
  if (body.viber !== undefined) update.viber = body.viber ?? null
  if (body.telegram !== undefined) update.telegram = body.telegram ?? null
  if (body.instagram !== undefined) update.instagram = body.instagram ?? null
  if (body.vk !== undefined) update.vk = body.vk ?? null
  if (body.timeZone !== undefined)
    update.timeZone = body.timeZone ?? 'Asia/Krasnoyarsk'
  if (body.storeCalendarResponse !== undefined)
    update.storeCalendarResponse = Boolean(body.storeCalendarResponse)
  if (body.addresses !== undefined) {
    const rawAddresses = Array.isArray(body.addresses) ? body.addresses : []
    update.addresses = rawAddresses
      .map(normalizeAddress)
      .filter((addr) => addr && (addr.town || addr.street || addr.house))
  }
  if (body.addAddress !== undefined) {
    const newAddress = normalizeAddress(body.addAddress)
    if (
      newAddress &&
      (newAddress.town || newAddress.street || newAddress.house)
    ) {
      const existing = await SiteSettings.findOne({ tenantId }).lean()
      const existingAddresses = Array.isArray(existing?.addresses)
        ? existing.addresses
        : []
      const isDuplicate = existingAddresses.some(
        (addr) =>
          addr.town === newAddress.town &&
          addr.street === newAddress.street &&
          addr.house === newAddress.house
      )
      if (!isDuplicate) {
        await SiteSettings.findOneAndUpdate(
          { tenantId },
          { $push: { addresses: newAddress }, $set: { tenantId } },
          { upsert: true }
        )
        const updated = await SiteSettings.findOne({ tenantId }).lean()
        return NextResponse.json(
          { success: true, data: settingsForUser(user, updated) },
          { status: 200 }
        )
      }
    }
  }
  if (body.removeAddress !== undefined) {
    const addressToRemove = normalizeAddress(body.removeAddress)
    if (addressToRemove) {
      await SiteSettings.findOneAndUpdate(
        { tenantId },
        { $pull: { addresses: addressToRemove } }
      )
      const updated = await SiteSettings.findOne({ tenantId }).lean()
      return NextResponse.json(
        { success: true, data: settingsForUser(user, updated) },
        { status: 200 }
      )
    }
  }

  if (restrictedForm && !Object.keys(update).length) {
    return NextResponse.json(
      { success: false, error: 'Выбор формы недоступен для этой учётной записи' },
      { status: 403 }
    )
  }

  let siteSettings
  try {
    siteSettings = await SiteSettings.findOneAndUpdate(
      {
        tenantId,
        ...(body.custom !== undefined ? { eventTypesEdit: null } : {}),
        ...(existingSiteSettings ? { syncVersion: existingSiteSettings.syncVersion ?? null, updatedAt: existingSiteSettings.updatedAt ?? null } : {}),
      },
      { $set: { ...update, tenantId, ...(versioned ? { syncVersion: (existingSiteSettings?.syncVersion || 1) + 1 } : {}) } },
      { returnDocument: 'after', upsert: true }
    )
  } catch (error) {
    if (error.code === 11000 && versioned) {
      return NextResponse.json({ success: false, error: 'Настройки изменились. Обновите данные и повторите сохранение.' }, { status: 409 })
    }
    throw error
  }
  clearTenantWorkItemTerminologyCache(tenantId)

  return NextResponse.json(
    { success: true, data: settingsForUser(user, siteSettings) },
    { status: 200 }
  )
}
