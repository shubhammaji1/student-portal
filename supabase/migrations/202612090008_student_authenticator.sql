-- Students verify an email address once, enroll a TOTP authenticator, then use
-- that authenticator for passwordless sign-in without SMS delivery.
alter table public.students
  add column if not exists email text,
  add column if not exists totp_secret_encrypted text,
  add column if not exists totp_enabled boolean not null default false,
  add column if not exists totp_last_step bigint,
  add column if not exists totp_failed_attempts integer not null default 0,
  add column if not exists totp_locked_until timestamptz;

create unique index if not exists students_email_unique
  on public.students(lower(email)) where email is not null;

-- Existing SMS-created sessions must not bypass authenticator enrollment.
delete from public.auth_sessions where role='student';

create table if not exists public.student_email_setup_challenges (
  id uuid primary key,
  student_id uuid not null references public.students(id) on delete cascade,
  email text not null,
  otp_hash text not null,
  expires_at timestamptz not null default now()+interval '10 minutes',
  attempts integer not null default 0 check(attempts between 0 and 5),
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists student_email_setup_student_created_idx
  on public.student_email_setup_challenges(student_id,created_at desc);

create table if not exists public.student_totp_setup_challenges (
  id uuid primary key,
  student_id uuid not null references public.students(id) on delete cascade,
  encrypted_secret text not null,
  expires_at timestamptz not null default now()+interval '10 minutes',
  attempts integer not null default 0 check(attempts between 0 and 5),
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.student_email_setup_challenges enable row level security;
alter table public.student_totp_setup_challenges enable row level security;
revoke all on public.student_email_setup_challenges,public.student_totp_setup_challenges from public,anon,authenticated;
grant select,insert,update,delete on public.student_email_setup_challenges,public.student_totp_setup_challenges to service_role;
grant select,update on public.students to service_role;

create or replace function public.create_student_email_setup_challenge(
  p_student uuid,p_email text,p_challenge uuid,p_otp_hash text
) returns boolean language plpgsql security definer set search_path=public as $$
declare v_recent integer; v_hourly integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_student::text,1));
  delete from public.student_email_setup_challenges
    where student_id=p_student and created_at<now()-interval '1 day';
  select count(*) into v_recent from public.student_email_setup_challenges
    where student_id=p_student and created_at>=now()-interval '60 seconds';
  select count(*) into v_hourly from public.student_email_setup_challenges
    where student_id=p_student and created_at>=now()-interval '1 hour';
  if v_recent>0 or v_hourly>=5 then return false; end if;
  insert into public.student_email_setup_challenges(id,student_id,email,otp_hash)
    values(p_challenge,p_student,lower(trim(p_email)),p_otp_hash);
  return true;
end $$;
revoke all on function public.create_student_email_setup_challenge(uuid,text,uuid,text) from public,anon,authenticated;
grant execute on function public.create_student_email_setup_challenge(uuid,text,uuid,text) to service_role;

create or replace function public.verify_student_email_setup_challenge(p_challenge uuid,p_otp_hash text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare c public.student_email_setup_challenges%rowtype;
begin
  select * into c from public.student_email_setup_challenges where id=p_challenge for update;
  if not found or c.consumed_at is not null or c.expires_at<=now() or c.attempts>=5 then return null; end if;
  if c.otp_hash<>p_otp_hash then
    update public.student_email_setup_challenges set attempts=attempts+1 where id=p_challenge;
    return null;
  end if;
  if not exists(select 1 from public.students where id=c.student_id and lower(email)=c.email) then
    update public.student_email_setup_challenges set attempts=5 where id=p_challenge;
    return null;
  end if;
  update public.student_email_setup_challenges set consumed_at=now() where id=p_challenge;
  return jsonb_build_object('studentId',c.student_id,'email',c.email);
end $$;
revoke all on function public.verify_student_email_setup_challenge(uuid,text) from public,anon,authenticated;
grant execute on function public.verify_student_email_setup_challenge(uuid,text) to service_role;

create or replace function public.activate_student_totp_setup(p_challenge uuid,p_step bigint)
returns uuid language plpgsql security definer set search_path=public as $$
declare c public.student_totp_setup_challenges%rowtype; v_student uuid;
begin
  select * into c from public.student_totp_setup_challenges where id=p_challenge for update;
  if not found or c.consumed_at is not null or c.expires_at<=now() or c.attempts>=5 then return null; end if;
  update public.students set totp_secret_encrypted=c.encrypted_secret,totp_enabled=true,totp_last_step=p_step
    where id=c.student_id and not totp_enabled returning id into v_student;
  if v_student is null then return null; end if;
  update public.student_totp_setup_challenges set consumed_at=now() where id=p_challenge;
  return v_student;
end $$;
revoke all on function public.activate_student_totp_setup(uuid,bigint) from public,anon,authenticated;
grant execute on function public.activate_student_totp_setup(uuid,bigint) to service_role;

create or replace function public.record_student_totp_failure(p_student uuid)
returns boolean language plpgsql security definer set search_path=public as $$
declare v_failures integer; v_locked_until timestamptz;
begin
  select totp_failed_attempts,totp_locked_until into v_failures,v_locked_until
    from public.students where id=p_student for update;
  if not found or (v_locked_until is not null and v_locked_until>now()) then return false; end if;
  v_failures:=v_failures+1;
  update public.students set totp_failed_attempts=v_failures,
    totp_locked_until=case when v_failures>=5 then now()+interval '15 minutes' else null end
    where id=p_student;
  return v_failures<5;
end $$;
revoke all on function public.record_student_totp_failure(uuid) from public,anon,authenticated;
grant execute on function public.record_student_totp_failure(uuid) to service_role;

create or replace function public.accept_student_totp_step(p_student uuid,p_step bigint)
returns boolean language plpgsql security definer set search_path=public as $$
declare v_last_step bigint; v_locked_until timestamptz;
begin
  select totp_last_step,totp_locked_until into v_last_step,v_locked_until
    from public.students where id=p_student and totp_enabled for update;
  if not found or (v_locked_until is not null and v_locked_until>now()) or p_step<=coalesce(v_last_step,-1) then return false; end if;
  update public.students set totp_last_step=p_step,totp_failed_attempts=0,totp_locked_until=null where id=p_student;
  return true;
end $$;
revoke all on function public.accept_student_totp_step(uuid,bigint) from public,anon,authenticated;
grant execute on function public.accept_student_totp_step(uuid,bigint) to service_role;
