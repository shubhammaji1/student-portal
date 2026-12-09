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

Students enter their registered name and email for first-time setup. The email must already be in the imported student roster. The API emails a one-time code; after verification, the student scans a QR code into Google Authenticator and confirms one generated code. Future sign-ins use the registered email and a fresh six-digit authenticator code. The email OTP is only for initial setup. For local development, `EMAIL_PROVIDER=development` shows a clearly labeled test-only code and sends no email. In production, set `EMAIL_PROVIDER=gmail`, `GMAIL_USER`, and a Gmail app password in Render. Production rejects development setup codes. TOTP secrets are encrypted at rest using `APP_SECRET`.

## Import format

An upload may contain any result columns, but must include student name, registered mobile, and registered email columns. The admin maps those three fields; remaining columns are saved and shown as result details. Email addresses are used to link authenticator sign-in and are never shown in student results. Common headings are detected automatically, and custom headings can be selected manually. Duplicate mobile numbers or emails are rejected because they cannot uniquely identify separate students. Indian 10-digit mobile numbers are normalized to E.164. Uploads are memory-only, limited to 8 MB, and raw files are not stored. Preview shows at most 20 rows and masks phone numbers.

## API

See [API documentation](docs/API.md) for endpoints and response behavior. All state-changing browser requests require the configured origin and a request marker header. Cookies are `HttpOnly`, `SameSite=Strict`, and `Secure` in production.

## Production deployment

See [Vercel + Render deployment guide](docs/DEPLOY_VERCEL_RENDER.md) for the monorepo build settings, same-origin API proxy, environment variables, and deploy order.

The API uses `SameSite=Strict` secure cookies in production. Keep the Vercel `/api` proxy in place so the browser sees API calls as same-origin. Do not configure the service-role key in Vercel or any `VITE_` variable. The Render Blueprint selects Gmail for one-time authenticator setup emails; set `GMAIL_USER` and `GMAIL_APP_PASSWORD` before enabling student sign-in. Keep the same `APP_SECRET` across deployments because it encrypts authenticator secrets. Development setup codes are never sent in production.

## Verification

Run `pnpm typecheck`, `pnpm build`, and `pnpm test`. The Node suite covers spreadsheet/phone validation, ownership filtering, admin role blocking, generic OTP failures, and duplicate-import rejection. Run database integration tests with `supabase test db` after starting a local Supabase stack; they exercise RLS isolation, publication visibility, OTP expiry/attempt/replay limits, transactional replacement, and duplicate upload rollback. No local Supabase/psql executable or project credentials were available here, so that SQL suite was added but not executed. Apply and verify migrations in a disposable Supabase project before enabling real student data. The app contains only fictional example records.
