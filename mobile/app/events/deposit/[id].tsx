import { useEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useQueryClient } from '@tanstack/react-query'
import { useCachedEntities } from '../../../src/shared/hooks/useCachedEntities'
import type { Event, Transaction } from '../../../src/shared/domain/types'
import { receivedDeposit } from '../../../src/shared/domain/deposits'
import { hasAllocations } from '../../../src/shared/domain/transactionAllocations'
import { Button, EmptyState, Notice, PageHeader, Screen, Surface } from '../../../src/shared/ui/components'
import { NumericField } from '../../../src/shared/ui/NumericField'
import { useThemeStyles } from '../../../src/shared/ui/ThemeProvider'
import { typography, type Palette } from '../../../src/shared/ui/theme'
import { useWorkItemTerminology } from '../../../src/shared/hooks/useWorkItemTerminology'
import { receiveDeposit, type DepositPayment } from '../../../src/features/events/receiveDeposit'

export default function DepositScreen() {
  const styles = useThemeStyles(createStyles)
  const terms = useWorkItemTerminology()
  const { id } = useLocalSearchParams<{ id: string }>()
  const events = useCachedEntities<Event>('events'), transactions = useCachedEntities<Transaction>('transactions')
  const event = events.data?.find(item => item._id === id)
  const missingDate = event?.status === 'draft' && (!event.eventDate || !Number.isFinite(Date.parse(event.eventDate)))
  const existing = receivedDeposit(id, transactions.data || [])
  const [amount, setAmount] = useState(''), [method, setMethod] = useState<DepositPayment['paymentMethod']>('transfer')
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState(false)
  const [attempt, setAttempt] = useState<DepositPayment | null>(null)
  const initialized = useRef(false), lock = useRef(false), alive = useRef(true)
  const queryClient = useQueryClient()
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => {
    if (event && !initialized.current && !transactions.isPending) {
      initialized.current = true; setAmount(String(existing?.amount || event.depositExpectedAmount || ''))
      if (existing?.paymentMethod && existing.paymentMethod !== 'obligation') setMethod(existing.paymentMethod)
    }
  }, [event, existing, transactions.isPending])
  const submit = async () => {
    if (lock.current || missingDate) return
    const payment = attempt || { amount: Number(amount.replace(',', '.')), paymentMethod: method }
    if (!Number.isFinite(payment.amount) || payment.amount <= 0) { setError('Укажите сумму больше нуля.'); return }
    lock.current = true; setBusy(true); setError(''); setAttempt(payment)
    try {
      await receiveDeposit(id, payment)
      await queryClient.invalidateQueries({ queryKey: ['cached-entities'] })
      if (alive.current) setDone(true)
    } catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : 'Не удалось подтвердить оплату. Повторите ту же попытку.') }
    finally { lock.current = false; if (alive.current) setBusy(false) }
  }
  const start = event?.eventDate || event?.dateEnd
  const date = start && Number.isFinite(Date.parse(start))
    ? new Date(start).toLocaleString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : 'Без даты'
  const work = event ? <Surface>
    <Text style={styles.meta}>{terms.labelCapitalized} · {date}</Text>
    <Text style={styles.title}>{event.eventType?.trim() || 'Тип не указан'}</Text>
  </Surface> : null
  if (existing && hasAllocations(existing)) return <Screen><PageHeader title="Задаток получен" />
    {work}
    <Notice message="Задаток уже учтён в распределённом платеже." />
    <Button title="Посмотреть распределение" onPress={() => router.replace(`/finance/edit/${existing._id}` as never)} />
  </Screen>
  return <Screen keyboardShouldPersistTaps="handled">
    <PageHeader title={done ? 'Задаток получен' : 'Получение задатка'} />
    {work}
    {error ? <Notice tone="danger" message={error} /> : null}
    {done ? <><Notice tone="success" message="Задаток записан. Заявка подтверждена, если ожидала подтверждения." /><Button title="Открыть запись" onPress={() => router.replace(`/events/${id}` as never)} /></>
      : !event ? <EmptyState title={events.isPending ? 'Загрузка…' : 'Запись недоступна'} /> : <Surface>
        {missingDate ? <Notice message="Сначала укажите дату работы в редакторе заявки." />
          : event.status === 'draft' ? <Notice message="Получение задатка подтвердит заявку." /> : null}
        <NumericField label="Сумма, ₽" value={amount} onChangeText={setAmount} editable={!busy && !attempt} />
        <Text style={styles.meta}>Способ оплаты</Text>
        <View style={styles.choices}>
          {([['transfer', 'Перевод'], ['account', 'Расчётный счёт'], ['cash', 'Наличные'], ['barter', 'Бартер']] as const).map(([value, label]) =>
            <Pressable key={value} accessibilityRole="radio" accessibilityLabel={label}
              accessibilityState={{ checked: method === value, disabled: busy || Boolean(attempt) }}
              style={({ pressed }) => [styles.choice, method === value && styles.selected, pressed && styles.pressed]}
              disabled={busy || Boolean(attempt)} onPress={() => setMethod(value)}>
              <Text style={[styles.text, method === value && styles.selectedText]}>{label}</Text>
            </Pressable>)}
        </View>
        {attempt ? <Notice message="Сумма и способ сохранены для повторной попытки. Повтор не создаст второй платёж." /> : null}
        <Button title={attempt ? 'Повторить ту же попытку' : 'Подтвердить получение'} disabled={busy || missingDate} onPress={() => void submit()} />
      </Surface>}
  </Screen>
}

const createStyles = (p: Palette) => StyleSheet.create({
  title: { fontFamily: typography.fontFamily, fontWeight: '600', fontSize: 17, color: p.text },
  meta: { fontFamily: typography.fontFamily, color: p.cardMuted, fontSize: 14 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  choice: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 18, borderWidth: 1, borderColor: p.border },
  selected: { borderColor: p.primary, backgroundColor: p.rowSelected },
  pressed: { backgroundColor: p.rowPressed },
  text: { fontFamily: typography.fontFamily, fontSize: 14, color: p.text },
  selectedText: { color: p.selectionText, fontWeight: '600' },
})
