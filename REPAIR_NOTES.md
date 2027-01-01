# Repair notes — 30 December 2026

## Root causes found in the supplied archive

1. The portal's two Edge Functions called `public.portal_server_now()` but neither supplied migration created that function. The document migration also depended on `portal_accounts` and `portal_sessions` without defining the core tables.
2. The app uses custom opaque session tokens, but the project had no Supabase function configuration disabling gateway JWT verification. The custom tokens are verified by the Edge Functions themselves, so the gateway must not expect Supabase Auth JWTs.
3. The dashboard contained forms and controls for recipient-list import, password changes, complaints and owner reporting without corresponding browser/backend handlers.
4. The browser accepted legacy `.xls` files even though the server only accepted `.xlsx`.
5. Database lookup errors in session validation could be treated as invalid/expired sessions, masking infrastructure failures.

## Repairs made

- Added core account/session tables, indexes, RLS, service-role grants and the PostgreSQL authoritative clock function.
- Embedded the core prerequisites at the top of the original document migration for clean installs and added a later idempotent repair migration for projects where the original migration was already applied.
- Added `supabase/config.toml` with `verify_jwt = false` for both custom-token Edge Functions. Deployment instructions also explicitly use `--no-verify-jwt`.
- Updated session lookup errors to return server errors rather than falsely reporting an expired session.
- Added authenticated password change, retaining the current session while revoking other sessions.
- Added complaint submission/listing, admin complaint status updates and owner overview endpoints, with server-side owner authorization.
- Implemented the corresponding dashboard forms and owner dashboard.
- Implemented XLSX recipient-list import, aligned the upload controls with document-category-specific server validation (PDF, XLSX, HTML and JSON), and made Clear Selection controls visible.
- Added a return-completed-script workflow: recipients can send one PDF back to the sender as a new `marked` delivery and mark the original incoming delivery as returned.
- Made document API 401 responses clear the local session and redirect to login; network errors and HTTP 500 responses preserve the session.
- Updated browser cache versions, owner setup script path handling, feedback styles and operational documentation.

## Verification performed

- `node tests/run-tests.cjs`: passed.
- `node --check` on all browser JavaScript files: passed.
- TypeScript syntax transpilation for both Edge Functions: passed.
- TypeScript no-emit check using a minimal Deno/Supabase declaration shim: passed.
- `supabase/config.toml` parsed successfully and both function gateway JWT checks were confirmed false.
- Static migration checks confirmed the core tables, authoritative clock, document tables and complaint table are present, and no DROP/TRUNCATE statements were introduced.
- Automated session tests confirmed 401 clears and redirects, while network failures and HTTP 500 preserve the session.

## Not claimed / still requires deployment

The archive does not contain the Supabase service-role secret or a live database connection. Therefore the SQL migrations and Edge Functions could not be executed against the user's live Supabase project from this environment. Apply the migrations and deploy both functions using the commands in `README.md`, then perform the listed live smoke tests. No existing database records were deleted or reset during this repair.


## Additional repair — public Learning TV on login page

The supplied ZIP had `login.html` but did not include the Learning TV section or either Learning TV JavaScript file. The login page therefore had no markup or script capable of displaying the playlist.

Repairs made:
- Added the public Learning TV player and playlist below the existing login form without changing the login or registration handlers.
- Added a separate playlist configuration pointing to the user's JOAT Learning TV sheet and its `Title` / `Link` columns.
- Added CSV parsing, YouTube URL validation, playlist search, previous/next controls, manual refresh and five-minute refresh.
- The first playable video is loaded automatically with mute enabled because browsers generally block autoplay with sound.
- Added responsive styling and friendly loading/refresh error messages. The playlist is fetched directly by the browser; no playlist rows or video files are stored in Supabase.

The Google Sheet must be accessible for public CSV viewing. This local repair does not test the live Google Sheet or guarantee that individual YouTube videos allow embedding.
