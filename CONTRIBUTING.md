# Contributing to DEBAISE RAWR

Welcome! DEBAISE RAWR is a community-friendly multiplayer device war game. Ideas, bug reports, documentation, accessibility improvements, spells, sound effects and gameplay improvements are welcome.

## Getting started

1. Browse [open issues](https://github.com/AlwIkigai/supabase-debaise-rawr/issues). Comment before starting a substantial change so work is not duplicated.
2. Fork the repository and clone your fork.
3. Use Node.js 24 and run `npm ci`.
4. Create a separate local or disposable development Supabase project. Follow [the server contract](docs/CONTRACT.md) and inspect the migrations in order before applying them to your development database. Configure anonymous sign-ins, Realtime and a development-only admin as required. Review scheduling migrations before enabling them. Never link your development CLI to the live game project.
5. Copy `.env.example` to an ignored `.env.local` containing your own development `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Only these public client values belong in Vite variables; never put privileged credentials in them.
6. Run `npm run dev`. Test with separate browser sessions or devices as appropriate.

Local setup details may evolve; please open a documentation issue if you encounter missing steps.

## Submitting changes

- Branch from the current main branch in your fork; keep each PR focused.
- Run `npm run typecheck` and `npm run build`. For database changes, run the applicable SQL tests in `supabase/tests/` against a disposable database and test authorization and game-state transitions.
- Include a description, linked issue, verification steps, and screenshots or clips for visible changes. Clearly disclose anything untested.
- Preserve server-authoritative game rules, RLS, admin checks and player privacy. Do not test attacks or migrations against the live service.
- For assets or sounds, use original or appropriately licensed material and document attribution in [the asset inventory](src/assets/README.md). Existing artwork is excluded from the MIT license grant pending provenance verification.
- By submitting a contribution, you agree that it may be distributed under the repository's [MIT License](LICENSE), and confirm you have the necessary rights to contribute it.

Maintainers review PRs before merging. Contributions do not grant production, admin, hosting or database access.

For security concerns, follow [SECURITY.md](SECURITY.md) rather than posting exploit details in an issue.
