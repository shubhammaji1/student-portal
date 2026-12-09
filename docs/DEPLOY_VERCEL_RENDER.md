# Deploy with Vercel and Render

This repository is a monorepo. Vercel serves the React app and proxies `/api/*` to Render. Render runs the Express API. The proxy keeps the browser session cookie same-origin, which is important because production cookies are `Secure` and `SameSite=Strict`.

## 1. Prepare GitHub

The project must be in a GitHub repository before Vercel and Render can deploy it.

1. Create an empty private GitHub repository.
2. In PowerShell, from the project folder, check that there are no local secrets staged:

   ```powershell
   git status --short
   ```

3. If this folder is not already a Git repository, initialize and push it:

   ```powershell
   git init
   git add .
   git status --short
   git commit -m "Prepare student portal deployment"
   git branch -M main
   git remote add origin https://github.com/YOUR-ACCOUNT/YOUR-REPOSITORY.git
   git push -u origin main
   ```

   Replace the GitHub URL with your private repository URL. `.env` files are ignored by `.gitignore`; do not force-add them.

## 2. Apply Supabase migrations

In Supabase Dashboard → **SQL Editor**, apply any migrations that have not already been applied, in filename order, from `supabase/migrations/`. For a database already on migration 005, apply migrations `202612080006_delete_result_dataset.sql`, `202612090007_delete_result_dataset_safe_where.sql`, `202612090008_student_authenticator.sql`, and `202612090009_import_student_emails.sql`. Do not re-run older non-idempotent migrations.

Keep the Supabase service-role key for the Render API only. Never put it in Vercel, a `VITE_` variable, or GitHub.

## 3. Create the Render API

1. In Render, choose **New → Blueprint** and connect the GitHub repository.
2. Render reads the root `render.yaml` and creates `student-result-api`. If you create a Web Service manually, use the exact commands listed in this guide rather than Render's default commands.
3. The Blueprint uses the paid `starter` plan to avoid free-service sleep during OTP requests. Review the plan and its cost in Render before creating it.
4. When prompted, enter:
   - `WEB_ORIGIN`: use a temporary value such as `https://example.vercel.app`; replace this after the Vercel deployment.
   - `SUPABASE_URL`: the project URL.
   - `SUPABASE_ANON_KEY`: the public anon key.
   - `SUPABASE_SERVICE_ROLE_KEY`: the secret service-role key.
   - `GMAIL_USER`: the sending Gmail address.
   - `GMAIL_APP_PASSWORD`: the secret Gmail app password.
5. Render generates `APP_SECRET` automatically. Keep it stable; rotating it changes phone lookup hashes, invalidates sessions, and makes stored authenticator secrets unreadable.
6. Wait for the deploy to finish. Check `https://student-portal-gbtq.onrender.com/api/health` returns `{"status":"ok","service":"student-result-api"}`.

The Blueprint selects `EMAIL_PROVIDER=gmail`. In Render → **Environment**, set `GMAIL_USER` and `GMAIL_APP_PASSWORD` using a Gmail app password (enable Google 2-Step Verification to create one). These credentials send only the one-time code used during authenticator enrollment; daily sign-ins use Google Authenticator codes and do not send email. The Render service uses the paid Starter plan, which permits outbound Gmail SMTP on port 465. Before students enroll, re-import the roster with each student's registered email address.

## 4. Deploy the Vercel frontend

1. In Vercel, choose **Add New → Project** and import the same GitHub repository.
2. Keep **Root Directory** set to the repository root (`.`), not `apps/web`; `vercel.json` builds the workspace package and frontend from the monorepo root.
3. The checked-in `vercel.json` sets the install/build commands, publishes `apps/web/dist`, proxies `/api/*` to Render, and provides SPA route fallback. Set the Vercel environment variable for Production:

   ```text
   VITE_API_BASE_URL=/api
   ```

4. Deploy. If Render assigned a different API URL, update the `/api/:path*` destination in `vercel.json` to the exact Render URL, commit, and push; Vercel will redeploy.
5. Copy the final Vercel production domain, for example `https://your-portal.vercel.app`.

## 5. Finish CORS and auth setup

1. In Render → API service → **Environment**, change `WEB_ORIGIN` to the exact Vercel production origin (scheme and host only, no trailing slash), such as `https://your-portal.vercel.app`.
2. Save and redeploy/restart the API.
3. In Supabase Auth, create the administrator account. Add that account’s Auth user UUID to `public.admin_profiles` using the SQL instructions in the main README.
4. Visit the Vercel site and test admin sign-in, student OTP delivery, publication, and a student result lookup. Check Render logs for SMS provider failures. Keep test student data fictional until the deployment is verified.

## Important hosting notes

- Render Free services spin down after 15 minutes without traffic and can take about a minute to wake; Render states Free instances are for preview/testing, not production. This Blueprint uses `starter` for the API.
- The Vercel API proxy must remain enabled. Pointing `VITE_API_BASE_URL` directly at Render makes the browser cross-site and can prevent the strict session cookie from being sent.
- Vite environment variables are applied at build time. Redeploy Vercel after changing `VITE_API_BASE_URL`.
- Make sure the final Vercel origin in Render exactly matches the browser origin. The API checks both CORS origin and a CSRF request header.
- See the official guides for [Vercel rewrites and SPA routing](https://vercel.com/docs/frameworks/frontend/vite), [Vercel project configuration](https://vercel.com/docs/project-configuration/vercel-json), [Render Blueprints](https://render.com/docs/blueprint-spec), and [Render monorepos](https://render.com/docs/monorepo-support).
