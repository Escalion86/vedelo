import { NumericField } from '../../shared/ui/NumericField'
import { StyleSheet, View } from 'react-native'
import { router } from 'expo-router'
import { categoryLabel } from '../../shared/domain/finance'
import { isAllocationSynced, suggestAllocation, toKopecks, type AllocationRow } from '../../shared/domain/transactionAllocations'
import type { Event, Transaction } from '../../shared/domain/types'
import { useWorkItemTerminology } from '../../shared/hooks/useWorkItemTerminology'
import { Button, Notice } from '../../shared/ui/components'
import { FinanceRelationPicker } from './FinanceRelationPicker'

type Props = {
  rows: AllocationRow[]
  onChange: (rows: AllocationRow[]) => void
  events: Event[]
  clientId: string
  payments: Map<string, Transaction[]>
  fixedFirst: boolean
  wasSplit: boolean
  problem: string | null
  disabled: boolean
}

export function AllocationFields({ rows, onChange, events, clientId, payments, fixedFirst, wasSplit, problem, disabled }: Props) {
  const terms = useWorkItemTerminology()
  const eligible = events.filter(event => event.clientId === clientId && event.status === 'active' && isAllocationSynced(event))
  const selected = new Set(rows.map(row => row.eventId))
  const single = rows.length === 1
  const replace = (index: number, row: AllocationRow) => onChange(rows.map((item, i) => i === index ? row : item))
  if (!clientId) return <Notice tone="info" message="Сначала выберите клиента." />
  if (!wasSplit && eligible.length < 2)
    return <Notice tone="warning" message={`У клиента должно быть как минимум два подтверждённых ${terms.genitive}. Проверьте синхронизацию.`} />

  return <>
    {single ? <Notice tone="warning" message={`После сохранения вся сумма будет учтена по одному ${terms.dative}.`} /> : null}
    {rows.map((row, index) => {
      const event = events.find(item => item._id === row.eventId)
      const fixed = fixedFirst && index === 0
      const choices = eligible.filter(item => !selected.has(item._id))
      if (event) choices.unshift(event)
      const key = `allocation-${index + 1}`
      return <View style={styles.row} key={key} testID={key}>
        <FinanceRelationPicker
          label={`${terms.labelCapitalized} ${index + 1}`}
          value={row.eventId}
          testID={`${key}-event`}
          disabled={disabled || fixed}
          options={choices.map(item => ({
            id: item._id,
            title: item.eventType || terms.labelCapitalized,
            meta: item.eventDate && Number.isFinite(Date.parse(item.eventDate))
              ? new Date(item.eventDate).toLocaleString('ru-RU') : 'Без даты',
            search: item.description,
          }))}
          onChange={id => {
            if (id === row.eventId) return
            replace(index, suggestAllocation(eligible.find(item => item._id === id), payments.get(id)))
          }}
        />
        {row.eventId && event?.status !== 'active'
          ? <Notice tone="warning" message={`Выберите другой вариант. Для распределения нужны ${terms.plural} со статусом «Подтверждено».`} />
          : null}
        {row.eventId ? <>
          <View style={styles.options}>
            {(['deposit', 'final_payment'] as const).map(category =>
              <Button key={category} testID={`${key}-${category}`} title={categoryLabel(category)}
                accessibilityState={{ selected: row.category === category }}
                variant={row.category === category ? 'primary' : 'secondary'} disabled={disabled}
                onPress={() => replace(index, { ...row, category })} />
            )}
          </View>
          {!single ? <NumericField label={`Сумма, ${terms.label} ${index + 1}`} testID={`${key}-amount`}
            value={row.amount} editable={!disabled} keyboardType="decimal-pad" placeholder="0 ₽"
            error={row.amount && !toKopecks(row.amount) ? 'Укажите сумму с точностью до копейки' : undefined}
            onChangeText={amount => replace(index, { ...row, amount })} /> : null}
        </> : null}
        {wasSplit || (!fixed && rows.length > 2) ? <View style={styles.options}>
          {wasSplit && event ? <Button title={`Открыть ${terms.accusative}`} variant="secondary" disabled={disabled}
            onPress={() => router.push(`/events/${event._id}` as never)} /> : null}
          {!fixed && rows.length > 2 ? <Button title="Убрать из распределения" variant="danger" disabled={disabled}
            testID={`${key}-remove`} onPress={() => onChange(rows.filter((_, i) => i !== index))} /> : null}
        </View> : null}
      </View>
    })}
    {eligible.some(item => !selected.has(item._id)) && !single
      ? <Button title={`Добавить ${terms.accusative}`} variant="secondary" disabled={disabled || selected.has('')}
          onPress={() => onChange([...rows, suggestAllocation()])} /> : null}
    {wasSplit && !single ? <Button title={`Вся сумма по одному ${terms.dative}`} variant="secondary" disabled={disabled}
      onPress={() => onChange([rows[0]])} /> : null}
    {single ? <Button title="Вернуть распределение" variant="secondary" disabled={disabled}
      onPress={() => onChange([...rows, suggestAllocation()])} /> : null}
    {!single || problem ? <Notice tone={problem ? 'info' : 'success'} message={problem || 'Вся сумма распределена'} /> : null}
  </>
}

const styles = StyleSheet.create({
  row: { gap: 8, paddingVertical: 6 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
})
