# Debaise Rawr Event Server contract

The application is a static Vite SPA. The public landing page at `/` links to `/?join`, which lists open events and accepts a join code. `/?join=ABC123` opens a public lobby, and `/admin` opens the admin interface. Both the public lobby and the admin event view display a QR encoding the absolute public lobby URL. Viewing the QR requires no registration. The frontend reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` at build time. These are the only Supabase values the browser needs.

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
| `scheduled_start_at` | `timestamptz` | Unique kickoff instant for automatic rounds. NULL for host-run events. |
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

- `supabase/migrations/20261210114820_device_war_event_server.sql` matches the event server migration recorded in the hosted project. Use the hosted migration ledger to determine what is pending.
- `supabase/tests/device_war_event_server.sql` runs as `postgres` and rolls back its fixtures. It covers authorization, public reads, join retries, team counts, lifecycle transitions, and publication membership.

## Prong 2 gameplay interface

**Deployment status** · Live on the existing Supabase project. The hosted migration ledger records `supabase/migrations/20261210121647_device_war_gameplay.sql` and `supabase/migrations/20261210121909_device_war_eclipse_power.sql`. The Prong 1 migration remains live. `supabase/tests/device_war_gameplay.sql` tests the full gameplay flow with rollback-only fixtures.

### Gameplay tables

Types use PostgreSQL names. All tables below are in `public`. The database owns writes and maintains the aggregates.

| Table | Columns |
| --- | --- |
| `game_state` | `event_id uuid` (PK), `phase text`, `team_capacity integer`, `sun_active integer`, `moon_active integer`, `sun_waiting integer`, `moon_waiting integer`, `sun_health integer`, `moon_health integer`, `sun_score integer`, `moon_score integer`, `boss_health integer`, `boss_max_health integer`, `vote_eligible integer`, `votes_accept integer`, `votes_refuse integer`, `cooperation_passed boolean`, `sun_champion_id uuid?`, `moon_champion_id uuid?`, `sun_finale_ready boolean`, `moon_finale_ready boolean`, `updated_at timestamptz` |
| `game_players` | `id uuid` (game-scoped PK), `event_id uuid`, `faction text?`, `player_state text`, `queue_position integer?`, `xp integer`, `level integer`, `power integer`, `attack_count integer`, `joined_at timestamptz` |
| `game_sacrifices` | `event_id uuid`, `donor_player_id uuid` (PK), `recipient_player_id uuid`, `power_transferred integer`, `sacrificed_at timestamptz` |

`?` marks nullable fields. Factions are `sun` (Android) and `moon` (Apple). Player states are `active`, `waitlisted`, `spectator`, and `ghost`. Auth user IDs and individual votes stay private. Display projection can use player IDs for pseudonymous labels or avatars.

### Gameplay RPCs

Functions live in `public`. A mutation returning `SETOF` returns exactly one row on success, compatible with PostgREST `.single()`.

| RPC | Return type | Permission and behavior |
| --- | --- | --- |
| `game_configure(p_event_id uuid, p_team_capacity integer)` | `SETOF game_state` | Admin. Enable gameplay for a lobby event or change the per-faction capacity from 1 to 100. Call after the existing `create_event`. |
| `game_join(p_join_code text, p_device_os text, p_consented boolean)` | `SETOF game_players` | Anonymous Auth. Use `android`, `apple`, or `unsupported`. After explicit consent, send the detected OS. For declined consent send `unsupported` and `false`. The first join fixes faction and returns the player. Use this RPC instead of `join_event` for gameplay events. |
| `game_me(p_event_id uuid)` | `SETOF game_players` | Anonymous Auth. Zero or one row for the current session. Use `.maybeSingle()` on reconnect. |
| `game_my_vote(p_event_id uuid)` | `boolean` (nullable) | Anonymous Auth. Own vote, or null before voting. |
| `game_advance(p_event_id uuid, p_expected_phase text, p_next_phase text)` | `SETOF game_state` | Admin. Accepts `lobby → rivalry`, `rivalry → cooperation`, or `cooperation → sacrifice`. Both factions must have an active player to start. Cooperation must pass before Act III. |
| `game_attack(p_event_id uuid, p_attack_number integer)` | `SETOF game_players` | Active player in Rivalry. Send `attack_count + 1` and retry with the same number. One in-flight tap per client avoids out-of-order requests. |
| `game_technique(p_event_id uuid, p_attack_number integer, p_technique text, p_chant text default null)` | `SETOF game_players` | Active faction player. Use the next command number for an instant technique or to start a spell. Release that spell with the same number and its chant. A resolved command consumes its number exactly once. |
| `game_vote(p_event_id uuid, p_accept boolean)` | `SETOF game_state` | Active player in Cooperation. One current vote per player, editable until the vote passes. |
| `game_sacrifice(p_event_id uuid, p_recipient_player_id uuid, p_confirmed boolean)` | `SETOF game_players` | Active player in Sacrifice. Show a confirmation before sending `true`. The returned row is the donor, now a ghost. Retry against the same recipient safely. |
| `game_cast_finale(p_event_id uuid)` | `SETOF game_state` | One of the two champions in Eclipse. Each champion contributes once. Calls may be retried. |

### Host-run game rules and client behavior

- Device detection is browser-provided and best effort. After consent, classify iPhones as `apple` and Android phone browsers as `android`. Laptops, tablets, other unrecognized browsers and players who decline enter as spectators. Returning faction members on unsupported devices see the spectator view. Retain the separate anonymous participant session across refreshes.
- Lobby seats are assigned in registration order within each faction and promoted automatically as demand or capacity changes. Each faction stays within the configured capacity, and active rosters differ by at most one. Nobody switches factions. Rosters freeze when Rivalry starts. New arrivals can watch from the waitlist or as spectators.
- `phase` is `lobby → rivalry → cooperation → sacrifice → eclipse → finished`. Use `game_advance` for gameplay events. `events.status` remains the Prong 1 summary and changes to `active` at Rivalry and `completed` at the end of Eclipse.
- In Rivalry, accepted taps gain XP and deal server-calculated damage normalized by the acting faction's size. Use `sun_health`, `moon_health`, `sun_score`, `moon_score`, and player `xp` and `level` to display combat state. Throttled taps return `55000`; keep the same next attack number when retrying.
- Cooperation uses the active roster as the denominator, including players who have yet to vote. Display `votes_accept / vote_eligible`. A vote passes at 80% or more, with at least one acceptance from each faction. On pass, `cooperation_passed` becomes true and the boss health reaches zero.
- Sacrifice transfers all current power to an active player of the opposite faction and appends one Hall of Legends row. Ghosts may watch. A faction's last active player cannot sacrifice. The game moves to Eclipse automatically when exactly one active player per faction remains. Read the two champion IDs from `game_state`.
- In Eclipse both champions contribute with `game_cast_finale`. The first hit removes its share of the boss health based on the two champions' accumulated power. The second hit defeats the boss and sets the phase to `finished`.
- Existing error codes apply: `42501` permission, `P0002` missing resource, `22023` invalid input, `23514` wrong phase or state conflict.

### Automatic rounds

Supabase Cron opens **Daily Debaise Rawr** at 20:00 Asia/Singapore. **Global Debaise Rawr Playtest** rounds also open on the hour from 2026-12-10 15:00 UTC through the last start at 2026-12-12 07:00 UTC. An overlapping daily and hourly slot shares one event, code and roster. Current or upcoming slots appear in the public event picker.

The database uses the scheduled start to advance Rivalry at kickoff, Cooperation at +3 minutes, Sacrifice at +5, Eclipse at +7 and completion at +8. The worker catches up after delays. Action RPCs also check the deadline. Clients display the deadline and follow the authoritative phase from Realtime.

A consenting phone can take a free faction seat before kickoff or during any active act, including a solo round. The cooperation vote needs acceptance from every faction present and at least 80% of active players. At the finale the most powerful active player in each faction becomes champion, with XP and join order breaking ties. A lone champion can cast the finishing blow. The round ends on time even when the boss survives. The host can monitor scheduled events.

### Battlefield techniques

In Rivalry, damaging techniques hit the enemy keep. In Cooperation they hit the boss until it reaches 1 HP or the alliance vote passes. The final point belongs to the alliance vote. Sacrifice and Eclipse retain their own commands. HP on the map represents the two keeps or the shared boss.

| Command | Base power | Cost | Cast | Recovery |
| --- | ---: | --- | --- | --- |
| Sonic Blade | 19 damage | Builds 1 Valor, up to 3 | Instant, any lane | 2 s |
| Rising Phoenix | 65 damage | 2 Valor | Instant, bridge or far bank | 4 s |
| Indignation | 85 damage | 26 MP | 2.5 s, then `sky awaken` | 4 s |
| Meteor Swarm | 141 damage | 52 MP | 5 s, then `stars descend` | 7 s |
| Heal | 55 healing | 24 MP | Instant, damaged friendly keep in Rivalry | 5 s |

The server adds the player's level minus one to base power, divides by the number of active allies, and rounds up. Each damaging hit awards 10 XP. MP starts at 40 and regenerates by 1 every half second up to 60. A spell spends MP on release. Its chant is case-insensitive, and remains available for 20 seconds after charging. Closing an objective or changing phases interrupts its cast.

Lane 0 is the home bank, lane 1 the bridge, and lane 2 the far bank. Advancing to the bridge requires 1 Valor. Crossing to the far bank requires 2 Valor and a target at or below 70% HP. Advancing keeps the player's Valor. Each advance or retreat moves one lane and has a one-second recovery.

The player row carries MP and its timestamp, Valor, lane, recovery deadline, pending cast and its deadline. `attack_count` counts resolved commands, including movement. `last_skill` and `last_amount` describe the most recent result. Clients can project the meters for display. The RPC checks the server clock, membership, phase and resources under the round's game-state lock. The legacy `game_attack` entry point shares Sonic Blade's rules.

### Realtime and access

- Fetch `game_state` by `event_id`. Listen for `INSERT` and `UPDATE` using Postgres Changes on `public.game_state` with `event_id=eq.<event-id>`. Summary reads work for `anon` and `authenticated`.
- After joining or passing the admin check, fetch `game_players` and `game_sacrifices` by `event_id`. Listen for `INSERT` and `UPDATE` on `public.game_players` and `INSERT` on `public.game_sacrifices` with the same filter. RLS allows the designated admin and registered players or spectators for that event.
- Fetch current rows after subscribing and after reconnection. Use the public browser key and the appropriate Supabase Auth session. Game tables grant clients reads where RLS allows them. The RPCs derive the actor from the session and validate membership, role, phase, and state.
