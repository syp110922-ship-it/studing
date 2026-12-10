-- A draft row can exist before the learner chooses any options.
alter table public.assignment_submissions
  drop constraint assignment_submissions_answers_check,
  add constraint assignment_submissions_answers_check
    check (
      jsonb_typeof(answers) = 'array'
      and jsonb_array_length(answers) between 0 and 50
    );
