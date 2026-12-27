-- Indexes for scans that grow with history, narrower table grants, and a
-- daily prune of two operational tables nothing else empties.

-- 1. Every sender run calls get_admin_metrics, which filters send_log by
-- attempted_at. The user_id indexes back the foreign keys to auth.users, so
-- listing one user's rows or deleting a user does not scan the table.
create index if not exists send_log_attempted_at_idx
  on public.send_log (attempted_at);
create index if not exists send_log_user_id_idx
  on public.send_log (user_id);
create index if not exists schedules_user_id_idx
  on public.schedules (user_id);
create index if not exists reconnect_email_outbox_user_id_idx
  on public.reconnect_email_outbox (user_id);

-- 2. Supabase's default privileges gave anon every privilege on the tables
-- from 0001. RLS already hid the rows, but nothing signs in as anon to use
-- them. The later tables revoked anon when they were created.
revoke all
  on public.gmail_connections, public.schedules, public.send_log
  from anon;

-- Disconnecting goes through the service role, which revokes the Google token
-- before it deletes the row. A direct delete would skip that.
revoke delete on public.gmail_connections from authenticated;

-- 3. Finished work older than 30 days. Queued and sending notices stay
-- whatever their age. A failed notice records no finish time, so its age
-- counts from when it was queued. send_log and analytics_events are kept.
create or replace function public.prune_operational_tables()
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  delete from public.sender_heartbeats
  where finished_at < now() - interval '30 days';

  delete from public.reconnect_email_outbox
  where status in ('sent', 'failed')
    and coalesce(delivered_at, created_at) < now() - interval '30 days';
$$;

revoke all on function public.prune_operational_tables() from public, anon, authenticated;
grant execute on function public.prune_operational_tables() to service_role;

-- cron.schedule replaces a job with the same name.
select cron.schedule(
  'recurmail-prune-operational-tables',
  '53 3 * * *',
  $job$select public.prune_operational_tables();$job$
);
