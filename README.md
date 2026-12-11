# Debaise Rawr

A live multiplayer RPG built for Supabase Builder Day Singapore 2026.

## Supabase Builder Day — Feature Criteria

Built for Supabase Builder Day Singapore on 10 December 2026. The [official rules](https://supabase.com/builderday/rules) require at least two of five qualifying Supabase features: Database, Auth, Storage, Edge Functions or Realtime. Debaise Rawr's current implementation uses **three of the five**.

| Qualifying feature | How Debaise Rawr uses it |
| --- | --- |
| Database | PostgreSQL persists events, faction rosters, game phases, health, scores, XP, votes and sacrifices. Database RPCs validate player commands and calculate gameplay outcomes on the server. |
| Auth | Anonymous Sign-Ins give players persistent session identities without requiring an account form. Email/password authentication and server-side authorization restrict event management to the designated admin. |
| Realtime | Postgres Changes synchronizes game state, roster updates, health, scores and phase transitions across connected player and host screens. |

### Additional Supabase capabilities

- **Cron:** schedules daily rounds and time-limited hourly playtests, and advances scheduled game phases.
- **PostgreSQL RPCs:** process joins, combat techniques, votes and finale actions with server-side rules, cooldowns and duplicate-command protection.
- **Row Level Security (RLS) and database grants:** restrict client access to permitted reads; gameplay mutations go through authorization-checked RPCs rather than direct client writes.

Cron, RPCs and RLS are additional capabilities, not separate qualifying features. Storage and Edge Functions are not claimed toward the requirement.

### Implementation evidence

- [Event server migration](supabase/migrations/20261210114820_device_war_event_server.sql)
- [Gameplay migration](supabase/migrations/20261210121647_device_war_gameplay.sql)
- [Event server and gameplay contract](docs/CONTRACT.md)
- [Gameplay database tests](supabase/tests/device_war_gameplay.sql)

[Play Debaise Rawr](https://supabase-debaise-rawr.vercel.app/) · [Builder Day FAQ](https://supabase.com/builderday/faq)

## Event Server

Use Node.js 24. Install dependencies with `npm ci`, then run `npm run dev`. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in an ignored `.env.local` file, or in the hosting environment. `npm run build` type-checks the app and emits the static site to `dist/`.

Open `/` to enter a join code and `/admin` to sign in as an authorized event admin. Create a lobby and enable gameplay to configure faction capacity and run the three acts. The Supabase schema, Auth configuration, and Realtime publication must implement the [Event Server and gameplay contract](docs/CONTRACT.md).

## Community and license

Contributions are welcome! Browse the [issues](https://github.com/AlwIkigai/supabase-debaise-rawr/issues) and read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a PR. Use your own development Supabase instance rather than the live game database. For vulnerabilities, see [SECURITY.md](SECURITY.md).

Original project source code and documentation are released under the [MIT License](LICENSE). The artwork in `src/assets/` is excluded from this grant while its provenance is being documented; see the [asset licensing inventory](src/assets/README.md). Third-party dependencies retain their respective licenses. The lockfile includes MIT, Apache-2.0, ISC, MPL-2.0, BSD-3-Clause and 0BSD packages; preserve applicable upstream license and notice obligations when distributing builds.
