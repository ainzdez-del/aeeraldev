import { z } from "zod";

export const TaskStatusSchema = z.enum([
  "queued",
  "planning",
  "running",
  "verifying",
  "awaiting_approval",
  "succeeded",
  "failed",
  "cancelled"
]);

export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const CreateTaskSchema = z.object({
  projectId: z.string().trim().min(1).max(128),
  instruction: z.string().trim().min(5).max(12_000),
  source: z.enum(["web", "telegram"]).default("web")
});

export type CreateTaskInput = z.infer<typeof CreateTaskSchema>;

export const AgentPlanSchema = z.object({
  summary: z.string().min(1).max(2_000),
  steps: z.array(z.object({
    id: z.string().min(1).max(64),
    description: z.string().min(1).max(1_000),
    requiresApproval: z.boolean()
  })).min(1).max(20)
});

export type AgentPlan = z.infer<typeof AgentPlanSchema>;

export const TaskRecordSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().min(1).max(128),
  instruction: z.string().min(5).max(12_000),
  source: z.enum(["web", "telegram"]),
  status: TaskStatusSchema,
  attemptCount: z.number().int().nonnegative(),
  maxAttempts: z.number().int().min(1).max(10),
  availableAt: z.string(),
  leaseExpiresAt: z.string().nullable(),
  workerId: z.string().nullable(),
  plan: AgentPlanSchema.nullable(),
  lastError: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  completedAt: z.string().nullable()
});

export type TaskRecord = z.infer<typeof TaskRecordSchema>;
