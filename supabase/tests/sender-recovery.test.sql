create extension if not exists pgtap with schema extensions;

begin;
select plan(21);

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-000000000009', 'recovery@example.test', 'authenticated', 'authenticated');
insert into public.gmail_connections (id, user_id, google_email, encrypted_refresh_token, status)
values ('40000000-0000-4000-8000-000000000009', '00000000-0000-4000-8000-000000000009', 'recovery@example.test', 'ciphertext', 'connected');
insert into public.schedules (
  id, user_id, gmail_connection_id, subject, body_text, "to", rrule, timezone, next_send_at, status, updated_at
) values
  ('10000000-0000-4000-8000-000000000009', '00000000-0000-4000-8000-000000000009', '40000000-0000-4000-8000-000000000009', 'stale', 'body', array['stale@example.test'], 'FREQ=DAILY', 'UTC', now() - interval '20 minutes', 'sending', now() - interval '20 minutes'),
  ('10000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000009', '40000000-0000-4000-8000-000000000009', 'fresh', 'body', array['fresh@example.test'], 'FREQ=DAILY', 'UTC', now() - interval '2 minutes', 'sending', now() - interval '2 minutes'),
  ('10000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000009', '40000000-0000-4000-8000-000000000009', 'active', 'body', array['active@example.test'], 'FREQ=DAILY', 'UTC', now() - interval '20 minutes', 'active', now() - interval '20 minutes');

select public.record_sender_failure('10000000-0000-4000-8000-000000000009', now() - interval '20 minutes', 'post_send_store_failed');
select is((select count(*) from public.send_log where schedule_id = '10000000-0000-4000-8000-000000000009' and error_code = 'post_send_store_failed'), 1::bigint, 'post-send store failure is recorded');
select is((select status from public.schedules where id = '10000000-0000-4000-8000-000000000009'), 'sending', 'post-send failure log leaves the schedule for stale recovery');

create temporary table recovered on commit drop as
  select * from public.reclaim_stale_sending(interval '10 minutes');
select results_eq(
  'select schedule_id from recovered',
  $$values ('10000000-0000-4000-8000-000000000009'::uuid)$$,
  'reclaims only the stale sending schedule'
);
select is(
  (select claim_id from public.schedules where id = '10000000-0000-4000-8000-000000000009'),
  (select claim_id from recovered),
  'recovery stores the claim id it returns'
);
select isnt((select claim_id from recovered), null, 'recovery issues a claim id');
select is(
  (select count(*) from public.reclaim_stale_sending(interval '10 minutes')),
  0::bigint,
  'a second run cannot recover the same schedule straight away'
);
select is(
  (select count(*) from public.reclaim_stale_sending(interval '10 minutes') where schedule_id = '10000000-0000-4000-8000-000000000010'),
  0::bigint,
  'fresh sending schedule is not returned'
);
select is(
  (select count(*) from public.reclaim_stale_sending(interval '10 minutes') where schedule_id = '10000000-0000-4000-8000-000000000011'),
  0::bigint,
  'non-sending schedule is not returned'
);
select is((select status from public.schedules where id = '10000000-0000-4000-8000-000000000009'), 'sending', 'recovery leaves the schedule in sending');
select ok((select updated_at = now() from public.schedules where id = '10000000-0000-4000-8000-000000000009'), 'recovery restarts the 10 minutes before another run may take over');
select public.complete_due_schedule('10000000-0000-4000-8000-000000000009', scheduled_for, 'failed', now() + interval '1 day', null, 'claim_expired', claim_id) from recovered;
select results_eq(
  $$select error_code from public.send_log where schedule_id = '10000000-0000-4000-8000-000000000009'$$,
  $$values ('post_send_store_failed')$$,
  'an outcome that was already logged is not logged again as expired'
);
select results_eq(
  $$select status, next_send_at, claim_id from public.schedules where id = '10000000-0000-4000-8000-000000000009'$$,
  $$values ('active', now() + interval '1 day', null::uuid)$$,
  'recovery still advances the schedule'
);
select ok(not has_function_privilege('anon', 'public.reclaim_stale_sending(interval)', 'EXECUTE'), 'anon cannot reclaim sending schedules');
select ok(not has_function_privilege('authenticated', 'public.reclaim_stale_sending(interval)', 'EXECUTE'), 'authenticated cannot reclaim sending schedules');
select ok(has_function_privilege('service_role', 'public.reclaim_stale_sending(interval)', 'EXECUTE'), 'service_role can reclaim sending schedules');
select ok((select prosecdef from pg_proc where oid = 'public.reclaim_stale_sending(interval)'::regprocedure), 'recovery function runs as security definer');
select is(pg_get_function_result('public.reclaim_stale_sending(interval)'::regprocedure), pg_get_function_result('public.claim_due_schedules(integer)'::regprocedure), 'recovery returns the same schedule columns as claim');
select ok(position('for update' in lower(pg_get_functiondef('public.reclaim_stale_sending(interval)'::regprocedure))) > 0, 'recovery locks selected rows');
select ok(position('skip locked' in lower(pg_get_functiondef('public.reclaim_stale_sending(interval)'::regprocedure))) > 0, 'recovery skips rows claimed by another run');
select is((select count(*) from cron.job where jobname = 'recurmail-send-due-every-minute' and command ilike '%sender_cron_secret%'), 1::bigint, 'minute cron job reads the scheduler secret from Vault');
select is((select count(*) from cron.job where jobname = 'recurmail-daily-keepalive' and command ilike '%sender_cron_secret%'), 1::bigint, 'daily cron job reads the scheduler secret from Vault');

delete from auth.users where id = '00000000-0000-4000-8000-000000000009';
select * from finish(true);
commit;
