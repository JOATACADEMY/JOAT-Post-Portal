-- Preserve the ReportPro source paper filename and store the student's rendered PDF submission.
alter table public.portal_online_exams
  add column if not exists original_filename text not null default 'JOAT_Examination.html';

alter table public.portal_online_exam_submissions
  add column if not exists pdf_storage_path text,
  add column if not exists pdf_filename text;

create index if not exists idx_portal_exam_submissions_pdf
  on public.portal_online_exam_submissions(exam_assignment_id)
  where pdf_storage_path is not null;

comment on column public.portal_online_exam_submissions.pdf_storage_path is
  'Private Storage path for the browser-rendered PDF submission; only the assigning teacher can receive a signed download URL.';
