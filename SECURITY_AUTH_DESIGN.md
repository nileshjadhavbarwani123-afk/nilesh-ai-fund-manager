# Authentication and per-user paper storage design

Status: Phase 1 preparation committed on a feature branch. Supabase is not connected; no authentication or cloud journal sync is active.

## Current safe state
- The unauthenticated `/api/paper/journal` GET and POST routes return 503.
- The browser-local paper journal is the only active journal.
- The app must never expose a shared server-side journal.
- Live strategy authorization and broker order routing remain disabled.

## Selected architecture
- Supabase Auth is the identity provider.
- Supabase-managed PostgreSQL stores the paper journal.
- The `paper_journals` table has one row per `auth.users` identity.
- Row Level Security (RLS) is enabled and forced. SELECT/INSERT/UPDATE/DELETE policies require `auth.uid() = user_id`.
- The client must never receive a service-role key. Database calls should execute under the authenticated user's JWT so RLS remains the ownership boundary.
- Schema migration: `supabase/migrations/202612280001_create_private_paper_journals.sql`.
- Setup and integration gates: `SUPABASE_SETUP.md`.

## Required implementation sequence

1. **Identity and sessions**
   - Use the maintained Supabase Auth client; do not invent a home-grown password protocol.
   - Validate identity server-side before serving protected journal data.
   - Use HTTPS-only, HttpOnly, Secure, SameSite cookies where the chosen server integration supports them; short session expiry; logout/revocation; login rate limiting.
   - Protect state-changing requests against CSRF and validate exact same-origin requests.
   - Return generic login failures and avoid account enumeration.
   - Never log credentials, session cookies, or authorization headers.

2. **Per-user ownership**
   - Every journal read/write must derive user ID from a verified session, never a client-supplied user ID.
   - Enforce ownership through RLS and in every server-side query/mutation.
   - Add tests proving user A cannot read, overwrite, export, or delete user B's journal.
   - Keep journal routes disabled until all ownership tests pass.

3. **Durable storage**
   - Use managed PostgreSQL with migrations, backups, and restore verification.
   - Do not use Render's ephemeral filesystem for durable journal records.
   - Do not store all users' journals in one process-global object or one unowned database row.

4. **Paper-trading safety**
   - Preserve the ₹10,000 paper starting capital as a clearly labelled paper-account setting, not a live balance.
   - Keep broker order routing disabled. Authentication must not enable strategy or live trading.
   - Require explicit user approval for any future action and retain WAIT on stale/unverified market data.

## Acceptance tests before enabling sync
- Missing/invalid/expired session is denied.
- Login throttling works and secrets never appear in responses or logs.
- Session cookie flags and logout invalidation are verified.
- CSRF and hostile-origin requests are denied.
- Two test users have isolated journals for list/read/write/export/delete.
- Database restart/redeploy preserves journal data.
- Backup and restore are tested.
- Live orders and strategy authorization remain disabled throughout.

Until these checks pass, browser-local storage and user-managed JSON backups remain the only supported paper-journal storage.
