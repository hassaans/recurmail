-- GENERATED FILE. DO NOT EDIT BY HAND.
--
-- Snapshot of the final `public` schema after migrations 0001 to 0016. Read it
-- to find the current definition of a table or function. Schema changes go in a
-- new file in supabase/migrations, which stays the source of truth.
--
-- Not included; see the migrations:
--   - Grants and revokes. The functions here look open to every role, but the
--     migrations revoke them from public, anon and authenticated.
--   - pg_cron jobs, extensions, and anything outside `public`.
--
-- To regenerate, apply every migration to an empty Supabase Postgres 17
-- database, run this, and put this header back with the new range. The filter
-- drops psql guard lines whose token changes on every dump.
--   pg_dump --schema-only --schema=public --no-owner --no-privileges |
--     grep -vE '^\\(un)?restrict ' | cat -s

--
-- PostgreSQL database dump
--

-- Dumped from database version 17.11
-- Dumped by pg_dump version 17.11

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA public;

--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';

--
-- Name: claim_due_schedules(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_due_schedules(p_limit integer DEFAULT 50) RETURNS TABLE(schedule_id uuid, user_id uuid, scheduled_for timestamp with time zone, subject text, body_text text, body_html text, "to" text[], cc text[], bcc text[], rrule text, timezone text, encrypted_refresh_token text, google_email text, gmail_connection_id uuid, claim_id uuid)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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

--
-- Name: claim_reconnect_email_outbox(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_reconnect_email_outbox(p_limit integer DEFAULT 20) RETURNS TABLE(id uuid, recipient text, reconnect_url text, attempts integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
begin
  update public.reconnect_email_outbox as stale
  set status = case when stale.attempts >= 3 then 'failed' else 'queued' end,
      claimed_at = null
  where stale.status = 'sending'
    and stale.claimed_at < now() - interval '10 minutes';

  return query
  with due as (
    select o.id
    from public.reconnect_email_outbox o
    where o.status = 'queued' and o.attempts < 3
    order by o.created_at, o.id
    for update skip locked
    limit greatest(0, least(coalesce(p_limit, 20), 20))
  )
  update public.reconnect_email_outbox o
  set status = 'sending', attempts = o.attempts + 1, claimed_at = now()
  from due
  where o.id = due.id
  returning o.id, o.recipient, o.reconnect_url, o.attempts;
end;
$$;

--
-- Name: claim_test_send(uuid, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_test_send(p_user_id uuid, p_limit integer, p_window_seconds integer) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_window interval := make_interval(secs => p_window_seconds);
  v_count integer;
  v_oldest timestamptz;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('test_sends'), hashtext(p_user_id::text));
  delete from public.test_sends
   where user_id = p_user_id
     and sent_at < now() - v_window;
  select count(*), min(sent_at)
    into v_count, v_oldest
    from public.test_sends
   where user_id = p_user_id
     and sent_at >= now() - v_window;
  if v_count >= p_limit then
    return jsonb_build_object(
      'allowed', false,
      'oldest_sent_at', to_char(v_oldest at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    );
  end if;
  insert into public.test_sends (user_id) values (p_user_id) returning id into v_id;
  return jsonb_build_object('allowed', true, 'id', v_id);
end;
$$;

--
-- Name: complete_due_schedule(uuid, timestamp with time zone, text, timestamp with time zone, text, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_due_schedule(p_schedule_id uuid, p_scheduled_for timestamp with time zone, p_status text, p_next_send_at timestamp with time zone, p_message_id text DEFAULT NULL::text, p_error_code text DEFAULT NULL::text, p_claim_id uuid DEFAULT NULL::uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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

--
-- Name: enforce_gmail_connection_cap(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_gmail_connection_cap() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
begin
  perform pg_advisory_xact_lock(hashtext('gmail_connections_cap'), hashtext(new.user_id::text));
  if (select count(*) from public.gmail_connections where user_id = new.user_id) >= 10 then
    raise exception 'A user can connect at most 10 Gmail accounts'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

--
-- Name: get_admin_metrics(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_admin_metrics() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with send_counts as (
    select
      count(*) filter (where sl.status = 'failed' and sl.attempted_at >= now() - interval '1 hour')::integer as failed_last_hour,
      count(*) filter (where sl.status in ('sent', 'failed') and sl.attempted_at >= now() - interval '1 hour')::integer as attempted_last_hour,
      count(*) filter (where sl.status = 'sent' and sl.attempted_at >= now() - interval '24 hours')::integer as sends_last_24_hours
    from public.send_log sl
    where sl.attempted_at >= now() - interval '24 hours'
  )
  select jsonb_build_object(
    'signed_up_users', (select count(*)::integer from auth.users),
    'connected_gmail_accounts', (select count(*)::integer from public.gmail_connections where status = 'connected'),
    'active_schedules', (select count(*)::integer from public.schedules where status = 'active'),
    'sends_last_24_hours', send_counts.sends_last_24_hours,
    'kept_sending_30_days', (
      select count(distinct s.user_id)::integer
      from public.schedules s
      where s.created_at <= now() - interval '30 days'
        and s.status = 'active'
        and exists (
          select 1 from public.send_log sl
          where sl.schedule_id = s.id
            and sl.status = 'sent'
            and sl.attempted_at >= now() - interval '7 days'
        )
    ),
    'failed_last_hour', send_counts.failed_last_hour,
    'attempted_last_hour', send_counts.attempted_last_hour,
    'failure_rate_last_hour', case
      when send_counts.attempted_last_hour = 0 then 0
      else round(send_counts.failed_last_hour::numeric / send_counts.attempted_last_hour::numeric, 4)
    end
  )
  from send_counts;
$$;

--
-- Name: get_analytics_summary(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_analytics_summary(p_days integer DEFAULT 30) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with bounds as (
    select now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 3660))) as since
  ),
  events as (
    select e.event, e.anonymous_id, e.user_id, e.path, e.referrer_host, e.source, e.occurred_at
    from public.analytics_events e, bounds
    where e.occurred_at >= bounds.since and not e.is_bot
  ),
  people as (
    select event, coalesce(anonymous_id::text, user_id::text) as person, occurred_at
    from events
    where anonymous_id is not null or user_id is not null
  ),
  step_page_view as (
    select person, min(occurred_at) as reached_at
    from people
    where event = 'page_view'
    group by person
  ),
  step_signup_started as (
    select p.person, min(p.occurred_at) as reached_at
    from people p
    join step_page_view s on s.person = p.person and p.occurred_at >= s.reached_at
    where p.event = 'signup_started'
    group by p.person
  ),
  step_signup_completed as (
    select p.person, min(p.occurred_at) as reached_at
    from people p
    join step_signup_started s on s.person = p.person and p.occurred_at >= s.reached_at
    where p.event = 'signup_completed'
    group by p.person
  ),
  step_gmail_connected as (
    select p.person, min(p.occurred_at) as reached_at
    from people p
    join step_signup_completed s on s.person = p.person and p.occurred_at >= s.reached_at
    where p.event = 'gmail_connected'
    group by p.person
  ),
  step_schedule_created as (
    select p.person, min(p.occurred_at) as reached_at
    from people p
    join step_gmail_connected s on s.person = p.person and p.occurred_at >= s.reached_at
    where p.event = 'schedule_created'
    group by p.person
  ),
  first_views as (
    select distinct on (anonymous_id) anonymous_id, path
    from events
    where event = 'page_view' and anonymous_id is not null
    order by anonymous_id, occurred_at, path
  ),
  first_touches as (
    select distinct on (e.anonymous_id) e.anonymous_id, coalesce(e.source, 'direct') as source
    from public.analytics_events e
    join first_views v on v.anonymous_id = e.anonymous_id
    where e.event = 'page_view' and not e.is_bot
    order by e.anonymous_id, e.occurred_at, e.path
  ),
  signups as (
    select a.user_id, a.anonymous_id, a.first_source
    from public.user_attribution a, bounds
    where a.signed_up_at >= bounds.since
  ),
  touch_counts as (
    select t.source,
      count(*)::integer as visitors,
      count(*) filter (where exists (select 1 from signups s where s.anonymous_id = t.anonymous_id))::integer as signups
    from first_touches t
    group by t.source
  ),
  sources as (
    select source, visitors, signups
    from touch_counts
    order by visitors desc, signups desc, source
    limit 25
  ),
  source_retention as (
    select
      s.first_source as source,
      count(distinct s.user_id)::integer as signups,
      count(distinct s.user_id) filter (
        where exists (
          select 1 from public.gmail_connections gc
          where gc.user_id = s.user_id and gc.status = 'connected'
        )
      )::integer as gmail_connected,
      count(distinct s.user_id) filter (
        where exists (
          select 1 from public.schedules sc
          where sc.user_id = s.user_id and sc.status = 'active'
        )
      )::integer as active_schedules,
      count(distinct s.user_id) filter (
        where exists (
          select 1 from public.schedules sc
          where sc.user_id = s.user_id
            and sc.created_at <= now() - interval '30 days'
            and sc.status = 'active'
            and exists (
              select 1 from public.send_log sl
              where sl.schedule_id = sc.id
                and sl.status = 'sent'
                and sl.attempted_at >= now() - interval '7 days'
            )
        )
      )::integer as kept_sending_30_days
    from signups s
    group by s.first_source
    order by count(distinct s.user_id) desc, s.first_source
    limit 25
  ),
  landing_paths as (
    select path, count(*)::integer as visitors
    from first_views
    where path is not null
    group by path
    order by count(*) desc, path
    limit 10
  ),
  referrers as (
    select referrer_host as host, count(distinct anonymous_id)::integer as visitors
    from events
    where event = 'page_view' and referrer_host is not null and anonymous_id is not null
    group by referrer_host
    order by count(distinct anonymous_id) desc, referrer_host
    limit 10
  ),
  event_counts as (
    select event, count(*)::integer as count
    from events
    group by event
    order by count(*) desc, event
    limit 50
  )
  select jsonb_build_object(
    'days', greatest(1, least(coalesce(p_days, 30), 3660)),
    'visitors', (select count(*)::integer from first_views),
    'signups', (select count(*)::integer from signups),
    'funnel', jsonb_build_object(
      'page_view', (select count(*)::integer from step_page_view),
      'signup_started', (select count(*)::integer from step_signup_started),
      'signup_completed', (select count(*)::integer from step_signup_completed),
      'gmail_connected', (select count(*)::integer from step_gmail_connected),
      'schedule_created', (select count(*)::integer from step_schedule_created)
    ),
    'sources', coalesce((select jsonb_agg(jsonb_build_object('source', source, 'visitors', visitors, 'signups', signups) order by visitors desc, signups desc, source) from sources), '[]'::jsonb),
    'source_retention', coalesce((select jsonb_agg(jsonb_build_object('source', source, 'signups', signups, 'gmail_connected', gmail_connected, 'active_schedules', active_schedules, 'kept_sending_30_days', kept_sending_30_days) order by signups desc, source) from source_retention), '[]'::jsonb),
    'landing_paths', coalesce((select jsonb_agg(jsonb_build_object('path', path, 'visitors', visitors) order by visitors desc, path) from landing_paths), '[]'::jsonb),
    'referrers', coalesce((select jsonb_agg(jsonb_build_object('host', host, 'visitors', visitors) order by visitors desc, host) from referrers), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('event', event, 'count', count) order by count desc, event) from event_counts), '[]'::jsonb)
  );
$$;

--
-- Name: mark_gmail_reconnect_needed(uuid, uuid, uuid, timestamp with time zone, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_gmail_reconnect_needed(p_schedule_id uuid, p_user_id uuid, p_connection_id uuid, p_scheduled_for timestamp with time zone, p_recipient text, p_reconnect_url text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  connection_changed integer;
begin
  update public.gmail_connections set status = 'needs_reconnect'
    where id = p_connection_id and user_id = p_user_id and status = 'connected';
  get diagnostics connection_changed = row_count;
  update public.schedules set status = 'paused', updated_at = now()
    where gmail_connection_id = p_connection_id and user_id = p_user_id
      and status in ('active', 'sending');
  insert into public.send_log (schedule_id, user_id, scheduled_for, attempted_at, status, error_code)
  values (p_schedule_id, p_user_id, p_scheduled_for, now(), 'failed', 'invalid_grant');
  if connection_changed > 0 then
    insert into public.reconnect_email_outbox (user_id, recipient, reconnect_url)
    values (p_user_id, p_recipient, p_reconnect_url);
  end if;
end;
$$;

--
-- Name: mark_reconnect_email_failed(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_reconnect_email_failed(p_notice_id uuid, p_error_code text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
begin
  if p_error_code !~ '^(resend_http_[0-9]{3}|resend_network_error)$' then
    raise exception 'invalid reconnect notice error code';
  end if;
  update public.reconnect_email_outbox
  set status = case when attempts >= 3 then 'failed' else 'queued' end,
      last_error = p_error_code, claimed_at = null
  where id = p_notice_id and status = 'sending';
  if not found then raise exception 'notice is not claimed'; end if;
end;
$_$;

--
-- Name: mark_reconnect_email_sent(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_reconnect_email_sent(p_notice_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
begin
  update public.reconnect_email_outbox
  set status = 'sent', delivered_at = now(), claimed_at = null, last_error = null
  where id = p_notice_id and status = 'sending';
  if not found then raise exception 'notice is not claimed'; end if;
end;
$$;

--
-- Name: mark_test_send_reconnect_needed(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_test_send_reconnect_needed(p_user_id uuid, p_connection_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
begin
  update public.gmail_connections set status = 'needs_reconnect'
    where id = p_connection_id and user_id = p_user_id and status = 'connected';
  update public.schedules set status = 'paused', updated_at = now()
    where gmail_connection_id = p_connection_id and user_id = p_user_id
      and status in ('active', 'sending');
end;
$$;

--
-- Name: pause_schedule_without_sender(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.pause_schedule_without_sender() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
begin
  if new.gmail_connection_id is null
    and old.gmail_connection_id is not null
    and new.status in ('active', 'sending') then
    new.status := 'paused';
    new.updated_at := now();
  end if;
  return new;
end;
$$;

--
-- Name: prune_operational_tables(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prune_operational_tables() RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  delete from public.sender_heartbeats
  where finished_at < now() - interval '30 days';

  delete from public.reconnect_email_outbox
  where status in ('sent', 'failed')
    and coalesce(delivered_at, created_at) < now() - interval '30 days';
$$;

--
-- Name: reclaim_stale_sending(interval); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reclaim_stale_sending(p_older_than interval DEFAULT '00:10:00'::interval) RETURNS TABLE(schedule_id uuid, user_id uuid, scheduled_for timestamp with time zone, subject text, body_text text, body_html text, "to" text[], cc text[], bcc text[], rrule text, timezone text, encrypted_refresh_token text, google_email text, gmail_connection_id uuid, claim_id uuid)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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

--
-- Name: record_client_event(jsonb, integer, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_client_event(p_event jsonb, p_window_seconds integer, p_max_events integer, p_max_browsers integer) RETURNS boolean
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  v_row public.analytics_events := jsonb_populate_record(null::public.analytics_events, p_event);
  v_since timestamptz := now() - make_interval(secs => p_window_seconds);
  v_events integer;
  v_browsers integer;
  v_known boolean;
begin
  if v_row.ip_address is not null then
    perform pg_advisory_xact_lock(hashtext('analytics_events'), hashtext(host(v_row.ip_address)));
    select count(*), count(distinct anonymous_id), coalesce(bool_or(anonymous_id = v_row.anonymous_id), false)
      into v_events, v_browsers, v_known
      from public.analytics_events
     where ip_address = v_row.ip_address
       and occurred_at >= v_since;
    if v_events >= p_max_events then
      return false;
    end if;
    if v_row.anonymous_id is not null and not v_known and v_browsers >= p_max_browsers then
      return false;
    end if;
  elsif v_row.anonymous_id is not null then
    perform pg_advisory_xact_lock(hashtext('analytics_events'), hashtext(v_row.anonymous_id::text));
    select count(*)
      into v_events
      from public.analytics_events
     where anonymous_id = v_row.anonymous_id
       and occurred_at >= v_since;
    if v_events >= p_max_events then
      return false;
    end if;
  else
    return false;
  end if;
  insert into public.analytics_events (
    event, anonymous_id, session_id, user_id, user_email, path, referrer_host, source,
    utm_source, utm_medium, utm_campaign, utm_term, utm_content, device,
    country, region, city, ip_address, user_agent, accept_language, is_bot, properties
  ) values (
    v_row.event, v_row.anonymous_id, v_row.session_id, v_row.user_id, v_row.user_email, v_row.path,
    v_row.referrer_host, v_row.source, v_row.utm_source, v_row.utm_medium, v_row.utm_campaign,
    v_row.utm_term, v_row.utm_content, v_row.device, v_row.country, v_row.region, v_row.city,
    v_row.ip_address, v_row.user_agent, v_row.accept_language, coalesce(v_row.is_bot, false),
    coalesce(v_row.properties, '{}'::jsonb)
  );
  return true;
end;
$$;

--
-- Name: record_sender_failure(uuid, timestamp with time zone, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_sender_failure(p_schedule_id uuid, p_scheduled_for timestamp with time zone, p_error_code text, p_claim_id uuid DEFAULT NULL::uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: analytics_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.analytics_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    event text NOT NULL,
    anonymous_id uuid,
    session_id uuid,
    user_id uuid,
    user_email text,
    path text,
    referrer_host text,
    source text,
    utm_source text,
    utm_medium text,
    utm_campaign text,
    utm_term text,
    utm_content text,
    device text,
    country text,
    region text,
    city text,
    ip_address inet,
    user_agent text,
    accept_language text,
    is_bot boolean DEFAULT false NOT NULL,
    properties jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT analytics_events_accept_language_check CHECK ((char_length(accept_language) <= 255)),
    CONSTRAINT analytics_events_city_check CHECK ((char_length(city) <= 255)),
    CONSTRAINT analytics_events_country_check CHECK ((country ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT analytics_events_device_check CHECK ((device = ANY (ARRAY['mobile'::text, 'tablet'::text, 'desktop'::text]))),
    CONSTRAINT analytics_events_event_check CHECK ((event ~ '^[a-z][a-z0-9_]{1,47}$'::text)),
    CONSTRAINT analytics_events_path_check CHECK ((char_length(path) <= 512)),
    CONSTRAINT analytics_events_properties_check CHECK (((jsonb_typeof(properties) = 'object'::text) AND (pg_column_size(properties) <= 2048))),
    CONSTRAINT analytics_events_referrer_host_check CHECK ((char_length(referrer_host) <= 255)),
    CONSTRAINT analytics_events_region_check CHECK ((char_length(region) <= 255)),
    CONSTRAINT analytics_events_source_check CHECK ((char_length(source) <= 64)),
    CONSTRAINT analytics_events_user_agent_check CHECK ((char_length(user_agent) <= 1024)),
    CONSTRAINT analytics_events_user_email_check CHECK ((char_length(user_email) <= 320)),
    CONSTRAINT analytics_events_utm_campaign_check CHECK ((char_length(utm_campaign) <= 255)),
    CONSTRAINT analytics_events_utm_content_check CHECK ((char_length(utm_content) <= 255)),
    CONSTRAINT analytics_events_utm_medium_check CHECK ((char_length(utm_medium) <= 255)),
    CONSTRAINT analytics_events_utm_source_check CHECK ((char_length(utm_source) <= 255)),
    CONSTRAINT analytics_events_utm_term_check CHECK ((char_length(utm_term) <= 255))
);

--
-- Name: gmail_connections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gmail_connections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    google_email text NOT NULL,
    is_workspace boolean DEFAULT false NOT NULL,
    encrypted_refresh_token text NOT NULL,
    status text DEFAULT 'connected'::text NOT NULL,
    connected_at timestamp with time zone DEFAULT now() NOT NULL,
    google_sub text,
    CONSTRAINT gmail_connections_google_sub_check CHECK (((google_sub IS NULL) OR ((length(google_sub) >= 1) AND (length(google_sub) <= 255)))),
    CONSTRAINT gmail_connections_status_check CHECK ((status = ANY (ARRAY['connected'::text, 'needs_reconnect'::text])))
);

--
-- Name: reconnect_email_outbox; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reconnect_email_outbox (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    recipient text NOT NULL,
    reconnect_url text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    delivered_at timestamp with time zone,
    last_error text,
    attempts integer DEFAULT 0 NOT NULL,
    claimed_at timestamp with time zone,
    CONSTRAINT reconnect_email_outbox_attempts_check CHECK (((attempts >= 0) AND (attempts <= 3))),
    CONSTRAINT reconnect_email_outbox_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'sending'::text, 'sent'::text, 'failed'::text])))
);

--
-- Name: schedules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.schedules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    subject text NOT NULL,
    body_text text NOT NULL,
    body_html text,
    "to" text[] DEFAULT '{}'::text[] NOT NULL,
    cc text[] DEFAULT '{}'::text[] NOT NULL,
    bcc text[] DEFAULT '{}'::text[] NOT NULL,
    rrule text NOT NULL,
    timezone text NOT NULL,
    next_send_at timestamp with time zone NOT NULL,
    status text DEFAULT 'paused'::text NOT NULL,
    source text DEFAULT 'web'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    gmail_connection_id uuid,
    claim_id uuid,
    CONSTRAINT schedules_sender_required_check CHECK (((status = 'paused'::text) OR (gmail_connection_id IS NOT NULL))),
    CONSTRAINT schedules_source_check CHECK ((source = ANY (ARRAY['web'::text, 'api'::text, 'cli'::text, 'mcp'::text]))),
    CONSTRAINT schedules_status_check CHECK ((status = ANY (ARRAY['active'::text, 'paused'::text, 'sending'::text])))
);

--
-- Name: send_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.send_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    schedule_id uuid NOT NULL,
    user_id uuid NOT NULL,
    scheduled_for timestamp with time zone NOT NULL,
    attempted_at timestamp with time zone DEFAULT now() NOT NULL,
    status text NOT NULL,
    gmail_message_id text,
    error_code text,
    claim_id uuid,
    CONSTRAINT send_log_status_check CHECK ((status = ANY (ARRAY['sent'::text, 'failed'::text, 'skipped'::text, 'deferred'::text])))
);

--
-- Name: sender_heartbeats; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sender_heartbeats (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    started_at timestamp with time zone NOT NULL,
    finished_at timestamp with time zone NOT NULL,
    claimed_count integer NOT NULL,
    sent_count integer NOT NULL,
    failed_count integer NOT NULL,
    deferred_count integer NOT NULL,
    notices_sent integer DEFAULT 0 NOT NULL,
    notices_failed integer DEFAULT 0 NOT NULL,
    failure_rate_last_hour numeric,
    failed_last_hour integer,
    attempted_last_hour integer,
    CONSTRAINT sender_heartbeats_attempted_last_hour_check CHECK ((attempted_last_hour >= 0)),
    CONSTRAINT sender_heartbeats_claimed_count_check CHECK ((claimed_count >= 0)),
    CONSTRAINT sender_heartbeats_deferred_count_check CHECK ((deferred_count >= 0)),
    CONSTRAINT sender_heartbeats_failed_count_check CHECK ((failed_count >= 0)),
    CONSTRAINT sender_heartbeats_failed_last_hour_check CHECK ((failed_last_hour >= 0)),
    CONSTRAINT sender_heartbeats_failure_rate_last_hour_check CHECK (((failure_rate_last_hour >= (0)::numeric) AND (failure_rate_last_hour <= (1)::numeric))),
    CONSTRAINT sender_heartbeats_notices_failed_check CHECK ((notices_failed >= 0)),
    CONSTRAINT sender_heartbeats_notices_sent_check CHECK ((notices_sent >= 0)),
    CONSTRAINT sender_heartbeats_sent_count_check CHECK ((sent_count >= 0))
);

--
-- Name: test_sends; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.test_sends (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: user_attribution; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_attribution (
    user_id uuid NOT NULL,
    anonymous_id uuid,
    user_email text,
    signup_ip inet,
    signup_user_agent text,
    first_source text DEFAULT 'direct'::text NOT NULL,
    first_referrer_host text,
    first_utm_source text,
    first_utm_medium text,
    first_utm_campaign text,
    first_utm_term text,
    first_utm_content text,
    first_landing_path text,
    first_seen_at timestamp with time zone,
    signed_up_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT user_attribution_first_landing_path_check CHECK ((char_length(first_landing_path) <= 512)),
    CONSTRAINT user_attribution_first_referrer_host_check CHECK ((char_length(first_referrer_host) <= 255)),
    CONSTRAINT user_attribution_first_source_check CHECK ((char_length(first_source) <= 64)),
    CONSTRAINT user_attribution_first_utm_campaign_check CHECK ((char_length(first_utm_campaign) <= 255)),
    CONSTRAINT user_attribution_first_utm_content_check CHECK ((char_length(first_utm_content) <= 255)),
    CONSTRAINT user_attribution_first_utm_medium_check CHECK ((char_length(first_utm_medium) <= 255)),
    CONSTRAINT user_attribution_first_utm_source_check CHECK ((char_length(first_utm_source) <= 255)),
    CONSTRAINT user_attribution_first_utm_term_check CHECK ((char_length(first_utm_term) <= 255)),
    CONSTRAINT user_attribution_signup_user_agent_check CHECK ((char_length(signup_user_agent) <= 1024)),
    CONSTRAINT user_attribution_user_email_check CHECK ((char_length(user_email) <= 320))
);

--
-- Name: analytics_events analytics_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.analytics_events
    ADD CONSTRAINT analytics_events_pkey PRIMARY KEY (id);

--
-- Name: gmail_connections gmail_connections_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gmail_connections
    ADD CONSTRAINT gmail_connections_id_user_id_key UNIQUE (id, user_id);

--
-- Name: gmail_connections gmail_connections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gmail_connections
    ADD CONSTRAINT gmail_connections_pkey PRIMARY KEY (id);

--
-- Name: reconnect_email_outbox reconnect_email_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reconnect_email_outbox
    ADD CONSTRAINT reconnect_email_outbox_pkey PRIMARY KEY (id);

--
-- Name: schedules schedules_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schedules
    ADD CONSTRAINT schedules_id_user_id_key UNIQUE (id, user_id);

--
-- Name: schedules schedules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schedules
    ADD CONSTRAINT schedules_pkey PRIMARY KEY (id);

--
-- Name: send_log send_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.send_log
    ADD CONSTRAINT send_log_pkey PRIMARY KEY (id);

--
-- Name: sender_heartbeats sender_heartbeats_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sender_heartbeats
    ADD CONSTRAINT sender_heartbeats_pkey PRIMARY KEY (id);

--
-- Name: test_sends test_sends_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.test_sends
    ADD CONSTRAINT test_sends_pkey PRIMARY KEY (id);

--
-- Name: user_attribution user_attribution_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_attribution
    ADD CONSTRAINT user_attribution_pkey PRIMARY KEY (user_id);

--
-- Name: analytics_events_anonymous_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX analytics_events_anonymous_id_idx ON public.analytics_events USING btree (anonymous_id);

--
-- Name: analytics_events_event_occurred_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX analytics_events_event_occurred_at_idx ON public.analytics_events USING btree (event, occurred_at);

--
-- Name: analytics_events_ip_address_occurred_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX analytics_events_ip_address_occurred_at_idx ON public.analytics_events USING btree (ip_address, occurred_at);

--
-- Name: analytics_events_occurred_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX analytics_events_occurred_at_idx ON public.analytics_events USING btree (occurred_at);

--
-- Name: analytics_events_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX analytics_events_user_id_idx ON public.analytics_events USING btree (user_id);

--
-- Name: gmail_connections_user_id_google_sub_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX gmail_connections_user_id_google_sub_key ON public.gmail_connections USING btree (user_id, google_sub) WHERE (google_sub IS NOT NULL);

--
-- Name: gmail_connections_user_id_lower_email_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX gmail_connections_user_id_lower_email_key ON public.gmail_connections USING btree (user_id, lower(google_email));

--
-- Name: reconnect_email_outbox_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX reconnect_email_outbox_user_id_idx ON public.reconnect_email_outbox USING btree (user_id);

--
-- Name: schedules_gmail_connection_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX schedules_gmail_connection_id_idx ON public.schedules USING btree (gmail_connection_id);

--
-- Name: schedules_status_next_send_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX schedules_status_next_send_at_idx ON public.schedules USING btree (status, next_send_at);

--
-- Name: schedules_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX schedules_user_id_idx ON public.schedules USING btree (user_id);

--
-- Name: send_log_attempted_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX send_log_attempted_at_idx ON public.send_log USING btree (attempted_at);

--
-- Name: send_log_claim_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX send_log_claim_id_key ON public.send_log USING btree (claim_id) WHERE (claim_id IS NOT NULL);

--
-- Name: send_log_schedule_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX send_log_schedule_id_idx ON public.send_log USING btree (schedule_id);

--
-- Name: send_log_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX send_log_user_id_idx ON public.send_log USING btree (user_id);

--
-- Name: test_sends_user_id_sent_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX test_sends_user_id_sent_at_idx ON public.test_sends USING btree (user_id, sent_at);

--
-- Name: user_attribution_signed_up_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX user_attribution_signed_up_at_idx ON public.user_attribution USING btree (signed_up_at);

--
-- Name: gmail_connections gmail_connections_cap; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER gmail_connections_cap BEFORE INSERT ON public.gmail_connections FOR EACH ROW EXECUTE FUNCTION public.enforce_gmail_connection_cap();

--
-- Name: schedules schedules_pause_without_sender; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER schedules_pause_without_sender BEFORE UPDATE OF gmail_connection_id ON public.schedules FOR EACH ROW EXECUTE FUNCTION public.pause_schedule_without_sender();

--
-- Name: analytics_events analytics_events_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.analytics_events
    ADD CONSTRAINT analytics_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

--
-- Name: gmail_connections gmail_connections_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gmail_connections
    ADD CONSTRAINT gmail_connections_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: reconnect_email_outbox reconnect_email_outbox_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reconnect_email_outbox
    ADD CONSTRAINT reconnect_email_outbox_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: schedules schedules_gmail_connection_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schedules
    ADD CONSTRAINT schedules_gmail_connection_id_fkey FOREIGN KEY (gmail_connection_id, user_id) REFERENCES public.gmail_connections(id, user_id) ON DELETE SET NULL (gmail_connection_id);

--
-- Name: schedules schedules_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schedules
    ADD CONSTRAINT schedules_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: send_log send_log_schedule_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.send_log
    ADD CONSTRAINT send_log_schedule_id_user_id_fkey FOREIGN KEY (schedule_id, user_id) REFERENCES public.schedules(id, user_id) ON DELETE CASCADE;

--
-- Name: send_log send_log_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.send_log
    ADD CONSTRAINT send_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: test_sends test_sends_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.test_sends
    ADD CONSTRAINT test_sends_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: user_attribution user_attribution_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_attribution
    ADD CONSTRAINT user_attribution_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: gmail_connections Users can manage their Gmail connections; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can manage their Gmail connections" ON public.gmail_connections TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

--
-- Name: schedules Users can manage their schedules; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can manage their schedules" ON public.schedules TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

--
-- Name: send_log Users can manage their send history; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can manage their send history" ON public.send_log TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

--
-- Name: analytics_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.analytics_events ENABLE ROW LEVEL SECURITY;

--
-- Name: gmail_connections; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.gmail_connections ENABLE ROW LEVEL SECURITY;

--
-- Name: reconnect_email_outbox; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.reconnect_email_outbox ENABLE ROW LEVEL SECURITY;

--
-- Name: schedules; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.schedules ENABLE ROW LEVEL SECURITY;

--
-- Name: send_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.send_log ENABLE ROW LEVEL SECURITY;

--
-- Name: sender_heartbeats; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sender_heartbeats ENABLE ROW LEVEL SECURITY;

--
-- Name: test_sends; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.test_sends ENABLE ROW LEVEL SECURITY;

--
-- Name: user_attribution; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_attribution ENABLE ROW LEVEL SECURITY;

--
-- PostgreSQL database dump complete
--
