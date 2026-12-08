alter table public.students add constraint students_phone_hash_unique unique(phone_lookup_hash);
create extension if not exists pg_trgm;
create index results_roll_trgm_idx on public.results using gin (roll_number gin_trgm_ops);

create table public.auth_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check(role in ('admin','student')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.upload_batches add column content_hash text not null default '';
create unique index upload_batches_content_unique on public.upload_batches(examination_id,content_hash) where content_hash<>'';
create index auth_sessions_expiry_idx on public.auth_sessions(expires_at);

create table public.otp_challenges (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  otp_hash text not null,
  expires_at timestamptz not null,
  attempts integer not null default 0 check(attempts between 0 and 5),
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index otp_challenge_student_created_idx on public.otp_challenges(student_id, created_at desc);

create or replace function public.create_otp_challenge(p_student uuid,p_challenge uuid,p_otp_hash text)
returns boolean language plpgsql security definer set search_path=public as $$
declare v_recent integer; v_hourly integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_student::text,0));
  delete from otp_challenges where student_id=p_student and created_at<now()-interval '1 day';
  select count(*) into v_recent from otp_challenges where student_id=p_student and created_at>=now()-interval '60 seconds';
  select count(*) into v_hourly from otp_challenges where student_id=p_student and created_at>=now()-interval '1 hour';
  if v_recent>0 or v_hourly>=5 then return false; end if;
  insert into otp_challenges(id,student_id,otp_hash,expires_at) values(p_challenge,p_student,p_otp_hash,now()+interval '5 minutes');
  return true;
end $$;
revoke all on function public.create_otp_challenge(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.create_otp_challenge(uuid,uuid,text) to service_role;

create or replace function public.replace_result_dataset(p_admin uuid, p_filename text, p_content_hash text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_exam uuid; v_batch uuid; v_count integer; item jsonb;
begin
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'No valid result rows'; end if;
  insert into examinations(name,academic_year,status) values ('Examination Results',extract(year from now())::text,'draft')
    on conflict do nothing;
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
    insert into results(examination_id,student_id,upload_batch_id,roll_number,marks_obtained,maximum_marks)
      select v_exam,s.id,v_batch,item->>'rollNumber',(item->>'totalMarksObtained')::numeric,(item->>'maximumMarks')::numeric
      from students s where s.phone_lookup_hash=item->>'phoneHash';
  end loop;
  select count(*) into v_count from results where examination_id=v_exam;
  insert into audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    values(p_admin,'results.imported','upload_batch',v_batch,jsonb_build_object('recordCount',v_count));
  return jsonb_build_object('examinationId',v_exam,'batchId',v_batch,'recordCount',v_count);
end $$;
revoke all on function public.replace_result_dataset(uuid,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.replace_result_dataset(uuid,text,text,jsonb) to service_role;

create or replace function public.verify_otp_challenge(p_challenge uuid,p_otp_hash text)
returns uuid language plpgsql security definer set search_path = public as $$
declare c otp_challenges%rowtype;
begin
  select * into c from otp_challenges where id=p_challenge for update;
  if not found or c.consumed_at is not null or c.expires_at<=now() or c.attempts>=5 then return null; end if;
  update otp_challenges set attempts=attempts+1,
    consumed_at=case when otp_hash=p_otp_hash then now() else consumed_at end where id=p_challenge;
  if c.otp_hash=p_otp_hash then return c.student_id; end if;
  return null;
end $$;
revoke all on function public.verify_otp_challenge(uuid,text) from public, anon, authenticated;
grant execute on function public.verify_otp_challenge(uuid,text) to service_role;

create or replace function public.set_result_publication(p_admin uuid,p_published boolean)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_exam uuid; v_status text;
begin
  if not exists(select 1 from admin_profiles where user_id=p_admin) then raise exception 'Admin authorization required'; end if;
  update examinations set status=case when p_published then 'published' else 'draft' end,updated_at=now()
    returning id,status into v_exam,v_status;
  if v_exam is null then return null; end if;
  insert into audit_logs(actor_user_id,action,entity_type,entity_id)
    values(p_admin,case when p_published then 'results.published' else 'results.unpublished' end,'examination',v_exam);
  return jsonb_build_object('examinationId',v_exam,'status',v_status);
end $$;
revoke all on function public.set_result_publication(uuid,boolean) from public, anon, authenticated;
grant execute on function public.set_result_publication(uuid,boolean) to service_role;

alter table public.auth_sessions enable row level security;
alter table public.otp_challenges enable row level security;

grant usage on schema public to authenticated;
grant select on public.results, public.students, public.examinations, public.admin_profiles, public.upload_batches, public.audit_logs to authenticated;
create policy student_reads_self on public.students for select to authenticated
  using (auth_user_id = auth.uid());
create policy student_reads_own_published_result on public.results for select to authenticated
  using (student_id in (select id from public.students where auth_user_id = auth.uid())
    and examination_id in (select id from public.examinations where status = 'published'));
create policy student_reads_exam_status on public.examinations for select to authenticated
  using (status = 'published');
create or replace function public.is_portal_admin() returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from public.admin_profiles where user_id=auth.uid())
$$;
grant execute on function public.is_portal_admin() to authenticated;
create policy admin_reads_profiles on public.admin_profiles for select to authenticated using (user_id=auth.uid());
create policy admin_reads_students on public.students for select to authenticated using (public.is_portal_admin());
create policy admin_reads_examinations on public.examinations for select to authenticated using (public.is_portal_admin());
create policy admin_reads_results on public.results for select to authenticated using (public.is_portal_admin());
create policy admin_reads_batches on public.upload_batches for select to authenticated using (public.is_portal_admin());
create policy admin_reads_audit on public.audit_logs for select to authenticated using (public.is_portal_admin());

-- Session and OTP rows are never accessible directly from browser roles. API owns writes and
-- authorization. Admin/student app traffic must use the server API.
