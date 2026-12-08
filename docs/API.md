# API reference

Base path: `/api`. JSON errors use `{ "error": { "code", "message", "details?" } }`. The API uses opaque random server sessions in an `HttpOnly` cookie; never send student IDs to select a result.

## Authentication

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/auth/admin/login` | Supabase Auth email/password login plus server-side admin membership check. Body: `{email,password}`. |
| POST | `/auth/student/request-otp` | Generic identity lookup. Body: `{fullName,phoneNumber}`. Returns HTTP 202 whether or not identity matches; development may include a labeled code. |
| POST | `/auth/student/verify-otp` | Verify `{challengeId,code}`. Challenges expire in 5 minutes, have five attempts, and can be consumed once. |
| POST | `/auth/logout` | Revoke current API session and clear cookie. |
| GET | `/auth/session` | Return current role or 401. |

Login, OTP request, and verification have per-IP limits; OTP requests also have a one-minute cooldown and five-per-hour student limit. Invalid, expired, consumed, and over-attempt codes share a generic error.

The per-IP Express limits use the process memory store. Keep one API replica or configure a shared `express-rate-limit` store before scaling horizontally. Per-student OTP cooldown and hourly limits are atomic database checks and remain shared across API instances.

## Admin (admin session required)

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/admin/dashboard` | Student/record counts, examination state, recent batches. |
| POST | `/admin/import/preview` | Multipart `file`. Parse and validate only; no rows are persisted. Returns row errors and up to 20 preview rows with masked phones. |
| POST | `/admin/import` | Multipart `file`. Revalidates on server and atomically replaces the complete dataset as draft. |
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
- Twilio errors do not produce a successful delivery claim. The public OTP request response remains generic.
