-- Adds per-source downstream retention metrics (connected Gmail accounts,
-- active schedules, and 30-day retained users) to get_analytics_summary so
-- /admin can attribute real recurring-send retention back to first_source.

create or replace function public.get_analytics_summary(p_days integer default 30)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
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

revoke all on function public.get_analytics_summary(integer) from public, anon, authenticated;
grant execute on function public.get_analytics_summary(integer) to service_role;
