create extension if not exists pgtap with schema extensions;

begin;
select plan(36);

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-000000000001', 'rls-a@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000002', 'rls-b@example.test', 'authenticated', 'authenticated');

insert into public.gmail_connections (
  id, user_id, google_email, is_workspace, encrypted_refresh_token, status
) values
  ('40000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'a@gmail.com', false, 'ciphertext-a', 'connected'),
  ('40000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002', 'b@gmail.com', false, 'ciphertext-b', 'connected');

insert into public.schedules (
  id, user_id, gmail_connection_id, subject, body_text, "to", rrule, timezone,
  next_send_at, status, source
) values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'A schedule', 'A body', array['a@example.test'], 'FREQ=DAILY', 'UTC', now(), 'active', 'web'),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000002', 'B schedule', 'B body', array['b@example.test'], 'FREQ=DAILY', 'UTC', now(), 'active', 'web');

insert into public.reconnect_email_outbox (user_id, recipient, reconnect_url)
values ('00000000-0000-4000-8000-000000000002', 'b@example.test', 'https://app.test/reconnect');

insert into public.send_log (
  id, schedule_id, user_id, scheduled_for, attempted_at, status
) values
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', now(), now(), 'sent'),
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002', now(), now(), 'sent');

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
set local role authenticated;

select is((select count(*) from public.schedules), 1::bigint, 'user A sees only their schedules');
select is((select count(id) from public.gmail_connections), 1::bigint, 'user A can select their Gmail connection non-secret columns');
select throws_ok(
  $$select encrypted_refresh_token from public.gmail_connections$$,
  '42501', null, 'user A cannot read encrypted refresh tokens'
);
select throws_ok(
  $$update public.gmail_connections set encrypted_refresh_token = 'forged'
    where user_id = '00000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'user A cannot update their encrypted refresh token'
);
select is((select count(*) from public.send_log), 1::bigint, 'user A sees only their send history');
select is((
  select count(*) from information_schema.columns
  where table_schema = 'public' and table_name = 'send_log'
    and column_name in ('subject', 'body', 'body_text', 'body_html', 'recipient', 'to', 'cc', 'bcc')
), 0::bigint, 'send_log has no subject, body, or recipient columns');
select throws_ok(
  $$insert into public.schedules (user_id, gmail_connection_id, subject, body_text, "to", rrule, timezone, next_send_at, status, source)
    values ('00000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000002', 'forbidden', 'body', array['b@example.test'], 'FREQ=DAILY', 'UTC', now(), 'active', 'web')$$,
  '42501', null, 'user A cannot insert a schedule owned by user B'
);
select throws_ok(
  $$insert into public.schedules (user_id, gmail_connection_id, subject, body_text, "to", rrule, timezone, next_send_at, status, source)
    values ('00000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000002', 'forbidden sender', 'body', array['a@example.test'], 'FREQ=DAILY', 'UTC', now(), 'active', 'web')$$,
  '23503', null, 'user A cannot send a schedule from user B''s Gmail connection'
);
select throws_ok(
  $$insert into public.gmail_connections (user_id, google_email, encrypted_refresh_token)
    values ('00000000-0000-4000-8000-000000000002', 'forbidden@gmail.com', 'ciphertext')$$,
  '42501', null, 'user A cannot insert a Gmail connection owned by user B'
);
select throws_ok(
  $$insert into public.send_log (schedule_id, user_id, scheduled_for, status)
    values ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', now(), 'sent')$$,
  '42501', null, 'user A cannot insert their own send history'
);
select throws_ok(
  $$delete from public.gmail_connections where id = '40000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'user A cannot delete their Gmail connection directly, which would skip token revocation'
);
update public.schedules set subject = 'overwritten by A'
where id = '10000000-0000-4000-8000-000000000002';
reset role;
select is(
  (select subject from public.schedules where id = '10000000-0000-4000-8000-000000000002'),
  'B schedule', 'user A cannot update user B schedule'
);
set local role service_role;
select is((select count(*) from public.schedules), 2::bigint, 'service role can read schedules for both users');
reset role;
set local role authenticated;
delete from public.schedules where id = '10000000-0000-4000-8000-000000000001';
select is(
  (select count(*) from public.schedules
    where id = '10000000-0000-4000-8000-000000000001'),
  0::bigint, 'user A can delete their own schedule and its email content'
);
select is((select count(*) from public.send_log where schedule_id = '10000000-0000-4000-8000-000000000001'), 0::bigint, 'deleting a schedule cascades to its send history');
reset role;

delete from auth.users where id = '00000000-0000-4000-8000-000000000002';
select is((select count(*) from public.gmail_connections where user_id = '00000000-0000-4000-8000-000000000002'), 0::bigint, 'deleting a user cascades to Gmail connections');
select is((select count(*) from public.schedules where user_id = '00000000-0000-4000-8000-000000000002'), 0::bigint, 'deleting a user cascades to schedules');
select is((select count(*) from public.send_log where user_id = '00000000-0000-4000-8000-000000000002'), 0::bigint, 'deleting a user cascades to send history');
select is((select count(*) from public.reconnect_email_outbox where user_id = '00000000-0000-4000-8000-000000000002'), 0::bigint, 'deleting a user cascades to reconnect email data');

