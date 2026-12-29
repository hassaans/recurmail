# Architecture

## Components

- **Web app** (`apps/web`): Next.js on Vercel. It handles sign-in, Gmail
  connections, the schedule API and test sends.
- **Database** (`supabase/migrations`): Postgres with row-level security. Users
  read and write their own schedules, and read their own send history and
  connection details. Only `service_role` can read Gmail credentials. `anon` has
  no table privileges, and `authenticated` cannot delete `gmail_connections`
  rows (`0015`), because a direct delete would skip revoking the Google token.
- **Sender** (`supabase/functions/send-due`): a Deno Edge Function. pg_cron
  calls it every minute through pg_net.
- **Core** (`packages/core`): recurrence rules, MIME building and daily-limit
  checks, shared by the web app and the sender.

## Sign-in

The web app runs Google's authorization-code flow with PKCE and a one-time
nonce. It sends Google the SHA-256 digest of the nonce. It then sends Google's
ID token and the raw nonce to Supabase Auth to create the session. Sign-in
requests `openid email`, and provider tokens are discarded.

The session cookie is encrypted and HttpOnly. It holds only the Supabase
session.

## Gmail connections

A user can connect up to 10 Gmail accounts. Each schedule names the account it
sends from. The connection requests `openid email gmail.send` with offline
access, PKCE and `prompt=consent`. The account comes from the ID token in that
response: its `sub` claim stays fixed, and its email address can change. It is
never assumed to be the account used to sign in. RecurMail has no access to the
inbox.

Refresh tokens are encrypted with AES-256-GCM and bound to the user ID.
Credentials never appear in cookies, pages, API responses or logs.

Disconnecting pauses that account's schedules, revokes the refresh token, then
deletes the connection. If the revoke fails, the encrypted token stays so the
disconnect can be retried. Reconnecting does not resume paused schedules.

Revoking one token ends every token that Google account has granted RecurMail,
including one another user's connection depends on. The revoke is therefore
skipped when another row holds the same `google_sub`, or the same address if a
row has no `google_sub`. It is also skipped when that lookup fails, because an
unused grant is better than a broken connection. The same rule applies to
account deletion and to a new grant that could not be saved. Account deletion
continues even if a revoke fails.

## Sending

Each run of `send-due`:

1. Checks the `x-recurmail-cron-secret` header.
2. Claims up to 50 due schedules in the database, which keeps concurrent runs
   from sending the same message twice. Each claim gets a new `claim_id`.
3. Refreshes each account's access token and sends through the Gmail API.
4. Writes a row to `send_log` and moves the schedule to its next occurrence.
5. Sends queued reconnect emails through Resend.
6. Recovers stale claims.

### Claims

Completing a claim always records the attempt, with at most one `send_log` row
per `claim_id`, so a completion whose response was lost can be repeated. The
schedule moves on only if that claim still holds it. If the user paused it
during the send, it stays paused. If they changed its next date, their date is
kept.

A schedule still `sending` after 10 minutes is stale. Recovery gives it a new
`claim_id`, records `claim_expired` unless that occurrence already has a result,
and moves it to its next date. It does not send the email again, because the
first attempt may have gone out.

### Failures and delays

- **Before the send:** if Google's token endpoint answers 429 or 5xx, times out
  or cannot be reached, nothing has been sent. The schedule is deferred for 15
  minutes.
- **Gmail quota:** a quota or rate-limit refusal defers the schedule for an hour.
- **Unknown outcome:** a Gmail 5xx, timeout or network error is recorded as
  failed and not retried, because the email may have been sent.
- **Rejected refresh token:** the connection is marked `needs_reconnect`, its
  schedules are paused, and a reconnect email is queued.
- **Downtime:** a late schedule sends once, then moves to its next future date.
  The other dates it missed are skipped.
- **Deadlines:** a run starts no new work after 90 seconds. Claims it did not
  reach are recorded as deferred and are due again at once. Each Resend request
  times out after 10 seconds.

Test sends from the editor go straight from the web app to Gmail. They are rate
limited.

## Analytics

Product analytics are first-party and stored in Postgres. Migration `0012` adds
`analytics_events` and `user_attribution`, which only `service_role` can access.

- **Browser events** go to `POST /api/events`. The route accepts same-origin
  requests of up to 8 KB with an event name from a fixed list. It adds the
  signed-in user, IP address, user agent, language and Vercel's location
  headers. Each IP address can store 600 events from 30 browsers an hour. Past
  that, the route answers 429.
- **Server events**, such as `signup_completed` and `schedule_created`, are
  written by the route handlers. A failed write never fails the user's request.
- **Properties** are short facts about an action, never message content or
  addresses. The database requires `pg_column_size(properties) <= 2048`. That is
  the stored size, not the length of the JSON. The route checks browser events
  against the same limit and answers 400 when one is too large.
- **Attribution** records where a user first came from, once, at sign-up.

`/admin` shows `get_admin_metrics` totals and `get_analytics_summary` for the
last 7, 30 and 90 days: visitors, the sign-up funnel, sources, landing pages,
referrers and event counts. Migration `0013` adds connected accounts, active
schedules and 30-day retention for each source. Events flagged as bots are left
out.

## Data retention

A daily job (`0015`) deletes `sender_heartbeats` rows, and `sent` or `failed`
`reconnect_email_outbox` rows, older than 30 days. Notices still queued or being
sent are kept.

`send_log` and `analytics_events` are not pruned. Deleting an account deletes its
send history and attribution. Its analytics events stay without the user ID, but
keep the email address recorded at the time.

## Logging

In the web app's server code, `reportFailure` (`apps/web/lib/report-error.ts`)
handles most failures that the code catches. It logs `[ERROR] <event>` with
optional codes and IDs, but not the exception. It sends the exception to Sentry
with the event name in the `event` tag, because scrubbing removes the message.

`send-due` logs a fixed message with an error code. Sentry receives only errors
that end a whole run. A failure in one schedule appears in the function log and
in `send_log`.

Some log lines hold more than a code:

- The sender logs the exception when a whole run fails, and its message when the
  failure-rate query or the heartbeat fails.
- The web app logs the error message, recurrence rule and time zone when it
  cannot evaluate a paused schedule's rule. It also logs the message when it
  cannot format a rule's end date.
- The dashboard and schedule editor log some caught exceptions to the browser
  console.

Never log email addresses, message content, OAuth codes or credentials. Sentry
events pass through a scrubber that removes these, along with error messages and
client IP addresses. See [monitoring](monitoring.md).
