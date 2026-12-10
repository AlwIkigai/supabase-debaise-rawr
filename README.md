# supabase-debaise-rawr
Built from scratch for Supabase Builder Day Singapore 2026. DEBAISE RAWR!

## Event Server

Use Node.js 24. Install dependencies with `npm ci`, then run `npm run dev`. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in an ignored `.env.local` file, or in the hosting environment. `npm run build` type-checks the app and emits the static site to `dist/`.

Open `/` to enter a join code and `/?admin=1` to sign in as an authorized event admin. The Supabase schema, Auth configuration, and Realtime publication must implement the [Event Server contract](docs/CONTRACT.md).
