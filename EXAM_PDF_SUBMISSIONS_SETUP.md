# Automatic online examination PDF submissions

## What changed

- The student's completed examination workspace is rendered to PDF in the browser using html2pdf.js. The PDF captures the page as the student saw it, including the visible question layout and entered answers.
- The original uploaded ReportPro HTML filename is retained as the basis of the PDF filename. The student's reference is appended to keep each student's file identifiable.
- The PDF is uploaded to the private `joat-document-exchange` Storage bucket and associated server-side with the exact examination assignment and its publishing teacher.
- Only the teacher who published the assignment (or an authorised portal administrator) can request its short-lived signed download URL.
- Teachers can download individual PDFs or use Select All / individual checkboxes and Download Selected PDFs. Unchecked submissions are skipped.
- The existing JSON answer download is retained for compatibility with JOAT ReportPro's Import Answer Scripts workflow.

## Deployment

1. Apply `supabase/migrations/20270101000200_exam_pdf_submissions.sql` to the same Supabase project used by this portal. Do this before deploying the updated Edge Function.
2. Deploy the updated `supabase/functions/joat-documents/index.ts` function (for example, `supabase functions deploy joat-documents`).
3. Publish the updated static portal files, including `dashboard.html`, `js/dashboard.js`, and `css/portal-plus.css`.
4. The dashboard loads html2pdf.js 0.10.1 from cdnjs. Students need an internet connection and access to cdnjs when submitting. If the portal's Content-Security-Policy is restricted, allow `https://cdnjs.cloudflare.com` in `script-src`.
5. Test with one teacher and one student account: publish a paper, submit answers, verify the PDF appears for the publishing teacher, and test both Select All and unchecking one file.

## Limits and behaviour

- PDF submissions are limited to 9 MB. Very large embedded images may exceed this limit.
- PDF rendering is performed by the student's browser to retain the visible HTML/CSS appearance. Browser-specific font rendering and page breaks can vary slightly.
- The teacher receives a signed download URL valid for two minutes. The PDF itself remains in private Storage.
- Existing submissions created before this update remain JSON-only; students must submit a new assignment to create a PDF. No historical PDF can be reconstructed from an answer JSON file alone.
