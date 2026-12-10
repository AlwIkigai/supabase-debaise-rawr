# Device War Event Server contract

The application is a static Vite SPA. `/` accepts a join code, `/?join=ABC123` opens a public lobby, and `/?admin=1` opens the admin interface. The QR encodes the same absolute public lobby URL. The frontend reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` at build time. These are the only Supabase values the browser needs.

## Supabase Auth and authorization

- The project enables Anonymous Sign-Ins for participants. Reuse the anonymous session across refreshes. Clearing the session creates a different identity on the next sign-in.
- The designated admin uses an invited, confirmed Supabase Auth email/password account. The database stores one admin UUID and checks it on every admin operation, along with email confirmation, non-anonymous status, and whether the account is banned. Call `is_event_admin()` after sign-in and when restoring a session.
- Supabase Auth uses `https://supabase-debaise-rawr.vercel.app` as its production Site URL. The frontend must handle invite and recovery callbacks so the confirmed, allowlisted admin can set a password using `supabase.auth.updateUser({ password })` in the authenticated session. The app has no admin registration flow.

## Public `events` table

| Column | PostgreSQL type | Contract |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `name` | `text` | Trimmed, 1–80 characters |
| `join_code` | `text` | Unique, immutable, six uppercase ASCII letters or digits (`^[A-Z0-9]{6}$`) |
| `status` | `text` | `lobby`, `active`, or `completed` |
| `participant_count` | `integer` | Nonnegative count of distinct registered participants |
| `created_at` | `timestamptz` | Server-assigned creation timestamp |

RLS and explicit grants allow `anon` and `authenticated` to read these public event fields, including shareable join codes. Anyone with the browser publishable key can list event summaries. All browser writes go through the RPCs below.

## Teams and participant records

| Table | Fields | Access |
| --- | --- | --- |
| `public.teams` | `id uuid`, `event_id uuid`, `name text`, `position smallint`, `participant_count integer` | Public read through the Data API. Writes use the event RPCs. |
| `device_war_private.participants` | `event_id uuid`, `user_id uuid`, `team_id uuid`, `joined_at timestamptz` | Server only. Unique by `(event_id, user_id)`. |
| `device_war_private.event_admin` | `singleton boolean`, `user_id uuid` | Server only. One designated admin. |

Each event starts with **Red** and **Blue** teams. The server assigns a new participant to the team with the fewest registrations and breaks ties by `position`. Individual assignments stay server-side. Browsers can display the public team counts.

## Supabase RPCs

All functions are in the `public` schema. Mutation RPCs return `SETOF public.events` with exactly one row on success. Use stable SQLSTATEs for the client to distinguish errors.

| RPC | Access | Behaviour |
| --- | --- | --- |
| `is_event_admin()` → `boolean` | `authenticated` | Returns whether the caller is the designated, confirmed admin. |
| `create_event(p_name text)` | Admin | Trims and validates the name. Generates the join code server-side and retries uniqueness collisions. Starts in `lobby` with zero participants and both teams. |
| `transition_event(p_event_id uuid, p_expected_status text, p_next_status text)` | Admin | Changes `lobby → active → completed`. Rejects stale or invalid transitions atomically. Sending the same transition again after it has succeeded is safe. |
| `join_event(p_join_code text)` | Anonymous Auth user | Normalizes the code. Registers `auth.uid()` at most once per event and assigns a team. Accepts new joins in `lobby` or `active`. A previously registered participant can return after completion. |

- Use `42501` for a caller lacking permission, `P0002` for a missing event, `22023` for invalid input, and `23514` for an event-state conflict.
- Joins and transitions serialize on the event row. The first registration updates the event and team counts in the same transaction. Repeated joins return the current row without incrementing.
- Public RPCs run as the caller and delegate to permission-checked functions in the private schema. Both sets of functions use an empty `search_path`.

## Client read and Realtime behaviour

- Public lobby fetch: `events.select(...).eq('join_code', code).maybeSingle()`. Viewing alone does not register a participant. Joining uses an anonymous Auth session in a separate client storage key so the host can test the public lobby while signed in as admin.
- The admin dashboard lists public events by `created_at` descending after verifying admin authorization.
- Subscribe to `postgres_changes` on `public.events` for status and registrations. The public lobby filters updates by `id=eq.<event-id>`. The admin dashboard listens for inserts and updates. For team counts, fetch `teams` by `event_id` ordered by `position`, and subscribe to `UPDATE` on `public.teams` with `event_id=eq.<event-id>`. Fetch the current database state on subscription and after reconnection. Counts remain visible after completion.
- Supabase owns schema, policies, Auth settings and publication. Vercel owns build configuration and production environment variables. Application code uses the interfaces above.

## Migration ownership and verification

- `supabase/migrations/20261210114820_device_war_event_server.sql` matches the Device War migration recorded in the hosted project. Use the hosted migration ledger to determine what is pending.
- `supabase/tests/device_war_event_server.sql` runs as `postgres` and rolls back its fixtures. It covers authorization, public reads, join retries, team counts, lifecycle transitions, and publication membership.
