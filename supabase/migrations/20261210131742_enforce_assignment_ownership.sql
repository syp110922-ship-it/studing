-- Enforce that a response belongs to the learner assigned to that task.
alter table public.assignments
  add constraint assignments_id_student_account_key unique (id, student_account_id);

alter table public.assignment_submissions
  drop constraint if exists assignment_submissions_assignment_id_fkey,
  drop constraint if exists assignment_submissions_student_account_id_fkey;

alter table public.assignment_submissions
  add constraint assignment_submissions_assigned_student_fkey
    foreign key (assignment_id, student_account_id)
    references public.assignments (id, student_account_id)
    on delete cascade,
  add constraint assignment_submissions_submission_time_check
    check ((status in ('submitted', 'graded')) = (submitted_at is not null)),
  add constraint assignment_submissions_grade_result_check
    check (status <> 'graded' or grade_result is not null);
