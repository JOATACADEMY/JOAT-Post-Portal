-- Align the portal's document metadata with the five clean user-facing categories.
-- Completed online answers are an internal exchange type, not an upload dropdown item.
-- Existing records and documents are preserved.

alter table public.portal_batches
  drop constraint if exists portal_batches_document_type_check;
alter table public.portal_batches
  add constraint portal_batches_document_type_check check (
    document_type in (
      'attendance', 'assessment', 'behaviour', 'question', 'prepared',
      'marked', 'online_answers', 'report'
    )
  );

alter table public.portal_documents
  drop constraint if exists portal_documents_document_type_check;
alter table public.portal_documents
  add constraint portal_documents_document_type_check check (
    document_type in (
      'attendance', 'assessment', 'behaviour', 'question', 'prepared',
      'marked', 'online_answers', 'report'
    )
  );

update storage.buckets
set allowed_mime_types = array[
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/html',
  'application/json'
]
where id = 'joat-document-exchange';
