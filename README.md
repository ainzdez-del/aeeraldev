# AEERAL DEV

Autonomous AI software engineering agent.

AEERAL DEV accepts development tasks through trusted interfaces, creates structured plans, and is being built toward controlled, verifiable software execution.

## Current status

The durable planning foundation is being implemented:

- API task intake backed by Supabase PostgreSQL.
- Private task and task-event tables with row-level security enabled.
- Transactional task claiming through row locks and `SKIP LOCKED`.
- Worker leases, bounded retries, and idempotent task intake.
- AEERAL CORE creates a validated plan; tasks then wait for owner approval.

This is not yet an autonomous coding agent. The worker does not edit repositories, run shell commands, or deploy code. Those features require the isolated execution runtime in the next milestone.

## Architecture

- `services/api` — authenticated HTTP task intake and task lookup.
- `services/worker` — durable queue consumer and planning worker.
- `packages/agent-core` — model-independent planning facade.
- `packages/shared` — validation, task contracts, and server-side RPC client.
- `supabase/migrations` — isolated AEERAL DEV database objects.
- `apps/web` and `apps/telegram` — planned user interfaces.

## Required server configuration

See `.env.example`. The API and worker require a Supabase server secret and must never receive a browser publishable/anon key as a substitute. The API also requires `AEERAL_API_TOKEN`; it is a single internal machine token, not per-user identity or project authorization.

## Development

- `npm run dev:api`
- `npm run dev:worker`
- `npm run typecheck`
- `npm test`
- `npm run build`

See `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, and `docs/SECURITY.md` before deploying.
