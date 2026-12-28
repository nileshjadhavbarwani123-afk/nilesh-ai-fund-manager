# Supabase setup — NILESH AI Fund Manager

## Scope and safety

This setup is for account identity and a private **paper-trading journal only**. It does not grant Groww data entitlement, strategy authorization, or broker order access. Live orders remain disabled.

The app currently keeps its paper journal in the browser. The server's `/api/paper/journal` route intentionally returns `503 PAPER_SYNC_DISABLED_AUTH_REQUIRED`. Do not remove that guard until the server-side session design, integration tests, backup/restore checks, and two-user isolation tests have all passed.

## Phase 1 — create the Supabase project

1. Create a project in the Supabase dashboard and choose a strong database password.
2. Keep the project in a region suitable for the app's users.
3. In Project Settings → API, identify the Project URL and the publishable/anon key.
4. Never put the database password or service-role/secret key in browser code, GitHub, screenshots, or chat.
5. Do not add credentials to Render yet; the application integration is not enabled in this phase.

## Phase 2 — create the journal table

Review and apply `supabase/migrations/202612280001_create_private_paper_journals.sql` using the Supabase SQL Editor or a reviewed migration workflow.

The migration:
- creates one JSON journal row per authenticated Supabase user;
- ties `user_id` to `auth.users(id)`;
- enables and forces row-level security;
- grants table operations only to the authenticated role;
- applies SELECT, INSERT, UPDATE, and DELETE policies requiring `auth.uid() = user_id`;
- rejects non-object journal payloads and payloads larger than 1 MiB.

Do not disable RLS. Do not create a public policy. Do not use a service-role key in the app.

## Phase 3 — integration gate

Before enabling cloud sync, implementation must:
- use a maintained Supabase Auth client and validate identity server-side;
- use short-lived sessions, secure cookie handling, logout/revocation, rate limiting, CSRF and exact-origin protections;
- ensure database requests execute with the authenticated user's JWT so RLS is enforced;
- test two separate accounts against read/write/update/delete and prove cross-account access is denied;
- test expired and invalid sessions, oversized payloads, malformed JSON, and hostile origins;
- verify persistence across redeploy and document backup/restore;
- preserve the browser-local journal and provide export/import during rollout.

The service-role key must not be used as a shortcut around RLS. If a future server-side privileged operation is unavoidable, it must derive the user identity from a verified session and enforce ownership in every query.

## Current status

Preparation only. No Supabase project is connected, no credentials are configured, and cloud journal sync remains disabled. The user must create the project and apply the migration before integration can be configured and tested.