-- Table grants. The list names any table that still grants anon something.
select is(
  (select coalesce(array_agg(c.relname::text order by c.relname), '{}')
    from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
      and has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')),
  '{}'::text[], 'anon has no privileges on any public table'
);
set local role anon;
select throws_ok($$select id from public.gmail_connections$$, '42501', null, 'anon is refused Gmail connections, not shown zero rows');
select throws_ok($$select id from public.schedules$$, '42501', null, 'anon is refused schedules, not shown zero rows');
select throws_ok($$select id from public.send_log$$, '42501', null, 'anon is refused send history, not shown zero rows');
reset role;
select ok(has_table_privilege('service_role', 'public.gmail_connections', 'DELETE'), 'service_role can still delete a Gmail connection');

select has_index('public', 'send_log', 'send_log_attempted_at_idx', array['attempted_at'], 'send_log is indexed by attempt time');
select has_index('public', 'send_log', 'send_log_user_id_idx', array['user_id'], 'send_log is indexed by user');
select has_index('public', 'schedules', 'schedules_user_id_idx', array['user_id'], 'schedules are indexed by user');
select has_index('public', 'reconnect_email_outbox', 'reconnect_email_outbox_user_id_idx', array['user_id'], 'reconnect notices are indexed by user');

-- Daily pruning.
select ok(not has_function_privilege('anon', 'public.prune_operational_tables()', 'EXECUTE'), 'anon cannot prune');
select ok(not has_function_privilege('authenticated', 'public.prune_operational_tables()', 'EXECUTE'), 'authenticated cannot prune');
select ok(has_function_privilege('service_role', 'public.prune_operational_tables()', 'EXECUTE'), 'service_role can prune');
select is(
  (select count(*) from cron.job
    where jobname = 'recurmail-prune-operational-tables' and schedule = '53 3 * * *'
      and command ilike '%public.prune_operational_tables()%' and active),
  1::bigint, 'pruning runs daily'
);

insert into public.sender_heartbeats (
  id, started_at, finished_at, claimed_count, sent_count, failed_count, deferred_count
) values
  ('30000000-0000-4000-8000-000000000001', now() - interval '31 days', now() - interval '31 days', 1, 1, 0, 0),
  ('30000000-0000-4000-8000-000000000002', now() - interval '29 days', now() - interval '29 days', 1, 1, 0, 0);
insert into public.reconnect_email_outbox (
  id, user_id, recipient, reconnect_url, status, created_at, claimed_at, delivered_at
)
select n.id::uuid, '00000000-0000-4000-8000-000000000001', 'a@example.test', 'https://app.test/reconnect',
  n.status, now() - n.created, now() - n.claimed, now() - n.delivered
from (values
  ('50000000-0000-4000-8000-000000000001', 'sent', interval '32 days', null::interval, interval '31 days'),
  ('50000000-0000-4000-8000-000000000002', 'failed', interval '31 days', null, null),
  ('50000000-0000-4000-8000-000000000003', 'sent', interval '32 days', null, interval '29 days'),
  ('50000000-0000-4000-8000-000000000004', 'failed', interval '29 days', null, null),
  ('50000000-0000-4000-8000-000000000005', 'queued', interval '31 days', null, null),
  ('50000000-0000-4000-8000-000000000006', 'sending', interval '31 days', interval '31 days', null)
) as n (id, status, created, claimed, delivered);
insert into public.schedules (id, user_id, subject, body_text, rrule, timezone, next_send_at)
values ('10000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001', 'Old history', 'body', 'FREQ=DAILY', 'UTC', now());
insert into public.send_log (schedule_id, user_id, scheduled_for, attempted_at, status)
values ('10000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001', now() - interval '400 days', now() - interval '400 days', 'sent');

set local role service_role;
select lives_ok($$select public.prune_operational_tables()$$, 'service_role prunes');
reset role;
select is(
  (select array_agg(id::text) from public.sender_heartbeats
    where id in ('30000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002')),
  array['30000000-0000-4000-8000-000000000002'], 'only heartbeats older than 30 days are pruned'
);
select is(
  (select array_agg(right(id::text, 1) order by id) from public.reconnect_email_outbox
    where user_id = '00000000-0000-4000-8000-000000000001'),
  array['3', '4', '5', '6'], 'old sent and failed notices are pruned; recent, queued and sending ones stay'
);
select is((select count(*) from public.send_log where schedule_id = '10000000-0000-4000-8000-000000000003'), 1::bigint, 'send history is never pruned');

select * from finish();
rollback;
