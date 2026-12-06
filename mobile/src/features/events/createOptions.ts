export const initialWorkItemStatus = (value: unknown): 'draft' | 'active' =>
  value === 'active' ? 'active' : 'draft'

export const initialWorkItemMode = (value: unknown): 'manual' | 'voice' | 'text' | 'photo' =>
  value === 'voice' || value === 'text' || value === 'photo' ? value : 'manual'

export type CreateWorkItemChoice = 'draft' | 'voice' | 'text' | 'photo'
export const createWorkItemRoute = (choice: CreateWorkItemChoice) => ({
  pathname: choice === 'voice' || choice === 'text' ? '/events/assistant' as const : '/events/edit/new' as const,
  params: { initialStatus: 'draft' as const,
    mode: choice === 'voice' || choice === 'text' || choice === 'photo' ? choice : 'manual' },
})
