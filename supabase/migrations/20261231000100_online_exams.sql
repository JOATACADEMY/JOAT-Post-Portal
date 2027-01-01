-- Permit JOAT browser exam files in the existing private bucket.
update storage.buckets set allowed_mime_types = array['application/pdf','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','text/html','application/json'] where id = 'joat-document-exchange';
