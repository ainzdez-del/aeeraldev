import { z } from "zod";
import { AgentPlanSchema, TaskStatusSchema, type TaskRecord } from "./index.js";

/** Validates and maps a row returned by the private AEERAL DEV task RPCs. */
export function taskFromDatabaseRow(value: unknown): TaskRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Supabase returned an invalid task row.");
  }

  const row = value as Record<string, unknown>;
  return z.object({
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
  }).parse({
    id: row.id,
    projectId: row.project_id,
    instruction: row.instruction,
    source: row.source,
    status: row.status,
    attemptCount: row.attempt_count,
    maxAttempts: row.max_attempts,
    availableAt: row.available_at,
    leaseExpiresAt: row.lease_expires_at,
    workerId: row.worker_id,
    plan: row.plan ?? null,
    lastError: row.last_error ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at ?? null
  });
}
