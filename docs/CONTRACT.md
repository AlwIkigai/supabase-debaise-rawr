# Device War Event Server contract

The application is a static Vite SPA. `/` accepts a join code, `/?join=ABC123` opens a public lobby, and `/?admin=1` opens the admin interface. The QR encodes the same absolute public lobby URL. The frontend reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` at build time. These are the only Supabase values the browser needs.

## Supabase Auth and authorization

- The Supabase session enables Anonymous Sign-Ins for participants and provisions the authorized admin as an email/password user. The app has no admin registration flow.
- Admin authorization uses an allowlist of Supabase user UUIDs controlled server-side. Anonymous Auth users also have the Postgres `authenticated` role, so that role alone never grants admin access.
- The browser calls `is_event_admin()` after password sign-in and when restoring a session. Each admin mutation independently verifies `auth.uid()` against the allowlist. Keep the allowlist and participant records inaccessible through the public Data API.

## Public `events` table

| Column | PostgreSQL type | Contract |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `name` | `text` | Trimmed, 1–80 characters |
| `join_code` | `text` | Unique, immutable, six uppercase ASCII letters or digits (`^[A-Z0-9]{6}$`) |
| `status` | `text` | `lobby`, `active`, or `completed` |
| `participant_count` | `integer` | Nonnegative count of distinct registered participants |
| `created_at` | `timestamptz` | Server-assigned creation timestamp |

Enable RLS. Grant `SELECT` to `anon` and `authenticated` and expose these public fields only. Join codes are public share links. Deny direct browser inserts, updates, and deletes, including for admins. Keep all writes inside the RPCs below. Add `public.events` to the `supabase_realtime` publication.

## Supabase RPCs

All functions are in the `public` schema. Mutation RPCs return `SETOF public.events` with exactly one row on success. Use stable SQLSTATEs for the client to distinguish errors.

| RPC | Access | Behaviour |
| --- | --- | --- |
| `is_event_admin()` → `boolean` | `authenticated` | Returns whether the caller's UUID is allowlisted. |
| `create_event(p_name text)` | Admin | Trims and validates the name. Generates the join code server-side and retries uniqueness collisions. Starts at `lobby` with count zero. |
| `transition_event(p_event_id uuid, p_expected_status text, p_next_status text)` | Admin | Changes `lobby → active → completed`. Rejects stale or invalid transitions atomically. Sending the same transition again after it has succeeded is safe. |
| `join_event(p_join_code text)` | `authenticated` | Normalizes the code. Registers `auth.uid()` at most once per event. Accepts new joins in `lobby` or `active`. A previously registered participant can return after completion. |

- Use `42501` for a caller lacking permission, `P0002` for a missing event, `22023` for invalid input, and `23514` for an event-state conflict.
- Enforce unique `(event_id, user_id)` in the participant store. Serialize joins and transitions on the event row so a concurrent join cannot slip past completion. Increment `participant_count` in the same transaction as the first registration. Repeated joins return the current row without incrementing.
- For `SECURITY DEFINER` RPCs, set an explicit empty `search_path`, qualify object references, and grant execution only to the roles documented above.

## Client read and Realtime behaviour

- Public lobby fetch: `events.select(...).eq('join_code', code).maybeSingle()`. Viewing alone does not register a participant. Joining creates an anonymous Auth session when needed and calls `join_event`.
- The admin dashboard lists public events by `created_at` descending after verifying admin authorization.
- Subscribe to `postgres_changes` on `public.events`. The public lobby filters updates by event ID. The admin dashboard listens for inserts and updates. Fetch the current database state on subscription and after reconnection. Counts represent registered participants across visits and remain visible after completion.
- Supabase owns schema, policies, Auth settings and publication. Vercel owns build configuration and production environment variables. Application code uses the interfaces above.
