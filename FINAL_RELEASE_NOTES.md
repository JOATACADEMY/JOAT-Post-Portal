# JOAT Post Portal — Final Examination Workflow Update

## Included
- Complete JOAT Post Portal website source and assets.
- Supabase migrations and both Edge Functions.
- HTML examination-question viewer using an isolated iframe.
- Online examination publishing, student answer submission, and teacher results.
- Automatic JSON answer submission to the publishing teacher through the authenticated `online-exam-submit` action.
- Original ReportPro-generated examination filename is retained exactly. The teacher's downloaded answer payload uses the original filename, including its extension; student and examination identifiers remain inside the JSON payload.
- Existing document categories remain aligned: Examination Question (HTML), Prepared Examination (PDF), Excel document categories (XLSX), and PDF script/report categories.

## Local verification
Run from the project folder:

```powershell
node tests/run-tests.cjs
```

The local suite checks JavaScript syntax, frontend/backend action wiring, HTML/PDF/XLSX format alignment, migrations, and the online examination workflow.

## Deployment note
Local tests do not prove live Supabase operation. The updated `supabase/functions/joat-documents/index.ts` must be deployed to the existing Supabase project for the filename-preservation field to be returned to the teacher. No migration is required because the original filename is stored within the existing `exam_payload` JSON column.
