import { typography } from '../../shared/ui/theme'
import { useCallback, useRef, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { api } from '../../shared/api/client'
import { useAuth } from '../../shared/auth/AuthProvider'
import { canUseCallerCoach } from '../../shared/native/callerCoach'
import { Button, ErrorNotice, Notice, Surface } from '../../shared/ui/components'
import { useTheme, useThemeStyles } from '../../shared/ui/ThemeProvider'
import type { Palette } from '../../shared/ui/theme'
import { ManagedIntegrationsSection } from './ManagedIntegrationsSection'
import { CredentialIntegrationForm } from './CredentialIntegrationForm'
import { GoogleCalendarForm } from './GoogleCalendarForm'
import { TelegramSection } from './TelegramSection'
import { IntegrationRow } from './IntegrationRow'
import { CallCoachLineRow } from './CallCoachLineRow'
import { readOverview, readStatus, safeError, titles, type GoogleStatus, type IntegrationOverview, type ManagedProvider, type Provider, type ProviderStatus } from './integrationContract'
import type { OperationGate } from './useIntegrationSession'
const rows = [
  ['google-calendar', 'calendar-outline', 'Синхронизация работ и следующих контактов'],
  ['avito', 'storefront-outline', 'Входящие заявки и ответы клиентам'],
  ['vk', 'alpha-v-circle-outline', 'Сообщения сообщества и заявки'],
  ['telephony', 'phone-voip', 'IP-телефония и записи разговоров'],
  ['call-coach', 'phone-message-outline', 'Личная линия Novofon и подсказки во время звонка'],
  ['ai', 'creation-outline', 'ИИ Ведело или собственный AITunnel'],
  ['public-leads', 'api', 'Заявки с сайта, Tilda и других источников'],
  ['telegram', 'send-outline', 'Бот, переписка и уведомления Telegram Business'],
] as const
const noReload = async () => {}
export function IntegrationsSection() {
  const { user, authenticated, loading } = useAuth()
  const coachOwner = authenticated && !loading && user && user.registrationType !== 'demo' && canUseCallerCoach(user)
    ? user._id : undefined
  return <AccountIntegrations key={coachOwner} coachOwner={coachOwner} />
}

function AccountIntegrations({ coachOwner }: { coachOwner?: string }) {
  const { palette } = useTheme(); const styles = useThemeStyles(createStyles)
  const [overview, setOverview] = useState<IntegrationOverview | null>(null)
  const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [aiError, setAiError] = useState('')
  const [selected, setSelected] = useState<Provider | 'call-coach' | null>(null)
  const gate = useRef<OperationGate>({ owner: null })
  const lifetime = useRef({ active: false, revision: 0, loading: false })
  const load = useCallback(async () => {
    if (!lifetime.current.active || lifetime.current.loading || gate.current.owner) return
    lifetime.current.loading = true; const revision = ++lifetime.current.revision
    setLoading(true); setError(''); setAiError('')
    // Dedicated AI GET resolves the documented overview inconsistency. It is
    // independent, so either failure keeps the other providers usable.
    const [list, ai] = await Promise.allSettled([api.get('/mobile/v1/integrations/status'), api.get('/mobile/v1/integrations/ai')])
    if (!lifetime.current.active || lifetime.current.revision !== revision) return
    const next: IntegrationOverview = {}
    try { if (list.status === 'rejected') throw list.reason; Object.assign(next, readOverview(list.value)) }
    catch (reason) { setError(safeError(reason, 'Не удалось загрузить список интеграций. Повторите чтение.')) }
    try { if (ai.status === 'rejected') throw ai.reason; next.ai = readStatus('ai', ai.value) }
    catch (reason) { setAiError(safeError(reason, 'Состояние ИИ не получено. Откройте настройки для повторного чтения.')) }
    setOverview(next); setLoading(false); lifetime.current.loading = false
  }, [])
  useFocusEffect(useCallback(() => {
    lifetime.current.active = true; lifetime.current.loading = false; setSelected(null); void load()
    return () => { lifetime.current.active = false; ++lifetime.current.revision; lifetime.current.loading = false; setSelected(null) }
  }, [load]))
  const updateStatus = useCallback((provider: Provider, state: GoogleStatus | ProviderStatus) => {
    // An old overview read must not overwrite a newer targeted read/mutation.
    ++lifetime.current.revision; lifetime.current.loading = false; setLoading(false)
    setOverview((previous) => ({ ...previous, [provider]: state }))
    if (provider === 'ai') setAiError('')
  }, [])
  const close = () => setSelected(null)
  return <>
    {loading ? <ActivityIndicator accessibilityLabel="Загрузка списка интеграций" color={palette.primary} /> : null}
    {error ? <ErrorNotice message={error} /> : null}
    {aiError ? <Notice tone="warning" message={aiError} /> : null}
    {overview ? <Surface testID="integrations-list">
      {rows.map(([provider, icon, description]) => provider === 'call-coach'
        ? coachOwner ? <CallCoachLineRow key={provider} ownerId={coachOwner} gate={gate.current} icon={icon} description={description}
            selected={selected === provider} onPress={() => setSelected(previous => previous === provider ? null : provider)} /> : null
        : <View key={provider} testID={`integration-inline-${provider}`}>
        <IntegrationRow title={titles[provider]} icon={icon} description={description} state={overview[provider]} selected={selected === provider} onPress={() => { if (lifetime.current.active) setSelected((previous) => previous === provider ? null : provider) }} />
        {selected === provider ? <>
    {provider === 'google-calendar' ? <GoogleCalendarForm gate={gate.current} onStatus={(state) => updateStatus('google-calendar', state)} onClose={close} /> : null}
    {provider === 'avito' || provider === 'vk' ? <CredentialIntegrationForm key={provider} provider={provider} gate={gate.current} onStatus={(state) => updateStatus(provider, state)} onClose={close} /> : null}
    {provider === 'telephony' || provider === 'ai' || provider === 'public-leads' ? <ManagedIntegrationsSection key={provider} initialProvider={provider as ManagedProvider} overview={{}} onChanged={noReload} gate={gate.current} onStatus={updateStatus} onClose={close} /> : null}
    {provider === 'telegram' ? <TelegramSection gate={gate.current} onStatus={state => updateStatus('telegram', state)} /> : null}
        </> : null}
      </View>)}
    </Surface> : null}
    <Button title={error ? 'Повторить загрузку интеграций' : 'Обновить статусы'} variant="secondary" loading={loading} onPress={() => void load()} />
    <Button title="Открыть переписки Avito, VK и Telegram" variant="secondary" onPress={() => router.push('/conversations' as never)} />
    <Text style={styles.muted}>Секреты интеграций хранятся на сервере. Введённые и одноразовые значения доступны только в открытой форме.</Text>
  </>
}
const createStyles = (palette: Palette) => StyleSheet.create({ muted: { fontFamily: typography.fontFamily, color: palette.cardMuted, fontSize: 12, lineHeight: 18 } })
