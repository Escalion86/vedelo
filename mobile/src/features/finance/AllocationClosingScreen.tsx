import { useEffect, useRef, useState } from 'react'
import { Text } from 'react-native'
import { usePreventRemove } from '@react-navigation/native'
import { useQueryClient } from '@tanstack/react-query'
import { useWorkItemTerminology } from '../../shared/hooks/useWorkItemTerminology'
import { subscribeSyncRunState } from '../../shared/sync/syncState'
import { Button, Notice, PageHeader, Screen, SectionTitle, Surface } from '../../shared/ui/components'
import { useTheme } from '../../shared/ui/ThemeProvider'
import { checkAllocationClosing, closeAfterPayment, type AllocationCheck, type CloseCandidate } from './allocationClosing'

type Result = Awaited<ReturnType<typeof checkAllocationClosing>>
type Props = { check: AllocationCheck; currentId?: string; onDone: () => void }

const dateLabel = (item: CloseCandidate) => {
  const date = item.eventDate || item.dateEnd
  return date && Number.isFinite(Date.parse(date)) ? new Date(date).toLocaleString('ru-RU', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }) : ''
}

export function AllocationClosingScreen({ check, currentId, onDone }: Props) {
  const terms = useWorkItemTerminology()
  const { palette } = useTheme()
  const queryClient = useQueryClient()
  const [attempt, setAttempt] = useState({ sync: true })
  const [result, setResult] = useState<Result | { status: 'checking' | 'error' }>({ status: 'checking' })
  const [closing, setClosing] = useState(false)
  const [closed, setClosed] = useState<number | null>(null)
  const [refresh, setRefresh] = useState(false)
  const lookup = useRef<AbortController | null>(null)
  const action = useRef<AbortController | null>(null)
  usePreventRemove(closing, () => {})

  useEffect(() => {
    const request = new AbortController()
    lookup.current = request
    setResult({ status: 'checking' })
    void checkAllocationClosing(check, request.signal, attempt.sync).then(next => {
      if (request.signal.aborted || !check.isCurrent()) return
      if (next.status === 'confirmed' && !next.candidates.length) onDone()
      else setResult(next)
    }).catch(() => {
      if (!request.signal.aborted && check.isCurrent()) setResult({ status: 'error' })
    })
    return () => { request.abort(); action.current?.abort(); action.current = null }
  }, [check, attempt, onDone])

  useEffect(() => {
    if (result.status !== 'pending') return
    return subscribeSyncRunState(state => {
      if ((state.status === 'success' || state.status === 'attention') && check.isCurrent())
        setAttempt({ sync: false })
    })
  }, [check, result.status])

  const finish = () => {
    if (action.current) return
    lookup.current?.abort()
    onDone()
  }
  if (result.status !== 'confirmed') {
    const checking = result.status === 'checking'
    const changed = result.status === 'changed'
    const message = checking ? `Ждём подтверждения платежа и проверяем ${terms.pluralAccusative}…`
      : changed ? 'Не удалось подтвердить это распределение. Проверьте платёж в разделе синхронизации.'
        : result.status === 'pending' ? 'Платёж сохранён на устройстве. После синхронизации проверим, что можно закрыть. Можно выйти сейчас.'
          : 'Проверка недоступна. Платёж не нужно вводить повторно.'
    return <Screen>
      <PageHeader title="Распределение платежа" />
      <Notice tone={checking || result.status === 'pending' ? 'info' : 'warning'} message={message} />
      {!checking && !changed ? <Button title="Повторить проверку" onPress={() => setAttempt({ sync: true })} /> : null}
      <Button title="Не закрывать" variant="secondary" onPress={finish} />
    </Screen>
  }

  const { candidates, payment } = result
  const current = candidates.find(item => item._id === currentId)
  const total = check.eventIds.length
  const retry = closed !== null
  const primary = retry ? 'Повторить закрытие' : candidates.length === 1 ? `Закрыть ${terms.accusative}`
    : candidates.length < total ? 'Закрыть все доступные' : 'Закрыть все'

  const close = async (selected: CloseCandidate[]) => {
    if (action.current || !check.isCurrent()) return
    const request = new AbortController()
    action.current = request
    setClosing(true)
    const failed: CloseCandidate[] = []
    let needsRefresh = refresh
    // У потери сети во время PUT должен быть выход без повторного платежа.
    const timeout = setTimeout(() => request.abort(), 30000)
    try {
      for (const candidate of selected) {
        if (request.signal.aborted || !check.isCurrent()) {
          failed.push(candidate)
          continue
        }
        try {
          const published = await closeAfterPayment(payment, candidate, request.signal)
          if (!published) needsRefresh = true
        } catch {
          failed.push(candidate)
        }
      }
    } finally {
      clearTimeout(timeout)
    }
    if (action.current !== request) return
    action.current = null
    setClosing(false)
    if (!check.isCurrent()) { setResult({ status: 'changed' }); return }
    void queryClient.invalidateQueries({ queryKey: ['cached-entities', 'events'] }).catch(() => undefined)
    if (!failed.length && !needsRefresh) { onDone(); return }
    setClosed((closed ?? 0) + selected.length - failed.length)
    setRefresh(needsRefresh)
    setResult({ ...result, candidates: failed })
  }

  return <Screen>
    <PageHeader title="Платёж сохранён" />
    <SectionTitle>{retry ? `Закрыто — ${closed} из ${closed + candidates.length}` : `Можно закрыть ${candidates.length} из ${total}`}</SectionTitle>
    {refresh ? <Notice tone="warning" message="После закрытия не удалось обновить данные на устройстве. Проверьте синхронизацию." /> : null}
    {retry && candidates.length ? <Notice tone="warning" message="Не удалось подтвердить закрытие указанных ниже записей. Если данные изменились, проверьте их в карточках." /> : null}
    {candidates.map(item => <Surface key={item._id}>
      <SectionTitle>{item.title || terms.labelCapitalized}</SectionTitle>
      <Text style={{ color: palette.cardMuted }}>{[dateLabel(item), item === current && (terms.mode === 'events' ? 'Текущее' : 'Текущий заказ')].filter(Boolean).join(' · ')}</Text>
    </Surface>)}
    {candidates.length ? <Button title={primary} loading={closing} loadingTitle="Закрываем…" onPress={() => close(candidates)} /> : null}
    {!retry && current && candidates.length > 1 ? <Button title={terms.mode === 'events' ? 'Только текущее' : 'Только текущий заказ'}
      variant="secondary" disabled={closing} onPress={() => close([current])} /> : null}
    <Button title={retry ? 'Готово' : 'Не закрывать'} variant="secondary" disabled={closing} onPress={finish} />
  </Screen>
}
