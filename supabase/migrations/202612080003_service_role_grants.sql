-- The API uses the service_role key only on the server. Grant it the table operations
-- exercised by routes; functions with SECURITY DEFINER remain separately scoped.
grant usage on schema public to service_role;

grant select on public.admin_profiles, public.examinations, public.results,
  public.upload_batches, public.audit_logs to service_role;
grant select, update on public.students to service_role;
grant select, insert, delete on public.auth_sessions to service_role;
grant delete on public.otp_challenges to service_role;
