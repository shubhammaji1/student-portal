-- The portal hosts one active examination per deployment. Target one row
-- explicitly so legacy databases with duplicate examination rows cannot cause
-- UPDATE ... RETURNING INTO to fail with SQLSTATE 21000.
create or replace function public.set_result_publication(p_admin uuid,p_published boolean)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_exam uuid; v_status text;
begin
  if not exists(select 1 from public.admin_profiles where user_id=p_admin) then
    raise exception 'Admin authorization required';
  end if;

  select id into v_exam
    from public.examinations
    order by created_at desc, id desc
    limit 1
    for update;
  if v_exam is null then return null; end if;

  update public.examinations
    set status=case when p_published then 'published' else 'draft' end,updated_at=now()
    where id=v_exam
    returning id,status into v_exam,v_status;

  insert into public.audit_logs(actor_user_id,action,entity_type,entity_id)
    values(p_admin,case when p_published then 'results.published' else 'results.unpublished' end,'examination',v_exam);
  return jsonb_build_object('examinationId',v_exam,'status',v_status);
end $$;
revoke all on function public.set_result_publication(uuid,boolean) from public, anon, authenticated;
grant execute on function public.set_result_publication(uuid,boolean) to service_role;

-- Use the same deterministic examination when replacing a dataset.
create or replace function public.replace_result_dataset(p_admin uuid, p_filename text, p_content_hash text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_exam uuid; v_batch uuid; v_count integer; item jsonb;
begin
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'No valid result rows'; end if;
  insert into public.examinations(name,academic_year,status)
    values ('Examination Results',extract(year from now())::text,'draft') on conflict do nothing;
  select id into v_exam from public.examinations order by created_at desc,id desc limit 1;
  update public.examinations set status='draft',updated_at=now() where id=v_exam;
  insert into public.upload_batches(examination_id,uploaded_by,original_filename,status,row_count,content_hash)
    values(v_exam,p_admin,left(p_filename,255),'imported',jsonb_array_length(p_rows),p_content_hash) returning id into v_batch;
  update public.upload_batches set status='replaced' where examination_id=v_exam and id<>v_batch and status='imported';
  delete from public.results where examination_id=v_exam;
  for item in select * from jsonb_array_elements(p_rows) loop
    insert into public.students(full_name,phone_e164,phone_lookup_hash)
      values(item->>'studentName',item->>'phoneNumber',item->>'phoneHash')
      on conflict(phone_lookup_hash) do update set full_name=excluded.full_name,phone_e164=excluded.phone_e164,updated_at=now();
    insert into public.results(examination_id,student_id,upload_batch_id,roll_number,marks_obtained,maximum_marks,result_data)
      select v_exam,s.id,v_batch,nullif(item->>'rollNumber',''),nullif(item->>'totalMarksObtained','')::numeric,
             nullif(item->>'maximumMarks','')::numeric,coalesce(item->'resultData','[]'::jsonb)
      from public.students s where s.phone_lookup_hash=item->>'phoneHash';
  end loop;
  select count(*) into v_count from public.results where examination_id=v_exam;
  insert into public.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    values(p_admin,'results.imported','upload_batch',v_batch,jsonb_build_object('recordCount',v_count));
  return jsonb_build_object('examinationId',v_exam,'batchId',v_batch,'recordCount',v_count);
end $$;
revoke all on function public.replace_result_dataset(uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.replace_result_dataset(uuid,text,text,jsonb) to service_role;
