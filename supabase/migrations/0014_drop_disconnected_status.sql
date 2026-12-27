-- Disconnecting a Gmail account deletes its row, so nothing writes the
-- 'disconnected' status. Remove it from the values the column accepts.

-- Stop if a row holds it anyway: what to do with that account is a decision
-- for a person, not for this migration.
do $$
begin
  if exists (select 1 from public.gmail_connections where status = 'disconnected') then
    raise exception 'gmail_connections has rows with status ''disconnected''; resolve them before applying 0014'
      using errcode = 'check_violation';
  end if;
end;
$$;

-- 0001 declared the check inline, so Postgres named it. One statement, so the
-- column is never without a check.
alter table public.gmail_connections
  drop constraint gmail_connections_status_check,
  add constraint gmail_connections_status_check
    check (status in ('connected', 'needs_reconnect'));
