-- Result imports require only name and registered phone. All other source columns
-- are retained as per-student result details and returned only for that student.
alter table public.results alter column roll_number drop not null;
alter table public.results alter column marks_obtained drop not null;
alter table public.results alter column maximum_marks drop not null;
alter table public.results add column result_data jsonb not null default '[]'::jsonb;

update public.results set result_data=jsonb_build_array(
  jsonb_build_object('label','Roll number','value',roll_number),
  jsonb_build_object('label','Marks obtained','value',marks_obtained::text),
  jsonb_build_object('label','Maximum marks','value',maximum_marks::text),
  jsonb_build_object('label','Percentage','value',percentage::text)
) where result_data='[]'::jsonb;

alter table public.results drop constraint if exists result_marks_in_range;
alter table public.results drop constraint if exists results_marks_obtained_check;
alter table public.results drop constraint if exists results_maximum_marks_check;
alter table public.results drop constraint if exists marks_obtained_check;
alter table public.results drop constraint if exists maximum_marks_check;
alter table public.results add constraint result_optional_marks_valid check (
  (marks_obtained is null and maximum_marks is null)
  or (marks_obtained is not null and maximum_marks is not null
      and marks_obtained >= 0 and maximum_marks > 0 and marks_obtained <= maximum_marks)
);
alter table public.results add constraint result_data_is_array check (jsonb_typeof(result_data) = 'array');

create or replace function public.replace_result_dataset(p_admin uuid, p_filename text, p_content_hash text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_exam uuid; v_batch uuid; v_count integer; item jsonb;
begin
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'No valid result rows'; end if;
  insert into examinations(name,academic_year,status) values ('Examination Results',extract(year from now())::text,'draft') on conflict do nothing;
  select id into v_exam from examinations limit 1;
  update examinations set status='draft',updated_at=now() where id=v_exam;
  insert into upload_batches(examination_id,uploaded_by,original_filename,status,row_count,content_hash)
    values(v_exam,p_admin,left(p_filename,255),'imported',jsonb_array_length(p_rows),p_content_hash) returning id into v_batch;
  update upload_batches set status='replaced' where examination_id=v_exam and id<>v_batch and status='imported';
  delete from results where examination_id=v_exam;
  for item in select * from jsonb_array_elements(p_rows) loop
    insert into students(full_name,phone_e164,phone_lookup_hash)
      values(item->>'studentName',item->>'phoneNumber',item->>'phoneHash')
      on conflict(phone_lookup_hash) do update set full_name=excluded.full_name,phone_e164=excluded.phone_e164,updated_at=now();
    insert into results(examination_id,student_id,upload_batch_id,roll_number,marks_obtained,maximum_marks,result_data)
      select v_exam,s.id,v_batch,nullif(item->>'rollNumber',''),nullif(item->>'totalMarksObtained','')::numeric,
             nullif(item->>'maximumMarks','')::numeric,coalesce(item->'resultData','[]'::jsonb)
      from students s where s.phone_lookup_hash=item->>'phoneHash';
  end loop;
  select count(*) into v_count from results where examination_id=v_exam;
  insert into audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    values(p_admin,'results.imported','upload_batch',v_batch,jsonb_build_object('recordCount',v_count));
  return jsonb_build_object('examinationId',v_exam,'batchId',v_batch,'recordCount',v_count);
end $$;
revoke all on function public.replace_result_dataset(uuid,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.replace_result_dataset(uuid,text,text,jsonb) to service_role;
