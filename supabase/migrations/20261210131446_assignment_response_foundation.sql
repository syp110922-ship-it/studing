-- Assignment identity, private answer keys, and student responses.
-- Client roles intentionally have no table access: the app currently uses a
-- name/birthday session rather than Supabase Auth. A trusted Edge Function
-- must be added before student/mentor workflows are wired to these tables.

create table if not exists public.assignments (
  id uuid primary key default gen_random_uuid(),
  qr_token uuid not null default gen_random_uuid() unique,
  mentor_account_id uuid not null references public.accounts(id) on delete restrict,
  student_account_id uuid not null references public.accounts(id) on delete restrict,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  due_date date,
  question_count smallint not null check (question_count between 1 and 50),
  status text not null default 'draft' check (status in ('draft', 'published', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists assignments_student_status_idx
  on public.assignments (student_account_id, status, due_date);

create table if not exists public.assignment_answer_keys (
  assignment_id uuid primary key references public.assignments(id) on delete cascade,
  answers jsonb not null check (
    jsonb_typeof(answers) = 'array'
    and jsonb_array_length(answers) between 1 and 50
  ),
  updated_at timestamptz not null default now()
);

create table if not exists public.assignment_submissions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  student_account_id uuid not null references public.accounts(id) on delete restrict,
  answers jsonb not null default '[]'::jsonb check (
    jsonb_typeof(answers) = 'array'
    and jsonb_array_length(answers) between 1 and 50
  ),
  status text not null default 'draft' check (status in ('draft', 'submitted', 'graded')),
  grade_result jsonb,
  submitted_at timestamptz,
  graded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (assignment_id, student_account_id),
  check ((status = 'graded') = (graded_at is not null))
);

create index if not exists assignment_submissions_student_idx
  on public.assignment_submissions (student_account_id, updated_at desc);

alter table public.assignments enable row level security;
alter table public.assignment_answer_keys enable row level security;
alter table public.assignment_submissions enable row level security;

revoke all on table public.assignments, public.assignment_answer_keys, public.assignment_submissions from anon, authenticated;
grant all on table public.assignments, public.assignment_answer_keys, public.assignment_submissions to service_role;

comment on table public.assignments is 'Assignment metadata; qr_token is a non-sequential public lookup token, not the database primary key.';
comment on table public.assignment_answer_keys is 'Private grading keys. Never expose this table to student clients.';
comment on table public.assignment_submissions is 'One editable response record per student and assignment; grading is server-owned.';
