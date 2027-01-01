# JOAT-Post-Portal HTML examination preview fix

## What was fixed
The document viewer previously opened uploaded HTML files directly in an iframe. If a file had been stored with an incorrect Storage content type such as `text/plain`, the browser displayed the HTML source instead of rendering the examination.

The viewer now:
1. Fetches the signed HTML document URL.
2. Reads the response as text.
3. loads the text into an isolated iframe using `srcdoc`, forcing HTML parsing regardless of the stored MIME metadata.
4. Allows the scripts needed by ReportPro examination papers, the print dialog, and answer-file downloads.
5. Keeps `allow-same-origin` disabled so uploaded HTML cannot access the portal's origin, cookies, or DOM.

The existing upload function already stores new Examination Question files with `text/html`. Prepared Examination remains PDF.

## Files changed
- `js/dashboard.js` — fixed HTML document rendering and awaited the preview load.
- `tests/run-tests.cjs` — added checks for the safe `srcdoc` preview behavior.

## Local checks
Run:
```powershell
node tests/run-tests.cjs
```
All local checks passed when this package was prepared. Live website testing is still required.

## Deployment
1. Upload the contents of this project folder to the root of the existing GitHub repository and commit.
2. Wait for Cloudflare Pages to finish deploying the website.
3. The Edge Function source is included and already sets HTML uploads to `text/html`. Deploy it from the project root only if the Edge Function source in GitHub is the one you intend to publish:
```powershell
supabase functions deploy joat-documents
```
4. Do not run `supabase db push`; the required database migrations were already applied.

## Test
Sign in to the portal and view an existing HTML Examination Question. It should render the examination interface rather than source code. Test Start Examination, answer selection, Save answers (JSON), and Save work as PDF / Print. Then test a newly uploaded HTML paper as well.
