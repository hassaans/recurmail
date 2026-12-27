#!/usr/bin/env bash
# Checks that two overlapping claims never take the same row. The first claim
# stays uncommitted until the second has finished, so a second claim that waits
# for the first one's row locks times out instead of passing.
set -euo pipefail

container=supabase_db_recurmail
user_id=00000000-0000-4000-8000-000000000009
first_id=10000000-0000-4000-8000-000000000009
second_id=10000000-0000-4000-8000-000000000010
connection_id=40000000-0000-4000-8000-000000000009
first_notice=20000000-0000-4000-8000-000000000010
second_notice=20000000-0000-4000-8000-000000000011
work_dir=$(mktemp -d)
first_pid=

# If the first session dies, report its error instead of dying on SIGPIPE.
trap '' PIPE

run_psql() {
  docker exec -i -u postgres "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"
}

cleanup() {
  # Closing its input ends the first session and rolls back an open claim.
  exec 3>&-
  if [[ -n "$first_pid" ]]; then wait "$first_pid" 2>/dev/null || true; fi
  run_psql -c "delete from auth.users where id = '$user_id'" >/dev/null 2>&1 || true
  rm -rf "$work_dir"
}
trap cleanup EXIT

fail() {
  echo "$1" >&2
  if [[ -s "${2:-}" ]]; then cat "$2" >&2; fi
  exit 1
}

# verify_claims <label> <claim query> <table> <status of an unclaimed row>
verify_claims() {
  local label=$1 claim_query=$2 table=$3 unclaimed_status=$4
  local input="$work_dir/$label.in" output="$work_dir/$label.out"
  local first_error="$work_dir/$label.first.err" second_error="$work_dir/$label.second.err"
  local first_claim second_claim visible_status

  mkfifo "$input"
  run_psql -qAt <"$input" >"$output" 2>"$first_error" &
  first_pid=$!
  exec 3>"$input"
  printf 'begin;\nset role service_role;\n%s;\n' "$claim_query" >&3 ||
    fail "first $label claim could not start" "$first_error"
  for _ in $(seq 1 100); do
    if [[ -s "$output" ]]; then break; fi
    if ! kill -0 "$first_pid" 2>/dev/null; then fail "first $label claim failed" "$first_error"; fi
    sleep 0.05
  done
  first_claim=$(<"$output")
  if [[ -z "$first_claim" ]]; then fail "first $label claim returned nothing" "$first_error"; fi

  second_claim=$(run_psql -qAt -c "set statement_timeout = '5s'; set role service_role; $claim_query" 2>"$second_error") ||
    fail "second $label claim did not finish while the first was open" "$second_error"

  # Only an uncommitted claim still shows the old status to other sessions.
  visible_status=$(run_psql -qAt -c "select status from $table where id = '$first_claim'")
  if [[ "$visible_status" != "$unclaimed_status" ]]; then
    fail "first $label claim was not open during the second: status=$visible_status"
  fi
  if [[ -z "$second_claim" || "$first_claim" == "$second_claim" ]]; then
    fail "concurrent $label claims were not unique: first=$first_claim second=$second_claim"
  fi

  printf 'commit;\n' >&3 || fail "first $label claim could not commit" "$first_error"
  exec 3>&-
  wait "$first_pid" || fail "first $label claim failed" "$first_error"
  first_pid=
  printf 'Overlapping %s claims returned distinct ids: %s and %s\n' "$label" "$first_claim" "$second_claim"
}

run_psql <<SQL
insert into auth.users (id, email, aud, role)
values ('$user_id', 'sender-concurrency@example.test', 'authenticated', 'authenticated');
insert into public.gmail_connections (id, user_id, google_email, encrypted_refresh_token, status)
values ('$connection_id', '$user_id', 'sender-concurrency@example.test', 'ciphertext', 'connected');
insert into public.schedules (
  id, user_id, gmail_connection_id, subject, body_text, "to", rrule, timezone, next_send_at, status
) values
  ('$first_id', '$user_id', '$connection_id', 'first', 'body', array['first@example.test'], 'FREQ=DAILY', 'UTC', now() - interval '1 minute', 'active'),
  ('$second_id', '$user_id', '$connection_id', 'second', 'body', array['second@example.test'], 'FREQ=DAILY', 'UTC', now() - interval '1 minute', 'active');
insert into public.reconnect_email_outbox (id, user_id, recipient, reconnect_url)
values
  ('$first_notice', '$user_id', 'first@example.test', 'https://example.test/reconnect/1'),
  ('$second_notice', '$user_id', 'second@example.test', 'https://example.test/reconnect/2');
SQL

verify_claims schedule 'select schedule_id from public.claim_due_schedules(1)' public.schedules active
verify_claims notice 'select id from public.claim_reconnect_email_outbox(1)' public.reconnect_email_outbox queued
