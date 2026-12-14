import { useMemo, useRef, useState } from 'react'
import { useAuth } from '../../shared/auth/AuthProvider'
import { useCachedEntities } from '../../shared/hooks/useCachedEntities'
import { isOwnedPersonalItem, type PersonalItem, type PersonalValues } from '../../shared/domain/personalItems'
import { writePersonalItem } from '../../shared/storage/personalItems'
import { runSync } from '../../shared/sync/syncEngine'

export const usePersonalItems = () => {
  const { user } = useAuth()
  const query = useCachedEntities<PersonalItem>('personalItems')
  const data = useMemo(() => (query.data || []).filter(item =>
    !item.deletedAt && isOwnedPersonalItem(item, user)), [query.data, user?._id, user?.tenantId])
  return { ...query, data }
}

export const usePersonalMutation = () => {
  const { user } = useAuth()
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const commit = async (item: PersonalItem | undefined, values: () => PersonalValues | 'delete' | 'useServer') => {
    if (lock.current) return false
    lock.current = true
    setBusy(true)
    setError('')
    try {
      if (!user) throw new Error('Войдите в аккаунт.')
      await writePersonalItem(item, values(), user)
      void runSync().catch(() => undefined)
      return true
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось сохранить запись.')
      return false
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return { busy, error, commit }
}
