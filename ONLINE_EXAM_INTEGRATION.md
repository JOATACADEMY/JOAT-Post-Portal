# JOAT Online Examination Integration

This integration keeps examination authoring, answer marking and result generation in **JOAT ReportPro**. JOAT Post Portal handles secure distribution and collection only.

## End-to-end workflow

1. In JOAT ReportPro, prepare the examination using the existing manual-entry, PDF-import and question-bank workflow.
2. Choose **Online - browser examination** and generate the individual student HTML papers. Each generated paper carries the exam ID, student ID and its exact generated filename in its embedded `JOAT-EXAM-1` data. The private answer key is not embedded.
3. In JOAT Post Portal, upload the individual HTML files under **Online Examination Papers**. Select exactly one HTML file per student and enter the students' Reference IDs in the same order as the selected files. The portal now assigns each file to only its matching recipient; it no longer broadcasts each student's personal HTML file to the whole class.
4. A student opens the incoming HTML paper in the portal. The portal reads the embedded JSON data and renders the exam without executing the uploaded HTML. It provides the timer, responsive answer fields and browser-local autosave.
5. On completion or timeout, the portal creates a JSON answer file containing the exam ID, student ID, exact original HTML filename and original delivery ID. It uploads that JSON to the teacher who issued the paper and marks the original examination delivery as returned.
6. In JOAT ReportPro, open the same saved examination and use **Import Completed PDF Scripts** (the picker also accepts JSON browser-answer files). ReportPro checks the exam ID, student ID and exact original filename against the generated student-paper record.
7. Use **Mark / Review Scripts**. Objective questions with a saved correct answer are automatically marked; written/theory questions or questions configured for teacher marking are sent through the existing teacher-marking dialog.
8. Use **Export Marked PDF Scripts** to create one marked PDF per student. Each PDF includes student identity, questions, submitted answers, awarded marks and the original examination filename in PDF metadata.
9. Upload the individual PDFs under **Marked Examination Scripts** in JOAT Post Portal, matching each PDF to its student's Reference ID. Students can then download their marked scripts.

## Important matching rules

- Do not rename an individual HTML examination paper after ReportPro generates it. Its exact filename is the return/import identity.
- When uploading a class set of HTML papers, select one file per student and enter Reference IDs in the same order. The portal enforces equal file and recipient counts.
- The portal validates each answer JSON against the original active delivery: the source delivery must belong to the signed-in student, the original file must be an active prepared HTML paper, the filename must match exactly, the exam ID and student ID must match the embedded paper, and the answer must be returned to the issuing teacher.
- Marked PDF scripts are exported individually so they can be matched to students in the portal. Do not upload one combined class PDF as if it were one file per student.
- No database migration is required for these code changes.

## Deployment

1. Publish the updated static portal files through the existing GitHub-to-Cloudflare Pages workflow.
2. From the portal project root, deploy the updated Supabase Edge Function:

   ```powershell
   supabase functions deploy joat-documents
   ```

3. Replace the existing `examination_page.py` module in the JOAT ReportPro application with the supplied updated `examination_page(5).py` file (rename it to the module's existing filename when installing it).
4. Test with one teacher and one student account first: upload one HTML paper, complete it, confirm the teacher receives one JSON file, import and mark it in ReportPro, export one marked PDF, upload it and confirm the student can download it.

The local checks validate JavaScript syntax, existing portal tests and Python compilation. Live delivery still requires deployment and testing with the connected Supabase project and actual ReportPro desktop environment.
