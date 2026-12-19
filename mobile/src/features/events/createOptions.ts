export const initialWorkItemStatus = (value: unknown): 'draft' | 'active' =>
  value === 'active' ? 'active' : 'draft'

export const initialWorkItemMode = (value: unknown): 'manual' | 'voice' | 'text' | 'photo' =>
  value === 'voice' || value === 'text' || value === 'photo' ? value : 'manual'

export type CreateWorkItemChoice = 'draft' | 'voice' | 'text' | 'photo' | 'task' | 'event' | 'income' | 'expense'
export const createWorkItemRoute = (choice: CreateWorkItemChoice) => choice === 'income' || choice === 'expense'
  ? { pathname: '/finance/edit/new' as const, params: { initialType: choice } }
  : choice === 'task' || choice === 'event'
  ? { pathname: '/tasks/[id]' as const, params: { id: 'new', kind: choice } }
  : ({
  pathname: choice === 'voice' || choice === 'text' ? '/events/assistant' as const : '/events/edit/new' as const,
  params: { initialStatus: 'draft' as const,
    mode: choice === 'voice' || choice === 'text' || choice === 'photo' ? choice : 'manual' },
})
