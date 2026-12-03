# Architecture

## Durable task flow

1. A trusted backend client submits a validated task to the API with a machine-to-machine bearer token.
2. The API validates the request and calls one database function.
3. PostgreSQL atomically inserts the task and its first audit event. The task row itself is the durable queue record.
4. A worker claims one available task with `FOR UPDATE SKIP LOCKED`, increments its attempt count, and receives a time-limited lease.
5. The worker asks the model provider for a structured plan. The shared Zod schema validates the provider response.
6. On success, the worker stores the plan and moves the task to `awaiting_approval`. On failure, it schedules a bounded retry or marks the task failed.
7. Every state transition is recorded in `private.aeeral_dev_task_events`.

## Database boundaries

- `private.aeeral_dev_tasks` stores task state and queue scheduling fields.
- `private.aeeral_dev_task_events` stores the task audit trail.
- Both tables have RLS enabled and no client-facing policies.
- Only server-side service credentials can execute the narrowly scoped public RPC functions.
- The API and worker use the Supabase Data API; no database password or direct Postgres socket is required.
- Existing Shop and Market tables are not modified by the AEERAL DEV migration.

## Service responsibilities

- API: machine authentication, request validation, idempotent task intake, task lookup.
- Agent Core: model-independent planning facade.
- Worker: lease-based task claiming, plan generation, retries, and persistence.
- Shared: task schemas, database row mapping, and server-only RPC transport.
- Web and Telegram: planned interfaces; they must call a trusted backend, never use the Supabase secret.

## Current implementation boundary

The worker performs planning only. It does not execute generated code, modify Git repositories, run commands, or deploy software. The API machine token is a single shared credential, not a user identity system. Per-user authentication and project-level authorization are required before a public dashboard or Telegram bot is connected.

## Operational deployment

Deploy the API and worker as separate services from the same repository. Both need `SUPABASE_URL` and a Supabase server secret; both should use the same `LLM_API_KEY` and `LLM_MODEL`. The API additionally requires `AEERAL_API_TOKEN`. Configure the migration before starting either service. Do not copy any server secret into frontend environment variables.
