# RecurMail

Free, open-source web app to send recurring emails from your own Gmail or Google
Workspace account on a schedule you set.

- **Live app:** [recurmail.com](https://recurmail.com/?utm_source=github&utm_medium=readme&utm_campaign=repo_top)
- **1-minute walkthrough:** [Watch the demo](https://recurmail.com/#demo)
- **Guides & templates:** [recurmail.com/guides](https://recurmail.com/guides)

## Why RecurMail

- **Free, no paid tiers or watermarks:** No 3-email cap and zero "Sent with..." footer in outgoing messages.
- **Send-only Google OAuth (`gmail.send`):** Google-verified strictly for sending mail—RecurMail cannot read your inbox, drafts, sent mail, or contacts.
- **No browser extension:** Runs in any desktop or mobile browser and keeps sending even when your laptop or phone is turned off.
- **Reliable scheduling:** Daily, weekly, monthly, or custom schedules in your chosen time zone with automatic daylight saving time handling, a live preview of the next 5 send times, and a **Send me a test** button.

## Repository

```text
apps/web/     Next.js web app
packages/core shared TypeScript library (schedules, MIME)
supabase/     database migrations, tests and the send-due Edge Function
e2e/          Playwright browser tests
docs/         project documentation
```

## Quick start

Requires Node.js 22.12+ and pnpm 10.18.3.

```sh
pnpm install
pnpm --filter @recurmail/web dev
```

The home page runs without configuration. To sign in and send mail, follow
[setup](docs/setup.md).

## Documentation

- [Setup](docs/setup.md): Google, Supabase, environment variables and deployment
- [Architecture](docs/architecture.md): sign-in, Gmail credentials and sending
- [Testing](docs/testing.md): checks to run and what CI covers
- [Monitoring](docs/monitoring.md): Sentry, cron monitor and admin metrics
- [Schedule API](docs/openapi.yaml): OpenAPI 3.1 description of `/api/schedules`
- [Contributing](.github/CONTRIBUTING.md) and [security](.github/SECURITY.md)

## License

[GNU AGPL v3.0](LICENSE)

*Gmail is a trademark of Google LLC. RecurMail is not affiliated with or endorsed by Google.*
