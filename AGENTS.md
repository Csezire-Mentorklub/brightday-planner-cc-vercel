> [!IMPORTANT]
> This repository (`Csezire-Mentorklub/brightday-planner-cc-vercel`) is the
> Vercel variant of `brightday-planner-cc`. It is **not** connected to the
> Lovable editor and depends on no Lovable service. A push to `main` deploys
> to Vercel once the Vercel project is connected. Avoid rewriting published git
> history (force pushing, or rebasing/amending/squashing pushed commits).

## Database and authentication

- **Database.** The app uses its own Supabase project; its address and keys
  are in `.env.local` (never read out or print the secret key). The project is
  **shared** with the other test variants (`-cc`, `-cc-pages`, `-cc-railway`):
  a schema change reaches all of them. The schema is changed from this
  repository: add a new, numbered migration in `drizzle/migrations/` and never
  edit one that has already been applied.
- **Authentication.** Sign-in runs on the same Supabase project. Google sign-in
  calls `supabase.auth.signInWithOAuth` and returns to the app's origin, so it
  also works on a local dev server. The Google provider, the site URL, the
  allowed redirect URLs (Google return, password reset, email confirmation,
  the Vercel addresses) and the auth emails are set in that project's Supabase
  dashboard, not in code.

## Services and settings

All settings are environment variables: `.env.local` locally, the Vercel
project settings in production. `.env.example` lists them without values.

- **Hosting.** Vercel builds with `vite build`; Nitro picks its `vercel` preset
  on Vercel by itself (`vite.config.ts`, no Lovable config wrapper).
- **Email.** The daily summary is sent through Resend
  (`src/lib/email-templates/send-email.ts`, `RESEND_API_KEY`, `EMAIL_FROM`).
  Every email carries a signed unsubscribe link (`src/lib/unsubscribe-token.ts`,
  `UNSUBSCRIBE_SECRET`): the `/unsubscribe` page asks for a click, and
  `/api/public/unsubscribe` (POST only) turns `profiles.digest_enabled` off.
- **Scheduled jobs.** pg_cron in the shared Supabase project calls
  `/api/public/jobs/*` with `Authorization: Bearer <CRON_SECRET>` (migration
  `0011_schedule_vercel_jobs.sql`; address and secret in Supabase Vault). Only
  one variant may have these jobs scheduled, or users get the email twice.
- **Google Calendar.** The app's own OAuth client (`src/lib/google-oauth.server.ts`,
  `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`): signed `state`, offline access,
  the refresh token stored encrypted with `APP_USER_CONNECTION_KEY_SECRET` in
  `app_user_connections`; access tokens live in memory only. The redirect URI
  `<app address>/api/oauth/google/return` must be listed in Google Cloud for
  each address. A connection saved by the Lovable version cannot be used here
  and shows as "reconnect".
- **Generated files.** Do not edit a file whose header says it is automatically
  generated (for example `src/integrations/supabase/types.ts`,
  `src/routeTree.gen.ts`).
- **Secrets.** Do not put secret values in the repo. `.env.local` is ignored by
  git and stays that way; production secrets live in the Vercel project.

## Running locally

Run the dev server with Bun on port 8080 (`bun run dev`). Under Bun the server
has no `navigator.language`, which breaks server rendering in
`src/i18n/index.ts`; preload a shim that sets it, or run Vite under Node.

## Project rules

- All user-facing text lives in `src/i18n/en.ts` and `src/i18n/hu.ts`; components read it with `useI18n()`. Why: the UI must stay fully bilingual.
- Signed-in pages live under `src/routes/_authenticated/` and read/write through the browser database client with row-level security; server code is only used for account deletion, the scheduled daily email, the email unsubscribe, and per-user Google Calendar connections. Why: per-user isolation is enforced in the database, not in app code.
- Task ordering, overdue, countdown and duration rules live in `src/lib/ranking.ts` with tests in `src/test/ranking.test.ts`. Why: one tested source for the sorting rules.
- A list's color reaches its children through the `lc-<color>` wrapper class and the `--lc*` CSS variables in `src/styles.css`. Why: tasks inherit their list's color without per-component color code.
- Repeat rules live in `src/lib/recurrence.ts` (tests in `src/test/recurrence.test.ts`); closing an occurrence (completed, skipped, missed) always goes through the `advance_recurring_task` database function. Why: one atomic step shared by the browser and the scheduled job.
- The notification center is computed from open tasks in `src/lib/notifications.ts`; "read" is one timestamp on the profile, with no notifications table. Why: notices can never drift from the tasks.
- The daily email is sent by the hourly scheduled route `/api/public/jobs/daily-summary` (logic in `src/lib/daily-summary.server.ts`), which picks users by their own hour and time zone. Why: one schedule serves every time zone.
- Whether a summary is due is decided by `summaryDue` in `src/lib/recurrence.ts` (tests in `src/test/daily-summary.test.ts`), and a profiles trigger converts the last-sent day when the time zone changes. Why: one summary per day survives time zone changes.

- Calendar planning rules live in `src/lib/planner.ts` with tests in `src/test/planner.test.ts`; planned blocks use the browser client with RLS, while Google calls use authenticated server functions and encrypted per-user connection storage. Why: approvals persist only private task time, and provider credentials never reach the browser.
- Google events are read only in `src/lib/google-calendar.server.ts` (pure rules in `src/lib/google-events.ts`, tests in `src/test/google-events.test.ts`) and live in memory only; the database holds just the push channel (`google_calendar_channels`, server only) and `time_blocks.google_conflict_at`. Why: no Google event data may be stored or logged.
- Google is never polled: the client query has no interval or focus refetch, changes arrive at `/api/public/google-calendar/push`, and the daily route `/api/public/jobs/google-calendar-channels` renews channels. Why: calls happen only on the user's actions and on push notifications.
- A migration that creates a table always includes, for that table: `GRANT` only to the roles that need it (only the operations and columns they use; `anon` gets nothing unless a page works signed out), `ALTER TABLE … ENABLE ROW LEVEL SECURITY`, and its policies. Why: migration 0007 revokes broad access, and a new table without these is either open to everyone or unusable.
- Every per-user table's `user_id` references `public.profiles(id) ON DELETE CASCADE`, and Google server functions call `requireExistingAccount` (`src/lib/account.server.ts`). Why: a sign-in token outlives its deleted account for a while, and nothing may be saved or connected for it.
- Addresses handed to an outside service as a return target come from `appOriginFor` / `trustedAppOrigin` in `src/lib/app-origin.ts` (tests in `src/test/app-origin.test.ts`): `SITE_URL`, Vercel's own deployment hosts, and a custom domain added through the `APP_TRUSTED_ORIGINS` setting; localhost only off Vercel. Why: the request's own host is named by the caller.

