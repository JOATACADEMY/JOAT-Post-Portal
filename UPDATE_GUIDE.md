# JOAT Post Portal update

## Changes
- Public Learning TV is now displayed below the login form. It loads the `Title` and `Link` columns from the configured JOAT Learning TV Google Sheet, starts the first playable video muted (to comply with browser autoplay rules), and provides playlist search, previous/next, manual refresh and automatic refresh every five minutes. It does not require login and does not store playlist rows or video files in Supabase. The Google Sheet must be published/shared so the browser can read its CSV output.
- Excel viewer: edit cells in a local workbook copy, then save an XLSX copy. The original download remains available. This is a basic grid, not the full Excel application; complex formatting, formulas and features may not round-trip. Open the original in Excel for full fidelity. Changes are not automatically uploaded. Send the saved file through the existing document upload workflow if needed.
- Select All toggles all selectable documents on/off.
- Owner dashboard: suspend, restore, or archive (delete from the active user list) ordinary users. Archive disables login and retains existing documents and account metadata; it is not permanent erasure. Owner accounts cannot be managed this way.
- Registration date, last successful login and explicit logout, and document counts. Logout is not recorded when a browser closes or a session expires. Earlier logout times are unavailable. Sent counts are documents, not recipient copies; received counts are deliveries marked received or returned. Recalled batches are excluded. The existing dashboard shows up to 200 most recent accounts.
- Adds three nullable timestamp columns and a count function. No workbook copies or per-login history are stored by this update. Database queries and normal document storage still use resources.

## Deploy
Back up your current project and database first. Extract this ZIP to a new folder, not over your working copy. Do not delete the existing Supabase project. In PowerShell, change to the extracted JOAT-Post-Portal folder, then run:
```
supabase link --project-ref vuyzyccmfywigxwbznjx
supabase db push --remote
supabase functions deploy joat-auth --no-verify-jwt
supabase functions deploy joat-documents --no-verify-jwt
py -m http.server 8080
```
Open http://localhost:8080 and sign in with your existing owner account. No new owner setup or setup key is needed. Apply the migration before deploying functions. Review any migration prompts before confirming. This update was checked locally for JavaScript syntax, TypeScript transpilation and existing static tests, not against your live Supabase project. Test with a non-owner test account before managing real users.


## December 31, 2026 portal repair update

This update preserves the existing Supabase project, schema, records, and application structure. It includes:

- Mobile-friendly in-app PDF rendering with PDF.js, page navigation, zoom controls, and an explanatory fallback with a download action. PDF.js is loaded from jsDelivr when a PDF is opened, so an internet connection is required for the viewer library.
- Account Settings now has a **Show Password** checkbox that reveals/hides the current, new, and confirmation password fields together.
- Jump Dash no longer ends automatically after 90 seconds or 10 passed obstacles; learners can continue until they hit an obstacle. Pause/Resume remains available.
- Login tokens are now stored in browser local storage so the account remains signed in after closing and reopening the browser. Existing sessionStorage-based sessions are migrated when possible. Server-side sessions are configured for up to 365 days; users should still sign out on shared devices.

### Deployment note

The frontend changes deploy through the connected GitHub repository and Cloudflare Pages. The updated `supabase/functions/joat-auth/index.ts` must also be deployed to the existing Supabase project for the longer server-side session lifetime to take effect. No database reset or migration is required for this update.

### Validation

The included local test suite and JavaScript syntax checks pass. Live PDF rendering on a phone and live Supabase authentication still need to be verified after deployment.


## JOAT Learning TV sound repair
- Removed the forced `mute=1` parameter from YouTube embeds so lessons are not deliberately muted.
- Kept YouTube playback controls enabled and added an **Enable Sound** control that requests unmute, full volume, and playback after a learner's tap.
- Browsers may block autoplay with sound until the learner interacts with the page; in that case, press Play and/or **Enable Sound**.
- Updated script cache versions on the home and login pages.


## December 31, 2026 — examination document categories and online answer delivery

- Replaced the upload dropdown with exactly five categories: Examination Papers, Assessment Sheets, Attendance Sheets, Online Examination Papers, and Marked Examination Scripts.
- Enforced PDF for manual examination papers and marked scripts, XLSX for assessment and attendance sheets, and JOAT HTML for online examination papers.
- Added an internal `online_answers` JSON exchange type. It is not an extra dropdown item: the online exam creates the JSON answer record and sends it to the original sender automatically when the student completes the paper or the timer expires. Failed submissions can be retried.
- Preserved the exact original uploaded filename in document metadata and included the original HTML examination filename in the answer JSON. Internal storage paths remain independently sanitised.
- Added a non-destructive Supabase migration to allow the internal `online_answers` type and the required JSON MIME type.

Apply `supabase db push --remote` before deploying the updated `joat-documents` function. Publish the updated static files through the connected GitHub/Cloudflare Pages deployment. Existing database records are retained.
