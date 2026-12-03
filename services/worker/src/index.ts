import "dotenv/config";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { AgentCore } from "../../../packages/agent-core/src/agent.js";
import { taskFromDatabaseRow } from "../../../packages/shared/src/task-record.js";
import { SupabaseRpcClient } from "../../../packages/shared/src/supabase-rpc.js";
import { OpenAICompatibleProvider } from "../../api/src/openai-provider.js";

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseSecret = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
const apiKey = process.env.LLM_API_KEY;
const modelName = process.env.LLM_MODEL;

if (!supabaseUrl || !supabaseSecret) {
  throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY are required by the worker.");
}
if (!apiKey || !modelName) {
  throw new Error("LLM_API_KEY and LLM_MODEL are required by the worker.");
}

const database = new SupabaseRpcClient(supabaseUrl, supabaseSecret);
const core = new AgentCore(
  new OpenAICompatibleProvider(apiKey, modelName, process.env.LLM_BASE_URL)
);
const workerId = (process.env.WORKER_ID || "worker-" + randomUUID()).slice(0, 128);
const pollIntervalMs = readInteger("WORKER_POLL_INTERVAL_MS", 1500, 250, 30_000);
const leaseSeconds = readInteger("WORKER_LEASE_SECONDS", 120, 30, 900);
let stopping = false;

function readInteger(name: string, fallback: number, min: number, max: number): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(name + " must be an integer between " + min + " and " + max + ".");
  }
  return value;
}

function safeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "Unknown planning error";
  return message.replace(/[\r\n\t]+/g, " ").slice(0, 1000);
}

async function processTask(row: unknown): Promise<void> {
  const task = taskFromDatabaseRow(row);
  console.info("Claimed task " + task.id + " (attempt " + task.attemptCount + ").");

  try {
    const plan = await core.createPlan({
      instruction: task.instruction,
      projectId: task.projectId
    });

    await database.rpc("aeeral_dev_complete_task", {
      p_task_id: task.id,
      p_worker_id: workerId,
      p_plan: plan
    });
    console.info("Plan saved for task " + task.id + "; awaiting owner approval.");
  } catch (error) {
    const delaySeconds = Math.min(60, 5 * task.attemptCount);
    try {
      const updated = await database.rpc<Record<string, unknown>>("aeeral_dev_fail_task", {
        p_task_id: task.id,
        p_worker_id: workerId,
        p_error: safeErrorMessage(error),
        p_retry_delay_seconds: delaySeconds
      });
      console.error(
        "Task " + task.id + " planning failed; next status: " + String(updated.status) + "."
      );
    } catch (persistenceError) {
      // The lease will expire and another worker can safely reclaim the task.
      console.error(
        "Could not record failure for task " + task.id + ": " + safeErrorMessage(persistenceError)
      );
    }
  }
}

async function run(): Promise<void> {
  console.info("AEERAL DEV worker " + workerId + " started.");

  while (!stopping) {
    try {
      const claimed = await database.rpc<unknown[]>("aeeral_dev_claim_tasks", {
        p_worker_id: workerId,
        p_limit: 1,
        p_lease_seconds: leaseSeconds
      });

      if (Array.isArray(claimed) && claimed.length > 0) {
        for (const row of claimed) {
          if (stopping) break;
          await processTask(row);
        }
      } else {
        await sleep(pollIntervalMs);
      }
    } catch (error) {
      console.error("Worker poll failed: " + safeErrorMessage(error));
      await sleep(pollIntervalMs);
    }
  }

  console.info("AEERAL DEV worker " + workerId + " stopped.");
}

process.on("SIGINT", () => { stopping = true; });
process.on("SIGTERM", () => { stopping = true; });

run().catch((error: unknown) => {
  console.error("Worker stopped unexpectedly: " + safeErrorMessage(error));
  process.exitCode = 1;
});
