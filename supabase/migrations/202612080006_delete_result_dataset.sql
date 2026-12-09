-- Preserve upload and audit history while allowing an administrator to remove
-- the current examination's result data and student identities transactionally.
alter table public.upload_batches drop constraint if exists upload_batches_status_check;
alter table public.upload_batches add constraint upload_batches_status_check
  check (status in ('previewed','imported','rejected','replaced','deleted'));

create or replace function public.delete_result_dataset(p_admin uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  v_exam uuid;
  v_result_count integer;
  v_student_count integer;
begin
  if not exists(select 1 from public.admin_profiles where user_id=p_admin) then
    raise exception 'Admin authorization required';
  end if;

  select id into v_exam
    from public.examinations
    order by created_at desc,id desc
    limit 1
    for update;
  if v_exam is null then return null; end if;

  select count(*) into v_result_count from public.results where examination_id=v_exam;
  select count(*) into v_student_count from public.students;

  update public.examinations set status='draft',updated_at=now() where id=v_exam;
  delete from public.results where examination_id=v_exam;
  delete from public.auth_sessions
    where role='student' and user_id in (select auth_user_id from public.students where auth_user_id is not null);
  delete from public.students where true;
  update public.upload_batches set status='deleted' where examination_id=v_exam;

  insert into public.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    values(p_admin,'results.deleted','examination',v_exam,
      jsonb_build_object('deletedResultCount',v_result_count,'deletedStudentCount',v_student_count));

  return jsonb_build_object('examinationId',v_exam,'deletedResultCount',v_result_count,'deletedStudentCount',v_student_count);
end $$;

revoke all on function public.delete_result_dataset(uuid) from public,anon,authenticated;
grant execute on function public.delete_result_dataset(uuid) to service_role;
