# Student Result Management Portal

Monorepo for one examination deployment. The React client calls the Express API; all privileged database work, OTP verification, and imports stay server-side.

## Applications

- `apps/web` — React, TypeScript, Vite, React Router, TanStack Query, React Hook Form, Zod, responsive student/admin screens.
- `apps/api` — Express, TypeScript, Zod validation, Supabase JS, secure cookies, rate limits, spreadsheet parsing.
- `packages/shared` — request and result schemas shared between browser and API.
- `supabase/migrations` — schema, constraints, RLS, security-definer transactional import and OTP verification functions.
- `templates/results-template.csv` — fictional template (also served from the web app).

## Local setup (Windows PowerShell / VS Code)

1. Install Node.js 20+ and pnpm 9 (`corepack enable`, then `corepack prepare pnpm@9.15.0 --activate`).
2. In the repository folder run `pnpm install`.
3. Copy `apps/api/.env.example` to `apps/api/.env`; set the Supabase project URL, anon key, service role key, and a unique random `APP_SECRET` of at least 32 characters. Copy `apps/web/.env.example` to `apps/web/.env` if the API is not at localhost:4000.
4. In Supabase SQL editor or CLI, apply every migration in `supabase/migrations` in filename order. If migrations `001` through `004` were applied previously, also apply `202612080005_publication_single_exam_fix.sql` before restarting the API.
5. In Supabase Auth, create an admin email/password account. Add that Auth user's UUID to `public.admin_profiles`, for example: `insert into public.admin_profiles(user_id,display_name) values ('<auth-user-uuid>','Portal Administrator');`. Admin membership is never granted from the browser.
6. Run `pnpm dev`. Web: `http://localhost:5173`; API health: `http://localhost:4000/api/health`.

In local development, `SMS_PROVIDER=development` returns a clearly labeled test-only code in the browser; no SMS is sent. To deliver real OTPs locally, set `SMS_PROVIDER=twilio`, configure the Twilio account SID and auth token, and provide either an SMS-enabled `TWILIO_FROM` sender or `TWILIO_MESSAGING_SERVICE_SID`. Restart the API after changing environment variables. Production rejects the development adapter. The response shape and message remain generic for matching and non-matching identities.

## Import format

An upload may contain any columns. The admin maps only the student name and registered mobile columns; all other columns are saved and shown to that student after OTP verification. Common name/mobile headings are detected automatically, and custom headings can be selected manually. Duplicate mobile numbers are rejected because they cannot uniquely identify separate OTP accounts. Indian 10-digit mobile numbers are normalized to E.164. Uploads are memory-only, limited to 8 MB, and raw files are not stored. Preview shows at most 20 rows and masks phone numbers.

## API

See [API documentation](docs/API.md) for endpoints and response behavior. All state-changing browser requests require the configured origin and a request marker header. Cookies are `HttpOnly`, `SameSite=Strict`, and `Secure` in production.

## Production deployment

1. Apply migrations and create the initial admin membership out of band.
2. Deploy the workspace to a Node 20+ service and `apps/web` as a static Vite build. Run `pnpm --filter @portal/api build`, `pnpm --filter @portal/web build`, and start the API with `pnpm --filter @portal/api start` (which runs the compiled Node service). Prefer a same-origin `/api` reverse proxy so the static site's CSP can keep `connect-src 'self'`; if the API is hosted on another origin, add that exact HTTPS origin to `apps/web/public/_headers` before building.
3. Set API `NODE_ENV=production`, exact `WEB_ORIGIN`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, strong `APP_SECRET`, `SMS_PROVIDER=twilio`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and either `TWILIO_FROM` or `TWILIO_MESSAGING_SERVICE_SID`. Configure proxy trust only when exactly one trusted reverse proxy is present.
4. Set web `VITE_API_BASE_URL` to the HTTPS API URL. Configure HTTPS, restrictive platform network rules, log retention, backups, and Supabase PITR as appropriate. The API rejects requests without exact origin/CSRF headers.
5. Do not configure the service role key in web hosting or any `VITE_` variable. Restrict who can read deployment secrets. Rotate `APP_SECRET` only with an account migration plan because it also salts phone lookup hashes.
6. Configure Supabase Auth phone provider sufficiently for server-created, confirmed student identity records. Supabase itself is not used to send student OTPs; Twilio sends these codes through the API.

## Verification

Run `pnpm typecheck`, `pnpm build`, and `pnpm test`. The Node suite covers spreadsheet/phone validation, ownership filtering, admin role blocking, generic OTP failures, and duplicate-import rejection. Run database integration tests with `supabase test db` after starting a local Supabase stack; they exercise RLS isolation, publication visibility, OTP expiry/attempt/replay limits, transactional replacement, and duplicate upload rollback. No local Supabase/psql executable or project credentials were available here, so that SQL suite was added but not executed. Apply and verify migrations in a disposable Supabase project before enabling real student data. The app contains only fictional example records.
