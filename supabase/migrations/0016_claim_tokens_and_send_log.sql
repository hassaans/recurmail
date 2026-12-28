-- A claimed schedule had no owner token, so the outcome of a send could be
-- lost (the user paused it mid-send) or written over newer state (the user
-- edited it, or another run had claimed it since). Each claim now has an id.
--
-- Apply this before deploying the send-due function that passes p_claim_id.
-- The function deployed today leaves it out and keeps working: a null
-- p_claim_id skips the token check.

-- 1. The claim that currently holds a schedule. Only meaningful while the
-- status is 'sending'.
alter table public.schedules add column claim_id uuid;

-- The claim a history row reports on. One claim is one occurrence, so the
-- unique index lets the sender repeat a completion whose response was lost
-- without adding a second row. Older rows, and invalid grants, have no claim.
alter table public.send_log add column claim_id uuid;
create unique index send_log_claim_id_key
  on public.send_log (claim_id)
  where claim_id is not null;

-- 2. Claiming stamps and returns the token. The return type changes, so the
-- functions are dropped and recreated.
drop function public.claim_due_schedules(integer);
create function public.claim_due_schedules(p_limit integer default 50)
returns table (
  schedule_id uuid,
  user_id uuid,
  scheduled_for timestamptz,
  subject text,
  body_text text,
  body_html text,
  "to" text[],
  cc text[],
  bcc text[],
  rrule text,
  timezone text,
  encrypted_refresh_token text,
  google_email text,
  gmail_connection_id uuid,
  claim_id uuid
)
language sql
security definer
set search_path = public, pg_temp
as $$
  with due as (
    select s.id
    from public.schedules s
    join public.gmail_connections c on c.id = s.gmail_connection_id and c.status = 'connected'
    where s.status = 'active' and s.next_send_at <= now()
    order by s.next_send_at, s.id
    for update of s skip locked
    limit greatest(1, least(coalesce(p_limit, 50), 100))
  ), claimed as (
    update public.schedules s
    set status = 'sending', claim_id = gen_random_uuid(), updated_at = now()
    from due d
    where s.id = d.id
    returning s.*
  )
  select s.id, s.user_id, s.next_send_at, s.subject, s.body_text, s.body_html,
    s."to", s.cc, s.bcc, s.rrule, s.timezone, c.encrypted_refresh_token, c.google_email, c.id,
    s.claim_id
  from claimed s
  join public.gmail_connections c on c.id = s.gmail_connection_id and c.status = 'connected'
  order by s.next_send_at, s.id;
$$;

-- Recovery takes the claim over: the new token shuts out the run that lost it,
-- and the new timestamp keeps other runs away for another p_older_than.
drop function public.reclaim_stale_sending(interval);
create function public.reclaim_stale_sending(p_older_than interval default interval '10 minutes')
returns table (
  schedule_id uuid,
  user_id uuid,
  scheduled_for timestamptz,
  subject text,
  body_text text,
  body_html text,
  "to" text[],
  cc text[],
  bcc text[],
  rrule text,
  timezone text,
  encrypted_refresh_token text,
  google_email text,
  gmail_connection_id uuid,
  claim_id uuid
)
language sql
security definer
set search_path = public, pg_temp
as $$
  with stale as (
    select s.id
    from public.schedules s
    join public.gmail_connections c on c.id = s.gmail_connection_id
    where s.status = 'sending'
      and s.updated_at < now() - coalesce(p_older_than, interval '10 minutes')
    order by s.updated_at, s.id
    for update of s skip locked
  ), reclaimed as (
    update public.schedules s
    set claim_id = gen_random_uuid(), updated_at = now()
    from stale d
    where s.id = d.id
    returning s.*
  )
  select s.id, s.user_id, s.next_send_at, s.subject, s.body_text, s.body_html,
    s."to", s.cc, s.bcc, s.rrule, s.timezone, c.encrypted_refresh_token, c.google_email, c.id,
    s.claim_id
  from reclaimed s
  join public.gmail_connections c on c.id = s.gmail_connection_id
  order by s.next_send_at, s.id;
