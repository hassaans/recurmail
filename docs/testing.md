# Testing

## Everyday checks

Run these from the repository root:

```sh
pnpm typecheck
pnpm lint      # Biome
pnpm test      # Vitest for apps/web and packages/core
pnpm e2e       # Playwright
```

CI also fails on any Biome warning and on any high or critical dependency
advisory. To run the same checks:

```sh
pnpm exec biome check --error-on-warnings .
pnpm audit --audit-level=high
```

Unit tests replace Supabase Auth, Google and storage with fakes. They cover the
HTTP handlers, encryption, owner isolation and provider failures.

Browser tests start the web app on port 3100 and a fake Google and Supabase
service on port 3101. They check full flows, including sign-in, connecting
Gmail, schedules, test sends, account deletion and the admin page. They also
check that no tokens appear in HTML, cookies or server logs, and that the server
log never holds the owner's address, either raw or encoded with `%40`. That check
passes and is no longer marked `test.fail`, so a leak fails the suite. Install
the browser once with `pnpm exec playwright install chromium`.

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

These tests need Docker, the Supabase CLI, Deno and Node 22.15 or later.

```sh
supabase start
for file in supabase/tests/*.test.sql; do supabase test db "$file" || break; done
bash supabase/tests/sender-concurrency.sh
eval "$(supabase status -o env)"
SUPABASE_URL="$API_URL" SUPABASE_PUBLISHABLE_KEY="$PUBLISHABLE_KEY" \
  SUPABASE_SECRET_KEY="$SECRET_KEY" node supabase/tests/store-contract.mjs
deno check --node-modules-dir=none --lock=supabase/functions/deno.lock \
  --import-map=supabase/functions/import_map.json \
  supabase/functions/send-due/index.ts supabase/functions/send-due/*_test.ts
deno test --node-modules-dir=none --lock=supabase/functions/deno.lock \
  --allow-env --allow-read --allow-net --allow-run \
  --import-map=supabase/functions/import_map.json supabase/functions/send-due
deno run --no-lock --node-modules-dir=none packages/core/test/runtime-smoke.ts
```

- `store-contract.mjs` runs the real web and sender stores against the local
  stack, because the fakes accept values that Postgres rejects. It refuses any
  address that is not loopback, and stops if the database already holds work for
  the sender.
- `runtime-smoke.ts` imports `packages/core` under Deno, the sender's runtime.
  The core package's Vitest tests run only in Node.

## CI

Every pull request to `main` from a branch in this repository runs:

- `pnpm audit --audit-level=high`, typecheck, Biome with `--error-on-warnings`,
  unit tests, a production build, a check that the browser bundle has no Supabase
  project address, and the browser tests
- Every pgTAP file, the concurrent-claim test, `store-contract.mjs`, the Deno
  typecheck and tests, and `runtime-smoke.ts` under Deno
- A Gitleaks secret scan, a check for tracked files that `.gitignore` excludes,
  and actionlint
- A Safari Reader check on the home page, run when web code changes

Pull requests from forks skip all of these, because the jobs run on self-hosted
runners. Review the change, then run the checks yourself before you merge it.

CI finds pgTAP files by name, so a new `supabase/tests/*.test.sql` file runs
without a workflow change.
