# Development roadmap

## Milestone 0 — Repository foundation
- [x] Initialize repository and document architecture.
- [x] Add TypeScript project configuration.
- [x] Add a health endpoint and task intake contract.
- [x] Add automated unit tests and CI verification.

## Milestone 1 — Durable task orchestration
- [x] Persist tasks and lifecycle events in isolated Supabase private-schema tables.
- [x] Implement transactional task claiming with `FOR UPDATE SKIP LOCKED`.
- [x] Add time-limited worker leases and stale-lease recovery.
- [x] Add idempotent task intake and bounded retries.
- [x] Connect the model-provider adapter to the worker with structured output validation.
- [ ] Add owner cancellation, lease renewal/heartbeat, and operational metrics.
- [ ] Apply and verify the database migration in a dedicated Supabase development environment.
- [ ] Run end-to-end API → database → worker tests.

## Milestone 2 — Developer runtime
- [ ] Implement a disposable workspace manager.
- [ ] Run commands only in ephemeral, network-restricted containers.
- [ ] Add guarded file patching, test execution, and build diagnostics.
- [ ] Capture artifacts and sanitized logs.
- [ ] Require approval before applying repository changes.

## Milestone 3 — Interfaces
- [ ] Add user authentication, roles, and project-level authorization.
- [ ] Web dashboard with project/task history, live status, logs, and approval UX.
- [ ] Telegram task intake and status notifications through a trusted backend.

## Milestone 4 — Controlled autonomy
- [ ] Plan → execute → verify → repair loop.
- [ ] Budget and iteration limits.
- [ ] Approval gates for destructive, permission, paid, and production actions.
- [ ] Audit trail and operational monitoring.

A milestone is complete only after implementation and verification, not merely because its design is documented.
