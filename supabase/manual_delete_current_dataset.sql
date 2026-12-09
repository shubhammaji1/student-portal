-- One-time transactional cleanup for the current single-exam deployment.
-- Run in Supabase Dashboard -> SQL Editor as the project database owner.
begin;
alter table public.upload_batches drop constraint if exists upload_batches_status_check;
alter table public.upload_batches add constraint upload_batches_status_check
  check(status in ('previewed','imported','rejected','replaced','deleted'));
do $$
declare
  v_exam uuid;
  v_admin uuid;
  v_result_count integer;
  v_student_count integer;
  v_student_users uuid[];
begin
  select id into v_exam
    from public.examinations
    order by created_at desc,id desc
    limit 1
    for update;
  if v_exam is null then raise exception 'There is no examination dataset to delete'; end if;

  select user_id into v_admin from public.admin_profiles order by created_at desc limit 1;
  if v_admin is null then raise exception 'No administrator profile is available for the audit event'; end if;

  select count(*) into v_result_count from public.results where examination_id=v_exam;
  select count(*) into v_student_count from public.students;
  select array_agg(s.auth_user_id) into v_student_users
    from public.students s
    where s.auth_user_id is not null
      and not exists(select 1 from public.admin_profiles a where a.user_id=s.auth_user_id);

  update public.examinations set status='draft',updated_at=now() where id=v_exam;
  delete from public.auth_sessions
    where role='student' and user_id in (select auth_user_id from public.students where auth_user_id is not null);
  delete from public.results where examination_id=v_exam;
  update public.upload_batches set status='deleted' where examination_id=v_exam;
  delete from auth.users where id=any(coalesce(v_student_users,array[]::uuid[]));
  delete from public.students where true;

  insert into public.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    values(v_admin,'results.deleted','examination',v_exam,
      jsonb_build_object('deletedResultCount',v_result_count,'deletedStudentCount',v_student_count));

  raise notice 'Deleted % result records and % student records.',v_result_count,v_student_count;
end $$;
commit;

select (select count(*) from public.results) as remaining_results,
       (select count(*) from public.students) as remaining_students;
