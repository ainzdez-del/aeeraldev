# Worker runtime

The worker claims durable tasks from the private AEERAL DEV task store using a short database transaction and a time-limited lease. It currently performs planning only:

1. Claim one queued task (or reclaim an expired lease) using row-level locking with `SKIP LOCKED`.
2. Ask the configured OpenAI-compatible provider for a structured plan.
3. Validate the plan through the shared Zod contract.
4. Save the plan and move the task to `awaiting_approval`.
5. On failure, schedule a bounded retry; exhausted tasks become `failed`.

The worker does not execute shell commands, edit repositories, or deploy code. Those capabilities belong to a later milestone and must run in disposable, resource-limited sandboxes.

## Required environment

- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY` (or legacy `SUPABASE_SERVICE_ROLE_KEY`)
- `LLM_API_KEY`
- `LLM_MODEL`

Optional tuning: `WORKER_ID`, `WORKER_POLL_INTERVAL_MS` (250–30000), and `WORKER_LEASE_SECONDS` (30–900).

Run locally with `npm run dev:worker`; run the compiled worker with `npm run start:worker`.
