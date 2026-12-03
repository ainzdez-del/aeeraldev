-- AEERAL DEV durable task engine.
-- Isolated in the private schema; existing Shop/Market tables are untouched.

create schema if not exists private;

create table if not exists private.aeeral_dev_tasks (
  id uuid primary key default gen_random_uuid(),
  project_id text not null check (char_length(btrim(project_id)) between 1 and 128),
  instruction text not null check (char_length(btrim(instruction)) between 5 and 12000),
  source text not null default 'web' check (source in ('web', 'telegram')),
  status text not null default 'queued'
    check (status in ('queued', 'planning', 'awaiting_approval', 'running', 'verifying', 'succeeded', 'failed', 'cancelled')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 10),
  idempotency_key text check (idempotency_key is null or char_length(idempotency_key) between 1 and 128),
  available_at timestamptz not null default now(),
  lease_expires_at timestamptz,
  worker_id text,
  plan jsonb check (plan is null or jsonb_typeof(plan) = 'object'),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint aeeral_dev_tasks_lease_state_check
    check ((status = 'planning' and lease_expires_at is not null and worker_id is not null)
        or (status <> 'planning' and lease_expires_at is null and worker_id is null))
);

create unique index if not exists aeeral_dev_tasks_project_idempotency_uidx
  on private.aeeral_dev_tasks (project_id, idempotency_key);

create index if not exists aeeral_dev_tasks_claim_idx
  on private.aeeral_dev_tasks (status, available_at, created_at);

create index if not exists aeeral_dev_tasks_lease_idx
  on private.aeeral_dev_tasks (lease_expires_at)
  where status = 'planning';

create table if not exists private.aeeral_dev_task_events (
  id bigint generated always as identity primary key,
  task_id uuid not null references private.aeeral_dev_tasks(id) on delete cascade,
  event_type text not null check (char_length(btrim(event_type)) between 1 and 80),
  from_status text,
  to_status text not null,
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now()
);

create index if not exists aeeral_dev_task_events_task_id_id_idx
  on private.aeeral_dev_task_events (task_id, id);

alter table private.aeeral_dev_tasks enable row level security;
alter table private.aeeral_dev_task_events enable row level security;

revoke all on table private.aeeral_dev_tasks from public, anon, authenticated;
revoke all on table private.aeeral_dev_task_events from public, anon, authenticated;
grant usage on schema private to service_role;
grant select, insert, update, delete on table private.aeeral_dev_tasks to service_role;
grant select, insert, update, delete on table private.aeeral_dev_task_events to service_role;
grant usage, select on sequence private.aeeral_dev_task_events_id_seq to service_role;

comment on table private.aeeral_dev_tasks is
  'AEERAL DEV durable task queue and lifecycle state. Backend service-role access only.';
comment on table private.aeeral_dev_task_events is
  'Append-only lifecycle events for AEERAL DEV tasks. Backend service-role access only.';

