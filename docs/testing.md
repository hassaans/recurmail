# Testing

## Everyday checks

Run these from the repository root:

```sh
pnpm typecheck
pnpm lint      # Biome
pnpm test      # Vitest for apps/web and packages/core
pnpm e2e       # Playwright
```

Unit tests replace Supabase Auth, Google and storage with fakes. They cover the
HTTP handlers, encryption, owner isolation and provider failures.

Browser tests start the web app on port 3100 and a fake Google and Supabase
service on port 3101. They check full flows, including sign-in, connecting
Gmail, schedules, test sends, account deletion and the admin page. They also
check that no tokens appear in HTML, cookies or server logs. Install the browser
once with `pnpm exec playwright install chromium`.

Each test gets fresh users and synthetic credentials. Analytics events and
sign-up attribution are the exception: the whole run shares them. Find your rows
by browser id, user id or a source of your own, and check how much a total grew
instead of its value.

To run a second copy alongside, set `RECURMAIL_E2E_WEB_PORT` and
`RECURMAIL_E2E_FAKE_PORT`. The web server's output goes to
`test-results/web-server-<port>.log`, so each copy has its own log.

The suite runs against `next dev`, not a production build, because production
ignores the settings that point the app at the fake service. `next dev` compiles
a route on its first request, so `e2e/warm-up.setup.ts` requests every route
before the tests start. CI also raises the test timeout from 30 to 60 seconds,
because its runners compile more slowly.

Two settings send the app's Google requests to the fake service. Both accept
only loopback addresses, and production ignores them:

- `RECURMAIL_TEST_OAUTH_ORIGIN` for Google sign-in and tokens
- `RECURMAIL_TEST_GMAIL_ORIGIN` for the Gmail API

### Keep the fake in step with migrations

`e2e/fixtures/supabase.mjs` copies the database's rules by hand: columns,
constraints, cascades and functions. Nothing compares it with the real schema. A
migration that changes a table or function the web app uses needs the same change
there, along with the migration number in its comment.

A request the fake does not handle gets a `501` that names the method and path.
Add a handler for it. A `500` means the fake itself failed, and the error is in
the Playwright output.

## Database and sender

These tests need Docker and the Supabase CLI.

```sh
supabase start
for file in supabase/tests/*.test.sql; do supabase test db "$file" || break; done
bash supabase/tests/sender-concurrency.sh
deno check --node-modules-dir=none --lock=supabase/functions/deno.lock \
  --import-map=supabase/functions/import_map.json \
  supabase/functions/send-due/index.ts supabase/functions/send-due/*_test.ts
deno test --node-modules-dir=none --lock=supabase/functions/deno.lock \
  --allow-env --allow-read --allow-net --allow-run \
  --import-map=supabase/functions/import_map.json supabase/functions/send-due
```

## CI

Every pull request to `main` from a branch in this repository runs:

- Typecheck, lint, unit tests, a production build, a check that the browser
  bundle has no Supabase project address, and the browser tests
- Every pgTAP file, the concurrent-claim test, and the Deno typecheck and tests
- A Gitleaks secret scan
- A Safari Reader check on the home page, run when web code changes

Pull requests from forks skip all of these, because the jobs run on self-hosted
runners. Review the change, then run the checks yourself before you merge it.

CI finds pgTAP files by name, so a new `supabase/tests/*.test.sql` file runs
without a workflow change.
