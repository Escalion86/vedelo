import { z } from 'zod'

const objectId = z.string().regex(/^[a-f0-9]{24}$/i)
const recordEntity = z.enum(['client', 'personalItem', 'transaction'])
export const recordCandidateSchema = z.object({ id: objectId, entity: recordEntity, label: z.string().trim().min(1) })

const stepSchema = z.object({
  entity: z.enum(['event', 'client', 'transaction']),
  operation: z.enum(['create', 'update']),
  description: z.string(),
  changes: z.array(z.object({ field: z.string(), label: z.string(), before: z.unknown(), after: z.unknown() })),
})
const planBase = z.object({
  planId: objectId, completed: z.array(z.number().int().nonnegative()),
  transactionSummary: z.object({
    count: z.number().int().nonnegative(), income: z.number().nonnegative(), expense: z.number().nonnegative(), net: z.number(),
  }).nullish(),
  done: z.boolean().optional(), expired: z.boolean().optional(), conflict: z.boolean().optional(), error: z.string().optional(),
})
export const aiPlanSchema = planBase.extend({
  eventId: objectId, eventTitle: z.string(), eventDate: z.string().nullable().optional(),
  provider: z.string().optional(), model: z.string().optional(),
  clientName: z.string().optional(), expiresAt: z.string(), canRevise: z.boolean().optional(),
  eventPatch: z.record(z.string(), z.unknown()), clientPatch: z.record(z.string(), z.unknown()).nullable(),
  steps: z.array(stepSchema),
})
export const actionPlanSchema = planBase.extend({
  actionPlan: z.literal(true), title: z.string().trim().min(1), canRevise: z.boolean().optional(),
  steps: z.array(stepSchema.extend({
    entity: z.enum(['event', 'client', 'transaction', 'personalItem', 'task']),
    kind: z.enum(['task', 'event']).optional(),
  })).min(1),
}).refine(({ completed, steps }) => completed.every(index => index < steps.length) && new Set(completed).size === completed.length)
export const pendingActionsSchema = z.object({ plans: z.array(actionPlanSchema) })

export type AiPlan = z.infer<typeof aiPlanSchema>
export type ActionPlan = z.infer<typeof actionPlanSchema>
export type AssistantPlan = AiPlan | ActionPlan
export const isActionPlan = (plan: AssistantPlan): plan is ActionPlan => 'actionPlan' in plan
