# JOAT Post Portal

JOAT Post Portal is a static browser application backed by two Supabase Edge Functions. It supports account registration/login, custom sessions, PDF, XLSX, HTML and JSON document exchange, online examinations, complaint submission, password changes, an owner overview, and a public Learning TV playlist on the login page.

## Important architecture and security notes

- The browser contains only the Supabase project URL and **publishable** key. Never place the Supabase service-role key or `OWNER_SETUP_KEY` in browser files.
- The portal uses opaque random bearer tokens stored as SHA-256 hashes in `public.portal_sessions`; it does not use Supabase Auth JWTs.
- `supabase/config.toml` sets `verify_jwt = false` for the two functions so the Supabase gateway does not reject the portal's custom tokens. Each function independently verifies the token against the database before granting access.
- Both functions require the Supabase `SUPABASE_SERVICE_ROLE_KEY` environment variable, supplied by Supabase at runtime. Do not commit or distribute it.
- `portal_server_now()` provides PostgreSQL's clock for session and document expiry decisions.
- Documents are stored in the private `joat-document-exchange` bucket. Downloads use short-lived signed URLs.
- The upload dropdown contains exactly five categories: Examination Papers (PDF), Assessment Sheets (XLSX), Attendance Sheets (XLSX), Online Examination Papers (HTML), and Marked Examination Scripts (PDF). Completed online answers are generated as JSON and submitted automatically to the original sender as an internal exchange type; students do not need to download or upload JSON manually. Recipient lists are imported from XLSX files.

## Project files

- `index.html`, `login.html`, `register.html`, `dashboard.html`: browser pages.
- `js/app.js`: shared API, session, error and utility services.
- `js/auth.js`: registration, login and browser-side password validation.
- `js/dashboard.js`: document exchange UI, recipient import, password changes, complaints and owner dashboard.
- `js/learning-tv-config.js` and `js/learning-tv.js`: public YouTube playlist loaded dynamically from the JOAT Learning TV Google Sheet; no portal login or Supabase database storage is required for the playlist.
- `supabase/functions/joat-auth/index.ts`: registration, owner setup, login, session verification, logout and password changes.
- `supabase/functions/joat-documents/index.ts`: secure document exchange, returns, complaints and owner reporting.
- `supabase/migrations/`: database schema, security and document-category migrations.

## Deploy to the linked Supabase project

Run these commands from this project folder in PowerShell. They require the Supabase CLI and an authenticated Supabase CLI session.

1. Link the project if it is not already linked:

   ```powershell
   supabase login
   supabase link --project-ref vuyzyccmfywigxwbznjx
   ```

2. Apply pending database migrations. The migrations are additive and do not delete account or document records:

   ```powershell
   supabase db push
   ```

   The original document migration now includes the core account/session prerequisites for clean installations. The later repair migration safely re-creates the authoritative clock and core grants for an already-linked installation.

3. Deploy both custom-token functions with gateway JWT verification disabled (the project config also records this setting):

   ```powershell
   supabase functions deploy joat-auth --no-verify-jwt
   supabase functions deploy joat-documents --no-verify-jwt
   ```

4. Set the one-time owner setup secret in Supabase. Use a long, random value and keep it private:

   ```powershell
   supabase secrets set OWNER_SETUP_KEY="REPLACE_WITH_A_LONG_RANDOM_SECRET"
   ```

5. Create the first owner account from PowerShell:

   ```powershell
   .\create-owner.ps1
   ```

   The script prompts for the setup key and administrator password without printing the password. The owner reference ID is `JOAT-OWNER`.

6. Serve the static site from a local web server or deploy it to your HTTPS static host. Avoid opening the HTML files with `file://`; browser security and API requests work best over HTTP/HTTPS. For local testing, for example:

   ```powershell
   py -m http.server 8080
   ```

   Then open `http://localhost:8080`.

## Local verification

Node.js 18 or later is recommended. Run:

```powershell
node tests\run-tests.cjs
```

The local test suite checks JavaScript syntax, custom-session error handling, function configuration, migration prerequisites, and frontend/backend feature wiring. It does not connect to the live Supabase project, execute SQL remotely, or deploy Edge Functions. After deployment, verify the public Learning TV playlist on `login.html`, registration/login, dashboard refresh, upload/download, return, password change, complaints, and owner access with test accounts.

## Operational notes

- Sessions last eight hours. The server checks expiry using PostgreSQL time.
- Documents expire after 48 hours. Individual files are limited to 10 MiB, a batch to 20 MiB, and a batch to 30 recipients.
- `question` (Examination Papers) accepts PDF only; `prepared` (Online Examination Papers) accepts JOAT HTML only; `assessment` and `attendance` accept XLSX only; `marked` accepts PDF only.
- For `marked`, `report` and internal `online_answers` batches, one file is assigned to each recipient in the same order as the Reference IDs. Other document categories deliver each selected file to every listed recipient.
- Online examination HTML is rendered inside the portal without executing uploaded HTML. On Complete or timer expiry, the student answers are locked and submitted as a JSON answer record to the original sender. The JSON retains the exact original examination filename as metadata. If the network is unavailable, a retry control is shown.
- A recipient can return a completed manual PDF against an active incoming `question` or `prepared` delivery. The returned script is sent to the original sender as a new `marked` PDF document.
- Original uploaded filenames are retained exactly in document metadata; storage object names are separate internal paths.
- `supabase/.temp`, local secrets, and backups are intentionally excluded from the clean distribution archive.