create or replace function public.aeeral_dev_enqueue_task(
  p_project_id text,
  p_instruction text,
  p_source text,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_task private.aeeral_dev_tasks%rowtype;
  v_created boolean := false;
begin
  if p_project_id is null or char_length(btrim(p_project_id)) not between 1 and 128 then
    raise exception 'Invalid project id' using errcode = '22023';
  end if;
  if p_instruction is null or char_length(btrim(p_instruction)) not between 5 and 12000 then
    raise exception 'Invalid task instruction' using errcode = '22023';
  end if;
  if p_source not in ('web', 'telegram') then
    raise exception 'Invalid task source' using errcode = '22023';
  end if;
  if p_idempotency_key is not null and char_length(p_idempotency_key) not between 1 and 128 then
    raise exception 'Invalid idempotency key' using errcode = '22023';
  end if;

  insert into private.aeeral_dev_tasks (project_id, instruction, source, idempotency_key)
  values (p_project_id, btrim(p_instruction), p_source, p_idempotency_key)
  on conflict (project_id, idempotency_key) do nothing
  returning * into v_task;

  if found then
    v_created := true;
    insert into private.aeeral_dev_task_events (task_id, event_type, from_status, to_status, details)
    values (v_task.id, 'task_created', null, 'queued',
      jsonb_build_object('source', v_task.source, 'project_id', v_task.project_id));
  elsif p_idempotency_key is not null then
    select * into v_task
    from private.aeeral_dev_tasks
    where project_id = p_project_id and idempotency_key = p_idempotency_key
    for share;

    if v_task.instruction is distinct from btrim(p_instruction)
       or v_task.source is distinct from p_source then
      raise exception 'Idempotency key already used with a different task payload'
        using errcode = '22023';
    end if;
  else
    raise exception 'Task could not be created';
  end if;

  return jsonb_build_object('task', to_jsonb(v_task), 'created', v_created);
end;
$$;

create or replace function public.aeeral_dev_claim_tasks(
  p_worker_id text,
  p_limit integer,
  p_lease_seconds integer
)
returns setof jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_task private.aeeral_dev_tasks%rowtype;
  v_exhausted_id uuid;
  v_previous_status text;
begin
  if p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128 then
    raise exception 'Invalid worker id' using errcode = '22023';
  end if;
  if p_limit is null or p_limit not between 1 and 10 then
    raise exception 'Claim limit must be between 1 and 10' using errcode = '22023';
  end if;
  if p_lease_seconds is null or p_lease_seconds not between 30 and 900 then
    raise exception 'Lease must be between 30 and 900 seconds' using errcode = '22023';
  end if;

  -- A worker that died on its final attempt must not leave the task stuck forever.
  for v_exhausted_id in
    update private.aeeral_dev_tasks
       set status = 'failed',
           last_error = coalesce(last_error, 'Worker lease expired after maximum attempts'),
           lease_expires_at = null,
           worker_id = null,
           completed_at = now(),
           updated_at = now()
     where status = 'planning'
       and lease_expires_at <= now()
       and attempt_count >= max_attempts
    returning id
  loop
    insert into private.aeeral_dev_task_events (task_id, event_type, from_status, to_status, details)
    values (v_exhausted_id, 'worker_lease_exhausted', 'planning', 'failed', '{}'::jsonb);
  end loop;

  for v_task in
    select *
      from private.aeeral_dev_tasks
     where (
       (status = 'queued' and available_at <= now())
       or (status = 'planning' and lease_expires_at <= now())
     )
       and attempt_count < max_attempts
     order by available_at, created_at
     limit p_limit
     for update skip locked
  loop
    v_previous_status := v_task.status;

    update private.aeeral_dev_tasks
       set status = 'planning',
           attempt_count = attempt_count + 1,
           worker_id = p_worker_id,
           lease_expires_at = now() + make_interval(secs => p_lease_seconds),
           updated_at = now()
     where id = v_task.id
    returning * into v_task;

    insert into private.aeeral_dev_task_events (task_id, event_type, from_status, to_status, details)
    values (
      v_task.id,
      case when v_previous_status = 'planning' then 'worker_lease_reclaimed' else 'task_claimed' end,
      v_previous_status,
      'planning',
      jsonb_build_object('worker_id', p_worker_id, 'attempt', v_task.attempt_count)
    );

    return next to_jsonb(v_task);
  end loop;

  return;
end;
$$;

create or replace function public.aeeral_dev_complete_task(
  p_task_id uuid,
  p_worker_id text,
  p_plan jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_task private.aeeral_dev_tasks%rowtype;
begin
  if p_plan is null
     or jsonb_typeof(p_plan) <> 'object'
     or not (p_plan ? 'summary')
     or jsonb_typeof(p_plan -> 'summary') <> 'string'
     or not (p_plan ? 'steps')
     or jsonb_typeof(p_plan -> 'steps') <> 'array' then
    raise exception 'Invalid plan payload' using errcode = '22023';
  end if;

  update private.aeeral_dev_tasks
     set status = 'awaiting_approval',
         plan = p_plan,
         last_error = null,
         worker_id = null,
         lease_expires_at = null,
         updated_at = now()
   where id = p_task_id
     and status = 'planning'
     and worker_id = p_worker_id
     and lease_expires_at > now()
  returning * into v_task;

  if not found then
    raise exception 'Task lease lost or task is no longer claimable' using errcode = '40001';
  end if;

  insert into private.aeeral_dev_task_events (task_id, event_type, from_status, to_status, details)
  values (v_task.id, 'plan_created', 'planning', 'awaiting_approval',
    jsonb_build_object('worker_id', p_worker_id, 'step_count', jsonb_array_length(p_plan -> 'steps')));

  return to_jsonb(v_task);
end;
$$;

create or replace function public.aeeral_dev_fail_task(
  p_task_id uuid,
  p_worker_id text,
  p_error text,
  p_retry_delay_seconds integer
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_current private.aeeral_dev_tasks%rowtype;
  v_task private.aeeral_dev_tasks%rowtype;
  v_next_status text;
begin
  select * into v_current
    from private.aeeral_dev_tasks
   where id = p_task_id
   for update;

  if not found
     or v_current.status <> 'planning'
     or v_current.worker_id is distinct from p_worker_id
     or v_current.lease_expires_at <= now() then
    raise exception 'Task lease lost or task is no longer claimable' using errcode = '40001';
  end if;

  v_next_status := case when v_current.attempt_count >= v_current.max_attempts then 'failed' else 'queued' end;

  update private.aeeral_dev_tasks
     set status = v_next_status,
         last_error = left(coalesce(nullif(btrim(p_error), ''), 'Planning failed'), 1000),
         available_at = case
           when v_next_status = 'queued'
             then now() + make_interval(secs => greatest(0, least(coalesce(p_retry_delay_seconds, 5), 3600)))
           else available_at
         end,
         worker_id = null,
         lease_expires_at = null,
         completed_at = case when v_next_status = 'failed' then now() else null end,
         updated_at = now()
   where id = p_task_id
  returning * into v_task;

  insert into private.aeeral_dev_task_events (task_id, event_type, from_status, to_status, details)
  values (
    v_task.id,
    case when v_next_status = 'failed' then 'task_failed' else 'task_retry_scheduled' end,
    'planning',
    v_next_status,
    jsonb_build_object('worker_id', p_worker_id, 'attempt', v_task.attempt_count, 'error', v_task.last_error)
  );

  return to_jsonb(v_task);
end;
$$;

create or replace function public.aeeral_dev_get_task(p_task_id uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'task', to_jsonb(t),
    'events', coalesce((
      select jsonb_agg(to_jsonb(e) order by e.id)
      from (
        select id, task_id, event_type, from_status, to_status, details, created_at
          from private.aeeral_dev_task_events
         where task_id = t.id
         order by id
         limit 100
      ) e
    ), '[]'::jsonb)
  )
  from private.aeeral_dev_tasks t
  where t.id = p_task_id;
$$;

revoke all on function public.aeeral_dev_enqueue_task(text, text, text, text) from public, anon, authenticated;
revoke all on function public.aeeral_dev_claim_tasks(text, integer, integer) from public, anon, authenticated;
revoke all on function public.aeeral_dev_complete_task(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.aeeral_dev_fail_task(uuid, text, text, integer) from public, anon, authenticated;
revoke all on function public.aeeral_dev_get_task(uuid) from public, anon, authenticated;

grant execute on function public.aeeral_dev_enqueue_task(text, text, text, text) to service_role;
grant execute on function public.aeeral_dev_claim_tasks(text, integer, integer) to service_role;
grant execute on function public.aeeral_dev_complete_task(uuid, text, jsonb) to service_role;
grant execute on function public.aeeral_dev_fail_task(uuid, text, text, integer) to service_role;
grant execute on function public.aeeral_dev_get_task(uuid) to service_role;
