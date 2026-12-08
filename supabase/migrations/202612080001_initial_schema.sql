create extension if not exists pgcrypto;

create table public.admin_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  created_at timestamptz not null default now()
);

create table public.examinations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  academic_year text not null,
  status text not null default 'draft' check (status in ('draft','published')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index one_examination_per_deployment on public.examinations ((true));

create table public.students (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users(id) on delete set null,
  full_name text not null,
  phone_e164 text not null check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  phone_lookup_hash text not null check (phone_lookup_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index students_phone_lookup_idx on public.students(phone_lookup_hash);

create table public.upload_batches (
  id uuid primary key default gen_random_uuid(),
  examination_id uuid not null references public.examinations(id) on delete cascade,
  uploaded_by uuid not null references public.admin_profiles(user_id),
  original_filename text not null,
  status text not null check (status in ('previewed','imported','rejected','replaced')),
  row_count integer not null default 0 check (row_count >= 0),
  created_at timestamptz not null default now()
);

create table public.results (
  id uuid primary key default gen_random_uuid(),
  examination_id uuid not null references public.examinations(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  upload_batch_id uuid not null references public.upload_batches(id),
  roll_number text not null,
  marks_obtained numeric(9,2) not null check (marks_obtained >= 0),
  maximum_marks numeric(9,2) not null check (maximum_marks > 0),
  percentage numeric(6,2) generated always as (round((marks_obtained / maximum_marks) * 100, 2)) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint result_marks_in_range check (marks_obtained <= maximum_marks),
  constraint results_roll_unique_per_exam unique (examination_id, roll_number),
  constraint results_student_unique_per_exam unique (examination_id, student_id)
);
create index results_student_exam_idx on public.results(student_id, examination_id);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_logs_created_idx on public.audit_logs(created_at desc);

alter table public.admin_profiles enable row level security;
alter table public.examinations enable row level security;
alter table public.students enable row level security;
alter table public.upload_batches enable row level security;
alter table public.results enable row level security;
alter table public.audit_logs enable row level security;

-- No anon/authenticated grants are created in this baseline. The API uses server credentials
-- only after verifying a session and applying route-level authorization. Later migrations
-- add narrowly scoped student self-read policies and admin policies as auth flows land.