$$;

-- 3. Completion always records the attempt, and moves the schedule on only if
-- this claim still holds it. The old signatures are dropped: beside a version
-- with a defaulted argument, a call without p_claim_id would be ambiguous.
drop function public.complete_due_schedule(uuid, timestamptz, text, timestamptz, text, text);
create function public.complete_due_schedule(
  p_schedule_id uuid,
  p_scheduled_for timestamptz,
  p_status text,
  p_next_send_at timestamptz,
  p_message_id text default null,
  p_error_code text default null,
  p_claim_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  held public.schedules%rowtype;
begin
  if p_status not in ('sent', 'failed', 'deferred') then
    raise exception 'invalid send status';
  end if;

  select * into held from public.schedules where id = p_schedule_id for update;
  -- Deleting a schedule deletes its history, so there is nothing to record.
  if not found then return; end if;

  -- 'claim_expired' means the outcome is unknown. If an earlier claim already
  -- recorded one for this occurrence, a second row would count it twice.
  if p_error_code is distinct from 'claim_expired' or not exists (
    select 1 from public.send_log l
    where l.schedule_id = p_schedule_id
      and l.scheduled_for = p_scheduled_for
      and l.status in ('sent', 'failed')
  ) then
    insert into public.send_log (
      schedule_id, user_id, scheduled_for, attempted_at, status, gmail_message_id, error_code, claim_id
    )
    values (
      held.id, held.user_id, p_scheduled_for, now(), p_status, p_message_id, p_error_code, p_claim_id
    )
    on conflict (claim_id) where claim_id is not null do nothing;
  end if;

  -- An edit during the send leaves the status and the claim alone but moves
  -- next_send_at. That date comes from the new rule, so it wins over one
  -- computed from the rule that was claimed.
  update public.schedules s
  set status = case
        when s.next_send_at is distinct from p_scheduled_for then 'active'
        when p_next_send_at is null then 'paused'
        else 'active'
      end,
      next_send_at = case
        when s.next_send_at is distinct from p_scheduled_for then s.next_send_at
        else coalesce(p_next_send_at, s.next_send_at)
      end,
      claim_id = null,
      updated_at = now()
  where s.id = p_schedule_id
    and s.status = 'sending'
    and (p_claim_id is null or s.claim_id = p_claim_id);
end;
$$;

-- Records a failure whose completion could not be stored. It has no next date
-- to move to, so the schedule stays 'sending' until recovery advances it.
drop function public.record_sender_failure(uuid, timestamptz, text);
create function public.record_sender_failure(
  p_schedule_id uuid,
  p_scheduled_for timestamptz,
  p_error_code text,
  p_claim_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.send_log (
    schedule_id, user_id, scheduled_for, attempted_at, status, error_code, claim_id
  )
  select s.id, s.user_id, p_scheduled_for, now(), 'failed', p_error_code, p_claim_id
  from public.schedules s
  where s.id = p_schedule_id
  on conflict (claim_id) where claim_id is not null do nothing;
end;
$$;

revoke all on function public.claim_due_schedules(integer) from public, anon, authenticated;
revoke all on function public.reclaim_stale_sending(interval) from public, anon, authenticated;
revoke all on function public.complete_due_schedule(uuid, timestamptz, text, timestamptz, text, text, uuid) from public, anon, authenticated;
revoke all on function public.record_sender_failure(uuid, timestamptz, text, uuid) from public, anon, authenticated;
grant execute on function public.claim_due_schedules(integer) to service_role;
grant execute on function public.reclaim_stale_sending(interval) to service_role;
grant execute on function public.complete_due_schedule(uuid, timestamptz, text, timestamptz, text, text, uuid) to service_role;
grant execute on function public.record_sender_failure(uuid, timestamptz, text, uuid) to service_role;
