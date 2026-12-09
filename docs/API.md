# API reference

Base path: `/api`. JSON errors use `{ "error": { "code", "message", "details?" } }`. The API uses opaque random server sessions in an `HttpOnly` cookie; never send student IDs to select a result.

## Authentication

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/auth/admin/login` | Supabase Auth email/password login plus server-side admin membership check. Body: `{email,password}`. |
| POST | `/auth/student/enrollment/request` | Body: `{fullName,email}`. Matches the name and pre-registered student email, then sends a one-time setup code to that address with a generic HTTP 202 response. |
| POST | `/auth/student/enrollment/verify-email` | Verify `{challengeId,code}` for the email already registered on the matched student record, then return one-time authenticator setup data. |
| POST | `/auth/student/authenticator/confirm` | Verify `{setupChallengeId,code}` from the authenticator app, activate TOTP, and create a student session. |
| POST | `/auth/student/login-authenticator` | Verify `{email,code}` from the authenticator app and create a student session. Previously accepted TOTP time steps are rejected. |
| POST | `/auth/logout` | Revoke current API session and clear cookie. |
| GET | `/auth/session` | Return current role or 401. |

Enrollment and authenticator verification have per-IP limits. Setup email challenges also have a one-minute cooldown and five-per-hour student limit. Invalid, expired, consumed, and over-attempt codes share a generic error.

The per-IP Express limits use the process memory store. Keep one API replica or configure a shared `express-rate-limit` store before scaling horizontally. Per-student OTP cooldown and hourly limits are atomic database checks and remain shared across API instances.

## Admin (admin session required)

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/admin/dashboard` | Student/record counts, examination state, recent batches. |
| POST | `/admin/import/preview` | Multipart `file`. Parse and validate only; no rows are persisted. Requires student name, registered mobile, and registered email columns; returns row errors and up to 20 preview rows with masked phones. |
| POST | `/admin/import` | Multipart `file`. Revalidates on server and atomically replaces the complete dataset and registered student emails as draft. |
| GET | `/admin/students?q=...` | Search imported records by student name. Phone numbers are not returned. |
| GET | `/admin/uploads` | Recent upload batch history. |
| GET | `/admin/audit` | Recent administrative audit events. |
| POST | `/admin/publication` | Body `{published:boolean}`. Publishes or returns the examination to draft. |

Multipart uploads are limited to one in-memory file of 8 MB. Supported formats are CSV, XLSX, and legacy XLS. Only student name and registered mobile are required; other columns are stored as result details and returned only for the currently authenticated student after publication. No temporary upload files or raw private files are retained.

## Student (student session required)

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/student/result` | Uses the student identity from the server session. Returns a friendly unpublished state or that student’s published result only. |

Every write must include `Origin` exactly matching `WEB_ORIGIN` and `X-Requested-With: StudentPortal`. CORS allows only the configured origin. All routes use HTTPS in production.

## Operational notes

- API health is `GET /api/health`.
- Supabase service role access is only in the API process. Database import and OTP checking use restricted security-definer functions with fixed search paths and execute grants removed from browser roles.
- `admin_profiles` must be provisioned out of band by an operator.
- Student enrollment email delivery errors do not reveal whether a student record exists. The setup response remains generic.
