import "dotenv/config";
import { timingSafeEqual } from "node:crypto";
import Fastify from "fastify";
import { CreateTaskSchema } from "../../../packages/shared/src/index.js";
import { taskFromDatabaseRow } from "../../../packages/shared/src/task-record.js";
import {
  SupabaseRpcClient,
  SupabaseRpcError
} from "../../../packages/shared/src/supabase-rpc.js";

const app = Fastify({
  logger: { level: process.env.LOG_LEVEL ?? "info" },
  bodyLimit: 16 * 1024
});

const apiToken = process.env.AEERAL_API_TOKEN ?? "";
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseSecret = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
const database = supabaseUrl && supabaseSecret
  ? new SupabaseRpcClient(supabaseUrl, supabaseSecret)
  : null;

function isAuthorized(header: string | undefined): boolean {
  if (!apiToken || !header?.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(header.slice(7));
  const expected = Buffer.from(apiToken);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

async function requireApiToken(request: { headers: Record<string, string | string[] | undefined> }, reply: {
  code: (status: number) => { send: (body: unknown) => unknown };
}) {
  if (!apiToken) {
    return reply.code(503).send({ error: "API_AUTH_NOT_CONFIGURED" });
  }
  const authorization = request.headers.authorization;
  if (typeof authorization !== "string" || !isAuthorized(authorization)) {
    return reply.code(401).send({ error: "UNAUTHORIZED" });
  }
}

app.get("/health", async () => ({
  ok: true,
  service: "aeeral-dev-api",
  version: "0.3.0",
  persistenceConfigured: Boolean(database),
  authConfigured: Boolean(apiToken)
}));

app.post("/v1/tasks", { preHandler: requireApiToken }, async (request, reply) => {
  if (!database) {
    return reply.code(503).send({ error: "PERSISTENCE_NOT_CONFIGURED" });
  }

  const parsed = CreateTaskSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({
      error: "INVALID_TASK",
      details: parsed.error.flatten()
    });
  }

  const rawIdempotencyKey = request.headers["idempotency-key"];
  if (Array.isArray(rawIdempotencyKey)) {
    return reply.code(400).send({ error: "INVALID_IDEMPOTENCY_KEY" });
  }
  const idempotencyKey = rawIdempotencyKey?.trim() || null;
  if (idempotencyKey && (idempotencyKey.length < 1 || idempotencyKey.length > 128)) {
    return reply.code(400).send({ error: "INVALID_IDEMPOTENCY_KEY" });
  }

  try {
    const result = await database.rpc<{
      task: unknown;
      created: boolean;
    }>("aeeral_dev_enqueue_task", {
      p_project_id: parsed.data.projectId,
      p_instruction: parsed.data.instruction,
      p_source: parsed.data.source,
      p_idempotency_key: idempotencyKey
    });

    const task = taskFromDatabaseRow(result.task);
    return reply.code(result.created ? 202 : 200).send({
      task,
      created: result.created
    });
  } catch (error) {
    if (error instanceof SupabaseRpcError) {
      if (error.message.includes("Idempotency key already used")) {
        return reply.code(409).send({ error: "IDEMPOTENCY_KEY_REUSED" });
      }
      request.log.error({ status: error.status, code: error.code }, "Task enqueue failed");
    } else {
      request.log.error({ err: error }, "Task enqueue failed");
    }
    return reply.code(502).send({ error: "TASK_PERSISTENCE_FAILED" });
  }
});

app.get("/v1/tasks/:id", { preHandler: requireApiToken }, async (request, reply) => {
  if (!database) {
    return reply.code(503).send({ error: "PERSISTENCE_NOT_CONFIGURED" });
  }

  const params = request.params as { id: string };
  const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!id.test(params.id)) {
    return reply.code(400).send({ error: "INVALID_TASK_ID" });
  }

  try {
    const result = await database.rpc<{
      task?: unknown;
      events?: unknown[];
    } | null>("aeeral_dev_get_task", { p_task_id: params.id });

    if (!result?.task) return reply.code(404).send({ error: "TASK_NOT_FOUND" });
    return {
      task: taskFromDatabaseRow(result.task),
      events: result.events ?? []
    };
  } catch (error) {
    if (error instanceof SupabaseRpcError) {
      request.log.error({ status: error.status, code: error.code }, "Task lookup failed");
    } else {
      request.log.error({ err: error }, "Task lookup failed");
    }
    return reply.code(502).send({ error: "TASK_LOOKUP_FAILED" });
  }
});

const start = async () => {
  if (!apiToken) app.log.warn("AEERAL_API_TOKEN is not configured; task routes will reject requests.");
  if (!database) app.log.warn("Supabase server credentials are not configured; task routes are unavailable.");

  const port = Number(process.env.PORT ?? 4000);
  const host = process.env.HOST ?? "0.0.0.0";
  await app.listen({ port, host });
};

start().catch((error: unknown) => {
  app.log.error(error);
  process.exit(1);
});
